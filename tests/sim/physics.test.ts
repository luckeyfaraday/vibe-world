import { describe, expect, it } from "vitest";
import type { BlockId, PackedLight, WorldView } from "../../src/sim/world/types";
import {
  createBody,
  DEFAULT_TUNING,
  eyePosition,
  intersectsSolid,
  PLAYER_EYE_HEIGHT,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
  STEP_HEIGHT,
  stepBody,
  type MoveInput,
} from "../../src/sim/physics/body";

/** Terrain described by a predicate, so each test states only its own geometry. */
function terrain(solid: (x: number, y: number, z: number) => boolean, loaded = true): WorldView {
  return {
    getBlock: (x, y, z) => (solid(Math.floor(x), Math.floor(y), Math.floor(z)) ? 1 : 0) as BlockId,
    getLight: () => 0 as PackedLight,
    isSolid: (x, y, z) => solid(Math.floor(x), Math.floor(y), Math.floor(z)),
    isLoaded: () => loaded,
  };
}

/** Ground plane whose surface — the first air voxel — is at `surfaceY`. */
function ground(surfaceY: number): WorldView {
  return terrain((_x, y) => y < surfaceY);
}

const STILL: MoveInput = { forward: 0, strafe: 0, jump: false, sprint: false, yaw: 0 };

/** Yaw 0 faces -Z in the render basis, so forward walks toward decreasing z. */
const WALK_FORWARD: MoveInput = { ...STILL, forward: 1 };

function simulate(world: WorldView, body: ReturnType<typeof createBody>, input: MoveInput, seconds: number): void {
  const step = 1 / 60;
  for (let elapsed = 0; elapsed < seconds; elapsed += step) stepBody(world, body, input, step);
}

describe("player physics", () => {
  it("falls under gravity and comes to rest standing on the surface", () => {
    const world = ground(100);
    const body = createBody({ x: 8.5, y: 140, z: 8.5 });
    simulate(world, body, STILL, 4);
    expect(body.onGround).toBe(true);
    // Feet rest on the surface, not sunk into it and not hovering.
    expect(body.position.y).toBeGreaterThanOrEqual(100 - 0.01);
    expect(body.position.y).toBeLessThan(100.05);
    expect(body.velocity.y).toBe(0);
    expect(intersectsSolid(world, body.position)).toBe(false);
  });

  it("does not sink or drift while standing still", () => {
    const world = ground(100);
    const body = createBody({ x: 8.5, y: 100, z: 8.5 });
    simulate(world, body, STILL, 3);
    expect(body.position.y).toBeGreaterThanOrEqual(100 - 0.01);
    expect(body.position.y).toBeLessThan(100.05);
    expect(body.position.x).toBeCloseTo(8.5, 6);
    expect(body.position.z).toBeCloseTo(8.5, 6);
    expect(body.onGround).toBe(true);
  });

  it("walks forward along -Z at yaw 0 and stops dead against a wall", () => {
    // Ground below 100, plus a full-height wall at z <= 40.
    const world = terrain((_x, y, z) => y < 100 || z <= 40);
    const body = createBody({ x: 8.5, y: 100, z: 60 });
    simulate(world, body, WALK_FORWARD, 5);
    expect(body.position.z).toBeLessThan(60);
    // Stopped at the wall face with its half-width of clearance, never inside.
    expect(body.position.z).toBeGreaterThan(41);
    expect(body.position.z).toBeLessThan(41 + PLAYER_WIDTH);
    expect(intersectsSolid(world, body.position)).toBe(false);
  });

  it("steps up a ledge shorter than STEP_HEIGHT without jumping", () => {
    const ledge = 3;
    expect(ledge).toBeLessThan(STEP_HEIGHT);
    const world = terrain((_x, y, z) => y < 100 || (z <= 40 && y < 100 + ledge));
    const body = createBody({ x: 8.5, y: 100, z: 60 });
    simulate(world, body, WALK_FORWARD, 5);
    expect(body.position.y).toBeGreaterThanOrEqual(100 + ledge - 0.01);
    expect(body.position.z).toBeLessThan(40);
    expect(body.onGround).toBe(true);
  });

  it("is stopped by a ledge taller than it can step", () => {
    const wall = Math.ceil(STEP_HEIGHT) + 4;
    const world = terrain((_x, y, z) => y < 100 || (z <= 40 && y < 100 + wall));
    const body = createBody({ x: 8.5, y: 100, z: 60 });
    simulate(world, body, WALK_FORWARD, 5);
    expect(body.position.y).toBeLessThan(100 + 0.05);
    expect(body.position.z).toBeGreaterThan(41);
  });

  it("jumps clear of the ground and lands back on it", () => {
    const world = ground(100);
    const body = createBody({ x: 8.5, y: 100, z: 8.5 });
    stepBody(world, body, STILL, 1 / 60);
    expect(body.onGround).toBe(true);

    stepBody(world, body, { ...STILL, jump: true }, 1 / 60);
    expect(body.onGround).toBe(false);
    expect(body.velocity.y).toBeGreaterThan(0);

    let peak = body.position.y;
    simulate(world, body, STILL, 3);
    peak = Math.max(peak, body.position.y);
    expect(peak).toBeGreaterThan(100 + 1);
    expect(body.onGround).toBe(true);
    expect(body.position.y).toBeLessThan(100.05);
  });

  it("clears a one-metre ledge by jumping", () => {
    const oneMetre = 8;
    const world = terrain((_x, y, z) => y < 100 || (z <= 40 && y < 100 + oneMetre));
    const body = createBody({ x: 8.5, y: 100, z: 46 });
    simulate(world, body, { ...WALK_FORWARD, jump: true }, 5);
    expect(body.position.y).toBeGreaterThanOrEqual(100 + oneMetre - 0.01);
    expect(body.position.z).toBeLessThan(40);
  });

  it("holds position entirely while the terrain under it is still streaming", () => {
    const world = terrain(() => false, false);
    const body = createBody({ x: 8.5, y: 100, z: 8.5 });
    simulate(world, body, WALK_FORWARD, 2);
    // Not merely "does not fall": it must not drift or climb either. Unloaded
    // reads as solid, so an embedded-escape here would launch the player.
    expect(body.position).toEqual({ x: 8.5, y: 100, z: 8.5 });
    expect(body.velocity.y).toBe(0);
  });

  it("starts falling once the terrain arrives", () => {
    let loaded = false;
    const world: WorldView = { ...ground(100), isLoaded: () => loaded };
    const body = createBody({ x: 8.5, y: 140, z: 8.5 });
    simulate(world, body, STILL, 1);
    expect(body.position.y).toBe(140);
    loaded = true;
    simulate(world, body, STILL, 4);
    expect(body.position.y).toBeLessThan(100.05);
    expect(body.onGround).toBe(true);
  });

  it("climbs out when it starts embedded in terrain", () => {
    const world = ground(100);
    const body = createBody({ x: 8.5, y: 90, z: 8.5 });
    expect(intersectsSolid(world, body.position)).toBe(true);
    simulate(world, body, STILL, 6);
    expect(intersectsSolid(world, body.position)).toBe(false);
    expect(body.position.y).toBeGreaterThanOrEqual(100 - 0.01);
    expect(body.position.y).toBeLessThan(100.05);
  });

  it("sprints faster than it walks", () => {
    const world = ground(100);
    const walker = createBody({ x: 8.5, y: 100, z: 400 });
    const sprinter = createBody({ x: 8.5, y: 100, z: 400 });
    simulate(world, walker, WALK_FORWARD, 2);
    simulate(world, sprinter, { ...WALK_FORWARD, sprint: true }, 2);
    expect(400 - sprinter.position.z).toBeGreaterThan(400 - walker.position.z);
    const ratio = (400 - sprinter.position.z) / (400 - walker.position.z);
    expect(ratio).toBeCloseTo(DEFAULT_TUNING.sprintSpeed / DEFAULT_TUNING.walkSpeed, 1);
  });

  it("puts the eye below the crown and above the waist", () => {
    const body = createBody({ x: 1, y: 100, z: 2 });
    const eye = eyePosition(body);
    expect(eye.y).toBe(100 + PLAYER_EYE_HEIGHT);
    expect(PLAYER_EYE_HEIGHT).toBeLessThan(PLAYER_HEIGHT);
    expect(PLAYER_EYE_HEIGHT).toBeGreaterThan(PLAYER_HEIGHT / 2);
  });
});
