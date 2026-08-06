/**
 * `GameUi` — the screen stack, the cursor stack, the tooltip, and the keys that
 * open and close things.
 *
 * It owns view state only: *which* panel is open, where the pointer is, what is
 * hovered. Every stack it draws comes from the snapshot it was handed, and every
 * change it wants goes out as a `UiIntent`. The host applies intents and calls
 * `update` with the next snapshot — synchronously, because the drag gesture asks
 * "did that pick-up work?" the instant after it emits.
 *
 * Keys: `E` toggles the inventory, `Escape` closes whatever is open, `1`–`9`
 * pick a hotbar slot. While a panel is open, Tab is trapped inside it.
 */
import "./tokens.css";
import "./hud.css";
import "./panels.css";

import { DragController } from "./drag";
import { Tooltip } from "./tooltip";
import { Screen, type ScreenId } from "./screen";
import { ContainerScreen, InventoryScreen, WorkbenchScreen } from "./screens";
import { DeathOverlay } from "./death";
import { flashReject, type SlotAction, type SlotHandlers } from "./slot-grid";
import type { ItemStack } from "./items";
import type { SlotRef, UiIntent, UiState } from "./inventory";

export interface GameUiOptions {
  readonly initial: UiState;
  /** Apply this intent and call `update` with the result, synchronously. */
  readonly onIntent: (intent: UiIntent) => void;
  readonly onScreenChange?: (screen: ScreenId | null) => void;
  readonly mount?: HTMLElement;
}

const TYPING = new Set(["INPUT", "TEXTAREA", "SELECT"]);

const isTyping = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (TYPING.has(target.tagName) || target.isContentEditable);

export class GameUi {
  readonly inventory: InventoryScreen;
  readonly workbench: WorkbenchScreen;
  readonly container: ContainerScreen;
  readonly death: DeathOverlay;
  readonly tooltip: Tooltip;
  readonly drag: DragController;

  #snapshot: UiState;
  #onIntent: (intent: UiIntent) => void;
  #onScreenChange: ((screen: ScreenId | null) => void) | null;
  #open: Screen | null = null;
  #screens: readonly Screen[];

  constructor(options: GameUiOptions) {
    const mount = options.mount ?? document.body;
    this.#snapshot = options.initial;
    this.#onIntent = options.onIntent;
    this.#onScreenChange = options.onScreenChange ?? null;

    const handlers: SlotHandlers = {
      onPress: (action) => this.#press(action),
      onHover: (ref, node, stack) => this.#hover(ref, node, stack),
      onHoverEnd: () => this.tooltip.hide(),
    };

    const close = (): void => this.close();
    this.inventory = new InventoryScreen(handlers, close);
    this.workbench = new WorkbenchScreen(handlers, close);
    this.container = new ContainerScreen(handlers, close);
    this.death = new DeathOverlay(() => this.emit({ kind: "respawn" }));
    this.#screens = [this.inventory, this.workbench, this.container, this.death];

    this.tooltip = new Tooltip(mount);
    this.drag = new DragController(
      { state: () => this.#snapshot, emit: (intent) => this.emit(intent) },
      mount,
    );

    for (const screen of this.#screens) mount.append(screen.root);

    window.addEventListener("keydown", this.#onKey);
    window.addEventListener("resize", this.#onResize);

    this.update(options.initial);
  }

  destroy(): void {
    window.removeEventListener("keydown", this.#onKey);
    window.removeEventListener("resize", this.#onResize);
    this.drag.destroy();
    for (const screen of this.#screens) screen.root.remove();
    this.tooltip.root.remove();
  }

  get openScreen(): ScreenId | null {
    return this.#open?.id ?? null;
  }

  /** Apply a snapshot. Only the open screen re-renders; the rest stay parked. */
  update(state: UiState): void {
    this.#snapshot = state;

    // Death outranks everything: it opens itself and evicts whatever was up.
    if (state.death && this.#open !== this.death) this.#show(this.death);
    else if (!state.death && this.#open === this.death) this.#show(null);

    this.#open?.update(state);
    this.drag.sync(state);
    this.tooltip.reposition();
  }

  open(id: ScreenId): void {
    if (this.#snapshot.death) return;
    this.#show(this.#screenById(id));
  }

  close(): void {
    if (this.#open && !this.#open.dismissible) return;
    this.#show(null);
  }

  toggle(id: ScreenId): void {
    if (this.#open?.id === id) this.close();
    else this.open(id);
  }

  /** Send an intent to the host. Exposed so hosts can drive the UI directly. */
  emit(intent: UiIntent): void {
    this.#onIntent(intent);
  }

  #screenById(id: ScreenId): Screen {
    switch (id) {
      case "inventory":
        return this.inventory;
      case "workbench":
        return this.workbench;
      case "container":
        return this.container;
      case "death":
        return this.death;
    }
  }

  #show(next: Screen | null): void {
    if (this.#open === next) return;
    // Swap the pointer first: emitting below re-enters `update`, and it has to
    // see the screen we are moving *to* or it will fight this transition.
    const previous = this.#open;
    this.#open = next;
    this.tooltip.hide();
    // Anything still on the cursor goes back to its slot rather than vanishing
    // with the panel that was holding it.
    if (this.#snapshot.cursor) this.emit({ kind: "return" });
    previous?.close();
    if (next) {
      next.update(this.#snapshot);
      next.open();
    }
    this.#onScreenChange?.(next?.id ?? null);
  }

  #hover(_ref: SlotRef, node: HTMLElement, stack: ItemStack): void {
    // A stack on the cursor is the thing being looked at; do not fight it with a
    // tooltip for whatever happens to be underneath.
    if (this.#snapshot.cursor) {
      this.tooltip.hide();
      return;
    }
    this.tooltip.schedule(node, stack);
  }

  #press(action: SlotAction): void {
    this.tooltip.hide();

    if (action.shift) {
      const to = this.#open?.quickTargets(action.ref) ?? [];
      if (to.length === 0) return;
      const before = this.#snapshot;
      this.emit({ kind: "quick-move", ref: action.ref, to });
      if (this.#snapshot === before) flashReject(action.node);
      return;
    }

    this.drag.press(action);
  }

  #onKey = (ev: KeyboardEvent): void => {
    if (ev.defaultPrevented || isTyping(ev.target)) return;

    if (ev.key === "Escape") {
      if (this.#open === this.death) {
        // The death overlay has one exit and Escape takes it.
        this.emit({ kind: "respawn" });
        ev.preventDefault();
      } else if (this.#open) {
        this.close();
        ev.preventDefault();
      }
      return;
    }

    if (ev.key === "e" || ev.key === "E") {
      if (this.#open === this.death) return;
      if (this.#open) this.close();
      else this.open("inventory");
      ev.preventDefault();
      return;
    }

    if (ev.key >= "1" && ev.key <= "9" && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      this.emit({ kind: "select-hotbar", index: Number(ev.key) - 1 });
    }
  };

  #onResize = (): void => this.tooltip.reposition();
}
