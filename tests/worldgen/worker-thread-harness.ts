import type { WorldgenRequest, WorldgenResponse } from "../../src/worldgen/types";
import type { WorldgenWorkerScope } from "../../src/worldgen/worker-protocol";
import { parentPort } from "node:worker_threads";

interface ParentPort {
  on(event: "message", listener: (message: WorldgenRequest) => void): void;
  postMessage(message: WorldgenResponse, transfer: readonly ArrayBuffer[]): void;
}

const port = parentPort as ParentPort | null;
if (!port) throw new Error("worldgen worker harness requires a parent port");

const scope: WorldgenWorkerScope = {
  onmessage: null,
  postMessage(message, transfer): void {
    port.postMessage(message, transfer as readonly ArrayBuffer[]);
  },
};

// Install the same global binding a browser worker provides, then execute the
// actual production entry module. The shim only adapts Node's isolated worker
// transport; generation and transfer behavior remain production code.
(globalThis as unknown as { self: WorldgenWorkerScope }).self = scope;
await import("../../src/worldgen/worker");
port.on("message", (message) => {
  scope.onmessage?.({ data: message } as MessageEvent<WorldgenRequest>);
});
