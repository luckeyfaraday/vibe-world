/**
 * Item tooltip — name, kind, durability and blurb, on a hover delay.
 *
 * Two rules drive the whole thing:
 *  - it appears on *dwell*, not on entry, so sweeping the pointer across a
 *    45-slot grid does not strobe;
 *  - it is clamped inside the viewport, so a slot in the bottom-right corner
 *    gets a tooltip that flips rather than one that hangs off the screen.
 *
 * The keep-out distance is not a number in this file: it is measured off a
 * zero-height probe styled with `--tip-margin`, so the spacing stays in
 * tokens.css where the rest of the design system lives.
 */
import { itemDef, type ItemStack } from "./items";
import { el } from "./dom";

/** Dwell before the tooltip appears. Long enough to sweep, short enough to feel free. */
const HOVER_DELAY_MS = 320;

const DURABILITY_BANDS = [
  { min: 0.5, band: "good" },
  { min: 0.25, band: "warn" },
  { min: 0, band: "low" },
] as const;

export const wearBand = (durability: number): string =>
  DURABILITY_BANDS.find((b) => durability >= b.min)?.band ?? "low";

const KIND_LABELS: Readonly<Record<string, string>> = {
  block: "Block",
  material: "Material",
  tool: "Tool",
  weapon: "Weapon",
  armour: "Equipment",
  food: "Food",
};

export class Tooltip {
  readonly root: HTMLElement;

  #gap: HTMLElement;
  #body: HTMLElement;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #anchor: HTMLElement | null = null;

  constructor(mount: HTMLElement = document.body) {
    this.root = el("div", "tooltip");
    this.root.setAttribute("role", "tooltip");
    this.root.hidden = true;
    // Zero-height probe: its width resolves --tip-margin to real pixels for the
    // viewport clamp below. Nothing about the tooltip's spacing lives in JS.
    this.#gap = el("i", "tooltip__gap");
    this.#body = el("div", "tooltip__body");
    this.root.append(this.#gap, this.#body);
    mount.append(this.root);
  }

  /** Show after the dwell delay. Re-targeting restarts the clock. */
  schedule(anchor: HTMLElement, stack: ItemStack): void {
    if (this.#anchor === anchor && !this.root.hidden) return;
    this.cancel();
    this.#timer = setTimeout(() => this.show(anchor, stack), HOVER_DELAY_MS);
  }

  /** Show immediately — used by the screenshot pose hook. */
  show(anchor: HTMLElement, stack: ItemStack): void {
    this.cancel();
    this.#anchor = anchor;
    this.#body.replaceChildren(...renderTooltip(stack));
    this.root.hidden = false;
    this.#place(anchor.getBoundingClientRect());
  }

  cancel(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  hide(): void {
    this.cancel();
    this.#anchor = null;
    this.root.hidden = true;
  }

  /** Re-clamp against the current viewport; call on resize or after a re-layout. */
  reposition(): void {
    if (this.#anchor && !this.root.hidden) this.#place(this.#anchor.getBoundingClientRect());
  }

  #place(anchor: DOMRect): void {
    const gap = this.#gap.offsetWidth;
    this.root.style.transform = "translate(0, 0)";
    const w = this.root.offsetWidth;
    const h = this.root.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Prefer down-right of the slot, the direction the pointer is least likely
    // to be travelling; flip rather than slide when that would leave the view.
    let x = anchor.right + gap;
    if (x + w + gap > vw) x = anchor.left - w - gap;
    x = Math.max(gap, Math.min(x, vw - w - gap));

    let y = anchor.top;
    if (y + h + gap > vh) y = anchor.bottom - h;
    y = Math.max(gap, Math.min(y, vh - h - gap));

    this.root.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
}

/** The tooltip's contents for a stack — exported so screens can reuse the layout. */
export function renderTooltip(stack: ItemStack): HTMLElement[] {
  const def = itemDef(stack.itemId);
  const out: HTMLElement[] = [];

  const name = el("div", "tooltip__name");
  name.textContent = def.name;
  name.dataset["kind"] = def.kind;
  out.push(name);

  const kind = el("div", "tooltip__kind");
  kind.textContent = def.equips
    ? `${KIND_LABELS[def.kind] ?? "Item"} · ${def.equips}`
    : (KIND_LABELS[def.kind] ?? "Item");
  out.push(kind);

  if (stack.durability !== null) {
    const wrap = el("div", "tooltip__wear");
    const bar = el("div", "wear");
    bar.dataset["band"] = wearBand(stack.durability);
    const fill = el("i");
    fill.style.width = `${Math.max(0, Math.min(1, stack.durability)) * 100}%`;
    bar.append(fill);
    const label = el("span");
    label.textContent = `${Math.round(stack.durability * 100)}% durability`;
    wrap.append(bar, label);
    out.push(wrap);
  }

  if (def.blurb) {
    const blurb = el("div", "tooltip__blurb");
    blurb.textContent = def.blurb;
    out.push(blurb);
  }

  if (stack.count > 1) {
    const count = el("div", "tooltip__count");
    count.textContent = `${stack.count} / ${def.maxStack}`;
    out.push(count);
  }

  return out;
}
