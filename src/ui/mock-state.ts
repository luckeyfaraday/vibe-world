/**
 * A believable snapshot for the design harness, the screenshots and the tests.
 *
 * This is the stand-in for the sim: a player twenty minutes into the Alpha
 * loop — stone tools, a stack of torches, leather half-equipped, a chest by the
 * campfire, a stone pickaxe laid out on the bench. It lives in `src/ui` because
 * it is mock *presentation* data, and it is shared so the thing being
 * screenshotted is the thing being tested.
 */
import { EQUIP_SLOTS, type ItemStack } from "./items";
import {
  CONTAINER_SIZE,
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  emptySlots,
  type DeathState,
  type UiState,
} from "./inventory";
import type { HudExtras } from "./ui";

export const stack = (itemId: string, count = 1, durability: number | null = null): ItemStack => ({
  itemId,
  count,
  durability,
});

/** Place stacks by index into a fresh array of `size` empty slots. */
function fill(size: number, entries: readonly (readonly [number, ItemStack])[]): (ItemStack | null)[] {
  const slots = emptySlots(size);
  for (const [index, item] of entries) slots[index] = item;
  return slots;
}

const BACKPACK: readonly (readonly [number, ItemStack])[] = [
  [0, stack("cobblestone", 64)],
  [1, stack("cobblestone", 41)],
  [2, stack("dirt", 27)],
  [3, stack("log_oak", 18)],
  [4, stack("plank", 32)],
  [5, stack("stick", 12)],
  [6, stack("coal", 9)],
  [7, stack("iron_ore", 5)],
  [8, stack("apple", 4)],
  [9, stack("sand", 22)],
  [10, stack("gravel", 16)],
  [11, stack("glass", 8)],
  [12, stack("berries", 11)],
  [13, stack("plant_fiber", 14)],
  [14, stack("soft_leather", 3)],
  [15, stack("iron_ingot", 2)],
  [18, stack("wood_axe", 1, 0.24)],
  [19, stack("chest", 2)],
  [20, stack("workbench", 1)],
  [21, stack("bread", 3)],
  [26, stack("ring_luck")],
  [27, stack("log_pine", 6)],
  [28, stack("coal_ore", 7)],
];

const HOTBAR: readonly (readonly [number, ItemStack])[] = [
  [0, stack("stone_pickaxe", 1, 0.62)],
  [1, stack("sword", 1, 0.88)],
  [2, stack("wood_axe", 1, 0.31)],
  [3, stack("torch", 24)],
  [4, stack("plank", 64)],
  [5, stack("cobblestone", 38)],
  [6, stack("apple", 3)],
  [7, stack("coal_ore", 12)],
];

/** Helmet, chest, legs, boots, weapon, offhand, accessory — EQUIP_SLOTS order. */
const EQUIPPED: readonly (readonly [number, ItemStack])[] = [
  [0, stack("helmet_leather", 1, 0.71)],
  [1, stack("chest_leather", 1, 0.55)],
  [3, stack("boots_leather", 1, 0.92)],
  [4, stack("sword", 1, 0.88)],
  [5, stack("shield_wood", 1, 0.4)],
];

const CHEST: readonly (readonly [number, ItemStack])[] = [
  [0, stack("iron_ingot", 12)],
  [1, stack("coal", 48)],
  [2, stack("plank", 64)],
  [3, stack("plank", 64)],
  [4, stack("torch", 32)],
  [5, stack("bread", 6)],
  [9, stack("legs_leather", 1, 1)],
  [10, stack("iron_pickaxe", 1, 1)],
  [11, stack("stone", 64)],
  [12, stack("glass", 21)],
  [18, stack("berries", 7)],
  [19, stack("log_pine", 33)],
];

export const MOCK_DEATH: DeathState = {
  cause: "Struck down in the dark, two blocks from the door",
  killedBy: "a Husk",
  respawnAt: "Forest camp · 128, 68, −412",
  stacksDropped: 19,
};

/** A fresh snapshot. Always a new object graph, so tests cannot leak into each other. */
export function mockState(): UiState {
  return {
    inventory: fill(INVENTORY_SIZE, BACKPACK),
    hotbar: fill(HOTBAR_SIZE, HOTBAR),
    selectedSlot: 0,
    equipment: fill(EQUIP_SLOTS.length, EQUIPPED),
    // A log on the personal grid resolves to four planks.
    craft2: [stack("log_oak", 3), null, null, null],
    // Cobble across the top, two sticks down the middle: a stone pickaxe.
    craft3: [
      stack("cobblestone", 12),
      stack("cobblestone", 12),
      stack("cobblestone", 12),
      null,
      stack("stick", 6),
      null,
      null,
      stack("stick", 6),
      null,
    ],
    container: { title: "Camp Chest", slots: fill(CONTAINER_SIZE, CHEST) },
    cursor: null,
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
  };
}

/** The HUD-only fields, straight off the spec sheet's HUD/UE LAYOUT block. */
export function mockHudExtras(): HudExtras {
  return {
    quest: {
      title: "Lost Girl: Make some Boots",
      objectives: [
        { text: "Soft Leather (5/5)", done: true },
        { text: "Plant Fiber (12/18)", done: false },
        { text: "Return to Ivy", done: false },
      ],
    },
    heading: 0.6,
    quick: [
      ["Depth", "y 42"],
      ["Time", "17:20"],
      ["Chunks", "412"],
    ],
    breakProgress: null,
  };
}
