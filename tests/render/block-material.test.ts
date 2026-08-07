import { describe, expect, it } from "vitest";
import { meshDefinitionsFromRegistry } from "../../src/render/materials/BlockMaterial";
import {
  BLOCK_COLORS,
  FALLBACK_COLOR,
  SHADE_COUNT,
  colorForBlockName,
  shadeColor,
  shadeIndexAt,
} from "../../src/render/materials/palette";
import { createMeshingTables } from "../../src/render/meshing/types";
import { WORLDGEN_BLOCKS } from "../../src/worldgen/blocks";

describe("voxel colour", () => {
  it("gives every registered block an authored colour", () => {
    const missing = WORLDGEN_BLOCKS.all
      .filter((block) => block.name !== "air")
      .filter((block) => BLOCK_COLORS[block.name] === undefined)
      .map((block) => block.name);
    expect(missing).toEqual([]);
  });

  it("returns a loud fallback rather than silently picking a colour", () => {
    // A missing entry must be obvious on screen. Defaulting to grey or black
    // hides the omission in exactly the terrain it would be wrong for.
    expect(colorForBlockName("no-such-block")).toBe(FALLBACK_COLOR);
    expect(FALLBACK_COLOR.rgb).toEqual([255, 0, 255]);
  });

  it("carries colour and jitter through to the meshing tables", () => {
    const definitions = meshDefinitionsFromRegistry(WORLDGEN_BLOCKS);
    const grass = definitions.find(({ id }) => id === WORLDGEN_BLOCKS.byName("grass")?.id);
    expect(grass).toBeDefined();
    expect(grass!.color).toEqual(BLOCK_COLORS["grass"]!.rgb);

    const tables = createMeshingTables(definitions);
    const id = grass!.id;
    expect([tables.color[id * 3], tables.color[id * 3 + 1], tables.color[id * 3 + 2]])
      .toEqual([...BLOCK_COLORS["grass"]!.rgb]);
    expect(tables.colorJitter[id]).toBe(Math.round(BLOCK_COLORS["grass"]!.jitter * 255));
  });

  it("holds the shade constant across a 2x2x2 cell so greedy runs still merge", () => {
    // This is the whole reason the shade is not a per-voxel hash: independent
    // jitter makes every neighbour disagree, nothing merges, and the vertex
    // count explodes.
    const base = shadeIndexAt(64, 64, 64);
    for (const [dx, dy, dz] of [[0, 0, 1], [0, 1, 0], [1, 0, 0], [1, 1, 1]] as const) {
      expect(shadeIndexAt(64 + dx, 64 + dy, 64 + dz)).toBe(base);
    }
  });

  it("varies the shade between neighbouring cells", () => {
    const shades = new Set<number>();
    for (let x = 0; x < 64; x += 2) for (let z = 0; z < 64; z += 2) shades.add(shadeIndexAt(x, 40, z));
    // Not a strict requirement that all appear, but a field that only ever
    // produced one shade would be the flat-colour bug this replaced.
    expect(shades.size).toBeGreaterThan(SHADE_COUNT / 2);
  });

  it("keeps every shade in range and centred on the base colour", () => {
    const base = BLOCK_COLORS["stone"]!;
    const shades = Array.from({ length: SHADE_COUNT }, (_unused, index) => shadeColor(base, index));
    for (const shade of shades) {
      for (const channel of shade) {
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }
    const meanRed = shades.reduce((total, [red]) => total + red, 0) / SHADE_COUNT;
    expect(meanRed).toBeCloseTo(base.rgb[0], 0);
    // The spread must actually be visible, or the mottling does nothing.
    const reds = shades.map(([red]) => red);
    expect(Math.max(...reds) - Math.min(...reds)).toBeGreaterThan(20);
  });

  it("puts water in its own render group and leaves solids opaque", () => {
    const definitions = meshDefinitionsFromRegistry(WORLDGEN_BLOCKS);
    const water = definitions.find(({ id }) => id === WORLDGEN_BLOCKS.byName("water")?.id);
    const stone = definitions.find(({ id }) => id === WORLDGEN_BLOCKS.byName("stone")?.id);
    expect(water?.group).toBe("water");
    expect(stone?.group).toBe("opaque");
    expect(stone?.opaque).toBe(true);
  });
});
