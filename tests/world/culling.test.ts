import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { ChunkCuller, type CullableChunk } from "../../src/render/culling/ChunkCuller";

function chunk(cz: number, connectivity = new Uint8Array(6)): CullableChunk {
  return {
    position: { cx: 0, cy: 0, cz },
    object: new THREE.Group(),
    connectivity,
    drawCallCount: 1,
  };
}

function culling(chunks: readonly CullableChunk[], log: (message: string) => void = () => undefined): ChunkCuller {
  const culler = new ChunkCuller(log);
  for (const c of chunks) culler.noteResident(c);
  return culler;
}

function lookingDownNegativeZ(z: number): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 500);
  camera.position.set(16, 16, z);
  camera.lookAt(16, 16, z - 100);
  camera.updateMatrixWorld();
  return camera;
}

describe("ChunkCuller", () => {
  it("logs a lower connectivity-cull draw count for a sealed underground portal", () => {
    const messages: string[] = [];
    const chunks = [chunk(0), chunk(-1), chunk(-2)];
    const culler = culling(chunks, (message) => messages.push(message));

    const stats = culler.cull(lookingDownNegativeZ(16));
    expect(stats.frustumDrawCalls).toBe(3);
    expect(stats.visibleDrawCalls).toBe(2);
    expect(messages).toEqual(["[voxel-culling] frustum-only 3 draw calls -> connectivity 2"]);
    expect(chunks[2]?.object.visible).toBe(false);
  });

  /*
   * The culler caches the resident set and the portal flood-fill across frames,
   * because rebuilding both every frame was the entire cost of a wider draw
   * distance. Everything below pins a case where a cache may not be reused.
   */

  it("re-tests the frustum when the camera turns without leaving its chunk", () => {
    const chunks = [chunk(0), chunk(-1)];
    const culler = culling(chunks);
    const camera = lookingDownNegativeZ(16);
    expect(culler.cull(camera).frustumDrawCalls).toBe(2);

    // Same chunk, so reachability is reused — but what is behind the camera now
    // must stop drawing.
    camera.lookAt(16, 16, 200);
    camera.updateMatrixWorld();
    expect(culler.cull(camera).frustumDrawCalls).toBe(1);
    expect(chunks[1]?.object.visible).toBe(false);
  });

  it("recomputes reachability when the camera crosses into another chunk", () => {
    // Every chunk is sealed, so the flood-fill only ever escapes the one the
    // camera stands in. From cz 0 that reaches cz -1 and stops, leaving cz -2
    // unreachable; standing in cz -1 reaches cz -2 directly.
    const chunks = [chunk(0), chunk(-1), chunk(-2)];
    const culler = culling(chunks);

    culler.cull(lookingDownNegativeZ(16));
    expect(chunks.map((c) => c.object.visible)).toEqual([true, true, false]);

    // cz -2 becomes reachable; cz 0 falls behind the camera. A stale
    // reachability cache would leave cz -2 dark.
    culler.cull(lookingDownNegativeZ(-16));
    expect(chunks.map((c) => c.object.visible)).toEqual([false, true, true]);
  });

  it("draws a chunk admitted after the first cull, without waiting for a flood-fill", () => {
    const chunks = [chunk(0), chunk(-1)];
    const culler = culling(chunks);
    const camera = lookingDownNegativeZ(16);
    expect(culler.cull(camera).residentDrawCalls).toBe(2);

    // Arrivals are marked reachable on admission precisely so that a chunk
    // landing mid-flight is never a hole in the world for a frame.
    const arrival = chunk(-2);
    culler.noteResident(arrival);
    const stats = culler.cull(camera);
    expect(stats.residentDrawCalls).toBe(3);
    expect(arrival.object.visible).toBe(true);
  });

  it("stops drawing an evicted chunk", () => {
    const chunks = [chunk(0), chunk(-1)];
    const culler = culling(chunks);
    const camera = lookingDownNegativeZ(16);
    expect(culler.cull(camera).residentDrawCalls).toBe(2);

    culler.noteEvicted({ cx: 0, cy: 0, cz: -1 });
    expect(culler.cull(camera).residentDrawCalls).toBe(1);
  });

  it("forgets everything on reset", () => {
    const culler = culling([chunk(0), chunk(-1)]);
    const camera = lookingDownNegativeZ(16);
    expect(culler.cull(camera).residentDrawCalls).toBe(2);

    culler.reset();
    expect(culler.cull(camera).residentDrawCalls).toBe(0);
  });

  it("falls back to frustum-only when the camera is outside the loaded set", () => {
    const culler = culling([chunk(0), chunk(-1)]);
    // Far above any resident chunk, so the flood-fill has nowhere to start.
    const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 500);
    camera.position.set(16, 4096, 16);
    camera.lookAt(16, 4096, -100);
    camera.updateMatrixWorld();

    const stats = culler.cull(camera);
    expect(stats.visibleDrawCalls).toBe(stats.frustumDrawCalls);
  });
});
