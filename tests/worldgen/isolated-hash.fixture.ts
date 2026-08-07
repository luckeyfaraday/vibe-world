import { CHUNK_SIZE, SEA_LEVEL } from "../../src/sim/world/constants";
import { generate } from "../../src/worldgen/generate";
import { parentPort } from "node:worker_threads";

/**
 * Sampled at the surface sub-chunk and through the cave band, for the same
 * reason as the main determinism test: deep stone hashes alike under any seed,
 * so a lattice confined to it would prove nothing about generator purity.
 */
const SURFACE_CY = Math.floor(SEA_LEVEL / CHUNK_SIZE);

const coordinates: readonly (readonly [number, number, number])[] = [
  [0, SURFACE_CY, 0], [0, 6, 31], [1, SURFACE_CY, 1], [3, 2, 28],
  [4, SURFACE_CY, 4], [4, 10, 4], [4, 12, 4], [7, SURFACE_CY, 19],
  [8, 1, 9], [12, 2, 11], [15, SURFACE_CY, 16], [16, SURFACE_CY, 16],
  [16, SURFACE_CY + 1, 16], [20, 8, 18], [24, 2, 8], [25, SURFACE_CY, 25],
  [28, 1, 3], [30, 3, 30], [31, SURFACE_CY, 0], [31, 14, 31],
];

let hash = 2166136261;
for (const [cx, cy, cz] of coordinates) {
  const chunk = generate(0x5eed1234, cx, cy, cz);
  for (const data of [chunk.copyBlocks(), chunk.copyLight()]) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, CHUNK_SIZE ** 3 * Uint16Array.BYTES_PER_ELEMENT);
    for (const byte of bytes) {
      hash ^= byte;
      hash = Math.imul(hash, 16777619);
    }
  }
}

if (!parentPort) throw new Error("isolated hash fixture requires a parent port");
parentPort.postMessage(`WORLDGEN_HASH=${(hash >>> 0).toString(16).padStart(8, "0")}`);
