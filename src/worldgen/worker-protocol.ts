import { generate } from "./generate";
import type { WorldgenRequest, WorldgenResponse } from "./types";

export interface WorldgenWorkerScope {
  onmessage: ((event: MessageEvent<WorldgenRequest>) => void) | null;
  postMessage(message: WorldgenResponse, transfer: Transferable[]): void;
}

function transferableCopy(data: Uint16Array): ArrayBuffer {
  const buffer = new ArrayBuffer(data.byteLength);
  new Uint16Array(buffer).set(data);
  return buffer;
}

export function handleWorldgenRequest(request: WorldgenRequest): WorldgenResponse {
  if (request.type !== "generate") throw new Error("unsupported worldgen worker request");
  const chunk = generate(request.seed, request.cx, request.cy, request.cz);
  const blockData = chunk.copyBlocks();
  const lightData = chunk.copyLight();
  return {
    type: "generated",
    requestId: request.requestId,
    cx: request.cx,
    cy: request.cy,
    cz: request.cz,
    blocks: transferableCopy(blockData),
    light: transferableCopy(lightData),
  };
}

/** Installs generation on a worker-like scope; kept injectable for headless tests. */
export function installWorldgenWorker(scope: WorldgenWorkerScope): void {
  scope.onmessage = (event): void => {
    const response = handleWorldgenRequest(event.data);
    scope.postMessage(response, [response.blocks, response.light]);
  };
}
