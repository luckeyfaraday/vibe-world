import { CHUNK_SIZE, COLUMN_HEIGHT, SEA_LEVEL, WORLD_EXTENT } from "../sim/world/constants";
import { blockIndex, PaletteSubChunk } from "../sim/world/palette";
import { CAVE_PASS_CODE, createCaveSampler } from "./caves";
import { alphaRegionGraph } from "./regions";
import { placedStructures, stampStructures } from "./structures";
import { sampleTerrain } from "./terrain";

const AIR = 0;
const STONE = 1;
const DIRT = 2;
const GRASS = 3;
const WATER = 5;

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

  for (let z = 0; z < CHUNK_SIZE; z += 1) {
    for (let x = 0; x < CHUNK_SIZE; x += 1) {
      const worldX = worldMinX + x;
      const worldZ = worldMinZ + z;
      const terrain = sampleTerrain(normalizedSeed, worldX, worldZ, graph);
      const columnIndex = x + z * CHUNK_SIZE;
      surfaces[columnIndex] = terrain.height;
      cliffColumns[columnIndex] = terrain.edgeCliff ? 1 : 0;
      for (let y = 0; y < CHUNK_SIZE; y += 1) {
        const worldY = worldMinY + y;
        let block = AIR;
        if (terrain.edgeCliff || worldY <= terrain.height) {
          if (terrain.edgeCliff || worldY < terrain.height - 3 || terrain.oceanShelf) block = STONE;
          else if (worldY < terrain.height) block = DIRT;
          else block = GRASS;
        } else if (worldY <= SEA_LEVEL) {
          block = WATER;
        }
        if (block !== AIR) chunk.set(x, y, z, block);
      }
    }
  }

  stampStructures(normalizedSeed, graph, placements, chunk, protectedBlocks, cx, cy, cz);

  const cavePasses = caveSampler.sampleVolume(worldMinY, surfaces);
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
  return chunk;
}
