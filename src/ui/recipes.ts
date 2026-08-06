/**
 * Mock recipe book for the crafting panels.
 *
 * The real recipe table belongs to `src/sim` — this one exists so the 2×2 and
 * 3×3 grids can be designed, driven and screenshotted before it lands. It
 * covers the Alpha tool ladder from docs/ALPHA-SLICE.md (wood → stone → iron,
 * plus torches, chest, planks, sticks) which is enough shape variety to prove
 * the matcher: shaped, shapeless, and shape-invariant-under-translation.
 */
import { sameItem, type ItemStack } from "./items";

export type Recipe =
  | {
      readonly kind: "shaped";
      readonly id: string;
      /** Rows of single-character keys; a space is "must be empty". */
      readonly pattern: readonly string[];
      readonly key: Readonly<Record<string, string>>;
      readonly out: ItemStack;
    }
  | {
      readonly kind: "shapeless";
      readonly id: string;
      /** Item ids, one entry per ingredient consumed. Order is irrelevant. */
      readonly inputs: readonly string[];
      readonly out: ItemStack;
    };

const out = (itemId: string, count: number): ItemStack => ({ itemId, count, durability: null });

/** A tool comes off the bench pristine; the sim will wear it down from here. */
const tool = (itemId: string): ItemStack => ({ itemId, count: 1, durability: 1 });

const P = { P: "plank", S: "stick", C: "cobblestone", I: "iron_ingot", O: "coal" };

export const RECIPES: readonly Recipe[] = [
  { kind: "shapeless", id: "planks", inputs: ["log_oak"], out: out("plank", 4) },
  { kind: "shapeless", id: "planks_pine", inputs: ["log_pine"], out: out("plank", 4) },
  {
    kind: "shaped",
    id: "stick",
    pattern: ["P", "P"],
    key: { P: P.P },
    out: out("stick", 4),
  },
  {
    kind: "shaped",
    id: "workbench",
    pattern: ["PP", "PP"],
    key: { P: P.P },
    out: out("workbench", 1),
  },
  {
    kind: "shaped",
    id: "torch",
    pattern: ["O", "S"],
    key: { O: P.O, S: P.S },
    out: out("torch", 4),
  },
  {
    kind: "shaped",
    id: "chest",
    pattern: ["PPP", "P P", "PPP"],
    key: { P: P.P },
    out: out("chest", 1),
  },
  {
    kind: "shaped",
    id: "wood_pickaxe",
    pattern: ["PPP", " S ", " S "],
    key: { P: P.P, S: P.S },
    out: tool("wood_pickaxe"),
  },
  {
    kind: "shaped",
    id: "stone_pickaxe",
    pattern: ["CCC", " S ", " S "],
    key: { C: P.C, S: P.S },
    out: tool("stone_pickaxe"),
  },
  {
    kind: "shaped",
    id: "iron_pickaxe",
    pattern: ["III", " S ", " S "],
    key: { I: P.I, S: P.S },
    out: tool("iron_pickaxe"),
  },
  {
    kind: "shaped",
    id: "wood_axe",
    pattern: ["PP", "PS", " S"],
    key: { P: P.P, S: P.S },
    out: tool("wood_axe"),
  },
  {
    kind: "shaped",
    id: "stone_axe",
    pattern: ["CC", "CS", " S"],
    key: { C: P.C, S: P.S },
    out: tool("stone_axe"),
  },
  {
    kind: "shaped",
    id: "sword",
    pattern: ["I", "I", "S"],
    key: { I: P.I, S: P.S },
    out: tool("sword"),
  },
  {
    kind: "shaped",
    id: "shield_wood",
    pattern: ["PPP", "PPP", " P "],
    key: { P: P.P },
    out: tool("shield_wood"),
  },
  {
    kind: "shapeless",
    id: "fruit_salad",
    inputs: ["apple", "berries", "berries"],
    out: out("fruit_salad", 1),
  },
];

interface Bounds {
  readonly x0: number;
  readonly y0: number;
  readonly w: number;
  readonly h: number;
}

/** Tightest box containing every filled cell, or null when the grid is empty. */
function boundsOf(grid: readonly (ItemStack | null)[], size: number): Bounds | null {
  let x0 = size;
  let y0 = size;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!grid[y * size + x]) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function matchesShaped(
  recipe: Extract<Recipe, { kind: "shaped" }>,
  grid: readonly (ItemStack | null)[],
  size: number,
  box: Bounds,
): boolean {
  const rows = recipe.pattern;
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  // Compared against the *bounding box*, so a recipe laid out in the bottom
  // right of a 3×3 matches the same as one in the top left.
  if (w !== box.w || h !== box.h) return false;

  for (let y = 0; y < h; y++) {
    const row = rows[y] ?? "";
    for (let x = 0; x < w; x++) {
      const want = recipe.key[row[x] ?? " "] ?? null;
      const got = grid[(box.y0 + y) * size + (box.x0 + x)] ?? null;
      if (want === null && got !== null) return false;
      if (want !== null && got?.itemId !== want) return false;
    }
  }
  return true;
}

function matchesShapeless(
  recipe: Extract<Recipe, { kind: "shapeless" }>,
  grid: readonly (ItemStack | null)[],
): boolean {
  const have: string[] = [];
  for (const cell of grid) if (cell) have.push(cell.itemId);
  if (have.length !== recipe.inputs.length) return false;

  const pool = [...have];
  for (const want of recipe.inputs) {
    const i = pool.indexOf(want);
    if (i < 0) return false;
    pool.splice(i, 1);
  }
  return true;
}

/**
 * First recipe the grid satisfies, or null.
 *
 * `size` is the grid edge (2 for the personal grid, 3 for the workbench), so a
 * 2×2 recipe crafts identically on either.
 */
export function matchRecipe(
  grid: readonly (ItemStack | null)[],
  size: number,
): Recipe | null {
  const box = boundsOf(grid, size);
  if (!box) return null;

  for (const recipe of RECIPES) {
    const ok =
      recipe.kind === "shaped"
        ? matchesShaped(recipe, grid, size, box)
        : matchesShapeless(recipe, grid);
    if (ok) return recipe;
  }
  return null;
}

/** The stack a grid currently yields, or null when nothing matches. */
export function craftResult(
  grid: readonly (ItemStack | null)[],
  size: number,
): ItemStack | null {
  return matchRecipe(grid, size)?.out ?? null;
}

/** The grid after one craft is taken: every ingredient loses exactly one. */
export function consumeInputs(
  grid: readonly (ItemStack | null)[],
): (ItemStack | null)[] {
  return grid.map((cell) =>
    cell === null || cell.count <= 1 ? null : { ...cell, count: cell.count - 1 },
  );
}

/** How many more of `result` will fit on top of what the cursor already holds. */
export function stacksOnto(cursor: ItemStack | null, result: ItemStack, limit: number): boolean {
  return cursor === null || (sameItem(cursor, result) && cursor.count + result.count <= limit);
}
