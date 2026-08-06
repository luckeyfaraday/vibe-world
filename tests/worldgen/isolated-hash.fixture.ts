import { CHUNK_SIZE } from "../../src/sim/world/constants";
import { generate } from "../../src/worldgen/generate";
import { parentPort } from "node:worker_threads";

const coordinates: readonly (readonly [number, number, number])[] = [
  [0, 0, 0], [0, 7, 31], [1, 1, 1], [3, 2, 28],
  [4, 0, 4], [4, 1, 4], [4, 2, 4], [7, 1, 19],
  [8, 1, 9], [12, 2, 11], [15, 0, 16], [16, 0, 16],
  [16, 1, 16], [20, 1, 18], [24, 2, 8], [25, 2, 25],
  [28, 1, 3], [30, 3, 30], [31, 0, 0], [31, 7, 31],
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
