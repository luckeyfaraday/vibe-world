/**
 * A crafting grid and the slot it resolves into.
 *
 * One component covers both the 2×2 personal grid and the 3×3 workbench: the
 * only differences are the edge length and which area the slots belong to, and
 * a 2×2 recipe matches identically on either because the matcher works off the
 * grid's bounding box (see `recipes.ts`).
 *
 * The result slot is *derived*, never stored — it is recomputed from the grid on
 * every paint, and taking from it is what consumes the inputs. That is the whole
 * reason `slotsOf` treats `result2`/`result3` as computed areas.
 */
import { el } from "./dom";
import { itemDef } from "./items";
import { matchRecipe } from "./recipes";
import { SlotGrid, type SlotHandlers } from "./slot-grid";
import { resultAreaFor, slotsOf, type CraftArea, type UiState } from "./inventory";

const EDGE: Readonly<Record<CraftArea, number>> = { craft2: 2, craft3: 3 };

export class CraftPanel {
  readonly root: HTMLElement;
  readonly grid: SlotGrid;
  readonly result: SlotGrid;

  #recipeName: HTMLElement;

  constructor(
    readonly area: CraftArea,
    title: string,
    handlers: SlotHandlers,
  ) {
    const edge = EDGE[area];
    this.root = el("div", "craft");
    this.root.dataset["edge"] = String(edge);

    const heading = el("h3", "section__title");
    heading.textContent = title;

    this.grid = new SlotGrid(
      area,
      edge * edge,
      { columns: edge, label: `${title} grid`, className: "slots--craft" },
      handlers,
    );

    const arrow = el("div", "craft__arrow");
    arrow.setAttribute("aria-hidden", "true");

    const resultArea = resultAreaFor(area);
    this.result = new SlotGrid(
      resultArea,
      1,
      { columns: 1, label: `${title} result`, className: "slots--result" },
      handlers,
    );
    const resultCell = this.result.cells[0];
    if (resultCell) resultCell.dataset["emptyLabel"] = "Result slot, no recipe matched";

    this.#recipeName = el("div", "craft__recipe");

    const bench = el("div", "craft__bench");
    bench.append(this.grid.root, arrow, this.result.root);
    this.root.append(heading, bench, this.#recipeName);
  }

  paint(state: UiState): void {
    const cells = slotsOf(state, this.area);
    this.grid.paint(cells);

    const recipe = matchRecipe(cells, EDGE[this.area]);
    this.result.paint([recipe?.out ?? null]);
    this.#recipeName.textContent = recipe ? itemDef(recipe.out.itemId).name : "";
    this.root.dataset["ready"] = String(recipe !== null);
  }
}
