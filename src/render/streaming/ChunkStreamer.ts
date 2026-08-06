import * as THREE from "three";
import { CHUNK_SIZE, COLUMN_HEIGHT, WORLD_EXTENT } from "../../sim/world/constants";
import { PaletteSubChunk } from "../../sim/world/palette";
import type { BlockRegistry, ChunkPos } from "../../sim/world/types";
import { chunkKey, VoxelWorld, worldToChunk } from "../../sim/world/world";
import { MeshWorkerPool } from "../../workers/MeshWorkerPool";
import { ChunkCuller, type CullableChunk, type CullingStats } from "../culling/ChunkCuller";
import { BlockMaterialSet, geometryFromPackedMesh } from "../materials/BlockMaterial";
import { buildMeshingInput, meshDefinitionsFromRegistry } from "../meshing/neighborhood";
import { RENDER_GROUPS, type BlockMeshDef, type MeshingResult } from "../meshing/types";

export interface ChunkLoader {
  load(position: ChunkPos): Promise<PaletteSubChunk> | PaletteSubChunk;
  unload?(position: ChunkPos, chunk: PaletteSubChunk): void;
}

export interface ChunkStreamerOptions {
  readonly radius?: number;
  readonly loadsPerFrame?: number;
  readonly meshesPerFrame?: number;
  readonly uploadsPerFrame?: number;
  readonly uploadBudgetMs?: number;
  readonly definitions?: readonly BlockMeshDef[];
}

interface ResidentChunk extends CullableChunk {
  chunk: PaletteSubChunk;
  object: THREE.Group;
  connectivity: Uint8Array;
  drawCallCount: number;
  meshVersion: number;
}

interface LoadRequest {
  readonly position: ChunkPos;
  readonly distance: number;
}

interface UploadRequest {
  readonly key: string;
  readonly version: number;
  readonly result: MeshingResult;
}

/** Ring-prioritized column streaming with strict load, mesh-start and upload budgets. */
export class ChunkStreamer {
  readonly culler: ChunkCuller;
  private readonly radius: number;
  private readonly loadsPerFrame: number;
  private readonly meshesPerFrame: number;
  private readonly uploadsPerFrame: number;
  private readonly uploadBudgetMs: number;
  private readonly definitions: readonly BlockMeshDef[];
  private readonly resident = new Map<string, ResidentChunk>();
  private readonly desired = new Set<string>();
  private readonly loading = new Set<string>();
  private readonly loadQueue: LoadRequest[] = [];
  private readonly remeshQueue: string[] = [];
  private readonly remeshQueued = new Set<string>();
  private readonly uploadQueue: UploadRequest[] = [];
  private centerCx = Number.NaN;
  private centerCy = Number.NaN;
  private centerCz = Number.NaN;
  private disposed = false;
  private readonly unsubscribe: () => void;

  constructor(
    private readonly world: VoxelWorld,
    registry: BlockRegistry,
    private readonly scene: THREE.Scene,
    private readonly materials: BlockMaterialSet,
    private readonly workers: MeshWorkerPool,
    private readonly loader: ChunkLoader,
    options: ChunkStreamerOptions = {},
    culler = new ChunkCuller(),
  ) {
    this.radius = options.radius ?? 12;
    this.loadsPerFrame = options.loadsPerFrame ?? 2;
    this.meshesPerFrame = options.meshesPerFrame ?? 1;
    this.uploadsPerFrame = options.uploadsPerFrame ?? 2;
    this.uploadBudgetMs = options.uploadBudgetMs ?? 4;
    this.definitions = options.definitions ?? meshDefinitionsFromRegistry(registry);
    this.culler = culler;
    this.unsubscribe = world.subscribe((dirty) => {
      // World guarantees at most the edited chunk plus six touched neighbours.
      for (const position of dirty) this.queueRemesh(chunkKey(position.cx, position.cy, position.cz));
    });
  }

  get residentCount(): number {
    return this.resident.size;
  }

  get queuedUploads(): number {
    return this.uploadQueue.length;
  }

  get loadingCount(): number {
    return this.loading.size;
  }

  /** Call once per animation frame. Upload work is capped by count and elapsed time. */
  update(camera: THREE.Camera): CullingStats {
    if (this.disposed) throw new Error("chunk streamer is disposed");
    const cameraPosition = new THREE.Vector3();
    camera.getWorldPosition(cameraPosition);
    const cx = worldToChunk(cameraPosition.x);
    const cy = worldToChunk(cameraPosition.y);
    const cz = worldToChunk(cameraPosition.z);
    if (cx !== this.centerCx || cy !== this.centerCy || cz !== this.centerCz) this.rebuildRings(cx, cy, cz);
    this.startLoads();
    this.startMeshes();
    this.uploadMeshes();
    return this.culler.cull(camera, this.resident.values());
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    for (const resident of this.resident.values()) {
      this.disposeResident(resident);
      this.world.unloadChunk(resident.position);
      this.loader.unload?.(resident.position, resident.chunk);
    }
    this.resident.clear();
    this.desired.clear();
    this.loadQueue.length = 0;
    this.remeshQueue.length = 0;
    this.remeshQueued.clear();
    this.uploadQueue.length = 0;
  }

  private rebuildRings(cx: number, cameraCy: number, cz: number): void {
    this.centerCx = cx;
    this.centerCy = cameraCy;
    this.centerCz = cz;
    const next = new Set<string>();
    const requests: LoadRequest[] = [];
    const columnWidth = WORLD_EXTENT / CHUNK_SIZE;
    for (let dz = -this.radius; dz <= this.radius; dz += 1) {
      for (let dx = -this.radius; dx <= this.radius; dx += 1) {
        const columnDistance = Math.sqrt(dx * dx + dz * dz);
        if (columnDistance > this.radius) continue;
        const requestCx = cx + dx;
        const requestCz = cz + dz;
        if (requestCx < 0 || requestCx >= columnWidth || requestCz < 0 || requestCz >= columnWidth) continue;
        for (let cy = 0; cy < COLUMN_HEIGHT; cy += 1) {
          const position = { cx: requestCx, cy, cz: requestCz };
          const key = chunkKey(position.cx, position.cy, position.cz);
          next.add(key);
          const distance = Math.sqrt(columnDistance * columnDistance + (cy - cameraCy) ** 2);
          if (!this.resident.has(key) && !this.loading.has(key)) requests.push({ position, distance });
        }
      }
    }
    this.desired.clear();
    for (const key of next) this.desired.add(key);
    this.loadQueue.length = 0;
    this.loadQueue.push(...requests.sort((a, b) => a.distance - b.distance || a.position.cy - b.position.cy));

    for (const [key, resident] of this.resident) {
      if (next.has(key)) continue;
      this.disposeResident(resident);
      this.resident.delete(key);
      this.world.unloadChunk(resident.position);
      this.loader.unload?.(resident.position, resident.chunk);
      this.remeshQueued.delete(key);
      this.queueLoadedNeighbours(resident.position);
    }
  }

  private startLoads(): void {
    for (let count = 0; count < this.loadsPerFrame; count += 1) {
      const request = this.loadQueue.shift();
      if (!request) return;
      const key = chunkKey(request.position.cx, request.position.cy, request.position.cz);
      if (!this.desired.has(key) || this.loading.has(key) || this.resident.has(key)) {
        count -= 1;
        continue;
      }
      this.loading.add(key);
      let retry = false;
      void Promise.resolve().then(() => this.loader.load(request.position)).then((chunk) => {
        if (this.disposed || !this.desired.has(key)) {
          this.loader.unload?.(request.position, chunk);
          return;
        }
        let object: THREE.Group | undefined;
        try {
          if (!this.world.loadChunk(request.position, chunk)) {
            this.loader.unload?.(request.position, chunk);
            return;
          }
          object = new THREE.Group();
          object.position.set(
            request.position.cx * CHUNK_SIZE,
            request.position.cy * CHUNK_SIZE,
            request.position.cz * CHUNK_SIZE,
          );
          object.frustumCulled = false;
          this.scene.add(object);
          this.resident.set(key, {
            position: request.position,
            chunk,
            object,
            connectivity: new Uint8Array(6),
            drawCallCount: 0,
            meshVersion: 0,
          });
          this.queueRemesh(key);
          this.queueLoadedNeighbours(request.position);
        } catch (error) {
          this.resident.delete(key);
          if (object) this.scene.remove(object);
          try {
            this.world.unloadChunk(request.position);
          } finally {
            this.loader.unload?.(request.position, chunk);
          }
          throw error;
        }
      }).catch((error: unknown) => {
        console.error("chunk load failed", request.position, error);
        retry = true;
      }).finally(() => {
        this.loading.delete(key);
        if (retry && !this.disposed && this.desired.has(key) && !this.resident.has(key)) {
          this.queueLoad(request);
        }
      });
    }
  }

  private startMeshes(): void {
    for (let count = 0; count < this.meshesPerFrame; count += 1) {
      const key = this.remeshQueue.shift();
      if (!key) return;
      this.remeshQueued.delete(key);
      const resident = this.resident.get(key);
      if (!resident) {
        count -= 1;
        continue;
      }
      const version = ++resident.meshVersion;
      const input = buildMeshingInput(this.world, resident.position, this.definitions);
      void this.workers.mesh(input).then((result) => {
        if (this.resident.get(key)?.meshVersion === version) this.uploadQueue.push({ key, version, result });
      }).catch((error: unknown) => {
        console.error("chunk mesh failed", resident.position, error);
        if (this.resident.get(key)?.meshVersion === version) this.queueRemesh(key);
      });
    }
  }

  private uploadMeshes(): void {
    const started = performance.now();
    for (let count = 0; count < this.uploadsPerFrame; count += 1) {
      if (count > 0 && performance.now() - started >= this.uploadBudgetMs) return;
      const upload = this.uploadQueue.shift();
      if (!upload) return;
      const resident = this.resident.get(upload.key);
      if (!resident || resident.meshVersion !== upload.version) {
        count -= 1;
        continue;
      }
      for (const child of [...resident.object.children]) {
        resident.object.remove(child);
        if (child instanceof THREE.Mesh) child.geometry.dispose();
      }
      let drawCalls = 0;
      for (let index = 0; index < RENDER_GROUPS.length; index += 1) {
        const packed = upload.result.groups[index];
        const renderGroup = RENDER_GROUPS[index];
        if (!packed || !renderGroup || packed.indexCount === 0) continue;
        const mesh = new THREE.Mesh(geometryFromPackedMesh(packed), this.materials.material(renderGroup));
        mesh.frustumCulled = false;
        mesh.renderOrder = renderGroup === "transparent" || renderGroup === "water" ? 1 : 0;
        resident.object.add(mesh);
        drawCalls += 1;
      }
      resident.connectivity = upload.result.connectivity;
      resident.drawCallCount = drawCalls;
    }
  }

  private queueRemesh(key: string): void {
    if (this.remeshQueued.has(key) || !this.resident.has(key)) return;
    this.remeshQueued.add(key);
    this.remeshQueue.push(key);
  }

  private queueLoad(request: LoadRequest): void {
    const key = chunkKey(request.position.cx, request.position.cy, request.position.cz);
    if (this.loadQueue.some(({ position }) => chunkKey(position.cx, position.cy, position.cz) === key)) return;
    const insertion = this.loadQueue.findIndex(({ distance }) => distance > request.distance);
    if (insertion === -1) this.loadQueue.push(request);
    else this.loadQueue.splice(insertion, 0, request);
  }

  private queueLoadedNeighbours(position: ChunkPos): void {
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
      this.queueRemesh(chunkKey(position.cx + dx, position.cy + dy, position.cz + dz));
    }
  }

  private disposeResident(resident: ResidentChunk): void {
    this.scene.remove(resident.object);
    for (const child of resident.object.children) {
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    }
  }
}

/** Small deterministic terrain loader useful for the dev page and smoke tests. */
export class LayeredChunkLoader implements ChunkLoader {
  load(position: ChunkPos): PaletteSubChunk {
    if (position.cy === 0) return new PaletteSubChunk(1);
    if (position.cy > 2) return new PaletteSubChunk(0);
    const chunk = new PaletteSubChunk(0);
    const baseY = position.cy * CHUNK_SIZE;
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        const surface = 62 + Math.floor(4 * Math.sin((position.cx * CHUNK_SIZE + x) * 0.035)
          + 3 * Math.cos((position.cz * CHUNK_SIZE + z) * 0.041));
        for (let y = 0; y < CHUNK_SIZE; y += 1) {
          const worldY = baseY + y;
          if (worldY <= surface) chunk.set(x, y, z, worldY === surface ? 3 : 2);
          if (worldY <= surface) chunk.setLight(x, y, z, 0xf000);
        }
      }
    }
    return chunk;
  }
}
