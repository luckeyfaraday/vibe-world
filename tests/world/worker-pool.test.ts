import { describe, expect, it } from "vitest";
import { MeshWorkerPool } from "../../src/workers/MeshWorkerPool";
import type { MeshWorkerRequest, MeshWorkerResponse } from "../../src/workers/mesh-protocol";
import { PADDED_CHUNK_VOLUME, type MeshingInput, type MeshingResult, type PackedMeshGroup } from "../../src/render/meshing/types";

function input(): MeshingInput {
  return {
    position: { cx: 1, cy: 2, cz: 3 },
    blocks: new Uint16Array(PADDED_CHUNK_VOLUME),
    light: new Uint16Array(PADDED_CHUNK_VOLUME),
    tables: {
      opaque: new Uint8Array(1),
      group: new Uint8Array(1),
      color: new Uint8Array(3),
      colorJitter: new Uint8Array(1),
      columnShade: new Uint8Array(1),
      sway: new Uint8Array(1),
    },
  };
}

function result(position: MeshingInput["position"]): MeshingResult {
  const group = (): PackedMeshGroup => ({
    attr0: new ArrayBuffer(0),
    attr1: new ArrayBuffer(0),
    attr2: new ArrayBuffer(0),
    indices: new ArrayBuffer(0),
    vertexCount: 0,
    indexCount: 0,
  });
  return { position, groups: [group(), group(), group(), group()], connectivity: new Uint8Array(6) };
}

class MockWorker {
  onmessage: ((event: MessageEvent<MeshWorkerResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  terminated = false;

  private held: MeshWorkerRequest | undefined;

  constructor(private readonly modes: ("hold" | "throw" | "error" | "success")[]) {}

  postMessage(message: MeshWorkerRequest): void {
    const mode = this.modes.shift() ?? "success";
    if (mode === "hold") {
      this.held = message;
      return;
    }
    if (mode === "throw") throw new Error("postMessage exploded");
    if (mode === "error") {
      queueMicrotask(() => this.onerror?.({ message: "worker exploded", preventDefault() {} } as ErrorEvent));
      return;
    }
    queueMicrotask(() => this.onmessage?.({
      data: { id: message.id, result: result(message.input.position) },
    } as MessageEvent<MeshWorkerResponse>));
  }

  resolveHeld(): void {
    const message = this.held;
    if (!message) throw new Error("worker has no held request");
    this.held = undefined;
    queueMicrotask(() => this.onmessage?.({
      data: { id: message.id, result: result(message.input.position) },
    } as MessageEvent<MeshWorkerResponse>));
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe("MeshWorkerPool recovery", () => {
  it("replaces synchronously and asynchronously failed workers and drains queued work", async () => {
    const modes = [["hold", "throw"], ["error"], ["success"]] as const;
    const created: MockWorker[] = [];
    const pool = new MeshWorkerPool(1, () => {
      const worker = new MockWorker([...(modes[created.length] ?? ["success"])]);
      created.push(worker);
      return worker as unknown as Worker;
    });

    const held = pool.mesh(input());
    const synchronousFailure = pool.mesh(input());
    const asynchronousFailure = pool.mesh(input());
    const queued = pool.mesh(input());
    expect(pool.pending).toBe(4);

    created[0]?.resolveHeld();
    await expect(held).resolves.toMatchObject({ position: { cx: 1, cy: 2, cz: 3 } });
    await expect(synchronousFailure).rejects.toThrow("postMessage exploded");
    await expect(asynchronousFailure).rejects.toThrow("worker exploded");
    await expect(queued).resolves.toMatchObject({ position: { cx: 1, cy: 2, cz: 3 } });

    expect(created).toHaveLength(3);
    expect(created[0]?.terminated).toBe(true);
    expect(created[1]?.terminated).toBe(true);
    expect(pool.pending).toBe(0);
    pool.terminate();
    expect(created[2]?.terminated).toBe(true);
  });
});
