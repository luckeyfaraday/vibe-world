import { describe, expect, it } from "vitest";
import { CHUNK_SIZE } from "../../src/sim/world/constants";
import type { WorldgenWorkerClient } from "../../src/worldgen/client";
import { WorldgenChunkLoader } from "../../src/worldgen/client";
import type { WorldgenRequest } from "../../src/worldgen/types";

class ControlledWorker implements WorldgenWorkerClient {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly requests: WorldgenRequest[] = [];
  terminated = false;

  postMessage(message: WorldgenRequest): void { this.requests.push(message); }
  terminate(): void { this.terminated = true; }
  emit(value: unknown): void { this.onmessage?.({ data: value } as MessageEvent<unknown>); }
  fail(message: string): void { this.onerror?.({ message } as ErrorEvent); }
}

function generatedResponse(request: WorldgenRequest): Record<string, unknown> {
  return {
    type: "generated",
    requestId: request.requestId,
    cx: request.cx,
    cy: request.cy,
    cz: request.cz,
    blocks: new Uint16Array(CHUNK_SIZE ** 3).buffer,
    light: new Uint16Array(CHUNK_SIZE ** 3).buffer,
  };
}

describe("WorldgenChunkLoader failure contracts", () => {
  it("fails closed after a malformed worker response instead of accepting hung work", async () => {
    const workers: ControlledWorker[] = [];
    const loader = new WorldgenChunkLoader(7, () => {
      const worker = new ControlledWorker();
      workers.push(worker);
      return worker;
    }, 2);
    const first = loader.load({ cx: 1, cy: 1, cz: 1 });
    const second = loader.load({ cx: 2, cy: 1, cz: 1 });

    workers[0]!.emit({ type: "generated", requestId: "not-an-integer" });

    await expect(first).rejects.toThrow("valid request id");
    await expect(second).rejects.toThrow("valid request id");
    await expect(loader.load({ cx: 3, cy: 1, cz: 1 })).rejects.toThrow("stopped");
    expect(workers.every(({ terminated }) => terminated)).toBe(true);
  });

  it("replaces a cancelled active worker and dispatches the next queued chunk", async () => {
    const workers: ControlledWorker[] = [];
    const loader = new WorldgenChunkLoader(9, () => {
      const worker = new ControlledWorker();
      workers.push(worker);
      return worker;
    });
    const cancelled = loader.load({ cx: 1, cy: 1, cz: 1 });
    const next = loader.load({ cx: 2, cy: 1, cz: 1 });
    loader.cancel({ cx: 1, cy: 1, cz: 1 });

    await expect(cancelled).rejects.toThrow("cancelled");
    await Promise.resolve();
    expect(workers).toHaveLength(2);
    expect(workers[0]!.terminated).toBe(true);
    expect(workers[1]!.requests).toHaveLength(1);
    loader.terminate();
    await expect(next).rejects.toThrow("terminated");
  });

  it("marks stopped-loader rejections permanent so streamers fail closed", async () => {
    const workers: ControlledWorker[] = [];
    const loader = new WorldgenChunkLoader(11, () => {
      const worker = new ControlledWorker();
      workers.push(worker);
      return worker;
    });
    const inflight = loader.load({ cx: 1, cy: 1, cz: 1 });

    workers[0]!.emit({ type: "generated", requestId: "not-an-integer" });

    await expect(inflight).rejects.toMatchObject({ permanent: true });
    await expect(loader.load({ cx: 2, cy: 1, cz: 1 })).rejects.toMatchObject({
      permanent: true,
      message: "worldgen chunk loader is stopped",
    });
  });

  it("keeps an individual worker crash transient and retryable", async () => {
    const workers: ControlledWorker[] = [];
    const loader = new WorldgenChunkLoader(13, () => {
      const worker = new ControlledWorker();
      workers.push(worker);
      return worker;
    });
    const crashed = loader.load({ cx: 1, cy: 1, cz: 1 });
    workers[0]!.fail("worker crashed");
    await expect(crashed).rejects.toThrow("worker crashed");

    const retry = loader.load({ cx: 2, cy: 1, cz: 1 });
    expect(workers).toHaveLength(2);
    const request = workers[1]!.requests[0];
    expect(request).toBeDefined();
    workers[1]!.emit(generatedResponse(request!));
    await expect(retry).resolves.toBeDefined();
    loader.terminate();
  });
});
