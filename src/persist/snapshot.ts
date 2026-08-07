import {
  serializeSimulationWorld,
  type SimulationWorld,
  type SimulationWorldDto,
} from "../sim/entity/world-state";
import type { Entity } from "../sim/entity/types";
import type { BlockEdit } from "../sim/world/types";
import { groupEditsByColumn, flattenColumnJournals } from "./journal";
import {
  PERSIST_SCHEMA_VERSION,
  type ColumnEditRecord,
  type ContainerRecord,
  type PersistSnapshot,
  type PersistedEntity,
  type PlayerRecord,
  type WorldRecord,
} from "./types";

function cloneStackList<T extends { itemId: string; quantity: number; durability?: number } | null>(
  slots: readonly T[],
): T[] {
  return slots.map((slot) => (slot === null ? null : { ...slot })) as T[];
}

function cloneEquipment(equipment: Entity["equipment"]): Entity["equipment"] {
  return {
    head: equipment.head === null ? null : { ...equipment.head },
    chest: equipment.chest === null ? null : { ...equipment.chest },
    legs: equipment.legs === null ? null : { ...equipment.legs },
    feet: equipment.feet === null ? null : { ...equipment.feet },
    mainHand: equipment.mainHand === null ? null : { ...equipment.mainHand },
    offHand: equipment.offHand === null ? null : { ...equipment.offHand },
    accessory: equipment.accessory === null ? null : { ...equipment.accessory },
  };
}

function toPlayerRecord(entity: Entity): Omit<PlayerRecord, "key"> {
  return {
    id: entity.id,
    position: { ...entity.position },
    rotation: { ...entity.rotation },
    stats: { ...entity.stats, attributes: { ...entity.stats.attributes } },
    inventory: cloneStackList(entity.inventory),
    hotbar: cloneStackList(entity.hotbar),
    equipment: cloneEquipment(entity.equipment),
    selectedHotbarSlot: entity.selectedHotbarSlot,
    alive: entity.alive,
  };
}

function toPersistedEntity(entity: Entity): PersistedEntity {
  if (entity.kind === "player") {
    throw new Error("player entities belong in the player store, not world.entities");
  }
  return {
    id: entity.id,
    kind: entity.kind,
    position: { ...entity.position },
    rotation: { ...entity.rotation },
    stats: { ...entity.stats, attributes: { ...entity.stats.attributes } },
    inventory: cloneStackList(entity.inventory),
    hotbar: cloneStackList(entity.hotbar),
    equipment: cloneEquipment(entity.equipment),
    selectedHotbarSlot: entity.selectedHotbarSlot,
    alive: entity.alive,
  };
}

function entityFromPlayer(player: Omit<PlayerRecord, "key">): Entity {
  return {
    id: player.id,
    kind: "player",
    position: { ...player.position },
    rotation: { ...player.rotation },
    stats: { ...player.stats, attributes: { ...player.stats.attributes } },
    inventory: cloneStackList(player.inventory),
    hotbar: cloneStackList(player.hotbar),
    equipment: cloneEquipment(player.equipment),
    selectedHotbarSlot: player.selectedHotbarSlot,
    alive: player.alive,
  };
}

function entityFromPersisted(entity: PersistedEntity): Entity {
  return {
    id: entity.id,
    kind: entity.kind,
    position: { ...entity.position },
    rotation: { ...entity.rotation },
    stats: { ...entity.stats, attributes: { ...entity.stats.attributes } },
    inventory: cloneStackList(entity.inventory),
    hotbar: cloneStackList(entity.hotbar),
    equipment: cloneEquipment(entity.equipment),
    selectedHotbarSlot: entity.selectedHotbarSlot,
    alive: entity.alive,
  };
}

/**
 * Build a journal-only persist snapshot from a live simulation world.
 * Uses the sim serialize surface, then *drops* generated chunk payloads so the
 * on-disk form is seed + edit journals (+ player / containers).
 */
export function snapshotFromSimulation(
  world: SimulationWorld,
  containers: readonly ContainerRecord[] = [],
): PersistSnapshot {
  const dto = serializeSimulationWorld(world);
  return snapshotFromDto(dto, containers);
}

/**
 * Same as {@link snapshotFromSimulation} but starting from an already-serialized DTO.
 * Asserts we never carry terrain chunk/block blobs into the persist payload.
 */
export function snapshotFromDto(
  dto: SimulationWorldDto,
  containers: readonly ContainerRecord[] = [],
): PersistSnapshot {
  const playerEntity = dto.entities.find((entity) => entity.kind === "player");
  if (!playerEntity) throw new Error("simulation save is missing a player entity");

  const others = dto.entities
    .filter((entity) => entity.kind !== "player")
    .map(toPersistedEntity);

  const columns = groupEditsByColumn(dto.terrain.edits);

  const world: Omit<WorldRecord, "key"> = {
    schemaVersion: PERSIST_SCHEMA_VERSION,
    seed: dto.seed,
    tick: dto.tick,
    spawn: { ...dto.spawnPoint },
    rng: { seed: dto.rng.seed, state: dto.rng.state },
    entityIdCounter: dto.entityIdCounter,
    reservedEntityIds: [...dto.reservedEntityIds],
    entities: others,
  };

  return {
    schemaVersion: PERSIST_SCHEMA_VERSION,
    world,
    player: toPlayerRecord(playerEntity),
    columns,
    containers: containers.map((container) => ({
      key: container.key,
      x: container.x,
      y: container.y,
      z: container.z,
      inventory: cloneStackList(container.inventory),
    })),
  };
}

/**
 * Convert a persist snapshot back into a SimulationWorldDto suitable for
 * `hydrateSimulationWorld`. Terrain chunks are always empty — the caller must
 * regenerate base terrain and {@link replaySnapshotEdits} first.
 */
export function dtoFromSnapshot(snapshot: PersistSnapshot): SimulationWorldDto {
  const edits = flattenColumnJournals(snapshot.columns);
  const player = entityFromPlayer(snapshot.player);
  const others = snapshot.world.entities.map(entityFromPersisted);
  const entities = [player, ...others];
  return {
    version: 1,
    terrain: {
      seed: snapshot.world.seed,
      tick: snapshot.world.tick,
      edits,
      chunks: [],
    },
    seed: snapshot.world.seed,
    tick: snapshot.world.tick,
    rng: { seed: snapshot.world.rng.seed, state: snapshot.world.rng.state },
    entityIdCounter: snapshot.world.entityIdCounter,
    reservedEntityIds: [...snapshot.world.reservedEntityIds],
    entities,
    spawnPoint: { ...snapshot.world.spawn },
  };
}

/** All edits from a snapshot, ordered by tick. */
export function editsFromSnapshot(snapshot: PersistSnapshot): BlockEdit[] {
  return flattenColumnJournals(snapshot.columns);
}

/**
 * Approximate UTF-16 byte size of the *stored* payload (no terrain chunks).
 * Tests use this to prove generating many chunks does not bloat saves.
 */
export function estimateSnapshotBytes(snapshot: PersistSnapshot): number {
  // Explicitly omit any field that could hold generated terrain.
  const payload = {
    schemaVersion: snapshot.schemaVersion,
    world: snapshot.world,
    player: snapshot.player,
    columns: snapshot.columns,
    containers: snapshot.containers,
  };
  return JSON.stringify(payload).length * 2;
}

/** Structural guard: snapshots must never carry dense generated terrain. */
export function assertJournalOnly(snapshot: PersistSnapshot): void {
  const worldAny = snapshot.world as unknown as Record<string, unknown>;
  if ("chunks" in worldAny || "terrain" in worldAny) {
    throw new Error("persist world record must not contain terrain chunks");
  }
  for (const column of snapshot.columns) {
    for (const edit of column.edits) {
      if (
        typeof edit.x !== "number"
        || typeof edit.y !== "number"
        || typeof edit.z !== "number"
        || typeof edit.id !== "number"
        || typeof edit.tick !== "number"
      ) {
        throw new Error("persist snapshot contains non-journal terrain data");
      }
    }
    const columnAny = column as unknown as Record<string, unknown>;
    if ("blocks" in columnAny || "lights" in columnAny || "chunks" in columnAny) {
      throw new Error("column journal must not contain dense chunk payloads");
    }
  }
}

export type { ColumnEditRecord, ContainerRecord, PersistSnapshot };
