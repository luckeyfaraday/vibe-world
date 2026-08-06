import type { BlockEdit, World, WorldView } from "../world/types";
import { createRng, seedEntityIdCounter, type RngState } from "../rng";
import { createEquipment } from "./equipment";
import { createHotbar, createInventory, type ItemStack } from "./inventory";
import { createStats, type Stats } from "./stats";
import type { Entity, EntityKind, Vec3 } from "./types";

const MAX_U32 = 0xffff_ffff;

/** Public state is a deep-readonly view. The reducer uses a private cast only at its mutation boundary. */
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
  /** Optional compact snapshot supported by small in-memory test worlds. */
  readonly blocks?: readonly { readonly x: number; readonly y: number; readonly z: number; readonly id: number }[];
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
  terrain: World;
  seed: number;
  tick: number;
  rng: RngState;
  entityIdCounter: number;
  reservedEntityIds: number[];
  entities: Entity[];
  spawnPoint: Vec3;
}

interface InternalWorld extends SimulationWorld {
  /** Deliberately non-enumerable; not part of the public state or save format. */
  __mutableTerrain: World;
}

function readOnlyTerrain(terrain: World): WorldView {
  return Object.freeze({
    getBlock: terrain.getBlock.bind(terrain),
    getLight: terrain.getLight.bind(terrain),
    isSolid: terrain.isSolid.bind(terrain),
    isLoaded: terrain.isLoaded.bind(terrain),
  });
}

function mutableTerrain(world: SimulationWorld): World {
  const terrain = (world as Partial<InternalWorld>).__mutableTerrain;
  if (!terrain) throw new Error("simulation world has no mutation capability");
  return terrain;
}

function isU32(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= MAX_U32;
}

function nextCounter(value: number): number {
  const id = value >>> 0;
  return ((id + 1) >>> 0) || 1;
}

function uniqueEntityIds(entities: readonly Entity[]): number[] {
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const entity of entities) {
    if (!isU32(entity.id) || entity.id === 0 || seen.has(entity.id)) {
      throw new RangeError("entity IDs must be unique non-zero u32 values");
    }
    seen.add(entity.id);
    ids.push(entity.id);
  }
  return ids;
}

function cloneItem(item: ItemStack | null): ItemStack | null {
  return item === null ? null : { ...item };
}

function cloneStats(stats: Stats): Stats {
  return { ...stats, attributes: { ...stats.attributes } };
}

function cloneEntity(entity: Entity): Entity {
  return {
    id: entity.id,
    kind: entity.kind,
    position: { ...entity.position },
    rotation: { ...entity.rotation },
    stats: cloneStats(entity.stats),
    inventory: entity.inventory.map(cloneItem),
    hotbar: entity.hotbar.map(cloneItem),
    equipment: { ...entity.equipment },
    selectedHotbarSlot: entity.selectedHotbarSlot,
    alive: entity.alive,
  };
}

function findFreeCounter(start: number, reserved: ReadonlySet<number>): number {
  let candidate = (start >>> 0) || 1;
  for (let attempts = 0; attempts <= MAX_U32; attempts += 1) {
    if (!reserved.has(candidate)) return candidate;
    candidate = nextCounter(candidate);
  }
  throw new RangeError("no free u32 entity IDs remain");
}

function makeState(terrain: World, state: MutableSimulationWorld): SimulationWorld {
  const publicState = state as unknown as InternalWorld;
  Object.defineProperty(publicState, "__mutableTerrain", {
    value: terrain,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  (publicState as unknown as { terrain: WorldView }).terrain = readOnlyTerrain(terrain);
  Object.defineProperty(publicState, "toJSON", {
    value: () => serializeSimulationWorld(publicState),
    enumerable: false,
    configurable: false,
    writable: false,
  });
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

/** Construct a simulation state around an implementation of the locked World interface. */
export function createSimulationWorld(terrain: World, seed: number, options: CreateWorldOptions = {}): SimulationWorld {
  if (!Number.isFinite(seed)) throw new RangeError("world seed must be finite");
  const normalizedSeed = seed >>> 0;
  const spawnPoint = options.spawnPoint ? { ...options.spawnPoint } : { x: 0, y: 0, z: 0 };
  const seedId = seedEntityIdCounter(normalizedSeed);
  const playerId = options.playerId === undefined ? seedId : options.playerId >>> 0;
  if (playerId === 0) throw new RangeError("player IDs must be non-zero u32 values");

  const supplied = options.entities?.map(cloneEntity) ?? [];
  const hasPlayer = supplied.some((entity) => entity.id === playerId && entity.kind === "player");
  const entities = hasPlayer ? supplied : [createEntity(playerId, "player", spawnPoint), ...supplied];
  if (!entities.some((entity) => entity.id === playerId)) {
    entities.unshift(createEntity(playerId, "player", spawnPoint));
  }
  const reserved = uniqueEntityIds(entities);
  const counter = findFreeCounter(seedId, new Set(reserved));

  return makeState(terrain, {
    terrain,
    seed: normalizedSeed,
    tick: 0,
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

function terrainEdits(terrain: World): readonly BlockEdit[] {
  const edits = (terrain as World & { readonly edits?: readonly BlockEdit[] }).edits;
  return edits?.map((edit) => ({ ...edit })) ?? [];
}

function terrainBlocks(terrain: World): SerializedTerrain["blocks"] {
  const blocks = (terrain as World & { readonly blocks?: unknown }).blocks;
  if (!(blocks instanceof Map)) return undefined;
  const result: { x: number; y: number; z: number; id: number }[] = [];
  for (const [key, id] of blocks.entries()) {
    const coordinates: number[] = key.split(",").map(Number);
    if (coordinates.length !== 3 || coordinates.some((value) => !Number.isSafeInteger(value))
      || typeof id !== "number" || !Number.isSafeInteger(id)) continue;
    result.push({ x: coordinates[0]!, y: coordinates[1]!, z: coordinates[2]!, id });
  }
  return result;
}

export function serializeSimulationWorld(world: SimulationWorld): SimulationWorldDto {
  const terrain = mutableTerrain(world);
  const blocks = terrainBlocks(terrain);
  return {
    version: 1,
    terrain: {
      seed: terrain.seed >>> 0,
      tick: terrain.tick,
      edits: terrainEdits(terrain),
      ...(blocks === undefined ? {} : { blocks }),
    },
    seed: world.seed,
    tick: world.tick,
    rng: { ...world.rng },
    entityIdCounter: world.entityIdCounter,
    reservedEntityIds: [...world.reservedEntityIds],
    entities: world.entities.map(cloneEntity),
    spawnPoint: { ...world.spawnPoint },
  };
}

/** Backwards-compatible name for callers that want a JSON-safe snapshot. */
export const cloneSimulationState = serializeSimulationWorld;

function restoreTerrain(terrain: World, dto: SerializedTerrain): void {
  if ((terrain.seed >>> 0) !== (dto.seed >>> 0)) throw new Error("terrain seed does not match saved state");
  const tickSetter = (terrain as World & { setTick?: (tick: number) => void }).setTick;
  tickSetter?.call(terrain, dto.tick);
  for (const block of dto.blocks ?? []) {
    const previous = terrain.setBlock(block.x, block.y, block.z, block.id);
    if (previous === null) throw new Error("saved terrain block could not be restored");
  }
  for (const edit of dto.edits) {
    const previous = terrain.setBlock(edit.x, edit.y, edit.z, edit.id);
    if (previous === null) throw new Error("saved terrain edit could not be restored");
  }
}

/** Rebuild a functioning world from parsed JSON and a deterministic base terrain. */
export function hydrateSimulationWorld(terrain: World, dto: SimulationWorldDto): SimulationWorld {
  if (dto.version !== 1 || !dto.terrain || !Array.isArray(dto.terrain.edits)) {
    throw new Error("unsupported simulation save format");
  }
  restoreTerrain(terrain, dto.terrain);
  const entities = dto.entities.map(cloneEntity);
  const ids = uniqueEntityIds(entities);
  const reserved = [...new Set([...dto.reservedEntityIds, ...ids])];
  const counter = findFreeCounter(dto.entityIdCounter, new Set(reserved));
  const state = makeState(terrain, {
    terrain,
    seed: dto.seed >>> 0,
    tick: dto.tick,
    rng: { seed: dto.rng.seed >>> 0, state: dto.rng.state >>> 0 },
    entityIdCounter: counter,
    reservedEntityIds: reserved,
    entities,
    spawnPoint: { ...dto.spawnPoint },
  });
  return state;
}

export const loadSimulationWorld = hydrateSimulationWorld;
