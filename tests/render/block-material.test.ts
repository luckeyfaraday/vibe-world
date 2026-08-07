import * as THREE from "three";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  STRUCTURE_PREFABS,
  WORLDGEN_BLOCKS,
  WORLDGEN_BLOCK_ID,
  alphaRegionGraph,
  generate,
  placedStructures,
} from "../../src/worldgen";
import {
  BlockMaterialSet,
  createBlockTexture,
  meshDefinitionsFromManifest,
  validateBlockTextureManifest,
  type BlockTextureManifest,
} from "../../src/render/materials/BlockMaterial";

function face(...variants: number[]): { key: string; variants: number[] } {
  return { key: "test", variants };
}

const layerKeys = new Map<number, readonly [string, "opaque" | "cutout" | "transparent" | "water"]>([
  [0, ["grass_top", "opaque"]], [1, ["grass_top", "opaque"]], [2, ["grass_top", "opaque"]],
  [3, ["grass_side", "opaque"]], [4, ["grass_side", "opaque"]],
  [5, ["dirt", "opaque"]], [6, ["dirt", "opaque"]], [7, ["dirt", "opaque"]],
  [8, ["stone", "opaque"]], [13, ["sand", "opaque"]], [14, ["sand", "opaque"]],
  [17, ["oak_log_top", "opaque"]], [19, ["oak_log_side", "opaque"]],
  [23, ["oak_leaves", "cutout"]], [41, ["water", "water"]],
  [61, ["glass", "transparent"]],
]);

const manifest = {
  version: 1,
  size: 32,
  layerCount: 63,
  layers: Array.from({ length: 63 }, (_, index) => {
    const [key, group] = layerKeys.get(index) ?? [`unused_${index}`, "opaque" as const];
    return { index, key, variant: 0, file: `${key}.png`, group };
  }),
  blocks: {
    stone: { top: face(8), bottom: face(8), front: face(8), side: face(8) },
    dirt: { top: face(5), bottom: face(6), front: face(7), side: face(5) },
    grass: { top: face(0, 1, 2), bottom: face(5, 6), front: face(3, 4), side: face(3, 4) },
    glass: { top: face(61), bottom: face(61), front: face(61), side: face(61) },
    water: { top: face(41), bottom: face(41), front: face(41), side: face(41) },
    sand: { top: face(13), bottom: face(14), front: face(13), side: face(14) },
    oak_log: { top: face(17), bottom: face(17), front: face(19), side: face(19) },
    oak_leaves: { top: face(23), bottom: face(23), front: face(23), side: face(23) },
  },
} satisfies BlockTextureManifest;

describe("generated block materials", () => {
  it("creates a mipmapped anisotropic array texture", () => {
    const texture = createBlockTexture({ data: new Uint8Array(4 * 4 * 3 * 4), width: 4, height: 4, layers: 3 }, 8);
    expect(texture).toBeInstanceOf(THREE.DataArrayTexture);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.minFilter).toBe(THREE.NearestMipmapLinearFilter);
    expect(texture.magFilter).toBe(THREE.NearestFilter);
    expect(texture.anisotropy).toBe(8);
    expect(texture.colorSpace).toBe(THREE.SRGBColorSpace);
    texture.dispose();
  });

  it("maps directional manifest layers and worldgen biome surfaces", () => {
    const definitions = meshDefinitionsFromManifest(WORLDGEN_BLOCKS, manifest);
    expect(definitions.find(({ id }) => id === 3)?.textureLayers).toEqual([3, 3, 0, 5, 3, 3]);
    expect(definitions.find(({ id }) => id === 5)?.group).toBe("water");
    expect(definitions.find(({ id }) => id === 6)?.textureLayers).toEqual([14, 14, 13, 14, 13, 14]);
    expect(definitions.find(({ id }) => id === 7)?.textureLayers).toEqual([4, 4, 2, 6, 4, 4]);
    expect(definitions.find(({ id }) => id === WORLDGEN_BLOCK_ID.oakLog)?.textureLayers).toEqual([19, 19, 17, 17, 19, 19]);
    expect(definitions.find(({ id }) => id === WORLDGEN_BLOCK_ID.oakLeaves)?.group).toBe("cutout");
    expect(definitions.find(({ id }) => id === WORLDGEN_BLOCK_ID.forestGroundCover)?.group).toBe("cutout");
    expect(WORLDGEN_BLOCKS.get(WORLDGEN_BLOCK_ID.sand).solid).toBe(true);
    expect(WORLDGEN_BLOCKS.get(WORLDGEN_BLOCK_ID.plainsGrass).solid).toBe(true);
    expect(WORLDGEN_BLOCKS.get(WORLDGEN_BLOCK_ID.forestGroundCover).solid).toBe(false);
    expect(definitions.map(({ id }) => id).sort((a, b) => a - b)).toEqual(WORLDGEN_BLOCKS.all.map(({ id }) => id));
    const groveIds = new Set(STRUCTURE_PREFABS["forest-grove"]?.blocks.map(({ block }) => block));
    expect(groveIds.has(WORLDGEN_BLOCK_ID.oakLog)).toBe(true);
    expect(groveIds.has(WORLDGEN_BLOCK_ID.oakLeaves)).toBe(true);
    expect(groveIds.has(WORLDGEN_BLOCK_ID.forestGroundCover)).toBe(true);
  });

  it("emits registered log, leaf, and ground-cover ids through deterministic chunk generation", () => {
    const seed = 0x51be_2026;
    const graph = alphaRegionGraph(seed);
    const grove = placedStructures(seed, graph).find(({ prefab }) => prefab.id === "forest-grove");
    expect(grove).toBeDefined();
    const ids = new Set<number>();
    const [width, height, depth] = grove!.prefab.size;
    const minCx = Math.floor(grove!.originX / 32);
    const maxCx = Math.floor((grove!.originX + width - 1) / 32);
    const minCy = Math.floor(grove!.baseY / 32);
    const maxCy = Math.floor((grove!.baseY + height - 1) / 32);
    const minCz = Math.floor(grove!.originZ / 32);
    const maxCz = Math.floor((grove!.originZ + depth - 1) / 32);
    for (let cy = minCy; cy <= maxCy; cy += 1) {
      for (let cz = minCz; cz <= maxCz; cz += 1) {
        for (let cx = minCx; cx <= maxCx; cx += 1) {
          for (const id of generate(seed, cx, cy, cz).copyBlocks()) ids.add(id);
        }
      }
    }
    expect(ids.has(WORLDGEN_BLOCK_ID.oakLog)).toBe(true);
    expect(ids.has(WORLDGEN_BLOCK_ID.oakLeaves)).toBe(true);
    expect(ids.has(WORLDGEN_BLOCK_ID.forestGroundCover)).toBe(true);
  });

  it("validates and maps the shipped manifest without silent layer fallbacks", () => {
    const raw = JSON.parse(readFileSync(new URL("../../public/textures/blocks/manifest.json", import.meta.url), "utf8")) as unknown;
    const shipped = validateBlockTextureManifest(raw);
    const definitions = meshDefinitionsFromManifest(WORLDGEN_BLOCKS, shipped);
    expect(definitions.find(({ id }) => id === WORLDGEN_BLOCK_ID.oakLog)?.textureLayers).toEqual([19, 19, 17, 17, 19, 19]);
    expect(definitions.find(({ id }) => id === WORLDGEN_BLOCK_ID.oakLeaves)?.textureLayers).toEqual([23, 23, 23, 23, 23, 23]);
    expect(definitions.find(({ id }) => id === WORLDGEN_BLOCK_ID.oakLeaves)?.group).toBe("cutout");

    const missingWater = { ...shipped, blocks: { ...shipped.blocks, water: undefined } } as unknown as BlockTextureManifest;
    expect(() => meshDefinitionsFromManifest(WORLDGEN_BLOCKS, missingWater)).toThrow("no definition for registered block water");
    const brokenFace = structuredClone(raw) as { blocks: { stone: { top: { variants: number[] } } } };
    brokenFace.blocks.stone.top.variants = [62];
    expect(() => validateBlockTextureManifest(brokenFace)).toThrow("invalid layer 62 for stone.top");
  });

  it("uses vertex AO and layered exponential-squared fog in every render group", () => {
    const texture = createBlockTexture({ data: new Uint8Array(4 * 4 * 4), width: 4, height: 4, layers: 1 });
    const materials = new BlockMaterialSet(texture);
    materials.setFog(new THREE.Color(0xabcdef), 0.006, 0.011);
    materials.setAmbientOcclusion(false);
    for (const material of [materials.opaque, materials.cutout, materials.transparent, materials.water]) {
      expect(material.vertexShader).toContain("vAo = float(ao) / 3.0");
      expect(material.fragmentShader).toContain("exp(-pow(fogDensity * vFogDepth, 2.0))");
      expect(material.fragmentShader).toContain("horizonFogDensity");
      expect(material.uniforms["aoStrength"]?.value).toBe(0);
      expect(material.uniforms["fogDensity"]?.value).toBe(0.006);
      expect(material.uniforms["horizonFogDensity"]?.value).toBe(0.011);
    }
    materials.dispose();
  });
});
