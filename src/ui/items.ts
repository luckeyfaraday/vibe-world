/**
 * Item catalogue — the presentation facts about an item id: display name, how
 * high it stacks, which equipment slot it fits, and the line a tooltip shows.
 *
 * This is deliberately *not* the sim's item registry. The UI is handed ids and
 * looks up how to draw them here, so panels can be designed and reviewed before
 * `src/sim` owns a registry (docs/ARCHITECTURE.md §0 — the UI reads snapshots,
 * it never reaches into the sim). When the registry lands this table becomes its
 * projection and nothing else in `src/ui` changes.
 */

/** One stack of one item. The HUD's `HotbarSlot` is this same shape. */
export interface ItemStack {
  readonly itemId: string;
  readonly count: number;
  /** 0–1 remaining, or null for items that do not wear out. */
  readonly durability: number | null;
}

export const EQUIP_SLOTS = [
  "helmet",
  "chest",
  "legs",
  "boots",
  "weapon",
  "offhand",
  "accessory",
] as const;

export type EquipSlot = (typeof EQUIP_SLOTS)[number];

/** Labels straight off the spec sheet's character panel callouts. */
export const EQUIP_LABELS: Readonly<Record<EquipSlot, string>> = {
  helmet: "Helmet",
  chest: "Chest",
  legs: "Legs",
  boots: "Boots",
  weapon: "Weapon",
  offhand: "Offhand",
  accessory: "Accessory",
};

export type ItemKind = "block" | "material" | "tool" | "weapon" | "armour" | "food";

export interface ItemDef {
  readonly name: string;
  readonly kind: ItemKind;
  readonly maxStack: number;
  /** Equipment slot this item may be placed in, or null if it is not gear. */
  readonly equips: EquipSlot | null;
  /** One line of flavour/utility for the tooltip; null renders no second line. */
  readonly blurb: string | null;
}

const def = (
  name: string,
  kind: ItemKind,
  maxStack: number,
  extra: { equips?: EquipSlot; blurb?: string } = {},
): ItemDef => ({
  name,
  kind,
  maxStack,
  equips: extra.equips ?? null,
  blurb: extra.blurb ?? null,
});

const block = (name: string, blurb?: string): ItemDef =>
  def(name, "block", 64, blurb === undefined ? {} : { blurb });

const material = (name: string, blurb?: string): ItemDef =>
  def(name, "material", 64, blurb === undefined ? {} : { blurb });

const tool = (name: string, blurb: string): ItemDef => def(name, "tool", 1, { blurb });

const armour = (name: string, equips: EquipSlot, blurb: string): ItemDef =>
  def(name, "armour", 1, { equips, blurb });

export const ITEMS: Readonly<Record<string, ItemDef>> = {
  // Blocks -------------------------------------------------------------------
  dirt: block("Dirt"),
  grass: block("Grass Block"),
  sand: block("Sand"),
  stone: block("Stone"),
  cobblestone: block("Cobblestone"),
  gravel: block("Gravel"),
  glass: block("Glass", "Lets light through. Breaks if you look at it wrong."),
  log_oak: block("Oak Log", "Four planks per log."),
  log_pine: block("Pine Log", "Four planks per log."),
  plank: block("Oak Plank"),
  coal_ore: block("Coal Ore", "Drops coal. Any pickaxe will do."),
  iron_ore: block("Iron Ore", "Needs a stone pickaxe or better."),
  torch: block("Torch", "Light level 14. Hostiles will not spawn near it."),
  workbench: block("Workbench", "Opens the 3×3 crafting grid."),
  chest: block("Chest", "27 slots of somewhere-else."),

  // Materials ----------------------------------------------------------------
  stick: material("Stick", "The handle of every tool you will ever make."),
  coal: material("Coal", "Fuel, and the head of a torch."),
  iron_ingot: material("Iron Ingot"),
  soft_leather: material("Soft Leather"),
  plant_fiber: material("Plant Fiber"),

  // Tools & weapons ----------------------------------------------------------
  wood_pickaxe: tool("Wooden Pickaxe", "Mining tier 1 · slow, and it knows it."),
  stone_pickaxe: tool("Stone Pickaxe", "Mining tier 2 · cuts iron ore."),
  iron_pickaxe: tool("Iron Pickaxe", "Mining tier 3 · cuts everything in the slice."),
  wood_axe: tool("Wooden Axe", "Fells trees three times faster than a fist."),
  stone_axe: tool("Stone Axe", "Fells trees five times faster than a fist."),
  sword: def("Iron Sword", "weapon", 1, {
    equips: "weapon",
    blurb: "7 damage · the honest answer to a night outdoors.",
  }),
  shield_wood: def("Oak Shield", "armour", 1, {
    equips: "offhand",
    blurb: "Blocks 40% of a hit from the front.",
  }),

  // Armour -------------------------------------------------------------------
  helmet_leather: armour("Leather Cap", "helmet", "+1 armour"),
  chest_leather: armour("Leather Jerkin", "chest", "+3 armour"),
  legs_leather: armour("Leather Trousers", "legs", "+2 armour"),
  boots_leather: armour("Leather Boots", "boots", "+1 armour · quieter footsteps"),
  ring_luck: def("Ring of Small Luck", "armour", 1, {
    equips: "accessory",
    blurb: "+1 Luck. It is not much, but it is honest work.",
  }),

  // Food ---------------------------------------------------------------------
  apple: def("Apple", "food", 16, { blurb: "Restores 4 food." }),
  berries: def("Berries", "food", 16, { blurb: "Restores 2 food." }),
  bread: def("Bread", "food", 16, { blurb: "Restores 6 food." }),
  fruit_salad: def("Fruit Salad", "food", 8, { blurb: "Restores 10 food and 20 stamina." }),
};

const UNKNOWN: ItemDef = {
  name: "Unknown Item",
  kind: "material",
  maxStack: 64,
  equips: null,
  blurb: null,
};

/** Display data for an id, with a readable placeholder for anything unmapped. */
export function itemDef(itemId: string): ItemDef {
  return ITEMS[itemId] ?? UNKNOWN;
}

export const itemName = (itemId: string): string => itemDef(itemId).name;
export const maxStack = (itemId: string): number => itemDef(itemId).maxStack;

/** True when two stacks are the same thing and may be merged into one. */
export function sameItem(a: ItemStack, b: ItemStack): boolean {
  // Worn gear never merges: two pickaxes at 62% and 31% are not four decimal
  // places of the same object, and silently averaging them loses a tool.
  return a.itemId === b.itemId && a.durability === null && b.durability === null;
}
