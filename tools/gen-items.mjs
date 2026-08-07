import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const SIZE = 32;
const ROOT = join(fileURLToPath(new URL("..", import.meta.url)), "public", "textures");
const ITEMS_DIR = join(ROOT, "items");
const PROPS_DIR = join(ROOT, "props");
const R2 = Math.SQRT1_2;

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
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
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

function bevel(c, light = 1.24, dark = 0.74) {
  const src = Uint8Array.from(c);
  const at = (x, y) => src[(y * SIZE + x) * 4 + 3];
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      if (src[i + 3] === 0) continue;
      const tl = (x > 0 && at(x - 1, y) === 0) || (y > 0 && at(x, y - 1) === 0);
      const br = (x < SIZE - 1 && at(x + 1, y) === 0) || (y < SIZE - 1 && at(x, y + 1) === 0);
      if (tl) {
        c[i] = Math.min(255, Math.round(c[i] * light));
        c[i + 1] = Math.min(255, Math.round(c[i + 1] * light));
        c[i + 2] = Math.min(255, Math.round(c[i + 2] * light));
      } else if (br) {
        c[i] = Math.round(c[i] * dark);
        c[i + 1] = Math.round(c[i + 1] * dark);
        c[i + 2] = Math.round(c[i + 2] * dark);
      }
    }
}

function cleanCutout(c) {
  for (let i = 0; i < c.length; i += 4) {
    if (c[i + 3] === 0) {
      c[i] = 0;
      c[i + 1] = 0;
      c[i + 2] = 0;
    } else {
      c[i + 3] = 255;
    }
  }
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

const TIERS = {
  wood: { base: [188, 146, 90], light: [216, 176, 118], dark: [134, 100, 58], edge: [232, 196, 138] },
  stone: { base: [136, 134, 126], light: [168, 166, 156], dark: [98, 96, 90], edge: [192, 190, 180] },
  iron: { base: [210, 216, 224], light: [238, 242, 248], dark: [146, 154, 166], edge: [252, 253, 255] },
};
const HAFT = { base: [116, 88, 54], light: [142, 110, 70], dark: [86, 64, 40] };
const LEATHER = { base: [150, 102, 58], light: [182, 130, 80], dark: [108, 72, 42], stitch: [216, 184, 134] };

function headShade(col, x, y, seed, tier) {
  let c = scale(col, 0.92 + vnoise(x, y, seed + 5, 8, 8) * 0.16);
  if (tier === "stone") {
    const h = hash2(x, y, seed + 41);
    if (h > 0.93) c = scale(col, 0.72);
    else if (h < 0.05) c = scale(col, 1.18);
  } else if (tier === "iron") {
    if ((x + y) % 6 === 0) c = scale(c, 1.1);
    if (hash2(x, y, seed + 43) > 0.96) c = scale(c, 0.82);
  } else {
    const g = vnoise(x, y, seed + 45, 10, 3);
    if (g < 0.3) c = scale(c, 0.86);
  }
  return jitterCol(c, x, y, seed + 9, 10);
}

function haftPx(c, x, y, u, v, seed) {
  let col = HAFT.base;
  if (v < -0.9) col = HAFT.light;
  else if (v > 0.9) col = HAFT.dark;
  const g = vnoise(u + 40, v + 40, seed + 3, 14, 2);
  col = scale(col, 0.92 + g * 0.18);
  setPx(c, x, y, jitterCol(col, x, y, seed + 7, 9));
}

function paintTool(c, rng, seed, kind, tier) {
  const T = TIERS[tier];
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const dx = x - 15.5;
      const dy = y - 15.5;
      const u = (dx - dy) * R2;
      const v = (dx + dy) * R2;
      let done = false;
      if (kind === "pickaxe") {
        const cu = u + 9;
        const r = Math.hypot(cu, v);
        const th = Math.atan2(v, cu);
        if (Math.abs(th) < 1.08 && r > 12.0) {
          const t = Math.abs(th) / 1.08;
          const thick = 3.6 * (1 - t * t) + 0.8;
          if (r < 12.0 + thick) {
            let col = T.base;
            if (r > 12.0 + thick - 1.1) col = T.dark;
            else if (r < 13.2) col = T.light;
            if (t > 0.86) col = T.edge;
            setPx(c, x, y, headShade(col, x, y, seed, tier));
            done = true;
          }
        }
      } else if (kind === "axe") {
        if (u > 2.2 && u < 9.8) {
          const belly = -7.8 - 2.6 * Math.sin((Math.PI * (u - 2.2)) / 7.6);
          if (v <= 2.4 && v >= belly) {
            let col = T.base;
            if (v < belly + 1.3) col = T.edge;
            else if (v > 1.0) col = T.dark;
            else if (v < belly + 2.6) col = T.light;
            setPx(c, x, y, headShade(col, x, y, seed, tier));
            done = true;
          }
        }
        if (!done && u > 3.5 && u < 6.8 && v > 2.4 && v < 4.6) {
          setPx(c, x, y, headShade(T.dark, x, y, seed, tier));
          done = true;
        }
      } else if (kind === "shovel") {
        const e = ((u - 8.5) / 5.4) ** 2 + (v / 4.0) ** 2;
        if (e <= 1) {
          let col = T.base;
          if (Math.abs(v) < 0.8) col = T.dark;
          else if (v < -1.6) col = T.light;
          else if (v > 2.6) col = T.dark;
          if (u > 11.5) col = T.edge;
          setPx(c, x, y, headShade(col, x, y, seed, tier));
          done = true;
        }
      } else {
        if (u > -0.5 && u < 12.5) {
          let half = 2.0;
          if (u > 9.5) half = (2.0 * (12.5 - u)) / 3;
          if (Math.abs(v) <= half) {
            let col = T.base;
            if (Math.abs(v) < 0.6) col = T.light;
            else if (Math.abs(v) > half - 0.8) col = T.edge;
            setPx(c, x, y, headShade(col, x, y, seed, tier));
            done = true;
          }
        }
        if (!done && u > -2.6 && u <= -0.5 && Math.abs(v) <= 5.4) {
          let col = T.dark;
          if (Math.abs(v) > 4.4) col = T.light;
          setPx(c, x, y, headShade(col, x, y, seed, tier));
          done = true;
        }
        if (!done && u > -8.5 && u <= -2.6 && Math.abs(v) <= 1.7) {
          let col = [92, 62, 40];
          if (Math.sin(u * 2.4) > 0.2) col = [70, 46, 30];
          setPx(c, x, y, jitterCol(col, x, y, seed + 11, 8));
          done = true;
        }
        if (!done && Math.hypot(u + 10, v) < 2.2) {
          setPx(c, x, y, headShade(Math.hypot(u + 10.6, v + 0.6) < 1 ? T.light : T.base, x, y, seed, tier));
          done = true;
        }
      }
      if (!done && u > -11.5 && u < 6.0 && Math.abs(v) <= 1.7) {
        if (u < -10.6 && Math.abs(v) > 1.0) continue;
        haftPx(c, x, y, u, v, seed);
      }
    }
  bevel(c);
  cleanCutout(c);
}

function paintTorch(c, rng, seed) {
  for (let y = 9; y < 27; y++)
    for (let x = 14; x <= 17; x++) {
      let col = [110, 84, 52];
      if (x === 14) col = scale(col, 0.7);
      if (x === 17) col = scale(col, 0.8);
      if (x === 15) col = scale(col, 1.15);
      setPx(c, x, y, jitterCol(col, x, y, seed + 3, 10));
    }
  for (let y = 3; y < 10; y++)
    for (let x = 12; x <= 19; x++) {
      const ddx = Math.abs(x - 15.5);
      const ddy = Math.abs(y - 6.4);
      if (ddx + ddy * 0.85 > 4.2) continue;
      let col = [82, 56, 34];
      if (ddx < 3 && ddy < 2.8) col = [232, 152, 62];
      if (ddx < 2 && ddy < 1.8) col = [252, 190, 92];
      if (ddx < 1 && ddy < 1) col = [255, 236, 160];
      setPx(c, x, y, jitterCol(col, x, y, seed + 7, 14));
    }
  bevel(c);
  cleanCutout(c);
}

function paintPlank(c, rng, seed) {
  for (let y = 11; y <= 20; y++)
    for (let x = 3; x <= 28; x++) {
      let col = [152, 116, 68];
      const grain = vnoise(x, y, seed, 10, 3);
      col = scale(col, 0.9 + grain * 0.2);
      if (grain > 0.78) col = scale(col, 0.84);
      if (y === 11) col = scale(col, 1.14);
      if (y === 20) col = scale(col, 0.7);
      if (x === 3 || x === 28) col = scale(col, 0.72);
      const d = Math.hypot(x - 10, y - 15);
      if (d < 1.2) col = scale([152, 116, 68], 0.5);
      else if (d < 2.1) col = scale(col, 0.8);
      setPx(c, x, y, jitterCol(col, x, y, seed + 29, 8));
    }
  bevel(c);
  cleanCutout(c);
}

function paintStick(c, rng, seed) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const dx = x - 15.5;
      const dy = y - 15.5;
      const u = (dx - dy) * R2;
      const v = (dx + dy) * R2;
      if (u < -10.5 || u > 10.5 || Math.abs(v) > 1.4) continue;
      if (Math.abs(u) > 9.6 && Math.abs(v) > 0.9) continue;
      let col = HAFT.base;
      if (v < -0.5) col = HAFT.light;
      else if (v > 0.5) col = HAFT.dark;
      col = scale(col, 0.92 + vnoise(u + 40, v + 40, seed, 16, 2) * 0.18);
      setPx(c, x, y, jitterCol(col, x, y, seed + 5, 9));
    }
  bevel(c);
  cleanCutout(c);
}

function paintCoal(c, rng, seed) {
  const cx = [12, 20, 15, 18];
  const cy = [13, 15, 20, 11];
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const dx = x - 15.5;
      const dy = y - 16.5;
      const r = Math.hypot(dx, dy * 0.94) + (fbm(x, y, seed, 2, 8, 8) - 0.5) * 3.2;
      if (r > 9.2) continue;
      let cell = 0;
      let d1 = 1e9;
      for (let i = 0; i < 4; i++) {
        const d = Math.hypot(x - cx[i], y - cy[i]);
        if (d < d1) {
          d1 = d;
          cell = i;
        }
      }
      const facet = [0.86, 1.08, 0.96, 1.18][cell];
      let col = scale([46, 44, 50], facet);
      const light = Math.max(0, (-dx - dy) / (r + 2));
      col = scale(col, 1 + light * 0.5);
      if (d1 > 3.4) col = scale(col, 0.6);
      if (hash2(x, y, seed + 13) > 0.94) col = [104, 102, 112];
      if (r > 8.2) col = scale(col, 0.7);
      setPx(c, x, y, jitterCol(col, x, y, seed + 7, 8));
    }
  bevel(c);
  cleanCutout(c);
}

function paintIngot(c, rng, seed) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      let col = null;
      if (y >= 10 && y <= 14) {
        const t = (y - 10) / 4;
        const x0 = 11 - t * 2;
        const x1 = 22 + t * 2;
        if (x >= x0 && x <= x1) {
          col = scale([234, 238, 244], 0.94 + t * 0.1);
          if (y === 10) col = [248, 250, 253];
        }
      }
      if (y >= 14 && y <= 22) {
        const t = (y - 14) / 8;
        const x0 = 9 - t * 3;
        const x1 = 24 + t * 2;
        if (x >= x0 && x <= x1) {
          col = mix([190, 196, 206], [156, 162, 174], t);
          if (x > x1 - 3) col = scale(col, 0.72);
          if (x < x0 + 2) col = scale(col, 1.14);
          if (y === 22) col = scale(col, 0.7);
          if (x >= 14 && x <= 19 && y >= 17 && y <= 19) col = scale(col, 0.82);
        }
      }
      if (col === null) continue;
      const streak = vnoise(x, y, seed + 3, 16, 2);
      col = scale(col, 0.94 + streak * 0.12);
      if (hash2(x, y, seed + 9) > 0.965) col = scale(col, 1.15);
      setPx(c, x, y, jitterCol(col, x, y, seed + 5, 6));
    }
  bevel(c);
  cleanCutout(c);
}

function paintApple(c, rng, seed) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const dx = x - 15.5;
      const dy = y - 18;
      const dip = dy < -6 ? Math.max(0, 1.6 - Math.abs(dx) * 0.8) : 0;
      const r = Math.hypot(dx * 0.96, (dy + dip) * 1.06);
      if (r > 8.6) continue;
      const nx = dx / 9;
      const ny = dy / 9;
      const light = Math.max(0, -nx * 0.8 - ny * 0.8);
      let col = scale([186, 46, 40], 0.78 + light * 0.5);
      if (r > 7.6) col = scale(col, 0.82);
      const n = fbm(x, y, seed, 2, 8, 8);
      col = scale(col, 0.94 + n * 0.12);
      if (Math.hypot(dx + 3.4, dy + 3.6) < 1.6) col = [246, 208, 190];
      setPx(c, x, y, jitterCol(col, x, y, seed + 3, 8));
    }
  for (let y = 8; y <= 12; y++) {
    const x = Math.round(15.5 + (y - 8) * 0.3);
    setPx(c, x, y, jitterCol([92, 66, 40], x, y, seed + 11, 8));
  }
  for (let y = 9; y <= 12; y++)
    for (let x = 18; x <= 23; x++) {
      const e = ((x - 20.5) / 3.0) ** 2 + ((y - 10.8) / 1.9) ** 2;
      if (e <= 1) setPx(c, x, y, jitterCol(mix([70, 120, 44], [104, 156, 62], (x - 18) / 5), x, y, seed + 15, 10));
    }
  bevel(c);
  cleanCutout(c);
}

function paintBerries(c, rng, seed) {
  const berries = [
    [11, 18, 4.6, [150, 44, 70]],
    [20, 16, 4.4, [166, 52, 78]],
    [16, 23, 4.6, [134, 38, 62]],
  ];
  for (let y = 6; y <= 12; y++)
    for (let x = 12; x <= 20; x++) {
      const e = ((x - 16) / 4.4) ** 2 + ((y - 9) / 2.6) ** 2;
      if (e <= 1) setPx(c, x, y, jitterCol(mix([62, 108, 40], [96, 148, 58], (x - 12) / 8), x, y, seed + 21, 10));
    }
  for (const [bx, by, br, base] of berries)
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const d = Math.hypot(x - bx, y - by);
        if (d > br) continue;
        const light = Math.max(0, (-(x - bx) - (y - by)) / (br + 1));
        let col = scale(base, 0.8 + light * 0.5);
        if (d > br - 1) col = scale(col, 0.8);
        if (Math.hypot(x - bx + br * 0.4, y - by + br * 0.45) < 1.1) col = [244, 210, 214];
        setPx(c, x, y, jitterCol(col, x, y, seed + bx, 8));
      }
  bevel(c);
  cleanCutout(c);
}

function paintBread(c, rng, seed) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const dx = Math.abs(x - 15.5);
      if (dx > 11) continue;
      const dome = 12 + Math.round(2.6 * (dx / 11) ** 2);
      if (y < dome || y > 24) continue;
      const end = dx > 9.5 ? 0.82 : 1;
      let col = mix([206, 156, 82], [176, 122, 56], (y - dome) / 12);
      col = scale(col, end);
      const n = fbm(x, y, seed, 2, 8, 8);
      col = scale(col, 0.94 + n * 0.12);
      if (y === dome) col = scale(col, 1.16);
      if (y === 24) col = scale(col, 0.7);
      for (const sx of [9.5, 15.5, 21.5]) {
        const d = Math.abs(x - sx - (y - 16) * 0.5);
        if (d < 0.8 && y > 13 && y < 21) col = scale([140, 92, 44], 0.9);
        else if (d < 1.7 && d >= 0.8 && y > 13 && y < 21) col = scale(col, 1.1);
      }
      setPx(c, x, y, jitterCol(col, x, y, seed + 5, 8));
    }
  bevel(c);
  cleanCutout(c);
}

function paintHelmet(c, rng, seed) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const dx = x - 15.5;
      let col = null;
      if (y <= 19) {
        const r = Math.hypot(dx, (y - 19.5) * 1.02);
        if (r <= 10.4) {
          const light = Math.max(0, (-dx - (y - 14)) / 12);
          col = scale(LEATHER.base, 0.82 + light * 0.55);
          const n = fbm(x, y, seed, 2, 8, 8);
          col = scale(col, 0.94 + n * 0.12);
          if (Math.abs(dx) < 0.8 && y < 18) col = scale(col, 0.8);
          else if (Math.abs(dx) < 1.6 && y < 18 && (y & 1) === 0) col = LEATHER.stitch;
          if (r > 9.4) col = scale(col, 0.8);
        }
      } else if (y <= 21 && Math.abs(dx) <= 10.8) {
        col = scale(LEATHER.dark, 0.9 + ((x & 3) === 0 ? 0.18 : 0));
        if ((x + 2) % 5 === 0) col = LEATHER.stitch;
        if (y === 21) col = scale(col, 0.75);
      }
      if (col === null) continue;
      setPx(c, x, y, jitterCol(col, x, y, seed + 7, 8));
    }
  bevel(c);
  cleanCutout(c);
}

function paintChest(c, rng, seed) {
  for (let y = 6; y <= 26; y++)
    for (let x = 7; x <= 24; x++) {
      const dx = x - 15.5;
      if (Math.abs(dx) > 8.5) continue;
      if (y < 9 && Math.abs(dx) < 4.5) continue;
      if (y >= 9 && y < 13 && Math.abs(dx) < (13 - y) * 0.9) continue;
      let col = scale(LEATHER.base, 0.86 + Math.max(0, -dx / 16) + vnoise(x, y, seed, 6, 6) * 0.14);
      if (Math.abs(dx) > 7.4) col = scale(col, 0.78);
      if (y === 17 || y === 18) {
        col = scale(LEATHER.dark, 0.85);
        if (Math.abs(dx) < 1.6) col = [198, 168, 94];
      }
      if ((y === 12 || y === 22) && (x & 1) === 0 && Math.abs(dx) < 7) col = LEATHER.stitch;
      setPx(c, x, y, jitterCol(col, x, y, seed + 9, 8));
    }
  bevel(c);
  cleanCutout(c);
}

function paintLegs(c, rng, seed) {
  for (let y = 6; y <= 26; y++)
    for (let x = 8; x <= 23; x++) {
      const dx = x - 15.5;
      let inside = false;
      if (y <= 12) inside = Math.abs(dx) <= 7.5;
      else inside = (dx <= -1.5 && dx >= -7.5) || (dx >= 1.5 && dx <= 7.5);
      if (!inside) continue;
      let col = scale(LEATHER.base, 0.88 + Math.max(0, -dx / 18) + vnoise(x, y, seed, 5, 8) * 0.14);
      if (y <= 7) col = scale(LEATHER.dark, 0.9);
      if (y >= 24) col = scale(col, 0.74);
      if ((Math.abs(dx + 6.5) < 0.8 || Math.abs(dx - 6.5) < 0.8) && (y & 1) === 0 && y > 12) col = LEATHER.stitch;
      if (y === 12) col = scale(col, 0.8);
      setPx(c, x, y, jitterCol(col, x, y, seed + 5, 8));
    }
  bevel(c);
  cleanCutout(c);
}

function paintBoots(c, rng, seed) {
  for (let y = 7; y <= 25; y++)
    for (let x = 9; x <= 24; x++) {
      let col = null;
      if (y <= 17) {
        if (x >= 10 && x <= 17) {
          col = scale(LEATHER.base, 0.88 + vnoise(x, y, seed, 5, 8) * 0.16);
          if (x === 10) col = scale(col, 1.12);
          if (x === 17) col = scale(col, 0.76);
          if ((y === 10 || y === 13) && x >= 12 && x <= 15) col = LEATHER.stitch;
        }
      } else if (y <= 23) {
        const xmax = y === 18 ? 21 : y === 19 ? 22 : 23;
        if (x >= 10 && x <= xmax) {
          col = scale(LEATHER.base, 0.9 + vnoise(x, y, seed, 6, 6) * 0.16);
          if (x >= xmax - 1) col = scale(col, 1.1);
          if (y === 18) col = scale(col, 1.08);
        }
      } else if (x >= 9 && x <= 24) {
        col = [64, 46, 32];
        if (y === 24) col = [82, 60, 42];
      }
      if (col === null) continue;
      setPx(c, x, y, jitterCol(col, x, y, seed + 11, 8));
    }
  bevel(c);
  cleanCutout(c);
}

function paintShield(c, rng, seed) {
  for (let y = 5; y <= 27; y++)
    for (let x = 4; x <= 27; x++) {
      const dx = x - 15.5;
      const half = y <= 13 ? 10.5 : 10.5 * (1 - ((y - 13) / 15) ** 1.4);
      if (Math.abs(dx) > half) continue;
      const edge = half - Math.abs(dx);
      const plank = Math.floor((dx + 10.5) / 4.2);
      let col = scale([150, 114, 66], 0.88 + (plank % 2 === 0 ? 0.12 : 0) + vnoise(x, y, seed, 3, 12) * 0.14);
      if ((x + 10) % 4.2 < 0.7) col = scale(col, 0.72);
      if (edge < 1.6) col = scale([104, 76, 44], 0.95);
      if (y === 5 || y === 6) col = scale(col, 1.08);
      const d = Math.hypot(dx, y - 13);
      if (d < 3.2) col = mix([190, 196, 204], [130, 136, 146], d / 3.2);
      if (d < 1.2) col = [226, 230, 236];
      setPx(c, x, y, jitterCol(col, x, y, seed + 13, 8));
    }
  bevel(c);
  cleanCutout(c);
}

function paintRing(c, rng, seed) {
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const dx = x - 15.5;
      const dy = y - 18;
      const d = Math.hypot(dx, dy);
      let col = null;
      if (d <= 7.4 && d >= 4.6) {
        const a = Math.atan2(dy, dx);
        const light = Math.max(0, -Math.cos(a) * 0.7 - Math.sin(a) * 0.7);
        col = scale([214, 170, 66], 0.72 + light * 0.55);
        if (Math.abs(d - 6) < 0.6) col = scale(col, 1.15);
      }
      const gd = Math.hypot(dx, dy + 8.6);
      if (gd <= 3.0) {
        col = mix([70, 178, 110], [128, 226, 156], Math.max(0, (-dx - (dy + 8.6)) / 4));
        if (gd > 2.2) col = scale(col, 0.72);
        if (Math.hypot(dx + 1, dy + 9.6) < 0.8) col = [234, 255, 240];
      }
      if (col === null) continue;
      setPx(c, x, y, jitterCol(col, x, y, seed + 7, 8));
    }
  bevel(c);
  cleanCutout(c);
}

function paintTallGrass(c, rng, seed) {
  const greens = [
    [58, 96, 40],
    [76, 122, 48],
    [96, 146, 62],
    [128, 158, 70],
  ];
  const blades = 9;
  for (let b = 0; b < blades; b++) {
    const base = 2 + Math.floor(b * 3.1 + rng() * 2.4);
    const h = 10 + rng() * 11;
    const lean = (rng() - 0.5) * 9;
    const col = greens[Math.floor(rng() * greens.length)];
    const tip = mix(col, [168, 196, 110], 0.6);
    for (let t = 0; t <= 1.001; t += 1 / h) {
      const x = Math.round(base + lean * t * t);
      const y = 31 - Math.round(h * t);
      const cc = jitterCol(mix(col, tip, t), x, y, seed + b, 14);
      setPx(c, x, y, cc);
      if (t < 0.35) setPx(c, x + 1, y, scale(cc, 0.85));
    }
  }
  cleanCutout(c);
}

function paintFern(c, rng, seed) {
  const stem = [];
  for (let y = 30; y >= 7; y--) {
    const xs = Math.round(16 + 2.4 * Math.sin((30 - y) * 0.16));
    stem.push([xs, y]);
    setPx(c, xs, y, jitterCol([52, 88, 40], xs, y, seed + 3, 8));
  }
  for (let i = 2; i < stem.length - 1; i += 2) {
    const [xs, y] = stem[i];
    const len = Math.max(2, Math.round((y - 5) * 0.42));
    for (const s of [-1, 1]) {
      for (let t = 1; t <= len; t++) {
        const x = xs + s * t;
        const yy = y - Math.round(t * 0.55);
        const col = mix([64, 108, 46], [108, 158, 70], t / len);
        setPx(c, x, yy, jitterCol(col, x, yy, seed + 7 + s, 12));
        if (t < len - 1 && (t & 1) === 0) setPx(c, x, yy - 1, scale(col, 0.8));
      }
    }
  }
  cleanCutout(c);
}

function flowerHead(c, x0, y0, petal, center, seed, shape) {
  for (let y = y0 - 4; y <= y0 + 4; y++)
    for (let x = x0 - 4; x <= x0 + 4; x++) {
      const dx = x - x0;
      const dy = y - y0;
      let inside = false;
      if (shape === "round") inside = Math.hypot(dx, dy) <= 3.4;
      else inside = Math.abs(dx) + Math.abs(dy) <= 3;
      if (!inside) continue;
      const d = Math.hypot(dx, dy);
      let col = petal;
      if (d > 2.5) col = scale(petal, 0.78);
      if (Math.abs(dx) + Math.abs(dy) <= 1) col = center;
      if (dx === -1 && dy === -2) col = scale(petal, 1.3);
      setPx(c, x, y, jitterCol(col, x, y, seed + x0, 10));
    }
}

function paintFlower(c, rng, seed, kind) {
  const stemX = 15;
  for (let y = 14; y <= 30; y++) {
    const x = stemX + (y > 22 ? (y - 22) >> 2 : 0);
    setPx(c, x, y, jitterCol([62, 104, 42], x, y, seed + 3, 8));
  }
  for (let t = 0; t < 4; t++) {
    setPx(c, stemX - 1 - t, 24 - t, jitterCol([74, 122, 48], t, 0, seed + 5, 8));
    setPx(c, stemX - 2 - t, 24 - t, jitterCol([88, 138, 56], t, 1, seed + 5, 8));
  }
  if (kind === "red") flowerHead(c, 16, 10, [198, 46, 40], [64, 26, 24], seed, "round");
  else if (kind === "coral") {
    flowerHead(c, 13, 10, [236, 132, 108], [250, 190, 160], seed, "round");
    flowerHead(c, 19, 8, [240, 148, 122], [252, 200, 172], seed, "cross");
    flowerHead(c, 18, 13, [226, 116, 96], [248, 180, 152], seed, "cross");
  } else if (kind === "yellow") {
    flowerHead(c, 16, 9, [228, 196, 66], [196, 124, 40], seed, "cross");
    for (const [ox, oy] of [
      [-3, 0],
      [3, 0],
      [0, -3],
      [0, 3],
    ])
      setPx(c, 16 + ox, 9 + oy, jitterCol([240, 214, 92], ox, oy, seed + 9, 8));
  } else {
    for (let y = 5; y <= 14; y++)
      for (const s of [-1, 0, 1]) {
        const h = hash2(s + 2, y, seed + 11);
        if (h < 0.55) {
          const col = mix([128, 74, 168], [178, 118, 214], h * 2.4);
          setPx(c, 16 + s + (y > 20 ? 1 : 0), y, jitterCol(col, s, y, seed + 13, 12));
        }
      }
  }
  cleanCutout(c);
}

function paintMushroom(c, rng, seed, kind) {
  const red = kind === "red";
  const capCol = red ? [188, 54, 44] : [196, 206, 204];
  const capLight = red ? [224, 92, 78] : [228, 238, 236];
  const stemCol = red ? [226, 214, 188] : [178, 186, 182];
  const sw = red ? 3 : 2;
  for (let y = 16; y <= 28; y++)
    for (let x = 16 - sw; x <= 15 + sw; x++) {
      let col = scale(stemCol, 0.86 + ((x - 16 + sw) / (sw * 2)) * 0.28);
      if (y === 28) col = scale(col, 0.75);
      setPx(c, x, y, jitterCol(col, x, y, seed + 5, 8));
    }
  for (let y = 7; y <= 17; y++)
    for (let x = 5; x <= 26; x++) {
      const dx = (x - 15.5) / (red ? 10.5 : 8.5);
      const dy = (y - 17) / (red ? 10 : 12);
      const e = dx * dx + dy * dy;
      if (e > 1 || y < 7) continue;
      const light = Math.max(0, (-dx - dy * 1.4) * 0.5);
      let col = scale(mix(capCol, capLight, light), 0.9 + fbm(x, y, seed, 2, 8, 8) * 0.16);
      if (y === 17) col = scale(col, 0.6);
      if (y === 16 && Math.abs(dx) > 0.75) col = scale(col, 0.75);
      setPx(c, x, y, jitterCol(col, x, y, seed + 9, 8));
    }
  if (red) {
    for (const [sx, sy] of [
      [10, 12],
      [18, 9],
      [21, 14],
    ])
      for (let y = sy - 1; y <= sy + 1; y++)
        for (let x = sx - 1; x <= sx + 1; x++) {
          if (Math.abs(x - sx) + Math.abs(y - sy) <= 1) setPx(c, x, y, [240, 232, 220]);
        }
  } else {
    for (let x = 8; x <= 23; x++) if ((x & 1) === 0) setPx(c, x, 15, scale([150, 162, 160], 0.9));
  }
  bevel(c);
  cleanCutout(c);
}

function paintVine(c, rng, seed) {
  const strands = [
    [9, 27],
    [21, 19],
  ];
  for (const [x0, len] of strands) {
    for (let y = 0; y <= len; y++) {
      const x = x0 + Math.round(1.6 * Math.sin(y * 0.34 + x0));
      setPx(c, x, y, jitterCol([70, 92, 48], x, y, seed + x0, 8));
      if (y % 3 === 2 && y < len - 1) {
        const s = (Math.floor(y / 3) & 1) === 0 ? 1 : -1;
        setPx(c, x + s, y, jitterCol([86, 128, 54], x + s, y, seed + 3, 10));
        setPx(c, x + s * 2, y, jitterCol([104, 150, 64], x + s * 2, y, seed + 3, 10));
        setPx(c, x + s * 2, y + 1, jitterCol([86, 128, 54], x + s * 2, y + 1, seed + 3, 10));
        setPx(c, x + s, y + 1, jitterCol([70, 108, 46], x + s, y + 1, seed + 3, 10));
      }
    }
  }
  cleanCutout(c);
}

function paintLantern(c, rng, seed) {
  setPx(c, 15, 1, [70, 68, 72]);
  setPx(c, 16, 1, [70, 68, 72]);
  setPx(c, 15, 2, [92, 90, 94]);
  setPx(c, 16, 2, [92, 90, 94]);
  for (let y = 3; y <= 5; y++)
    for (let x = 13; x <= 18; x++) setPx(c, x, y, jitterCol([58, 56, 60], x, y, seed + 3, 6));
  for (let y = 6; y <= 21; y++)
    for (let x = 11; x <= 20; x++) {
      const frame = x <= 12 || x >= 19 || y === 13 || y === 14;
      if (frame) {
        setPx(c, x, y, jitterCol(scale([62, 60, 64], x <= 12 ? 1.15 : 0.9), x, y, seed + 5, 6));
        continue;
      }
      const d = Math.hypot(x - 15.5, (y - 13.5) * 0.8);
      let col = [214, 132, 52];
      if (d < 5) col = [250, 178, 78];
      if (d < 2.6) col = [255, 232, 148];
      setPx(c, x, y, jitterCol(col, x, y, seed + 7, 10));
    }
  for (let y = 22; y <= 24; y++)
    for (let x = 12; x <= 19; x++) setPx(c, x, y, jitterCol(scale([58, 56, 60], y === 22 ? 1.1 : 0.85), x, y, seed + 9, 6));
  setPx(c, 15, 25, [70, 68, 72]);
  setPx(c, 16, 25, [70, 68, 72]);
  bevel(c);
  cleanCutout(c);
}

function paintRailing(c, rng, seed) {
  const teal = [58, 112, 106];
  for (let x = 2; x <= 29; x++) {
    for (let y = 7; y <= 10; y++) {
      let col = scale(teal, y === 7 ? 1.3 : y === 10 ? 0.7 : 1);
      setPx(c, x, y, jitterCol(col, x, y, seed + 3, 8));
    }
    for (let y = 25; y <= 27; y++) {
      let col = scale(teal, y === 25 ? 1.15 : 0.8);
      setPx(c, x, y, jitterCol(col, x, y, seed + 5, 8));
    }
  }
  for (const bx of [4, 12, 19, 27]) {
    for (let y = 11; y <= 24; y++) {
      setPx(c, bx, y, jitterCol(scale(teal, 1.12), bx, y, seed + 7, 8));
      setPx(c, bx + 1, y, jitterCol(scale(teal, 0.72), bx + 1, y, seed + 7, 8));
    }
    setPx(c, bx, 6, jitterCol(scale(teal, 1.25), bx, 6, seed + 9, 6));
    setPx(c, bx + 1, 6, jitterCol(scale(teal, 1.05), bx + 1, 6, seed + 9, 6));
  }
  bevel(c);
  cleanCutout(c);
}

function paintCrate(c, rng, seed) {
  for (let y = 3; y <= 28; y++)
    for (let x = 3; x <= 28; x++) {
      const frame = x < 6 || x > 25 || y < 6 || y > 25;
      let col;
      if (frame) {
        col = scale([122, 90, 52], 0.9 + vnoise(x, y, seed, 12, 3) * 0.2);
        if (x < 4 || x > 27 || y < 4 || y > 27) col = scale(col, 0.8);
      } else {
        col = scale([152, 116, 68], 0.88 + vnoise(x, y, seed + 3, 10, 4) * 0.2);
        const d1 = Math.abs((x - 6) - (y - 6));
        const d2 = Math.abs((x - 6) - (25 - y));
        if (d1 < 1.6 || d2 < 1.6) col = scale([134, 100, 58], 0.95 + vnoise(x, y, seed + 7, 4, 4) * 0.15);
        if (d1 < 0.6 || d2 < 0.6) col = scale(col, 0.78);
      }
      const corner = (x < 6 && y < 6) || (x > 25 && y < 6) || (x < 6 && y > 25) || (x > 25 && y > 25);
      if (corner && hash2(x, y, seed + 11) > 0.7) col = scale(col, 0.85);
      setPx(c, x, y, jitterCol(col, x, y, seed + 13, 8));
    }
  for (const [nx, ny] of [
    [4, 4],
    [27, 4],
    [4, 27],
    [27, 27],
  ])
    setPx(c, nx, ny, [168, 168, 172]);
  bevel(c, 1.12, 0.82);
  cleanCutout(c);
}

function paintBarrel(c, rng, seed) {
  for (let y = 4; y <= 27; y++)
    for (let x = 5; x <= 26; x++) {
      const t = (y - 4) / 23;
      const half = 8.5 + 2.6 * Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
      const dx = x - 15.5;
      if (Math.abs(dx) > half) continue;
      const hoop = (y >= 8 && y <= 10) || (y >= 21 && y <= 23);
      let col;
      if (hoop) {
        col = scale([74, 76, 82], y % 3 === 0 ? 1.25 : 0.9);
      } else {
        const stave = Math.floor(((dx + half) / (half * 2)) * 6);
        col = scale([134, 98, 58], 0.82 + (stave % 2 === 0 ? 0.14 : 0.02) + stave * 0.015);
        col = scale(col, 0.92 + vnoise(x, y, seed + 5, 3, 12) * 0.16);
        const sx = ((dx + half) / (half * 2)) * 6;
        if (sx % 1 < 0.09) col = scale(col, 0.7);
      }
      const light = Math.max(0, -dx / half) * 0.3;
      col = scale(col, 1 + light - Math.max(0, dx / half) * 0.25);
      if (y === 4 || y === 27) col = scale(col, 0.75);
      setPx(c, x, y, jitterCol(col, x, y, seed + 9, 8));
    }
  bevel(c);
  cleanCutout(c);
}

function paintPlanter(c, rng, seed) {
  for (let t = 0; t < 5; t++) {
    const bx = 9 + t * 3 + Math.floor(hash2(t, 1, seed) * 2);
    const h = 4 + Math.floor(hash2(t, 2, seed) * 4);
    for (let i = 0; i <= h; i++) {
      const x = bx + (i > h - 2 ? (t & 1 ? 1 : -1) : 0);
      setPx(c, x, 15 - i, jitterCol(mix([62, 104, 42], [104, 152, 64], i / h), x, 15 - i, seed + t, 10));
    }
  }
  for (const [fx, fy, col] of [
    [10, 8, [236, 132, 108]],
    [20, 7, [228, 196, 66]],
  ]) {
    setPx(c, fx, fy, col);
    setPx(c, fx + 1, fy, scale(col, 0.85));
    setPx(c, fx, fy + 1, scale(col, 0.85));
    setPx(c, fx - 1, fy, scale(col, 0.9));
    setPx(c, fx, fy - 1, scale(col, 1.15));
  }
  for (let y = 14; y <= 16; y++)
    for (let x = 6; x <= 25; x++) setPx(c, x, y, jitterCol([70, 50, 36], x, y, seed + 3, 10));
  for (let y = 16; y <= 27; y++)
    for (let x = 4; x <= 27; x++) {
      const t = (y - 16) / 11;
      const half = 11.5 - t * 2.5;
      const dx = x - 15.5;
      if (Math.abs(dx) > half) continue;
      let col = scale([178, 102, 66], 0.9 + vnoise(x, y, seed + 7, 8, 4) * 0.16);
      if (y <= 18) col = scale(col, 1.16);
      if (Math.abs(dx) > half - 1.2) col = scale(col, 0.78);
      if (y === 27) col = scale(col, 0.7);
      if ((y === 21 || y === 22) && Math.abs(dx) < half - 2) col = scale(col, 0.86);
      setPx(c, x, y, jitterCol(col, x, y, seed + 11, 8));
    }
  bevel(c);
  cleanCutout(c);
}

const ITEM_DEFS = [
  ...["wood", "stone", "iron"].flatMap((tier) =>
    ["pickaxe", "axe", "shovel", "sword"].map((kind) => ({
      name: `${tier}_${kind}`,
      group: "tool",
      paint: (c, rng, seed) => paintTool(c, rng, seed, kind, tier),
    })),
  ),
  { name: "torch", group: "block", paint: paintTorch },
  { name: "plank", group: "block", paint: paintPlank },
  { name: "stick", group: "material", paint: paintStick },
  { name: "coal", group: "material", paint: paintCoal },
  { name: "iron_ingot", group: "material", paint: paintIngot },
  { name: "apple", group: "food", paint: paintApple },
  { name: "berries", group: "food", paint: paintBerries },
  { name: "bread", group: "food", paint: paintBread },
  { name: "helmet_leather", group: "equipment", paint: paintHelmet },
  { name: "chest_leather", group: "equipment", paint: paintChest },
  { name: "legs_leather", group: "equipment", paint: paintLegs },
  { name: "boots_leather", group: "equipment", paint: paintBoots },
  { name: "shield_wood", group: "equipment", paint: paintShield },
  { name: "ring_luck", group: "equipment", paint: paintRing },
];

const PROP_DEFS = [
  { name: "tall_grass", group: "vegetation", paint: paintTallGrass },
  { name: "fern", group: "vegetation", paint: paintFern },
  { name: "flower_red", group: "vegetation", paint: (c, rng, s) => paintFlower(c, rng, s, "red") },
  { name: "flower_coral", group: "vegetation", paint: (c, rng, s) => paintFlower(c, rng, s, "coral") },
  { name: "flower_yellow", group: "vegetation", paint: (c, rng, s) => paintFlower(c, rng, s, "yellow") },
  { name: "flower_purple", group: "vegetation", paint: (c, rng, s) => paintFlower(c, rng, s, "purple") },
  { name: "mushroom_red", group: "vegetation", paint: (c, rng, s) => paintMushroom(c, rng, s, "red") },
  { name: "mushroom_pale", group: "vegetation", paint: (c, rng, s) => paintMushroom(c, rng, s, "pale") },
  { name: "vine", group: "vegetation", paint: paintVine },
  { name: "lantern", group: "prop", paint: paintLantern },
  { name: "railing", group: "prop", paint: paintRailing },
  { name: "crate", group: "prop", paint: paintCrate },
  { name: "barrel", group: "prop", paint: paintBarrel },
  { name: "planter", group: "prop", paint: paintPlanter },
];

function writeSet(dir, defs, extra) {
  mkdirSync(dir, { recursive: true });
  const entries = [];
  const canvases = [];
  let index = 0;
  for (const def of defs) {
    const seed = fnv(`item:${def.name}`);
    const rng = mulberry32(seed);
    const c = makeCanvas();
    def.paint(c, rng, seed);
    const file = `${def.name}.png`;
    writeFileSync(join(dir, file), encodePng(c, SIZE, SIZE));
    entries.push({ index, name: def.name, file, size: [SIZE, SIZE], group: def.group });
    canvases.push({ data: c });
    index++;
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
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const si = ((cy + y) * W + (cx + x)) * 4;
        const chk = ((x >> 3) + (y >> 3)) % 2 === 0;
        sheet[si] = chk ? 148 : 118;
        sheet[si + 1] = chk ? 148 : 118;
        sheet[si + 2] = chk ? 150 : 120;
        sheet[si + 3] = 255;
        const tx = x % SIZE;
        const ty = y % SIZE;
        const ti = (ty * SIZE + tx) * 4;
        const a = canvases[i].data[ti + 3] / 255;
        sheet[si] = Math.round(canvases[i].data[ti] * a + sheet[si] * (1 - a));
        sheet[si + 1] = Math.round(canvases[i].data[ti + 1] * a + sheet[si + 1] * (1 - a));
        sheet[si + 2] = Math.round(canvases[i].data[ti + 2] * a + sheet[si + 2] * (1 - a));
      }
  }
  writeFileSync(join(dir, "_sheet.png"), encodePng(sheet, W, H));

  const manifest = {
    version: 1,
    size: SIZE,
    layerCount: entries.length,
    sheet: { file: "_sheet.png", cell: CELL, tile: TILE, gap: GAP, columns: cols, order: "layer index ascending" },
    layers: entries,
    ...extra,
  };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  return entries.length;
}

function main() {
  const nItems = writeSet(ITEMS_DIR, ITEM_DEFS, {
    equipmentSlots: {
      head: "helmet_leather",
      chest: "chest_leather",
      legs: "legs_leather",
      feet: "boots_leather",
      mainHand: "iron_sword",
      offHand: "shield_wood",
      accessory: "ring_luck",
    },
  });
  const nProps = writeSet(PROPS_DIR, PROP_DEFS, {});
  console.log(`wrote ${nItems} item icons to public/textures/items and ${nProps} prop textures to public/textures/props (+ manifests, + _sheet.png each)`);
}

main();
