import type { ItemStack } from "./inventory";

export const EQUIPMENT_SLOTS = [
  "head",
  "chest",
  "legs",
  "feet",
  "mainHand",
  "offHand",
  "accessory",
] as const;

export type EquipmentSlot = (typeof EQUIPMENT_SLOTS)[number];
export type Equipment = Readonly<Record<EquipmentSlot, ItemStack | null>>;

export function createEquipment(): Equipment {
  return {
    head: null,
    chest: null,
    legs: null,
    feet: null,
    mainHand: null,
    offHand: null,
    accessory: null,
  };
}
