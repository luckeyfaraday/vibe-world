import type { BlockPos } from "../world/types";
import type { Vec3 } from "../entity/types";

export interface MoveCommand {
  type: "Move";
  entityId: number;
  direction: Vec3;
  sprint: boolean;
}

export interface LookCommand {
  type: "Look";
  entityId: number;
  yaw: number;
  pitch: number;
}

export interface BreakBlockCommand {
  type: "BreakBlock";
  entityId: number;
  position: BlockPos;
  toolSlot: number | null;
}

export interface PlaceBlockCommand {
  type: "PlaceBlock";
  entityId: number;
  position: BlockPos;
  blockId: number;
}

export interface UseItemCommand {
  type: "UseItem";
  entityId: number;
  slot: number;
}

export interface AttackCommand {
  type: "Attack";
  entityId: number;
  targetId: number;
}

export interface MoveItemCommand {
  type: "MoveItem";
  entityId: number;
  fromSlot: number;
  toSlot: number;
  quantity: number | null;
}

export interface CraftCommand {
  type: "Craft";
  entityId: number;
  recipeId: string;
  quantity: number;
}

export interface InteractCommand {
  type: "Interact";
  entityId: number;
  targetId: number | null;
  position: BlockPos | null;
}

export interface DropItemCommand {
  type: "DropItem";
  entityId: number;
  slot: number;
  quantity: number;
}

export interface RespawnCommand {
  type: "Respawn";
  entityId: number;
}

/** Internal clock command used by the fixed-step driver. It is still plain data. */
export interface TickCommand {
  type: "Tick";
}

export type Command =
  | MoveCommand
  | LookCommand
  | BreakBlockCommand
  | PlaceBlockCommand
  | UseItemCommand
  | AttackCommand
  | MoveItemCommand
  | CraftCommand
  | InteractCommand
  | DropItemCommand
  | RespawnCommand
  | TickCommand;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isU32(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isSlot(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < 36;
}

function isVec3(value: unknown): value is Vec3 {
  if (!isPlainObject(value)) return false;
  return isFiniteNumber(value.x) && isFiniteNumber(value.y) && isFiniteNumber(value.z);
}

function isBlockPos(value: unknown): value is BlockPos {
  if (!isPlainObject(value)) return false;
  return Number.isSafeInteger(value.x) && Number.isSafeInteger(value.y) && Number.isSafeInteger(value.z);
}

function isNullableBlockPos(value: unknown): value is BlockPos | null {
  return value === null || isBlockPos(value);
}

function isNullableU32(value: unknown): value is number | null {
  return value === null || isU32(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

export function isCommand(value: unknown): value is Command {
  if (!isPlainObject(value) || typeof value.type !== "string") return false;
  switch (value.type) {
    case "Move":
      return hasOnlyKeys(value, ["type", "entityId", "direction", "sprint"])
        && isU32(value.entityId) && isVec3(value.direction) && typeof value.sprint === "boolean";
    case "Look":
      return hasOnlyKeys(value, ["type", "entityId", "yaw", "pitch"])
        && isU32(value.entityId) && isFiniteNumber(value.yaw) && isFiniteNumber(value.pitch);
    case "BreakBlock":
      return hasOnlyKeys(value, ["type", "entityId", "position", "toolSlot"])
        && isU32(value.entityId) && isBlockPos(value.position)
        && (value.toolSlot === null || isSlot(value.toolSlot));
    case "PlaceBlock":
      return hasOnlyKeys(value, ["type", "entityId", "position", "blockId"])
        && isU32(value.entityId) && isBlockPos(value.position)
        && typeof value.blockId === "number" && Number.isSafeInteger(value.blockId)
        && value.blockId >= 0 && value.blockId <= 0xffff;
    case "UseItem":
      return hasOnlyKeys(value, ["type", "entityId", "slot"])
        && isU32(value.entityId) && isSlot(value.slot);
    case "Attack":
      return hasOnlyKeys(value, ["type", "entityId", "targetId"])
        && isU32(value.entityId) && isU32(value.targetId);
    case "MoveItem":
      return hasOnlyKeys(value, ["type", "entityId", "fromSlot", "toSlot", "quantity"])
        && isU32(value.entityId)
        && isSlot(value.fromSlot) && isSlot(value.toSlot)
        && (value.quantity === null || isPositiveInteger(value.quantity));
    case "Craft":
      return hasOnlyKeys(value, ["type", "entityId", "recipeId", "quantity"])
        && isU32(value.entityId) && typeof value.recipeId === "string" && value.recipeId.length > 0
        && isPositiveInteger(value.quantity);
    case "Interact":
      return hasOnlyKeys(value, ["type", "entityId", "targetId", "position"])
        && isU32(value.entityId) && isNullableU32(value.targetId) && isNullableBlockPos(value.position);
    case "DropItem":
      return hasOnlyKeys(value, ["type", "entityId", "slot", "quantity"])
        && isU32(value.entityId) && isSlot(value.slot)
        && isPositiveInteger(value.quantity);
    case "Respawn":
      return hasOnlyKeys(value, ["type", "entityId"]) && isU32(value.entityId);
    case "Tick":
      return hasOnlyKeys(value, ["type"]);
    default:
      return false;
  }
}
