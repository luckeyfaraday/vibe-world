import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BlockMaterialSet } from "../../src/render/materials/BlockMaterial";
import type { MeshingInput, MeshingResult, PackedMeshGroup } from "../../src/render/meshing/types";
import { ChunkStreamer } from "../../src/render/streaming/ChunkStreamer";
import { COLUMN_HEIGHT } from "../../src/sim/world/constants";
import { PaletteSubChunk } from "../../src/sim/world/palette";
import { DEFAULT_BLOCKS } from "../../src/sim/world/registry";
import type { ChunkPos } from "../../src/sim/world/types";
import { VoxelWorld } from "../../src/sim/world/world";
import type { WorldgenRequest } from "../../src/worldgen/types";
import type { WorldgenWorkerClient } from "../../src/worldgen/client";
import { WorldgenChunkLoader } from "../../src/worldgen/client";
import type { MeshWorkerPool } from "../../src/workers/MeshWorkerPool";

interface DeferredMesh {
  readonly input: MeshingInput;
  readonly promise: Promise<MeshingResult>;
  readonly resolve: (result: MeshingResult) => void;
  readonly reject: (error: Error) => void;
}

function deferredMesh(input: MeshingInput): DeferredMesh {
  let resolve!: (result: MeshingResult) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<MeshingResult>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { input, promise, resolve, reject };
}

function emptyMesh(position: MeshingInput["position"]): MeshingResult {
  const group = (): PackedMeshGroup => ({
    attr0: new ArrayBuffer(0),
    attr1: new ArrayBuffer(0),
    indices: new ArrayBuffer(0),
    vertexCount: 0,
    indexCount: 0,
  });
  return { position, groups: [group(), group(), group(), group()], connectivity: new Uint8Array(6) };
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
}

async function pump(streamer: ChunkStreamer, camera: THREE.Camera, frames: number): Promise<void> {
  for (let frame = 0; frame < frames; frame += 1) {
    streamer.update(camera);
    await settle();
  }
}

function transientFailure(message: string): Error {
  return new Error(message);
}

function permanentFailure(message: string): Error {
  return Object.assign(new Error(message), { permanent: true });
}

function fixedCamera(): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 2_000);
  camera.position.set(16, 70, 16);
  return camera;
}

function errorStreamer(
  loader: { load: (position: ChunkPos) => Promise<PaletteSubChunk> | PaletteSubChunk },
  mesh: (input: MeshingInput) => Promise<MeshingResult>,
  onError: (error: Error, stage: "load" | "mesh", position: ChunkPos) => void,
  meshesPerFrame = 0,
): { streamer: ChunkStreamer; world: VoxelWorld; camera: THREE.PerspectiveCamera } {
  const world = new VoxelWorld(93);
  const camera = fixedCamera();
  const streamer = new ChunkStreamer(
    world,
    DEFAULT_BLOCKS,
    new THREE.Scene(),
    {} as BlockMaterialSet,
    { mesh } as unknown as MeshWorkerPool,
    loader,
    { radius: 0, loadsPerFrame: COLUMN_HEIGHT, meshesPerFrame, uploadsPerFrame: 0, onError },
  );
  return { streamer, world, camera };
}

class StubWorldgenWorker implements WorldgenWorkerClient {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  terminated = false;

  postMessage(_message: WorldgenRequest): void {}
  terminate(): void { this.terminated = true; }
}

afterEach(() => vi.restoreAllMocks());

describe("ChunkStreamer mesh failure relevance", () => {
  it("ignores superseded and disposal-time rejections without surfacing sticky errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pending: DeferredMesh[] = [];
    const mesh = vi.fn((input: MeshingInput) => {
      const deferred = deferredMesh(input);
      pending.push(deferred);
      return deferred.promise;
    });
    const onError = vi.fn();
    const world = new VoxelWorld(91);
    const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 2_000);
    camera.position.set(16, 70, 16);
    const streamer = new ChunkStreamer(
      world,
      DEFAULT_BLOCKS,
      new THREE.Scene(),
      {} as BlockMaterialSet,
      { mesh } as unknown as MeshWorkerPool,
      { load: () => new PaletteSubChunk() },
      { radius: 0, loadsPerFrame: COLUMN_HEIGHT, meshesPerFrame: 1, uploadsPerFrame: 0, onError },
    );

    streamer.update(camera);
    await settle();
    // One mesh per frame, so it takes a frame per sub-chunk to drain the column.
    for (let index = 0; index < COLUMN_HEIGHT; index += 1) streamer.update(camera);
    expect(pending).toHaveLength(COLUMN_HEIGHT);

    const superseded = pending[0]!;
    const { cx, cy, cz } = superseded.input.position;
    expect(world.setBlock(cx * 32 + 1, cy * 32 + 1, cz * 32 + 1, 1)).toBe(0);
    streamer.update(camera);
    expect(pending).toHaveLength(COLUMN_HEIGHT + 1);
    expect(pending[COLUMN_HEIGHT]!.input.position).toEqual(superseded.input.position);

    superseded.reject(new Error("superseded mesh failed"));
    pending[COLUMN_HEIGHT]!.resolve(emptyMesh(pending[COLUMN_HEIGHT]!.input.position));
    await settle();
    expect(onError).not.toHaveBeenCalled();
    expect(streamer.queuedMeshes).toBe(0);

    streamer.dispose();
    pending[1]!.reject(new Error("dispose-time mesh failed"));
    for (const deferred of pending.slice(2, COLUMN_HEIGHT)) deferred.resolve(emptyMesh(deferred.input.position));
    await settle();
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("ChunkStreamer load failure policy", () => {
  it("fails closed on permanent load errors without requeueing forever", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const load = vi.fn(() => Promise.reject(permanentFailure("worldgen chunk loader is stopped")));
    const onError = vi.fn();
    const { streamer, camera } = errorStreamer({ load }, vi.fn(), onError);

    await pump(streamer, camera, 12);

    expect(load).toHaveBeenCalledTimes(COLUMN_HEIGHT);
    expect(onError).toHaveBeenCalledTimes(COLUMN_HEIGHT);
    expect(onError.mock.calls.every(([, stage]) => stage === "load")).toBe(true);
    expect(streamer.queuedLoads).toBe(0);
    expect(streamer.loadingCount).toBe(0);
    expect(streamer.residentCount).toBe(0);
    streamer.dispose();
  });

  it("treats a stopped WorldgenChunkLoader as fail-closed, not endlessly retryable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const loader = new WorldgenChunkLoader(17, () => new StubWorldgenWorker(), 2);
    loader.terminate();
    const onError = vi.fn();
    const { streamer, camera } = errorStreamer(loader, vi.fn(), onError);

    await pump(streamer, camera, 10);

    expect(onError).toHaveBeenCalledTimes(COLUMN_HEIGHT);
    expect(onError.mock.calls.every(([error, stage]) => stage === "load"
      && error.message.includes("stopped"))).toBe(true);
    expect(streamer.queuedLoads).toBe(0);
    expect(streamer.loadingCount).toBe(0);
    streamer.dispose();
  });

  it("recovers transient load failures through bounded backoff retries", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failures = new Map<string, number>();
    const load = vi.fn((position: ChunkPos) => {
      const key = `${position.cx},${position.cy},${position.cz}`;
      const seen = (failures.get(key) ?? 0) + 1;
      failures.set(key, seen);
      if (seen <= 2) return Promise.reject(transientFailure("transient worker reset"));
      return new PaletteSubChunk();
    });
    const onError = vi.fn();
    const { streamer, world, camera } = errorStreamer({ load }, vi.fn(), onError);

    await pump(streamer, camera, 24);

    expect(onError).not.toHaveBeenCalled();
    expect(streamer.residentCount).toBe(COLUMN_HEIGHT);
    expect(world.loadedChunkCount).toBe(COLUMN_HEIGHT);
    expect(load).toHaveBeenCalledTimes(3 * COLUMN_HEIGHT);
    streamer.dispose();
  });

  it("surfaces exactly one unrecovered error after transient retries exhaust", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const load = vi.fn(() => Promise.reject(transientFailure("temporary worker reset")));
    const onError = vi.fn();
    const { streamer, camera } = errorStreamer({ load }, vi.fn(), onError);

    await pump(streamer, camera, 60);

    expect(load).toHaveBeenCalledTimes(4 * COLUMN_HEIGHT);
    expect(onError).toHaveBeenCalledTimes(COLUMN_HEIGHT);
    expect(streamer.queuedLoads).toBe(0);
    expect(streamer.loadingCount).toBe(0);
    streamer.dispose();
  });
});

describe("ChunkStreamer mesh retry policy", () => {
  it("recovers transient mesh failures without surfacing sticky errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const attempts = new Map<string, number>();
    const mesh = vi.fn((input: MeshingInput) => {
      const key = `${input.position.cx},${input.position.cy},${input.position.cz}`;
      const seen = (attempts.get(key) ?? 0) + 1;
      attempts.set(key, seen);
      if (seen <= 2) return Promise.reject(transientFailure("mesh worker reset"));
      return Promise.resolve(emptyMesh(input.position));
    });
    const onError = vi.fn();
    const { streamer, camera } = errorStreamer({ load: () => new PaletteSubChunk() }, mesh, onError, COLUMN_HEIGHT);

    await pump(streamer, camera, 12);

    expect(onError).not.toHaveBeenCalled();
    expect(streamer.queuedMeshes).toBe(0);
    expect(mesh).toHaveBeenCalledTimes(3 * COLUMN_HEIGHT);
    streamer.dispose();
  });

  it("fails closed after bounded transient mesh retries", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const mesh = vi.fn(() => Promise.reject(transientFailure("mesh worker reset")));
    const onError = vi.fn();
    const { streamer, camera } = errorStreamer({ load: () => new PaletteSubChunk() }, mesh, onError, COLUMN_HEIGHT);

    await pump(streamer, camera, 12);

    expect(mesh).toHaveBeenCalledTimes(3 * COLUMN_HEIGHT);
    expect(onError).toHaveBeenCalledTimes(COLUMN_HEIGHT);
    expect(onError.mock.calls.every(([, stage]) => stage === "mesh")).toBe(true);
    expect(streamer.queuedMeshes).toBe(0);
    streamer.dispose();
  });

  it("surfaces permanent mesh errors once without requeueing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const mesh = vi.fn(() => Promise.reject(permanentFailure("mesh worker pool is stopped")));
    const onError = vi.fn();
    const { streamer, camera } = errorStreamer({ load: () => new PaletteSubChunk() }, mesh, onError, COLUMN_HEIGHT);

    await pump(streamer, camera, 12);

    expect(mesh).toHaveBeenCalledTimes(COLUMN_HEIGHT);
    expect(onError).toHaveBeenCalledTimes(COLUMN_HEIGHT);
    expect(streamer.queuedMeshes).toBe(0);
    streamer.dispose();
  });
});
