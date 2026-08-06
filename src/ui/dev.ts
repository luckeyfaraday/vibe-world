/**
 * HUD design harness.
 *
 * Renders the HUD over real reference stills so contrast and legibility are
 * judged against the actual target art rather than a flat colour. Press 1–9 to
 * move the hotbar selection, B to toggle the break meter, T to fire a toast,
 * and ArrowLeft/ArrowRight to cycle backdrops.
 *
 * Not shipped — this page exists so the HUD can be designed and reviewed before
 * the renderer and sim land.
 */
import { Hud, type HudState } from "./hud";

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

const state: {
  -readonly [K in keyof HudState]: HudState[K];
} = {
  hp: { current: 31, max: 100 },
  stamina: { current: 62, max: 100 },
  food: { current: 91, max: 100 },
  level: 7,
  xp: { current: 320, next: 500 },
  quest: {
    title: "Lost Girl: Make some Boots",
    objectives: [
      { text: "Soft Leather (5/5)", done: true },
      { text: "Plant Fiber (12/18)", done: false },
      { text: "Return to Ivy", done: false },
    ],
  },
  hotbar: [
    { itemId: "stone_pickaxe", count: 1, durability: 0.62 },
    { itemId: "sword", count: 1, durability: 0.88 },
    { itemId: "wood_axe", count: 1, durability: 0.31 },
    { itemId: "torch", count: 24, durability: null },
    { itemId: "plank", count: 64, durability: null },
    { itemId: "cobblestone", count: 38, durability: null },
    { itemId: "apple", count: 3, durability: null },
    { itemId: "coal_ore", count: 12, durability: null },
    null,
  ],
  selectedSlot: 0,
  heading: 0.6,
  quick: [
    ["Depth", "y 42"],
    ["Time", "17:20"],
    ["Chunks", "412"],
  ],
  breakProgress: null,
};

const hud = new Hud();
hud.update(state);

const LOOT: readonly (readonly [string, string])[] = [
  ["coal_ore", "Coal"],
  ["log_oak", "Oak Log"],
  ["berries", "Berries"],
  ["iron_ore", "Iron Ore"],
  ["plank", "Oak Plank"],
];

let lootIndex = 0;
const fireToast = (): void => {
  const entry = LOOT[lootIndex % LOOT.length];
  lootIndex++;
  if (!entry) return;
  hud.pushToast({ itemId: entry[0], label: entry[1], count: 1 + (lootIndex % 4) });
};

window.addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.key >= "1" && e.key <= "9") {
    state.selectedSlot = Number(e.key) - 1;
  } else if (e.key.toLowerCase() === "b") {
    state.breakProgress = state.breakProgress === null ? 0 : null;
  } else if (e.key.toLowerCase() === "t") {
    fireToast();
  } else if (e.key === "ArrowRight") {
    setBackdrop(backdrop + 1);
  } else if (e.key === "ArrowLeft") {
    setBackdrop(backdrop - 1);
  }
  hud.update(state);
});

// Animate the break meter and drift the compass so motion can be judged too.
let t = 0;
const tick = (): void => {
  t += 1 / 60;
  state.heading = (t * 0.25) % (Math.PI * 2);
  if (state.breakProgress !== null) {
    state.breakProgress = (state.breakProgress + 1 / 90) % 1;
  }
  hud.update(state);
  requestAnimationFrame(tick);
};
tick();

/** Screenshot hook: lets a headless run set an exact HUD pose. */
declare global {
  // eslint-disable-next-line no-var
  var __hudPose: ((patch: Partial<HudState>) => void) | undefined;
}
globalThis.__hudPose = (patch) => {
  Object.assign(state, patch);
  hud.update(state);
};

// Seed the toast stack so a screenshot taken immediately shows the real layout.
fireToast();
fireToast();
