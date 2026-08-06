import { describe, expect, it } from "vitest";
import { CHUNK_SIZE, CHUNK_VOLUME } from "../../src/sim/world/constants";
import { PaletteSubChunk } from "../../src/sim/world/palette";

describe("PaletteSubChunk", () => {
  it("roundtrips palette-compressed blocks and light", () => {
    const chunk = new PaletteSubChunk(0);
    for (let y = 0; y < CHUNK_SIZE; y += 1) {
      for (let z = 0; z < CHUNK_SIZE; z += 1) {
        for (let x = 0; x < CHUNK_SIZE; x += 1) {
          const block = (x * 3 + y * 5 + z * 7) % 11;
          const light = ((x & 15) << 12) | ((y & 15) << 8) | ((z & 15) << 4) | ((x + z) & 15);
          chunk.set(x, y, z, block);
          chunk.setLight(x, y, z, light);
        }
      }
    }
    expect(chunk.uniform).toBe(false);
    expect(chunk.indexData).toBeInstanceOf(Uint16Array);
    expect(chunk.indexData?.length).toBe(CHUNK_VOLUME);
    for (let y = 0; y < CHUNK_SIZE; y += 5) {
      for (let z = 0; z < CHUNK_SIZE; z += 3) {
        for (let x = 0; x < CHUNK_SIZE; x += 7) {
          expect(chunk.get(x, y, z)).toBe((x * 3 + y * 5 + z * 7) % 11);
          expect(chunk.getLight(x, y, z)).toBe(
            ((x & 15) << 12) | ((y & 15) << 8) | ((z & 15) << 4) | ((x + z) & 15),
          );
        }
      }
    }
  });

  it("collapses back to one value when all palette indices become equal", () => {
    const chunk = new PaletteSubChunk(2);
    chunk.set(0, 0, 0, 9);
    expect(chunk.uniform).toBe(false);
    for (let y = 0; y < CHUNK_SIZE; y += 1) {
      for (let z = 0; z < CHUNK_SIZE; z += 1) {
        for (let x = 0; x < CHUNK_SIZE; x += 1) chunk.set(x, y, z, 9);
      }
    }
    expect(chunk.uniform).toBe(true);
    expect(chunk.uniformBlock).toBe(9);
    expect(chunk.indexData).toBeNull();
    expect(chunk.palette).toEqual([9]);
  });
});
