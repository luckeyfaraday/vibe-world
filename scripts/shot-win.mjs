#!/usr/bin/env node
/**
 * Windows-friendly single screenshot of a running page.
 *
 * The sibling scripts/shot.mjs drives Chrome over --remote-debugging-pipe with
 * inherited stdio fds 3/4, which is a POSIX-ism that does not carry to Windows.
 * This one launches headless Chrome with --remote-debugging-port and speaks CDP
 * over the built-in Node WebSocket (Node >= 22), so it runs unmodified here.
 *
 * Usage: start a server (npm run dev), then
 *   PAGE="http://127.0.0.1:5173/?radius=6" VIEW=1 NAME=forest node scripts/shot-win.mjs
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const CHROME = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL_ = process.env.PAGE ?? "http://127.0.0.1:5173/?radius=6";
const OUT = process.env.OUT ?? "C:/Users/jpb20/Desktop/vibe-world/.shots";
const NAME = process.env.NAME ?? "shot";
const WAIT_MS = Number(process.env.WAIT_MS ?? 90000);
const WIDTH = Number(process.env.WIDTH ?? 1600);
const HEIGHT = Number(process.env.HEIGHT ?? 900);
const PORT = Number(process.env.PORT ?? 9333);
const mark = (t) => process.stdout.write(`${t}\n`);

const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu-sandbox", "--no-first-run", "--no-default-browser-check",
  "--hide-scrollbars", "--mute-audio",
  "--enable-webgl", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
  `--window-size=${WIDTH},${HEIGHT}`,
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${process.env.TEMP ?? OUT}/vibe-shot-profile-${process.pid}`,
  URL_,
], { stdio: ["ignore", "pipe", "pipe"] });
chrome.stderr.on("data", () => undefined);
chrome.stdout.on("data", () => undefined);

let ws;
let nextId = 1;
const pending = new Map();
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}

async function fetchJson(path) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`);
  return res.json();
}

async function main() {
  mkdirSync(OUT, { recursive: true });

  // Wait for the DevTools endpoint and a page target on http.
  let wsUrl;
  for (let waited = 0; waited < 30000 && !wsUrl; waited += 250) {
    try {
      const targets = await fetchJson("/json/list");
      const page = targets.find((t) => t.type === "page" && t.url.startsWith("http"));
      if (page) wsUrl = page.webSocketDebuggerUrl;
    } catch { /* endpoint not up yet */ }
    if (!wsUrl) await delay(250);
  }
  if (!wsUrl) throw new Error("no http page target appeared");
  mark(`attaching ${wsUrl}`);

  ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("ws error")), { once: true });
  });
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (!msg.id) return;
    const req = pending.get(msg.id);
    if (!req) return;
    pending.delete(msg.id);
    if (msg.error) req.reject(new Error(msg.error.message));
    else req.resolve(msg.result);
  });

  await send("Runtime.enable");
  if (process.env.VIEW !== undefined) {
    for (let waited = 0; waited < 30000; waited += 500) {
      const r = await send("Runtime.evaluate", { expression: "!!window.__VOXEL_BENCHMARK__", returnByValue: true });
      if (r.result?.value === true) break;
      await delay(500);
    }
    await send("Runtime.evaluate", { expression: `window.__VOXEL_BENCHMARK__.setView(${process.env.VIEW})`, returnByValue: true });
    mark(`set view ${process.env.VIEW}`);
  }

  const probe = `(() => { const b = document.querySelector('#boot'); return { text: b ? b.textContent : null,
    err: document.documentElement.dataset.bootError ?? null,
    st: window.__VOXEL_BENCHMARK__ ? window.__VOXEL_BENCHMARK__.state() : null }; })()`;
  for (let waited = 0; waited < WAIT_MS; waited += 5000) {
    await delay(5000);
    let value;
    try {
      const r = await send("Runtime.evaluate", { expression: probe, returnByValue: true });
      value = r.result?.value;
    } catch (error) { mark(`evaluate failed: ${error.message}`); break; }
    mark(`t+${(waited + 5000) / 1000}s ${JSON.stringify(value)}`);
    if (value?.err) break;
    const st = value?.st;
    if (st && st.loaded >= st.desired && st.queuedLoads === 0 && st.queuedMeshes === 0
      && st.queuedUploads === 0 && st.loading === 0 && st.activeMeshes === 0) { mark("converged"); break; }
  }

  const shot = await send("Page.captureScreenshot", { format: "png", fromSurface: true });
  writeFileSync(`${OUT}/${NAME}.png`, Buffer.from(shot.data, "base64"));
  mark(`wrote ${OUT}/${NAME}.png`);
}

main().then(() => { chrome.kill(); process.exit(0); })
  .catch((e) => { mark(`ERROR ${e.message}`); chrome.kill(); process.exit(1); });
