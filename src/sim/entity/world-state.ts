import { CHUNK_SIZE, COLUMN_HEIGHT, WORLD_EXTENT } from "../world/constants";
import { PaletteSubChunk } from "../world/palette";
import { AIR, type BlockEdit, type BlockPos, type ChunkPos, type PackedLight, type World, type WorldView } from "../world/types";
import { allocateEntityId, createRng, nextAvailableEntityIdCounter, nextEntityId, seedEntityIdCounter, randomInt, type RngState } from "../rng";
import { createEquipment, EQUIPMENT_SLOTS } from "./equipment";
import { addItem, cloneStack, createHotbar, createInventory, removeItem, type Inventory, type ItemStack } from "./inventory";
import { clampStats, createStats, resetStats, type Stats } from "./stats";
import type { Entity, EntityKind, Vec3 } from "./types";
import { isCommand, type Command } from "../command/types";
import type { Event } from "../events";

const MAX_U32 = 0xffff_ffff;
const MAX_BLOCK_ID = 0xffff;
const ENTITY_KINDS: readonly EntityKind[] = ["player", "hostile", "pickup"];

type DeepMutable<T> = T extends readonly (infer Item)[]
  ? DeepMutable<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]: DeepMutable<T[Key]> }
    : T;

type MutableEntity = DeepMutable<Entity>;

/** Public state is a deep-readonly view. Its backing state never crosses this module. */
export interface SimulationWorld {
  readonly terrain: WorldView;
  readonly seed: number;
  readonly tick: number;
  readonly rng: Readonly<RngState>;
  readonly entityIdCounter: number;
  readonly reservedEntityIds: readonly number[];
  readonly entities: readonly Entity[];
  readonly spawnPoint: Vec3;
}

export interface CreateWorldOptions {
  readonly spawnPoint?: Vec3;
  readonly playerId?: number;
  readonly entities?: readonly Entity[];
}

export interface SerializedTerrain {
  readonly seed: number;
  readonly tick: number;
  readonly edits: readonly BlockEdit[];
  readonly chunks: readonly SerializedChunk[];
  readonly blocks?: readonly { readonly x: number; readonly y: number; readonly z: number; readonly id: number }[];
}

export interface SerializedChunk {
  readonly position: ChunkPos;
  /** Complete dense block payload; this is intentionally not palette internals. */
  readonly blocks: readonly number[];
  readonly lights: readonly number[];
}

/** JSON-safe save format. It contains no terrain instances, Maps, Sets, or methods. */
export interface SimulationWorldDto {
  readonly version: 1;
  readonly terrain: SerializedTerrain;
  readonly seed: number;
  readonly tick: number;
  readonly rng: RngState;
  readonly entityIdCounter: number;
  readonly reservedEntityIds: readonly number[];
  readonly entities: readonly Entity[];
  readonly spawnPoint: Vec3;
}

export type WorldState = SimulationWorld;

interface MutableSimulationWorld {
  terrain: OwnedTerrain;
  seed: number;
  tick: number;
  rng: RngState;
  entityIdCounter: number;
  reservedEntityIds: number[];
  entities: Entity[];
  spawnPoint: Vec3;
}

const mutableStates = new WeakMap<SimulationWorld, MutableSimulationWorld>();

function chunkKey(cx: number, cy: number, cz: number): string {
  return `${cx},${cy},${cz}`;
}

/** Public persistence seam for worlds that expose resident chunk storage. */
export interface WorldPersistenceAdapter {
  readonly getChunk?: (cx: number, cy: number, cz: number) => {
    readonly copyBlocks: () => Uint16Array;
    readonly copyLight: () => Uint16Array;
    readonly set: (x: number, y: number, z: number, id: number) => number;
    readonly setLight: (x: number, y: number, z: number, light: PackedLight) => void;
  } | undefined;
  readonly loadChunk?: (position: ChunkPos, chunk?: PaletteSubChunk) => boolean;
  /** Sparse complete block state for worlds without resident chunk storage. */
  readonly snapshotBlocks?: () => readonly { readonly x: number; readonly y: number; readonly z: number; readonly id: number }[];
}

function persistenceAdapter(source: World): WorldPersistenceAdapter | undefined {
  const candidate = source as World & Partial<WorldPersistenceAdapter>;
  return (typeof candidate.getChunk === "function" && typeof candidate.loadChunk === "function")
    || typeof candidate.snapshotBlocks === "function"
    ? candidate as WorldPersistenceAdapter
    : undefined;
}

/** Clone object state without retaining the caller's mutable object graph. */
function detach<T>(value: T, seen = new Map<object, unknown>()): T {
  if (value === null || typeof value !== "object") return value;
  const object = value as object;
  const existing = seen.get(object);
  if (existing !== undefined) return existing as T;
  if (value instanceof Uint8Array) return value.slice() as T;
  if (value instanceof Uint16Array) return value.slice() as T;
  if (value instanceof Uint32Array) return value.slice() as T;
  if (value instanceof Int32Array) return value.slice() as T;
  if (value instanceof Float32Array) return value.slice() as T;
  if (value instanceof Float64Array) return value.slice() as T;
  if (value instanceof Map) {
    const copy = new Map<unknown, unknown>();
    seen.set(object, copy);
    for (const [key, entry] of value) copy.set(detach(key, seen), detach(entry, seen));
    return copy as T;
  }
  if (value instanceof Set) {
    const copy = new Set<unknown>();
    seen.set(object, copy);
    for (const entry of value) copy.add(detach(entry, seen));
    return copy as T;
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = [];
    seen.set(object, copy);
    for (const entry of value) copy.push(detach(entry, seen));
    return copy as T;
  }
  const copy = Object.create(Object.getPrototypeOf(value)) as Record<PropertyKey, unknown>;
  seen.set(object, copy);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !("value" in descriptor)) continue;
    Object.defineProperty(copy, key, { ...descriptor, value: detach(descriptor.value, seen) });
  }
  return copy as T;
}

/** Reducer-owned terrain. The caller's World is detached once at the boundary. */
class OwnedTerrain implements World {
  readonly seed: number;
  private source: World;
  private readonly fallbackEdits: BlockEdit[];
  private fallbackTick: number;

  constructor(source: World, edits?: readonly BlockEdit[]) {
    this.source = detach(source);
    this.seed = source.seed >>> 0;
    this.fallbackTick = this.source.tick;
    this.fallbackEdits = (edits ?? []).map((edit) => ({ ...edit }));
  }

  get tick(): number {
    return typeof (this.source as World & { readonly setTick?: unknown }).setTick === "function"
      ? this.source.tick
      : this.fallbackTick;
  }

  setTick(tick: number): void {
    if (!Number.isSafeInteger(tick) || tick < this.tick) {
      throw new RangeError("world ticks must be safe integers and monotonic");
    }
    const setTick = (this.source as World & { readonly setTick?: (value: number) => void }).setTick;
    if (setTick) setTick.call(this.source, tick);
    this.fallbackTick = tick;
  }

  get edits(): readonly BlockEdit[] {
    return this.fallbackEdits;
  }

  getBlock(x: number, y: number, z: number): number {
    return this.source.getBlock(x, y, z);
  }

  getLight(x: number, y: number, z: number): number {
    return this.source.getLight(x, y, z);
  }

  isSolid(x: number, y: number, z: number): boolean {
    return this.source.isSolid(x, y, z);
  }

  isLoaded(x: number, y: number, z: number): boolean {
    return this.source.isLoaded(x, y, z);
  }

  setBlock(x: number, y: number, z: number, id: number): number | null {
    const previous = this.source.setBlock(x, y, z, id);
    if (previous !== null && previous !== id) {
      this.fallbackEdits.push(Object.freeze({ x, y, z, id, tick: this.tick }));
    }
    return previous;
  }

  snapshotChunks(): readonly SerializedChunk[] {
    const adapter = persistenceAdapter(this.source);
    if (!adapter?.getChunk || !adapter.loadChunk) return [];
    const chunks: SerializedChunk[] = [];
    const columnSize = WORLD_EXTENT / CHUNK_SIZE;
    for (let cy = 0; cy < COLUMN_HEIGHT; cy += 1) {
      for (let cz = 0; cz < columnSize; cz += 1) {
        for (let cx = 0; cx < columnSize; cx += 1) {
          if (!this.source.isLoaded(cx * CHUNK_SIZE, cy * CHUNK_SIZE, cz * CHUNK_SIZE)) continue;
          const chunk = adapter.getChunk(cx, cy, cz);
          if (!chunk) continue;
          chunks.push({
            position: { cx, cy, cz },
            blocks: [...chunk.copyBlocks()],
            lights: [...chunk.copyLight()],
          });
        }
      }
    }
    return chunks;
  }

  snapshotBlocks(): readonly { readonly x: number; readonly y: number; readonly z: number; readonly id: number }[] {
    const snapshot = persistenceAdapter(this.source)?.snapshotBlocks;
    return snapshot ? snapshot.call(this.source).map((block) => ({ ...block })) : [];
  }

  restore(snapshot: SerializedTerrain): void {
    const adapter = persistenceAdapter(this.source);
    if (snapshot.chunks.length > 0 && (!adapter?.getChunk || !adapter.loadChunk)) throw new Error("saved terrain chunks cannot be loaded by this world");
    for (const persisted of snapshot.chunks) {
      const chunk = new PaletteSubChunk();
      for (let index = 0; index < persisted.blocks.length; index += 1) {
        const x = index % CHUNK_SIZE;
        const y = Math.floor(index / (CHUNK_SIZE * CHUNK_SIZE));
        const z = Math.floor(index / CHUNK_SIZE) % CHUNK_SIZE;
        const id = persisted.blocks[index] ?? AIR;
        if (id !== AIR) chunk.set(x, y, z, id);
        const light = persisted.lights[index] ?? 0;
        if (light !== 0) chunk.setLight(x, y, z, light);
      }
      if (!adapter!.loadChunk!(persisted.position, chunk)) throw new Error("saved terrain chunk could not be loaded");
    }
    for (const block of snapshot.blocks ?? []) {
      if (this.source.setBlock(block.x, block.y, block.z, block.id) === null) {
        throw new Error("saved terrain block could not be restored");
      }
    }
    const setTick = (this.source as World & { readonly setTick?: (value: number) => void }).setTick;
    if (setTick) setTick.call(this.source, snapshot.tick);
    else this.fallbackTick = snapshot.tick;
    this.fallbackEdits.length = 0;
    this.fallbackEdits.push(...snapshot.edits.map((edit) => Object.freeze({ ...edit })));
  }

  clone(): OwnedTerrain {
    const clone = new OwnedTerrain(this.source, this.fallbackEdits);
    clone.fallbackTick = this.fallbackTick;
    return clone;
  }

  replaceFrom(other: OwnedTerrain): void {
    this.source = other.source;
    this.fallbackTick = other.fallbackTick;
    this.fallbackEdits.length = 0;
    this.fallbackEdits.push(...other.fallbackEdits.map((edit) => ({ ...edit })));
  }
}

function readOnlyTerrain(terrain: OwnedTerrain): WorldView {
  return Object.freeze({
    getBlock: terrain.getBlock.bind(terrain),
    getLight: terrain.getLight.bind(terrain),
    isSolid: terrain.isSolid.bind(terrain),
    isLoaded: terrain.isLoaded.bind(terrain),
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isU32(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_U32;
}

function isNonZeroU32(value: unknown): value is number {
  return isU32(value) && value !== 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isVec3(value: unknown): value is Vec3 {
  return isPlainObject(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y) && isFiniteNumber(value.z);
}

function isItemStack(value: unknown): value is ItemStack {
  return isPlainObject(value)
    && typeof value.itemId === "string" && value.itemId.length > 0
    && typeof value.quantity === "number" && Number.isSafeInteger(value.quantity) && value.quantity > 0
    && (value.durability === undefined || (typeof value.durability === "number" && Number.isSafeInteger(value.durability)));
}

function isStats(value: unknown): value is Stats {
  if (!isPlainObject(value) || !isPlainObject(value.attributes)) return false;
  const attributes = value.attributes;
  const numbers = ["hp", "maxHp", "stamina", "maxStamina", "food", "maxFood", "level", "xp"];
  const attributeNames = ["strength", "agility", "vitality", "intelligence", "luck"];
  return numbers.every((name) => isFiniteNumber(value[name]))
    && attributeNames.every((name) => isFiniteNumber(attributes[name]));
}

function isEntity(value: unknown): value is Entity {
  if (!isPlainObject(value) || !isNonZeroU32(value.id) || !ENTITY_KINDS.includes(value.kind as EntityKind)
    || !isVec3(value.position) || !isPlainObject(value.rotation)
    || !isFiniteNumber(value.rotation.yaw) || !isFiniteNumber(value.rotation.pitch)
    || !isStats(value.stats) || !Array.isArray(value.inventory) || value.inventory.length !== 36
    || !Array.isArray(value.hotbar) || value.hotbar.length !== 9 || !isPlainObject(value.equipment)
    || typeof value.selectedHotbarSlot !== "number" || !Number.isSafeInteger(value.selectedHotbarSlot)
    || value.selectedHotbarSlot < 0 || value.selectedHotbarSlot >= 9
    || typeof value.alive !== "boolean") return false;
  const equipment = value.equipment;
  const selectedHotbarSlot = value.selectedHotbarSlot;
  const validStack = (stack: unknown): stack is ItemStack | null => stack === null || isItemStack(stack);
  return value.inventory.every(validStack)
    && value.hotbar.every(validStack)
    && EQUIPMENT_SLOTS.every((slot) => validStack(equipment[slot]))
    && typeof selectedHotbarSlot === "number";
}

function assertEntity(entity: Entity): void {
  if (!isEntity(entity)) throw new RangeError("invalid entity in simulation state");
}

function cloneItem(item: ItemStack | null): ItemStack | null {
  return item === null ? null : { ...item };
}

function cloneStats(stats: Stats): Stats {
  return { ...stats, attributes: { ...stats.attributes } };
}

function cloneEntity(entity: Entity): Entity {
  assertEntity(entity);
  return {
    id: entity.id,
    kind: entity.kind,
    position: { ...entity.position },
    rotation: { ...entity.rotation },
    stats: cloneStats(entity.stats),
    inventory: entity.inventory.map(cloneItem),
    hotbar: entity.hotbar.map(cloneItem),
    equipment: Object.fromEntries(EQUIPMENT_SLOTS.map((slot) => [slot, cloneItem(entity.equipment[slot])])) as Entity["equipment"],
    selectedHotbarSlot: entity.selectedHotbarSlot,
    alive: entity.alive,
  };
}

function freezeEntity(entity: Entity): Entity {
  Object.freeze(entity.position);
  Object.freeze(entity.rotation);
  Object.freeze(entity.stats.attributes);
  Object.freeze(entity.stats);
  for (const stack of entity.inventory) if (stack) Object.freeze(stack);
  for (const stack of entity.hotbar) if (stack) Object.freeze(stack);
  Object.freeze(entity.inventory);
  Object.freeze(entity.hotbar);
  for (const stack of Object.values(entity.equipment)) if (stack) Object.freeze(stack);
  Object.freeze(entity.equipment);
  return Object.freeze(entity);
}

function publicEntities(entities: readonly Entity[]): readonly Entity[] {
  return Object.freeze(entities.map((entity) => freezeEntity(cloneEntity(entity))));
}

function uniqueEntityIds(entities: readonly Entity[]): number[] {
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const entity of entities) {
    assertEntity(entity);
    if (seen.has(entity.id)) throw new RangeError("entity IDs must be unique non-zero u32 values");
    seen.add(entity.id);
    ids.push(entity.id);
  }
  return ids;
}

function snapshotTerrain(terrain: OwnedTerrain): SerializedTerrain {
  const blocks = terrain.snapshotBlocks();
  return {
    seed: terrain.seed,
    tick: terrain.tick,
    edits: terrain.edits.map((edit) => ({ ...edit })),
    chunks: terrain.snapshotChunks().map((chunk) => ({
      position: { ...chunk.position },
      blocks: [...chunk.blocks],
      lights: [...chunk.lights],
    })),
    ...(blocks.length === 0 ? {} : { blocks }),
  };
}

function makeState(state: MutableSimulationWorld): SimulationWorld {
  const publicState = {} as SimulationWorld;
  Object.defineProperties(publicState, {
    terrain: { value: readOnlyTerrain(state.terrain), enumerable: true },
    seed: { get: () => state.seed, enumerable: true },
    tick: { get: () => state.tick, enumerable: true },
    rng: { get: () => Object.freeze({ ...state.rng }), enumerable: true },
    entityIdCounter: { get: () => state.entityIdCounter, enumerable: true },
    reservedEntityIds: { get: () => Object.freeze([...state.reservedEntityIds]), enumerable: true },
    entities: { get: () => publicEntities(state.entities), enumerable: true },
    spawnPoint: { get: () => Object.freeze({ ...state.spawnPoint }), enumerable: true },
  });
  Object.defineProperty(publicState, "toJSON", {
    value: () => serializeSimulationWorld(publicState),
    enumerable: false,
    configurable: false,
    writable: false,
  });
  Object.freeze(publicState);
  mutableStates.set(publicState, state);
  return publicState;
}

export function createEntity(id: number, kind: EntityKind, position: Vec3 = { x: 0, y: 0, z: 0 }): Entity {
  const normalizedId = id >>> 0;
  if (normalizedId === 0) throw new RangeError("entity IDs must be non-zero u32 values");
  return {
    id: normalizedId,
    kind,
    position: { ...position },
    rotation: { yaw: 0, pitch: 0 },
    stats: createStats(),
    inventory: createInventory(),
    hotbar: createHotbar(),
    equipment: createEquipment(),
    selectedHotbarSlot: 0,
    alive: true,
  };
}

export function createSimulationWorld(terrain: World, seed: number, options: CreateWorldOptions = {}): SimulationWorld {
  if (!Number.isFinite(seed)) throw new RangeError("world seed must be finite");
  const normalizedSeed = seed >>> 0;
  const ownedTerrain = new OwnedTerrain(terrain);
  if (ownedTerrain.seed !== normalizedSeed) throw new RangeError("terrain seed does not match simulation seed");
  const spawnPoint = options.spawnPoint ? { ...options.spawnPoint } : { x: 0, y: 0, z: 0 };
  if (!isVec3(spawnPoint)) throw new RangeError("spawn point must be finite");
  const seedId = seedEntityIdCounter(normalizedSeed);
  const playerId = options.playerId === undefined ? seedId : options.playerId >>> 0;
  if (playerId === 0) throw new RangeError("player IDs must be non-zero u32 values");

  const supplied = options.entities?.map(cloneEntity) ?? [];
  const hasPlayer = supplied.some((entity) => entity.id === playerId && entity.kind === "player");
  const entities = hasPlayer ? supplied : [createEntity(playerId, "player", spawnPoint), ...supplied];
  if (!entities.some((entity) => entity.id === playerId)) entities.unshift(createEntity(playerId, "player", spawnPoint));
  const reserved = uniqueEntityIds(entities);
  // The seed-derived player consumes the first deterministic ID. Starting at
  // the following candidate also exercises the reserved-ID skip for custom
  // player IDs that collide with that candidate.
  const counter = nextAvailableEntityIdCounter(nextEntityId(seedId).counter, new Set(reserved));
  return makeState({
    terrain: ownedTerrain,
    seed: normalizedSeed,
    tick: ownedTerrain.tick,
    rng: createRng(normalizedSeed),
    entityIdCounter: counter,
    reservedEntityIds: reserved,
    entities,
    spawnPoint,
  });
}

export const createWorldState = createSimulationWorld;

export function getEntity(world: SimulationWorld, id: number): Entity | undefined {
  return world.entities.find((entity) => entity.id === (id >>> 0));
}

export function serializeSimulationWorld(world: SimulationWorld): SimulationWorldDto {
  const state = mutableStates.get(world);
  if (!state) throw new Error("simulation world has no save state");
  const terrain = snapshotTerrain(state.terrain);
  if (terrain.tick !== state.tick || terrain.seed !== state.seed) {
    throw new Error("simulation and terrain clocks are inconsistent");
  }
  return {
    version: 1,
    terrain,
    seed: state.seed,
    tick: state.tick,
    rng: { ...state.rng },
    entityIdCounter: state.entityIdCounter,
    reservedEntityIds: [...state.reservedEntityIds],
    entities: state.entities.map(cloneEntity),
    spawnPoint: { ...state.spawnPoint },
  };
}

export const cloneSimulationState = serializeSimulationWorld;

function isBlockPosition(value: unknown): value is BlockPos {
  return isPlainObject(value) && Number.isSafeInteger(value.x) && Number.isSafeInteger(value.y) && Number.isSafeInteger(value.z);
}

function isSerializedTerrain(value: unknown): value is SerializedTerrain {
  if (!isPlainObject(value) || !isU32(value.seed) || typeof value.tick !== "number"
    || !Number.isSafeInteger(value.tick) || value.tick < 0
    || !Array.isArray(value.edits) || !Array.isArray(value.chunks)) return false;
  const validEdit = (edit: unknown): edit is BlockEdit => isPlainObject(edit) && isBlockPosition(edit)
    && typeof edit.id === "number" && Number.isSafeInteger(edit.id) && edit.id >= 0 && edit.id <= MAX_BLOCK_ID
    && typeof edit.tick === "number" && Number.isSafeInteger(edit.tick) && edit.tick >= 0;
  const validChunk = (chunk: unknown): chunk is SerializedChunk => {
    if (!isPlainObject(chunk) || !isPlainObject(chunk.position)
      || !Number.isSafeInteger(chunk.position.cx) || !Number.isSafeInteger(chunk.position.cy)
      || !Number.isSafeInteger(chunk.position.cz) || !Array.isArray(chunk.blocks)
      || !Array.isArray(chunk.lights) || chunk.blocks.length !== CHUNK_SIZE ** 3
      || chunk.lights.length !== CHUNK_SIZE ** 3) return false;
    return chunk.blocks.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id >= 0 && id <= MAX_BLOCK_ID)
      && chunk.lights.every((light) => typeof light === "number" && Number.isSafeInteger(light) && light >= 0 && light <= 0xffff);
  };
  const validBlock = (block: unknown): boolean => isPlainObject(block) && isBlockPosition(block)
    && typeof block.id === "number" && Number.isSafeInteger(block.id) && block.id >= 0 && block.id <= MAX_BLOCK_ID;
  return value.edits.every(validEdit) && value.chunks.every(validChunk)
    && (value.blocks === undefined || Array.isArray(value.blocks) && value.blocks.every(validBlock));
}

function validateSaveDto(value: unknown): asserts value is SimulationWorldDto {
  if (!isPlainObject(value) || value.version !== 1 || !isSerializedTerrain(value.terrain)
    || !isU32(value.seed) || typeof value.tick !== "number" || !Number.isSafeInteger(value.tick) || value.tick < 0
    || value.terrain.seed !== value.seed || value.terrain.tick !== value.tick
    || !isPlainObject(value.rng) || !isU32(value.rng.seed) || !isU32(value.rng.state)
    || !isU32(value.entityIdCounter) || !Array.isArray(value.reservedEntityIds)
    || !value.reservedEntityIds.every(isNonZeroU32) || new Set(value.reservedEntityIds).size !== value.reservedEntityIds.length
    || !Array.isArray(value.entities) || !value.entities.every(isEntity) || !isVec3(value.spawnPoint)) {
    throw new Error("unsupported or invalid simulation save format");
  }
  for (let index = 1; index < value.terrain.edits.length; index += 1) {
    if (value.terrain.edits[index]!.tick < value.terrain.edits[index - 1]!.tick) {
      throw new Error("terrain edit journal must be ordered by tick");
    }
  }
  const saveTick = value.tick;
  const saveSeed = value.seed;
  if (value.terrain.edits.some((edit) => edit.tick > saveTick) || value.rng.seed !== saveSeed) {
    throw new Error("simulation save fields are inconsistent");
  }
  {
    const chunks = value.terrain.chunks.map((chunk) => chunkKey(chunk.position.cx, chunk.position.cy, chunk.position.cz));
    if (new Set(chunks).size !== chunks.length) throw new Error("saved terrain chunks must be unique");
  }
  uniqueEntityIds(value.entities);
}

export function hydrateSimulationWorld(terrain: World, dto: SimulationWorldDto): SimulationWorld {
  // Validate every field before touching terrain. In particular, duplicate or
  // malformed entities cannot cause a partial terrain restore.
  validateSaveDto(dto);
  const entities = dto.entities.map(cloneEntity);
  const ids = uniqueEntityIds(entities);
  const reserved = [...new Set([...dto.reservedEntityIds, ...ids])];
  const counter = nextAvailableEntityIdCounter(dto.entityIdCounter, new Set(reserved));
  const ownedTerrain = new OwnedTerrain(terrain, dto.terrain.edits);
  if (ownedTerrain.seed !== dto.seed) throw new Error("terrain seed does not match saved state");
  if (ownedTerrain.tick > dto.tick) throw new Error("target terrain is ahead of saved state");
  ownedTerrain.restore(dto.terrain);
  return makeState({
    terrain: ownedTerrain,
    seed: dto.seed,
    tick: dto.tick,
    rng: { seed: dto.rng.seed, state: dto.rng.state },
    entityIdCounter: counter,
    reservedEntityIds: reserved,
    entities,
    spawnPoint: { ...dto.spawnPoint },
  });
}

export const loadSimulationWorld = hydrateSimulationWorld;

type MutableWorld = MutableSimulationWorld;

function rejectUnknown(command: unknown): never {
  const type = command && typeof command === "object" && "type" in command
    ? (command as { type?: unknown }).type
    : undefined;
  throw new Error(`Unknown command: ${String(type)}`);
}

function validateCommand(command: unknown): Command {
  if (isCommand(command)) return command;
  const type = command && typeof command === "object" && "type" in command
    ? (command as { type?: unknown }).type
    : undefined;
  const known = ["Move", "Look", "BreakBlock", "PlaceBlock", "UseItem", "Attack", "MoveItem", "Craft", "Interact", "DropItem", "Respawn", "Tick"];
  if (typeof type === "string" && known.includes(type)) throw new Error(`Malformed command: ${type}`);
  return rejectUnknown(command);
}

function requireTick(tick: number): void {
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError("simulation ticks must be non-negative safe integers");
}

function requireEntity(world: MutableWorld, id: number): MutableEntity {
  const entity = world.entities.find((candidate) => candidate.id === (id >>> 0));
  if (!entity) throw new Error(`Unknown entity: ${id}`);
  return entity as MutableEntity;
}

function requireAlive(entity: MutableEntity): void {
  if (!entity.alive) throw new Error(`Entity ${entity.id} is not alive`);
}

function requireGameplayTick(world: MutableWorld, tick: number): void {
  requireTick(tick);
  if (tick !== world.tick) throw new RangeError("gameplay commands must use the current simulation tick");
}

function blockPosition(position: BlockPos): BlockPos {
  return { x: position.x, y: position.y, z: position.z };
}

function normalizedDirection(direction: Vec3): Vec3 {
  const length = Math.hypot(direction.x, direction.y, direction.z);
  return length === 0 ? { x: 0, y: 0, z: 0 } : { x: direction.x / length, y: direction.y / length, z: direction.z / length };
}

function inventoryWithItem(inventory: Inventory, stack: ItemStack): Inventory | null {
  return addItem(inventory, stack);
}

function applyTick(world: MutableWorld, tick: number): Event[] {
  world.terrain.setTick(tick);
  world.tick = tick;
  for (const candidate of world.entities) {
    const entity = candidate as MutableEntity;
    if (!entity.alive) continue;
    entity.stats.stamina = Math.min(entity.stats.maxStamina, entity.stats.stamina + 1);
    if (tick % 20 === 0) entity.stats.food = Math.max(0, entity.stats.food - 1);
    entity.stats = clampStats(entity.stats);
  }
  return [{ type: "TickAdvanced", tick }];
}

function applyMove(world: MutableWorld, command: Extract<Command, { type: "Move" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  const direction = normalizedDirection(command.direction);
  const sprinting = command.sprint && entity.stats.stamina > 0;
  const speed = sprinting ? 6 : 4;
  entity.position.x += direction.x * speed / 20;
  entity.position.y += direction.y * speed / 20;
  entity.position.z += direction.z * speed / 20;
  if (sprinting) entity.stats.stamina = Math.max(0, entity.stats.stamina - 1);
  return [{ type: "EntityMoved", entityId: entity.id, position: { ...entity.position } }];
}

function applyLook(world: MutableWorld, command: Extract<Command, { type: "Look" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  entity.rotation.yaw = command.yaw;
  entity.rotation.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, command.pitch));
  return [{ type: "EntityLooked", entityId: entity.id, yaw: entity.rotation.yaw, pitch: entity.rotation.pitch }];
}

function applyBreakBlock(world: MutableWorld, command: Extract<Command, { type: "BreakBlock" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  const position = blockPosition(command.position);
  const blockId = world.terrain.getBlock(position.x, position.y, position.z);
  if (blockId === AIR) return [];
  const nextInventory = inventoryWithItem(entity.inventory, { itemId: `block:${blockId}`, quantity: 1 });
  if (nextInventory === null) return [];
  const previous = world.terrain.setBlock(position.x, position.y, position.z, AIR);
  if (previous === null || previous === AIR) return [];
  entity.inventory = nextInventory as MutableEntity["inventory"];
  return [{ type: "BlockBroken", entityId: entity.id, position, blockId }];
}

function applyPlaceBlock(world: MutableWorld, command: Extract<Command, { type: "PlaceBlock" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  const position = blockPosition(command.position);
  if (world.terrain.getBlock(position.x, position.y, position.z) !== AIR) return [];
  const previous = world.terrain.setBlock(position.x, position.y, position.z, command.blockId);
  if (previous === null || previous === command.blockId) return [];
  return [{ type: "BlockPlaced", entityId: entity.id, position, blockId: command.blockId }];
}

function applyUseItem(world: MutableWorld, command: Extract<Command, { type: "UseItem" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  const removed = removeItem(entity.inventory, command.slot, 1);
  if (!removed) return [];
  entity.inventory = removed.inventory as MutableEntity["inventory"];
  if (removed.item.itemId === "food" || removed.item.itemId.startsWith("food:")) {
    entity.stats.food = Math.min(entity.stats.maxFood, entity.stats.food + 20);
  }
  return [{ type: "ItemUsed", entityId: entity.id, slot: command.slot, item: removed.item }];
}

function applyAttack(world: MutableWorld, command: Extract<Command, { type: "Attack" }>): Event[] {
  const attacker = requireEntity(world, command.entityId);
  const target = requireEntity(world, command.targetId);
  const damageSample = randomInt(world.rng, 2, 5);
  world.rng = damageSample.rng;
  target.stats.hp = Math.max(0, target.stats.hp - damageSample.value);
  target.alive = target.stats.hp > 0;
  return [{ type: "EntityAttacked", entityId: attacker.id, targetId: target.id, damage: damageSample.value, targetHp: target.stats.hp }];
}

function applyMoveItem(world: MutableWorld, command: Extract<Command, { type: "MoveItem" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  const source = entity.inventory[command.fromSlot];
  if (!source) return [];
  const quantity = command.quantity ?? source.quantity;
  const moved = removeItem(entity.inventory, command.fromSlot, quantity);
  if (!moved) return [];
  const next = moved.inventory.map(cloneStack);
  const destination = next[command.toSlot] ?? null;
  if (destination !== null && (destination.itemId !== moved.item.itemId || destination.durability !== moved.item.durability)) return [];
  next[command.toSlot] = destination === null ? cloneStack(moved.item) : { ...destination, quantity: destination.quantity + moved.item.quantity };
  entity.inventory = next as MutableEntity["inventory"];
  return [{ type: "ItemMoved", entityId: entity.id, fromSlot: command.fromSlot, toSlot: command.toSlot, quantity: moved.item.quantity }];
}

function applyCraft(world: MutableWorld, command: Extract<Command, { type: "Craft" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  const nextInventory = inventoryWithItem(entity.inventory, { itemId: command.recipeId, quantity: command.quantity });
  if (!nextInventory) return [];
  entity.inventory = nextInventory as MutableEntity["inventory"];
  return [{ type: "Crafted", entityId: entity.id, recipeId: command.recipeId, quantity: command.quantity }];
}

function applyInteract(world: MutableWorld, command: Extract<Command, { type: "Interact" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  return [{ type: "Interacted", entityId: entity.id, targetId: command.targetId, position: command.position === null ? null : blockPosition(command.position) }];
}

function nextFreeEntityId(world: MutableWorld): { id: number; counter: number } {
  const reserved = new Set<number>(world.reservedEntityIds);
  for (const entity of world.entities) reserved.add(entity.id);
  return allocateEntityId(world.entityIdCounter, reserved);
}

function applyDropItem(world: MutableWorld, command: Extract<Command, { type: "DropItem" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  const removed = removeItem(entity.inventory, command.slot, command.quantity);
  if (!removed) return [];
  const allocation = nextFreeEntityId(world);
  const pickup = createEntity(allocation.id, "pickup", entity.position) as MutableEntity;
  pickup.inventory[0] = removed.item;
  entity.inventory = removed.inventory as MutableEntity["inventory"];
  world.entityIdCounter = allocation.counter;
  world.reservedEntityIds.push(allocation.id);
  world.entities.push(pickup);
  return [{ type: "ItemDropped", entityId: entity.id, pickupId: pickup.id, item: removed.item }];
}

function applyRespawn(world: MutableWorld, command: Extract<Command, { type: "Respawn" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  entity.position = { ...world.spawnPoint };
  entity.alive = true;
  entity.stats = resetStats(entity.stats);
  return [{ type: "Respawned", entityId: entity.id, position: { ...entity.position } }];
}

function validatePreconditions(world: MutableWorld, command: Command): void {
  switch (command.type) {
    case "Move":
    case "Look":
    case "BreakBlock":
    case "PlaceBlock":
    case "UseItem":
    case "MoveItem":
    case "Craft":
    case "DropItem": {
      const entity = requireEntity(world, command.entityId);
      requireAlive(entity);
      return;
    }
    case "Attack": {
      const attacker = requireEntity(world, command.entityId);
      const target = requireEntity(world, command.targetId);
      requireAlive(attacker);
      requireAlive(target);
      return;
    }
    case "Interact": {
      const entity = requireEntity(world, command.entityId);
      requireAlive(entity);
      if (command.targetId !== null) requireEntity(world, command.targetId);
      return;
    }
    case "Respawn":
      requireEntity(world, command.entityId);
      return;
    case "Tick":
      return;
    default:
      return rejectUnknown(command);
  }
}

/** The sole reducer entry point for world, entity, inventory, equipment and stat mutations. */
export function applyCommand(world: SimulationWorld, command: unknown, tick: number): Event[] {
  const validCommand = validateCommand(command);
  const mutable = mutableStates.get(world);
  if (!mutable) throw new Error("simulation world has no mutation capability");

  // Everything above the switch is read-only. No clock, terrain, RNG, entity,
  // inventory, counter, or journal mutation occurs until all validation passes.
  if (validCommand.type === "Tick") {
    requireTick(tick);
    if (tick <= mutable.tick) throw new RangeError("Tick must advance strictly");
  } else {
    requireGameplayTick(mutable, tick);
    validatePreconditions(mutable, validCommand);
  }

  const beforeTerrain = mutable.terrain.clone();
  const beforeEntities = mutable.entities.map(cloneEntity);
  const beforeRng = { ...mutable.rng };
  const beforeReserved = [...mutable.reservedEntityIds];
  try {
    switch (validCommand.type) {
      case "Tick": return applyTick(mutable, tick);
      case "Move": return applyMove(mutable, validCommand);
      case "Look": return applyLook(mutable, validCommand);
      case "BreakBlock": return applyBreakBlock(mutable, validCommand);
      case "PlaceBlock": return applyPlaceBlock(mutable, validCommand);
      case "UseItem": return applyUseItem(mutable, validCommand);
      case "Attack": return applyAttack(mutable, validCommand);
      case "MoveItem": return applyMoveItem(mutable, validCommand);
      case "Craft": return applyCraft(mutable, validCommand);
      case "Interact": return applyInteract(mutable, validCommand);
      case "DropItem": return applyDropItem(mutable, validCommand);
      case "Respawn": return applyRespawn(mutable, validCommand);
      default: return rejectUnknown(validCommand);
    }
  } catch (error) {
    mutable.terrain.replaceFrom(beforeTerrain);
    mutable.tick = beforeTerrain.tick;
    mutable.entities = beforeEntities;
    mutable.rng = beforeRng;
    mutable.reservedEntityIds = beforeReserved;
    throw error;
  }
}
