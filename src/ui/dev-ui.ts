/**
 * Alpha UI design harness.
 *
 * Renders every screen over a real reference still with mock state, so layout,
 * contrast and legibility are judged against the art the panels will sit on.
 * It is also the host for the whole UI: intents come out of `GameUi`, `reduce`
 * applies them, and the new snapshot goes back in — the exact loop the real
 * client will run with the sim in the middle instead of `reduce`.
 *
 * Keys: E inventory · W workbench · C chest · K death · R reset · Esc close ·
 * 1–9 hotbar · ←/→ backdrop.
 *
 * `globalThis.__uiPose` sets an exact panel and state for a headless capture,
 * and the same hook is what the `?panel=…` query string drives, so what
 * `scripts/ui-shots.mjs` photographs is posed through the documented API rather
 * than a second private path.
 */
import "./dev.css";

import { reduce, slotRef, type SlotArea, type SlotRef, type UiState } from "./inventory";
import { MOCK_DEATH, mockHudExtras, mockState } from "./mock-state";
import { GameUi, type PanelId } from "./ui";

// The first three are clean plates; the last two ship with the game's own HUD
// baked in, so they are manual contrast checks only — captures stay on 0–2,
// otherwise the still's hotbar and health bar render twice.
const BACKDROPS = [
  "/references/ss_5e4840db96786ce01735316dd33058e0d8b30e21.1920x1080.jpg",
  "/references/ss_33062fcceda7860509c4bec3b027c38d02b96c3d.1920x1080.jpg",
  "/references/ss_b91eadc442cd35e2c6a6b34e48d8ee488fe9950e.1920x1080.jpg",
  "/references/ss_0d76357134d82dd967a79bbbfee930dd45f03b97.1920x1080.jpg",
  "/references/ss_d18b98b3e39739bbfa104f9bcd7782a1e9404f27.1920x1080.jpg",
];

const stage = document.querySelector<HTMLElement>("#stage");
let backdrop = 0;
const setBackdrop = (i: number): void => {
  backdrop = ((i % BACKDROPS.length) + BACKDROPS.length) % BACKDROPS.length;
  if (stage) stage.style.backgroundImage = `url("${BACKDROPS[backdrop]}")`;
};
setBackdrop(0);

let state: UiState = mockState();
const ui = new GameUi(state, mockHudExtras());

// The host loop: the UI emits an intent, the host decides what it means, and the
// resulting snapshot goes back. Here that decision is `reduce`; in the client it
// will be a sim command and the snapshot will come back off a tick.
ui.onIntent = (intent) => {
  state = reduce(state, intent);
  ui.setState(state);
};

/** An exact pose for a screenshot or a manual repro. Every field is optional. */
export interface UiPose {
  readonly panel?: PanelId;
  readonly backdrop?: number;
  readonly selected?: number;
  /** A stack to put on the cursor, or null to clear it. */
  readonly cursor?: { readonly itemId: string; readonly count: number } | null;
  /** Where the carried stack sits, in viewport coordinates. */
  readonly pointer?: { readonly x: number; readonly y: number };
  /** Slot to show a tooltip for, as `area:index`. */
  readonly tooltip?: SlotRef;
  /** Presentation mode: hides the harness legend and the stills' incidental focus ring. */
  readonly chrome?: boolean;
  /** Anything else about the snapshot, merged over the mock state. */
  readonly state?: Partial<UiState>;
}

const help = document.querySelector<HTMLElement>("#help");

function applyPose(pose: UiPose): void {
  if (pose.backdrop !== undefined) setBackdrop(pose.backdrop);
  if (pose.chrome !== undefined) {
    if (help) help.hidden = !pose.chrome;
    // Presentation mode: stills drop the incidental focus ring the open panel
    // lands on, while roving tabindex and the trap keep working underneath.
    document.documentElement.classList.toggle("ui-shot", !pose.chrome);
  }

  // Panels first: closing one returns a held stack, which would undo a posed
  // cursor if it happened afterwards.
  if (pose.panel !== undefined) {
    while (ui.topPanel !== "none" && ui.topPanel !== "death") ui.closeTop();
  }

  let next = state;
  if (pose.state) next = { ...next, ...pose.state };
  if (pose.selected !== undefined) next = { ...next, selectedSlot: pose.selected };
  if (pose.panel !== undefined) {
    next = { ...next, death: pose.panel === "death" ? (next.death ?? MOCK_DEATH) : null };
  }
  state = next;
  ui.setState(state);

  if (pose.panel !== undefined && pose.panel !== "death" && pose.panel !== "none") {
    ui.open(pose.panel);
  }

  if (pose.cursor !== undefined) {
    state = {
      ...state,
      cursor: pose.cursor
        ? {
            stack: { itemId: pose.cursor.itemId, count: pose.cursor.count, durability: null },
            origin: slotRef("inventory", 0),
          }
        : null,
    };
    ui.setState(state);
  }

  if (pose.pointer) ui.drag.follow(pose.pointer.x, pose.pointer.y);
  if (pose.tooltip) ui.showTooltipAt(pose.tooltip);
}

/** `area:index`, the compact form the query string and the shot script speak. */
function parseRef(text: string): SlotRef | null {
  const [area, index] = text.split(":");
  const n = Number(index);
  return area && Number.isInteger(n) ? slotRef(area as SlotArea, n) : null;
}

function poseFromQuery(search: string): UiPose {
  const q = new URLSearchParams(search);
  const pose: {
    -readonly [K in keyof UiPose]: UiPose[K];
  } = {};

  // No `panel` at all means "show me the design target": the inventory. Pass
  // `?panel=none` for the plain HUD.
  pose.panel = (q.get("panel") as PanelId | null) ?? "inventory";

  const backdropParam = q.get("backdrop");
  if (backdropParam !== null) pose.backdrop = Number(backdropParam);

  const selected = q.get("selected");
  if (selected !== null) pose.selected = Number(selected);

  const cursor = q.get("cursor");
  if (cursor) {
    const [itemId, count] = cursor.split(":");
    if (itemId) pose.cursor = { itemId, count: Number(count ?? 1) || 1 };
  }

  const pointer = q.get("pointer");
  if (pointer) {
    const [x, y] = pointer.split(",").map(Number);
    if (x !== undefined && y !== undefined) pose.pointer = { x, y };
  }

  const tooltip = q.get("tooltip");
  if (tooltip) {
    const ref = parseRef(tooltip);
    if (ref) pose.tooltip = ref;
  }

  if (q.get("chrome") !== null) pose.chrome = q.get("chrome") !== "0";

  return pose;
}

declare global {
  // eslint-disable-next-line no-var
  var __uiPose: ((pose: UiPose) => void) | undefined;
  // eslint-disable-next-line no-var
  var __uiReady: boolean | undefined;
}

globalThis.__uiPose = applyPose;

window.addEventListener("keydown", (ev) => {
  if (ev.key === "ArrowRight") setBackdrop(backdrop + 1);
  else if (ev.key === "ArrowLeft") setBackdrop(backdrop - 1);
  else if (ev.key === "w" || ev.key === "W") applyPose({ panel: "workbench" });
  else if (ev.key === "c" || ev.key === "C") applyPose({ panel: "container" });
  else if (ev.key === "k" || ev.key === "K") applyPose({ panel: "death" });
  else if (ev.key === "r" || ev.key === "R") {
    state = mockState();
    applyPose({ panel: "none" });
  }
});

applyPose(poseFromQuery(window.location.search));
globalThis.__uiReady = true;
