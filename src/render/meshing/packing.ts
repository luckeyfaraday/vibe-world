/** Layout locked by docs/ARCHITECTURE.md §3. */
export function packVertex(
  x: number,
  y: number,
  z: number,
  normal: number,
  ao: number,
  corner: number,
): number {
  return ((x & 0x3f)
    | ((y & 0x3f) << 6)
    | ((z & 0x3f) << 12)
    | ((normal & 0x7) << 18)
    | ((ao & 0x3) << 21)
    | ((corner & 0x3) << 23)) >>> 0;
}

export function packMaterialLight(textureLayer: number, light: number): number {
  const skylight = (light >>> 12) & 0xf;
  const red = (light >>> 8) & 0xf;
  const green = (light >>> 4) & 0xf;
  const blue = light & 0xf;
  return ((textureLayer & 0xfff)
    | (skylight << 12)
    | (red << 16)
    | (green << 20)
    | (blue << 24)) >>> 0;
}

export interface UnpackedVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly normal: number;
  readonly ao: number;
  readonly corner: number;
}

export function unpackVertex(value: number): UnpackedVertex {
  return {
    x: value & 0x3f,
    y: (value >>> 6) & 0x3f,
    z: (value >>> 12) & 0x3f,
    normal: (value >>> 18) & 0x7,
    ao: (value >>> 21) & 0x3,
    corner: (value >>> 23) & 0x3,
  };
}
