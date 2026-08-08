import { AIR } from "../../sim/world/types";
import { CHUNK_SIZE, CHUNK_VOLUME } from "../../sim/world/constants";
import { packColor, packMaterialLight, packVertex } from "./packing";
import { SHADE_COUNT, shadeIndexAt } from "../materials/palette";
import {
  FaceDirection,
  PADDED_CHUNK_SIZE,
  RENDER_GROUPS,
  paddedIndex,
  type MeshingInput,
  type MeshingResult,
  type PackedMeshGroup,
} from "./types";

type Axis = 0 | 1 | 2;
type Vector3 = readonly [number, number, number];

interface FaceConfig {
  readonly normal: Vector3;
  readonly axis: Axis;
  readonly uAxis: Axis;
  readonly vAxis: Axis;
}

interface MaskCell {
  readonly key: string;
  readonly group: number;
  readonly color: number;
  readonly light: number;
  /** Bends in the wind; `bladeRoot` is then the chunk-local y it is rooted at. */
  readonly sways: boolean;
  readonly bladeRoot: number;
  readonly ao: readonly [number, number, number, number];
}

interface GroupBuilder {
  readonly attr0: number[];
  readonly attr1: number[];
  readonly attr2: number[];
  readonly indices: number[];
}

/**
 * Albedo for one voxel: the block's base colour, brightened or darkened by the
 * shade of the 2x2x2 cell it sits in. Coherent by cell rather than per voxel so
 * that greedy runs still merge — see materials/palette.ts.
 */
function voxelColor(input: MeshingInput, id: number, worldX: number, worldY: number, worldZ: number): number {
  const base = input.tables.color;
  const jitter = (input.tables.colorJitter[id] ?? 0) / 255;
  const shade = shadeIndexAt(worldX, worldY, worldZ, (input.tables.columnShade[id] ?? 0) === 1);
  const scale = 1 + (shade / (SHADE_COUNT - 1) - 0.5) * jitter;
  const channel = (offset: number): number => {
    const value = Math.round((base[id * 3 + offset] ?? 0) * scale);
    return value < 0 ? 0 : value > 255 ? 255 : value;
  };
  return packColor(channel(0), channel(1), channel(2));
}

const FACE_CONFIGS: readonly FaceConfig[] = [
  { normal: [1, 0, 0], axis: 0, uAxis: 1, vAxis: 2 },
  { normal: [-1, 0, 0], axis: 0, uAxis: 2, vAxis: 1 },
  { normal: [0, 1, 0], axis: 1, uAxis: 2, vAxis: 0 },
  { normal: [0, -1, 0], axis: 1, uAxis: 0, vAxis: 2 },
  { normal: [0, 0, 1], axis: 2, uAxis: 0, vAxis: 1 },
  { normal: [0, 0, -1], axis: 2, uAxis: 1, vAxis: 0 },
];

function sample(data: Uint16Array, x: number, y: number, z: number): number {
  return data[paddedIndex(x + 1, y + 1, z + 1)] ?? 0;
}

function opaque(input: MeshingInput, id: number): boolean {
  return (input.tables.opaque[id] ?? (id === AIR ? 0 : 1)) !== 0;
}

function vertexAo(input: MeshingInput, block: Vector3, config: FaceConfig, uSign: number, vSign: number): number {
  const exterior: [number, number, number] = [
    block[0] + config.normal[0],
    block[1] + config.normal[1],
    block[2] + config.normal[2],
  ];
  const sideU: [number, number, number] = [...exterior];
  const sideV: [number, number, number] = [...exterior];
  sideU[config.uAxis] += uSign;
  sideV[config.vAxis] += vSign;
  const diagonal: [number, number, number] = [...sideU];
  diagonal[config.vAxis] += vSign;
  const a = opaque(input, sample(input.blocks, sideU[0], sideU[1], sideU[2]));
  const b = opaque(input, sample(input.blocks, sideV[0], sideV[1], sideV[2]));
  const c = opaque(input, sample(input.blocks, diagonal[0], diagonal[1], diagonal[2]));
  return a && b ? 3 : Number(a) + Number(b) + Number(c);
}

/**
 * The y a blade is rooted at, in chunk-local space.
 *
 * The wind displacement has to be a function of the *vertex*, not the voxel. A
 * per-voxel sway moves the whole blade rigidly, tearing it off the ground — and
 * the ground's top face is culled underneath, so the gap shows straight through
 * the world. Stacked voxels of one blade would each move differently too,
 * cracking it open along its length.
 *
 * Emitting a per-vertex rise above this root fixes both: two coincident
 * vertices, whichever voxel they came from, compute the same rise and so the
 * same displacement, and rise 0 at the root never moves at all.
 */
function rootOf(input: MeshingInput, id: number, x: number, y: number, z: number): number {
  let below = 0;
  while (below < 15 && sample(input.blocks, x, y - below - 1, z) === id) below += 1;
  return y - below;
}

function buildCell(input: MeshingInput, face: FaceDirection, d: number, u: number, v: number): MaskCell | null {
  const config = FACE_CONFIGS[face];
  if (!config) return null;
  const block: [number, number, number] = [0, 0, 0];
  block[config.axis] = d;
  block[config.uAxis] = u;
  block[config.vAxis] = v;
  const id = sample(input.blocks, block[0], block[1], block[2]);
  if (id === AIR) return null;
  const neighbor: [number, number, number] = [
    block[0] + config.normal[0],
    block[1] + config.normal[1],
    block[2] + config.normal[2],
  ];
  const neighborId = sample(input.blocks, neighbor[0], neighbor[1], neighbor[2]);
  if (opaque(input, neighborId)) return null;
  const sways = (input.tables.sway[id] ?? 0) === 1;
  const bladeRoot = sways ? rootOf(input, id, block[0], block[1], block[2]) : 0;
  if (neighborId === id) {
    // Two blades rooted at different heights bend by different amounts at the
    // same y, so culling the face between them opens a hole the wind drags
    // across — the ground under it is culled too, and it shows through the
    // world. Cull only when they are rooted together and so move as one.
    if (!sways) return null;
    if (rootOf(input, id, neighbor[0], neighbor[1], neighbor[2]) === bladeRoot) return null;
  }

  const ao: [number, number, number, number] = [
    vertexAo(input, block, config, -1, -1),
    vertexAo(input, block, config, 1, -1),
    vertexAo(input, block, config, 1, 1),
    vertexAo(input, block, config, -1, 1),
  ];
  const group = input.tables.group[id] ?? 0;
  const light = sample(input.light, block[0], block[1], block[2]);
  // Padded neighbourhood coordinates are offset by one from the chunk's own
  // local space, and the shade has to be keyed to the *world* voxel so it does
  // not shift when a chunk boundary moves.
  const color = voxelColor(
    input,
    id,
    input.position.cx * CHUNK_SIZE + block[0],
    input.position.cy * CHUNK_SIZE + block[1],
    input.position.cz * CHUNK_SIZE + block[2],
  );
  // Colour joins the merge key: two voxels of the same block in different shade
  // cells must not be merged into one quad, or the mottling disappears.
  return { key: `${id}/${color}/${group}/${light}/${sways ? bladeRoot : "-"}/${ao.join("")}`, group, color, light, sways, bladeRoot, ao };
}

function sameCell(left: MaskCell | null, right: MaskCell | null): boolean {
  return left !== null && right !== null && left.key === right.key;
}

function emitQuad(
  builder: GroupBuilder,
  face: FaceDirection,
  d: number,
  u: number,
  v: number,
  width: number,
  height: number,
  cell: MaskCell,
): void {
  const config = FACE_CONFIGS[face];
  if (!config) return;
  const plane = d + (config.normal[config.axis] > 0 ? 1 : 0);
  const positions: [number, number, number][] = [];
  for (const [du, dv] of [[0, 0], [width, 0], [width, height], [0, height]] as const) {
    const position: [number, number, number] = [0, 0, 0];
    position[config.axis] = plane;
    position[config.uAxis] = u + du;
    position[config.vAxis] = v + dv;
    positions.push(position);
  }

  const start = builder.attr0.length;
  for (let corner = 0; corner < 4; corner += 1) {
    const position = positions[corner];
    if (!position) continue;
    builder.attr0.push(packVertex(position[0], position[1], position[2], face, cell.ao[corner] ?? 0, corner));
    // Rise above the blade's root, per vertex. Zero at the root, so the base
    // stays welded to the ground.
    const rise = cell.sways ? Math.max(0, Math.min(15, (position[1] ?? 0) - cell.bladeRoot)) : 0;
    builder.attr1.push(packMaterialLight(cell.light, rise));
    builder.attr2.push(cell.color);
  }
  // Choose the diagonal using AO sums to avoid a bright interpolation seam.
  if ((cell.ao[0] ?? 0) + (cell.ao[2] ?? 0) > (cell.ao[1] ?? 0) + (cell.ao[3] ?? 0)) {
    builder.indices.push(start, start + 1, start + 3, start + 1, start + 2, start + 3);
  } else {
    builder.indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
}

function finishGroup(builder: GroupBuilder): PackedMeshGroup {
  const attr0 = new Uint32Array(builder.attr0);
  const attr1 = new Uint32Array(builder.attr1);
  const attr2 = new Uint32Array(builder.attr2);
  const indices = new Uint32Array(builder.indices);
  return {
    attr0: attr0.buffer,
    attr1: attr1.buffer,
    attr2: attr2.buffer,
    indices: indices.buffer,
    vertexCount: attr0.length,
    indexCount: indices.length,
  };
}

function uniformFastMesh(input: MeshingInput): MeshingResult | null {
  const firstBlock = sample(input.blocks, 0, 0, 0);
  const firstLight = sample(input.light, 0, 0, 0);
  for (let y = 0; y < CHUNK_SIZE; y += 1) {
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        if (sample(input.blocks, x, y, z) !== firstBlock || sample(input.light, x, y, z) !== firstLight) return null;
      }
    }
  }
  const empty = (): GroupBuilder => ({ attr0: [], attr1: [], attr2: [], indices: [] });
  const builders: GroupBuilder[] = RENDER_GROUPS.map(empty);
  if (firstBlock === AIR) {
    const groups = builders.map(finishGroup);
    return {
      position: input.position,
      groups: [groups[0]!, groups[1]!, groups[2]!, groups[3]!],
      connectivity: new Uint8Array([0x3f, 0x3f, 0x3f, 0x3f, 0x3f, 0x3f]),
    };
  }

  const group = input.tables.group[firstBlock] ?? 0;
  for (let face = 0; face < 6; face += 1) {
    const config = FACE_CONFIGS[face];
    if (!config) return null;
    const outside = config.normal[config.axis] > 0 ? CHUNK_SIZE : -1;
    let fullyHidden = true;
    // Include the one-block rim because AO at the outer four edges samples it.
    let cleanExterior = true;
    for (let v = -1; v <= CHUNK_SIZE; v += 1) {
      for (let u = -1; u <= CHUNK_SIZE; u += 1) {
        const position: [number, number, number] = [0, 0, 0];
        position[config.axis] = outside;
        position[config.uAxis] = u;
        position[config.vAxis] = v;
        const neighbor = sample(input.blocks, position[0], position[1], position[2]);
        if (u >= 0 && u < CHUNK_SIZE && v >= 0 && v < CHUNK_SIZE
          && neighbor !== firstBlock && !opaque(input, neighbor)) fullyHidden = false;
        if (neighbor === firstBlock || opaque(input, neighbor)) cleanExterior = false;
      }
    }
    if (fullyHidden) continue;
    if (!cleanExterior) return null;
    const cell: MaskCell = {
      key: "uniform",
      group,
      color: voxelColor(
        input,
        firstBlock,
        input.position.cx * CHUNK_SIZE,
        input.position.cy * CHUNK_SIZE,
        input.position.cz * CHUNK_SIZE,
      ),
      light: firstLight,
      sways: false,
      bladeRoot: 0,
      ao: [0, 0, 0, 0],
    };
    const depth = config.normal[config.axis] > 0 ? CHUNK_SIZE - 1 : 0;
    emitQuad(builders[group] ?? builders[0]!, face, depth, 0, 0, CHUNK_SIZE, CHUNK_SIZE, cell);
  }
  const groups = builders.map(finishGroup);
  return {
    position: input.position,
    groups: [groups[0]!, groups[1]!, groups[2]!, groups[3]!],
    connectivity: new Uint8Array(6),
  };
}

/** Greedy visible-face mesher. This function has no browser or Three.js dependency. */
export function meshSubChunk(input: MeshingInput): MeshingResult {
  if (input.blocks.length !== PADDED_CHUNK_SIZE ** 3 || input.light.length !== PADDED_CHUNK_SIZE ** 3) {
    throw new RangeError("meshing input must contain a 34³ padded block and light neighborhood");
  }
  const fastResult = uniformFastMesh(input);
  if (fastResult) return fastResult;
  const builders: GroupBuilder[] = RENDER_GROUPS.map(() => ({ attr0: [], attr1: [], attr2: [], indices: [] }));
  const mask: (MaskCell | null)[] = new Array(CHUNK_SIZE * CHUNK_SIZE).fill(null);

  for (let face = 0; face < 6; face += 1) {
    for (let d = 0; d < CHUNK_SIZE; d += 1) {
      for (let v = 0; v < CHUNK_SIZE; v += 1) {
        for (let u = 0; u < CHUNK_SIZE; u += 1) {
          mask[u + v * CHUNK_SIZE] = buildCell(input, face, d, u, v);
        }
      }

      for (let v = 0; v < CHUNK_SIZE; v += 1) {
        for (let u = 0; u < CHUNK_SIZE;) {
          const cell = mask[u + v * CHUNK_SIZE] ?? null;
          if (cell === null) {
            u += 1;
            continue;
          }
          let width = 1;
          while (u + width < CHUNK_SIZE && sameCell(cell, mask[u + width + v * CHUNK_SIZE] ?? null)) width += 1;
          let height = 1;
          heightLoop: while (v + height < CHUNK_SIZE) {
            for (let offset = 0; offset < width; offset += 1) {
              if (!sameCell(cell, mask[u + offset + (v + height) * CHUNK_SIZE] ?? null)) break heightLoop;
            }
            height += 1;
          }
          emitQuad(builders[cell.group] ?? builders[0]!, face, d, u, v, width, height, cell);
          for (let dv = 0; dv < height; dv += 1) {
            for (let du = 0; du < width; du += 1) mask[u + du + (v + dv) * CHUNK_SIZE] = null;
          }
          u += width;
        }
      }
    }
  }

  return {
    position: input.position,
    groups: [finishGroup(builders[0]!), finishGroup(builders[1]!), finishGroup(builders[2]!), finishGroup(builders[3]!)],
    connectivity: computeConnectivity(input.blocks),
  };
}

function localIndex(x: number, y: number, z: number): number {
  return x + CHUNK_SIZE * (z + CHUNK_SIZE * y);
}

function touchedFaces(x: number, y: number, z: number): number {
  let result = 0;
  if (x === CHUNK_SIZE - 1) result |= 1 << FaceDirection.PositiveX;
  if (x === 0) result |= 1 << FaceDirection.NegativeX;
  if (y === CHUNK_SIZE - 1) result |= 1 << FaceDirection.PositiveY;
  if (y === 0) result |= 1 << FaceDirection.NegativeY;
  if (z === CHUNK_SIZE - 1) result |= 1 << FaceDirection.PositiveZ;
  if (z === 0) result |= 1 << FaceDirection.NegativeZ;
  return result;
}

/** Six-face portal connectivity flood-filled through air at mesh time. */
export function computeConnectivity(blocks: Uint16Array): Uint8Array {
  const connectivity = new Uint8Array(6);
  const visited = new Uint8Array(CHUNK_VOLUME);
  const queue = new Uint16Array(CHUNK_VOLUME);
  for (let y = 0; y < CHUNK_SIZE; y += 1) {
    for (let z = 0; z < CHUNK_SIZE; z += 1) {
      for (let x = 0; x < CHUNK_SIZE; x += 1) {
        const first = localIndex(x, y, z);
        if (visited[first] !== 0 || sample(blocks, x, y, z) !== AIR) continue;
        let head = 0;
        let tail = 0;
        let faces = 0;
        queue[tail++] = first;
        visited[first] = 1;
        while (head < tail) {
          const current = queue[head++] ?? 0;
          const cy = Math.floor(current / (CHUNK_SIZE * CHUNK_SIZE));
          const rest = current - cy * CHUNK_SIZE * CHUNK_SIZE;
          const cz = Math.floor(rest / CHUNK_SIZE);
          const cx = rest - cz * CHUNK_SIZE;
          faces |= touchedFaces(cx, cy, cz);
          for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
            const nx = cx + dx;
            const ny = cy + dy;
            const nz = cz + dz;
            if (nx < 0 || nx >= CHUNK_SIZE || ny < 0 || ny >= CHUNK_SIZE || nz < 0 || nz >= CHUNK_SIZE) continue;
            const next = localIndex(nx, ny, nz);
            if (visited[next] !== 0 || sample(blocks, nx, ny, nz) !== AIR) continue;
            visited[next] = 1;
            queue[tail++] = next;
          }
        }
        for (let face = 0; face < 6; face += 1) {
          if ((faces & (1 << face)) !== 0) connectivity[face] = (connectivity[face] ?? 0) | faces;
        }
      }
    }
  }
  return connectivity;
}
