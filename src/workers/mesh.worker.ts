/// <reference lib="webworker" />

import { meshSubChunk } from "../render/meshing/greedy";
import { resultTransferList, type MeshWorkerRequest, type MeshWorkerResponse } from "./mesh-protocol";

const worker = globalThis as unknown as DedicatedWorkerGlobalScope;

worker.onmessage = (event: MessageEvent<MeshWorkerRequest>) => {
  const { id, input } = event.data;
  try {
    const result = meshSubChunk(input);
    const response: MeshWorkerResponse = { id, result };
    worker.postMessage(response, resultTransferList(result));
  } catch (error) {
    const response: MeshWorkerResponse = {
      id,
      error: error instanceof Error ? error.message : String(error),
    };
    worker.postMessage(response);
  }
};

export {};
