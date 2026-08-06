/**
 * The base every full-window panel sits on: scrim, titled surface, close
 * affordance, and a focus trap.
 *
 * A screen is modal in the sense that matters for a game — while it is open the
 * keyboard belongs to it. Tab cannot walk out of the panel into the page behind,
 * because a player who tabs into invisible browser chrome and then presses Enter
 * has no idea what they just did.
 */
import { el, button } from "./dom";
import type { SlotArea, SlotRef, UiState } from "./inventory";

export type ScreenId = "inventory" | "workbench" | "container" | "death";

const FOCUSABLE = [
  'button:not([disabled]):not([tabindex="-1"])',
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export abstract class Screen {
  readonly root: HTMLElement;
  readonly panel: HTMLElement;
  readonly body: HTMLElement;

  /** False for the death overlay: you do not get to dismiss being dead. */
  readonly dismissible: boolean;

  #open = false;
  #restore: HTMLElement | null = null;
  #header: HTMLElement;
  #title: HTMLElement;

  constructor(
    readonly id: ScreenId,
    title: string,
    options: { readonly dismissible?: boolean; readonly onClose?: () => void } = {},
  ) {
    this.dismissible = options.dismissible ?? true;

    this.root = el("div", "screen");
    this.root.dataset["screen"] = id;
    this.root.hidden = true;

    this.panel = el("section", "screen__panel");
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-modal", "true");
    this.panel.setAttribute("aria-label", title);

    this.#header = el("header", "screen__header");
    this.#title = el("h2", "screen__title");
    this.#title.textContent = title;
    this.#header.append(this.#title);

    if (this.dismissible) {
      const close = button("screen__close", "✕");
      close.setAttribute("aria-label", `Close ${title}`);
      close.addEventListener("click", () => options.onClose?.());
      this.#header.append(close);
    }

    this.body = el("div", "screen__body");
    this.panel.append(this.#header, this.body);
    this.root.append(this.panel);

    this.panel.addEventListener("keydown", this.#trap);
  }

  get isOpen(): boolean {
    return this.#open;
  }

  setTitle(title: string): void {
    this.#title.textContent = title;
    this.panel.setAttribute("aria-label", title);
  }

  open(): void {
    if (this.#open) return;
    this.#open = true;
    this.#restore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.root.hidden = false;
    document.addEventListener("focusin", this.#guard, true);
    this.focusFirst();
  }

  close(): void {
    if (!this.#open) return;
    this.#open = false;
    this.root.hidden = true;
    document.removeEventListener("focusin", this.#guard, true);
    this.#restore?.focus();
    this.#restore = null;
  }

  focusFirst(): void {
    this.#focusable()[0]?.focus();
  }

  /** Render a snapshot. Same contract as `Hud.update`: read-only, idempotent. */
  abstract update(state: UiState): void;

  /**
   * Where a shift-click from `ref` should try to land, in order of preference.
   * Empty means this screen has nothing to bulk-transfer.
   */
  quickTargets(_ref: SlotRef): readonly SlotArea[] {
    return [];
  }

  #focusable(): HTMLElement[] {
    return [...this.panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (node) => node.offsetParent !== null || node === document.activeElement,
    );
  }

  #trap = (ev: KeyboardEvent): void => {
    if (ev.key !== "Tab") return;
    const items = this.#focusable();
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;

    if (ev.shiftKey && document.activeElement === first) {
      ev.preventDefault();
      last.focus();
    } else if (!ev.shiftKey && document.activeElement === last) {
      ev.preventDefault();
      first.focus();
    }
  };

  /** Focus that escaped the panel — by a stray click or a browser shortcut — comes back. */
  #guard = (ev: FocusEvent): void => {
    if (!this.#open) return;
    const target = ev.target;
    if (target instanceof Node && !this.panel.contains(target)) {
      ev.stopPropagation();
      this.focusFirst();
    }
  };
}
