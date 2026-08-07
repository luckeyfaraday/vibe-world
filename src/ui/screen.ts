/**
 * The modal shell every full-window panel shares.
 *
 * Scrim, titled panel, close affordance, and — the part that is easy to skip
 * and impossible to retrofit — a real focus trap. While a screen is open, Tab
 * cycles inside it and cannot reach the page behind, because a keyboard user
 * who tabs out of an open inventory has no way back in.
 *
 * The trap walks the tree for anything with a non-negative `tabIndex` rather
 * than matching a selector, which is why `SlotGrid`'s roving tabindex works
 * with it for free: a 36-slot grid contributes exactly one stop.
 */
import { el, button } from "./dom";

export interface ScreenOptions {
  /** A close button and Escape both dismiss it. Death opts out. */
  readonly closable?: boolean;
  readonly className?: string;
}

/** Everything in the panel a keyboard can land on, in document order. */
export function focusables(root: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  const visit = (node: Element): void => {
    for (const child of Array.from(node.children)) {
      if (!(child instanceof HTMLElement) || child.hidden) continue;
      if (child.tabIndex >= 0) out.push(child);
      visit(child);
    }
  };
  visit(root);
  return out;
}

export class Screen {
  readonly root: HTMLElement;
  readonly panel: HTMLElement;
  readonly body: HTMLElement;
  readonly closable: boolean;

  /** Called when the screen dismisses itself, so the host can pop its stack. */
  onDismiss: (() => void) | null = null;

  #title: HTMLElement;
  #restoreTo: HTMLElement | null = null;

  constructor(readonly id: string, title: string, options: ScreenOptions = {}) {
    this.closable = options.closable ?? true;

    this.root = el("div", `screen ${options.className ?? ""}`.trim());
    this.root.dataset["screen"] = id;
    this.root.hidden = true;

    const scrim = el("div", "screen__scrim");
    this.panel = el("section", "screen__panel");
    this.panel.setAttribute("role", "dialog");
    this.panel.setAttribute("aria-modal", "true");
    this.panel.setAttribute("aria-label", title);

    const head = el("header", "screen__head");
    this.#title = el("h2", "screen__title");
    this.#title.textContent = title;
    head.append(this.#title);

    if (this.closable) {
      const close = button("screen__close", "✕");
      close.setAttribute("aria-label", `Close ${title}`);
      close.addEventListener("click", () => this.onDismiss?.());
      head.append(close);
      // A click on the scrim is the same gesture as pressing Escape.
      scrim.addEventListener("pointerdown", () => this.onDismiss?.());
    }

    this.body = el("div", "screen__body");
    this.panel.append(head, this.body);
    this.root.append(scrim, this.panel);

    this.root.addEventListener("keydown", (ev) => this.#trap(ev));
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  setTitle(title: string): void {
    this.#title.textContent = title;
    this.panel.setAttribute("aria-label", title);
  }

  open(): void {
    if (this.isOpen) return;
    const active = document.activeElement;
    this.#restoreTo = active instanceof HTMLElement ? active : null;
    this.root.hidden = false;
    this.focusFirst();
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.hidden = true;
    this.#restoreTo?.focus();
    this.#restoreTo = null;
  }

  /** Where focus lands on open. Screens with a grid override this. */
  focusFirst(): void {
    focusables(this.panel)[0]?.focus();
  }

  #trap(ev: KeyboardEvent): void {
    if (ev.key !== "Tab") return;
    const stops = focusables(this.panel);
    if (stops.length === 0) return;
    const active = document.activeElement;
    const from = active instanceof HTMLElement ? stops.indexOf(active) : -1;
    const last = stops.length - 1;
    const to = ev.shiftKey
      ? from <= 0
        ? last
        : from - 1
      : from === -1 || from === last
        ? 0
        : from + 1;
    ev.preventDefault();
    stops[to]?.focus();
  }
}
