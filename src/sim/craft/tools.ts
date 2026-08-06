import type { ItemStack } from "../entity/inventory";

export type ToolKind = "pickaxe" | "axe" | "shovel" | "sword";

export interface ToolDefinition {
  readonly itemId: string;
  readonly kind: ToolKind;
  /** 0 is a hand; Alpha tools are tiers 1 through 3. */
  readonly tier: number;
  readonly maxDurability: number;
  readonly speed: number;
}

const definitions: readonly ToolDefinition[] = [
  { itemId: "wood_pickaxe", kind: "pickaxe", tier: 1, maxDurability: 59, speed: 2 },
  { itemId: "stone_pickaxe", kind: "pickaxe", tier: 2, maxDurability: 131, speed: 4 },
  { itemId: "iron_pickaxe", kind: "pickaxe", tier: 3, maxDurability: 250, speed: 7 },
  { itemId: "wood_axe", kind: "axe", tier: 1, maxDurability: 59, speed: 2 },
  { itemId: "stone_axe", kind: "axe", tier: 2, maxDurability: 131, speed: 4 },
  { itemId: "iron_axe", kind: "axe", tier: 3, maxDurability: 250, speed: 7 },
  { itemId: "wood_shovel", kind: "shovel", tier: 1, maxDurability: 59, speed: 2 },
  { itemId: "stone_shovel", kind: "shovel", tier: 2, maxDurability: 131, speed: 4 },
  { itemId: "iron_shovel", kind: "shovel", tier: 3, maxDurability: 250, speed: 7 },
  { itemId: "wood_sword", kind: "sword", tier: 1, maxDurability: 59, speed: 1 },
  { itemId: "stone_sword", kind: "sword", tier: 2, maxDurability: 131, speed: 1 },
  { itemId: "iron_sword", kind: "sword", tier: 3, maxDurability: 250, speed: 1 },
];

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = Object.freeze(definitions);
export const TOOLS: readonly ToolDefinition[] = TOOL_DEFINITIONS;

const byId = new Map(TOOL_DEFINITIONS.map((definition) => [definition.itemId, definition]));

export function toolDefinition(itemId: string): ToolDefinition | undefined {
  return byId.get(itemId);
}

export const getToolDefinition = toolDefinition;

export function toolTier(tool: ItemStack | null | undefined): number {
  if (!tool || tool.quantity <= 0 || isToolBroken(tool)) return 0;
  return toolDefinition(tool.itemId)?.tier ?? 0;
}

export function toolMaxDurability(itemId: string): number | null {
  return toolDefinition(itemId)?.maxDurability ?? null;
}

export function createTool(itemId: string): ItemStack {
  const definition = toolDefinition(itemId);
  if (!definition) throw new RangeError(`unknown tool ${itemId}`);
  return { itemId, quantity: 1, durability: definition.maxDurability };
}

export function isTool(tool: ItemStack | null | undefined): tool is ItemStack {
  return tool !== null && tool !== undefined && toolDefinition(tool.itemId) !== undefined;
}

export function isToolBroken(tool: ItemStack | null | undefined): boolean {
  return isTool(tool) && tool.durability !== undefined && tool.durability <= 0;
}

export interface ToolUseResult {
  readonly tool: ItemStack | null;
  readonly broke: boolean;
  readonly used: boolean;
}

/** Uses one durability point without mutating the supplied stack. */
export function useTool(tool: ItemStack | null | undefined): ToolUseResult {
  if (!tool || !isTool(tool) || tool.quantity <= 0 || isToolBroken(tool)) {
    return { tool: tool ? { ...tool } : null, broke: false, used: false };
  }
  const current = tool.durability ?? toolDefinition(tool.itemId)!.maxDurability;
  if (current <= 1) return { tool: null, broke: true, used: true };
  return { tool: { ...tool, durability: current - 1 }, broke: false, used: true };
}

export const decrementDurability = useTool;

/** A broken or missing tool cannot satisfy an interaction. */
export function canUseTool(tool: ItemStack | null | undefined): boolean {
  return Boolean(tool && isTool(tool) && !isToolBroken(tool));
}
