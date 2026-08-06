import { describe, expect, it } from "vitest";
import { PaletteSubChunk } from "../../src/sim/world/palette";
import { VoxelWorld } from "../../src/sim/world/world";

describe("VoxelWorld", () => {
  it("implements journalling and bounded boundary remeshing notifications", () => {
    const world = new VoxelWorld(42);
    world.loadChunk({ cx: 1, cy: 1, cz: 1 }, new PaletteSubChunk(0));
    world.loadChunk({ cx: 2, cy: 1, cz: 1 }, new PaletteSubChunk(0));
    const notifications: string[][] = [];
    world.subscribe((dirty) => notifications.push(dirty.map(({ cx, cy, cz }) => `${cx},${cy},${cz}`)));
    world.setTick(7);

    expect(world.setBlock(63, 40, 40, 1)).toBe(0);
    expect(world.getBlock(63, 40, 40)).toBe(1);
    expect(world.edits).toEqual([{ x: 63, y: 40, z: 40, id: 1, tick: 7 }]);
    expect(notifications).toEqual([["1,1,1", "2,1,1"]]);
    expect(world.setBlock(0, 255, 0, 1)).toBeNull();
  });
});
