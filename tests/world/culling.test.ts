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

describe("ChunkCuller", () => {
  it("logs a lower connectivity-cull draw count for a sealed underground portal", () => {
    const messages: string[] = [];
    const culler = new ChunkCuller((message) => messages.push(message));
    const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 500);
    camera.position.set(16, 16, 16);
    camera.lookAt(16, 16, -100);
    const chunks = [chunk(0), chunk(-1), chunk(-2)];

    const stats = culler.cull(camera, chunks);
    expect(stats.frustumDrawCalls).toBe(3);
    expect(stats.visibleDrawCalls).toBe(2);
    expect(messages).toEqual(["[voxel-culling] frustum-only 3 draw calls -> connectivity 2"]);
    expect(chunks[2]?.object.visible).toBe(false);
  });
});
