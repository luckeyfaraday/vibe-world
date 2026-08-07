import { CHUNK_SIZE, COLUMN_HEIGHT, SEA_LEVEL, WORLD_EXTENT } from "../sim/world/constants";
import { blockIndex, PaletteSubChunk } from "../sim/world/palette";
import { CAVE_PASS_CODE, createCaveSampler } from "./caves";
import { SURFACE_EROSION } from "./constants";
import { WORLDGEN_BLOCK_ID } from "./blocks";
import { alphaRegionGraph } from "./regions";
import { hash32 } from "./random";
import { placedStructures, stampStructures } from "./structures";
import { sampleTerrain, surfaceErosionAt } from "./terrain";

const AIR = 0;
const STONE = 1;
const DIRT = 2;
const GRASS = 3;
const WATER = 5;
const SAND = WORLDGEN_BLOCK_ID.sand;
const PLAINS_GRASS = WORLDGEN_BLOCK_ID.plainsGrass;
const FOREST_GROUND_COVER = WORLDGEN_BLOCK_ID.forestGroundCover;

function assertChunkCoordinate(cx: number, cy: number, cz: number): void {
  const columns = WORLD_EXTENT / CHUNK_SIZE;
  if (!Number.isInteger(cx) || !Number.isInteger(cy) || !Number.isInteger(cz)
    || cx < 0 || cx >= columns || cz < 0 || cz >= columns || cy < 0 || cy >= COLUMN_HEIGHT) {
    throw new RangeError("worldgen chunk coordinate is outside the finite world");
  }
}

/**
 * Pure sub-chunk generation. Every dependency is reconstructed from the input;
 * callers may freely mutate the returned storage without affecting later runs.
 */
export function generate(seed: number, cx: number, cy: number, cz: number): PaletteSubChunk {
  assertChunkCoordinate(cx, cy, cz);
  if (!Number.isFinite(seed)) throw new RangeError("world seed must be finite");
  const normalizedSeed = seed >>> 0;
  const graph = alphaRegionGraph(normalizedSeed);
  const placements = placedStructures(normalizedSeed, graph);
  const chunk = new PaletteSubChunk(AIR);
  const protectedBlocks = new Uint8Array(CHUNK_SIZE ** 3);
  const surfaces = new Int16Array(CHUNK_SIZE * CHUNK_SIZE);
  const cliffColumns = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);
  /**
   * The surface as actually built, per column. Distinct from `surfaces`, which
   * stays smooth for the cave and structure contracts: skylight has to follow
   * the real top face, or every column the erosion pushed *down* falls below
   * the smooth height, keeps ambient-only light, and renders as a dark blotch
   * the exact shape of the erosion noise.
   */
  const litSurfaces = new Int16Array(CHUNK_SIZE * CHUNK_SIZE);
  const worldMinY = cy * CHUNK_SIZE;
  const worldMinX = cx * CHUNK_SIZE;
  const worldMinZ = cz * CHUNK_SIZE;
  const caveSampler = createCaveSampler(
    normalizedSeed,
    worldMinX,
    worldMinX + CHUNK_SIZE - 1,
    worldMinZ,
    worldMinZ + CHUNK_SIZE - 1,
  );

  /**
   * Footprints of authored structures overlapping this chunk, in world XZ.
   *
   * Prefabs are conformed to the *smooth* surface, so their columns must not be
   * eroded — otherwise a couple of voxels of terrain bank intrudes into the
   * base course and the structure reads as half-buried. A rotated prefab's
   * footprint is bounded by its longest horizontal side, which is what the max
   * below covers without having to reproduce the rotation maths here.
   */
  const structurePads = placements
    .map((placement) => {
      const span = Math.max(placement.prefab.size[0], placement.prefab.size[2]);
      return { minX: placement.originX, minZ: placement.originZ, maxX: placement.originX + span, maxZ: placement.originZ + span };
    })
    .filter((pad) => pad.maxX >= worldMinX && pad.minX <= worldMinX + CHUNK_SIZE - 1
      && pad.maxZ >= worldMinZ && pad.minZ <= worldMinZ + CHUNK_SIZE - 1);

  const onStructurePad = (worldX: number, worldZ: number): boolean => structurePads.some(
    (pad) => worldX >= pad.minX && worldX <= pad.maxX && worldZ >= pad.minZ && worldZ <= pad.maxZ,
  );

  for (let z = 0; z < CHUNK_SIZE; z += 1) {
    for (let x = 0; x < CHUNK_SIZE; x += 1) {
      const worldX = worldMinX + x;
      const worldZ = worldMinZ + z;
      const terrain = sampleTerrain(normalizedSeed, worldX, worldZ, graph);
      const groundCover = terrain.biome === "forest"
        && hash32(normalizedSeed ^ 0x4f1b_77a3, worldX, 0, worldZ) % 11 === 0
        && caveSampler.passAt(worldX, terrain.height, worldZ, terrain.height) !== "entrance";
      const columnIndex = x + z * CHUNK_SIZE;
      // `surfaces` stays the *smooth* height. Caves, structure conformance and
      // the terrain-continuity invariant are all defined against it; only the
      // blocks actually written below carry the erosion.
      surfaces[columnIndex] = terrain.height;
      cliffColumns[columnIndex] = terrain.edgeCliff ? 1 : 0;
      const filledHeight = onStructurePad(worldX, worldZ)
        ? terrain.height
        : terrain.height + surfaceErosionAt(normalizedSeed, worldX, worldZ, terrain);
      litSurfaces[columnIndex] = filledHeight;
      for (let y = 0; y < CHUNK_SIZE; y += 1) {
        const worldY = worldMinY + y;
        let block = AIR;
        if (terrain.edgeCliff || worldY <= filledHeight) {
          if (terrain.edgeCliff || worldY < filledHeight - 3 || terrain.oceanShelf) block = STONE;
          else if (worldY < filledHeight) block = DIRT;
          else if (terrain.biome === "coast") block = SAND;
          else block = terrain.biome === "plains" ? PLAINS_GRASS : GRASS;
        } else if (worldY <= SEA_LEVEL) {
          block = WATER;
        } else if (groundCover && worldY === filledHeight + 1) {
          block = FOREST_GROUND_COVER;
        }
        if (block !== AIR) {
          chunk.set(x, y, z, block);
          // Direct-sky faces receive the sun channel. Deeper faces deliberately
          // retain ambient-only light so cliff shelves and overhangs read in AO.
          if (worldY >= filledHeight - 1 || (block === WATER && worldY === SEA_LEVEL)) {
            chunk.setLight(x, y, z, 0xf000);
          }
        }
      }
    }
  }

  stampStructures(normalizedSeed, graph, placements, chunk, protectedBlocks, cx, cy, cz);

  // A null volume is the sampler's "nothing carved here" signal — it allocates
  // the pass buffer only on first carve, and most chunks never touch a cave.
  // Skipping the sweep is exactly equivalent to reading `solid` everywhere.
  const cavePasses = caveSampler.sampleVolume(worldMinY, surfaces);
  if (cavePasses) {
    for (let y = 0; y < CHUNK_SIZE; y += 1) {
      for (let z = 0; z < CHUNK_SIZE; z += 1) {
        for (let x = 0; x < CHUNK_SIZE; x += 1) {
          const index = blockIndex(x, y, z);
          const columnIndex = x + z * CHUNK_SIZE;
          if (cliffColumns[columnIndex] === 1) continue;
          const cavePass = cavePasses[index] ?? CAVE_PASS_CODE.solid;
          // Entrance connectors are a world invariant. They win even if a future
          // prefab is authored too close; all other cave passes preserve stamps.
          if (cavePass === CAVE_PASS_CODE.entrance
            || (cavePass !== CAVE_PASS_CODE.solid && protectedBlocks[index] !== 1)) {
            chunk.set(x, y, z, AIR);
          }
        }
      }
    }
  }
  // Structures are stamped after the terrain pass, so finish direct skylight
  // here. This keeps canopy and ruin tops under the same warm sun as terrain;
  // concave areas still receive the renderer's vertex AO contact shading.
  for (let y = 0; y < CHUNK_SIZE; y += 1) {
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        const surface = litSurfaces[x + z * CHUNK_SIZE] ?? 0;
        // Down to the depth erosion can expose, not just the top face. Adjacent
        // columns differ by up to 2 * SURFACE_EROSION, so a step's vertical face
        // is made of voxels that far below its own column's surface; lighting
        // only the top leaves every step side on ambient alone, which reads as a
        // black box punched into the ground. Voxels this marks that turn out to
        // be buried are invisible anyway.
        if (worldMinY + y >= surface - (2 * SURFACE_EROSION + 1) && chunk.get(x, y, z) !== AIR) {
          chunk.setLight(x, y, z, 0xf000);
        }
      }
    }
  }
  return chunk;
}
