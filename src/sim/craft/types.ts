import type { ItemStack } from "../entity/inventory";

export type CraftingGridSize = 2 | 3;

/** A left/right or top/bottom mirror may be explicitly enabled per recipe. */
export type RecipeSymmetry = "horizontal" | "vertical" | "both" | "none";

export interface RecipeOutput {
  readonly output?: ItemStack;
  /** `out` is accepted as a compact data-file spelling. */
  readonly out?: ItemStack;
}

export interface ShapedRecipe extends RecipeOutput {
  readonly kind: "shaped";
  readonly id: string;
  /** Rows of one-character ingredient keys. A space is an empty cell. */
  readonly pattern: readonly string[];
  readonly key: Readonly<Record<string, string>>;
  readonly symmetry?: RecipeSymmetry | boolean;
  /** A recipe with this value is available only on that grid size. */
  readonly gridSize?: CraftingGridSize;
}

export interface ShapelessRecipe extends RecipeOutput {
  readonly kind: "shapeless";
  readonly id: string;
  readonly inputs?: readonly string[];
  /** `ingredients` is an equivalent, more descriptive data-file spelling. */
  readonly ingredients?: readonly string[];
  readonly gridSize?: CraftingGridSize;
}

export type Recipe = ShapedRecipe | ShapelessRecipe;

export interface CraftMatch {
  readonly recipe: Recipe;
  readonly output: ItemStack;
  /** Input cells consumed by one craft, in grid order. */
  readonly consumed: readonly number[];
}

