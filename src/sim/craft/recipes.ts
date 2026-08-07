import type { ItemStack } from "../entity/inventory";
import type { Recipe, ShapedRecipe, ShapelessRecipe } from "./types";

const stack = (itemId: string, quantity: number): ItemStack => ({ itemId, quantity });
const tool = (itemId: string, durability: number): ItemStack => ({ itemId, quantity: 1, durability });

const P = "plank";
const S = "stick";
const C = "cobblestone";
const I = "iron_ingot";

/**
 * The Alpha recipe book is data. Adding a recipe means adding one table row;
 * the resolver does not know anything about particular item names.
 */
export const RECIPES: readonly Recipe[] = Object.freeze([
  { kind: "shapeless", id: "planks_oak", inputs: ["log_oak"], output: stack(P, 4), gridSize: 2 },
  { kind: "shapeless", id: "planks_pine", inputs: ["log_pine"], output: stack("plank_pine", 4), gridSize: 2 },
  { kind: "shapeless", id: "planks_birch", inputs: ["log_birch"], output: stack("plank_birch", 4), gridSize: 2 },
  {
    kind: "shaped", id: "sticks", pattern: ["P", "P"], key: { P }, output: stack(S, 4), gridSize: 2,
  },
  {
    kind: "shaped", id: "workbench", pattern: ["PP", "PP"], key: { P }, output: stack("workbench", 1), gridSize: 2,
  },
  {
    kind: "shaped", id: "torch", pattern: ["C", "S"], key: { C: "coal", S }, output: stack("torch", 4), gridSize: 2,
  },
  {
    kind: "shaped", id: "chest", pattern: ["PPP", "P P", "PPP"], key: { P }, output: stack("chest", 1), gridSize: 3,
  },
  {
    kind: "shaped", id: "oak_door", pattern: ["PP", "PP", "PP"], key: { P }, output: stack("door_oak", 1), gridSize: 3,
  },
  {
    kind: "shaped", id: "pine_door", pattern: ["PP", "PP", "PP"], key: { P }, output: stack("door_pine", 1), gridSize: 3,
  },
  {
    kind: "shaped", id: "wood_pickaxe", pattern: ["PPP", " S ", " S "], key: { P, S }, output: tool("wood_pickaxe", 59), gridSize: 3,
  },
  {
    kind: "shaped", id: "stone_pickaxe", pattern: ["CCC", " S ", " S "], key: { C, S }, output: tool("stone_pickaxe", 131), gridSize: 3,
  },
  {
    kind: "shaped", id: "iron_pickaxe", pattern: ["III", " S ", " S "], key: { I, S }, output: tool("iron_pickaxe", 250), gridSize: 3,
  },
  {
    kind: "shaped", id: "wood_axe", pattern: ["PP", "PS", " S"], key: { P, S }, output: tool("wood_axe", 59), gridSize: 3,
  },
  {
    kind: "shaped", id: "stone_axe", pattern: ["CC", "CS", " S"], key: { C, S }, output: tool("stone_axe", 131), gridSize: 3,
  },
  {
    kind: "shaped", id: "iron_axe", pattern: ["II", "IS", " S"], key: { I, S }, output: tool("iron_axe", 250), gridSize: 3,
  },
  {
    kind: "shaped", id: "wood_shovel", pattern: ["P", "S", "S"], key: { P, S }, output: tool("wood_shovel", 59), gridSize: 3,
  },
  {
    kind: "shaped", id: "stone_shovel", pattern: ["C", "S", "S"], key: { C, S }, output: tool("stone_shovel", 131), gridSize: 3,
  },
  {
    kind: "shaped", id: "iron_shovel", pattern: ["I", "S", "S"], key: { I, S }, output: tool("iron_shovel", 250), gridSize: 3,
  },
  {
    kind: "shaped", id: "wood_sword", pattern: ["P", "P", "S"], key: { P, S }, output: tool("wood_sword", 59), gridSize: 3,
  },
  {
    kind: "shaped", id: "stone_sword", pattern: ["C", "C", "S"], key: { C, S }, output: tool("stone_sword", 131), gridSize: 3,
  },
  {
    kind: "shaped", id: "iron_sword", pattern: ["I", "I", "S"], key: { I, S }, output: tool("iron_sword", 250), gridSize: 3,
  },
]);

export const RECIPE_TABLE = RECIPES;

export function recipeOutput(recipe: Recipe): ItemStack {
  const result = recipe.output ?? recipe.out;
  if (!result) throw new Error(`recipe ${recipe.id} has no output`);
  return { ...result };
}

export function recipeInputs(recipe: ShapelessRecipe): readonly string[] {
  const inputs = recipe.inputs ?? recipe.ingredients;
  if (!inputs) throw new Error(`recipe ${recipe.id} has no inputs`);
  return inputs;
}

export function shapedRecipe(
  id: string,
  pattern: readonly string[],
  key: Readonly<Record<string, string>>,
  output: ItemStack,
  gridSize?: 2 | 3,
): ShapedRecipe {
  return { kind: "shaped", id, pattern, key, output, ...(gridSize === undefined ? {} : { gridSize }) };
}
