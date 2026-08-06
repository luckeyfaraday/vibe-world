import type { ItemStack } from "../entity/inventory";
import { DEFAULT_BLOCKS } from "../world/registry";
import type { BlockDef, BlockId, BlockRegistry } from "../world/types";
import { miningSpeedMultiplier, type StaminaSource } from "./survival";
import { canUseTool, isToolBroken, toolDefinition, toolTier, useTool } from "./tools";

export interface BlockDrop {
  readonly itemId: string;
  readonly quantity: number;
}

/** Alpha's drop table supplements BlockDef without changing the orchestrator-owned registry. */
export const BLOCK_DROP_TABLE: Readonly<Record<string, BlockDrop | null>> = Object.freeze({
  air: null,
  stone: { itemId: "cobblestone", quantity: 1 },
  dirt: { itemId: "dirt", quantity: 1 },
  grass: { itemId: "dirt", quantity: 1 },
  sand: { itemId: "sand", quantity: 1 },
  gravel: { itemId: "gravel", quantity: 1 },
  cobblestone: { itemId: "cobblestone", quantity: 1 },
  log_oak: { itemId: "log_oak", quantity: 1 },
  log_pine: { itemId: "log_pine", quantity: 1 },
  log_birch: { itemId: "log_birch", quantity: 1 },
  glass: { itemId: "glass", quantity: 1 },
  coal_ore: { itemId: "coal", quantity: 1 },
  iron_ore: { itemId: "iron_ingot", quantity: 1 },
  copper_ore: { itemId: "copper", quantity: 1 },
  torch: { itemId: "torch", quantity: 1 },
  workbench: { itemId: "workbench", quantity: 1 },
  chest: { itemId: "chest", quantity: 1 },
  water: null,
});

export const BLOCK_DROPS = BLOCK_DROP_TABLE;

export function declaredBlockDrop(block: BlockDef): BlockDrop | null {
  const declared = BLOCK_DROP_TABLE[block.name];
  return declared === undefined ? { itemId: `block:${block.id}`, quantity: 1 } : declared ? { ...declared } : null;
}

export interface MiningResult {
  readonly block: BlockDef;
  readonly requiredTier: number;
  readonly toolTier: number;
  readonly canHarvest: boolean;
  readonly drop: BlockDrop | null;
  readonly durationSeconds: number;
  readonly baseDurationSeconds: number;
  readonly speedMultiplier: number;
  readonly tool: ItemStack | null;
  readonly brokeTool: boolean;
  readonly usedTool: boolean;
}

function blockDefinition(block: BlockDef | BlockId, registry: BlockRegistry): BlockDef {
  return typeof block === "number" ? registry.get(block) : block;
}

function finiteHardness(hardness: number): number {
  return Number.isFinite(hardness) && hardness >= 0 ? hardness : Number.POSITIVE_INFINITY;
}

/**
 * Evaluates one mining use. It only returns a new tool stack; it never changes
 * the caller's inventory or world, so the reducer can apply the result later.
 */
export function mineBlock(
  block: BlockDef | BlockId,
  tool: ItemStack | null = null,
  stamina?: StaminaSource,
  registry: BlockRegistry = DEFAULT_BLOCKS,
): MiningResult {
  const definition = blockDefinition(block, registry);
  const usable = canUseTool(tool);
  const broken = isToolBroken(tool);
  const tier = usable ? toolTier(tool) : broken ? -1 : 0;
  const meetsTier = !broken && tier >= definition.toolTier;
  const declared = meetsTier ? declaredBlockDrop(definition) : null;
  const base = finiteHardness(definition.hardness);
  const definitionSpeed = usable ? toolDefinition(tool!.itemId)?.speed ?? 1 : 1;
  const staminaSpeed = stamina === undefined ? 1 : miningSpeedMultiplier(stamina);
  const speedMultiplier = definitionSpeed * staminaSpeed;
  const durationSeconds = !meetsTier || !Number.isFinite(base)
    ? (!Number.isFinite(base) ? Number.POSITIVE_INFINITY : base * 4 / staminaSpeed)
    : base / speedMultiplier;
  const wear = tool === null ? { tool: null, broke: false, used: false } : useTool(tool);
  return {
    block: definition,
    requiredTier: definition.toolTier,
    toolTier: tier,
    canHarvest: meetsTier && Number.isFinite(base),
    drop: declared,
    durationSeconds,
    baseDurationSeconds: base,
    speedMultiplier,
    tool: wear.tool,
    brokeTool: wear.broke,
    usedTool: wear.used,
  };
}

export const evaluateMining = mineBlock;

export function miningDuration(
  block: BlockDef | BlockId,
  tool: ItemStack | null = null,
  stamina?: StaminaSource,
  registry: BlockRegistry = DEFAULT_BLOCKS,
): number {
  return mineBlock(block, tool, stamina, registry).durationSeconds;
}
