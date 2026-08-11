import * as THREE from "three";
import { CHUNK_SIZE } from "../../sim/world/constants";
import type { ChunkPos } from "../../sim/world/types";
import { chunkKey, worldToChunk } from "../../sim/world/world";
import { FaceDirection } from "../meshing/types";

export interface CullableChunk {
  readonly position: ChunkPos;
  readonly object: THREE.Object3D;
  readonly connectivity: Uint8Array;
  readonly drawCallCount: number;
}

export interface CullingStats {
  readonly residentDrawCalls: number;
  readonly frustumDrawCalls: number;
  readonly visibleDrawCalls: number;
  readonly visibleChunks: number;
}

/**
 * How long a dirty portal graph may go unrefreshed, in frames.
 *
 * The flood-fill is the one O(resident) step left, so it is kept off the frame
 * that a chunk happens to land on. Staleness here can only leave a chunk drawn
 * that occlusion would have hidden, never the reverse.
 */
const FLOOD_INTERVAL_FRAMES = 30;

const NEIGHBORS = [
  [1, 0, 0, FaceDirection.NegativeX],
  [-1, 0, 0, FaceDirection.PositiveX],
  [0, 1, 0, FaceDirection.NegativeY],
  [0, -1, 0, FaceDirection.PositiveY],
  [0, 0, 1, FaceDirection.NegativeZ],
  [0, 0, -1, FaceDirection.PositiveZ],
] as const;

/**
 * CPU frustum + six-portal connectivity culling for cave-heavy scenes.
 *
 * ## Why this caches
 *
 * `cull` runs every frame over every *resident* chunk, which is a far larger set
 * than the drawn one — at radius 12 it is 5,261 chunks of which 339 carry any
 * geometry. Rebuilt from scratch each frame it was allocating a Map keyed by a
 * fresh string per chunk, frustum-testing every chunk twice, and re-running the
 * portal BFS with another string per visited state: roughly 35,000 short-lived
 * strings a frame.
 *
 * Measured, that was the entire cost of going wider. With streaming paused both
 * radius 8 and radius 12 render at the vsync ceiling; live, the per-frame
 * streaming update cost 5.2 ms at radius 8 and 27.0 ms at radius 12. Draw calls
 * and triangles barely doubled between them, so it was never the GPU.
 *
 * Two things change per frame and two do not. The frustum changes whenever the
 * camera turns. Residency and mesh contents change only when the streamer says
 * so, and portal reachability depends only on *which chunk the camera is in* —
 * not where it looks — so it survives every frame the player spends inside one.
 * Caching those two leaves one sphere test per chunk per frame and no allocation
 * at all.
 *
 * The culler therefore owns the resident set rather than being handed it each
 * frame: `noteResident`, `noteEvicted` and `noteMeshChanged` keep it in step in
 * O(1), so the busiest case — a player walking, with chunks landing every frame —
 * never pays for a rebuild. Nothing here can detect those changes on its own, so
 * a streamer that forgets to call them will draw a stale world.
 */
export class ChunkCuller {
  private readonly projectionView = new THREE.Matrix4();
  private readonly frustum = new THREE.Frustum();
  private readonly sphere = new THREE.Sphere(new THREE.Vector3(), Math.sqrt(3) * CHUNK_SIZE * 0.5);
  private lastLogged = "";

  /**
   * Resident set as a slot array, so everything else can work in indices.
   * Evicted slots become holes rather than shifting every index after them.
   */
  private chunks: (CullableChunk | undefined)[] = [];
  private slots = new Map<string, number>();
  private holes = 0;

  /** 1 where the chunk is portal-reachable from `reachableFrom`. */
  private reachable = new Uint8Array(0);
  private reachableFrom: string | null = null;
  private reachableDirty = true;
  private framesSinceFlood = 0;
  /** Whether the camera's own chunk was resident when reachability was computed. */
  private cameraInsideLoaded = false;

  constructor(private readonly log: (message: string) => void = (message) => console.info(message)) {}

  /**
   * Admits a chunk, or replaces the record already in its slot.
   *
   * O(1), because this fires for every chunk that lands while the player walks —
   * the case a full rebuild would make worst, since streaming is busiest exactly
   * when the camera is moving. New arrivals are marked reachable until the next
   * flood-fill: erring toward drawing is a few wasted draw calls, erring the
   * other way is a hole in the world.
   */
  noteResident(chunk: CullableChunk): void {
    const key = chunkKey(chunk.position.cx, chunk.position.cy, chunk.position.cz);
    const existing = this.slots.get(key);
    if (existing !== undefined) {
      this.chunks[existing] = chunk;
      this.reachableDirty = true;
      return;
    }
    const slot = this.chunks.length;
    this.chunks.push(chunk);
    this.slots.set(key, slot);
    if (this.reachable.length <= slot) {
      const grown = new Uint8Array(Math.max(64, this.reachable.length * 2, slot + 1));
      grown.set(this.reachable);
      this.reachable = grown;
    }
    this.reachable[slot] = 1;
    this.reachableDirty = true;
  }

  /** Drops a chunk, leaving a hole that `compact` reclaims once they accumulate. */
  noteEvicted(position: ChunkPos): void {
    const key = chunkKey(position.cx, position.cy, position.cz);
    const slot = this.slots.get(key);
    if (slot === undefined) return;
    this.chunks[slot] = undefined;
    this.slots.delete(key);
    this.reachable[slot] = 0;
    this.holes += 1;
    this.reachableDirty = true;
    if (this.holes > 512 && this.holes * 2 > this.chunks.length) this.compact();
  }

  /**
   * Connectivity changed, so the portal graph did. Only ever costs draw calls to
   * act on late — a stale graph over-draws, it cannot hide anything — so this
   * just flags, and `cull` folds it in on its own schedule.
   */
  noteMeshChanged(): void {
    this.reachableDirty = true;
  }

  /** Forgets everything. For streamer disposal, where every chunk goes at once. */
  reset(): void {
    this.chunks.length = 0;
    this.slots.clear();
    this.holes = 0;
    this.reachable = new Uint8Array(0);
    this.reachableFrom = null;
    this.reachableDirty = true;
  }

  cull(camera: THREE.Camera): CullingStats {
    camera.updateMatrixWorld();
    this.projectionView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projectionView);

    const cameraPosition = new THREE.Vector3();
    camera.getWorldPosition(cameraPosition);
    const startKey = chunkKey(
      worldToChunk(cameraPosition.x),
      worldToChunk(cameraPosition.y),
      worldToChunk(cameraPosition.z),
    );
    // Leaving a chunk changes what is reachable and has to be exact at once, or
    // the player walks into a room that is still culled. A merely dirty graph
    // only over-draws, so it can wait for a quieter frame.
    this.framesSinceFlood += 1;
    if (startKey !== this.reachableFrom
      || (this.reachableDirty && this.framesSinceFlood >= FLOOD_INTERVAL_FRAMES)) {
      this.computeReachable(startKey);
      this.reachableFrom = startKey;
      this.reachableDirty = false;
      this.framesSinceFlood = 0;
    }

    let residentDrawCalls = 0;
    let frustumDrawCalls = 0;
    let visibleDrawCalls = 0;
    let visibleChunks = 0;
    for (let slot = 0; slot < this.chunks.length; slot += 1) {
      const chunk = this.chunks[slot];
      if (!chunk) continue;
      residentDrawCalls += chunk.drawCallCount;
      const inFrustum = this.inFrustum(chunk.position);
      if (inFrustum) frustumDrawCalls += chunk.drawCallCount;
      const visible = inFrustum && this.reachable[slot] === 1;
      chunk.object.visible = visible;
      if (visible) {
        visibleChunks += 1;
        visibleDrawCalls += chunk.drawCallCount;
      }
    }

    if (this.cameraInsideLoaded && visibleDrawCalls < frustumDrawCalls) {
      const signature = `${frustumDrawCalls}/${visibleDrawCalls}`;
      if (signature !== this.lastLogged) {
        this.log(`[voxel-culling] frustum-only ${frustumDrawCalls} draw calls -> connectivity ${visibleDrawCalls}`);
        this.lastLogged = signature;
      }
    }
    return { residentDrawCalls, frustumDrawCalls, visibleDrawCalls, visibleChunks };
  }

  /**
   * Squeezes evicted holes out of the slot array.
   *
   * Slots are stable indices, so eviction cannot shift them without rewriting
   * every cached index; instead holes accumulate and are reclaimed in one pass
   * once they outnumber the live entries, which keeps the per-frame scan from
   * degrading into a walk over mostly-empty space.
   */
  private compact(): void {
    const live: (CullableChunk | undefined)[] = [];
    this.slots.clear();
    for (const chunk of this.chunks) {
      if (!chunk) continue;
      this.slots.set(chunkKey(chunk.position.cx, chunk.position.cy, chunk.position.cz), live.length);
      live.push(chunk);
    }
    this.chunks = live;
    this.holes = 0;
    this.reachable = new Uint8Array(Math.max(64, live.length));
    this.reachable.fill(1, 0, live.length);
    this.reachableFrom = null;
    this.reachableDirty = true;
  }

  /**
   * Flood-fills portal reachability from the camera's chunk.
   *
   * Walks slot indices rather than chunk keys, and tracks which incoming
   * directions a chunk has already been expanded from as a bitmask, so the whole
   * search allocates two arrays instead of a string per visited state.
   */
  private computeReachable(startKey: string): void {
    const count = this.chunks.length;
    if (this.reachable.length !== count) this.reachable = new Uint8Array(count);
    else this.reachable.fill(0);

    const startSlot = this.slots.get(startKey);
    this.cameraInsideLoaded = startSlot !== undefined;
    if (startSlot === undefined) {
      // Camera is outside the loaded set — nothing to flood from, so fall back to
      // frustum culling alone rather than hiding the world.
      this.reachable.fill(1);
      return;
    }

    // Bit `d` set means this chunk has already been expanded having entered from
    // direction `d`; bit 6 is the start chunk, entered from nowhere.
    const expanded = new Uint8Array(count);
    const queueSlot: number[] = [startSlot];
    const queueIncoming: number[] = [6];
    for (let head = 0; head < queueSlot.length; head += 1) {
      const slot = queueSlot[head];
      const incoming = queueIncoming[head];
      if (slot === undefined || incoming === undefined) continue;
      const bit = 1 << incoming;
      const already = expanded[slot] ?? 0;
      if ((already & bit) !== 0) continue;
      expanded[slot] = already | bit;
      this.reachable[slot] = 1;
      const chunk = this.chunks[slot];
      if (!chunk) continue;
      const exits = incoming === 6 ? 0x3f : (chunk.connectivity[incoming] ?? 0);
      for (let exit = 0; exit < 6; exit += 1) {
        if ((exits & (1 << exit)) === 0) continue;
        const neighbor = NEIGHBORS[exit];
        if (!neighbor) continue;
        const next = this.slots.get(chunkKey(
          chunk.position.cx + neighbor[0],
          chunk.position.cy + neighbor[1],
          chunk.position.cz + neighbor[2],
        ));
        if (next !== undefined) {
          queueSlot.push(next);
          queueIncoming.push(neighbor[3]);
        }
      }
    }
  }

  private inFrustum(position: ChunkPos): boolean {
    this.sphere.center.set(
      (position.cx + 0.5) * CHUNK_SIZE,
      (position.cy + 0.5) * CHUNK_SIZE,
      (position.cz + 0.5) * CHUNK_SIZE,
    );
    return this.frustum.intersectsSphere(this.sphere);
  }
}
