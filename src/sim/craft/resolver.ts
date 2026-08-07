import type { ItemStack } from "../entity/inventory";
import { recipeInputs, recipeOutput, RECIPES } from "./recipes";
import type { CraftMatch, CraftingGridSize, Recipe, ShapedRecipe } from "./types";

function assertGrid(grid: readonly (ItemStack | null)[], size: CraftingGridSize): void {
  if (grid.length !== size * size) throw new RangeError(`a ${size}x${size} grid needs ${size * size} cells`);
}

function allowedOnGrid(recipe: Recipe, size: CraftingGridSize): boolean {
  // A 2x2 recipe is also valid in the larger workbench, where it can be
  // placed in any offset. A 3x3 recipe needs the workbench.
  return recipe.gridSize === undefined || size >= recipe.gridSize;
}

function filledBounds(grid: readonly (ItemStack | null)[], size: number): { x: number; y: number; width: number; height: number } | null {
  let minX = size;
  let minY = size;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!grid[y * size + x]) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function trimPattern(pattern: readonly string[]): readonly string[] {
  const width = Math.max(0, ...pattern.map((row) => row.length));
  let top = 0;
  let bottom = pattern.length - 1;
  const emptyRow = (row: string | undefined): boolean => !row || [...row].every((symbol) => symbol === " ");
  while (top <= bottom && emptyRow(pattern[top])) top += 1;
  while (bottom >= top && emptyRow(pattern[bottom])) bottom -= 1;
  if (top > bottom) return [];
  let left = width;
  let right = -1;
  for (let y = top; y <= bottom; y += 1) {
    const row = pattern[y] ?? "";
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== " ") {
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
  }
  return Array.from({ length: bottom - top + 1 }, (_, y) => {
    const row = pattern[top + y] ?? "";
    return row.slice(left, right + 1).padEnd(right - left + 1, " ");
  });
}

function mirroredPatterns(recipe: ShapedRecipe): readonly (readonly string[])[] {
  const original = trimPattern(recipe.pattern);
  const symmetry = recipe.symmetry ?? "none";
  const allowHorizontal = symmetry === true || symmetry === "horizontal" || symmetry === "both";
  const allowVertical = symmetry === true || symmetry === "vertical" || symmetry === "both";
  const variants: string[][] = [original.slice()];
  const horizontal = original.map((row) => [...row].reverse().join(""));
  const vertical = original.slice().reverse();
  if (allowHorizontal && horizontal.join("\n") !== original.join("\n")) variants.push(horizontal);
  if (allowVertical && vertical.join("\n") !== original.join("\n")) variants.push(vertical);
  if (allowHorizontal && allowVertical) {
    const both = vertical.map((row) => [...row].reverse().join(""));
    if (!variants.some((variant) => variant.join("\n") === both.join("\n"))) variants.push(both);
  }
  return variants;
}

function shapedMatch(recipe: ShapedRecipe, grid: readonly (ItemStack | null)[], size: CraftingGridSize): readonly number[] | null {
  const bounds = filledBounds(grid, size);
  const patterns = mirroredPatterns(recipe);
  if (!bounds || patterns.length === 0) return null;
  for (const pattern of patterns) {
    const height = pattern.length;
    const width = pattern[0]?.length ?? 0;
    if (width !== bounds.width || height !== bounds.height) continue;
    let matches = true;
    const consumed: number[] = [];
    for (let y = 0; y < size && matches; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const index = y * size + x;
        const localX = x - bounds.x;
        const localY = y - bounds.y;
        const symbol = localX >= 0 && localY >= 0 ? pattern[localY]?.[localX] ?? " " : " ";
        const expected = symbol === " " ? null : recipe.key[symbol];
        const actual = grid[index];
        if (symbol !== " " && expected === undefined) throw new Error(`recipe ${recipe.id} references unknown key ${symbol}`);
        if (expected === null ? actual !== null : actual?.itemId !== expected) {
          matches = false;
          break;
        }
        if (expected !== undefined) consumed.push(index);
      }
    }
    if (matches) return consumed;
  }
  return null;
}

function shapelessMatch(recipe: Extract<Recipe, { kind: "shapeless" }>, grid: readonly (ItemStack | null)[]): readonly number[] | null {
  const want = recipeInputs(recipe);
  const remaining = want.map((itemId, ingredient) => ({ itemId, ingredient }));
  const consumed: number[] = [];
  for (let index = 0; index < grid.length; index += 1) {
    const item = grid[index];
    if (!item) continue;
    const found = remaining.findIndex((candidate) => candidate.itemId === item.itemId);
    if (found < 0) return null;
    remaining.splice(found, 1);
    consumed.push(index);
  }
  return remaining.length === 0 ? consumed : null;
}

/** Resolves a recipe against exactly one 2x2 or 3x3 grid. */
export function resolveRecipe(
  grid: readonly (ItemStack | null)[],
  size: CraftingGridSize,
  recipes: readonly Recipe[] = RECIPES,
): CraftMatch | null {
  assertGrid(grid, size);
  for (const recipe of recipes) {
    if (!allowedOnGrid(recipe, size)) continue;
    const consumed = recipe.kind === "shaped" ? shapedMatch(recipe, grid, size) : shapelessMatch(recipe, grid);
    if (consumed) return { recipe, output: recipeOutput(recipe), consumed };
  }
  return null;
}

export const matchRecipe = resolveRecipe;

export function craftResult(grid: readonly (ItemStack | null)[], size: CraftingGridSize, recipes: readonly Recipe[] = RECIPES): ItemStack | null {
  return resolveRecipe(grid, size, recipes)?.output ?? null;
}

/** Removes one unit from exactly the cells consumed by the resolved recipe. */
export function consumeCraftInputs(grid: readonly (ItemStack | null)[], match: CraftMatch): (ItemStack | null)[] {
  const consumed = new Set(match.consumed);
  return grid.map((cell, index) => {
    if (!cell || !consumed.has(index)) return cell ? { ...cell } : null;
    return cell.quantity === 1 ? null : { ...cell, quantity: cell.quantity - 1 };
  });
}

export function craftOnce(
  grid: readonly (ItemStack | null)[],
  size: CraftingGridSize,
  recipes: readonly Recipe[] = RECIPES,
): { readonly output: ItemStack; readonly grid: readonly (ItemStack | null)[]; readonly match: CraftMatch } | null {
  const match = resolveRecipe(grid, size, recipes);
  return match ? { output: { ...match.output }, grid: consumeCraftInputs(grid, match), match } : null;
}

export const consumeInputs = consumeCraftInputs;
