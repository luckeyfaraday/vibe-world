import { DefaultBlockRegistry, DEFAULT_BLOCKS } from "../sim/world/registry";
import type { BlockDef } from "../sim/world/types";

/** Stable ids shared by deterministic generation, interaction, and rendering. */
export const WORLDGEN_BLOCK_ID = Object.freeze({
  sand: 6,
  plainsGrass: 7,
  oakLog: 8,
  oakLeaves: 9,
  forestGroundCover: 10,
} as const);

const NATURAL_BLOCKS: readonly BlockDef[] = Object.freeze([
  Object.freeze({
    id: WORLDGEN_BLOCK_ID.sand,
    name: "sand",
    solid: true,
    opaque: true,
    hardness: 0.5,
    toolTier: 0,
    emission: 0,
  }),
  Object.freeze({
    id: WORLDGEN_BLOCK_ID.plainsGrass,
    name: "plains_grass",
    solid: true,
    opaque: true,
    hardness: 0.6,
    toolTier: 0,
    emission: 0,
  }),
  Object.freeze({
    id: WORLDGEN_BLOCK_ID.oakLog,
    name: "oak_log",
    solid: true,
    opaque: true,
    hardness: 2,
    toolTier: 0,
    emission: 0,
  }),
  Object.freeze({
    id: WORLDGEN_BLOCK_ID.oakLeaves,
    name: "oak_leaves",
    solid: true,
    opaque: false,
    hardness: 0.2,
    toolTier: 0,
    emission: 0,
  }),
  Object.freeze({
    id: WORLDGEN_BLOCK_ID.forestGroundCover,
    name: "forest_ground_cover",
    solid: false,
    opaque: false,
    hardness: 0.1,
    toolTier: 0,
    emission: 0,
  }),
]);

/**
 * The runtime registry includes every id emitted by `generate`. Keeping the
 * catalog here makes world generation independently testable while ensuring
 * collision, edits, and meshing all agree on the same natural blocks.
 */
export const WORLDGEN_BLOCKS = new DefaultBlockRegistry([
  ...DEFAULT_BLOCKS.all,
  ...NATURAL_BLOCKS,
]);
