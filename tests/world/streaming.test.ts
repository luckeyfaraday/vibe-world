import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHUNK_SIZE, WORLD_EXTENT } from "../../src/sim/world/constants";
import { PaletteSubChunk } from "../../src/sim/world/palette";
import type { ChunkPos } from "../../src/sim/world/types";
import { DEFAULT_BLOCKS } from "../../src/sim/world/registry";
import { VoxelWorld } from "../../src/sim/world/world";
import type { BlockMaterialSet } from "../../src/render/materials/BlockMaterial";
import { ChunkStreamer, type ChunkLoader } from "../../src/render/streaming/ChunkStreamer";
import type { MeshWorkerPool } from "../../src/workers/MeshWorkerPool";
import type { MeshingInput, MeshingResult, PackedMeshGroup } from "../../src/render/meshing/types";

const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 2_000);
const materials = {} as BlockMaterialSet;
const workers = {} as MeshWorkerPool;

async function settle(): Promise<void> {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

function emptyMesh(position: MeshingInput["position"]): MeshingResult {
  const group = (): PackedMeshGroup => ({
    attr0: new ArrayBuffer(0),
    attr1: new ArrayBuffer(0),
    attr2: new ArrayBuffer(0),
    indices: new ArrayBuffer(0),
    vertexCount: 0,
    indexCount: 0,
  });
  return { position, groups: [group(), group(), group(), group()], connectivity: new Uint8Array(6) };
}

afterEach(() => vi.restoreAllMocks());

describe("ChunkStreamer loading lifecycle", () => {
  it("filters finite-world edges and keeps resident chunks bounded during a traverse", async () => {
    const world = new VoxelWorld(7);
    const loaded: ChunkPos[] = [];
    const unloaded: ChunkPos[] = [];
    const loader: ChunkLoader = {
      load(position) {
        loaded.push(position);
        return new PaletteSubChunk();
      },
      unload(position) {
        unloaded.push(position);
      },
    };
    const streamer = new ChunkStreamer(world, DEFAULT_BLOCKS, new THREE.Scene(), materials, workers, loader, {
      radius: 2,
      loadsPerFrame: 1_000,
      meshesPerFrame: 0,
      uploadsPerFrame: 0,
    });

    let maximumResident = 0;
    for (const x of [-64, 0, 256, 512, 768, WORLD_EXTENT - 1, WORLD_EXTENT + 64]) {
      camera.position.set(x, 70, 16);
      streamer.update(camera);
      await settle();
      maximumResident = Math.max(maximumResident, world.loadedChunkCount);
      expect(world.loadedChunkCount).toBe(streamer.residentCount);
    }

    expect(loaded.length).toBeGreaterThan(0);
    const chunksPerAxis = WORLD_EXTENT / CHUNK_SIZE;
    expect(loaded.every(({ cx, cz }) => cx >= 0 && cx < chunksPerAxis && cz >= 0 && cz < chunksPerAxis)).toBe(true);
    // The resident set is a sphere of the streaming radius, so bound it by that
    // sphere's volume rather than by a literal. Restating the geometry here is
    // what went stale when COLUMN_HEIGHT moved 8 -> 64.
    expect(maximumResident).toBeLessThanOrEqual(Math.ceil((4 / 3) * Math.PI * 2 ** 3));
    expect(world.loadedChunkCount).toBe(0);
    expect(unloaded.length).toBe(loaded.length);
    streamer.dispose();
  });

  it("captures a synchronous loader throw and always clears loading", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const world = new VoxelWorld(8);
    const loader: ChunkLoader = {
      load() {
        throw new Error("loader exploded");
      },
    };
    const streamer = new ChunkStreamer(world, DEFAULT_BLOCKS, new THREE.Scene(), materials, workers, loader, {
      radius: 0,
      loadsPerFrame: 8,
      meshesPerFrame: 0,
      uploadsPerFrame: 0,
    });

    camera.position.set(16, 70, 16);
    expect(() => streamer.update(camera)).not.toThrow();
    await settle();
    expect(streamer.loadingCount).toBe(0);
    expect(world.loadedChunkCount).toBe(0);
    streamer.dispose();
  });

  it.each(["synchronous", "asynchronous"] as const)(
    "retries a transient %s loader failure while the chunk remains desired",
    async (failureKind) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const world = new VoxelWorld(81);
      const attempts = new Map<string, number>();
      const loader: ChunkLoader = {
        load(position) {
          const key = `${position.cx},${position.cy},${position.cz}`;
          const attempt = (attempts.get(key) ?? 0) + 1;
          attempts.set(key, attempt);
          if (attempt === 1) {
            const error = new Error("transient loader failure");
            if (failureKind === "synchronous") throw error;
            return Promise.reject(error);
          }
          return new PaletteSubChunk();
        },
      };
      const streamer = new ChunkStreamer(world, DEFAULT_BLOCKS, new THREE.Scene(), materials, workers, loader, {
        radius: 0,
        loadsPerFrame: 8,
        meshesPerFrame: 0,
        uploadsPerFrame: 0,
      });

      camera.position.set(16, 70, 16);
      streamer.update(camera);
      await settle();
      expect(streamer.loadingCount).toBe(0);
      expect(streamer.residentCount).toBe(0);

      streamer.update(camera);
      await settle();
      expect([...attempts.values()].every((attempt) => attempt === 2)).toBe(true);
      expect(streamer.residentCount).toBe(1);
      expect(world.loadedChunkCount).toBe(1);
      streamer.dispose();
    },
  );

  it("unloads stale asynchronous loads after a continuous traverse beyond the world edge", async () => {
    const world = new VoxelWorld(82);
    const pending: Array<{
      position: ChunkPos;
      resolve: (chunk: PaletteSubChunk) => void;
    }> = [];
    const unloaded: ChunkPos[] = [];
    const loader: ChunkLoader = {
      load(position) {
        return new Promise<PaletteSubChunk>((resolve) => pending.push({ position, resolve }));
      },
      unload(position) {
        unloaded.push(position);
      },
    };
    const streamer = new ChunkStreamer(world, DEFAULT_BLOCKS, new THREE.Scene(), materials, workers, loader, {
      radius: 0,
      loadsPerFrame: 8,
      meshesPerFrame: 0,
      uploadsPerFrame: 0,
    });

    for (let x = -CHUNK_SIZE; x <= WORLD_EXTENT + CHUNK_SIZE; x += CHUNK_SIZE / 2) {
      camera.position.set(x, 70, 16);
      streamer.update(camera);
    }
    await Promise.resolve();
    expect(pending.length).toBeGreaterThan(0);
    expect(pending.every(({ position }) => position.cx >= 0 && position.cx < WORLD_EXTENT / CHUNK_SIZE)).toBe(true);

    for (const request of pending) request.resolve(new PaletteSubChunk());
    await settle();
    expect(streamer.loadingCount).toBe(0);
    expect(streamer.residentCount).toBe(0);
    expect(world.loadedChunkCount).toBe(0);
    expect(unloaded).toHaveLength(pending.length);
    streamer.dispose();
  });

  it("requeues a resident chunk when meshing rejects", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const world = new VoxelWorld(83);
    const mesh = vi.fn<(input: MeshingInput) => Promise<MeshingResult>>()
      .mockRejectedValueOnce(new Error("transient worker failure"))
      .mockImplementation(async (input) => emptyMesh(input.position));
    const recoveringWorkers = { mesh } as unknown as MeshWorkerPool;
    const streamer = new ChunkStreamer(
      world,
      DEFAULT_BLOCKS,
      new THREE.Scene(),
      materials,
      recoveringWorkers,
      { load: () => new PaletteSubChunk() },
      { radius: 0, loadsPerFrame: 8, meshesPerFrame: 16, uploadsPerFrame: 0 },
    );

    camera.position.set(16, 70, 16);
    streamer.update(camera);
    await settle();
    streamer.update(camera);
    await settle();
    expect(mesh).toHaveBeenCalledTimes(1);

    streamer.update(camera);
    await settle();
    // Exactly one extra call: the single rejected chunk, requeued and retried.
    expect(mesh).toHaveBeenCalledTimes(2);
    streamer.dispose();
  });

  it("returns a loaded chunk to the loader when the world rejects it", async () => {
    class RejectingWorld extends VoxelWorld {
      override loadChunk(): boolean {
        return false;
      }
    }
    const world = new RejectingWorld(9);
    const returned: PaletteSubChunk[] = [];
    const loader: ChunkLoader = {
      load: () => new PaletteSubChunk(1),
      unload: (_position, chunk) => returned.push(chunk),
    };
    const streamer = new ChunkStreamer(world, DEFAULT_BLOCKS, new THREE.Scene(), materials, workers, loader, {
      radius: 0,
      loadsPerFrame: 8,
      meshesPerFrame: 0,
      uploadsPerFrame: 0,
    });

    camera.position.set(16, 70, 16);
    streamer.update(camera);
    await settle();
    expect(returned).toHaveLength(1);
    expect(streamer.loadingCount).toBe(0);
    expect(streamer.residentCount).toBe(0);
    streamer.dispose();
  });

  it("returns a loaded chunk when world adoption throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    class ThrowingWorld extends VoxelWorld {
      override loadChunk(position: ChunkPos, chunk?: PaletteSubChunk): boolean {
        super.loadChunk(position, chunk);
        throw new Error("world adoption exploded");
      }
    }
    const world = new ThrowingWorld(10);
    const returned: PaletteSubChunk[] = [];
    const loader: ChunkLoader = {
      load: () => new PaletteSubChunk(1),
      unload: (_position, chunk) => returned.push(chunk),
    };
    const streamer = new ChunkStreamer(world, DEFAULT_BLOCKS, new THREE.Scene(), materials, workers, loader, {
      radius: 0,
      loadsPerFrame: 8,
      meshesPerFrame: 0,
      uploadsPerFrame: 0,
    });

    camera.position.set(16, 70, 16);
    expect(() => streamer.update(camera)).not.toThrow();
    await settle();
    expect(returned).toHaveLength(1);
    expect(streamer.loadingCount).toBe(0);
    expect(streamer.residentCount).toBe(0);
    expect(world.loadedChunkCount).toBe(0);
    streamer.dispose();
  });
});

describe("ChunkStreamer load concurrency", () => {
  it("never exceeds maxConcurrentLoads however large the ring is", async () => {
    const world = new VoxelWorld(101);
    const resolvers: Array<() => void> = [];
    const loader: ChunkLoader = {
      load: () => new Promise<PaletteSubChunk>((resolve) => {
        resolvers.push(() => resolve(new PaletteSubChunk()));
      }),
    };
    const maxConcurrentLoads = 6;
    const streamer = new ChunkStreamer(world, DEFAULT_BLOCKS, new THREE.Scene(), materials, workers, loader, {
      radius: 4,
      // Deliberately far above the cap: the point is that the cap, not the
      // per-frame budget, is what bounds work in flight. Without it the queue
      // migrates into the loader where the streamer can no longer cancel or
      // reprioritise it, and a moving camera starves.
      loadsPerFrame: 1_000,
      maxConcurrentLoads,
      meshesPerFrame: 0,
      uploadsPerFrame: 0,
    });

    camera.position.set(16, 70, 16);
    let peak = 0;
    for (let frame = 0; frame < 10; frame += 1) {
      streamer.update(camera);
      await settle();
      peak = Math.max(peak, streamer.loadingCount);
      expect(streamer.loadingCount).toBeLessThanOrEqual(maxConcurrentLoads);
    }
    expect(peak).toBe(maxConcurrentLoads);
    // The backlog stayed in the streamer rather than being handed to the loader.
    expect(streamer.queuedLoads).toBeGreaterThan(0);
    expect(resolvers.length).toBe(maxConcurrentLoads);

    // Draining in-flight work lets the next batch start, so it is a cap and not
    // a one-shot ceiling that wedges the pipeline.
    for (const resolve of resolvers.splice(0)) resolve();
    await settle();
    streamer.update(camera);
    await settle();
    expect(streamer.loadingCount).toBeGreaterThan(0);
    expect(streamer.loadingCount).toBeLessThanOrEqual(maxConcurrentLoads);
    streamer.dispose();
  });
});
