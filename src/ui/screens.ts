/**
 * The three slot screens: inventory, workbench, container.
 *
 * All three share the same bottom half — backpack over hotbar — because that is
 * the muscle memory the genre already installed in the player. What changes is
 * the top: a character sheet, a 3×3 bench, or someone else's 27 slots.
 *
 * Every one of them is a renderer. They read a `UiState`, they emit intents,
 * they never hold a stack.
 */
import { el } from "./dom";
import { CharacterPanel } from "./character";
import {
  CONTAINER_SIZE,
  GRID_COLUMNS,
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  resultAreaFor,
  slotsOf,
  type CraftArea,
  type SlotArea,
  type SlotRef,
  type UiState,
} from "./inventory";
import { Screen } from "./screen";
import { SlotGrid, createSlotCell, paintCell, type SlotHandlers } from "./slot-grid";

const EDGE: Readonly<Record<CraftArea, number>> = { craft2: 2, craft3: 3 };

/** Grid + arrow + result, the spec sheet's crafting card at either size. */
export class CraftPanel {
  readonly root: HTMLElement;
  readonly grid: SlotGrid;
  readonly result: HTMLButtonElement;

  constructor(
    readonly area: CraftArea,
    label: string,
    handlers: SlotHandlers,
  ) {
    const edge = EDGE[area];
    this.root = el("div", "craft");
    this.root.dataset["edge"] = String(edge);

    const heading = el("div", "section__label");
    heading.textContent = label;

    this.grid = new SlotGrid(area, edge * edge, { columns: edge, label }, handlers);
    this.grid.root.classList.add("craft__grid");

    const arrow = el("div", "craft__arrow");
    arrow.setAttribute("aria-hidden", "true");

    this.result = createSlotCell(resultAreaFor(area), 0, handlers);
    this.result.classList.add("slot--result");
    this.result.dataset["emptyLabel"] = "Crafting result, nothing to make yet";

    const out = el("div", "craft__out");
    out.append(this.result);

    const row = el("div", "craft__row");
    row.append(this.grid.root, arrow, out);
    this.root.append(heading, row);
  }

  update(state: UiState): void {
    this.grid.paint(slotsOf(state, this.area));
    const result = slotsOf(state, resultAreaFor(this.area))[0] ?? null;
    paintCell(this.result, result);
    this.root.dataset["ready"] = String(result !== null);
  }
}

/** Backpack over hotbar — the half of the screen that never changes. */
export class Backpack {
  readonly root: HTMLElement;
  readonly inventory: SlotGrid;
  readonly hotbar: SlotGrid;

  constructor(handlers: SlotHandlers) {
    this.root = el("div", "backpack");

    const invLabel = el("div", "section__label");
    invLabel.textContent = "Backpack";
    this.inventory = new SlotGrid(
      "inventory",
      INVENTORY_SIZE,
      { columns: GRID_COLUMNS, label: "Backpack" },
      handlers,
    );

    const barLabel = el("div", "section__label");
    barLabel.textContent = "Hotbar";
    this.hotbar = new SlotGrid(
      "hotbar",
      HOTBAR_SIZE,
      { columns: GRID_COLUMNS, label: "Hotbar", keyHints: true },
      handlers,
    );
    this.hotbar.root.classList.add("slots--hotbar");

    this.root.append(invLabel, this.inventory.root, barLabel, this.hotbar.root);
  }

  update(state: UiState): void {
    this.inventory.paint(state.inventory);
    this.hotbar.paint(state.hotbar);
    this.hotbar.markSelected(state.selectedSlot);
  }
}

export class InventoryScreen extends Screen {
  #character: CharacterPanel;
  #craft: CraftPanel;
  #backpack: Backpack;

  constructor(handlers: SlotHandlers, onClose: () => void) {
    super("inventory", "Inventory", { onClose });

    this.#character = new CharacterPanel(handlers);
    this.#craft = new CraftPanel("craft2", "Crafting", handlers);
    this.#backpack = new Backpack(handlers);

    const hint = el("p", "screen__hint");
    hint.textContent =
      "Drag to move · right-click to split · shift-click to send · E or Esc to close";

    const top = el("div", "inv-top");
    top.append(this.#character.root, this.#craft.root);
    this.body.append(top, this.#backpack.root, hint);
  }

  override update(state: UiState): void {
    this.#character.update(state);
    this.#craft.update(state);
    this.#backpack.update(state);
  }

  override quickTargets(ref: SlotRef): readonly SlotArea[] {
    switch (ref.area) {
      case "inventory":
        return ["equipment", "hotbar"];
      case "hotbar":
        return ["inventory"];
      default:
        return ["inventory", "hotbar"];
    }
  }
}

export class WorkbenchScreen extends Screen {
  #craft: CraftPanel;
  #backpack: Backpack;

  constructor(handlers: SlotHandlers, onClose: () => void) {
    super("workbench", "Workbench", { onClose });

    this.#craft = new CraftPanel("craft3", "Crafting", handlers);
    this.#backpack = new Backpack(handlers);

    const hint = el("p", "screen__hint");
    hint.textContent = "Take the result to spend the ingredients · shift-click to craft in bulk";

    this.body.append(this.#craft.root, hint, this.#backpack.root);
  }

  override update(state: UiState): void {
    this.#craft.update(state);
    this.#backpack.update(state);
  }

  override quickTargets(ref: SlotRef): readonly SlotArea[] {
    switch (ref.area) {
      case "inventory":
        return ["hotbar"];
      case "hotbar":
        return ["inventory"];
      default:
        return ["inventory", "hotbar"];
    }
  }
}

export class ContainerScreen extends Screen {
  #grid: SlotGrid;
  #backpack: Backpack;

  constructor(handlers: SlotHandlers, onClose: () => void) {
    super("container", "Chest", { onClose });

    const label = el("div", "section__label");
    label.textContent = "Contents";
    this.#grid = new SlotGrid(
      "container",
      CONTAINER_SIZE,
      { columns: GRID_COLUMNS, label: "Container contents" },
      handlers,
    );
    this.#backpack = new Backpack(handlers);

    const hint = el("p", "screen__hint");
    hint.textContent = "Shift-click to move a whole stack across · drag for anything finer";

    this.body.append(label, this.#grid.root, hint, this.#backpack.root);
  }

  override update(state: UiState): void {
    this.setTitle(state.container?.title ?? "Chest");
    this.#grid.paint(slotsOf(state, "container"));
    this.#backpack.update(state);
  }

  override quickTargets(ref: SlotRef): readonly SlotArea[] {
    // Shift-click is a two-way street: out of the chest into you, or into it.
    return ref.area === "container" ? ["inventory", "hotbar"] : ["container"];
  }
}
