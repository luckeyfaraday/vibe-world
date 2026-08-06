export interface ItemStack {
  readonly itemId: string;
  readonly quantity: number;
  readonly durability?: number;
}

export type Inventory = readonly (ItemStack | null)[];
export type Hotbar = readonly (ItemStack | null)[];

export const INVENTORY_SIZE = 36;
export const HOTBAR_SIZE = 9;

export function createInventory(): Inventory {
  return Array.from({ length: INVENTORY_SIZE }, () => null);
}

export function createHotbar(): Hotbar {
  return Array.from({ length: HOTBAR_SIZE }, () => null);
}

export function cloneStack(stack: ItemStack | null): ItemStack | null {
  return stack === null ? null : { ...stack };
}

export function addItem(inventory: Inventory, stack: ItemStack): Inventory | null {
  const result = inventory.map(cloneStack);
  const existing = result.find((slot) => slot?.itemId === stack.itemId && slot.durability === stack.durability);
  if (existing) {
    const index = result.indexOf(existing);
    result[index] = { ...existing, quantity: existing.quantity + stack.quantity };
    return result;
  }
  const empty = result.findIndex((slot) => slot === null);
  if (empty < 0) return null;
  result[empty] = { ...stack };
  return result;
}

export function removeItem(inventory: Inventory, slot: number, quantity: number): { inventory: Inventory; item: ItemStack } | null {
  if (!Number.isInteger(slot) || slot < 0 || slot >= inventory.length || !Number.isInteger(quantity) || quantity <= 0) {
    return null;
  }
  const current = inventory[slot];
  if (!current || current.quantity < quantity) return null;
  const removed = { ...current, quantity };
  const result = inventory.map(cloneStack);
  const remaining = result[slot];
  if (!remaining) return null;
  const nextQuantity = remaining.quantity - quantity;
  result[slot] = nextQuantity === 0 ? null : { ...remaining, quantity: nextQuantity };
  return { inventory: result, item: removed };
}
