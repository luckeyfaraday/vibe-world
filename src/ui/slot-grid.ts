/**
 * Slot cells and the grids they sit in.
 *
 * Every interactive slot in the UI — backpack, hotbar, equipment, crafting,
 * container — is one of these, so drag, tooltip, keyboard and focus behaviour is
 * written once. Cells are real `<button>`s: they are keyboard-operable for free,
 * and the grid uses roving tabindex so 45 slots cost one Tab stop, not 45.
 */
import { iconFor } from "./icons";
import { itemDef, type ItemStack } from "./items";
import { el, button, clamp01 } from "./dom";
import { slotRef, type SlotArea, type SlotRef } from "./inventory";
import { wearBand } from "./tooltip";

/** A press on a slot, normalised across pointer and keyboard. */
export interface SlotAction {
  readonly ref: SlotRef;
  readonly node: HTMLElement;
  readonly button: "primary" | "secondary";
  readonly shift: boolean;
  /** The originating pointer event, or null when the press came from the keyboard. */
  readonly pointer: PointerEvent | null;
}

export interface SlotHandlers {
  readonly onPress: (action: SlotAction) => void;
  readonly onHover: (ref: SlotRef, node: HTMLElement, stack: ItemStack) => void;
  readonly onHoverEnd: () => void;
}

const SELECTOR = "[data-slot-area]";

/** Resolve the slot under a viewport point, or null if the point missed. */
export function refAtPoint(x: number, y: number): SlotRef | null {
  const hit = document.elementFromPoint(x, y);
  const cell = hit instanceof Element ? hit.closest<HTMLElement>(SELECTOR) : null;
  if (!cell) return null;
  const area = cell.dataset["slotArea"];
  const index = Number(cell.dataset["slotIndex"]);
  return area === undefined || Number.isNaN(index) ? null : slotRef(area as SlotArea, index);
}

/** Anything that can be searched — an open screen's root, or the document. */
export type QueryRoot = Pick<ParentNode, "querySelector">;

/**
 * The cell for a ref, searched inside `root`.
 *
 * Scoping matters: every screen renders its own copy of the backpack, so a
 * document-wide lookup for `inventory:0` would find the hidden one about a
 * third of the time. Callers pass the panel that is actually in front.
 */
export function cellFor(ref: SlotRef, root: QueryRoot = document): HTMLElement | null {
  return root.querySelector<HTMLElement>(
    `[data-slot-area="${ref.area}"][data-slot-index="${ref.index}"]`,
  );
}

/** Play the "that slot will not take this" nudge. */
export function flashReject(node: HTMLElement): void {
  node.dataset["reject"] = "true";
  setTimeout(() => delete node.dataset["reject"], 320);
}

export function createSlotCell(
  area: SlotArea,
  index: number,
  handlers: SlotHandlers,
): HTMLButtonElement {
  const cell = button("slot slot--cell");
  cell.dataset["slotArea"] = area;
  cell.dataset["slotIndex"] = String(index);
  cell.tabIndex = -1;

  const press = (ev: PointerEvent): void => {
    if (ev.button !== 0 && ev.button !== 2) return;
    // Keep focus and selection where we put them; the browser's default
    // mousedown behaviour would otherwise fight the drag.
    ev.preventDefault();
    cell.focus();
    handlers.onPress({
      ref: slotRef(area, index),
      node: cell,
      button: ev.button === 2 ? "secondary" : "primary",
      shift: ev.shiftKey,
      pointer: ev,
    });
  };

  cell.addEventListener("pointerdown", press);
  cell.addEventListener("contextmenu", (ev) => ev.preventDefault());

  const hover = (): void => {
    const stack = readStack(cell);
    if (stack) handlers.onHover(slotRef(area, index), cell, stack);
    else handlers.onHoverEnd();
  };
  cell.addEventListener("pointerenter", hover);
  cell.addEventListener("focus", hover);
  cell.addEventListener("pointerleave", handlers.onHoverEnd);
  cell.addEventListener("blur", handlers.onHoverEnd);

  cell.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    ev.preventDefault();
    handlers.onPress({
      ref: slotRef(area, index),
      node: cell,
      button: ev.altKey ? "secondary" : "primary",
      shift: ev.shiftKey,
      pointer: null,
    });
  });

  return cell;
}

/** The stack a cell is currently painted with, parked on the node itself. */
const STACKS = new WeakMap<HTMLElement, ItemStack | null>();

export const readStack = (cell: HTMLElement): ItemStack | null => STACKS.get(cell) ?? null;

export function paintCell(cell: HTMLElement, stack: ItemStack | null): void {
  STACKS.set(cell, stack);
  cell.querySelector(".slot__icon")?.remove();
  cell.querySelector(".slot__count")?.remove();
  cell.querySelector(".slot__durability")?.remove();
  cell.dataset["filled"] = String(stack !== null);

  if (!stack) {
    cell.setAttribute("aria-label", cell.dataset["emptyLabel"] ?? "Empty slot");
    return;
  }

  const def = itemDef(stack.itemId);
  const icon = el("img", "slot__icon");
  icon.src = iconFor(stack.itemId);
  icon.alt = "";
  cell.append(icon);

  if (stack.count > 1) {
    const count = el("span", "slot__count");
    count.textContent = String(stack.count);
    cell.append(count);
  }

  if (stack.durability !== null) {
    const bar = el("div", "slot__durability");
    bar.dataset["band"] = wearBand(stack.durability);
    const fill = el("i");
    fill.style.width = `${clamp01(stack.durability) * 100}%`;
    bar.append(fill);
    cell.append(bar);
  }

  const wear = stack.durability === null ? "" : `, ${Math.round(stack.durability * 100)}% durability`;
  cell.setAttribute(
    "aria-label",
    `${def.name}${stack.count > 1 ? ` ×${stack.count}` : ""}${wear}`,
  );
}

export interface GridOptions {
  readonly columns: number;
  /** Accessible name for the group, e.g. "Backpack". */
  readonly label: string;
  /** Draw 1–9 key hints, the way the HUD hotbar does. */
  readonly keyHints?: boolean;
  readonly className?: string;
  /** Arrow-key target override for grids whose visual layout is not row-major; null means the arrow leads nowhere. */
  readonly navigate?: (from: number, key: string) => number | null;
}

/**
 * A rectangular block of slots with roving-tabindex arrow navigation.
 *
 * Only the active cell is in the tab order; arrows move within the grid. That is
 * what makes the focus trap in `Screen` usable — Tab walks between *regions*
 * (backpack, hotbar, equipment, buttons) instead of 80-odd individual slots.
 */
export class SlotGrid {
  readonly root: HTMLElement;
  readonly cells: readonly HTMLButtonElement[];

  #active = 0;
  #navigate: ((from: number, key: string) => number | null) | undefined;

  constructor(
    readonly area: SlotArea,
    count: number,
    options: GridOptions,
    handlers: SlotHandlers,
  ) {
    this.#navigate = options.navigate;
    this.root = el("div", `slots ${options.className ?? ""}`.trim());
    this.root.setAttribute("role", "group");
    this.root.setAttribute("aria-label", options.label);
    this.root.style.setProperty("--columns", String(options.columns));

    const cells: HTMLButtonElement[] = [];
    for (let i = 0; i < count; i++) {
      const cell = createSlotCell(area, i, handlers);
      if (options.keyHints) {
        const key = el("span", "slot__key");
        key.textContent = String(i + 1);
        cell.append(key);
      }
      cell.addEventListener("keydown", (ev) => this.#nav(ev, i, options.columns, count));
      cell.addEventListener("focus", () => this.#setActive(i));
      cells.push(cell);
      this.root.append(cell);
    }
    this.cells = cells;
    this.#setActive(0);
  }

  paint(slots: readonly (ItemStack | null)[]): void {
    for (let i = 0; i < this.cells.length; i++) {
      const cell = this.cells[i];
      if (cell) paintCell(cell, slots[i] ?? null);
    }
  }

  /** Lift one cell the way the HUD marks the live hotbar slot. */
  markSelected(index: number): void {
    for (let i = 0; i < this.cells.length; i++) {
      const cell = this.cells[i];
      if (cell) cell.dataset["selected"] = String(i === index);
    }
  }

  focusFirst(): void {
    this.cells[this.#active]?.focus();
  }

  #setActive(index: number): void {
    this.#active = index;
    for (let i = 0; i < this.cells.length; i++) {
      const cell = this.cells[i];
      if (cell) cell.tabIndex = i === index ? 0 : -1;
    }
  }

  #nav(ev: KeyboardEvent, from: number, columns: number, count: number): void {
    let to: number | null;
    if (this.#navigate) {
      to = this.#navigate(from, ev.key);
    } else {
      const step =
        ev.key === "ArrowRight" ? 1
        : ev.key === "ArrowLeft" ? -1
        : ev.key === "ArrowDown" ? columns
        : ev.key === "ArrowUp" ? -columns
        : 0;
      if (step === 0) return;
      to = from + step;
    }
    if (to === null || to === from || to < 0 || to >= count) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.#setActive(to);
    this.cells[to]?.focus();
  }
}
