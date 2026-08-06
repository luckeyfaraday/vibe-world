/**
 * Panel design harness — the inventory, crafting, container and death screens
 * over a real reference still, driven by mock state.
 *
 * Same job as `dev.ts` does for the HUD: judge contrast, density and legibility
 * against the actual target art before the sim exists to feed the panels. The
 * whole mock store is here — `GameUi` owns none of it, it just renders what it
 * is handed and emits intents back, which is exactly the contract the real host
 * will implement.
 *
 * Keys: E inventory · B workbench · C chest · K die · R respawn · 1–9 hotbar ·
 * ←/→ backdrop · Esc close.
 *
 * Screenshot hook: `__uiPose({ ... })` sets an exact state — see `UiPose` below.
 */
import { Hud, type HudState } from "./hud";
import { GameUi } from "./ui";
import type { ScreenId } from "./screen";
import { cellFor } from "./slot-grid";
import {
  CONTAINER_SIZE,
  EQUIPMENT_SIZE,
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  emptySlots,
  reduce,
  stackAt,
  type SlotRef,
  type UiState,
} from "./inventory";
import type { ItemStack } from "./items";

const BACKDROPS = [
  "/references/ss_0d76357134d82dd967a79bbbfee930dd45f03b97.1920x1080.jpg",
  "/references/ss_33062fcceda7860509c4bec3b027c38d02b96c3d.1920x1080.jpg",
  "/references/ss_5e4840db96786ce01735316dd33058e0d8b30e21.1920x1080.jpg",
  "/references/ss_b91eadc442cd35e2c6a6b34e48d8ee488fe9950e.1920x1080.jpg",
  "/references/ss_d18b98b3e39739bbfa104f9bcd7782a1e9404f27.1920x1080.jpg",
];

let backdrop = 0;
const stage = document.querySelector<HTMLElement>("#stage");
const setBackdrop = (i: number): void => {
  backdrop = (i + BACKDROPS.length) % BACKDROPS.length;
  if (stage) stage.style.backgroundImage = `url("${BACKDROPS[backdrop]}")`;
};
setBackdrop(0);

/* Mock state ----------------------------------------------------------------- */

const s = (itemId: string, count = 1, durability: number | null = null): ItemStack => ({
  itemId,
  count,
  durability,
});

const fill = (
  size: number,
  entries: readonly (readonly [index: number, stack: ItemStack])[],
): (ItemStack | null)[] => {
  const slots = emptySlots(size);
  for (const [index, stack] of entries) slots[index] = stack;
  return slots;
};

const initialState = (): UiState => ({
  inventory: fill(INVENTORY_SIZE, [
    [0, s("log_oak", 23)],
    [1, s("plank", 64)],
    [2, s("plank", 41)],
    [3, s("stick", 17)],
    [4, s("cobblestone", 58)],
    [5, s("dirt", 64)],
    [6, s("coal", 12)],
    [7, s("iron_ore", 6)],
    [8, s("apple", 5)],
    [9, s("berries", 9)],
    [10, s("wood_axe", 1, 0.34)],
    [11, s("stone_axe", 1, 0.91)],
    [12, s("glass", 8)],
    [13, s("sand", 31)],
    [14, s("gravel", 12)],
    [16, s("soft_leather", 5)],
    [17, s("plant_fiber", 12)],
    [18, s("helmet_leather", 1, 0.72)],
    [19, s("iron_ingot", 3)],
    [22, s("bread", 4)],
    [27, s("log_pine", 8)],
    [28, s("grass", 22)],
  ]),
  hotbar: fill(HOTBAR_SIZE, [
    [0, s("stone_pickaxe", 1, 0.62)],
    [1, s("sword", 1, 0.88)],
    [2, s("wood_axe", 1, 0.31)],
    [3, s("torch", 24)],
    [4, s("plank", 64)],
    [5, s("cobblestone", 38)],
    [6, s("apple", 3)],
    [7, s("coal_ore", 12)],
  ]),
  selectedSlot: 0,
  equipment: fill(EQUIPMENT_SIZE, [
    [1, s("chest_leather", 1, 0.55)],
    [3, s("boots_leather", 1, 0.8)],
    [4, s("sword", 1, 0.88)],
  ]),
  // Preloaded so a screenshot of either grid shows a live recipe, not an empty
  // bench: one log makes planks, three planks and two sticks make a pickaxe.
  craft2: fill(4, [[0, s("log_oak", 3)]]),
  craft3: fill(9, [
    [0, s("plank", 12)],
    [1, s("plank", 12)],
    [2, s("plank", 12)],
    [4, s("stick", 9)],
    [7, s("stick", 9)],
  ]),
  container: {
    title: "Storage Chest",
    slots: fill(CONTAINER_SIZE, [
      [0, s("iron_ore", 44)],
      [1, s("coal", 64)],
      [2, s("coal", 27)],
      [3, s("stone", 64)],
      [4, s("cobblestone", 64)],
      [9, s("iron_pickaxe", 1, 0.97)],
      [10, s("torch", 48)],
      [11, s("bread", 12)],
      [12, s("chest", 3)],
      [18, s("ring_luck", 1, null)],
      [19, s("shield_wood", 1, 0.66)],
      [20, s("legs_leather", 1, 0.44)],
    ]),
  },
  cursor: null,
  // Straight off references/SPEC-SHEET.png's CHARACTER & PROGRESSION card.
  character: {
    name: "Wanderer",
    level: 7,
    hp: { current: 100, max: 100 },
    stamina: { current: 80, max: 100 },
    food: { current: 71, max: 100 },
    xp: { current: 325, next: 450 },
    attributes: [
      ["Strength", 12],
      ["Agility", 8],
      ["Intelligence", 6],
      ["Vitality", 10],
      ["Luck", 5],
    ],
  },
  death: null,
});

const DEATH = {
  cause: "You fell from a high place",
  killedBy: "an Ooze Cultist",
  respawnAt: "Forest Camp",
  stacksDropped: 14,
} as const;

let state = initialState();

/* Wiring ---------------------------------------------------------------------- */

const hudFrom = (u: UiState): HudState => ({
  hp: u.character.hp,
  stamina: u.character.stamina,
  food: u.character.food,
  level: u.character.level,
  xp: u.character.xp,
  quest: {
    title: "Lost Girl: Make some Boots",
    objectives: [
      { text: "Soft Leather (5/5)", done: true },
      { text: "Plant Fiber (12/18)", done: false },
      { text: "Return to Ivy", done: false },
    ],
  },
  hotbar: u.hotbar,
  selectedSlot: u.selectedSlot,
  heading: 0.6,
  quick: [
    ["Depth", "y 42"],
    ["Time", "17:20"],
    ["Chunks", "412"],
  ],
  breakProgress: null,
});

const hud = new Hud();

const render = (): void => {
  ui.update(state);
  hud.update(hudFrom(state));
};

// The host applies intents synchronously and hands the result straight back —
// that is the contract GameUi's drag gesture depends on.
const ui = new GameUi({
  initial: state,
  onIntent: (intent) => {
    state = reduce(state, intent);
    render();
  },
});

render();

/* Harness keys ----------------------------------------------------------------- */

const setDeath = (dead: boolean): void => {
  state = { ...state, death: dead ? DEATH : null };
  render();
};

window.addEventListener("keydown", (ev) => {
  const key = ev.key.toLowerCase();
  if (key === "b") ui.toggle("workbench");
  else if (key === "c") ui.toggle("container");
  else if (key === "k") setDeath(true);
  else if (key === "r") setDeath(false);
  else if (ev.key === "ArrowRight") setBackdrop(backdrop + 1);
  else if (ev.key === "ArrowLeft") setBackdrop(backdrop - 1);
});

/* Screenshot hook -------------------------------------------------------------- */

export interface UiPose {
  /** Which panel to show. "none" closes everything (clear `death` first). */
  readonly screen?: ScreenId | "none";
  /** Shallow-merged over the mock state — e.g. `{ cursor: null, craft3: [...] }`. */
  readonly state?: Partial<UiState>;
  /** Park the held stack at an exact viewport point. */
  readonly pointer?: readonly [x: number, y: number];
  /** Open the tooltip on a slot immediately, skipping the dwell delay. */
  readonly hover?: SlotRef | null;
  readonly backdrop?: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __uiPose: ((pose: UiPose) => void) | undefined;
  // eslint-disable-next-line no-var
  var __uiState: (() => UiState) | undefined;
}

globalThis.__uiState = () => state;

globalThis.__uiPose = (pose) => {
  if (pose.backdrop !== undefined) setBackdrop(pose.backdrop);
  if (pose.state) state = { ...state, ...pose.state };
  if (pose.screen === "death" && state.death === null) state = { ...state, death: DEATH };
  render();

  if (pose.screen === "none") ui.close();
  else if (pose.screen !== undefined && pose.screen !== "death") ui.open(pose.screen);
  render();

  if (pose.pointer) ui.drag.moveTo(pose.pointer[0], pose.pointer[1]);

  if (pose.hover) {
    const cell = cellFor(pose.hover);
    const stack = stackAt(state, pose.hover);
    if (cell && stack) ui.tooltip.show(cell, stack);
  } else if (pose.hover === null) {
    ui.tooltip.hide();
  }
};

// Open on the inventory so a screenshot taken immediately shows the real layout.
ui.open("inventory");
