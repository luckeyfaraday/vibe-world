import type { ActionId, KeyBindingMap, MutableKeyBindingMap } from "./types";

/** All bindable action ids in stable order. */
export const ACTION_IDS: readonly ActionId[] = [
  "forward",
  "back",
  "left",
  "right",
  "jump",
  "sprint",
  "crouch",
  "primary",
  "secondary",
  "interact",
  "inventory",
  "hotbar0",
  "hotbar1",
  "hotbar2",
  "hotbar3",
  "hotbar4",
  "hotbar5",
  "hotbar6",
  "hotbar7",
  "hotbar8",
] as const;

/**
 * Default desktop map — KeyboardEvent.code + synthetic mouse codes.
 * Mouse0 = primary (LMB), Mouse1 = secondary (RMB).
 */
export const DEFAULT_BINDINGS: KeyBindingMap = {
  forward: ["KeyW"],
  back: ["KeyS"],
  left: ["KeyA"],
  right: ["KeyD"],
  jump: ["Space"],
  sprint: ["ShiftLeft", "ShiftRight"],
  crouch: ["ControlLeft", "ControlRight"],
  primary: ["Mouse0"],
  secondary: ["Mouse1"],
  interact: ["KeyE"],
  inventory: ["KeyI", "Tab"],
  hotbar0: ["Digit1"],
  hotbar1: ["Digit2"],
  hotbar2: ["Digit3"],
  hotbar3: ["Digit4"],
  hotbar4: ["Digit5"],
  hotbar5: ["Digit6"],
  hotbar6: ["Digit7"],
  hotbar7: ["Digit8"],
  hotbar8: ["Digit9"],
};

/** Deep-copy a binding map so runtime rebinds cannot mutate defaults. */
export function cloneBindings(source: KeyBindingMap = DEFAULT_BINDINGS): MutableKeyBindingMap {
  const out = {} as MutableKeyBindingMap;
  for (const id of ACTION_IDS) {
    const codes = source[id];
    out[id] = codes ? [...codes] : [];
  }
  return out;
}

/** Replace the codes for one action. Empty list unbinds the action. */
export function setActionBinding(
  map: MutableKeyBindingMap,
  action: ActionId,
  codes: readonly string[],
): void {
  map[action] = [...codes];
}

/**
 * Build reverse lookup: binding code → action ids that use it.
 * Used by the input manager when a key event arrives.
 */
export function buildCodeToActions(
  map: KeyBindingMap,
): ReadonlyMap<string, readonly ActionId[]> {
  const reverse = new Map<string, ActionId[]>();
  for (const id of ACTION_IDS) {
    const codes = map[id] ?? [];
    for (const code of codes) {
      const list = reverse.get(code);
      if (list) list.push(id);
      else reverse.set(code, [id]);
    }
  }
  return reverse;
}

export function isActionId(value: string): value is ActionId {
  return (ACTION_IDS as readonly string[]).includes(value);
}

/** Hotbar action id for slot 0–8, or null if out of range. */
export function hotbarAction(slot: number): ActionId | null {
  if (!Number.isInteger(slot) || slot < 0 || slot > 8) return null;
  return `hotbar${slot}` as ActionId;
}

/** Slot index for a hotbar action, or null if not a hotbar action. */
export function hotbarSlot(action: ActionId): number | null {
  if (!action.startsWith("hotbar")) return null;
  const n = Number(action.slice("hotbar".length));
  if (!Number.isInteger(n) || n < 0 || n > 8) return null;
  return n;
}
