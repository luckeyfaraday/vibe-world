import type { MeshingInput, MeshingResult } from "../render/meshing/types";

export interface MeshWorkerRequest {
  readonly id: number;
  readonly input: MeshingInput;
}

export interface MeshWorkerSuccess {
  readonly id: number;
  readonly result: MeshingResult;
}

export interface MeshWorkerFailure {
  readonly id: number;
  readonly error: string;
}

export type MeshWorkerResponse = MeshWorkerSuccess | MeshWorkerFailure;

export function resultTransferList(result: MeshingResult): Transferable[] {
  const transfers: Transferable[] = [result.connectivity.buffer];
  for (const group of result.groups) transfers.push(group.attr0, group.attr1, group.indices);
  return transfers;
}
