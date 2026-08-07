/**
 * Persistence — IndexedDB save/load of seed + per-column edit journals.
 * See docs/ARCHITECTURE.md §7.
 */

export {
  PersistError,
  PersistQuotaExceededError,
  PersistSchemaVersionError,
  PersistUpgradeBlockedError,
  classifyIdbError,
} from "./errors";
export type { PersistErrorCode } from "./errors";

export {
  AUTOSAVE_INTERVAL_MS,
  AutosaveController,
} from "./autosave";
export type { AutosaveDocument, AutosaveOptions } from "./autosave";

export {
  openDatabase,
  deleteDatabase,
} from "./idb";
export type { OpenDatabaseOptions, IdbFactory } from "./idb";

export {
  columnKey,
  blockToColumn,
  groupEditsByColumn,
  flattenColumnJournals,
  replayEdits,
  estimateJournalBytes,
} from "./journal";

export {
  registerMigration,
  clearMigrations,
  migrateSnapshot,
} from "./schema";

export {
  snapshotFromSimulation,
  snapshotFromDto,
  dtoFromSnapshot,
  editsFromSnapshot,
  estimateSnapshotBytes,
  assertJournalOnly,
} from "./snapshot";

export {
  WorldSaveStore,
  saveWorld,
  loadWorld,
} from "./store";
export type { WorldSaveStoreOptions } from "./store";

export {
  PERSIST_SCHEMA_VERSION,
  PERSIST_DB_NAME,
  PERSIST_DB_VERSION,
  STORE_WORLD,
  STORE_EDITS,
  STORE_PLAYER,
  STORE_CONTAINERS,
  WORLD_RECORD_KEY,
  PLAYER_RECORD_KEY,
} from "./types";
export type {
  WorldRecord,
  PlayerRecord,
  ColumnEditRecord,
  ContainerRecord,
  PersistedEntity,
  PersistSnapshot,
  PersistMigration,
  JournalTarget,
  PersistSchemaVersion,
} from "./types";
