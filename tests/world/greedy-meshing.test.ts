import { describe, expect, it } from "vitest";
import { meshSubChunk } from "../../src/render/meshing/greedy";
import { packMaterialLight, unpackVertex } from "../../src/render/meshing/packing";
import { PADDED_CHUNK_SIZE, createMeshingTables, paddedIndex, type MeshingInput } from "../../src/render/meshing/types";

function input(): MeshingInput {
  return {
    position: { cx: 0, cy: 0, cz: 0 },
    blocks: new Uint16Array(PADDED_CHUNK_SIZE ** 3),
    light: new Uint16Array(PADDED_CHUNK_SIZE ** 3),
    tables: createMeshingTables([
      { id: 0, opaque: false, group: "opaque", color: [0, 0, 0], colorJitter: 0, columnShade: false, sway: false },
      // Zero jitter keeps this suite about geometry: with jitter the shade
      // joins the merge key and quad counts would depend on the palette.
      { id: 1, opaque: true, group: "opaque", color: [128, 128, 128], colorJitter: 0, columnShade: false, sway: false },
    ]),
  };
}

function setBlock(meshInput: MeshingInput, x: number, y: number, z: number, block: number): void {
  meshInput.blocks[paddedIndex(x + 1, y + 1, z + 1)] = block;
}

describe("greedy voxel meshing", () => {
  it("packs the light nibbles in the architecture layout", () => {
    // The low twelve bits used to carry a texture layer and are now unused;
    // albedo travels in attr2 since the renderer has no textures.
    expect(packMaterialLight(0x1234)).toBe(0x0432_1000);
  });

  it("emits only the six visible faces of adjacent blocks", () => {
    const meshInput = input();
    setBlock(meshInput, 8, 8, 8, 1);
    setBlock(meshInput, 9, 8, 8, 1);
    const mesh = meshSubChunk(meshInput);
    const opaque = mesh.groups[0];
    // The shared internal face is omitted and coplanar faces greedily merge,
    // leaving the six quads of a 2×1×1 cuboid.
    expect(opaque.vertexCount).toBe(24);
    expect(opaque.indexCount).toBe(36);
    expect(mesh.groups.slice(1).every((group) => group.indexCount === 0)).toBe(true);
  });

  it("reduces a completely solid 32³ sub-chunk to six quads", () => {
    const meshInput = input();
    for (let y = 0; y < 32; y += 1) {
      for (let z = 0; z < 32; z += 1) {
        for (let x = 0; x < 32; x += 1) setBlock(meshInput, x, y, z, 1);
      }
    }
    const opaque = meshSubChunk(meshInput).groups[0];
    expect(opaque.vertexCount).toBe(24);
    expect(opaque.indexCount).toBe(36);
  });

  it("packs corner occlusion into AO bits", () => {
    const meshInput = input();
    setBlock(meshInput, 8, 8, 8, 1);
    setBlock(meshInput, 8, 9, 7, 1);
    setBlock(meshInput, 7, 9, 8, 1);
    setBlock(meshInput, 7, 9, 7, 1);
    const words = new Uint32Array(meshSubChunk(meshInput).groups[0].attr0);
    const ao = Array.from(words, (word) => unpackVertex(word).ao);
    expect(Math.max(...ao)).toBe(3);
  });
});
