/**
 * World sizing. These are LOCKED in docs/ARCHITECTURE.md §2 — every subsystem
 * derives from them, so changing one is an orchestrator decision, not a
 * worker's. Vertex packing in particular assumes CHUNK_SIZE fits in 6 bits.
 */

/** Sub-chunk edge length in blocks. Must stay ≤ 64 for the packed vertex format. */
export const CHUNK_SIZE = 32;

/** Blocks per sub-chunk. */
export const CHUNK_VOLUME = CHUNK_SIZE ** 3;

/** Vertical sub-chunks per column. */
export const COLUMN_HEIGHT = 8;

/** World height in blocks. */
export const WORLD_HEIGHT = CHUNK_SIZE * COLUMN_HEIGHT;

/** Sea level, in blocks. */
export const SEA_LEVEL = 64;

/** Alpha world extent in blocks, per axis. Finite by design. */
export const WORLD_EXTENT = 1024;

/** Simulation ticks per second. Rendering is decoupled and interpolates. */
export const TICK_RATE = 20;

/** Seconds per simulation tick. */
export const TICK_SECONDS = 1 / TICK_RATE;

/** Light channels are 4 bits each, packed skylight:4 | r:4 | g:4 | b:4. */
export const MAX_LIGHT = 15;
