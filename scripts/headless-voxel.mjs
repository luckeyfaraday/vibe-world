#!/usr/bin/env node

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const ROOT = new URL("..", import.meta.url).pathname;
const DURATION_MS = Number(process.env["VOXEL_TRACE_MS"] ?? 30_000);
const SCREENSHOT = resolve(process.env["VOXEL_SCREENSHOT"] ?? join(tmpdir(), "vibe-world-1920x1080.png"));
const TRACE_FILE = resolve(process.env["VOXEL_TRACE_FILE"] ?? join(tmpdir(), "vibe-world-frame-times.json"));
const CHROME = process.env["CHROME_BIN"]
  ?? ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(existsSync);

if (!CHROME) throw new Error("Chrome not found; set CHROME_BIN to a Chromium-compatible executable");
if (!Number.isFinite(DURATION_MS) || DURATION_MS < 1_000) throw new Error("VOXEL_TRACE_MS must be at least 1000");

const children = [];
const chromeProfile = mkdtempSync(join(tmpdir(), "vibe-world-chrome-"));
const buildDirectory = mkdtempSync(join(tmpdir(), "vibe-world-build-"));

function start(command, args, options = {}) {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
  children.push(child);
  return child;
}

async function completed(child, label) {
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const exitCode = await new Promise((resolveExit, reject) => {
    child.once("error", reject);
    child.once("exit", resolveExit);
  });
  if (exitCode !== 0) throw new Error(`${label} exited ${exitCode}:\n${stderr || stdout}`);
}

async function waitFor(check, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(100);
  }
  throw new Error(`timed out waiting for ${label}${lastError ? `: ${lastError}` : ""}`);
}

function cdp(child) {
  const input = child.stdio[3];
  const output = child.stdio[4];
  if (!input || !output) throw new Error("Chrome debugging pipes were not created");
  let nextId = 1;
  let buffered = "";
  const pending = new Map();
  const rejectPending = (error) => {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  input.on("error", rejectPending);
  output.on("error", rejectPending);
  output.on("data", (chunk) => {
    buffered += chunk.toString("utf8");
    for (let separator = buffered.indexOf("\0"); separator >= 0; separator = buffered.indexOf("\0")) {
      const packet = buffered.slice(0, separator);
      buffered = buffered.slice(separator + 1);
      if (!packet) continue;
      const message = JSON.parse(packet);
      if (!message.id) continue;
      const request = pending.get(message.id);
      if (!request) continue;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    }
  });
  child.once("exit", (code, signal) => {
    rejectPending(new Error(`Chrome exited before CDP completed (${code ?? signal})`));
  });
  return (method, params = {}, sessionId) => new Promise((resolveRequest, reject) => {
    const id = nextId++;
    pending.set(id, { resolve: resolveRequest, reject });
    input.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
  });
}

async function main() {
  const build = start(process.execPath, [
    join(ROOT, "node_modules/vite/bin/vite.js"),
    "build",
    "--configLoader", "runner",
    "--base", "./",
    "--outDir", buildDirectory,
    "--emptyOutDir",
  ], { cwd: ROOT });
  await completed(build, "Vite build");

  const chrome = start(CHROME, [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-breakpad",
    "--disable-crash-reporter",
    "--disable-crashpad-for-testing",
    "--hide-scrollbars",
    "--allow-file-access-from-files",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--remote-debugging-pipe",
    `--user-data-dir=${chromeProfile}`,
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"] });
  chrome.stdout.on("data", () => undefined);
  chrome.stdout.on("error", () => undefined);
  chrome.stderr.on("data", () => undefined);
  chrome.stderr.on("error", () => undefined);
  const send = cdp(chrome);
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const sendPage = (method, params = {}) => send(method, params, sessionId);
  await sendPage("Page.enable");
  await sendPage("Runtime.enable");
  await sendPage("Emulation.setDeviceMetricsOverride", {
    width: 1920,
    height: 1080,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sendPage("Page.navigate", {
    url: `${pathToFileURL(join(buildDirectory, "index.html")).href}?trace&duration=${encodeURIComponent(DURATION_MS)}`,
  });

  await waitFor(async () => {
    const response = await sendPage("Runtime.evaluate", {
      expression: "document.readyState === 'complete' && !!document.querySelector('#game')",
      returnByValue: true,
    });
    return response.result.value === true;
  }, 15_000, "voxel page load");

  await delay(Math.min(15_000, Math.max(1_000, DURATION_MS / 2)));
  const shot = await sendPage("Page.captureScreenshot", { format: "png", fromSurface: true });
  writeFileSync(SCREENSHOT, Buffer.from(shot.data, "base64"));

  const trace = await waitFor(async () => {
    const response = await sendPage("Runtime.evaluate", {
      expression: "document.documentElement.dataset.traceResult ?? ''",
      returnByValue: true,
    });
    const value = response.result.value;
    return value ? JSON.parse(value) : undefined;
  }, DURATION_MS + 15_000, "30-second frame trace");

  const radius = 12;
  let columns = 0;
  for (let dz = -radius; dz <= radius; dz += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (Math.hypot(dx, dz) <= radius) columns += 1;
    }
  }
  const loadedBound = columns * 8;
  if (trace.maxLoadedChunks > loadedBound || trace.finalLoadedChunks !== 0) {
    throw new Error(
      `chunk residency leaked: max=${trace.maxLoadedChunks}, final=${trace.finalLoadedChunks}, bound=${loadedBound}`,
    );
  }
  if (trace.radius !== radius || trace.durationMs !== DURATION_MS || trace.frameTimes.length !== trace.frames) {
    throw new Error("page returned incomplete frame-trace metadata");
  }
  writeFileSync(TRACE_FILE, `${JSON.stringify(trace, null, 2)}\n`);

  console.log(`screenshot: ${SCREENSHOT} (1920x1080)`);
  console.log(`frame-trace: ${TRACE_FILE} (${trace.frames} samples over ${(trace.durationMs / 1_000).toFixed(1)}s)`);
  console.log(
    `frame-time: min=${trace.min.toFixed(2)}ms median=${trace.median.toFixed(2)}ms p95=${trace.p95.toFixed(2)}ms frames=${trace.frames}`,
  );
  console.log(
    `loaded-chunks: max=${trace.maxLoadedChunks} bound=${loadedBound} final=${trace.finalLoadedChunks}`,
  );
  await send("Target.closeTarget", { targetId });
}

try {
  await main();
} finally {
  for (const child of children.reverse()) {
    if (child.exitCode === null) child.kill("SIGTERM");
  }
  rmSync(chromeProfile, { recursive: true, force: true });
  rmSync(buildDirectory, { recursive: true, force: true });
}
