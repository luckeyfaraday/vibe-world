import { describe, expect, it } from "vitest";
import { applyCommand, isCommand, type Command } from "../../src/sim/command";
import { createEntity, createSimulationWorld, hydrateSimulationWorld, serializeSimulationWorld, type SimulationWorld } from "../../src/sim/entity";
import { createTickLoop, advanceTickLoop } from "../../src/sim/tick";
import { seedEntityIdCounter } from "../../src/sim/rng";
import type { BlockEdit, BlockId, World } from "../../src/sim/world/types";

class TestWorld implements World {
  readonly seed: number;
  readonly blocks = new Map<string, BlockId>();
  readonly edits: BlockEdit[] = [];
  private currentTick = 0;

  constructor(seed: number) {
    this.seed = seed >>> 0;
  }

  get tick(): number {
    return this.currentTick;
  }

  setTick(tick: number): void {
    this.currentTick = tick;
  }

  getBlock(x: number, y: number, z: number): BlockId {
    return this.blocks.get(`${x},${y},${z}`) ?? 0;
  }

  getLight(): number {
    return 0;
  }

  isSolid(x: number, y: number, z: number): boolean {
    return this.getBlock(x, y, z) !== 0;
  }

  isLoaded(): boolean {
    return true;
  }

  setBlock(x: number, y: number, z: number, id: BlockId): BlockId | null {
    const key = `${x},${y},${z}`;
    const previous = this.getBlock(x, y, z);
    if (previous !== id) {
      this.blocks.set(key, id);
      this.edits.push({ x, y, z, id, tick: this.currentTick });
    }
    return previous;
  }
}

function makeWorld(seed: number, playerId?: number): { world: SimulationWorld; terrain: TestWorld } {
  const terrain = new TestWorld(seed);
  terrain.blocks.set("1,2,3", 1);
  const hostile = createEntity(0xdeadbeef, "hostile", { x: 5, y: 3, z: 4 });
  const world = createSimulationWorld(terrain, seed, {
    ...(playerId === undefined ? {} : { playerId }),
    spawnPoint: { x: 2, y: 3, z: 4 },
    entities: [hostile],
  });
  return { world, terrain };
}

function commandsFor(world: SimulationWorld): readonly Command[] {
  const playerId = world.entities.find((entity) => entity.kind === "player")!.id;
  const hostileId = world.entities.find((entity) => entity.kind === "hostile")!.id;
  return [
    { type: "Move", entityId: playerId, direction: { x: 1, y: 0, z: 0 }, sprint: false },
    { type: "Look", entityId: playerId, yaw: 0.5, pitch: 0.2 },
    { type: "BreakBlock", entityId: playerId, position: { x: 1, y: 2, z: 3 }, toolSlot: null },
    { type: "PlaceBlock", entityId: playerId, position: { x: 1, y: 2, z: 3 }, blockId: 2 },
    { type: "Craft", entityId: playerId, recipeId: "food", quantity: 2 },
    { type: "UseItem", entityId: playerId, slot: 1 },
    { type: "Attack", entityId: playerId, targetId: hostileId },
    { type: "MoveItem", entityId: playerId, fromSlot: 0, toSlot: 2, quantity: null },
    { type: "Interact", entityId: playerId, targetId: null, position: { x: 1, y: 2, z: 3 } },
    { type: "DropItem", entityId: playerId, slot: 2, quantity: 1 },
    { type: "Respawn", entityId: playerId },
  ];
}

function stateHash(world: SimulationWorld, terrain: TestWorld): string {
  const text = JSON.stringify({ save: serializeSimulationWorld(world), blocks: [...terrain.blocks.entries()] });
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function runCommandSequence(world: SimulationWorld, commands: readonly Command[]): void {
  let loop = createTickLoop(world.tick);
  for (const command of commands) {
    const result = advanceTickLoop(world, loop, 0.05, [command]);
    loop = result.loop;
  }
}

describe("simulation spine", () => {
  it("round-trips every public command through JSON unchanged", () => {
    const { world } = makeWorld(9);
    for (const command of commandsFor(world)) {
      expect(JSON.parse(JSON.stringify(command))).toEqual(command);
    }
    expect(JSON.parse(JSON.stringify({ type: "Tick" }))).toEqual({ type: "Tick" });
  });

  it("validates every command field instead of accepting a tag-only object", () => {
    expect(isCommand({ type: "Move" })).toBe(false);
    expect(isCommand({ type: "Look", entityId: 1, yaw: Number.NaN, pitch: 0 })).toBe(false);
    expect(isCommand({ type: "Move", entityId: 1, direction: { x: 0, y: 0, z: 0 }, sprint: false })).toBe(true);
  });

  it("is byte-deterministic from a seed and command sequence", () => {
    const first = makeWorld(12345);
    const second = makeWorld(12345);
    const commands = commandsFor(first.world);
    runCommandSequence(first.world, commands);
    runCommandSequence(second.world, commandsFor(second.world));
    expect(stateHash(first.world, first.terrain)).toBe(stateHash(second.world, second.terrain));
    expect(JSON.stringify(first.world.entities)).toBe(JSON.stringify(second.world.entities));
  });

  it("restores terrain and entities from parsed JSON, then continues simulating", () => {
    const original = makeWorld(77);
    const playerId = original.world.entities.find((entity) => entity.kind === "player")!.id;
    applyCommand(original.world, { type: "Tick" }, 1);
    applyCommand(original.world, { type: "PlaceBlock", entityId: playerId, position: { x: 8, y: 8, z: 8 }, blockId: 3 }, 1);
    const parsed = JSON.parse(JSON.stringify(original.world));
    const restoredTerrain = new TestWorld(77);
    const restored = hydrateSimulationWorld(restoredTerrain, parsed);
    expect(restoredTerrain.getBlock(8, 8, 8)).toBe(3);
    expect(restored.entities.map((entity) => entity.id)).toEqual(original.world.entities.map((entity) => entity.id));
    applyCommand(restored, { type: "Craft", entityId: playerId, recipeId: "stone", quantity: 1 }, 1);
    const beforeDrop = new Set(restored.entities.map((entity) => entity.id));
    applyCommand(restored, { type: "DropItem", entityId: playerId, slot: 0, quantity: 1 }, 1);
    const pickup = restored.entities.find((entity) => entity.kind === "pickup");
    expect(pickup).toBeDefined();
    expect(beforeDrop.has(pickup!.id)).toBe(false);
    expect(restored.entityIdCounter).not.toBe(pickup!.id);
  });

  it("skips a custom player ID and all reserved IDs when allocating pickups", () => {
    const playerId = seedEntityIdCounter(0);
    const { world } = makeWorld(0, playerId);
    expect(world.entityIdCounter).not.toBe(playerId);
    applyCommand(world, { type: "Craft", entityId: playerId, recipeId: "stone", quantity: 1 }, 0);
    applyCommand(world, { type: "DropItem", entityId: playerId, slot: 0, quantity: 1 }, 0);
    const pickup = world.entities.find((entity) => entity.kind === "pickup")!;
    expect(pickup.id).not.toBe(playerId);
    expect(new Set(world.entities.map((entity) => entity.id)).size).toBe(world.entities.length);
  });

  it("rejects invalid and unknown commands without changing serialized state", () => {
    const { world } = makeWorld(1);
    const before = JSON.stringify(serializeSimulationWorld(world));
    expect(() => applyCommand(world, { type: "Teleport" }, 1)).toThrow(/Unknown command/);
    expect(JSON.stringify(serializeSimulationWorld(world))).toBe(before);
    expect(() => applyCommand(world, { type: "Move" }, 1)).toThrow(/Malformed command/);
    expect(JSON.stringify(serializeSimulationWorld(world))).toBe(before);
    expect(() => applyCommand(world, { type: "Move", entityId: 999, direction: { x: 1, y: 0, z: 0 }, sprint: false }, 0)).toThrow(/Unknown entity/);
    expect(JSON.stringify(serializeSimulationWorld(world))).toBe(before);
  });

  it("does not replay a Tick at the same logical time", () => {
    const { world } = makeWorld(2);
    applyCommand(world, { type: "Tick" }, 1);
    const afterFirst = JSON.stringify(serializeSimulationWorld(world));
    expect(() => applyCommand(world, { type: "Tick" }, 1)).toThrow(/strictly/);
    expect(JSON.stringify(serializeSimulationWorld(world))).toBe(afterFirst);
  });

  it("keeps state mutation behind the reducer boundary and models the required slots", () => {
    const { world } = makeWorld(2);
    const player = world.entities.find((entity) => entity.kind === "player")!;
    expect("setBlock" in world.terrain).toBe(false);
    expect(world.entities).toHaveLength(2);
    expect(player.inventory).toHaveLength(36);
    expect(player.hotbar).toHaveLength(9);
    expect(Object.keys(player.equipment)).toHaveLength(7);
    expect(player.stats).toMatchObject({ hp: 100, stamina: 100, food: 100, level: 1, xp: 0 });
    expect(Object.keys(player.stats.attributes)).toEqual(["strength", "agility", "vitality", "intelligence", "luck"]);
  });

  it("accumulates caller-provided real time at 20 Hz without reading a clock", () => {
    const { world } = makeWorld(2);
    const first = advanceTickLoop(world, createTickLoop(), 0.075);
    expect(first.steps).toBe(1);
    expect(first.loop.accumulatorSeconds).toBeCloseTo(0.025);
    const second = advanceTickLoop(world, first.loop, 0.025);
    expect(second.steps).toBe(1);
    expect(world.tick).toBe(2);
  });
});
