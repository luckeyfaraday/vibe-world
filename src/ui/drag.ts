/**
 * The stack on the cursor.
 *
 * Two gestures share one model, the way every inventory since 2009 has done it:
 *  - **press, drag, release** over a slot moves the stack there; release over
 *    anything else sends it home to the slot it was lifted from;
 *  - **click** picks the stack up and leaves it riding the pointer until the
 *    next click puts it down — so a long drag across a 45-slot grid is optional.
 *
 * Right-click splits on pickup (half) and drips on placement (one at a time).
 *
 * The controller owns no stacks. It reads the snapshot, decides what is legal
 * with `canAccept`, and emits intents; the ghost is painted from `state.cursor`.
 */
import { iconFor } from "./icons";
import { el, clamp01 } from "./dom";
import { canAccept, type UiIntent, type UiState } from "./inventory";
import { flashReject, refAtPoint, type SlotAction } from "./slot-grid";
import { wearBand } from "./tooltip";

export interface DragHost {
  /** The current snapshot. Read fresh after every emit — hosts apply synchronously. */
  readonly state: () => UiState;
  readonly emit: (intent: UiIntent) => void;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

export class DragController {
  readonly ghost: HTMLElement;

  #host: DragHost;
  #icon: HTMLImageElement;
  #count: HTMLElement;
  #wear: HTMLElement;
  #wearFill: HTMLElement;

  /** Pointer position at pickup, plus the slop that separates a click from a drag. */
  #from: Point | null = null;
  #slop = 0;
  #moved = false;
  #at: Point = { x: 0, y: 0 };

  constructor(host: DragHost, mount: HTMLElement = document.body) {
    this.#host = host;
    this.ghost = el("div", "drag-ghost");
    this.ghost.hidden = true;
    this.#icon = el("img", "drag-ghost__icon");
    this.#icon.alt = "";
    this.#count = el("span", "slot__count");
    this.#wear = el("div", "slot__durability");
    this.#wearFill = el("i");
    this.#wear.append(this.#wearFill);
    this.ghost.append(this.#icon, this.#count, this.#wear);
    mount.append(this.ghost);

    window.addEventListener("pointermove", this.#onMove);
    window.addEventListener("pointerup", this.#onUp);
    window.addEventListener("pointercancel", this.#onUp);
  }

  destroy(): void {
    window.removeEventListener("pointermove", this.#onMove);
    window.removeEventListener("pointerup", this.#onUp);
    window.removeEventListener("pointercancel", this.#onUp);
    this.ghost.remove();
  }

  /** Handle a press on a slot: pick up if empty-handed, otherwise put down. */
  press(action: SlotAction): void {
    const before = this.#host.state();
    const secondary = action.button === "secondary";

    if (action.pointer) this.#at = { x: action.pointer.clientX, y: action.pointer.clientY };
    else this.#at = centreOf(action.node);

    if (before.cursor === null) {
      this.#host.emit({ kind: "pick", ref: action.ref, mode: secondary ? "half" : "all" });
      if (this.#host.state().cursor === null) {
        flashReject(action.node);
        return;
      }
      // Slop scales with the slot itself, so the same gesture reads the same at
      // any --hud-unit (and on a phone, later).
      this.#slop = action.node.offsetWidth * 0.2;
      this.#from = this.#at;
      this.#moved = false;
      return;
    }

    if (!canAccept(before, action.ref, before.cursor.stack)) {
      flashReject(action.node);
      return;
    }
    this.#host.emit({ kind: "place", ref: action.ref, mode: secondary ? "one" : "all" });
    if (this.#host.state() === before) flashReject(action.node);
    this.#from = null;
  }

  /** Paint the ghost from the snapshot. Called after every state change. */
  sync(state: UiState): void {
    const cursor = state.cursor;
    this.ghost.hidden = cursor === null;
    if (!cursor) {
      this.#from = null;
      return;
    }

    const stack = cursor.stack;
    this.#icon.src = iconFor(stack.itemId);
    this.#count.textContent = stack.count > 1 ? String(stack.count) : "";
    this.#wear.hidden = stack.durability === null;
    if (stack.durability !== null) {
      this.#wear.dataset["band"] = wearBand(stack.durability);
      this.#wearFill.style.width = `${clamp01(stack.durability) * 100}%`;
    }
    this.#paintAt(this.#at);
  }

  /** Move the held stack to an exact viewport point — used by the pose hook. */
  moveTo(x: number, y: number): void {
    this.#at = { x, y };
    this.#paintAt(this.#at);
  }

  #paintAt(p: Point): void {
    this.ghost.style.transform = `translate3d(${p.x}px, ${p.y}px, 0) translate(-50%, -50%)`;
  }

  #onMove = (ev: PointerEvent): void => {
    this.#at = { x: ev.clientX, y: ev.clientY };
    if (!this.ghost.hidden) this.#paintAt(this.#at);

    const from = this.#from;
    if (from && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) > this.#slop) {
      this.#moved = true;
    }
  };

  #onUp = (ev: PointerEvent): void => {
    const from = this.#from;
    this.#from = null;
    // A press that never travelled is a click: the stack stays on the cursor
    // and the next click places it.
    if (!from || !this.#moved) return;

    const state = this.#host.state();
    if (state.cursor === null) return;

    const ref = refAtPoint(ev.clientX, ev.clientY);
    if (ref && canAccept(state, ref, state.cursor.stack)) {
      this.#host.emit({ kind: "place", ref, mode: "all" });
    } else {
      this.#host.emit({ kind: "return" });
    }
  };
}

const centreOf = (node: HTMLElement): Point => {
  const r = node.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
