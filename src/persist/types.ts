import type { BlockEdit } from "../sim/world/types";
import type { Equipment } from "../sim/entity/equipment";
import type { Hotbar, Inventory } from "../sim/entity/inventory";
import type { Stats } from "../sim/entity/stats";
import type { Vec3 } from "../sim/entity/types";
import type { RngState } from "../sim/rng";

/** Current on-disk schema. Bump only with a migration that can read the prior version. */
export const PERSIST_SCHEMA_VERSION = 1 as const;

export type PersistSchemaVersion = typeof PERSIST_SCHEMA_VERSION;

/** IndexedDB database name used by the game. */
export const PERSIST_DB_NAME = "vibe-world";

/** IndexedDB schema version (object-store layout). Independent of save payload version. */
export const PERSIST_DB_VERSION = 1 as const;

export const STORE_WORLD = "world";
export const STORE_EDITS = "edits";
export const STORE_PLAYER = "player";
export const STORE_CONTAINERS = "containers";

export const WORLD_RECORD_KEY = "default";
export const PLAYER_RECORD_KEY = "default";

/** world store: seed, time, spawn, and sim bookkeeping needed to resume. */
export interface WorldRecord {
  readonly key: typeof WORLD_RECORD_KEY;
  readonly schemaVersion: number;
  readonly seed: number;
  readonly tick: number;
  readonly spawn: Vec3;
  readonly rng: RngState;
  readonly entityIdCounter: number;
  readonly reservedEntityIds: readonly number[];
  /** Non-player entities kept so a full reload can resume combat/pickups later. */
  readonly entities: readonly PersistedEntity[];
}

/** player store: position, inventory, equipment, stats. */
export interface PlayerRecord {
  readonly key: typeof PLAYER_RECORD_KEY;
  readonly id: number;
  readonly position: Vec3;
  readonly rotation: { readonly yaw: number; readonly pitch: number };
  readonly stats: Stats;
  readonly inventory: Inventory;
  readonly hotbar: Hotbar;
  readonly equipment: Equipment;
  readonly selectedHotbarSlot: number;
  readonly alive: boolean;
}

/**
 * edits store: one row per column. Journals are ordered by tick and never
 * contain generated base terrain — only player/world mutations.
 */
export interface ColumnEditRecord {
  /** Column key `"cx,cz"`. */
  readonly key: string;
  readonly cx: number;
  readonly cz: number;
  readonly edits: readonly BlockEdit[];
}

/** containers store: chest / workbench inventories keyed by world position. */
export interface ContainerRecord {
  /** `"x,y,z"` block coordinate key. */
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly inventory: Inventory;
}

export interface PersistedEntity {
  readonly id: number;
  readonly kind: "hostile" | "pickup";
  readonly position: Vec3;
  readonly rotation: { readonly yaw: number; readonly pitch: number };
  readonly stats: Stats;
  readonly inventory: Inventory;
  readonly hotbar: Hotbar;
  readonly equipment: Equipment;
  readonly selectedHotbarSlot: number;
  readonly alive: boolean;
}

/**
 * In-memory save payload assembled before write / after read.
 * Deliberately omits generated terrain chunks.
 */
export interface PersistSnapshot {
  readonly schemaVersion: number;
  readonly world: Omit<WorldRecord, "key">;
  readonly player: Omit<PlayerRecord, "key">;
  readonly columns: readonly ColumnEditRecord[];
  readonly containers: readonly ContainerRecord[];
}

/** Mutable world surface required to replay a journal. */
export interface JournalTarget {
  readonly seed: number;
  readonly tick: number;
  setTick?(tick: number): void;
  setBlock(x: number, y: number, z: number, id: number): number | null;
  getBlock(x: number, y: number, z: number): number;
}

/** Hook for upgrading on-disk records from `fromVersion` toward the current schema. */
export type PersistMigration = (
  snapshot: PersistSnapshot,
  fromVersion: number,
) => PersistSnapshot | Promise<PersistSnapshot>;
