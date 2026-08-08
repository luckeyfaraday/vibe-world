import { SEA_LEVEL, WORLD_HEIGHT } from "../sim/world/constants";
import { WORLDGEN_BLOCK_ID } from "./blocks";
import { voxels } from "./constants";
import { hash32, hashFloat, hashSigned } from "./random";
import { erodedSurfaceHeight } from "./terrain";
import type { BiomeId, RegionGraph } from "./types";

/**
 * Vegetation is procedural, not an authored prefab list.
 *
 * At eight voxels per metre a single tree is ~150 000 voxels and a hectare of
 * grass is millions; storing that as `StructureBlock[]` would cost tens of
 * megabytes in every worker. So trees, blades and flowers are *sampled* per
 * sub-chunk from a deterministic grid, exactly the way caves are, and cost no
 * resident memory at all.
 *
 * Sizes come straight from docs/ART-DIRECTION.md §0: a trunk is 12–16 voxels
 * across, a grass blade 1–2 voxels wide and 4–12 tall.
 */

/**
 * One candidate tree per 4 m cell; density then thins them per biome.
 *
 * A forest in the references is a *closed* canopy — the crowns touch, the
 * ground is in continuous shade, and sky shows only in gaps. At 9 m spacing the
 * trees stood alone in a meadow and every shadow fell between them.
 */
const TREE_CELL = voxels(4);
/**
 * Trunk half-width in voxels: 2-3, so a trunk reads 4-6 voxels across, i.e.
 * 50-75 cm.
 *
 * Was 6-8, which at eight voxels to the metre is a trunk one and a half to two
 * metres thick — a redwood holding up an oak's crown, and it rendered as a
 * pillar. The art-direction note that asked for "12-16 voxels across" was
 * written against a different voxel size and never rechecked.
 */
const TRUNK_RADIUS_MIN = 2;
const TRUNK_RADIUS_SPAN = 1;
const TRUNK_HEIGHT_MIN = voxels(4.5);
const TRUNK_HEIGHT_SPAN = voxels(4);
const CANOPY_RADIUS_MIN = voxels(2.6);
const CANOPY_RADIUS_SPAN = voxels(1.8);
/** Widest canopy any tree can reach, used to size the neighbourhood search. */
export const MAX_CANOPY_REACH = CANOPY_RADIUS_MIN + CANOPY_RADIUS_SPAN + TRUNK_RADIUS_MIN + TRUNK_RADIUS_SPAN;

/**
 * Blade height in voxels, so 2-8 is 25-100 cm at eight voxels to the metre.
 *
 * Measured against the player, not taken from the art-direction note that said
 * 4-12: at eight per metre that is half a metre to a metre and a half, i.e.
 * grass up to a standing adult's eyes, and the camera saw nothing but green
 * walls. In the reference the meadow comes to roughly knee height, with the
 * ground and its shadows visible between the blades.
 */
const BLADE_HEIGHT_MIN = 2;
const BLADE_HEIGHT_SPAN = 6;
export const MAX_GROUND_COVER_HEIGHT = BLADE_HEIGHT_MIN + BLADE_HEIGHT_SPAN;

/** Vertical headroom above the smooth surface that vegetation can occupy. */
export const MAX_VEGETATION_HEIGHT = TRUNK_HEIGHT_MIN + TRUNK_HEIGHT_SPAN
  + 2 * (CANOPY_RADIUS_MIN + CANOPY_RADIUS_SPAN);

const TREE_DENSITY: Partial<Record<BiomeId, number>> = {
  forest: 0.8,
  "ancient-woods": 0.88,
  plains: 0.05,
  swamp: 0.3,
  marsh: 0.2,
  highlands: 0.15,
  tundra: 0.12,
};

/**
 * Fraction of surface columns that carry a grass blade, per biome.
 *
 * Kept well under half deliberately. At 0.72 the blades formed a continuous
 * carpet: every column occupied, neighbours merged by the greedy mesher into
 * flat slabs, and the meadow read as a lumpy green floor rather than as grass.
 * The references show *distinct* blades with ground and shadow visible between
 * them, which needs real gaps.
 */
const GROUND_COVER_DENSITY: Partial<Record<BiomeId, number>> = {
  forest: 0.42,
  "ancient-woods": 0.44,
  plains: 0.38,
  swamp: 0.6,
  marsh: 0.6,
  highlands: 0.45,
  tundra: 0.3,
};

export interface TreeInstance {
  readonly x: number;
  readonly z: number;
  readonly groundY: number;
  readonly trunkRadius: number;
  readonly trunkHeight: number;
  readonly canopyRadiusXZ: number;
  readonly canopyRadiusY: number;
  readonly canopyCenterY: number;
  /** Per-tree salt so two trees in the same cell lattice never share lumps. */
  readonly salt: number;
}

function treeCell(value: number): number {
  return Math.floor(value / TREE_CELL);
}

/**
 * The tree occupying a grid cell, or `null`. Depends only on the cell and the
 * terrain under it, so every sub-chunk that overlaps a canopy agrees on it.
 */
export function treeAt(
  seed: number,
  graph: RegionGraph,
  cellX: number,
  cellZ: number,
  biome: BiomeId,
): TreeInstance | null {
  const density = TREE_DENSITY[biome] ?? 0;
  if (density <= 0) return null;
  if (hashFloat(seed ^ 0x2be7_11ca, cellX, 0, cellZ) >= density) return null;
  const jitter = TREE_CELL * 0.36;
  const x = Math.round(cellX * TREE_CELL + TREE_CELL / 2 + hashSigned(seed ^ 0x51a3_7c0d, cellX, 0, cellZ) * jitter);
  const z = Math.round(cellZ * TREE_CELL + TREE_CELL / 2 + hashSigned(seed ^ 0x7d17_9b41, cellX, 0, cellZ) * jitter);
  // The eroded surface, not the smooth field: the terrain fill displaces each
  // column by a couple of voxels, and a trunk rooted at the smooth height would
  // float over a hollow or be buried by a mound.
  const groundY = erodedSurfaceHeight(seed, x, z, graph);
  // Nothing takes root below the waterline or on the perimeter cliff.
  if (groundY <= SEA_LEVEL + voxels(0.5) || groundY >= WORLD_HEIGHT - MAX_VEGETATION_HEIGHT - 2) return null;
  const trunkRadius = TRUNK_RADIUS_MIN + Math.floor(hashFloat(seed ^ 0x6f0b_2d95, cellX, 1, cellZ) * (TRUNK_RADIUS_SPAN + 1));
  const trunkHeight = TRUNK_HEIGHT_MIN + Math.floor(hashFloat(seed ^ 0x1c9e_4477, cellX, 2, cellZ) * TRUNK_HEIGHT_SPAN);
  const canopyRadiusXZ = CANOPY_RADIUS_MIN + Math.floor(hashFloat(seed ^ 0x39b5_08e2, cellX, 3, cellZ) * CANOPY_RADIUS_SPAN);
  return {
    x,
    z,
    groundY,
    trunkRadius,
    trunkHeight,
    canopyRadiusXZ,
    canopyRadiusY: Math.round(canopyRadiusXZ * 0.78),
    canopyCenterY: groundY + trunkHeight,
    salt: hash32(seed ^ 0x4d5a_1e63, cellX, 0, cellZ),
  };
}

/** Every tree whose trunk or canopy can reach the given world box. */
export function treesNear(
  seed: number,
  graph: RegionGraph,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  biomeAt: (x: number, z: number) => BiomeId,
): readonly TreeInstance[] {
  const trees: TreeInstance[] = [];
  const firstCellX = treeCell(minX - MAX_CANOPY_REACH);
  const lastCellX = treeCell(maxX + MAX_CANOPY_REACH);
  const firstCellZ = treeCell(minZ - MAX_CANOPY_REACH);
  const lastCellZ = treeCell(maxZ + MAX_CANOPY_REACH);
  for (let cellZ = firstCellZ; cellZ <= lastCellZ; cellZ += 1) {
    for (let cellX = firstCellX; cellX <= lastCellX; cellX += 1) {
      const centerX = cellX * TREE_CELL + TREE_CELL / 2;
      const centerZ = cellZ * TREE_CELL + TREE_CELL / 2;
      const tree = treeAt(seed, graph, cellX, cellZ, biomeAt(centerX, centerZ));
      if (tree) trees.push(tree);
    }
  }
  return trees;
}

/**
 * Lumpy canopy occupancy. A cheap 4-voxel-cell hash rather than value noise:
 * a canopy bounding box is ~150 000 voxels and this runs for every one of
 * them, so a single integer avalanche is the whole budget.
 */
function canopyOccupied(tree: TreeInstance, x: number, y: number, z: number): boolean {
  const dx = (x - tree.x) / tree.canopyRadiusXZ;
  const dy = (y - tree.canopyCenterY) / tree.canopyRadiusY;
  const dz = (z - tree.z) / tree.canopyRadiusXZ;
  const envelope = dx * dx + dy * dy + dz * dz;

  // A crown is not an ellipsoid. Distorting the envelope by a coarse lump makes
  // the silhouette irregular at branch scale — roughly a metre — which is what
  // separates a tree from a lollipop. Only the rim was ragged before, so every
  // crown read as a smooth ball with a fuzzy edge.
  const coarse = hashFloat(tree.salt, x >> 4, y >> 4, z >> 4);
  const branch = hashFloat(tree.salt ^ 0x51a3_7c0d, x >> 3, y >> 3, z >> 3);
  const distorted = envelope * (0.72 + coarse * 0.34 + branch * 0.28);
  if (distorted > 1) return false;

  // Holes right through the crown. The references show sky and backlight
  // between the leaf clumps; a solid mass reads as moulded plastic and also
  // costs nothing to render, since greedy meshing drops every interior face.
  const gap = hashFloat(tree.salt ^ 0x2be7_11ca, x >> 2, y >> 2, z >> 2);
  if (gap < 0.14) return false;

  // Fine speckle only near the rim, so the outer surface stays broken up.
  if (distorted < 0.55) return true;
  const speckle = hashFloat(tree.salt ^ 0x9e37_79b9, x >> 1, y >> 1, z >> 1);
  return speckle > (distorted - 0.55) / 0.62;
}

export interface VegetationRequest {
  readonly seed: number;
  readonly graph: RegionGraph;
  /** World coordinate of lattice index 0 on each axis. */
  readonly minX: number;
  readonly minY: number;
  readonly minZ: number;
  /** LOD stride in voxels. */
  readonly step: number;
  /** Smooth surface height per column, x-major, CHUNK_SIZE². */
  readonly surfaces: Int16Array;
  /** Biome per column, x-major, CHUNK_SIZE². */
  readonly biomes: readonly BiomeId[];
  readonly trees: readonly TreeInstance[];
  /** Writes one voxel; the caller owns bounds and protection rules. */
  place(ix: number, iy: number, iz: number, block: number): void;
}

/**
 * Solid trunk and canopy voxels. Leaves are *opaque* flat-coloured cubes, not
 * alpha cutouts: with no textures there is no alpha to cut, and opacity lets
 * greedy meshing drop every interior face of a 100 000-voxel crown.
 */
export function stampTrees(request: VegetationRequest, size: number): void {
  const { minX, minY, minZ, step, trees, place } = request;
  const maxY = minY + (size - 1) * step;
  const first = (min: number, world: number): number => Math.max(0, Math.ceil((world - min) / step));
  const last = (min: number, world: number): number => Math.min(size - 1, Math.floor((world - min) / step));
  for (const tree of trees) {
    const top = tree.canopyCenterY + tree.canopyRadiusY;
    if (top < minY || tree.groundY > maxY) continue;
    const reach = Math.max(tree.canopyRadiusXZ, tree.trunkRadius);
    const firstX = first(minX, tree.x - reach);
    const lastX = last(minX, tree.x + reach);
    const firstZ = first(minZ, tree.z - reach);
    const lastZ = last(minZ, tree.z + reach);
    const firstY = first(minY, tree.groundY);
    const lastY = last(minY, top);
    const trunkTop = tree.groundY + tree.trunkHeight;
    const trunkRadiusSquared = tree.trunkRadius * tree.trunkRadius;
    for (let iy = firstY; iy <= lastY; iy += 1) {
      const y = minY + iy * step;
      for (let iz = firstZ; iz <= lastZ; iz += 1) {
        const z = minZ + iz * step;
        const dz = z - tree.z;
        for (let ix = firstX; ix <= lastX; ix += 1) {
          const x = minX + ix * step;
          const dx = x - tree.x;
          if (y <= trunkTop && dx * dx + dz * dz <= trunkRadiusSquared) {
            place(ix, iy, iz, WORLDGEN_BLOCK_ID.oakLog);
            continue;
          }
          if (canopyOccupied(tree, x, y, z)) place(ix, iy, iz, WORLDGEN_BLOCK_ID.oakLeaves);
        }
      }
    }
  }
}

/**
 * Grass blades and flowers on one column. Blades are individual 1–2 voxel wide
 * towers, 4–12 voxels tall — geometry you walk *into*, never a texture on a
 * flat top face (docs/ART-DIRECTION.md §1.4).
 */
export function groundCoverHeight(seed: number, x: number, z: number, biome: BiomeId): number {
  const density = GROUND_COVER_DENSITY[biome] ?? 0;
  if (density <= 0) return 0;
  // Two scales of clumping: broad patches, then per-column thinning. Without
  // the patches the field reads as uniform static rather than as meadow.
  const patch = hashFloat(seed ^ 0x0d3a_55c1, x >> 5, 0, z >> 5) * 0.5 + 0.75;
  if (hashFloat(seed ^ 0x5bd1_e995, x, 0, z) >= density * patch) return 0;
  // Per-column jitter dominates the patch clump: neighbouring blades of equal
  // height merge into one quad and the field flattens into slabs. Varying
  // height per column is what keeps them reading as separate blades.
  const clump = hashFloat(seed ^ 0x27d4_eb2f, x >> 3, 0, z >> 3);
  const jitter = hashFloat(seed ^ 0x1656_67b1, x, 1, z);
  return BLADE_HEIGHT_MIN + Math.floor((clump * 0.3 + jitter * 0.7) * BLADE_HEIGHT_SPAN);
}

const FLOWER_BLOCKS = [
  WORLDGEN_BLOCK_ID.flowerViolet,
  WORLDGEN_BLOCK_ID.flowerRed,
  WORLDGEN_BLOCK_ID.flowerOrange,
] as const;

/** Sparse accents, per docs/ART-DIRECTION.md §2 — used sparingly, never fields. */
export function flowerAt(seed: number, x: number, z: number, biome: BiomeId): number | null {
  if ((GROUND_COVER_DENSITY[biome] ?? 0) <= 0) return null;
  const patch = hashFloat(seed ^ 0x77b5_2d31, x >> 6, 0, z >> 6);
  if (patch < 0.72) return null;
  if (hashFloat(seed ^ 0x3f4a_9c17, x, 2, z) >= 0.09) return null;
  return FLOWER_BLOCKS[hash32(seed ^ 0x62a1_0e5f, x, 3, z) % FLOWER_BLOCKS.length] ?? null;
}
