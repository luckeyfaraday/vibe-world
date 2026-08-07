import { PersistSchemaVersionError } from "./errors";
import {
  PERSIST_SCHEMA_VERSION,
  type PersistMigration,
  type PersistSnapshot,
} from "./types";

const migrations = new Map<number, PersistMigration>();

/**
 * Register a migration that upgrades a snapshot *from* `fromVersion` to the
 * next version. Migrations run in ascending order until the current schema.
 *
 * Example: to support reading v1 after shipping v2, register
 * `registerMigration(1, (snap) => ({ ...snap, schemaVersion: 2, ... }))`.
 */
export function registerMigration(fromVersion: number, migrate: PersistMigration): void {
  if (!Number.isSafeInteger(fromVersion) || fromVersion < 1) {
    throw new RangeError("migration fromVersion must be a positive safe integer");
  }
  migrations.set(fromVersion, migrate);
}

/** Test helper — clears registered migrations. */
export function clearMigrations(): void {
  migrations.clear();
}

/**
 * Ensure a loaded snapshot is at the target schema version (default:
 * {@link PERSIST_SCHEMA_VERSION}). Unknown future versions fail closed; past
 * versions run registered hooks in ascending order.
 *
 * @param targetVersion - override for tests exercising multi-step migrations
 *   without shipping a higher production schema yet.
 */
export async function migrateSnapshot(
  snapshot: PersistSnapshot,
  targetVersion: number = PERSIST_SCHEMA_VERSION,
): Promise<PersistSnapshot> {
  let current = snapshot;
  let version = current.schemaVersion;

  if (!Number.isSafeInteger(version) || version < 1) {
    throw new PersistSchemaVersionError(version, targetVersion, `Invalid schema version ${String(version)}`);
  }

  if (version > targetVersion) {
    throw new PersistSchemaVersionError(version, targetVersion);
  }

  while (version < targetVersion) {
    const migrate = migrations.get(version);
    if (!migrate) {
      throw new PersistSchemaVersionError(
        version,
        targetVersion,
        `No migration registered from schema version ${version} to ${targetVersion}`,
      );
    }
    current = await migrate(current, version);
    if (!Number.isSafeInteger(current.schemaVersion) || current.schemaVersion <= version) {
      throw new PersistSchemaVersionError(
        current.schemaVersion,
        targetVersion,
        `Migration from ${version} did not advance schemaVersion`,
      );
    }
    version = current.schemaVersion;
  }

  return current;
}
