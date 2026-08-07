/**
 * The pointer and keyboard paths, driven through the real `GameUi`.
 *
 * These go through the shipped code end to end: a `pointerdown` on a real slot
 * button, the intent it emits, `reduce` as the host, and the repaint that comes
 * back. Only the DOM underneath is a stand-in (`testing/dom-harness.ts`), and
 * the geometry it hit-tests against is stated explicitly by `layoutRow`.
 */
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import { emptySlots, reduce, slotRef, stackAt, type SlotRef, type UiState } from "./inventory";
import type { ItemStack } from "./items";
import { mockHudExtras, mockState, stack } from "./mock-state";
import { GameUi } from "./ui";
import { focusables } from "./screen";
import {
  asFake,
  installDom,
  layoutRow,
  pointer,
  keydown,
  styleOf,
  uninstallDom,
  windowPointer,
} from "./testing/dom-harness";

/** Slot geometry for the hit test: 40 units square, rows 40 apart. */
const SIZE = 40;

interface Harness {
  readonly ui: GameUi;
  state: UiState;
}

let h: Harness;

/** Lay the open screen's grids out so `elementFromPoint` has something to find. */
function layoutInventory(ui: GameUi): void {
  const backpack = ui.inventory.backpack.inventory.cells;
  for (let row = 0; row < 4; row++) {
    layoutRow(backpack.slice(row * 9, row * 9 + 9), 0, row * SIZE, SIZE);
  }
  layoutRow(ui.inventory.backpack.hotbar.cells, 0, SIZE * 5, SIZE);
  layoutRow(ui.inventory.character.equipment.cells, 0, SIZE * 7, SIZE);
}

const cell = (ui: GameUi, ref: SlotRef): HTMLElement => {
  const node =
    ref.area === "hotbar"
      ? ui.inventory.backpack.hotbar.cells[ref.index]
      : ref.area === "equipment"
        ? ui.inventory.character.equipment.cells[ref.index]
        : ui.inventory.backpack.inventory.cells[ref.index];
  if (!node) throw new Error(`no cell for ${ref.area}:${ref.index}`);
  return node;
};

/** How many of an item a run of slots holds. */
const total = (slots: readonly (ItemStack | null)[], itemId: string | undefined): number =>
  slots.reduce((n, s) => n + (s !== null && s.itemId === itemId ? s.count : 0), 0);

/** The viewport centre of a laid-out cell. */
const centre = (node: HTMLElement): { x: number; y: number } => {
  const b = asFake(node).box;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

beforeEach(() => {
  installDom();
  const state = mockState();
  const ui = new GameUi(state, mockHudExtras());
  h = { ui, state };
  ui.onIntent = (intent) => {
    h.state = reduce(h.state, intent);
    ui.setState(h.state);
  };
});

afterEach(() => {
  h.ui.destroy();
  uninstallDom();
});

describe("drag and drop", () => {
  beforeEach(() => {
    h.ui.open("inventory");
    layoutInventory(h.ui);
  });

  it("moves a stack from one slot to another", () => {
    const from = slotRef("inventory", 0);
    const to = slotRef("inventory", 30); // empty
    const moved = stackAt(h.state, from);

    pointer(cell(h.ui, from), "pointerdown");
    expect(h.state.cursor?.stack).toEqual(moved);

    const target = centre(cell(h.ui, to));
    windowPointer("pointermove", target.x, target.y);
    windowPointer("pointerup", target.x, target.y);

    expect(stackAt(h.state, to)).toEqual(moved);
    expect(stackAt(h.state, from)).toBeNull();
    expect(h.state.cursor).toBeNull();
  });

  it("moves a stack across areas, backpack to hotbar", () => {
    const from = slotRef("inventory", 3);
    const to = slotRef("hotbar", 8);
    const moved = stackAt(h.state, from);

    pointer(cell(h.ui, from), "pointerdown");
    const target = centre(cell(h.ui, to));
    windowPointer("pointermove", target.x, target.y);
    windowPointer("pointerup", target.x, target.y);

    expect(stackAt(h.state, to)).toEqual(moved);
    expect(stackAt(h.state, from)).toBeNull();
  });

  it("keeps the carried stack under the pointer", () => {
    pointer(cell(h.ui, slotRef("inventory", 0)), "pointerdown");
    expect(asFake(h.ui.drag.root).hidden).toBe(false);

    windowPointer("pointermove", 640, 400);
    expect(h.ui.drag.position).toEqual({ x: 640, y: 400 });
    expect(styleOf(h.ui.drag.root).transform).toContain("640px");
    expect(styleOf(h.ui.drag.root).transform).toContain("400px");

    windowPointer("pointermove", 900, 120);
    expect(h.ui.drag.position).toEqual({ x: 900, y: 120 });
    expect(styleOf(h.ui.drag.root).transform).toContain("900px");
    // Still carrying it, and it still says how many.
    expect(asFake(h.ui.drag.root).textContent).toBe("64");
  });

  it("returns the stack to its origin when it is dropped on nothing", () => {
    const from = slotRef("inventory", 0);
    const original = stackAt(h.state, from);

    pointer(cell(h.ui, from), "pointerdown");
    expect(stackAt(h.state, from)).toBeNull();

    // Far outside every laid-out slot.
    windowPointer("pointermove", 1200, 800);
    windowPointer("pointerup", 1200, 800);

    expect(stackAt(h.state, from)).toEqual(original);
    expect(h.state.cursor).toBeNull();
    expect(asFake(h.ui.drag.root).hidden).toBe(true);
  });

  it("returns the stack when the slot it lands on refuses it", () => {
    const from = slotRef("inventory", 0); // cobblestone
    const helmet = slotRef("equipment", 0);
    const original = stackAt(h.state, from);
    const worn = stackAt(h.state, helmet);

    pointer(cell(h.ui, from), "pointerdown");
    const target = centre(cell(h.ui, helmet));
    windowPointer("pointermove", target.x, target.y);
    windowPointer("pointerup", target.x, target.y);

    expect(stackAt(h.state, helmet)).toEqual(worn);
    expect(stackAt(h.state, from)).toEqual(original);
    expect(h.state.cursor).toBeNull();
    expect(asFake(cell(h.ui, helmet)).dataset["reject"]).toBe("true");
  });

  it("takes a stack that a press releases without moving, then places it on the next press", () => {
    const from = slotRef("inventory", 0);
    const to = slotRef("inventory", 31); // empty

    const start = centre(cell(h.ui, from));
    pointer(cell(h.ui, from), "pointerdown");
    windowPointer("pointerup", start.x, start.y);
    // A click, not a drag: the stack stays on the cursor.
    expect(h.state.cursor).not.toBeNull();

    pointer(cell(h.ui, to), "pointerdown");
    expect(stackAt(h.state, to)?.itemId).toBe("cobblestone");
    expect(h.state.cursor).toBeNull();
  });

  it("splits a stack on right-click and puts one down per right-click", () => {
    const ref = slotRef("inventory", 0);
    pointer(cell(h.ui, ref), "pointerdown", { button: 2 });

    expect(h.state.cursor?.stack.count).toBe(32);
    expect(stackAt(h.state, ref)?.count).toBe(32);

    pointer(cell(h.ui, slotRef("inventory", 16)), "pointerdown", { button: 2 });
    expect(stackAt(h.state, slotRef("inventory", 16))?.count).toBe(1);
    expect(h.state.cursor?.stack.count).toBe(31);
  });

  it("shift-click sends a stack straight to the hotbar", () => {
    const ref = slotRef("inventory", 8); // apples, and the hotbar already has 3
    pointer(cell(h.ui, ref), "pointerdown", { shiftKey: true });

    expect(stackAt(h.state, ref)).toBeNull();
    expect(stackAt(h.state, slotRef("hotbar", 6))?.count).toBe(7);
  });
});

describe("crafting through the workbench screen", () => {
  it("shows the resolved recipe and consumes the inputs when it is taken", () => {
    const ui = h.ui;
    ui.open("workbench");

    const resultCell = ui.workbench.craft.result.cells[0];
    if (!resultCell) throw new Error("no result cell");
    expect(asFake(resultCell).getAttribute("aria-label")).toContain("Stone Pickaxe");
    expect(asFake(ui.workbench.craft.root).dataset["ready"]).toBe("true");

    pointer(resultCell, "pointerdown");
    expect(h.state.cursor?.stack.itemId).toBe("stone_pickaxe");
    expect(h.state.craft3[0]?.count).toBe(11);
    expect(h.state.craft3[4]?.count).toBe(5);

    // The grid still resolves, and the result slot repainted to show it.
    expect(asFake(resultCell).getAttribute("aria-label")).toContain("Stone Pickaxe");
  });
});

describe("the container screen", () => {
  beforeEach(() => {
    h.ui.open("container");
    layoutRow(h.ui.chest.container.cells.slice(0, 9), 0, 0, SIZE);
    layoutRow(h.ui.chest.backpack.inventory.cells.slice(0, 9), 0, SIZE * 3, SIZE);
  });

  it("shift-clicks stacks out of the chest and back into it", () => {
    const chestCell = h.ui.chest.container.cells[0];
    if (!chestCell) throw new Error("no chest cell");
    const taken = stackAt(h.state, slotRef("container", 0));

    pointer(chestCell, "pointerdown", { shiftKey: true });
    expect(stackAt(h.state, slotRef("container", 0))).toBeNull();
    const carried = total(h.state.inventory.concat(h.state.hotbar), taken?.itemId);
    expect(carried).toBe(14); // 2 already carried plus the chest's 12

    const packCell = h.ui.chest.backpack.inventory.cells[2];
    if (!packCell) throw new Error("no backpack cell");
    const stored = stackAt(h.state, slotRef("inventory", 2));
    pointer(packCell, "pointerdown", { shiftKey: true });

    expect(stackAt(h.state, slotRef("inventory", 2))).toBeNull();
    expect(total(h.state.container?.slots ?? [], stored?.itemId)).toBe(stored?.count);
  });

  it("drags a stack from the chest into the backpack", () => {
    const chestCell = h.ui.chest.container.cells[1];
    if (!chestCell) throw new Error("no chest cell");
    const moved = stackAt(h.state, slotRef("container", 1));

    pointer(chestCell, "pointerdown");
    const target = centre(h.ui.chest.backpack.inventory.cells[7] as HTMLElement);
    windowPointer("pointermove", target.x, target.y);
    windowPointer("pointerup", target.x, target.y);

    expect(stackAt(h.state, slotRef("inventory", 7))).toEqual(moved);
    expect(stackAt(h.state, slotRef("container", 1))).toBeNull();
  });

  it("empties the chest with Take all", () => {
    const before = (h.state.container?.slots ?? []).filter(Boolean).length;
    expect(before).toBeGreaterThan(0);

    const takeAll = asFake(h.ui.chest.root).querySelectorAll(".btn")[0];
    if (!takeAll) throw new Error("no Take all button");
    pointer(takeAll, "click");

    expect((h.state.container?.slots ?? []).filter(Boolean).length).toBe(0);
  });

  it("stores everything the chest can take with Store all", () => {
    const base = mockState();
    const state: UiState = {
      ...base,
      inventory: base.inventory.map((_, i) =>
        i === 0 ? stack("plank", 20) : i === 1 ? stack("torch", 10) : null,
      ),
      hotbar: base.hotbar.map(() => null),
      container: { title: "Camp Chest", slots: [stack("plank", 60), ...emptySlots(26)] },
    };
    h.state = state;
    h.ui.setState(state);

    const storeAll = asFake(h.ui.chest.root).querySelectorAll(".btn")[1];
    if (!storeAll) throw new Error("no Store all button");
    pointer(storeAll, "click");

    expect(h.state.inventory.every((s) => s === null)).toBe(true);
    expect(h.state.hotbar.every((s) => s === null)).toBe(true);
    expect(h.state.container?.slots[0]?.count).toBe(64);
    expect(h.state.container?.slots[1]?.count).toBe(16);
    expect(h.state.container?.slots[2]?.count).toBe(10);
  });

  it("Store all leaves behind whatever the chest cannot take", () => {
    const base = mockState();
    const state: UiState = {
      ...base,
      inventory: base.inventory.map((_, i) => (i === 0 ? stack("torch", 5) : null)),
      hotbar: base.hotbar.map(() => null),
      container: { title: "Full Chest", slots: emptySlots(27).map(() => stack("stone", 64)) },
    };
    h.state = state;
    h.ui.setState(state);

    const storeAll = asFake(h.ui.chest.root).querySelectorAll(".btn")[1];
    if (!storeAll) throw new Error("no Store all button");
    pointer(storeAll, "click");

    expect(h.state.inventory[0]?.count).toBe(5);
    expect((h.state.container?.slots ?? []).every((s) => s?.itemId === "stone")).toBe(true);
  });
});

describe("equipment navigation", () => {
  const at = (i: number): HTMLElement => {
    const node = h.ui.inventory.character.equipment.cells[i];
    if (!node) throw new Error(`no equipment cell ${i}`);
    return node;
  };

  beforeEach(() => {
    h.ui.open("inventory");
  });

  it("walks the two columns around the doll", () => {
    at(0).focus();
    keydown("ArrowDown", {}, at(0));
    expect(document.activeElement).toBe(at(1));

    keydown("ArrowRight", {}, at(1));
    expect(document.activeElement).toBe(at(5));

    keydown("ArrowUp", {}, at(5));
    expect(document.activeElement).toBe(at(4));

    keydown("ArrowLeft", {}, at(4));
    expect(document.activeElement).toBe(at(0));
  });

  it("stops at the end of each column instead of wrapping into the other", () => {
    at(3).focus();
    keydown("ArrowDown", {}, at(3));
    expect(document.activeElement).toBe(at(3));
    keydown("ArrowRight", {}, at(3));
    expect(document.activeElement).toBe(at(3));

    at(6).focus();
    keydown("ArrowDown", {}, at(6));
    expect(document.activeElement).toBe(at(6));
    keydown("ArrowUp", {}, at(6));
    expect(document.activeElement).toBe(at(5));
  });
});

describe("panels and focus", () => {
  it("E toggles the inventory and Escape closes the top panel", () => {
    expect(h.ui.topPanel).toBe("none");

    keydown("e");
    expect(h.ui.topPanel).toBe("inventory");

    keydown("e");
    expect(h.ui.topPanel).toBe("none");

    h.ui.open("workbench");
    h.ui.open("container");
    expect(h.ui.topPanel).toBe("container");

    keydown("Escape");
    expect(h.ui.topPanel).toBe("workbench");
    keydown("Escape");
    expect(h.ui.topPanel).toBe("none");
  });

  it("returns a carried stack when the panel closes over it", () => {
    h.ui.open("inventory");
    layoutInventory(h.ui);
    const ref = slotRef("inventory", 0);
    const original = stackAt(h.state, ref);

    pointer(cell(h.ui, ref), "pointerdown");
    expect(h.state.cursor).not.toBeNull();

    keydown("Escape");
    expect(h.state.cursor).toBeNull();
    expect(stackAt(h.state, ref)).toEqual(original);
  });

  it("traps Tab inside the open panel", () => {
    h.ui.open("inventory");
    const stops = focusables(h.ui.inventory.panel);
    expect(stops.length).toBeGreaterThan(2);

    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!first || !last) throw new Error("no focus stops");

    first.focus();
    keydown("Tab");
    expect(document.activeElement).toBe(stops[1]);

    last.focus();
    const wrapped = keydown("Tab");
    expect(wrapped.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    first.focus();
    keydown("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(last);

    // Whatever it lands on is inside the panel — focus never leaves.
    expect(asFake(h.ui.inventory.panel).contains(asFake(document.activeElement))).toBe(true);
  });

  it("shows every slot the spec sheet asks for", () => {
    h.ui.open("inventory");
    expect(h.ui.inventory.backpack.inventory.cells).toHaveLength(36);
    expect(h.ui.inventory.backpack.hotbar.cells).toHaveLength(9);
    expect(h.ui.inventory.character.equipment.cells).toHaveLength(7);
    // The hotbar is its own row, with the live selection marked on it.
    expect(asFake(h.ui.inventory.backpack.hotbar.root).className).toContain("slots--hotbar");
    expect(asFake(h.ui.inventory.backpack.hotbar.cells[0]).dataset["selected"]).toBe("true");
    expect(asFake(h.ui.inventory.backpack.hotbar.cells[1]).dataset["selected"]).toBe("false");
  });

  it("numbers 1-9 pick the hotbar slot from anywhere", () => {
    keydown("5");
    expect(h.state.selectedSlot).toBe(4);
    h.ui.open("inventory");
    keydown("2");
    expect(h.state.selectedSlot).toBe(1);
    expect(asFake(h.ui.inventory.backpack.hotbar.cells[1]).dataset["selected"]).toBe("true");
  });
});

describe("death", () => {
  beforeEach(() => {
    h.state = {
      ...h.state,
      death: {
        cause: "Struck down in the dark",
        killedBy: "a Husk",
        respawnAt: "Forest camp",
        stacksDropped: 4,
      },
    };
    h.ui.setState(h.state);
  });

  it("takes over the screen, names the cause and offers respawn", () => {
    expect(h.ui.topPanel).toBe("death");
    expect(h.ui.death.isOpen).toBe(true);

    const text = asFake(h.ui.death.root).textContent;
    expect(text).toContain("You Died");
    expect(text).toContain("Struck down in the dark");
    expect(text).toContain("Killed by a Husk");
    expect(text).toContain("4 stacks");
    expect(document.activeElement).toBe(h.ui.death.respawnButton);
  });

  it("cannot be dismissed with Escape or E", () => {
    keydown("Escape");
    keydown("e");
    expect(h.ui.death.isOpen).toBe(true);
  });

  it("closes when the respawn button restores the player", () => {
    pointer(h.ui.death.respawnButton, "click");
    expect(h.state.death).toBeNull();
    expect(h.ui.death.isOpen).toBe(false);
    expect(h.ui.topPanel).toBe("none");
  });

  it("closes any open panel when the player dies", () => {
    h.ui.setState({ ...h.state, death: null });
    h.ui.open("inventory");
    expect(h.ui.topPanel).toBe("inventory");

    h.ui.setState({
      ...h.state,
      death: { cause: "Fell", killedBy: null, respawnAt: "Camp", stacksDropped: 0 },
    });
    expect(h.ui.topPanel).toBe("death");
    expect(h.ui.inventory.isOpen).toBe(false);
  });
});
