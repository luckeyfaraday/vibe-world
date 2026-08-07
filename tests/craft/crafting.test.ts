import { describe, expect, it } from "vitest";
import {
  RECIPES,
  craftOnce,
  createTool,
  declaredBlockDrop,
  mineBlock,
  resolveRecipe,
  useTool,
  type Recipe,
} from "../../src/sim/craft";
import type { ItemStack } from "../../src/sim/entity/inventory";
import { DEFAULT_BLOCKS } from "../../src/sim/world/registry";

const empty = (size: 2 | 3): (ItemStack | null)[] => Array.from({ length: size * size }, () => null);
const put = (grid: (ItemStack | null)[], size: 2 | 3, x: number, y: number, itemId: string, quantity = 1): void => {
  grid[y * size + x] = { itemId, quantity };
};

describe("data-driven Alpha crafting", () => {
  it("ships the complete 20+ recipe ladder and buildables", () => {
    expect(RECIPES.length).toBeGreaterThanOrEqual(20);
    for (const itemId of [
      "wood_pickaxe", "stone_pickaxe", "iron_pickaxe",
      "wood_axe", "stone_axe", "iron_axe",
      "wood_shovel", "stone_shovel", "iron_shovel",
      "wood_sword", "stone_sword", "iron_sword",
    ]) {
      expect(RECIPES.some((recipe) => recipe.output?.itemId === itemId)).toBe(true);
    }
    expect(RECIPES.some((recipe) => recipe.output?.itemId === "workbench")).toBe(true);
    expect(RECIPES.some((recipe) => recipe.output?.itemId === "chest")).toBe(true);
    expect(RECIPES.some((recipe) => recipe.output?.itemId === "door_oak")).toBe(true);
    expect(RECIPES.some((recipe) => recipe.output?.itemId === "torch")).toBe(true);
  });

  it("resolves shaped recipes at offsets in both grid sizes", () => {
    const personal = empty(2);
    put(personal, 2, 1, 1, "log_oak", 3);
    const planks = resolveRecipe(personal, 2);
    expect(planks?.recipe.id).toBe("planks_oak");
    expect(planks?.output).toEqual({ itemId: "plank", quantity: 4 });
    expect(craftOnce(personal, 2)?.grid[3]).toEqual({ itemId: "log_oak", quantity: 2 });

    const workbenchGrid = empty(3);
    put(workbenchGrid, 3, 2, 2, "log_oak");
    expect(resolveRecipe(workbenchGrid, 3)?.recipe.id).toBe("planks_oak");

    const bench = empty(2);
    put(bench, 2, 0, 0, "plank");
    put(bench, 2, 1, 0, "plank");
    put(bench, 2, 0, 1, "plank");
    put(bench, 2, 1, 1, "plank");
    expect(resolveRecipe(bench, 2)?.output).toEqual({ itemId: "workbench", quantity: 1 });
  });

  it("rejects mirrored shaped layouts unless the data declares symmetry", () => {
    const plain: Recipe = {
      kind: "shaped",
      id: "asymmetric",
      pattern: ["AB", " A"],
      key: { A: "a", B: "b" },
      output: { itemId: "result", quantity: 1 },
    };
    const mirrored = empty(3);
    put(mirrored, 3, 1, 1, "b");
    put(mirrored, 3, 2, 1, "a");
    put(mirrored, 3, 1, 2, "a");
    expect(resolveRecipe(mirrored, 3, [plain])).toBeNull();
    expect(resolveRecipe(mirrored, 3, [{ ...plain, symmetry: "horizontal" }])?.output).toEqual({ itemId: "result", quantity: 1 });
  });

  it("keeps exact input/output accounting through a long deterministic craft run", () => {
    let logs: ItemStack | null = { itemId: "log_oak", quantity: 500 };
    let planksMade = 0;
    let randomState = 0x13579bdf;
    const nextPlacement = (): number => {
      randomState = Math.imul(randomState, 1664525) + 1013904223;
      return randomState >>> 0;
    };
    for (let craft = 0; craft < 500; craft += 1) {
      const grid = empty(2);
      grid[nextPlacement() % 4] = logs;
      const result = craftOnce(grid, 2);
      expect(result?.output).toEqual({ itemId: "plank", quantity: 4 });
      logs = result?.grid.find((cell) => cell?.itemId === "log_oak") ?? null;
      planksMade += result?.output.quantity ?? 0;
    }
    expect(logs).toBeNull();
    expect(planksMade).toBe(2_000);

    let planksLeft = 2_000;
    let sticksMade = 0;
    for (let craft = 0; craft < 250; craft += 1) {
      const column = nextPlacement() % 2;
      const grid: (ItemStack | null)[] = [
        null, null, null, null,
      ];
      grid[column] = { itemId: "plank", quantity: planksLeft / 2 };
      grid[column + 2] = { itemId: "plank", quantity: planksLeft / 2 };
      const result = craftOnce(grid, 2);
      expect(result?.output).toEqual({ itemId: "stick", quantity: 4 });
      planksLeft -= 2;
      sticksMade += result?.output.quantity ?? 0;
    }
    expect(planksLeft + sticksMade / 2).toBe(2_000);
  });
});

describe("tool ladder, gating, and durability", () => {
  it("uses every tool exactly to zero and removes it at the breaking use", () => {
    for (const itemId of [
      "wood_pickaxe", "stone_pickaxe", "iron_pickaxe",
      "wood_axe", "stone_axe", "iron_axe",
      "wood_shovel", "stone_shovel", "iron_shovel",
      "wood_sword", "stone_sword", "iron_sword",
    ]) {
      let current: ItemStack | null = createTool(itemId);
      const startingDurability = current.durability!;
      for (let use = startingDurability; use > 0; use -= 1) current = useTool(current).tool;
      expect(current).toBeNull();
      expect(useTool({ itemId, quantity: 1, durability: 0 })).toEqual({
        tool: { itemId, quantity: 1, durability: 0 }, broke: false, used: false,
      });
    }
  });

  it("uses declared drops for every registered block and gates lower tiers", () => {
    const iron = createTool("iron_pickaxe");
    for (const block of DEFAULT_BLOCKS.all) {
      const mined = mineBlock(block, iron);
      expect(mined.drop).toEqual(declaredBlockDrop(block));
      if (block.toolTier > 0 && Number.isFinite(block.hardness)) {
        const hand = mineBlock(block, null);
        expect(hand.drop).toBeNull();
        expect(hand.canHarvest).toBe(false);
        expect(hand.durationSeconds).toBeGreaterThan(mined.durationSeconds);
      }
    }
  });

  it("wears a tool through mining and refuses a broken tool", () => {
    const block = DEFAULT_BLOCKS.byName("stone")!;
    const oneUseTool = { ...createTool("wood_pickaxe"), durability: 1 };
    const result = mineBlock(block, oneUseTool);
    expect(result.usedTool).toBe(true);
    expect(result.brokeTool).toBe(true);
    expect(result.tool).toBeNull();
    expect(mineBlock(block, { ...oneUseTool, durability: 0 }).usedTool).toBe(false);
  });
});
