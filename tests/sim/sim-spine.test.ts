import { describe, expect, it } from "vitest";
import { applyCommand, isCommand, type Command } from "../../src/sim/command";
import { createEntity, createSimulationWorld, hydrateSimulationWorld, serializeSimulationWorld, type SimulationWorld } from "../../src/sim/entity";
import * as worldStateModule from "../../src/sim/entity/world-state";
import * as sim from "../../src/sim";
import { createTickLoop, advanceTickLoop } from "../../src/sim/tick";
import type { Entity } from "../../src/sim/entity/types";
import type { BlockEdit, BlockId, World } from "../../src/sim/world/types";
import { PaletteSubChunk } from "../../src/sim/world/palette";
import { VoxelWorld } from "../../src/sim/world/world";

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

  snapshotBlocks(): readonly { readonly x: number; readonly y: number; readonly z: number; readonly id: number }[] {
    return [...this.blocks].map(([key, id]) => {
      const [x, y, z] = key.split(",").map(Number);
      return { x: x!, y: y!, z: z!, id };
    });
  }
}

function makeWorld(seed: number, playerId?: number, suppliedEntities?: readonly Entity[]): { world: SimulationWorld; terrain: TestWorld } {
  const terrain = new TestWorld(seed);
  terrain.blocks.set("1,2,3", 1);
  const hostile = suppliedEntities?.[0] ?? createEntity(0xdeadbeef, "hostile", { x: 5, y: 3, z: 4 });
  const world = createSimulationWorld(terrain, seed, {
    ...(playerId === undefined ? {} : { playerId }),
    spawnPoint: { x: 2, y: 3, z: 4 },
    entities: [hostile, ...(suppliedEntities?.slice(1) ?? [])],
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

function stateHash(world: SimulationWorld): string {
  const text = JSON.stringify(serializeSimulationWorld(world));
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
    expect(stateHash(first.world)).toBe(stateHash(second.world));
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
    expect(restored.terrain.getBlock(8, 8, 8)).toBe(3);
    expect(restoredTerrain.getBlock(8, 8, 8)).toBe(0);
    expect(restored.entities.map((entity) => entity.id)).toEqual(original.world.entities.map((entity) => entity.id));
    applyCommand(restored, { type: "Craft", entityId: playerId, recipeId: "stone", quantity: 1 }, 1);
    const beforeDrop = new Set(restored.entities.map((entity) => entity.id));
    applyCommand(restored, { type: "DropItem", entityId: playerId, slot: 0, quantity: 1 }, 1);
    const pickup = restored.entities.find((entity) => entity.kind === "pickup");
    expect(pickup).toBeDefined();
    expect(beforeDrop.has(pickup!.id)).toBe(false);
    expect(restored.entityIdCounter).not.toBe(pickup!.id);
  });

  it("skips the seed-0 player collision and every reserved ID", () => {
    const playerId = 0x9e3779ba;
    const { world } = makeWorld(0, playerId);
    expect(world.entityIdCounter).not.toBe(playerId);
    const issued: number[] = [];
    for (let index = 0; index < 3; index += 1) {
      applyCommand(world, { type: "Craft", entityId: playerId, recipeId: `stone:${index}`, quantity: 1 }, 0);
      applyCommand(world, { type: "DropItem", entityId: playerId, slot: 0, quantity: 1 }, 0);
      issued.push(world.entities[world.entities.length - 1]!.id);
    }
    expect(new Set(issued).size).toBe(issued.length);
    expect(issued).not.toContain(playerId);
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

  it("keeps every rejected command byte-identical, including dead-entity and bad-tick paths", () => {
    const dead = createEntity(0xcafebabe, "hostile");
    Object.assign(dead, { alive: false });
    const { world } = makeWorld(1, undefined, [dead]);
    const playerId = world.entities.find((entity) => entity.kind === "player")!.id;
    const rejected: readonly [unknown, number][] = [
      [{ type: "Teleport" }, 1],
      [{ type: "Move" }, 1],
      [{ type: "Move", entityId: 0xffffffff, direction: { x: 1, y: 0, z: 0 }, sprint: false }, 0],
      [{ type: "Move", entityId: dead.id, direction: { x: 1, y: 0, z: 0 }, sprint: false }, 0],
      [{ type: "Move", entityId: playerId, direction: { x: Number.NaN, y: 0, z: 0 }, sprint: false }, 0],
      [{ type: "Tick" }, 0],
    ];
    for (const [command, tick] of rejected) {
      const before = stateHash(world);
      expect(() => applyCommand(world, command, tick)).toThrow();
      expect(stateHash(world)).toBe(before);
    }
  });

  it("exposes no live mutable simulation graph or terrain mutator", () => {
    const { world } = makeWorld(2);
    const entity = world.entities[0]!;
    expect(Object.isFrozen(world)).toBe(true);
    expect(Object.isFrozen(world.entities)).toBe(true);
    expect(Object.isFrozen(entity)).toBe(true);
    expect(Object.isFrozen(entity.position)).toBe(true);
    expect(Object.isFrozen(entity.inventory)).toBe(true);
    expect(Object.isFrozen(entity.stats)).toBe(true);
    expect("setBlock" in world.terrain).toBe(false);
    expect(Object.getOwnPropertyNames(world)).not.toContain("__mutableState");
    expect(Object.keys(worldStateModule)).not.toEqual(expect.arrayContaining(["getMutableWorld", "recordTerrainEdit", "recordTerrainTick"]));
    expect(Object.getOwnPropertyNames(Object.getPrototypeOf(world.terrain))).not.toEqual(expect.arrayContaining(["setBlock", "setTick", "loadChunk", "unloadChunk"]));
    expect(Object.keys(sim).filter((key) => ["setTick", "loadChunk", "unloadChunk", "setBlock", "fill", "setLight"].includes(key))).toEqual([]);
    expect(() => {
      (entity.position as { x: number }).x = 99;
    }).toThrow(TypeError);
  });

  it("continues identically after a JSON DTO round-trip", () => {
    const original = makeWorld(77);
    const playerId = original.world.entities.find((entity) => entity.kind === "player")!.id;
    applyCommand(original.world, { type: "Tick" }, 1);
    applyCommand(original.world, { type: "PlaceBlock", entityId: playerId, position: { x: 8, y: 8, z: 8 }, blockId: 3 }, 1);

    const parsed = JSON.parse(JSON.stringify(serializeSimulationWorld(original.world)));
    const restoredTerrain = new TestWorld(77);
    const restored = hydrateSimulationWorld(restoredTerrain, parsed);
    const commands: readonly Command[] = [
      { type: "Move", entityId: playerId, direction: { x: 1, y: 0, z: 0 }, sprint: false },
      { type: "Craft", entityId: playerId, recipeId: "stone", quantity: 1 },
      { type: "DropItem", entityId: playerId, slot: 0, quantity: 1 },
    ];
    for (const command of commands) {
      const expected = applyCommand(original.world, command, 1);
      const actual = applyCommand(restored, command, 1);
      expect(actual).toEqual(expected);
      expect(stateHash(restored)).toBe(stateHash(original.world));
    }
  });

  it("round-trips a streamed VoxelWorld without synthetic journal timestamps", () => {
    const sourceTerrain = new VoxelWorld(88);
    const sourceChunk = new PaletteSubChunk();
    sourceChunk.set(10, 11, 12, 5);
    sourceChunk.setLight(2, 3, 4, 0x1234);
    sourceTerrain.loadChunk({ cx: 0, cy: 0, cz: 0 }, sourceChunk);
    const original = createSimulationWorld(sourceTerrain, 88, { playerId: 41 });
    applyCommand(original, { type: "Tick" }, 3);
    applyCommand(original, { type: "PlaceBlock", entityId: 41, position: { x: 4, y: 5, z: 6 }, blockId: 7 }, 3);

    const dto = JSON.parse(JSON.stringify(serializeSimulationWorld(original)));
    const restoredTerrain = new VoxelWorld(88);
    const restored = hydrateSimulationWorld(restoredTerrain, dto);
    expect(restored.terrain.isLoaded(4, 5, 6)).toBe(true);
    expect(restored.terrain.getBlock(4, 5, 6)).toBe(7);
    expect(restored.terrain.getBlock(10, 11, 12)).toBe(5);
    expect(restored.terrain.getLight(2, 3, 4)).toBe(0x1234);
    expect(restoredTerrain.isLoaded(4, 5, 6)).toBe(false);
    expect(restoredTerrain.edits).toEqual([]);
    expect(JSON.stringify(serializeSimulationWorld(restored))).toBe(JSON.stringify(dto));

    const next = { type: "PlaceBlock" as const, entityId: 41, position: { x: 7, y: 8, z: 9 }, blockId: 8 };
    expect(applyCommand(restored, next, 3)).toEqual(applyCommand(original, next, 3));
    expect(restored.terrain.getBlock(7, 8, 9)).toBe(8);
  });

  it("keeps an edited chunk restorable after the caller unloads its chunk", () => {
    const sourceTerrain = new VoxelWorld(89);
    sourceTerrain.loadChunk({ cx: 0, cy: 0, cz: 0 });
    const world = createSimulationWorld(sourceTerrain, 89, { playerId: 41 });
    applyCommand(world, { type: "PlaceBlock", entityId: 41, position: { x: 6, y: 7, z: 8 }, blockId: 9 }, 0);
    sourceTerrain.unloadChunk({ cx: 0, cy: 0, cz: 0 });

    const dto = JSON.parse(JSON.stringify(serializeSimulationWorld(world)));
    const restored = hydrateSimulationWorld(new VoxelWorld(89), dto);
    expect(restored.terrain.getBlock(6, 7, 8)).toBe(9);
  });

  it("rolls back a terrain write when a copied subscriber throws", () => {
    const sourceTerrain = new VoxelWorld(90);
    sourceTerrain.loadChunk({ cx: 0, cy: 0, cz: 0 });
    sourceTerrain.subscribe(() => { throw new Error("subscriber failed"); });
    const world = createSimulationWorld(sourceTerrain, 90, { playerId: 41 });
    const before = stateHash(world);
    expect(() => applyCommand(world, { type: "PlaceBlock", entityId: 41, position: { x: 6, y: 7, z: 8 }, blockId: 9 }, 0)).toThrow(/subscriber failed/);
    expect(stateHash(world)).toBe(before);
    expect(world.terrain.getBlock(6, 7, 8)).toBe(0);
  });

  it("validates the complete DTO before touching a fresh terrain", () => {
    const { world } = makeWorld(91);
    const dto = serializeSimulationWorld(world);
    const invalid = JSON.parse(JSON.stringify(dto)) as typeof dto;
    (invalid as unknown as { entities: Entity[] }).entities = [invalid.entities[0]!, invalid.entities[0]!];
    const freshTerrain = new VoxelWorld(91);
    expect(() => hydrateSimulationWorld(freshTerrain, invalid)).toThrow(/entity IDs/);
    expect(freshTerrain.tick).toBe(0);
    expect(freshTerrain.edits).toEqual([]);
    expect(freshTerrain.isLoaded(1, 2, 3)).toBe(false);
  });

  it("keeps the caller's terrain identity behind a read-only simulation view", () => {
    const { world, terrain } = makeWorld(93);
    terrain.setBlock(9, 9, 9, 12);
    expect(world.terrain.getBlock(9, 9, 9)).toBe(0);
    expect("setBlock" in world.terrain).toBe(false);
  });

  it("does not observe caller chunk streaming or send reducer edits to caller state", () => {
    const terrain = new VoxelWorld(94);
    const world = createSimulationWorld(terrain, 94, { playerId: 41 });
    const edits: BlockEdit[] = [];
    terrain.subscribe((_dirty, edit) => edits.push(edit));
    terrain.loadChunk({ cx: 1, cy: 0, cz: 0 });
    expect(world.terrain.isLoaded(33, 4, 5)).toBe(false);
    expect(applyCommand(world, { type: "PlaceBlock", entityId: 41, position: { x: 33, y: 4, z: 5 }, blockId: 6 }, 0)).toEqual([]);
    expect(terrain.getBlock(33, 4, 5)).toBe(0);
    expect(edits).toEqual([]);
  });

  it("rejects a world that cannot expose persistence state and preserves its initial clock", () => {
    class UnsupportedWorld implements World {
      readonly seed = 95;
      readonly tick = 7;
      getBlock(): number { return 0; }
      getLight(): number { return 0; }
      isSolid(): boolean { return false; }
      isLoaded(): boolean { return true; }
      setBlock(): number | null { return 0; }
    }
    const unsupported = createSimulationWorld(new UnsupportedWorld(), 95);
    expect(unsupported.tick).toBe(7);

    const terrain = new TestWorld(96);
    terrain.setTick(4);
    const world = createSimulationWorld(terrain, 96, { playerId: 42 });
    expect(world.tick).toBe(4);
    expect(serializeSimulationWorld(world).terrain.tick).toBe(4);
    expect(() => createSimulationWorld(new TestWorld(97), 96)).toThrow(/seed/);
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
