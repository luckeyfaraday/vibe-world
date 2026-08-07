/**
 * The whole player-facing UI, wired together.
 *
 * `GameUi` owns the HUD, the four screens, the tooltip and the carried stack,
 * and it owns *no game state*: it is handed a `UiState` snapshot, renders it,
 * and emits `UiIntent`s back. The host decides what an intent means — in the
 * design harness that is `reduce`, and in the real client it will be a sim
 * command whose resulting snapshot comes back the same way. Nothing here
 * imports `src/sim` (docs/ARCHITECTURE.md §0).
 *
 * The one piece of local knowledge it keeps is the last snapshot it drew, which
 * is what lets a drop be validated against the slot it landed on before an
 * intent is emitted — that is how "invalid drop returns to origin" resolves in
 * one frame instead of round-tripping through the host.
 */
import "./tokens.css";
import "./hud.css";
import "./screens.css";

import { Hud, type HudState } from "./hud";
import { Tooltip } from "./tooltip";
import { DragController } from "./drag";
import { DeathOverlay } from "./death";
import { ContainerScreen, InventoryScreen, WorkbenchScreen, type BulkDirection } from "./screens";
import type { Screen } from "./screen";
import { cellFor, flashReject, type SlotAction, type SlotHandlers } from "./slot-grid";
import {
  canAccept,
  isResultArea,
  slotRef,
  slotsOf,
  stackAt,
  type SlotArea,
  type SlotRef,
  type UiIntent,
  type UiState,
} from "./inventory";

/** Which panel is in front. `none` is normal play. */
export type PanelId = "none" | "inventory" | "workbench" | "container" | "death";

/** The HUD-only fields — everything else the HUD shows comes from `UiState`. */
export type HudExtras = Pick<HudState, "quest" | "heading" | "quick" | "breakProgress">;

/** Project a snapshot plus the HUD's own fields into the HUD's state shape. */
export function hudStateFrom(state: UiState, extras: HudExtras): HudState {
  const c = state.character;
  return {
    hp: c.hp,
    stamina: c.stamina,
    food: c.food,
    level: c.level,
    xp: c.xp,
    hotbar: state.hotbar,
    selectedSlot: state.selectedSlot,
    ...extras,
  };
}

export interface GameUiOptions {
  readonly mount?: HTMLElement;
  /** Where intents go. The default drops them, which is a valid read-only UI. */
  readonly onIntent?: (intent: UiIntent) => void;
}

export class GameUi {
  readonly hud: Hud;
  readonly tooltip: Tooltip;
  readonly drag: DragController;
  readonly inventory: InventoryScreen;
  readonly workbench: WorkbenchScreen;
  readonly chest: ContainerScreen;
  readonly death: DeathOverlay;

  onIntent: (intent: UiIntent) => void;

  #mount: HTMLElement;
  #state: UiState;
  #extras: HudExtras;
  #stack: Screen[] = [];
  #onKey: (ev: KeyboardEvent) => void;
  #onResize: () => void;

  constructor(state: UiState, extras: HudExtras, options: GameUiOptions = {}) {
    this.#mount = options.mount ?? document.body;
    this.#state = state;
    this.#extras = extras;
    this.onIntent = options.onIntent ?? ((): void => {});

    const handlers: SlotHandlers = {
      onPress: (action) => this.#press(action),
      onHover: (_ref, node, stack) => {
        // No tooltips mid-move: the pointer is busy carrying something.
        if (!this.#state.cursor) this.tooltip.schedule(node, stack);
      },
      onHoverEnd: () => this.tooltip.hide(),
    };

    this.hud = new Hud(this.#mount);
    this.inventory = new InventoryScreen(handlers);
    this.workbench = new WorkbenchScreen(handlers);
    this.chest = new ContainerScreen(handlers);
    this.death = new DeathOverlay();

    this.chest.onBulk = (direction) => this.#bulk(direction);
    for (const screen of [this.inventory, this.workbench, this.chest]) {
      screen.onDismiss = () => this.close(screen.id as PanelId);
      this.#mount.append(screen.root);
    }
    this.#mount.append(this.death.root);

    this.tooltip = new Tooltip(this.#mount);
    this.drag = new DragController(this.#mount, { onDrop: (ref) => this.#drop(ref) });
    this.death.respawnButton.addEventListener("click", () => this.emit({ kind: "respawn" }));

    this.#onKey = (ev) => this.#key(ev);
    this.#onResize = () => this.tooltip.reposition();
    window.addEventListener("keydown", this.#onKey);
    window.addEventListener("resize", this.#onResize);

    this.setState(state);
  }

  /** The panel the user is looking at — what Escape would close. */
  get topPanel(): PanelId {
    if (this.death.isOpen) return "death";
    const top = this.#stack[this.#stack.length - 1];
    return top ? (top.id as PanelId) : "none";
  }

  emit(intent: UiIntent): void {
    this.onIntent(intent);
  }

  /** Render a snapshot. Cheap enough for every frame: only open panels repaint. */
  setState(state: UiState): void {
    this.#state = state;

    if (state.death && !this.death.isOpen) {
      // Dying closes whatever was open — there is nothing left to sort out.
      while (this.#stack.length) this.closeTop();
      this.tooltip.hide();
      this.death.paint(state.death);
      this.death.open();
    } else if (state.death) {
      this.death.paint(state.death);
    } else if (this.death.isOpen) {
      this.death.close();
    }

    this.drag.setStack(state.cursor?.stack ?? null);
    for (const screen of this.#stack) this.#paint(screen);
    this.hud.update(hudStateFrom(state, this.#extras));
  }

  /** Update the HUD-only fields (quest, compass, quick info, break meter). */
  setHudExtras(extras: HudExtras): void {
    this.#extras = extras;
    this.hud.update(hudStateFrom(this.#state, this.#extras));
  }

  open(panel: PanelId): void {
    if (panel === "none" || panel === "death") return;
    if (this.death.isOpen) return;
    const screen = this.#screen(panel);
    if (!screen || screen.isOpen) return;
    this.#paint(screen);
    this.#stack.push(screen);
    this.#restack();
    screen.open();
    // Opening focuses the first slot, which counts as a hover. Nobody asked for
    // a tooltip by opening a panel, so drop the one that just got scheduled.
    this.tooltip.hide();
  }

  close(panel: PanelId): void {
    const screen = this.#screen(panel);
    if (!screen || !screen.isOpen) return;
    this.#stack = this.#stack.filter((s) => s !== screen);
    this.#restack();
    // Never close over a held stack: it goes back where it came from.
    if (this.#state.cursor) this.emit({ kind: "return" });
    this.tooltip.hide();
    screen.close();
  }

  closeTop(): void {
    const top = this.#stack[this.#stack.length - 1];
    if (top) this.close(top.id as PanelId);
  }

  /** Show a tooltip immediately for a slot — the screenshot hook's way in. */
  showTooltipAt(ref: SlotRef): boolean {
    const cell = cellFor(ref, this.#front());
    const stack = stackAt(this.#state, ref);
    if (!cell || !stack) return false;
    this.tooltip.show(cell, stack);
    return true;
  }

  destroy(): void {
    window.removeEventListener("keydown", this.#onKey);
    window.removeEventListener("resize", this.#onResize);
    this.drag.destroy();
    this.tooltip.hide();
    for (const screen of [this.inventory, this.workbench, this.chest, this.death]) {
      screen.root.remove();
    }
    this.#stack = [];
  }

  // Internals ----------------------------------------------------------------

  #screen(panel: PanelId): Screen | null {
    switch (panel) {
      case "inventory":
        return this.inventory;
      case "workbench":
        return this.workbench;
      case "container":
        return this.chest;
      case "death":
        return this.death;
      case "none":
        return null;
    }
  }

  #paint(screen: Screen): void {
    if (screen === this.inventory) this.inventory.paint(this.#state);
    else if (screen === this.workbench) this.workbench.paint(this.#state);
    else if (screen === this.chest) this.chest.paint(this.#state);
  }

  /** The element tooltips and reject flashes should be looked up inside. */
  #front(): HTMLElement {
    const top = this.#stack[this.#stack.length - 1];
    return top ? top.root : this.hud.root;
  }

  #restack(): void {
    for (let i = 0; i < this.#stack.length; i++) {
      this.#stack[i]?.root.style.setProperty("--depth", String(i));
    }
  }

  #key(ev: KeyboardEvent): void {
    if (ev.repeat) return;
    if (this.death.isOpen) return; // dead: the only control is Respawn

    if (ev.key === "Escape") {
      if (this.#stack.length === 0) return;
      ev.preventDefault();
      this.closeTop();
      return;
    }

    if (ev.key === "e" || ev.key === "E") {
      ev.preventDefault();
      if (this.#stack.length > 0) this.closeTop();
      else this.open("inventory");
      return;
    }

    if (ev.key >= "1" && ev.key <= "9") {
      this.emit({ kind: "select-hotbar", index: Number(ev.key) - 1 });
    }
  }

  #press(action: SlotAction): void {
    const state = this.#state;
    const cursor = state.cursor;
    this.tooltip.hide();

    if (action.shift && !cursor) {
      this.emit({ kind: "quick-move", ref: action.ref, to: this.#quickTargets(action.ref.area) });
      return;
    }

    // Result slots only ever hand *out*, whether or not something is held.
    if (isResultArea(action.ref.area)) {
      this.emit({ kind: "pick", ref: action.ref, mode: "all" });
      return;
    }

    if (!cursor) {
      this.emit({
        kind: "pick",
        ref: action.ref,
        mode: action.button === "secondary" ? "half" : "all",
      });
      // Arm the drag only if the press actually lifted something.
      if (action.pointer && this.#state.cursor) this.drag.trackFrom(action.pointer);
      return;
    }

    if (!canAccept(state, action.ref, cursor.stack)) {
      flashReject(action.node);
      return;
    }
    this.emit({
      kind: "place",
      ref: action.ref,
      mode: action.button === "secondary" ? "one" : "all",
    });
  }

  #drop(ref: SlotRef | null): void {
    const cursor = this.#state.cursor;
    if (!cursor) return;

    if (ref && canAccept(this.#state, ref, cursor.stack)) {
      this.emit({ kind: "place", ref, mode: "all" });
      return;
    }

    // Released over nothing, or over a slot that refuses it: home it goes.
    if (ref) {
      const cell = cellFor(ref, this.#front());
      if (cell) flashReject(cell);
    }
    this.emit({ kind: "return" });
  }

  /** Where a shift-click sends a stack, in the order the areas are tried. */
  #quickTargets(area: SlotArea): readonly SlotArea[] {
    if (area === "container") return ["inventory", "hotbar"];
    if (this.chest.isOpen && this.#state.container) return ["container"];
    if (area === "inventory") return ["hotbar"];
    if (area === "hotbar") return ["inventory"];
    return ["inventory", "hotbar"];
  }

  #bulk(direction: BulkDirection): void {
    const from: readonly SlotArea[] = direction === "take" ? ["container"] : ["inventory", "hotbar"];
    const to: readonly SlotArea[] = direction === "take" ? ["inventory", "hotbar"] : ["container"];
    for (const area of from) {
      const count = slotsOf(this.#state, area).length;
      for (let i = 0; i < count; i++) {
        // Re-read every step: each intent produces a fresh snapshot.
        if (slotsOf(this.#state, area)[i]) this.emit({ kind: "quick-move", ref: slotRef(area, i), to });
      }
    }
  }
}
