import type { Equipment } from "./equipment";
import type { Hotbar, Inventory } from "./inventory";
import type { Stats } from "./stats";

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export type EntityKind = "player" | "hostile" | "pickup";

export interface Entity {
  readonly id: number;
  readonly kind: EntityKind;
  readonly position: Vec3;
  readonly rotation: { readonly yaw: number; readonly pitch: number };
  readonly stats: Stats;
  readonly inventory: Inventory;
  readonly hotbar: Hotbar;
  readonly equipment: Equipment;
  readonly selectedHotbarSlot: number;
  readonly alive: boolean;
}

export function copyVec3(value: Vec3): Vec3 {
  return { x: value.x, y: value.y, z: value.z };
}
