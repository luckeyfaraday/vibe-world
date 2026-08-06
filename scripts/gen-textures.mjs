import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const SIZE = 32;
const OUT_DIR = join(fileURLToPath(new URL("..", import.meta.url)), "public", "textures", "blocks");

function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967256;
  };
}

function hash2(x, y, seed) {
  let h = seed ^ Math.imul(x + 137, 0x27d4eb2d) ^ Math.imul(y + 71, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967256;
}

function wrapCoord(v, period) {
  return ((v % period) + period) % period;
}

function vnoise(x, y, seed, fx, fy) {
  const gx = (x * fx) / SIZE;
  const gy = (y * fy) / SIZE;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const sx0 = gx - x0;
  const sy0 = gy - y0;
  const sx = sx0 * sx0 * (3 - 2 * sx0);
  const sy = sy0 * sy0 * (3 - 2 * sy0);
  const n00 = hash2(wrapCoord(x0, fx), wrapCoord(y0, fy), seed);
  const n10 = hash2(wrapCoord(x0 + 1, fx), wrapCoord(y0, fy), seed);
  const n01 = hash2(wrapCoord(x0, fx), wrapCoord(y0 + 1, fy), seed);
  const n11 = hash2(wrapCoord(x0 + 1, fx), wrapCoord(y0 + 1, fy), seed);
  const a = n00 + (n10 - n00) * sx;
  const b = n01 + (n11 - n01) * sx;
  return a + (b - a) * sy;
}

function fbm(x, y, seed, octaves, fx, fy) {
  let amp = 1;
  let fX = fx;
  let fY = fy;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * vnoise(x, y, seed + i * 101, fX, fY);
    norm += amp;
    amp *= 0.5;
    fX *= 2;
    fY *= 2;
  }
  return sum / norm;
}

function mix(a, b, t) {
  const u = Math.min(1, Math.max(0, t));
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}

function scale(c, f) {
  return [c[0] * f, c[1] * f, c[2] * f];
}

function makeCanvas() {
  return new Uint8Array(SIZE * SIZE * 4);
}

function setPx(c, x, y, col, a = 255) {
  const i = (y * SIZE + x) * 4;
  c[i] = Math.round(Math.min(255, Math.max(0, col[0])));
  c[i + 1] = Math.round(Math.min(255, Math.max(0, col[1])));
  c[i + 2] = Math.round(Math.min(255, Math.max(0, col[2])));
  c[i + 3] = a;
}

function jitterCol(col, x, y, seed, amount) {
  const j = (hash2(x, y, seed) - 0.5) * amount;
  return [col[0] + j, col[1] + j, col[2] + j];
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(rgba, w, h) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

function dirtColor(x, y, seed) {
  const n = fbm(x, y, seed, 4, 4, 4);
  const n2 = fbm(x, y, seed + 7, 3, 8, 8);
  let col = mix([80, 58, 38], [114, 88, 58], n);
  if (n2 > 0.62) col = mix(col, [66, 48, 32], 0.55);
  if (n2 < 0.3) col = mix(col, [128, 102, 68], 0.45);
  const h = hash2(x, y, seed + 13);
  if (h > 0.982) col = [56, 42, 30];
  else if (h < 0.02) col = [142, 122, 96];
  return jitterCol(col, x, y, seed + 21, 10);
}

function stoneColor(x, y, seed) {
  const n = fbm(x, y, seed, 4, 4, 4);
  const n2 = fbm(x, y, seed + 3, 3, 8, 8);
  let col = mix([102, 98, 90], [132, 128, 118], n);
  const vein = Math.abs(n2 - 0.5);
  if (vein < 0.035) col = mix(col, [66, 64, 58], 1 - vein / 0.035);
  const m = fbm(x, y, seed + 11, 3, 4, 4);
  if (m > 0.58) col = mix(col, [84, 104, 68], Math.min(0.75, (m - 0.58) * 3));
  const h = hash2(x, y, seed + 17);
  if (h > 0.985) col = [152, 148, 138];
  else if (h < 0.012) col = [74, 72, 66];
  return jitterCol(col, x, y, seed + 23, 8);
}

const PAINTERS = {};

PAINTERS.dirt = (c, rng, seed) => {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) setPx(c, x, y, dirtColor(x, y, seed));
};

PAINTERS.grass_top = (c, rng, seed) => {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const n = fbm(x, y, seed, 4, 4, 4);
      const n2 = fbm(x, y, seed + 5, 3, 8, 8);
      let col = mix([50, 90, 38], [84, 130, 54], n);
      if (n2 > 0.64) col = mix(col, [106, 152, 66], 0.55);
      if (n2 < 0.3) col = mix(col, [38, 68, 32], 0.55);
      const h = hash2(x, y, seed + 9);
      if (h > 0.982) col = [146, 138, 72];
      else if (h < 0.02) col = [92, 70, 44];
      else if (h > 0.955 && (x + y) % 2 === 0) col = scale(col, 1.22);
      setPx(c, x, y, jitterCol(col, x, y, seed + 31, 10));
    }
};

PAINTERS.grass_side = (c, rng, seed) => {
  for (let x = 0; x < SIZE; x++) {
    let hgt = 6 + Math.floor(vnoise(x, 0, seed + 3, 8, 1) * 6);
    if (hash2(x, 1, seed + 9) > 0.78) hgt += 2;
    for (let y = 0; y < SIZE; y++) {
      if (y < hgt) {
        const n = fbm(x, y, seed, 3, 8, 8);
        let col = mix([56, 98, 40], [92, 140, 58], n);
        col = scale(col, 1.12 - 0.1 * (y / Math.max(1, hgt)));
        if (y === 0) col = scale(col, 1.2);
        setPx(c, x, y, jitterCol(col, x, y, seed + 41, 12));
      } else {
        let col = dirtColor(x, y, seed + 77);
        if (y === hgt) col = scale(col, 0.82);
        setPx(c, x, y, col);
      }
    }
  }
};

PAINTERS.stone = (c, rng, seed) => {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) setPx(c, x, y, stoneColor(x, y, seed));
};

PAINTERS.cobblestone = (c, rng, seed) => {
  const K = 12;
  const px = [];
  const py = [];
  const shade = [];
  for (let i = 0; i < K; i++) {
    px.push(rng() * SIZE);
    py.push(rng() * SIZE);
    shade.push(0.78 + rng() * 0.42);
  }
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      let d1 = 1e9;
      let d2 = 1e9;
      let cell = 0;
      let vx = 0;
      let vy = 0;
      for (let i = 0; i < K; i++) {
        let dx = Math.abs(x - px[i]);
        dx = Math.min(dx, SIZE - dx);
        let dy = Math.abs(y - py[i]);
        dy = Math.min(dy, SIZE - dy);
        const d = dx * dx + dy * dy;
        if (d < d1) {
          d2 = d1;
          d1 = d;
          cell = i;
          vx = x - px[i];
          vy = y - py[i];
          if (vx > SIZE / 2) vx -= SIZE;
          if (vx < -SIZE / 2) vx += SIZE;
          if (vy > SIZE / 2) vy -= SIZE;
          if (vy < -SIZE / 2) vy += SIZE;
        } else if (d < d2) d2 = d;
      }
      d1 = Math.sqrt(d1);
      d2 = Math.sqrt(d2);
      const edge = d2 - d1;
      const g = 122 * shade[cell];
      let col = [g, g * 0.98, g * 0.9];
      const n = fbm(x, y, seed + 5, 3, 8, 8);
      col = scale(col, 0.9 + n * 0.2);
      const light = Math.max(0, (-vx - vy) / (d1 + 0.001)) * Math.max(0, 1 - d1 / 7);
      col = scale(col, 1 + light * 0.14);
      if (edge < 1.4) col = mix([54, 52, 46], col, edge / 1.4);
      setPx(c, x, y, jitterCol(col, x, y, seed + 27, 8));
    }
};

PAINTERS.sand = (c, rng, seed) => {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const n = fbm(x, y, seed, 4, 4, 4);
      const n2 = fbm(x, y, seed + 3, 2, 8, 8);
      let col = mix([190, 168, 124], [222, 204, 162], n);
      const ripple = Math.sin(((x + y * 0.5) / SIZE) * Math.PI * 4 + n2 * 5);
      if (ripple > 0.66) col = scale(col, 0.9);
      const h = hash2(x, y, seed + 7);
      if (h > 0.982) col = [168, 148, 110];
      else if (h < 0.012) col = [238, 228, 198];
      setPx(c, x, y, jitterCol(col, x, y, seed + 15, 7));
    }
};

PAINTERS.gravel = (c, rng, seed) => {
  const K = 26;
  const px = [];
  const py = [];
  const tone = [];
  const tones = [
    [112, 108, 100],
    [130, 122, 110],
    [96, 88, 78],
    [142, 134, 120],
    [88, 80, 70],
    [120, 108, 92],
  ];
  for (let i = 0; i < K; i++) {
    px.push(rng() * SIZE);
    py.push(rng() * SIZE);
    tone.push(tones[Math.floor(rng() * tones.length)]);
  }
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      let d1 = 1e9;
      let d2 = 1e9;
      let cell = 0;
      let vx = 0;
      let vy = 0;
      for (let i = 0; i < K; i++) {
        let dx = Math.abs(x - px[i]);
        dx = Math.min(dx, SIZE - dx);
        let dy = Math.abs(y - py[i]);
        dy = Math.min(dy, SIZE - dy);
        const d = dx * dx + dy * dy;
        if (d < d1) {
          d2 = d1;
          d1 = d;
          cell = i;
          vx = -dx;
          vy = -dy;
        } else if (d < d2) d2 = d;
      }
      d1 = Math.sqrt(d1);
      d2 = Math.sqrt(d2);
      let col = tone[cell];
      col = scale(col, 0.88 + fbm(x, y, seed + 9, 2, 8, 8) * 0.24);
      if (d1 < 1.1) col = scale(col, 1.18);
      if (d2 - d1 < 0.7) col = [52, 48, 42];
      setPx(c, x, y, jitterCol(col, x, y, seed + 19, 10));
    }
};

const SPECIES = {
  oak: {
    ringLight: [168, 132, 82],
    ringDark: [134, 102, 60],
    bark: [88, 66, 42],
    barkLight: [112, 88, 58],
    sideDark: [96, 72, 46],
    sideLight: [138, 108, 68],
    plank: [152, 116, 68],
    leafShadow: [36, 66, 30],
    leafMid: [56, 98, 40],
    leafLight: [82, 132, 54],
    leafHi: [108, 160, 72],
  },
  pine: {
    ringLight: [158, 118, 76],
    ringDark: [122, 88, 56],
    bark: [74, 50, 34],
    barkLight: [98, 68, 46],
    sideDark: [78, 54, 36],
    sideLight: [118, 84, 56],
    plank: [136, 96, 60],
    leafShadow: [24, 48, 34],
    leafMid: [38, 70, 48],
    leafLight: [56, 96, 64],
    leafHi: [76, 124, 82],
  },
  birch: {
    ringLight: [196, 168, 118],
    ringDark: [162, 134, 90],
    bark: [214, 206, 188],
    barkLight: [232, 226, 210],
    sideDark: [196, 188, 170],
    sideLight: [228, 222, 204],
    plank: [188, 158, 108],
    leafShadow: [70, 104, 40],
    leafMid: [96, 134, 52],
    leafLight: [124, 164, 68],
    leafHi: [152, 190, 92],
  },
};

function logTop(c, rng, seed, sp) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const dx = x - 15.5;
      const dy = y - 15.5;
      const a = Math.atan2(dy, dx);
      const warp = fbm(16 + Math.cos(a) * 6, 16 + Math.sin(a) * 6, seed + 21, 2, 8, 8);
      const d = Math.sqrt(dx * dx + dy * dy) + (warp - 0.5) * 5 + (fbm(x, y, seed, 3, 8, 8) - 0.5) * 2;
      let col;
      if (d > 13.4) {
        col = mix([sp.bark[0], sp.bark[1], sp.bark[2]], [sp.barkLight[0], sp.barkLight[1], sp.barkLight[2]], fbm(x, y, seed + 3, 3, 16, 16));
      } else if (d < 1.8) {
        col = scale(sp.ringDark, 0.8);
      } else {
        const ring = Math.floor(d / 2.4);
        col = ring % 2 === 0 ? sp.ringLight : sp.ringDark;
        col = scale(col, 0.92 + fbm(x, y, seed + 7, 2, 8, 8) * 0.16);
      }
      setPx(c, x, y, jitterCol(col, x, y, seed + 13, 9));
    }
}

function logSide(c, rng, seed, sp, kind) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const grain = vnoise(x, y, seed, 16, 2);
      const streak = vnoise(x, y, seed + 5, 8, 4);
      let col = mix(sp.sideDark, sp.sideLight, grain * 0.75 + streak * 0.35);
      if (grain < 0.28) col = scale(sp.sideDark, 0.72);
      else if (grain > 0.74) col = scale(sp.sideLight, 1.12);
      const check = vnoise(x, y, seed + 11, 4, 8);
      if (check > 0.82) col = scale(col, 0.78);
      setPx(c, x, y, jitterCol(col, x, y, seed + 17, 9));
    }
  if (kind === "birch") {
    for (let i = 0; i < 7; i++) {
      const ry = Math.floor(rng() * SIZE);
      const rx = Math.floor(rng() * SIZE);
      const len = 2 + Math.floor(rng() * 6);
      const th = 1 + (rng() > 0.7 ? 1 : 0);
      for (let t = 0; t < th; t++)
        for (let l = 0; l < len; l++) {
          const x = (rx + l) % SIZE;
          const y = (ry + t) % SIZE;
          const i4 = (y * SIZE + x) * 4;
          const dark = l === 0 || l === len - 1 ? 0.6 : 1;
          c[i4] = Math.round(52 * dark + 20);
          c[i4 + 1] = Math.round(46 * dark + 18);
          c[i4 + 2] = Math.round(38 * dark + 16);
          c[i4 + 3] = 255;
        }
    }
  }
}

function planks(c, rng, seed, sp) {
  const rowShade = [0, 1, 2, 3].map(() => 0.88 + rng() * 0.24);
  const seams = [0, 1, 2, 3].map(() => Math.floor(rng() * SIZE));
  const knots = [];
  for (let r = 0; r < 4; r++) if (rng() > 0.45) knots.push([Math.floor(rng() * SIZE), r * 8 + 3 + Math.floor(rng() * 3)]);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const row = y >> 3;
      const inRow = y & 7;
      let col = scale(sp.plank, rowShade[row]);
      const grain = vnoise(x, y, seed, 4, 16);
      col = scale(col, 0.92 + grain * 0.16);
      if (grain > 0.78) col = scale(col, 0.85);
      for (const [kx, ky] of knots) {
        let dx = Math.abs(x - kx);
        dx = Math.min(dx, SIZE - dx);
        const dy = y - ky;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < 1.2) col = scale(sp.plank, 0.5);
        else if (d < 2.2) col = scale(col, 0.8);
      }
      if (inRow === 0) col = scale(col, 0.62);
      else if (inRow === 1) col = scale(col, 1.06);
      if (x === seams[row] && inRow > 1) col = scale(col, 0.7);
      setPx(c, x, y, jitterCol(col, x, y, seed + 29, 8));
    }
}

function leaves(c, rng, seed, sp, holeRate) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      if (hash2(x, y, seed + 3) > 1 - holeRate) {
        setPx(c, x, y, [0, 0, 0], 0);
        continue;
      }
      const n = fbm(x, y, seed, 4, 8, 8);
      const n2 = fbm(x, y, seed + 9, 3, 16, 16);
      let col;
      if (n < 0.38) col = sp.leafShadow;
      else if (n < 0.62) col = sp.leafMid;
      else col = sp.leafLight;
      if (n2 > 0.72) col = sp.leafHi;
      else if (n2 < 0.24) col = scale(sp.leafShadow, 0.8);
      setPx(c, x, y, jitterCol(col, x, y, seed + 15, 14));
    }
}

for (const kind of Object.keys(SPECIES)) {
  const sp = SPECIES[kind];
  PAINTERS[`${kind}_log_top`] = (c, rng, seed) => logTop(c, rng, seed, sp);
  PAINTERS[`${kind}_log_side`] = (c, rng, seed) => logSide(c, rng, seed, sp, kind);
  PAINTERS[`${kind}_planks`] = (c, rng, seed) => planks(c, rng, seed, sp);
  PAINTERS[`${kind}_leaves`] = (c, rng, seed) => leaves(c, rng, seed, sp, kind === "pine" ? 0.03 : 0.05);
}

PAINTERS.water = (c, rng, seed) => {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const n = fbm(x, y, seed, 3, 4, 4);
      let col = mix([36, 78, 122], [58, 108, 150], n);
      const s = vnoise(x, y, seed + 3, 2, 8);
      if (s > 0.7) col = mix(col, [142, 192, 216], (s - 0.7) * 2.2);
      else if (s < 0.28) col = scale(col, 0.82);
      setPx(c, x, y, jitterCol(col, x, y, seed + 7, 6), 168);
    }
};

function ore(c, rng, seed, base, light, dark, extra) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) setPx(c, x, y, stoneColor(x, y, seed));
  const clusters = 4 + Math.floor(rng() * 2);
  for (let i = 0; i < clusters; i++) {
    const cx = rng() * SIZE;
    const cy = rng() * SIZE;
    const r = 1.9 + rng() * 1.7;
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        let dx = Math.abs(x - cx);
        dx = Math.min(dx, SIZE - dx);
        let dy = Math.abs(y - cy);
        dy = Math.min(dy, SIZE - dy);
        const d = Math.sqrt(dx * dx + dy * dy) + (hash2(x, y, seed + 31 + i) - 0.5) * 1.4;
        if (d < r) {
          let col = base;
          if (d < r * 0.45) col = light;
          else if (d > r * 0.8) col = dark;
          else if (dx + dy < 0) col = mix(base, light, 0.5);
          if (extra && hash2(x, y, seed + 57 + i) > 0.86) col = extra;
          if (hash2(x, y, seed + 71 + i) > 0.94) col = scale(light, 1.25);
          setPx(c, x, y, jitterCol(col, x, y, seed + 41 + i, 10));
        }
      }
  }
}

PAINTERS.coal_ore = (c, rng, seed) => ore(c, rng, seed, [40, 38, 42], [78, 76, 84], [24, 22, 26], null);
PAINTERS.iron_ore = (c, rng, seed) => ore(c, rng, seed, [216, 178, 148], [244, 216, 188], [176, 140, 114], null);
PAINTERS.copper_ore = (c, rng, seed) => ore(c, rng, seed, [198, 112, 74], [238, 162, 112], [148, 80, 54], [96, 164, 142]);

PAINTERS.torch = (c, rng, seed) => {
  const headTop = 5 + Math.floor(rng() * 2);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) setPx(c, x, y, [0, 0, 0], 0);
  for (let y = 12; y < 28; y++)
    for (let x = 14; x <= 17; x++) {
      let col = [108, 82, 50];
      if (x === 14) col = scale(col, 0.7);
      if (x === 17) col = scale(col, 0.8);
      if (x === 15) col = scale(col, 1.15);
      setPx(c, x, y, jitterCol(col, x, y, seed + 3, 10));
    }
  for (let y = headTop; y < 12; y++)
    for (let x = 13; x <= 18; x++) {
      const dx = Math.abs(x - 15.5);
      const dy = Math.abs(y - (headTop + 3));
      if (dx + dy * 0.8 > 3.6) continue;
      let col = [70, 50, 32];
      if (dx < 2 && dy < 2.4) col = [250, 178, 78];
      if (dx < 1 && dy < 1.4) col = [255, 232, 148];
      if (y === headTop && dx < 1.5) col = [255, 210, 110];
      setPx(c, x, y, jitterCol(col, x, y, seed + 7, 14));
    }
};

PAINTERS.workbench_top = (c, rng, seed) => {
  planks(c, rng, seed, SPECIES.oak);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const border = x < 2 || x > 29 || y < 2 || y > 29;
      const groove = (x === 15 || x === 16) && y > 3 && y < 28;
      const groove2 = (y === 15 || y === 16) && x > 3 && x < 28;
      if (border) {
        c[i] = Math.round(c[i] * 0.55);
        c[i + 1] = Math.round(c[i + 1] * 0.55);
        c[i + 2] = Math.round(c[i + 2] * 0.55);
      }
      if (groove || groove2) {
        c[i] = Math.round(c[i] * 0.6);
        c[i + 1] = Math.round(c[i + 1] * 0.6);
        c[i + 2] = Math.round(c[i + 2] * 0.6);
      }
    }
};

PAINTERS.workbench_side = (c, rng, seed) => {
  planks(c, rng, seed, SPECIES.oak);
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      if (y < 2) {
        c[i] = Math.round(c[i] * 0.6);
        c[i + 1] = Math.round(c[i + 1] * 0.6);
        c[i + 2] = Math.round(c[i + 2] * 0.6);
      }
      const panel = x > 4 && x < 14 && y > 7 && y < 21;
      const panel2 = x > 18 && x < 28 && y > 7 && y < 21;
      const pEdge = panel && (x < 6 || x > 12 || y < 9 || y > 19);
      const pEdge2 = panel2 && (x < 20 || x > 26 || y < 9 || y > 19);
      if (pEdge || pEdge2) {
        c[i] = Math.round(c[i] * 0.62);
        c[i + 1] = Math.round(c[i + 1] * 0.62);
        c[i + 2] = Math.round(c[i + 2] * 0.62);
      }
      if (panel && !pEdge && Math.abs(x - 9 + (y - 14) * 0.4) < 1) {
        c[i] = 148;
        c[i + 1] = 148;
        c[i + 2] = 152;
      }
      if (panel2 && !pEdge2 && (Math.abs(y - 12) < 1 || (x > 22 && y > 12 && y < 18 && x - 23 < (y - 12)))) {
        c[i] = 128;
        c[i + 1] = 126;
        c[i + 2] = 130;
      }
    }
};

function chestBase(c, rng, seed) {
  planks(c, rng, seed, { plank: [128, 92, 50] });
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const border = x < 2 || x > 29 || y < 2 || y > 29;
      if (border) {
        c[i] = Math.round(c[i] * 0.58);
        c[i + 1] = Math.round(c[i + 1] * 0.58);
        c[i + 2] = Math.round(c[i + 2] * 0.58);
      }
    }
}

PAINTERS.chest_front = (c, rng, seed) => {
  chestBase(c, rng, seed);
  for (let x = 0; x < SIZE; x++)
    for (let t = 0; t < 2; t++) {
      const i = ((10 + t) * SIZE + x) * 4;
      c[i] = Math.round(c[i] * 0.55);
      c[i + 1] = Math.round(c[i + 1] * 0.55);
      c[i + 2] = Math.round(c[i + 2] * 0.55);
    }
  for (let y = 9; y <= 15; y++)
    for (let x = 14; x <= 17; x++) {
      const edge = x === 14 || x === 17 || y === 9 || y === 15;
      const col = edge ? [92, 74, 40] : [198, 168, 94];
      setPx(c, x, y, jitterCol(col, x, y, seed + 5, 10));
    }
};

PAINTERS.chest_side = (c, rng, seed) => {
  chestBase(c, rng, seed);
  for (let y = 0; y < SIZE; y++)
    for (const bx of [6, 7, 24, 25]) {
      const i = (y * SIZE + bx) * 4;
      c[i] = Math.round(c[i] * 0.7);
      c[i + 1] = Math.round(c[i + 1] * 0.7);
      c[i + 2] = Math.round(c[i + 2] * 0.7);
    }
};

PAINTERS.chest_top = (c, rng, seed) => {
  chestBase(c, rng, seed);
  for (let x = 0; x < SIZE; x++)
    for (let t = 0; t < 2; t++) {
      const i = ((15 + t) * SIZE + x) * 4;
      c[i] = Math.round(c[i] * 0.6);
      c[i + 1] = Math.round(c[i + 1] * 0.6);
      c[i + 2] = Math.round(c[i + 2] * 0.6);
    }
};

PAINTERS.glass = (c, rng, seed) => {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const border = x === 0 || y === 0 || x === 31 || y === 31;
      if (border) {
        setPx(c, x, y, jitterCol([206, 226, 232], x, y, seed, 8), 150);
        continue;
      }
      const d = x - y + Math.floor(vnoise(x, y, seed + 3, 4, 4) * 3);
      const streak = d === 8 || d === 9 || d === 12 || (d === 20 && hash2(x, y, seed + 9) > 0.4);
      if (streak) setPx(c, x, y, [228, 240, 244], 96);
      else setPx(c, x, y, [180, 212, 222], 14);
    }
};

const LAYERS = [
  { key: "grass_top", group: "opaque", variants: 3 },
  { key: "grass_side", group: "opaque", variants: 2 },
  { key: "dirt", group: "opaque", variants: 3 },
  { key: "stone", group: "opaque", variants: 3 },
  { key: "cobblestone", group: "opaque", variants: 2 },
  { key: "sand", group: "opaque", variants: 2 },
  { key: "gravel", group: "opaque", variants: 2 },
  { key: "oak_log_top", group: "opaque", variants: 2 },
  { key: "oak_log_side", group: "opaque", variants: 2 },
  { key: "oak_planks", group: "opaque", variants: 2 },
  { key: "oak_leaves", group: "cutout", variants: 2 },
  { key: "pine_log_top", group: "opaque", variants: 2 },
  { key: "pine_log_side", group: "opaque", variants: 2 },
  { key: "pine_planks", group: "opaque", variants: 2 },
  { key: "pine_leaves", group: "cutout", variants: 2 },
  { key: "birch_log_top", group: "opaque", variants: 2 },
  { key: "birch_log_side", group: "opaque", variants: 2 },
  { key: "birch_planks", group: "opaque", variants: 2 },
  { key: "birch_leaves", group: "cutout", variants: 2 },
  { key: "water", group: "water", variants: 2 },
  { key: "coal_ore", group: "opaque", variants: 2 },
  { key: "iron_ore", group: "opaque", variants: 2 },
  { key: "copper_ore", group: "opaque", variants: 2 },
  { key: "torch", group: "cutout", variants: 2 },
  { key: "workbench_top", group: "opaque", variants: 2 },
  { key: "workbench_side", group: "opaque", variants: 2 },
  { key: "chest_front", group: "opaque", variants: 2 },
  { key: "chest_side", group: "opaque", variants: 2 },
  { key: "chest_top", group: "opaque", variants: 2 },
  { key: "glass", group: "transparent", variants: 2 },
];

const BLOCKS = {
  grass: { top: "grass_top", side: "grass_side", bottom: "dirt" },
  dirt: { all: "dirt" },
  stone: { all: "stone" },
  cobblestone: { all: "cobblestone" },
  sand: { all: "sand" },
  gravel: { all: "gravel" },
  oak_log: { top: "oak_log_top", bottom: "oak_log_top", side: "oak_log_side" },
  pine_log: { top: "pine_log_top", bottom: "pine_log_top", side: "pine_log_side" },
  birch_log: { top: "birch_log_top", bottom: "birch_log_top", side: "birch_log_side" },
  oak_planks: { all: "oak_planks" },
  pine_planks: { all: "pine_planks" },
  birch_planks: { all: "birch_planks" },
  oak_leaves: { all: "oak_leaves" },
  pine_leaves: { all: "pine_leaves" },
  birch_leaves: { all: "birch_leaves" },
  water: { all: "water" },
  coal_ore: { all: "coal_ore" },
  iron_ore: { all: "iron_ore" },
  copper_ore: { all: "copper_ore" },
  torch: { all: "torch" },
  workbench: { top: "workbench_top", side: "workbench_side", bottom: "oak_planks" },
  chest: { front: "chest_front", side: "chest_side", top: "chest_top", bottom: "chest_top" },
  glass: { all: "glass" },
};

function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  const layerEntries = [];
  const canvases = [];
  let index = 0;
  for (const layer of LAYERS) {
    for (let v = 0; v < layer.variants; v++) {
      const seed = fnv(`${layer.key}#${v}`);
      const rng = mulberry32(seed);
      const c = makeCanvas();
      PAINTERS[layer.key](c, rng, seed);
      const file = `${layer.key}_${v}.png`;
      writeFileSync(join(OUT_DIR, file), encodePng(c, SIZE, SIZE));
      layerEntries.push({ index, key: layer.key, variant: v, file, group: layer.group });
      canvases.push({ index, group: layer.group, data: c });
      index++;
    }
  }

  const variantsByKey = {};
  for (const e of layerEntries) {
    if (!variantsByKey[e.key]) variantsByKey[e.key] = [];
    variantsByKey[e.key].push(e.index);
  }

  const blocks = {};
  for (const [name, faces] of Object.entries(BLOCKS)) {
    const out = {};
    for (const [face, key] of Object.entries(faces)) {
      if (face === "all") {
        for (const f of ["top", "bottom", "side", "front"]) out[f] = { key, variants: variantsByKey[key] };
      } else if (!out[face]) {
        out[face] = { key, variants: variantsByKey[key] };
      }
    }
    if (!out.front) out.front = out.side;
    if (!out.bottom) out.bottom = out.top;
    blocks[name] = out;
  }

  const TILE = 3;
  const CELL = SIZE * TILE;
  const GAP = 1;
  const cols = 8;
  const rows = Math.ceil(canvases.length / cols);
  const W = cols * (CELL + GAP) - GAP;
  const H = rows * (CELL + GAP) - GAP;
  const sheet = new Uint8Array(W * H * 4);
  for (let i = 0; i < canvases.length; i++) {
    const cx = (i % cols) * (CELL + GAP);
    const cy = Math.floor(i / cols) * (CELL + GAP);
    const transparent = canvases[i].group !== "opaque";
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const si = ((cy + y) * W + (cx + x)) * 4;
        if (transparent) {
          const chk = ((x >> 3) + (y >> 3)) % 2 === 0;
          sheet[si] = chk ? 62 : 82;
          sheet[si + 1] = chk ? 62 : 82;
          sheet[si + 2] = chk ? 66 : 86;
          sheet[si + 3] = 255;
        } else {
          sheet[si] = 24;
          sheet[si + 1] = 24;
          sheet[si + 2] = 26;
          sheet[si + 3] = 255;
        }
        const tx = x % SIZE;
        const ty = y % SIZE;
        const ti = (ty * SIZE + tx) * 4;
        const a = canvases[i].data[ti + 3] / 255;
        sheet[si] = Math.round(canvases[i].data[ti] * a + sheet[si] * (1 - a));
        sheet[si + 1] = Math.round(canvases[i].data[ti + 1] * a + sheet[si + 1] * (1 - a));
        sheet[si + 2] = Math.round(canvases[i].data[ti + 2] * a + sheet[si + 2] * (1 - a));
      }
  }
  writeFileSync(join(OUT_DIR, "_sheet.png"), encodePng(sheet, W, H));

  const manifest = {
    version: 1,
    size: SIZE,
    layerCount: layerEntries.length,
    faces: {
      top: "+y",
      bottom: "-y",
      front: "+z",
      side: "+x / -x / -z",
    },
    sheet: { file: "_sheet.png", cell: CELL, tile: TILE, gap: GAP, columns: cols, order: "layer index ascending" },
    layers: layerEntries,
    blocks,
  };
  writeFileSync(join(OUT_DIR, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`wrote ${layerEntries.length} layers (${canvases.length} pngs) + manifest.json + _sheet.png to public/textures/blocks`);
}

main();
