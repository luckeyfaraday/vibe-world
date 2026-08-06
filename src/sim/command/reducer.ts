import { AIR, type BlockPos, type World } from "../world/types";
import { nextEntityId, randomInt } from "../rng";
import { addItem, cloneStack, removeItem, type Inventory, type ItemStack } from "../entity/inventory";
import { clampStats, resetStats } from "../entity/stats";
import type { Entity, Vec3 } from "../entity/types";
import { createEntity, getEntity, type SimulationWorld } from "../entity/world-state";
import type { Event } from "../events";
import { isCommand, type Command } from "./types";

type DeepMutable<T> = T extends readonly (infer Item)[]
  ? DeepMutable<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]: DeepMutable<T[Key]> }
    : T;

type MutableEntity = DeepMutable<Entity>;
type MutableWorld = DeepMutable<SimulationWorld> & { __mutableTerrain: World };

function internalWorld(world: SimulationWorld): MutableWorld {
  return world as unknown as MutableWorld;
}

function rejectUnknown(command: unknown): never {
  const type = command && typeof command === "object" && "type" in command
    ? (command as { type?: unknown }).type
    : undefined;
  throw new Error(`Unknown command: ${String(type)}`);
}

function validateCommand(command: unknown): Command {
  if (isCommand(command)) return command;
  const type = command && typeof command === "object" && "type" in command
    ? (command as { type?: unknown }).type
    : undefined;
  const known = ["Move", "Look", "BreakBlock", "PlaceBlock", "UseItem", "Attack", "MoveItem", "Craft", "Interact", "DropItem", "Respawn", "Tick"];
  if (typeof type === "string" && known.includes(type)) throw new Error(`Malformed command: ${type}`);
  return rejectUnknown(command);
}

function requireTick(tick: number): void {
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError("simulation ticks must be non-negative safe integers");
}

function requireEntity(world: MutableWorld, id: number): MutableEntity {
  const entity = getEntity(world as unknown as SimulationWorld, id);
  if (!entity) throw new Error(`Unknown entity: ${id}`);
  return entity as unknown as MutableEntity;
}

function requireAlive(entity: MutableEntity): void {
  if (!entity.alive) throw new Error(`Entity ${entity.id} is not alive`);
}

function requireGameplayTick(world: MutableWorld, tick: number): void {
  requireTick(tick);
  if (tick !== world.tick) throw new RangeError("gameplay commands must use the current simulation tick");
}

function blockPosition(position: BlockPos): BlockPos {
  return { x: position.x, y: position.y, z: position.z };
}

function normalizedDirection(direction: Vec3): Vec3 {
  const length = Math.hypot(direction.x, direction.y, direction.z);
  return length === 0
    ? { x: 0, y: 0, z: 0 }
    : { x: direction.x / length, y: direction.y / length, z: direction.z / length };
}

function inventoryWithItem(inventory: Inventory, stack: ItemStack): Inventory | null {
  return addItem(inventory, stack);
}

function applyTick(world: MutableWorld, tick: number): Event[] {
  requireTick(tick);
  if (tick <= world.tick) throw new RangeError("Tick must advance strictly");

  // The terrain implementation journals edits with its own current tick. Set it
  // before publishing the new simulation tick so a throwing setter cannot leave
  // the simulation tick advanced by a rejected command.
  const terrain = world.__mutableTerrain as World & { setTick?: (nextTick: number) => void };
  terrain.setTick?.(tick);
  world.tick = tick;
  for (const entity of world.entities) {
    if (!entity.alive) continue;
    entity.stats.stamina = Math.min(entity.stats.maxStamina, entity.stats.stamina + 1);
    if (tick % 20 === 0) entity.stats.food = Math.max(0, entity.stats.food - 1);
    entity.stats = clampStats(entity.stats);
  }
  return [{ type: "TickAdvanced", tick }];
}

function applyMove(world: MutableWorld, command: Extract<Command, { type: "Move" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  requireAlive(entity);
  const direction = normalizedDirection(command.direction);
  const sprinting = command.sprint && entity.stats.stamina > 0;
  const speed = sprinting ? 6 : 4;
  entity.position.x += direction.x * speed / 20;
  entity.position.y += direction.y * speed / 20;
  entity.position.z += direction.z * speed / 20;
  if (sprinting) entity.stats.stamina = Math.max(0, entity.stats.stamina - 1);
  return [{ type: "EntityMoved", entityId: entity.id, position: { ...entity.position } }];
}

function applyLook(world: MutableWorld, command: Extract<Command, { type: "Look" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  requireAlive(entity);
  entity.rotation.yaw = command.yaw;
  entity.rotation.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, command.pitch));
  return [{ type: "EntityLooked", entityId: entity.id, yaw: entity.rotation.yaw, pitch: entity.rotation.pitch }];
}

function applyBreakBlock(world: MutableWorld, command: Extract<Command, { type: "BreakBlock" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  requireAlive(entity);
  const position = blockPosition(command.position);
  const blockId = world.__mutableTerrain.getBlock(position.x, position.y, position.z);
  if (blockId === AIR) return [];
  const nextInventory = inventoryWithItem(entity.inventory, { itemId: `block:${blockId}`, quantity: 1 });
  if (nextInventory === null) return [];
  const previous = world.__mutableTerrain.setBlock(position.x, position.y, position.z, AIR);
  if (previous === null) return [];
  entity.inventory = nextInventory as MutableEntity["inventory"];
  return [{ type: "BlockBroken", entityId: entity.id, position, blockId }];
}

function applyPlaceBlock(world: MutableWorld, command: Extract<Command, { type: "PlaceBlock" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  requireAlive(entity);
  const position = blockPosition(command.position);
  if (world.__mutableTerrain.getBlock(position.x, position.y, position.z) !== AIR) return [];
  const previous = world.__mutableTerrain.setBlock(position.x, position.y, position.z, command.blockId);
  if (previous === null) return [];
  return [{ type: "BlockPlaced", entityId: entity.id, position, blockId: command.blockId }];
}

function applyUseItem(world: MutableWorld, command: Extract<Command, { type: "UseItem" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  requireAlive(entity);
  const removed = removeItem(entity.inventory, command.slot, 1);
  if (!removed) return [];
  entity.inventory = removed.inventory as MutableEntity["inventory"];
  if (removed.item.itemId === "food" || removed.item.itemId.startsWith("food:")) {
    entity.stats.food = Math.min(entity.stats.maxFood, entity.stats.food + 20);
  }
  return [{ type: "ItemUsed", entityId: entity.id, slot: command.slot, item: removed.item }];
}

function applyAttack(world: MutableWorld, command: Extract<Command, { type: "Attack" }>): Event[] {
  const attacker = requireEntity(world, command.entityId);
  const target = requireEntity(world, command.targetId);
  requireAlive(attacker);
  requireAlive(target);
  const damageSample = randomInt(world.rng, 2, 5);
  world.rng = damageSample.rng;
  target.stats.hp = Math.max(0, target.stats.hp - damageSample.value);
  target.alive = target.stats.hp > 0;
  return [{ type: "EntityAttacked", entityId: attacker.id, targetId: target.id, damage: damageSample.value, targetHp: target.stats.hp }];
}

function applyMoveItem(world: MutableWorld, command: Extract<Command, { type: "MoveItem" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  requireAlive(entity);
  const source = entity.inventory[command.fromSlot];
  if (!source) return [];
  const quantity = command.quantity ?? source.quantity;
  const moved = removeItem(entity.inventory, command.fromSlot, quantity);
  if (!moved) return [];
  const next = moved.inventory.map(cloneStack);
  const destination = next[command.toSlot] ?? null;
  if (destination !== null && (destination.itemId !== moved.item.itemId || destination.durability !== moved.item.durability)) return [];
  next[command.toSlot] = destination === null
    ? cloneStack(moved.item)
    : { ...destination, quantity: destination.quantity + moved.item.quantity };
  entity.inventory = next as MutableEntity["inventory"];
  return [{ type: "ItemMoved", entityId: entity.id, fromSlot: command.fromSlot, toSlot: command.toSlot, quantity: moved.item.quantity }];
}

function applyCraft(world: MutableWorld, command: Extract<Command, { type: "Craft" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  requireAlive(entity);
  const output: ItemStack = { itemId: command.recipeId, quantity: command.quantity };
  const nextInventory = inventoryWithItem(entity.inventory, output);
  if (!nextInventory) return [];
  entity.inventory = nextInventory as MutableEntity["inventory"];
  return [{ type: "Crafted", entityId: entity.id, recipeId: command.recipeId, quantity: command.quantity }];
}

function applyInteract(world: MutableWorld, command: Extract<Command, { type: "Interact" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  requireAlive(entity);
  return [{
    type: "Interacted",
    entityId: entity.id,
    targetId: command.targetId,
    position: command.position === null ? null : blockPosition(command.position),
  }];
}

function nextFreeEntityId(world: MutableWorld): { id: number; counter: number } {
  const reserved = new Set<number>(world.reservedEntityIds);
  for (const entity of world.entities) reserved.add(entity.id);
  let candidate = (world.entityIdCounter >>> 0) || 1;
  for (let attempts = 0; attempts <= 0xffff_ffff; attempts += 1) {
    if (!reserved.has(candidate)) {
      const next = nextEntityId(candidate);
      return { id: candidate, counter: next.counter };
    }
    candidate = nextEntityId(candidate).counter;
  }
  throw new RangeError("no free u32 entity IDs remain");
}

function applyDropItem(world: MutableWorld, command: Extract<Command, { type: "DropItem" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  requireAlive(entity);
  const removed = removeItem(entity.inventory, command.slot, command.quantity);
  if (!removed) return [];
  const allocation = nextFreeEntityId(world);
  const pickup = createEntity(allocation.id, "pickup", entity.position) as MutableEntity;
  pickup.inventory[0] = removed.item;
  entity.inventory = removed.inventory as MutableEntity["inventory"];
  world.entityIdCounter = allocation.counter;
  world.reservedEntityIds.push(allocation.id);
  world.entities.push(pickup);
  return [{ type: "ItemDropped", entityId: entity.id, pickupId: pickup.id, item: removed.item }];
}

function applyRespawn(world: MutableWorld, command: Extract<Command, { type: "Respawn" }>): Event[] {
  const entity = requireEntity(world, command.entityId);
  entity.position = { ...world.spawnPoint };
  entity.alive = true;
  entity.stats = resetStats(entity.stats);
  return [{ type: "Respawned", entityId: entity.id, position: { ...entity.position } }];
}

function validatePreconditions(world: MutableWorld, command: Command): void {
  switch (command.type) {
    case "Move":
    case "Look":
    case "BreakBlock":
    case "PlaceBlock":
    case "UseItem":
    case "MoveItem":
    case "Craft":
    case "DropItem": {
      const entity = requireEntity(world, command.entityId);
      requireAlive(entity);
      return;
    }
    case "Attack": {
      const attacker = requireEntity(world, command.entityId);
      const target = requireEntity(world, command.targetId);
      requireAlive(attacker);
      requireAlive(target);
      return;
    }
    case "Interact": {
      const entity = requireEntity(world, command.entityId);
      requireAlive(entity);
      if (command.targetId !== null) requireEntity(world, command.targetId);
      return;
    }
    case "Respawn":
      requireEntity(world, command.entityId);
      return;
    case "Tick":
      return;
    default:
      return rejectUnknown(command);
  }
}

/** The sole reducer entry point for world, entity, inventory, equipment and stat mutations. */
export function applyCommand(world: SimulationWorld, command: unknown, tick: number): Event[] {
  const validCommand = validateCommand(command);
  const mutable = internalWorld(world);

  // Every rejection path above this line is read-only. In particular, do not
  // advance world/terrain time until both shape and gameplay preconditions pass.
  if (validCommand.type === "Tick") {
    requireTick(tick);
    if (tick <= mutable.tick) throw new RangeError("Tick must advance strictly");
  } else {
    requireGameplayTick(mutable, tick);
    validatePreconditions(mutable, validCommand);
  }

  switch (validCommand.type) {
    case "Tick": return applyTick(mutable, tick);
    case "Move": return applyMove(mutable, validCommand);
    case "Look": return applyLook(mutable, validCommand);
    case "BreakBlock": return applyBreakBlock(mutable, validCommand);
    case "PlaceBlock": return applyPlaceBlock(mutable, validCommand);
    case "UseItem": return applyUseItem(mutable, validCommand);
    case "Attack": return applyAttack(mutable, validCommand);
    case "MoveItem": return applyMoveItem(mutable, validCommand);
    case "Craft": return applyCraft(mutable, validCommand);
    case "Interact": return applyInteract(mutable, validCommand);
    case "DropItem": return applyDropItem(mutable, validCommand);
    case "Respawn": return applyRespawn(mutable, validCommand);
    default: return rejectUnknown(validCommand);
  }
}
