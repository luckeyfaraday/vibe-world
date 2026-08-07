/**
 * The player's carried items: 36 backpack slots over the 9-slot hotbar row.
 *
 * Every screen shows this — you cannot move an item into a chest or onto a
 * bench from a panel that does not show where the item lives. Building it once
 * means the backpack has the same geometry, the same tab stop and the same
 * arrow navigation everywhere it appears.
 *
 * The hotbar is deliberately a *separate* grid rather than the last row of a
 * 45-slot one: it is the row that is visible while playing, it carries the 1–9
 * key hints and the live selection ring, and it is a distinct quick-move target.
 */
import { el } from "./dom";
import { GRID_COLUMNS, HOTBAR_SIZE, INVENTORY_SIZE, type UiState } from "./inventory";
import { SlotGrid, type SlotHandlers } from "./slot-grid";

export class BackpackSection {
  readonly root: HTMLElement;
  readonly inventory: SlotGrid;
  readonly hotbar: SlotGrid;

  constructor(handlers: SlotHandlers) {
    this.root = el("div", "backpack");

    const title = el("h3", "section__title");
    title.textContent = "Backpack";

    this.inventory = new SlotGrid(
      "inventory",
      INVENTORY_SIZE,
      { columns: GRID_COLUMNS, label: "Backpack" },
      handlers,
    );

    const hotbarTitle = el("h3", "section__title");
    hotbarTitle.textContent = "Hotbar";

    this.hotbar = new SlotGrid(
      "hotbar",
      HOTBAR_SIZE,
      { columns: GRID_COLUMNS, label: "Hotbar", keyHints: true, className: "slots--hotbar" },
      handlers,
    );

    this.root.append(title, this.inventory.root, hotbarTitle, this.hotbar.root);
  }

  paint(state: UiState): void {
    this.inventory.paint(state.inventory);
    this.hotbar.paint(state.hotbar);
    this.hotbar.markSelected(state.selectedSlot);
  }
}
