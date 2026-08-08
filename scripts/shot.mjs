#!/usr/bin/env node
/**
 * One screenshot of a running page, on a real clock.
 *
 * Complements scripts/headless-voxel.mjs, which is the full gated benchmark.
 * This one answers "what does it look like right now" in a few seconds and
 * prints the streaming counters while it waits, which is what you want when
 * the world comes up empty.
 *
 * Three things here are load-bearing, each of which cost a debugging run:
 *
 *  - No --virtual-time-budget. Virtual time fast-forwards timers but does not
 *    wait on worker round-trips, so chunk generation never lands and every
 *    capture shows an empty sky.
 *  - Served over http, not file://. Module workers and fetch do not behave
 *    under file:// even with --allow-file-access-from-files.
 *  - Chrome is launched *at* the page and this attaches to the tab it opened.
 *    Target.createTarget + Page.navigate raced and left the tab on about:blank.
 *
 * Usage: start a server (npm run preview), then
 *   PAGE=http://127.0.0.1:4319/?radius=6 VIEW=1 NAME=forest node scripts/shot.mjs
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const URL_ = process.env.PAGE ?? "http://127.0.0.1:4319/?radius=4";
const OUT = process.env.OUT ?? "/tmp/vibe-world-shots";
const NAME = process.env.NAME ?? "shot";
const WAIT_MS = Number(process.env.WAIT_MS ?? 90000);
const WIDTH = Number(process.env.WIDTH ?? 1600);
const HEIGHT = Number(process.env.HEIGHT ?? 900);
const mark = (t) => process.stdout.write(`${t}\n`);

const chrome = spawn("/usr/bin/google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--hide-scrollbars",
  "--enable-webgl", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
  `--window-size=${WIDTH},${HEIGHT}`,
  "--remote-debugging-pipe", `--user-data-dir=/tmp/shot-profile-${process.pid}`, URL_,
], { stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"] });
chrome.stderr.on("data", () => undefined);
chrome.stdout.on("data", () => undefined);

const input = chrome.stdio[3], output = chrome.stdio[4];
let nextId = 1, buffered = "";
const pending = new Map();
output.on("data", (chunk) => {
  buffered += chunk.toString("utf8");
  for (let s = buffered.indexOf("\0"); s >= 0; s = buffered.indexOf("\0")) {
    const packet = buffered.slice(0, s);
    buffered = buffered.slice(s + 1);
    if (!packet) continue;
    const msg = JSON.parse(packet);
    if (!msg.id) continue;
    const req = pending.get(msg.id);
    if (!req) continue;
    pending.delete(msg.id);
    if (msg.error) req.reject(new Error(msg.error.message)); else req.resolve(msg.result);
  }
});
chrome.once("exit", (code, signal) => {
  const error = new Error(`Chrome exited (${code ?? signal})`);
  for (const r of pending.values()) r.reject(error);
  pending.clear();
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
});

async function main() {
  mkdirSync(OUT, { recursive: true });
  let pageTarget;
  for (let waited = 0; waited < 20000 && !pageTarget; waited += 250) {
    const { targetInfos } = await send("Target.getTargets");
    pageTarget = targetInfos.find((t) => t.type === "page" && t.url.startsWith("http"));
    if (!pageTarget) await delay(250);
  }
  if (!pageTarget) throw new Error("no http page target appeared");
  mark(`attached to ${pageTarget.url}`);
  const { sessionId } = await send("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true });
  const sp = (m, p = {}) => send(m, p, sessionId);
  await sp("Runtime.enable");
  if (process.env.VIEW !== undefined) {
    for (let waited = 0; waited < 30000; waited += 500) {
      const r = await sp("Runtime.evaluate", { expression: "!!window.__VOXEL_BENCHMARK__", returnByValue: true });
      if (r.result?.value === true) break;
      await delay(500);
    }
    await sp("Runtime.evaluate", { expression: `window.__VOXEL_BENCHMARK__.setView(${process.env.VIEW})`, returnByValue: true });
    mark(`set view ${process.env.VIEW}`);
  }

  const probe = `(() => { const b = document.querySelector('#boot'); return { text: b ? b.textContent : null,
    err: document.documentElement.dataset.bootError ?? null,
    st: window.__VOXEL_BENCHMARK__ ? window.__VOXEL_BENCHMARK__.state() : null }; })()`;
  for (let waited = 0; waited < WAIT_MS; waited += 5000) {
    await delay(5000);
    let value;
    try {
      const r = await sp("Runtime.evaluate", { expression: probe, returnByValue: true });
      value = r.result?.value;
    } catch (error) { mark(`evaluate failed: ${error.message}`); break; }
    mark(`t+${(waited + 5000) / 1000}s ${JSON.stringify(value)}`);
    if (value?.err) break;
    const st = value?.st;
    if (st && st.loaded >= st.desired && st.queuedLoads === 0 && st.queuedMeshes === 0
      && st.queuedUploads === 0 && st.loading === 0 && st.activeMeshes === 0) { mark("converged"); break; }
  }
  const trace = await sp("Runtime.evaluate", {
    expression: "window.__VOXEL_TRACE__ ? { frames: window.__VOXEL_TRACE__.frames, min: window.__VOXEL_TRACE__.min, median: window.__VOXEL_TRACE__.median, p95: window.__VOXEL_TRACE__.p95, maxLoadedChunks: window.__VOXEL_TRACE__.maxLoadedChunks } : null",
    returnByValue: true,
  });
  if (trace.result?.value) mark(`trace ${JSON.stringify(trace.result.value)}`);
  const shot = await sp("Page.captureScreenshot", { format: "png", fromSurface: true });
  writeFileSync(`${OUT}/${NAME}.png`, Buffer.from(shot.data, "base64"));
  mark(`wrote ${OUT}/${NAME}.png`);

  // Animation check. A still cannot show wind, so compare two frames a moment
  // apart: identical bytes mean nothing is moving.
  if (process.env.MOTION === "1") {
    await delay(700);
    const second = await sp("Page.captureScreenshot", { format: "png", fromSurface: true });
    const a = Buffer.from(shot.data, "base64");
    const b = Buffer.from(second.data, "base64");
    writeFileSync(`${OUT}/${NAME}-b.png`, b);
    mark(`motion: ${a.equals(b) ? "NONE - frames identical" : `yes (${a.length} vs ${b.length} bytes)`}`);
  }
}

main().then(() => { chrome.kill(); process.exit(0); })
  .catch((e) => { mark(`ERROR ${e.message}`); chrome.kill(); process.exit(1); });
