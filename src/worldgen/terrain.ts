import { COAST_BLEND_END, EDGE_CLIFF_THICKNESS, OCEAN_SHELF_WIDTH, SEA_LEVEL, WORLD_EXTENT } from "./constants";
import { alphaRegionGraph, biomeWeightsAt, regionAt } from "./regions";
import { fractalNoise2, smoothstep, valueNoise2 } from "./random";
import type { BiomeId, RegionGraph, TerrainSample } from "./types";

interface TerrainProfile {
  readonly base: number;
  readonly relief: number;
  readonly detail: number;
}

function profile(base: number, relief: number, detail: number): TerrainProfile {
  return Object.freeze({ base, relief, detail });
}

/** Deeply immutable profiles for the full biome vocabulary; Alpha selects three. */
export const BIOME_TERRAIN: Readonly<Record<BiomeId, TerrainProfile>> = Object.freeze({
  forest: profile(70, 9, 2.5),
  plains: profile(67, 4, 1.5),
  coast: profile(63, 3, 1),
  mountains: profile(91, 28, 5),
  swamp: profile(64, 2, 1),
  desert: profile(70, 8, 3),
  tundra: profile(72, 7, 2),
  badlands: profile(78, 16, 4),
  volcanic: profile(84, 23, 5),
  highlands: profile(82, 18, 4),
  marsh: profile(64, 2, 0.8),
  "ancient-woods": profile(73, 12, 3),
});

function clampWorldCoordinate(value: number): number {
  return Math.max(0, Math.min(WORLD_EXTENT - 1, value));
}

export function distanceFromWorldEdge(x: number, z: number): number {
  return Math.min(x, z, WORLD_EXTENT - 1 - x, WORLD_EXTENT - 1 - z);
}

function inlandHeight(seed: number, x: number, z: number, graph: RegionGraph): number {
  const broad = fractalNoise2(seed ^ 0x73a53f19, x, z);
  const detail = valueNoise2(seed ^ 0x13d4a7c5, x / 19, z / 19);
  let height = 0;
  for (const { biome, weight } of biomeWeightsAt(graph, x, z)) {
    const profile = BIOME_TERRAIN[biome];
    height += (profile.base + broad * profile.relief + detail * profile.detail) * weight;
  }
  return height;
}

/** Continuous surface sampling shared by chunks and prefab conformance. */
export function sampleTerrain(seed: number, x: number, z: number, graph = alphaRegionGraph(seed)): TerrainSample {
  const worldX = clampWorldCoordinate(x);
  const worldZ = clampWorldCoordinate(z);
  const edgeDistance = distanceFromWorldEdge(worldX, worldZ);
  const nearest = regionAt(graph, worldX, worldZ);
  const weights = biomeWeightsAt(graph, worldX, worldZ);
  const edgeCliff = edgeDistance < EDGE_CLIFF_THICKNESS;
  let continuousHeight: number;
  if (edgeCliff) {
    continuousHeight = 255;
  } else if (edgeDistance < OCEAN_SHELF_WIDTH) {
    const shelfNoise = valueNoise2(seed ^ 0x61c88647, worldX / 32, worldZ / 32) * 1.5;
    continuousHeight = 35 + edgeDistance * (26 / OCEAN_SHELF_WIDTH) + shelfNoise;
  } else {
    const inland = inlandHeight(seed, worldX, worldZ, graph);
    const coastAmount = smoothstep(OCEAN_SHELF_WIDTH, COAST_BLEND_END, edgeDistance);
    continuousHeight = 61 + (inland - 61) * coastAmount;
  }
  return Object.freeze({
    height: Math.max(1, Math.min(255, Math.round(continuousHeight))),
    biome: edgeDistance < COAST_BLEND_END ? "coast" : nearest.biome,
    biomeWeights: weights,
    edgeDistance,
    oceanShelf: !edgeCliff && edgeDistance < OCEAN_SHELF_WIDTH && continuousHeight < SEA_LEVEL,
    edgeCliff,
  });
}

export function terrainHeight(seed: number, x: number, z: number, graph?: RegionGraph): number {
  return sampleTerrain(seed, x, z, graph).height;
}
