import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyCommand } from "../../src/sim/command";
import {
  createSimulationWorld,
  hydrateSimulationWorld,
  serializeSimulationWorld,
  type SimulationWorld,
} from "../../src/sim/entity";
import { PaletteSubChunk } from "../../src/sim/world/palette";
import { CHUNK_SIZE } from "../../src/sim/world/constants";
import { VoxelWorld } from "../../src/sim/world/world";
import type { BlockEdit } from "../../src/sim/world/types";
import {
  AUTOSAVE_INTERVAL_MS,
  AutosaveController,
  PersistQuotaExceededError,
  PersistSchemaVersionError,
  PersistUpgradeBlockedError,
  WorldSaveStore,
  assertJournalOnly,
  clearMigrations,
  dtoFromSnapshot,
  editsFromSnapshot,
  estimateSnapshotBytes,
  flattenColumnJournals,
  groupEditsByColumn,
  migrateSnapshot,
  registerMigration,
  replayEdits,
  snapshotFromSimulation,
  PERSIST_SCHEMA_VERSION,
  type PersistSnapshot,
  type ContainerRecord,
} from "../../src/persist";
import {
  installFakeIndexedDB,
  resetFakeIndexedDB,
  setFakeQuotaExceeded,
  setFakeUpgradeBlocked,
} from "./fake-idb";

const DB_NAME = "vibe-world-test";

/** Fill a column with a deterministic "generated" pattern based on seed. */
function generateColumn(world: VoxelWorld, cx: number, cz: number, seed: number): void {
  for (let cy = 0; cy < 8; cy += 1) {
    const chunk = new PaletteSubChunk(0);
    for (let ly = 0; ly < CHUNK_SIZE; ly += 1) {
      for (let lz = 0; lz < CHUNK_SIZE; lz += 1) {
        for (let lx = 0; lx < CHUNK_SIZE; lx += 1) {
          const y = cy * CHUNK_SIZE + ly;
          // Simple layered terrain: stone below 40, dirt 40-48, grass 48, air above.
          let id = 0;
          if (y < 40) id = 1; // stone
          else if (y < 48) id = 2; // dirt
          else if (y === 48) id = 3; // grass
          // Sprinkle a seed-dependent block so regeneration is non-trivial.
          if (y === 20 && ((lx + lz + cx + cz + seed) % 17) === 0) id = 4;
          if (id !== 0) chunk.set(lx, ly, lz, id);
        }
      }
    }
    world.loadChunk({ cx, cy, cz }, chunk);
  }
}

function loadNeighborhood(world: VoxelWorld, seed: number, columns: Array<{ cx: number; cz: number }>): void {
  for (const { cx, cz } of columns) generateColumn(world, cx, cz, seed);
}

function makeSim(seed: number, columns: Array<{ cx: number; cz: number }> = [{ cx: 0, cz: 0 }]): {
  terrain: VoxelWorld;
  world: SimulationWorld;
} {
  const terrain = new VoxelWorld(seed);
  loadNeighborhood(terrain, seed, columns);
  const world = createSimulationWorld(terrain, seed, {
    spawnPoint: { x: 8, y: 50, z: 8 },
  });
  return { terrain, world };
}

function allBlocksInColumns(
  world: { getBlock(x: number, y: number, z: number): number },
  columns: Array<{ cx: number; cz: number }>,
): Map<string, number> {
  const map = new Map<string, number>();
  for (const { cx, cz } of columns) {
    for (let y = 0; y < 256; y += 1) {
      for (let lz = 0; lz < CHUNK_SIZE; lz += 1) {
        for (let lx = 0; lx < CHUNK_SIZE; lx += 1) {
          const x = cx * CHUNK_SIZE + lx;
          const z = cz * CHUNK_SIZE + lz;
          map.set(`${x},${y},${z}`, world.getBlock(x, y, z));
        }
      }
    }
  }
  return map;
}

beforeEach(() => {
  resetFakeIndexedDB();
  installFakeIndexedDB();
  clearMigrations();
  setFakeQuotaExceeded(false);
  setFakeUpgradeBlocked(false);
});

afterEach(() => {
  clearMigrations();
  resetFakeIndexedDB();
});

describe("edit journals", () => {
  it("groups edits by column and orders them by tick", () => {
    const edits: BlockEdit[] = [
      { x: 40, y: 1, z: 1, id: 9, tick: 3 },
      { x: 1, y: 1, z: 1, id: 5, tick: 1 },
      { x: 2, y: 1, z: 2, id: 6, tick: 2 },
      { x: 33, y: 1, z: 1, id: 7, tick: 1 },
    ];
    const columns = groupEditsByColumn(edits);
    expect(columns.map((c) => c.key)).toEqual(["0,0", "1,0"]);
    expect(columns[0]!.edits.map((e) => e.tick)).toEqual([1, 2]);
    expect(columns[1]!.edits.map((e) => e.id)).toEqual([7, 9]);
    const flat = flattenColumnJournals(columns);
    expect(flat.map((e) => e.tick)).toEqual([1, 1, 2, 3]);
  });

  it("replays journals idempotently", () => {
    const seed = 99;
    const terrain = new VoxelWorld(seed);
    generateColumn(terrain, 0, 0, seed);
    const base = terrain.getBlock(5, 48, 5);

    const edits: BlockEdit[] = [
      { x: 5, y: 48, z: 5, id: 10, tick: 1 },
      { x: 5, y: 49, z: 5, id: 11, tick: 2 },
      { x: 5, y: 48, z: 5, id: 12, tick: 3 },
    ];
    replayEdits(terrain, edits);
    expect(terrain.getBlock(5, 48, 5)).toBe(12);
    expect(terrain.getBlock(5, 49, 5)).toBe(11);
    expect(base).not.toBe(12);

    // Second replay — same final world.
    const afterFirst = allBlocksInColumns(terrain, [{ cx: 0, cz: 0 }]);
    replayEdits(terrain, edits);
    const afterSecond = allBlocksInColumns(terrain, [{ cx: 0, cz: 0 }]);
    expect(afterSecond).toEqual(afterFirst);
  });
});

describe("snapshot is journal-only (never stores generated terrain)", () => {
  it("keeps payload small after generating many chunks but editing few blocks", () => {
    const seed = 1234;
    const columns: Array<{ cx: number; cz: number }> = [];
    for (let cz = 0; cz < 4; cz += 1) {
      for (let cx = 0; cx < 4; cx += 1) columns.push({ cx, cz });
    }
    // 4×4 columns × 8 sub-chunks = 128 chunks of dense terrain in memory.
    const { world } = makeSim(seed, columns);
    const playerId = world.entities.find((e) => e.kind === "player")!.id;

    applyCommand(world, { type: "Tick" }, 1);
    // Only three block edits across the whole world.
    applyCommand(world, { type: "PlaceBlock", entityId: playerId, position: { x: 5, y: 49, z: 5 }, blockId: 7 }, 1);
    applyCommand(world, { type: "PlaceBlock", entityId: playerId, position: { x: 40, y: 49, z: 40 }, blockId: 8 }, 1);
    applyCommand(world, { type: "BreakBlock", entityId: playerId, position: { x: 5, y: 48, z: 5 }, toolSlot: null }, 1);

    const fullDto = serializeSimulationWorld(world);
    // Sim serialize may include dense chunks — that is the thing we must NOT store.
    const denseChunkBytes = JSON.stringify(fullDto.terrain.chunks).length * 2;
    expect(denseChunkBytes).toBeGreaterThan(100_000);

    const snapshot = snapshotFromSimulation(world);
    assertJournalOnly(snapshot);
    expect(snapshot.columns.length).toBeGreaterThan(0);
    expect(snapshot.columns.every((c) => c.edits.length > 0)).toBe(true);

    const journalBytes = estimateSnapshotBytes(snapshot);
    // Journal payload must be tiny relative to generated terrain.
    expect(journalBytes).toBeLessThan(50_000);
    expect(journalBytes).toBeLessThan(denseChunkBytes / 20);

    // Explicitly: no chunk arrays in the snapshot graph.
    expect(JSON.stringify(snapshot)).not.toMatch(/"chunks"\s*:/);
  });
});

describe("WorldSaveStore save/load round-trip", () => {
  it("edits, saves, drops state, loads, and matches every block", async () => {
    const seed = 42;
    const columns = [
      { cx: 0, cz: 0 },
      { cx: 1, cz: 0 },
      { cx: 0, cz: 1 },
    ];
    const { world: original } = makeSim(seed, columns);
    const playerId = original.entities.find((e) => e.kind === "player")!.id;

    applyCommand(original, { type: "Tick" }, 1);
    applyCommand(original, { type: "PlaceBlock", entityId: playerId, position: { x: 4, y: 49, z: 4 }, blockId: 9 }, 1);
    applyCommand(original, { type: "PlaceBlock", entityId: playerId, position: { x: 35, y: 50, z: 3 }, blockId: 10 }, 1);
    applyCommand(original, { type: "BreakBlock", entityId: playerId, position: { x: 4, y: 48, z: 4 }, toolSlot: null }, 1);
    applyCommand(original, { type: "Tick" }, 2);
    applyCommand(original, { type: "PlaceBlock", entityId: playerId, position: { x: 10, y: 51, z: 10 }, blockId: 11 }, 2);

    const editedBefore = allBlocksInColumns(original.terrain, columns);
    expect(original.terrain.getBlock(4, 49, 4)).toBe(9);
    expect(original.terrain.getBlock(4, 48, 4)).toBe(0);

    const containers: ContainerRecord[] = [
      {
        key: "4,49,4",
        x: 4,
        y: 49,
        z: 4,
        inventory: Array.from({ length: 36 }, (_, i) => (i === 0 ? { itemId: "ore", quantity: 3 } : null)),
      },
    ];

    const store = new WorldSaveStore({ name: DB_NAME, factory: indexedDB });
    await store.open();
    const saved = await store.saveSimulation(original, containers);
    assertJournalOnly(saved);
    store.close();

    // Drop ALL state — fresh terrain regenerated from seed only.
    const regenerated = new VoxelWorld(seed);
    loadNeighborhood(regenerated, seed, columns);
    // Prove base terrain is not the edited world.
    expect(regenerated.getBlock(4, 49, 4)).toBe(0);
    expect(regenerated.getBlock(4, 48, 4)).not.toBe(0);

    const store2 = new WorldSaveStore({ name: DB_NAME, factory: indexedDB });
    await store2.open();
    const loaded = await store2.load();
    expect(loaded).not.toBeNull();
    expect(loaded!.world.seed).toBe(seed);
    expect(loaded!.containers).toHaveLength(1);
    expect(loaded!.containers[0]!.inventory[0]).toEqual({ itemId: "ore", quantity: 3 });

    // Replay journals over regenerated terrain.
    replayEdits(regenerated, editsFromSnapshot(loaded!));
    if (regenerated.tick < loaded!.world.tick) regenerated.setTick(loaded!.world.tick);

    const afterReplay = allBlocksInColumns(regenerated, columns);
    expect(afterReplay).toEqual(editedBefore);

    // Full sim hydrate path also works.
    const dto = dtoFromSnapshot(loaded!);
    const restored = hydrateSimulationWorld(regenerated, dto);
    expect(restored.terrain.getBlock(4, 49, 4)).toBe(9);
    expect(restored.terrain.getBlock(35, 50, 3)).toBe(10);
    expect(restored.terrain.getBlock(10, 51, 10)).toBe(11);
    expect(restored.terrain.getBlock(4, 48, 4)).toBe(0);
    expect(restored.spawnPoint).toEqual(original.spawnPoint);
    expect(restored.entities.find((e) => e.kind === "player")!.id).toBe(playerId);

    // loadInto convenience
    const regenerated2 = new VoxelWorld(seed);
    loadNeighborhood(regenerated2, seed, columns);
    const viaLoadInto = await store2.loadInto(regenerated2);
    expect(viaLoadInto).not.toBeNull();
    expect(viaLoadInto!.terrain.getBlock(4, 49, 4)).toBe(9);
    store2.close();
  });

  it("returns null when nothing has been saved", async () => {
    const store = new WorldSaveStore({ name: DB_NAME, factory: indexedDB });
    await store.open();
    expect(await store.load()).toBeNull();
    store.close();
  });
});

describe("schema versioning", () => {
  it("accepts the current schema version", async () => {
    const { world } = makeSim(7);
    const store = new WorldSaveStore({ name: DB_NAME, factory: indexedDB });
    await store.open();
    await store.saveSimulation(world);
    const loaded = await store.load();
    expect(loaded!.schemaVersion).toBe(PERSIST_SCHEMA_VERSION);
    store.close();
  });

  it("fails closed on an unknown future version", async () => {
    const { world } = makeSim(7);
    const store = new WorldSaveStore({ name: DB_NAME, factory: indexedDB });
    await store.open();
    const snap = snapshotFromSimulation(world);
    const future: PersistSnapshot = {
      ...snap,
      schemaVersion: PERSIST_SCHEMA_VERSION + 10,
      world: { ...snap.world, schemaVersion: PERSIST_SCHEMA_VERSION + 10 },
    };
    await store.save(future);
    await expect(store.load()).rejects.toBeInstanceOf(PersistSchemaVersionError);
    await expect(store.load()).rejects.toThrow(/Unsupported save schema version/);
    store.close();
  });

  it("runs a registered migration hook for past versions", async () => {
    const { world } = makeSim(8);
    const snap = snapshotFromSimulation(world);

    registerMigration(1, (snapshot) => ({
      ...snapshot,
      schemaVersion: 2,
      world: {
        ...snapshot.world,
        schemaVersion: 2,
        spawn: {
          x: snapshot.world.spawn.x + 1000,
          y: snapshot.world.spawn.y,
          z: snapshot.world.spawn.z,
        },
      },
    }));

    // Target version 2 exercises the hook without shipping production v2 yet.
    const migrated = await migrateSnapshot(snap, 2);
    expect(migrated.schemaVersion).toBe(2);
    expect(migrated.world.spawn.x).toBe(snap.world.spawn.x + 1000);
  });

  it("fails closed when a past version has no migration hook", async () => {
    const { world } = makeSim(8);
    const snap = snapshotFromSimulation(world);
    clearMigrations();
    await expect(migrateSnapshot(snap, 2)).rejects.toBeInstanceOf(PersistSchemaVersionError);
    await expect(migrateSnapshot(snap, 2)).rejects.toThrow(/No migration registered/);
    expect(() => registerMigration(0, (s) => s)).toThrow(/positive/);
  });
});

describe("autosave", () => {
  it("fires on a 30s interval and on visibilitychange, debounced and non-blocking", async () => {
    vi.useFakeTimers();
    const saves: number[] = [];
    let gate: Promise<void> | null = null;
    let releaseGate: (() => void) | undefined;

    const docListeners = new Map<string, Set<() => void>>();
    const fakeDoc = {
      visibilityState: "visible",
      addEventListener(type: "visibilitychange", listener: () => void) {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(listener);
      },
      removeEventListener(type: "visibilitychange", listener: () => void) {
        docListeners.get(type)?.delete(listener);
      },
    };

    const controller = new AutosaveController(
      async () => {
        saves.push(saves.length + 1);
        if (gate) await gate;
      },
      {
        intervalMs: AUTOSAVE_INTERVAL_MS,
        document: fakeDoc,
        setInterval: setInterval as typeof setInterval,
        clearInterval: clearInterval as typeof clearInterval,
      },
    );

    controller.start();
    expect(saves).toHaveLength(0);

    // Interval fire
    await vi.advanceTimersByTimeAsync(AUTOSAVE_INTERVAL_MS);
    expect(saves).toHaveLength(1);

    // visibilitychange → hidden
    fakeDoc.visibilityState = "hidden";
    for (const listener of docListeners.get("visibilitychange") ?? []) listener();
    await Promise.resolve();
    expect(saves).toHaveLength(2);

    // Debounce: overlapping saves cannot interleave
    gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    controller.requestSave();
    // Let the first delayed save start
    await Promise.resolve();
    expect(controller.saving).toBe(true);
    expect(saves).toHaveLength(3);

    controller.requestSave();
    controller.requestSave();
    expect(controller.queued).toBe(true);
    // Caller was not blocked.
    expect(controller.saving).toBe(true);

    const release = releaseGate;
    gate = null;
    releaseGate = undefined;
    release?.();
    await controller.flush();
    // Coalesced follow-up ran once more after the gated save.
    expect(saves.length).toBeGreaterThanOrEqual(4);
    expect(controller.saving).toBe(false);

    // requestSave never returns a promise the caller must await
    const ret = controller.requestSave() as unknown;
    expect(ret).toBeUndefined();
    await controller.flush();

    controller.stop();
    const countAfterStop = saves.length;
    await vi.advanceTimersByTimeAsync(AUTOSAVE_INTERVAL_MS * 2);
    expect(saves.length).toBe(countAfterStop);

    vi.useRealTimers();
  });
});

describe("typed IndexedDB errors", () => {
  it("surfaces quota exceeded as PersistQuotaExceededError", async () => {
    const { world } = makeSim(3);
    const store = new WorldSaveStore({ name: DB_NAME, factory: indexedDB });
    await store.open();
    setFakeQuotaExceeded(true);
    await expect(store.saveSimulation(world)).rejects.toBeInstanceOf(PersistQuotaExceededError);
    store.close();
  });

  it("surfaces blocked upgrade as PersistUpgradeBlockedError", async () => {
    // Open a connection at v1 so an upgrade can be blocked.
    const store1 = new WorldSaveStore({ name: DB_NAME, factory: indexedDB, version: 1 });
    await store1.open();
    setFakeUpgradeBlocked(true);

    const store2 = new WorldSaveStore({
      name: DB_NAME,
      factory: indexedDB,
      version: 2,
      upgradeBlockTimeoutMs: 20,
    });
    await expect(store2.open()).rejects.toBeInstanceOf(PersistUpgradeBlockedError);
    store1.close();
  });
});
