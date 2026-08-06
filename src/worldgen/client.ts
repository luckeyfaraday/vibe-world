import { CHUNK_SIZE } from "../sim/world/constants";
import { blockIndex, PaletteSubChunk } from "../sim/world/palette";
import type { ChunkPos } from "../sim/world/types";
import type { WorldgenRequest } from "./types";

export interface WorldgenWorkerClient {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: WorldgenRequest): void;
  terminate(): void;
}

export type WorldgenWorkerFactory = (entry: URL) => WorldgenWorkerClient;

interface PendingLoad {
  readonly position: ChunkPos;
  readonly resolve: (chunk: PaletteSubChunk) => void;
  readonly reject: (reason: Error) => void;
}

function defaultWorkerFactory(entry: URL): WorldgenWorkerClient {
  return new Worker(entry, { type: "module", name: "worldgen" });
}

function chunkFromTransfer(blocksBuffer: ArrayBuffer, lightBuffer: ArrayBuffer): PaletteSubChunk {
  const blocks = new Uint16Array(blocksBuffer);
  const light = new Uint16Array(lightBuffer);
  if (blocks.length !== CHUNK_SIZE ** 3 || light.length !== CHUNK_SIZE ** 3) {
    throw new RangeError("worldgen worker returned a malformed sub-chunk");
  }
  const chunk = new PaletteSubChunk(blocks[0]);
  for (let y = 0; y < CHUNK_SIZE; y += 1) {
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        const index = blockIndex(x, y, z);
        const block = blocks[index];
        const packedLight = light[index];
        if (block !== undefined && block !== blocks[0]) chunk.set(x, y, z, block);
        if (packedLight !== undefined && packedLight !== 0) chunk.setLight(x, y, z, packedLight);
      }
    }
  }
  return chunk;
}

/**
 * Production ChunkLoader-shaped adapter. Its default factory starts the actual
 * `worker.ts` module, while the factory seam keeps the adapter headless-testable.
 */
export class WorldgenChunkLoader {
  private readonly worker: WorldgenWorkerClient;
  private readonly pending = new Map<number, PendingLoad>();
  private nextRequestId = 1;
  private stopped = false;

  constructor(
    readonly seed: number,
    factory: WorldgenWorkerFactory = defaultWorkerFactory,
  ) {
    if (!Number.isFinite(seed)) throw new RangeError("world seed must be finite");
    this.worker = factory(new URL("./worker.ts", import.meta.url));
    this.worker.onmessage = (event): void => this.receive(event.data);
    this.worker.onerror = (event): void => this.failAll(new Error(event.message || "worldgen worker failed"));
  }

  load(position: ChunkPos): Promise<PaletteSubChunk> {
    if (this.stopped) return Promise.reject(new Error("worldgen chunk loader is stopped"));
    return new Promise((resolve, reject) => {
      const requestId = this.nextRequestId++;
      this.pending.set(requestId, { position: Object.freeze({ ...position }), resolve, reject });
      try {
        this.worker.postMessage({
          type: "generate",
          requestId,
          seed: this.seed,
          cx: position.cx,
          cy: position.cy,
          cz: position.cz,
        });
      } catch (error) {
        this.pending.delete(requestId);
        reject(error instanceof Error ? error : new Error("worldgen worker request failed"));
      }
    });
  }

  terminate(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.worker.terminate();
    this.failAll(new Error("worldgen chunk loader terminated"));
  }

  private receive(value: unknown): void {
    if (!isRecord(value) || !Number.isSafeInteger(value.requestId)) {
      this.failAll(new Error("worldgen worker returned a response without a valid request id"));
      return;
    }
    const requestId = value.requestId as number;
    const pending = this.pending.get(requestId);
    if (!pending) {
      this.failAll(new Error(`worldgen worker returned unknown request id ${requestId}`));
      return;
    }
    this.pending.delete(requestId);
    try {
      if (value.type !== "generated") throw new TypeError("worldgen worker returned an unexpected response type");
      const { position } = pending;
      if (value.cx !== position.cx || value.cy !== position.cy || value.cz !== position.cz) {
        throw new RangeError("worldgen worker returned coordinates for a different sub-chunk");
      }
      if (!(value.blocks instanceof ArrayBuffer) || !(value.light instanceof ArrayBuffer)) {
        throw new TypeError("worldgen worker response is missing transferable buffers");
      }
      pending.resolve(chunkFromTransfer(value.blocks, value.light));
    } catch (error) {
      pending.reject(error instanceof Error ? error : new Error("invalid worldgen worker response"));
    }
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
