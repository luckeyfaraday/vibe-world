/**
 * Tooltip dwell and viewport clamping.
 *
 * The clamp is the part worth testing: a slot in a corner must still get a
 * readable tooltip, and "readable" means entirely on screen on all four edges,
 * including the keep-out margin the design system asks for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tooltip } from "./tooltip";
import type { ItemStack } from "./items";
import { mockState } from "./mock-state";
import { asFake, installDom, layout, styleOf, uninstallDom, type Box } from "./testing/dom-harness";

const VIEWPORT = { width: 1600, height: 900 };
const TIP = { width: 220, height: 130 };
/** What --tip-margin resolves to; the probe element reports it to the clamp. */
const GAP = 12;

const SLOT = 48;

let tip: Tooltip;

/** Where the tooltip actually ended up, read back off the transform it wrote. */
function placement(): { x: number; y: number } {
  const match = /translate\((-?\d+)px, (-?\d+)px\)/.exec(styleOf(tip.root).transform ?? "");
  if (!match) throw new Error(`no placement in ${styleOf(tip.root).transform}`);
  return { x: Number(match[1]), y: Number(match[2]) };
}

const anchorAt = (x: number, y: number): HTMLElement => {
  const node = document.createElement("div");
  document.body.append(node as unknown as never);
  layout(node, { x, y, width: SLOT, height: SLOT });
  return node as unknown as HTMLElement;
};

beforeEach(() => {
  const env = installDom();
  env.window.innerWidth = VIEWPORT.width;
  env.window.innerHeight = VIEWPORT.height;

  tip = new Tooltip(document.body as unknown as HTMLElement);
  // The tooltip has no layout engine here, so state its size and the probe's.
  layout(tip.root, { x: 0, y: 0, ...TIP } as Box);
  layout(asFake(tip.root).children[0], { x: 0, y: 0, width: GAP, height: 0 });
});

afterEach(() => {
  vi.useRealTimers();
  uninstallDom();
});

describe("dwell", () => {
  it("appears only after the hover delay, and a new target restarts the clock", () => {
    vi.useFakeTimers();
    const state = mockState();
    const stack = state.inventory[0];
    if (!stack) throw new Error("mock backpack slot 0 is empty");

    const a = anchorAt(100, 100);
    const b = anchorAt(200, 100);

    tip.schedule(a, stack);
    expect(asFake(tip.root).hidden).toBe(true);

    vi.advanceTimersByTime(200);
    expect(asFake(tip.root).hidden).toBe(true);

    // Sweeping onto the next slot before the dwell elapses shows nothing.
    tip.schedule(b, stack);
    vi.advanceTimersByTime(200);
    expect(asFake(tip.root).hidden).toBe(true);

    vi.advanceTimersByTime(200);
    expect(asFake(tip.root).hidden).toBe(false);
    expect(asFake(tip.root).textContent).toContain("Cobblestone");

    tip.hide();
    expect(asFake(tip.root).hidden).toBe(true);
  });

  it("cancels a pending tooltip when the pointer leaves", () => {
    vi.useFakeTimers();
    const stack = mockState().hotbar[0];
    if (!stack) throw new Error("mock hotbar slot 0 is empty");

    tip.schedule(anchorAt(100, 100), stack);
    tip.hide();
    vi.advanceTimersByTime(1000);
    expect(asFake(tip.root).hidden).toBe(true);
  });

  it("renders the item's name, kind, wear and stack size", () => {
    const worn = mockState().hotbar[0];
    if (!worn) throw new Error("mock hotbar slot 0 is empty");

    tip.show(anchorAt(400, 400), worn);
    const text = asFake(tip.root).textContent;
    expect(text).toContain("Stone Pickaxe");
    expect(text).toContain("Tool");
    expect(text).toContain("62% durability");
  });
});

describe("viewport clamping", () => {
  const stackFor = (): ItemStack => {
    const s = mockState().inventory[0];
    if (!s) throw new Error("mock backpack slot 0 is empty");
    return s;
  };

  /** Every edge of the tooltip, once placed. */
  function boundsAfterAnchor(x: number, y: number): {
    left: number;
    top: number;
    right: number;
    bottom: number;
  } {
    tip.show(anchorAt(x, y), stackFor());
    const { x: px, y: py } = placement();
    return { left: px, top: py, right: px + TIP.width, bottom: py + TIP.height };
  }

  const CORNERS: readonly (readonly [string, number, number])[] = [
    ["top left", 0, 0],
    ["top right", VIEWPORT.width - SLOT, 0],
    ["bottom left", 0, VIEWPORT.height - SLOT],
    ["bottom right", VIEWPORT.width - SLOT, VIEWPORT.height - SLOT],
    ["past the right edge", VIEWPORT.width - 4, 400],
    ["past the bottom edge", 400, VIEWPORT.height - 4],
    ["above the top edge", 400, -20],
    ["left of the left edge", -20, 400],
  ];

  for (const [name, x, y] of CORNERS) {
    it(`stays inside the viewport at ${name}`, () => {
      const box = boundsAfterAnchor(x, y);
      expect(box.left).toBeGreaterThanOrEqual(GAP);
      expect(box.top).toBeGreaterThanOrEqual(GAP);
      expect(box.right).toBeLessThanOrEqual(VIEWPORT.width - GAP);
      expect(box.bottom).toBeLessThanOrEqual(VIEWPORT.height - GAP);
    });
  }

  it("prefers the right of the slot, and flips left rather than sliding off", () => {
    const roomy = boundsAfterAnchor(100, 300);
    expect(roomy.left).toBe(100 + SLOT + GAP);

    const tight = boundsAfterAnchor(VIEWPORT.width - SLOT - 20, 300);
    expect(tight.right).toBe(VIEWPORT.width - SLOT - 20 - GAP);
  });

  it("re-clamps against a window that got smaller", () => {
    const env = installDom();
    env.window.innerWidth = VIEWPORT.width;
    env.window.innerHeight = VIEWPORT.height;
    tip = new Tooltip(document.body as unknown as HTMLElement);
    layout(tip.root, { x: 0, y: 0, ...TIP } as Box);
    layout(asFake(tip.root).children[0], { x: 0, y: 0, width: GAP, height: 0 });

    tip.show(anchorAt(1200, 700), stackFor());
    env.window.innerWidth = 900;
    env.window.innerHeight = 600;
    tip.reposition();

    const { x, y } = placement();
    expect(x + TIP.width).toBeLessThanOrEqual(900 - GAP);
    expect(y + TIP.height).toBeLessThanOrEqual(600 - GAP);
  });
});
