import type { BlockId, ChunkPos } from "../../sim/world/types";

export const PADDED_CHUNK_SIZE = 34;
export const PADDED_CHUNK_VOLUME = PADDED_CHUNK_SIZE ** 3;

export const RENDER_GROUPS = ["opaque", "cutout", "transparent", "water"] as const;
export type RenderGroup = (typeof RENDER_GROUPS)[number];

export const enum FaceDirection {
  PositiveX = 0,
  NegativeX = 1,
  PositiveY = 2,
  NegativeY = 3,
  PositiveZ = 4,
  NegativeZ = 5,
}

export interface BlockMeshDef {
  readonly id: BlockId;
  readonly opaque: boolean;
  readonly group: RenderGroup;
  /** Texture array layers in +x, -x, +y, -y, +z, -z order. */
  readonly textureLayers: readonly [number, number, number, number, number, number];
}

export interface MeshingTables {
  /** 1 when a block fully occludes an adjacent face. Indexed by BlockId. */
  readonly opaque: Uint8Array;
  /** Index into RENDER_GROUPS. Indexed by BlockId. */
  readonly group: Uint8Array;
  /** Six texture layers per BlockId. */
  readonly textureLayers: Uint16Array;
}

export interface MeshingInput {
  readonly position: ChunkPos;
  /** A 34³ dense neighborhood: the target chunk plus a one-block border. */
  readonly blocks: Uint16Array;
  readonly light: Uint16Array;
  readonly tables: MeshingTables;
}

export interface PackedMeshGroup {
  /** Packed position/normal/AO/corner words, one uint32 per vertex. */
  readonly attr0: ArrayBuffer;
  /** Packed texture-layer/light words, one uint32 per vertex. */
  readonly attr1: ArrayBuffer;
  readonly indices: ArrayBuffer;
  readonly vertexCount: number;
  readonly indexCount: number;
}

export interface MeshingResult {
  readonly position: ChunkPos;
  readonly groups: readonly [PackedMeshGroup, PackedMeshGroup, PackedMeshGroup, PackedMeshGroup];
  /** For each entry face, a bit mask of reachable exit faces through air. */
  readonly connectivity: Uint8Array;
}

export function paddedIndex(x: number, y: number, z: number): number {
  return x + PADDED_CHUNK_SIZE * (z + PADDED_CHUNK_SIZE * y);
}

export function createMeshingTables(definitions: readonly BlockMeshDef[]): MeshingTables {
  let maxId = 0;
  for (const definition of definitions) maxId = Math.max(maxId, definition.id);
  const opaque = new Uint8Array(maxId + 1);
  const group = new Uint8Array(maxId + 1);
  const textureLayers = new Uint16Array((maxId + 1) * 6);
  for (const definition of definitions) {
    opaque[definition.id] = definition.opaque ? 1 : 0;
    group[definition.id] = Math.max(0, RENDER_GROUPS.indexOf(definition.group));
    for (let face = 0; face < 6; face += 1) {
      textureLayers[definition.id * 6 + face] = definition.textureLayers[face] ?? 0;
    }
  }
  return { opaque, group, textureLayers };
}
