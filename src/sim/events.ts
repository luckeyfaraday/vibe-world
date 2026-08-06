import type { BlockPos } from "./world/types";
import type { Vec3 } from "./entity/types";
import type { ItemStack } from "./entity/inventory";

export interface TickAdvancedEvent { type: "TickAdvanced"; tick: number }
export interface EntityMovedEvent { type: "EntityMoved"; entityId: number; position: Vec3 }
export interface EntityLookedEvent { type: "EntityLooked"; entityId: number; yaw: number; pitch: number }
export interface BlockBrokenEvent { type: "BlockBroken"; entityId: number; position: BlockPos; blockId: number }
export interface BlockPlacedEvent { type: "BlockPlaced"; entityId: number; position: BlockPos; blockId: number }
export interface ItemUsedEvent { type: "ItemUsed"; entityId: number; slot: number; item: ItemStack }
export interface EntityAttackedEvent { type: "EntityAttacked"; entityId: number; targetId: number; damage: number; targetHp: number }
export interface ItemMovedEvent { type: "ItemMoved"; entityId: number; fromSlot: number; toSlot: number; quantity: number }
export interface CraftedEvent { type: "Crafted"; entityId: number; recipeId: string; quantity: number }
export interface InteractedEvent { type: "Interacted"; entityId: number; targetId: number | null; position: BlockPos | null }
export interface ItemDroppedEvent { type: "ItemDropped"; entityId: number; pickupId: number; item: ItemStack }
export interface RespawnedEvent { type: "Respawned"; entityId: number; position: Vec3 }

export type Event =
  | TickAdvancedEvent
  | EntityMovedEvent
  | EntityLookedEvent
  | BlockBrokenEvent
  | BlockPlacedEvent
  | ItemUsedEvent
  | EntityAttackedEvent
  | ItemMovedEvent
  | CraftedEvent
  | InteractedEvent
  | ItemDroppedEvent
  | RespawnedEvent;
