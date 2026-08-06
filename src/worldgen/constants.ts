import { SEA_LEVEL, WORLD_EXTENT } from "../sim/world/constants";

/** Region seeds are deliberately coarse: authored sites, not noise, define places. */
export const REGION_CELL_SIZE = 192;
export const REGION_BLEND_WIDTH = 48;

/** The sea floor rises gently for this many blocks before meeting the coast. */
export const OCEAN_SHELF_WIDTH = 72;
export const COAST_BLEND_END = 112;

/** A two-block-thick, full-height wall is the world's physical outer cliff. */
export const EDGE_CLIFF_THICKNESS = 2;

/** Terrain away from the deliberate perimeter cliff never changes faster than this. */
export const MAX_NATURAL_TERRAIN_STEP = 4;

/** Spacing of the connected underground worm network. */
export const CAVE_GRID_SIZE = 96;
export const CAVE_GRID_OFFSET = 48;

export { SEA_LEVEL, WORLD_EXTENT };
