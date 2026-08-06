/**
 * The world seam — ORCHESTRATOR-OWNED.
 *
 * M1 (voxel core) implements these. M2 (sim spine) codes against them without
 * waiting for the implementation. Neither worker may change a signature here;
 * that is an orchestrator decision, because both sides are built in parallel
 * against this file and a unilateral change breaks the other half.
 *
 * Everything here is headless by construction — see docs/ARCHITECTURE.md §0.
 */

/** Palette-independent global block identifier. 0 is always air. */
export type BlockId = number;

/** The always-present empty block. */
export const AIR: BlockId = 0;

/** Integer block coordinate in world space. */
export interface BlockPos {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Sub-chunk coordinate. y indexes vertically within a column. */
export interface ChunkPos {
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
}

/** Packed light sample: skylight:4 | r:4 | g:4 | b:4. */
export type PackedLight = number;

/** Read-only view of world voxels. Safe to hand to rendering and AI. */
export interface WorldView {
  /** Block at a position. Out-of-bounds and ungenerated both return AIR. */
  getBlock(x: number, y: number, z: number): BlockId;

  /** Packed light at a position. */
  getLight(x: number, y: number, z: number): PackedLight;

  /** Whether a position blocks movement. Derived from the block registry. */
  isSolid(x: number, y: number, z: number): boolean;

  /** Whether the containing sub-chunk is generated and resident. */
  isLoaded(x: number, y: number, z: number): boolean;
}

/**
 * Mutable world. Every mutation goes through here and is journalled, so it can
 * be replayed over regenerated terrain and later replicated to clients.
 */
export interface World extends WorldView {
  /**
   * Write a block and journal the edit.
   * @returns the previous BlockId, or null if the write was rejected
   *          (out of bounds, or the chunk is not loaded).
   */
  setBlock(x: number, y: number, z: number, id: BlockId): BlockId | null;

  /** Deterministic seed this world was generated from. */
  readonly seed: number;

  /** Current world time in ticks since world creation. */
  readonly tick: number;
}

/**
 * One journalled terrain modification. A save is `seed + these`, replayed over
 * deterministically regenerated base terrain — see docs/ARCHITECTURE.md §6.
 */
export interface BlockEdit {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly id: BlockId;
  /** Tick the edit was applied at, for ordering and later replication. */
  readonly tick: number;
}

/** Static per-block properties. Owned by the block registry (M1). */
export interface BlockDef {
  readonly id: BlockId;
  readonly name: string;
  readonly solid: boolean;
  readonly opaque: boolean;
  /** Seconds to break bare-handed; Infinity means unbreakable. */
  readonly hardness: number;
  /** Minimum tool tier required to yield a drop. 0 = hands. */
  readonly toolTier: number;
  /** Light this block emits, packed as r:4|g:4|b:4. 0 for non-emitters. */
  readonly emission: number;
}

/** Registry lookup. Implemented by M1, consumed everywhere. */
export interface BlockRegistry {
  get(id: BlockId): BlockDef;
  byName(name: string): BlockDef | undefined;
  readonly all: readonly BlockDef[];
}
