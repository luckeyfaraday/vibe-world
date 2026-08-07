/**
 * The three item screens, each assembled from the shared parts.
 *
 * They are thin on purpose: a screen is a title, an arrangement, and a paint
 * pass. All behaviour lives in `Screen` (focus trap), `SlotGrid` (navigation),
 * `CraftPanel` (recipes) and the reducer, so adding a fourth screen is layout
 * work rather than interaction work.
 */
import { button, el } from "./dom";
import { BackpackSection } from "./backpack";
import { CharacterPanel } from "./character";
import { CraftPanel } from "./craft";
import { Screen } from "./screen";
import { SlotGrid, type SlotHandlers } from "./slot-grid";
import { CONTAINER_SIZE, GRID_COLUMNS, type UiState } from "./inventory";

/** Inventory: character and personal 2×2 grid up top, carried items below. */
export class InventoryScreen extends Screen {
  readonly character: CharacterPanel;
  readonly craft: CraftPanel;
  readonly backpack: BackpackSection;

  constructor(handlers: SlotHandlers) {
    super("inventory", "Inventory", { className: "screen--inventory" });

    this.character = new CharacterPanel(handlers);
    this.craft = new CraftPanel("craft2", "Crafting", handlers);
    this.backpack = new BackpackSection(handlers);

    const top = el("div", "screen__cols");
    top.append(this.character.root, this.craft.root);
    this.body.append(top, this.backpack.root);
  }

  override focusFirst(): void {
    this.backpack.inventory.focusFirst();
  }

  paint(state: UiState): void {
    this.character.paint(state);
    this.craft.paint(state);
    this.backpack.paint(state);
  }
}

/** Workbench: the 3×3 grid, which is the only reason to walk up to one. */
export class WorkbenchScreen extends Screen {
  readonly craft: CraftPanel;
  readonly backpack: BackpackSection;

  constructor(handlers: SlotHandlers) {
    super("workbench", "Workbench", { className: "screen--workbench" });

    this.craft = new CraftPanel("craft3", "Crafting", handlers);
    this.backpack = new BackpackSection(handlers);
    this.body.append(this.craft.root, this.backpack.root);
  }

  override focusFirst(): void {
    this.craft.grid.focusFirst();
  }

  paint(state: UiState): void {
    this.craft.paint(state);
    this.backpack.paint(state);
  }
}

export type BulkDirection = "take" | "store";

/** Chest: the container's slots over the player's, transfers in both directions. */
export class ContainerScreen extends Screen {
  readonly container: SlotGrid;
  readonly backpack: BackpackSection;

  /** Take All / Store All — the host runs the loop, this only asks. */
  onBulk: ((direction: BulkDirection) => void) | null = null;

  constructor(handlers: SlotHandlers) {
    super("container", "Chest", { className: "screen--container" });

    const head = el("div", "container__head");
    const title = el("h3", "section__title");
    title.textContent = "Contents";
    const actions = el("div", "container__actions");
    for (const [direction, label] of [
      ["take", "Take all"],
      ["store", "Store all"],
    ] as const) {
      const btn = button("btn", label);
      btn.addEventListener("click", () => this.onBulk?.(direction));
      actions.append(btn);
    }
    head.append(title, actions);

    this.container = new SlotGrid(
      "container",
      CONTAINER_SIZE,
      { columns: GRID_COLUMNS, label: "Chest contents" },
      handlers,
    );

    const hint = el("p", "screen__hint");
    hint.textContent = "Shift-click a stack to send it straight across.";

    // Head, grid and hint travel as one block so the head's actions line up
    // with the right edge of the grid rather than the panel.
    const section = el("div", "container");
    section.append(head, this.container.root, hint);

    this.backpack = new BackpackSection(handlers);
    this.body.append(section, this.backpack.root);
  }

  override focusFirst(): void {
    this.container.focusFirst();
  }

  paint(state: UiState): void {
    const open = state.container;
    this.setTitle(open?.title ?? "Chest");
    this.container.paint(open?.slots ?? []);
    this.backpack.paint(state);
  }
}
