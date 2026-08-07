/**
 * The stack that rides the pointer, and the gesture that carries it.
 *
 * Two ways to move an item, both driven from here and both ending in the same
 * place — a `SlotRef` handed back to the host:
 *
 *  - **drag**: press a slot, move past the slop threshold, release over another
 *    slot. The release point is hit-tested, so the drop lands wherever the
 *    pointer actually is rather than wherever the browser thinks the press
 *    started.
 *  - **click-carry**: press and release without moving. The stack stays on the
 *    cursor and follows the pointer until the next press puts it down. This is
 *    the interaction the reference games train, and it is the only one that
 *    works on a trackpad.
 *
 * The ghost is a plain fixed-position element translated to the pointer. It is
 * `pointer-events: none`, which is what lets `elementFromPoint` see the slot
 * *under* the stack instead of the stack itself.
 */
import { el } from "./dom";
import { iconFor } from "./icons";
import type { ItemStack } from "./items";
import type { SlotRef } from "./inventory";
import { refAtPoint } from "./slot-grid";

/**
 * How far the pointer must travel before a press counts as a drag. A gesture
 * constant, not a design value — it is measured in raw pointer units, which is
 * why it is not a token.
 */
const DRAG_SLOP = 6;

export interface DragCallbacks {
  /** Pointer released after a real drag; `null` when it missed every slot. */
  readonly onDrop: (ref: SlotRef | null) => void;
}

export class DragController {
  readonly root: HTMLElement;

  #icon: HTMLImageElement;
  #count: HTMLElement;
  #x = 0;
  #y = 0;
  #tracking = false;
  #moved = false;
  #startX = 0;
  #startY = 0;

  #onMove: (ev: PointerEvent) => void;
  #onUp: (ev: PointerEvent) => void;

  constructor(mount: HTMLElement, callbacks: DragCallbacks) {
    this.root = el("div", "cursor-stack");
    this.root.hidden = true;
    this.#icon = el("img", "cursor-stack__icon");
    this.#icon.alt = "";
    this.#count = el("span", "cursor-stack__count");
    this.root.append(this.#icon, this.#count);
    mount.append(this.root);

    this.#onMove = (ev) => {
      this.follow(ev.clientX, ev.clientY);
      if (!this.#tracking || this.#moved) return;
      if (Math.abs(ev.clientX - this.#startX) + Math.abs(ev.clientY - this.#startY) > DRAG_SLOP) {
        this.#moved = true;
        this.root.dataset["dragging"] = "true";
      }
    };

    this.#onUp = (ev) => {
      if (!this.#tracking) return;
      const dragged = this.#moved;
      this.#tracking = false;
      this.#moved = false;
      delete this.root.dataset["dragging"];
      // A press that never moved is a click: the stack stays on the cursor and
      // the next press decides where it goes.
      if (dragged) callbacks.onDrop(refAtPoint(ev.clientX, ev.clientY));
    };

    window.addEventListener("pointermove", this.#onMove);
    window.addEventListener("pointerup", this.#onUp);
    window.addEventListener("pointercancel", this.#onUp);
  }

  /** Where the ghost currently sits, in viewport coordinates. */
  get position(): { readonly x: number; readonly y: number } {
    return { x: this.#x, y: this.#y };
  }

  /** True between passing the slop threshold and the release that ends it. */
  get dragging(): boolean {
    return this.#tracking && this.#moved;
  }

  /** Paint (or clear) the carried stack. */
  setStack(stack: ItemStack | null): void {
    this.root.hidden = stack === null;
    if (!stack) {
      this.#tracking = false;
      this.#moved = false;
      return;
    }
    this.#icon.src = iconFor(stack.itemId);
    this.#count.textContent = stack.count > 1 ? String(stack.count) : "";
  }

  /** Move the ghost to a viewport point. */
  follow(x: number, y: number): void {
    this.#x = x;
    this.#y = y;
    // Centred on the pointer: the percentage half of the translate is the
    // ghost's own size, so the icon does not shift when its count digits grow.
    this.root.style.transform = `translate(calc(${x}px - 50%), calc(${y}px - 50%))`;
  }

  /** Arm the drag gesture from the press that lifted a stack. */
  trackFrom(ev: PointerEvent): void {
    this.#tracking = true;
    this.#moved = false;
    this.#startX = ev.clientX;
    this.#startY = ev.clientY;
    this.follow(ev.clientX, ev.clientY);
  }

  destroy(): void {
    window.removeEventListener("pointermove", this.#onMove);
    window.removeEventListener("pointerup", this.#onUp);
    window.removeEventListener("pointercancel", this.#onUp);
    this.root.remove();
  }
}
