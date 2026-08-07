/**
 * World sizing. These are LOCKED in docs/ARCHITECTURE.md §2 — every subsystem
 * derives from them, so changing one is an orchestrator decision, not a
 * worker's. Vertex packing in particular assumes CHUNK_SIZE fits in 6 bits.
 *
 * All lengths here are in VOXELS, not metres. VOXEL_SIZE converts once, at the
 * render transform.
 */

/**
 * Edge length of one voxel in metres — four voxels per metre.
 *
 * This is the defining property of the look: the references are a dense
 * micro-voxel world, not one-metre blocks (docs/ART-DIRECTION.md §0). A tree
 * trunk is 8-12 voxels across, a grass blade is 1 voxel wide and 2-6 tall.
 */
export const VOXEL_SIZE = 0.25;

/** Voxels per metre. */
export const VOXELS_PER_METRE = 1 / VOXEL_SIZE;

/** Sub-chunk edge in voxels. Must stay ≤ 64 for the packed vertex format. */
export const CHUNK_SIZE = 32;

/** Voxels per sub-chunk. */
export const CHUNK_VOLUME = CHUNK_SIZE ** 3;

/** World edge of one sub-chunk, in metres. */
export const CHUNK_METRES = CHUNK_SIZE * VOXEL_SIZE;

/** Vertical sub-chunks per column. */
export const COLUMN_HEIGHT = 32;

/** World height in voxels (256 m). */
export const WORLD_HEIGHT = CHUNK_SIZE * COLUMN_HEIGHT;

/** Sea level, in voxels (64 m). */
export const SEA_LEVEL = 256;

/** Alpha world extent in voxels per axis (1024 m). Finite by design. */
export const WORLD_EXTENT = 4096;

/** Simulation ticks per second. Rendering is decoupled and interpolates. */
export const TICK_RATE = 20;

/** Seconds per simulation tick. */
export const TICK_SECONDS = 1 / TICK_RATE;

/** Light channels are 4 bits each. */
export const MAX_LIGHT = 15;
