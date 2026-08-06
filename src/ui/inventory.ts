/**
 * The inventory snapshot and the pure transforms over it.
 *
 * `UiState` is the whole shape the screens render — it is handed to them, never
 * owned by them (the same contract `Hud.update` follows). `reduce` is a pure
 * function: state in, state out, no mutation, no globals, no DOM. That keeps
 * the panels testable headlessly and means the eventual sim-backed host can
 * either use `reduce` as an optimistic local apply or ignore it entirely and
 * feed authoritative snapshots back.
 *
 * The screens only ever *read* state and emit `UiIntent`s. Nothing under
 * `src/ui` mutates a stack in place.
 */
import {
  EQUIP_SLOTS,
  itemDef,
  maxStack,
  sameItem,
  type EquipSlot,
  type ItemStack,
} from "./items";
import { consumeInputs, craftResult } from "./recipes";

export const INVENTORY_SIZE = 36;
export const HOTBAR_SIZE = 9;
export const EQUIPMENT_SIZE = EQUIP_SLOTS.length;
export const CONTAINER_SIZE = 27;
/** Slots per row across every grid, so the panels line up on one column rhythm. */
export const GRID_COLUMNS = 9;

export type SlotArea =
  | "inventory"
  | "hotbar"
  | "equipment"
  | "container"
  | "craft2"
  | "craft3"
  | "result2"
  | "result3";

export type CraftArea = "craft2" | "craft3";

export interface SlotRef {
  readonly area: SlotArea;
  readonly index: number;
}

export const slotRef = (area: SlotArea, index: number): SlotRef => ({ area, index });

export const sameRef = (a: SlotRef, b: SlotRef): boolean =>
  a.area === b.area && a.index === b.index;

/** The stack riding the pointer, plus where it came from so it can go back. */
export interface CursorStack {
  readonly stack: ItemStack;
  readonly origin: SlotRef;
}

export interface ContainerState {
  readonly title: string;
  readonly slots: readonly (ItemStack | null)[];
}

export interface Meter {
  readonly current: number;
  readonly max: number;
}

export interface CharacterState {
  readonly name: string;
  readonly level: number;
  readonly hp: Meter;
  readonly stamina: Meter;
  readonly food: Meter;
  readonly xp: { readonly current: number; readonly next: number };
  readonly attributes: readonly (readonly [label: string, value: number])[];
}

export interface DeathState {
  /** One line, sentence case, no period — the overlay adds the emphasis. */
  readonly cause: string;
  readonly killedBy: string | null;
  readonly respawnAt: string;
  readonly stacksDropped: number;
}

export interface UiState {
  readonly inventory: readonly (ItemStack | null)[];
  readonly hotbar: readonly (ItemStack | null)[];
  readonly selectedSlot: number;
  readonly equipment: readonly (ItemStack | null)[];
  readonly craft2: readonly (ItemStack | null)[];
  readonly craft3: readonly (ItemStack | null)[];
  readonly container: ContainerState | null;
  readonly cursor: CursorStack | null;
  readonly character: CharacterState;
  readonly death: DeathState | null;
}

export type UiIntent =
  /** Lift a stack (or half of one) onto the cursor. */
  | { readonly kind: "pick"; readonly ref: SlotRef; readonly mode: "all" | "half" }
  /** Put the cursor's stack (or one unit of it) down. */
  | { readonly kind: "place"; readonly ref: SlotRef; readonly mode: "all" | "one" }
  /** Shift-click: send the whole stack to the first area that will take it. */
  | { readonly kind: "quick-move"; readonly ref: SlotRef; readonly to: readonly SlotArea[] }
  /** Dropped somewhere that will not take it — put it back where it started. */
  | { readonly kind: "return" }
  | { readonly kind: "select-hotbar"; readonly index: number }
  | { readonly kind: "respawn" };

export const emptySlots = (n: number): (ItemStack | null)[] => Array.from({ length: n }, () => null);

const RESULT_OF: Readonly<Record<CraftArea, SlotArea>> = { craft2: "result2", craft3: "result3" };
const GRID_OF: Readonly<Record<string, CraftArea>> = { result2: "craft2", result3: "craft3" };
const GRID_EDGE: Readonly<Record<CraftArea, number>> = { craft2: 2, craft3: 3 };

export const resultAreaFor = (grid: CraftArea): SlotArea => RESULT_OF[grid];

export const isResultArea = (area: SlotArea): boolean => area === "result2" || area === "result3";

/** The stacks an area currently shows. Result areas are derived, not stored. */
export function slotsOf(state: UiState, area: SlotArea): readonly (ItemStack | null)[] {
  switch (area) {
    case "inventory":
      return state.inventory;
    case "hotbar":
      return state.hotbar;
    case "equipment":
      return state.equipment;
    case "container":
      return state.container?.slots ?? [];
    case "craft2":
      return state.craft2;
    case "craft3":
      return state.craft3;
    case "result2":
      return [craftResult(state.craft2, 2)];
    case "result3":
      return [craftResult(state.craft3, 3)];
  }
}

export function stackAt(state: UiState, ref: SlotRef): ItemStack | null {
  return slotsOf(state, ref.area)[ref.index] ?? null;
}

function withArea(
  state: UiState,
  area: SlotArea,
  slots: readonly (ItemStack | null)[],
): UiState {
  switch (area) {
    case "inventory":
      return { ...state, inventory: slots };
    case "hotbar":
      return { ...state, hotbar: slots };
    case "equipment":
      return { ...state, equipment: slots };
    case "craft2":
      return { ...state, craft2: slots };
    case "craft3":
      return { ...state, craft3: slots };
    case "container":
      return state.container === null
        ? state
        : { ...state, container: { ...state.container, slots } };
    // Result slots are computed from their grid; there is nothing to write.
    case "result2":
    case "result3":
      return state;
  }
}

const replace = (
  slots: readonly (ItemStack | null)[],
  index: number,
  value: ItemStack | null,
): (ItemStack | null)[] => slots.map((s, i) => (i === index ? value : s));

/** Which equipment slot an index maps to, per EQUIP_SLOTS order. */
export const equipSlotAt = (index: number): EquipSlot | null => EQUIP_SLOTS[index] ?? null;

/**
 * Whether a specific slot will take a specific stack.
 *
 * The screens call this before emitting a `place`, which is what makes "returns
 * to origin on invalid drop" possible without a round trip through the host.
 */
export function canAccept(state: UiState, ref: SlotRef, stack: ItemStack): boolean {
  if (isResultArea(ref.area)) return false;
  if (ref.index < 0 || ref.index >= slotsOf(state, ref.area).length) return false;
  if (ref.area === "container" && state.container === null) return false;
  if (ref.area === "equipment") {
    const wanted = itemDef(stack.itemId).equips;
    return wanted !== null && wanted === equipSlotAt(ref.index);
  }
  return true;
}

interface Insertion {
  readonly slots: readonly (ItemStack | null)[];
  readonly rest: ItemStack | null;
}

/** Merge into partial stacks first, then fill empties. Leftovers come back. */
function insertInto(state: UiState, area: SlotArea, stack: ItemStack): Insertion {
  if (isResultArea(area)) return { slots: slotsOf(state, area), rest: stack };

  const slots = [...slotsOf(state, area)];
  const limit = maxStack(stack.itemId);
  let rest: ItemStack | null = stack;

  for (let i = 0; i < slots.length && rest; i++) {
    const cell = slots[i] ?? null;
    if (!cell || !sameItem(cell, rest) || cell.count >= limit) continue;
    if (!canAccept(state, slotRef(area, i), rest)) continue;
    const moved = Math.min(limit - cell.count, rest.count);
    slots[i] = { ...cell, count: cell.count + moved };
    rest = rest.count > moved ? { ...rest, count: rest.count - moved } : null;
  }

  for (let i = 0; i < slots.length && rest; i++) {
    if (slots[i]) continue;
    if (!canAccept(state, slotRef(area, i), rest)) continue;
    const moved = Math.min(limit, rest.count);
    slots[i] = { ...rest, count: moved };
    rest = rest.count > moved ? { ...rest, count: rest.count - moved } : null;
  }

  return { slots, rest };
}

/** Take one craft off a grid onto the cursor, consuming one of each ingredient. */
function takeResult(state: UiState, resultArea: SlotArea): UiState {
  const grid = GRID_OF[resultArea];
  if (!grid) return state;

  const result = craftResult(slotsOf(state, grid), GRID_EDGE[grid]);
  if (!result) return state;

  // Holding something else already? The craft stays on the bench.
  const cursor = state.cursor;
  let carried: ItemStack;
  if (cursor === null) {
    carried = result;
  } else if (sameItem(cursor.stack, result) && cursor.stack.count + result.count <= maxStack(result.itemId)) {
    carried = { ...cursor.stack, count: cursor.stack.count + result.count };
  } else {
    return state;
  }

  const next = withArea(state, grid, consumeInputs(slotsOf(state, grid)));
  return { ...next, cursor: { stack: carried, origin: slotRef(resultArea, 0) } };
}

function pick(state: UiState, ref: SlotRef, mode: "all" | "half"): UiState {
  if (isResultArea(ref.area)) return takeResult(state, ref.area);
  if (state.cursor) return state;

  const stack = stackAt(state, ref);
  if (!stack) return state;

  const take = mode === "half" ? Math.ceil(stack.count / 2) : stack.count;
  const left = stack.count - take;
  const slots = replace(
    slotsOf(state, ref.area),
    ref.index,
    left > 0 ? { ...stack, count: left } : null,
  );

  return {
    ...withArea(state, ref.area, slots),
    cursor: { stack: { ...stack, count: take }, origin: ref },
  };
}

function place(state: UiState, ref: SlotRef, mode: "all" | "one"): UiState {
  const cursor = state.cursor;
  if (!cursor || !canAccept(state, ref, cursor.stack)) return state;

  const held = cursor.stack;
  const target = stackAt(state, ref);
  const limit = maxStack(held.itemId);

  if (mode === "one") {
    if (target && (!sameItem(target, held) || target.count >= limit)) return state;
    const next = target ? { ...target, count: target.count + 1 } : { ...held, count: 1 };
    const slots = replace(slotsOf(state, ref.area), ref.index, next);
    const rest = held.count > 1 ? { ...held, count: held.count - 1 } : null;
    return {
      ...withArea(state, ref.area, slots),
      cursor: rest ? { stack: rest, origin: cursor.origin } : null,
    };
  }

  if (target && sameItem(target, held)) {
    const moved = Math.min(limit - target.count, held.count);
    if (moved <= 0) return state;
    const slots = replace(slotsOf(state, ref.area), ref.index, {
      ...target,
      count: target.count + moved,
    });
    const rest = held.count > moved ? { ...held, count: held.count - moved } : null;
    return {
      ...withArea(state, ref.area, slots),
      cursor: rest ? { stack: rest, origin: cursor.origin } : null,
    };
  }

  // Different item (or empty slot): swap. The displaced stack takes over the
  // cursor and adopts this slot as its origin, so a later miss returns it here.
  const slots = replace(slotsOf(state, ref.area), ref.index, held);
  return {
    ...withArea(state, ref.area, slots),
    cursor: target ? { stack: target, origin: ref } : null,
  };
}

function quickMove(state: UiState, ref: SlotRef, to: readonly SlotArea[]): UiState {
  if (state.cursor) return state;

  if (isResultArea(ref.area)) {
    // Shift-clicking a result crafts straight into the backpack.
    const grid = GRID_OF[ref.area];
    if (!grid) return state;
    const result = craftResult(slotsOf(state, grid), GRID_EDGE[grid]);
    if (!result) return state;

    let next = withArea(state, grid, consumeInputs(slotsOf(state, grid)));
    let rest: ItemStack | null = result;
    for (const area of to) {
      if (!rest) break;
      const ins = insertInto(next, area, rest);
      next = withArea(next, area, ins.slots);
      rest = ins.rest;
    }
    // No room anywhere: the craft is refused rather than silently destroyed.
    return rest ? state : next;
  }

  const stack = stackAt(state, ref);
  if (!stack) return state;

  let next = withArea(state, ref.area, replace(slotsOf(state, ref.area), ref.index, null));
  let rest: ItemStack | null = stack;
  for (const area of to) {
    if (!rest || area === ref.area) continue;
    const ins = insertInto(next, area, rest);
    next = withArea(next, area, ins.slots);
    rest = ins.rest;
  }

  if (rest) {
    // Nothing moved at all: leave the snapshot untouched so the caller can tell.
    if (rest.count === stack.count) return state;
    // A partial move puts the remainder back — never dropped on the floor.
    next = withArea(next, ref.area, replace(slotsOf(next, ref.area), ref.index, rest));
  }
  return next;
}

/** Put the cursor stack back where it was lifted from; backpack as the fallback. */
function returnToOrigin(state: UiState): UiState {
  const cursor = state.cursor;
  if (!cursor) return state;

  const home = cursor.origin;
  const target = stackAt(state, home);
  const canGoHome =
    !isResultArea(home.area) &&
    canAccept(state, home, cursor.stack) &&
    (target === null || sameItem(target, cursor.stack));

  if (canGoHome) {
    const limit = maxStack(cursor.stack.itemId);
    const merged: ItemStack = target
      ? { ...target, count: Math.min(limit, target.count + cursor.stack.count) }
      : cursor.stack;
    const slots = replace(slotsOf(state, home.area), home.index, merged);
    const overflow = target ? target.count + cursor.stack.count - merged.count : 0;
    const next = withArea(state, home.area, slots);
    return overflow > 0
      ? { ...next, cursor: { stack: { ...cursor.stack, count: overflow }, origin: home } }
      : { ...next, cursor: null };
  }

  let next = state;
  let rest: ItemStack | null = cursor.stack;
  for (const area of ["inventory", "hotbar"] as const) {
    if (!rest) break;
    const ins = insertInto(next, area, rest);
    next = withArea(next, area, ins.slots);
    rest = ins.rest;
  }
  return { ...next, cursor: rest ? { stack: rest, origin: home } : null };
}

function respawn(state: UiState): UiState {
  const c = state.character;
  return {
    ...state,
    death: null,
    character: {
      ...c,
      hp: { ...c.hp, current: c.hp.max },
      stamina: { ...c.stamina, current: c.stamina.max },
      food: { ...c.food, current: Math.max(c.food.current, Math.round(c.food.max * 0.4)) },
    },
  };
}

/** Apply one intent. Pure: never mutates `state`, always returns a snapshot. */
export function reduce(state: UiState, intent: UiIntent): UiState {
  switch (intent.kind) {
    case "pick":
      return pick(state, intent.ref, intent.mode);
    case "place":
      return place(state, intent.ref, intent.mode);
    case "quick-move":
      return quickMove(state, intent.ref, intent.to);
    case "return":
      return returnToOrigin(state);
    case "select-hotbar":
      return intent.index >= 0 && intent.index < state.hotbar.length
        ? { ...state, selectedSlot: intent.index }
        : state;
    case "respawn":
      return respawn(state);
  }
}
