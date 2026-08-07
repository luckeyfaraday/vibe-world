import {
  hydrateSimulationWorld,
  type SimulationWorld,
  type SimulationWorldDto,
} from "../sim/entity/world-state";
import type { World } from "../sim/world/types";
import { classifyIdbError, PersistError } from "./errors";
import { openDatabase, type OpenDatabaseOptions } from "./idb";
import { editsFromSnapshot, dtoFromSnapshot, snapshotFromSimulation } from "./snapshot";
import { migrateSnapshot } from "./schema";
import { replayEdits } from "./journal";
import {
  PLAYER_RECORD_KEY,
  STORE_CONTAINERS,
  STORE_EDITS,
  STORE_PLAYER,
  STORE_WORLD,
  WORLD_RECORD_KEY,
  type ColumnEditRecord,
  type ContainerRecord,
  type PersistSnapshot,
  type PlayerRecord,
  type WorldRecord,
} from "./types";

export interface WorldSaveStoreOptions extends OpenDatabaseOptions {}

function runTransaction(
  db: IDBDatabase,
  storeNames: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(storeNames, mode);
    } catch (error) {
      reject(classifyIdbError(error));
      return;
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(classifyIdbError(tx.error ?? new Error("IndexedDB transaction failed")));
    tx.onabort = () => reject(classifyIdbError(tx.error ?? new Error("IndexedDB transaction aborted")));
    try {
      work(tx);
    } catch (error) {
      try {
        tx.abort();
      } catch {
        // ignore
      }
      reject(classifyIdbError(error));
    }
  });
}

/**
 * IndexedDB-backed save game. Four stores: world, edits, player, containers.
 * Writes never include generated terrain — only seed + per-column journals.
 */
export class WorldSaveStore {
  private db: IDBDatabase | null = null;
  private readonly options: WorldSaveStoreOptions;

  constructor(options: WorldSaveStoreOptions = {}) {
    this.options = options;
  }

  async open(): Promise<void> {
    if (this.db) return;
    this.db = await openDatabase(this.options);
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }

  private requireDb(): IDBDatabase {
    if (!this.db) throw new PersistError("unavailable", "WorldSaveStore is not open");
    return this.db;
  }

  /**
   * Persist a snapshot. Only seed + journals + player/containers are written —
   * never dense terrain chunks.
   */
  async save(snapshot: PersistSnapshot): Promise<void> {
    const db = this.requireDb();
    const worldRecord: WorldRecord = {
      key: WORLD_RECORD_KEY,
      schemaVersion: snapshot.schemaVersion,
      seed: snapshot.world.seed,
      tick: snapshot.world.tick,
      spawn: snapshot.world.spawn,
      rng: snapshot.world.rng,
      entityIdCounter: snapshot.world.entityIdCounter,
      reservedEntityIds: snapshot.world.reservedEntityIds,
      entities: snapshot.world.entities,
    };
    const playerRecord: PlayerRecord = {
      key: PLAYER_RECORD_KEY,
      ...snapshot.player,
    };

    try {
      await runTransaction(
        db,
        [STORE_WORLD, STORE_EDITS, STORE_PLAYER, STORE_CONTAINERS],
        "readwrite",
        (tx) => {
          const worldStore = tx.objectStore(STORE_WORLD);
          const editsStore = tx.objectStore(STORE_EDITS);
          const playerStore = tx.objectStore(STORE_PLAYER);
          const containerStore = tx.objectStore(STORE_CONTAINERS);

          worldStore.put(worldRecord);
          playerStore.put(playerRecord);

          // Clear then put inside onsuccess so the transaction stays alive and
          // puts cannot race the clear. No await between IDB ops.
          const clearEdits = editsStore.clear();
          clearEdits.onsuccess = () => {
            for (const column of snapshot.columns) {
              editsStore.put(column);
            }
          };
          clearEdits.onerror = () => {
            // transaction onerror handles it
          };

          const clearContainers = containerStore.clear();
          clearContainers.onsuccess = () => {
            for (const container of snapshot.containers) {
              containerStore.put(container);
            }
          };
        },
      );
    } catch (error) {
      throw classifyIdbError(error);
    }
  }

  /** Serialize a live simulation and save it (journal-only). */
  async saveSimulation(
    world: SimulationWorld,
    containers: readonly ContainerRecord[] = [],
  ): Promise<PersistSnapshot> {
    const snapshot = snapshotFromSimulation(world, containers);
    await this.save(snapshot);
    return snapshot;
  }

  /**
   * Load a snapshot from IndexedDB, run schema migrations, and return it.
   * Returns null when no world has been saved yet.
   */
  async load(): Promise<PersistSnapshot | null> {
    const db = this.requireDb();
    try {
      const result = await new Promise<{
        world: WorldRecord | undefined;
        player: PlayerRecord | undefined;
        columns: ColumnEditRecord[];
        containers: ContainerRecord[];
      }>((resolve, reject) => {
        let tx: IDBTransaction;
        try {
          tx = db.transaction([STORE_WORLD, STORE_EDITS, STORE_PLAYER, STORE_CONTAINERS], "readonly");
        } catch (error) {
          reject(classifyIdbError(error));
          return;
        }

        const worldStore = tx.objectStore(STORE_WORLD);
        const editsStore = tx.objectStore(STORE_EDITS);
        const playerStore = tx.objectStore(STORE_PLAYER);
        const containerStore = tx.objectStore(STORE_CONTAINERS);

        const worldReq = worldStore.get(WORLD_RECORD_KEY);
        const playerReq = playerStore.get(PLAYER_RECORD_KEY);
        const editsReq = editsStore.getAll();
        const containersReq = containerStore.getAll();

        tx.oncomplete = () => {
          resolve({
            world: worldReq.result as WorldRecord | undefined,
            player: playerReq.result as PlayerRecord | undefined,
            columns: (editsReq.result as ColumnEditRecord[]) ?? [],
            containers: (containersReq.result as ContainerRecord[]) ?? [],
          });
        };
        tx.onerror = () => reject(classifyIdbError(tx.error ?? new Error("load transaction failed")));
        tx.onabort = () => reject(classifyIdbError(tx.error ?? new Error("load transaction aborted")));
      });

      if (!result.world) return null;
      if (!result.player) {
        throw new PersistError("invalid", "Save is missing player record");
      }

      const snapshot: PersistSnapshot = {
        schemaVersion: result.world.schemaVersion,
        world: {
          schemaVersion: result.world.schemaVersion,
          seed: result.world.seed,
          tick: result.world.tick,
          spawn: result.world.spawn,
          rng: result.world.rng,
          entityIdCounter: result.world.entityIdCounter,
          reservedEntityIds: result.world.reservedEntityIds,
          entities: result.world.entities ?? [],
        },
        player: {
          id: result.player.id,
          position: result.player.position,
          rotation: result.player.rotation,
          stats: result.player.stats,
          inventory: result.player.inventory,
          hotbar: result.player.hotbar,
          equipment: result.player.equipment,
          selectedHotbarSlot: result.player.selectedHotbarSlot,
          alive: result.player.alive,
        },
        columns: result.columns,
        containers: result.containers,
      };

      return migrateSnapshot(snapshot);
    } catch (error) {
      throw classifyIdbError(error);
    }
  }

  /**
   * Load, migrate, replay journals onto a *regenerated* terrain world, then
   * hydrate a SimulationWorld. The terrain argument must already contain base
   * terrain for every column that has edits (and any other columns the caller
   * wants resident).
   */
  async loadInto(
    terrain: World,
    hydrate: (terrain: World, dto: SimulationWorldDto) => SimulationWorld = hydrateSimulationWorld,
  ): Promise<SimulationWorld | null> {
    const snapshot = await this.load();
    if (!snapshot) return null;
    if (terrain.seed !== snapshot.world.seed) {
      throw new PersistError(
        "invalid",
        `Terrain seed ${terrain.seed} does not match saved seed ${snapshot.world.seed}`,
      );
    }

    const editable = terrain as World & { setTick?(tick: number): void };
    replayEdits(editable, editsFromSnapshot(snapshot));
    if (typeof editable.setTick === "function" && editable.tick < snapshot.world.tick) {
      editable.setTick(snapshot.world.tick);
    }

    const dto = dtoFromSnapshot(snapshot);
    return hydrate(terrain, dto);
  }
}

/**
 * One-shot helpers for callers that do not want to manage a store instance.
 */
export async function saveWorld(
  world: SimulationWorld,
  options: WorldSaveStoreOptions & { containers?: readonly ContainerRecord[] } = {},
): Promise<PersistSnapshot> {
  const store = new WorldSaveStore(options);
  await store.open();
  try {
    return await store.saveSimulation(world, options.containers ?? []);
  } finally {
    store.close();
  }
}

export async function loadWorld(
  options: WorldSaveStoreOptions = {},
): Promise<PersistSnapshot | null> {
  const store = new WorldSaveStore(options);
  await store.open();
  try {
    return await store.load();
  } finally {
    store.close();
  }
}

