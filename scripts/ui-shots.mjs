#!/usr/bin/env node
/**
 * Headless captures of every UI screen, for review against `references/`.
 *
 * Starts the Vite dev server, drives `ui-dev.html` with a pose in the query
 * string — which the page hands straight to the `globalThis.__uiPose` hook —
 * and photographs the result with headless Chrome. No new dependencies: Chrome
 * is whatever the machine already has, and the poses are URLs rather than
 * injected script, so every state in here is one a human can also open.
 *
 * After the plain shots it composes same-scale A/B stills — the capture beside
 * the SPEC-SHEET region it is judged against, both at one scale factor — so a
 * reviewer compares like against like instead of two windows at arm's length.
 *
 *   node scripts/ui-shots.mjs
 *   node scripts/ui-shots.mjs --only=death --out=/tmp/shots --size=1920x1080
 *
 * Output lands in dist/ui-shots (gitignored) unless --out says otherwise.
 * Cleanup is unconditional: the exit code is assigned at the end, never
 * `process.exit`ed mid-flight, so Vite and the temp Chrome profile die even
 * when startup fails.
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, value] = arg.replace(/^--/, "").split("=");
    return [key, value ?? "true"];
  }),
);

const OUT = args.get("out") ?? join(ROOT, "dist/ui-shots");
const PORT = Number(args.get("port") ?? 5177);
const [WIDTH, HEIGHT] = (args.get("size") ?? "1600x900").split("x").map(Number);
const ONLY = args.get("only") ?? null;

/**
 * The poses. Each `query` is applied through the page's pose hook, so what is
 * photographed is exactly what a reviewer gets by opening the same URL.
 * Backdrops stay on the clean plates (0–2 in dev-ui.ts); 3–4 carry the game's
 * baked HUD and would double-render it under ours.
 */
const SHOTS = [
  { name: "hud", query: "panel=none&backdrop=0", what: "HUD only, no panel" },
  { name: "inventory", query: "panel=inventory&backdrop=0", what: "36 slots, hotbar row, 7 equipment slots" },
  {
    name: "inventory-tooltip",
    query: "panel=inventory&backdrop=0&tooltip=hotbar:0",
    what: "hover tooltip on a worn tool",
  },
  {
    name: "inventory-drag",
    query: "panel=inventory&backdrop=0&cursor=torch:24&pointer=760,470",
    what: "a stack held on the cursor",
  },
  { name: "workbench", query: "panel=workbench&backdrop=1", what: "3×3 grid resolving a recipe" },
  { name: "container", query: "panel=container&backdrop=1", what: "chest over the backpack" },
  { name: "death", query: "panel=death&backdrop=2", what: "death overlay and respawn" },
];

/**
 * Same-scale A/B pairs: `a` is the reference region, `b` our capture region,
 * both rendered at `scale`. Crop boxes are fractions of each source so they
 * survive resolution changes; null means the whole image.
 */
const SPEC = join(ROOT, "references/SPEC-SHEET.png");
const COMPOSITES = [
  {
    name: "ab-inventory-full",
    scale: 1,
    a: { src: SPEC, crop: null, label: "REFERENCE — SPEC-SHEET.png" },
    b: { src: "inventory.png", crop: null, label: "BUILD — inventory.png" },
  },
  {
    name: "ab-character",
    scale: 2,
    a: {
      src: SPEC,
      crop: { x: 0.006, y: 0.33, w: 0.325, h: 0.345 },
      label: "REFERENCE — character & progression",
    },
    b: {
      src: "inventory.png",
      crop: { x: 0.155, y: 0.125, w: 0.51, h: 0.375 },
      label: "BUILD — character panel",
    },
  },
];

const CHROMES = [
  process.env["CHROME_BIN"],
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter(Boolean);

const run = (command, argv, options = {}) =>
  new Promise((resolve) => {
    const child = spawn(command, argv, { stdio: "ignore", ...options });
    child.on("error", () => resolve(1));
    child.on("exit", (code) => resolve(code ?? 1));
  });

async function findChrome() {
  for (const candidate of CHROMES) {
    if ((await run(candidate, ["--version"])) === 0) return candidate;
  }
  return null;
}

async function waitForServer(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // Server not up yet — that is the normal case for the first few tries.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

/** Natural pixel size from a PNG header, so composites can do real math. */
function pngSize(file) {
  const header = readFileSync(file);
  return { width: header.readUInt32BE(16), height: header.readUInt32BE(20) };
}

/** One side of an A/B still: an overflow-hidden window over the source. */
function compositeFigure(side, scale) {
  const size = pngSize(side.src.startsWith("/") ? side.src : join(OUT, side.src));
  const crop = side.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const w = Math.round(size.width * crop.w * scale);
  const h = Math.round(size.height * crop.h * scale);
  const src = side.src.startsWith("/") ? side.src : side.src;
  return [
    "<figure style='margin:0'>",
    `<div style="overflow:hidden;position:relative;width:${w}px;height:${h}px;background:#000">`,
    `<img src="${src}" style="position:absolute;display:block;` +
      `left:${-Math.round(size.width * crop.x * scale)}px;` +
      `top:${-Math.round(size.height * crop.y * scale)}px;` +
      `width:${Math.round(size.width * scale)}px;height:${Math.round(size.height * scale)}px">`,
    "</div>",
    `<figcaption style="font:11px monospace;color:#9aa0a6;padding:6px 0">${side.label} · scale ${scale}</figcaption>`,
    "</figure>",
  ].join("");
}

/** Photograph an HTML page with the same Chrome — compositing without deps. */
async function shootPage(chrome, profile, htmlFile, pngFile, width, height) {
  return run(chrome, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--allow-file-access-from-files",
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`,
    "--virtual-time-budget=3000",
    `--screenshot=${pngFile}`,
    `file://${htmlFile}`,
  ]);
}

async function makeComposites(chrome, profile) {
  let failures = 0;
  for (const pair of COMPOSITES) {
    if (ONLY && pair.name !== ONLY && ONLY !== "ab") continue;
    const a = compositeFigure(pair.a, pair.scale);
    const b = compositeFigure(pair.b, pair.scale);
    const html = join(OUT, `${pair.name}.html`);
    writeFileSync(
      html,
      `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#101216}</style></head>` +
        `<body><div style="display:flex;gap:24px;padding:24px;align-items:flex-start">${a}${b}</div></body></html>`,
    );
    const wa = Math.round(pngSize(pair.a.src).width * (pair.a.crop?.w ?? 1) * pair.scale);
    const wb = Math.round(
      pngSize(pair.b.src.startsWith("/") ? pair.b.src : join(OUT, pair.b.src)).width *
        (pair.b.crop?.w ?? 1) *
        pair.scale,
    );
    const ha = Math.round(pngSize(pair.a.src).height * (pair.a.crop?.h ?? 1) * pair.scale);
    const hb = Math.round(
      pngSize(pair.b.src.startsWith("/") ? pair.b.src : join(OUT, pair.b.src)).height *
        (pair.b.crop?.h ?? 1) *
        pair.scale,
    );
    const code = await shootPage(
      chrome,
      profile,
      html,
      join(OUT, `${pair.name}.png`),
      wa + wb + 96,
      Math.max(ha, hb) + 120,
    );
    if (code === 0) console.log(`✓ ${pair.name.padEnd(18)} same-scale A/B`);
    else {
      failures++;
      console.error(`✗ ${pair.name.padEnd(18)} chrome exited ${code}`);
    }
  }
  return failures;
}

async function main() {
  const chrome = await findChrome();
  if (!chrome) {
    console.error(
      "No Chrome found. Install Google Chrome or Chromium, or set CHROME_BIN to its path.",
    );
    return 1;
  }

  mkdirSync(OUT, { recursive: true });
  const profile = mkdtempSync(join(tmpdir(), "vibe-ui-shots-"));

  const vite = spawn(
    process.execPath,
    [join(ROOT, "node_modules/vite/bin/vite.js"), "--port", String(PORT), "--strictPort"],
    { cwd: ROOT, stdio: "ignore" },
  );

  let failures = 0;
  try {
    const base = `http://localhost:${PORT}/ui-dev.html`;
    if (!(await waitForServer(base))) {
      console.error(`Vite did not come up on port ${PORT}.`);
      return 1;
    }

    for (const shot of SHOTS) {
      if (ONLY && shot.name !== ONLY) continue;
      const file = join(OUT, `${shot.name}.png`);
      const code = await run(chrome, [
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        `--user-data-dir=${profile}`,
        `--window-size=${WIDTH},${HEIGHT}`,
        // Lets fonts, the backdrop still and the entry module settle before the
        // shutter, without a real-time sleep per shot.
        "--virtual-time-budget=6000",
        `--screenshot=${file}`,
        `${base}?${shot.query}&chrome=0`,
      ]);
      if (code === 0) {
        console.log(`✓ ${shot.name.padEnd(18)} ${shot.what}`);
      } else {
        failures++;
        console.error(`✗ ${shot.name.padEnd(18)} chrome exited ${code}`);
      }
    }

    if (!ONLY) failures += await makeComposites(chrome, profile);
  } finally {
    vite.kill();
    rmSync(profile, { recursive: true, force: true });
  }

  console.log(`\n${failures ? `${failures} shot(s) failed. ` : ""}Output: ${OUT}`);
  return failures ? 1 : 0;
}

process.exitCode = await main();
