#!/usr/bin/env node

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DURATION_MS = Number(process.env["VOXEL_TRACE_MS"] ?? 30_000);
const OUTPUT_DIRECTORY = resolve(process.env["VOXEL_BENCHMARK_DIR"] ?? join(tmpdir(), "vibe-world-benchmark"));
const TRACE_FILE = join(OUTPUT_DIRECTORY, "frame-times.json");
const FRAME_BUDGET_MS = 16.7;
const CAPTURE_WIDTH = 1920;
const CAPTURE_HEIGHT = 1080;
const REFERENCE = resolve(process.env["VOXEL_REFERENCE"]
  ?? join(ROOT, "references/ss_72c1ad022035b9de86e721e44e44f368d835f912.1920x1080.jpg"));
const CHROME = process.env["CHROME_BIN"]
  ?? ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find(existsSync);

const children = [];
let chromeProfile;
let buildDirectory;

class FatalPageError extends Error {}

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
      if (error instanceof FatalPageError) throw error;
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

function dimensions(png) {
  if (png.length < 24 || png.toString("ascii", 1, 4) !== "PNG") throw new Error("Chrome returned an invalid PNG screenshot");
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

function screenshot(sendPage) {
  return sendPage("Page.captureScreenshot", {
    format: "png",
    fromSurface: true,
    captureBeyondViewport: false,
  }).then((shot) => Buffer.from(shot.data, "base64"));
}

async function waitForBenchmark(sendPage, label) {
  await waitFor(async () => {
    const response = await sendPage("Runtime.evaluate", {
      expression: "({ ready: document.readyState === 'complete' && !!window.__VOXEL_BENCHMARK__, bootError: document.documentElement.dataset.bootError ?? null })",
      returnByValue: true,
    });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text);
    if (response.result.value.bootError) throw new FatalPageError(`page boot failed: ${response.result.value.bootError}`);
    return response.result.value.ready === true;
  }, 30_000, label);
}

function checkedValue(response, label) {
  if (response.exceptionDetails) throw new FatalPageError(`${label}: ${response.exceptionDetails.text}`);
  return response.result.value;
}

async function waitForCaptureReady(sendPage, index, label) {
  await waitFor(async () => {
    const response = await sendPage("Runtime.evaluate", {
      expression: "window.__VOXEL_BENCHMARK__.state()",
      returnByValue: true,
    });
    const state = checkedValue(response, `reading ${label} capture state`);
    if (state.bootError) throw new FatalPageError(state.bootError);
    return isCaptureReady(state, index);
  }, 180_000, `${label} terrain generation and mesh upload queues to drain`);
}

export const CAPTURE_RADIUS = 12;
/** Must track STREAM_VERTICAL_RADIUS in src/main.ts. */
export const CAPTURE_VERTICAL_RADIUS = 4;

export function ringColumnCount(radius) {
  let columns = 0;
  for (let dz = -radius; dz <= radius; dz += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (Math.hypot(dx, dz) <= radius) columns += 1;
    }
  }
  return columns;
}

/**
 * Sub-chunks the streamer residents for a centred camera: the radius sphere,
 * clamped to `verticalRadius` above and below.
 *
 * This used to be `columns * 8`, one full column each. That was right when a
 * column was eight sub-chunks; the micro-voxel rescale took it to 64 and the
 * streamer now culls vertically, so a column-based count overshoots by ~2x and
 * the readiness floor below could never be met — every capture pose timed out.
 */
export function ringChunkCount(radius, verticalRadius) {
  let chunks = 0;
  for (let dz = -radius; dz <= radius; dz += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const columnDistance = Math.hypot(dx, dz);
      if (columnDistance > radius) continue;
      for (let dy = -verticalRadius; dy <= verticalRadius; dy += 1) {
        if (Math.hypot(columnDistance, dy) <= radius) chunks += 1;
      }
    }
  }
  return chunks;
}

// Completeness floor for any fixed view: even a corner pose keeps at least a
// quarter of its radius-12 ring inside the finite world. Guards against a
// degenerate/under-reported desired count slipping past `loaded >= desired`.
export const MINIMUM_DESIRED_CHUNKS = Math.ceil(
  ringChunkCount(CAPTURE_RADIUS, CAPTURE_VERTICAL_RADIUS) / 4,
);

/**
 * A fixed pose is capture-ready only when the boot is healthy and the ring the
 * streamer requested for exactly that view is fully resident — `desired` is the
 * view's own requirement, not a weak absolute floor — with every pipeline stage
 * idle and fresh (not stale) visibility stats showing real geometry.
 */
export function isCaptureReady(state, index) {
  if (!state || state.view !== index || state.bootError) return false;
  const desired = state.desired ?? 0;
  if (!(desired >= MINIMUM_DESIRED_CHUNKS) || !(state.loaded >= desired)) return false;
  return state.visibleDrawCalls >= 8 && state.loading === 0 && state.queuedLoads === 0
    && state.queuedMeshes === 0 && state.queuedUploads === 0 && state.activeMeshes === 0;
}

async function main() {
  if (!CHROME) throw new Error("Chrome not found; set CHROME_BIN to a Chromium-compatible executable");
  if (!Number.isFinite(DURATION_MS) || DURATION_MS < 1_000) throw new Error("VOXEL_TRACE_MS must be at least 1000");
  if (!existsSync(REFERENCE)) throw new Error(`reference image not found: ${REFERENCE}`);
  mkdirSync(OUTPUT_DIRECTORY, { recursive: true });
  chromeProfile = mkdtempSync(join(tmpdir(), "vibe-world-chrome-"));
  buildDirectory = mkdtempSync(join(tmpdir(), "vibe-world-build-"));

  const build = start(process.execPath, [
    join(ROOT, "node_modules/vite/bin/vite.js"),
    "build",
    "--configLoader", "runner",
    "--base", "./",
    "--outDir", buildDirectory,
    "--emptyOutDir",
  ], { cwd: ROOT });
  await completed(build, "Vite build");

  const builtPage = pathToFileURL(join(buildDirectory, "index.html")).href;

  const chrome = start(CHROME, [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-breakpad",
    "--disable-crash-reporter",
    "--disable-crashpad-for-testing",
    "--hide-scrollbars",
    "--allow-file-access-from-files",
    "--disable-web-security",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--remote-debugging-pipe",
    `--user-data-dir=${chromeProfile}`,
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe", "pipe", "pipe"] });
  chrome.stdout.on("data", () => undefined);
  chrome.stdout.on("error", () => undefined);
  chrome.stderr.on("data", (chunk) => {
    if (process.env["VOXEL_CHROME_LOG"] === "1") process.stderr.write(chunk);
  });
  chrome.stderr.on("error", () => undefined);
  const send = cdp(chrome);
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const sendPage = (method, params = {}) => send(method, params, sessionId);
  await sendPage("Page.enable");
  await sendPage("Runtime.enable");
  await sendPage("Emulation.setDeviceMetricsOverride", {
    width: CAPTURE_WIDTH,
    height: CAPTURE_HEIGHT,
    deviceScaleFactor: 1,
    mobile: false,
  });
  // Capture is a distinct run from the frame trace. This guarantees fixed-pose
  // visual artifacts exist even if performance diagnostics later fail.
  await sendPage("Page.navigate", { url: `${builtPage}?capture` });
  await waitForBenchmark(sendPage, "voxel capture page and generated textures");

  const benchmarkInfo = await sendPage("Runtime.evaluate", {
    expression: "({ views: window.__VOXEL_BENCHMARK__.views, gpu: window.__VOXEL_BENCHMARK__.gpuRenderer })",
    returnByValue: true,
  });
  const { views, gpu } = checkedValue(benchmarkInfo, "reading benchmark metadata");
  if (!Array.isArray(views) || views.length < 3 || typeof gpu !== "string" || gpu.length === 0) {
    throw new Error("page did not expose three fixed views and a WebGL renderer");
  }
  if (/swiftshader|llvmpipe|lavapipe|software|mesa offscreen/i.test(gpu)
    && process.env["VOXEL_ALLOW_SOFTWARE_GPU"] !== "1") {
    throw new Error(`real GPU required for reference capture; Chrome reported ${gpu}`);
  }

  const screenshots = [];
  const diagnosticFailures = [];
  for (let index = 0; index < 3; index += 1) {
    const setViewResponse = await sendPage("Runtime.evaluate", {
      expression: `window.__VOXEL_BENCHMARK__.setView(${index})`,
      returnByValue: true,
    });
    checkedValue(setViewResponse, `selecting ${views[index]} capture view`);
    await waitForCaptureReady(sendPage, index, views[index]);
    await delay(1_000);
    await waitForCaptureReady(sendPage, index, `${views[index]} post-settle`);
    const captureState = await sendPage("Runtime.evaluate", {
      expression: "window.__VOXEL_BENCHMARK__.state()",
      returnByValue: true,
    });
    const readyState = checkedValue(captureState, `checking ${views[index]} capture state`);
    if (readyState.bootError) throw new FatalPageError(readyState.bootError);
    const png = await screenshot(sendPage);
    const size = dimensions(png);
    if (size.width !== CAPTURE_WIDTH || size.height !== CAPTURE_HEIGHT) {
      throw new Error(`fixed ${views[index]} pose captured at ${size.width}x${size.height}`);
    }
    const screenshotPath = join(OUTPUT_DIRECTORY, `${String(index + 1).padStart(2, "0")}-${views[index]}.png`);
    writeFileSync(screenshotPath, png);
    screenshots.push(screenshotPath);
  }

  // Revisit the forest and compare the same framebuffer with the AO uniform
  // disabled/enabled. This catches shader regressions as well as missing AO bits.
  const forestViewResponse = await sendPage("Runtime.evaluate", {
    expression: "window.__VOXEL_BENCHMARK__.setView(1)",
    returnByValue: true,
  });
  checkedValue(forestViewResponse, "selecting forest AO view");
  await waitForCaptureReady(sendPage, 1, "forest AO");
  const pauseResponse = await sendPage("Runtime.evaluate", {
    expression: "window.__VOXEL_BENCHMARK__.setCapturePaused(true)",
    returnByValue: true,
  });
  checkedValue(pauseResponse, "pausing forest AO capture");
  const aoResponse = await sendPage("Runtime.evaluate", {
    expression: "window.__VOXEL_BENCHMARK__.compareAmbientOcclusion()",
    returnByValue: true,
  });
  const ao = checkedValue(aoResponse, "measuring ambient occlusion");
  if (!(ao.meanDarkerChannelDelta >= 8 && ao.darkerPixelRatio >= 0.01 && ao.stronglyDarkerPixelRatio >= 0.002)) {
    diagnosticFailures.push(`ambient occlusion lacks strong visible contact darkening: ${JSON.stringify(ao)}`);
  }
  for (const [enabled, name] of [[true, "04-forest-ao-enabled.png"], [false, "05-forest-ao-disabled.png"]]) {
    const setAoResponse = await sendPage("Runtime.evaluate", {
      expression: `window.__VOXEL_BENCHMARK__.setAmbientOcclusion(${enabled})`,
      returnByValue: true,
    });
    checkedValue(setAoResponse, `setting ambient occlusion ${enabled ? "on" : "off"}`);
    const png = await screenshot(sendPage);
    const screenshotPath = join(OUTPUT_DIRECTORY, name);
    writeFileSync(screenshotPath, png);
    screenshots.push(screenshotPath);
  }
  const resumeResponse = await sendPage("Runtime.evaluate", {
    expression: "window.__VOXEL_BENCHMARK__.setAmbientOcclusion(true); window.__VOXEL_BENCHMARK__.setCapturePaused(false)",
    returnByValue: true,
  });
  checkedValue(resumeResponse, "restoring capture state");

  // The closest supplied still and the foliage-rich forest capture are preserved at their
  // native 1920x1080 scale in one 3840x1080 A/B inspection artifact.
  const comparisonFile = join(buildDirectory, "comparison.html");
  const comparisonPath = join(OUTPUT_DIRECTORY, "reference-ab-3840x1080.png");
  writeFileSync(comparisonFile, `<!doctype html><style>*{box-sizing:border-box}html,body{margin:0;width:3840px;height:1080px;background:#111;overflow:hidden}.pair{display:flex}.frame{position:relative;width:1920px;height:1080px}.frame img{display:block;width:1920px;height:1080px;object-fit:cover}.label{position:absolute;left:24px;top:24px;padding:10px 16px;background:#081018d9;color:white;font:700 24px system-ui;border:1px solid #ffffff55;border-radius:6px}</style><div class="pair"><div class="frame"><img src="${pathToFileURL(REFERENCE).href}"><span class="label">REFERENCE</span></div><div class="frame"><img src="${pathToFileURL(screenshots[1]).href}"><span class="label">RUNTIME · FIXED FOREST POSE</span></div></div>`);
  await sendPage("Emulation.setDeviceMetricsOverride", {
    width: CAPTURE_WIDTH * 2,
    height: CAPTURE_HEIGHT,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sendPage("Page.navigate", { url: pathToFileURL(comparisonFile).href });
  await waitFor(async () => {
    const response = await sendPage("Runtime.evaluate", {
      expression: "[...document.images].length === 2 && [...document.images].every(image => image.complete && image.naturalWidth === 1920 && image.naturalHeight === 1080)",
      returnByValue: true,
    });
    return checkedValue(response, "checking same-scale A/B images") === true;
  }, 10_000, "same-scale A/B images");
  const comparisonPng = await screenshot(sendPage);
  const comparisonSize = dimensions(comparisonPng);
  if (comparisonSize.width !== CAPTURE_WIDTH * 2 || comparisonSize.height !== CAPTURE_HEIGHT) {
    throw new Error(`A/B composite captured at ${comparisonSize.width}x${comparisonSize.height}`);
  }
  writeFileSync(comparisonPath, comparisonPng);

  // Reload into an isolated flight run only after all visual evidence is safe.
  await sendPage("Emulation.setDeviceMetricsOverride", {
    width: CAPTURE_WIDTH,
    height: CAPTURE_HEIGHT,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await sendPage("Page.navigate", { url: `${builtPage}?trace&duration=${encodeURIComponent(DURATION_MS)}` });
  let trace;
  try {
    await waitForBenchmark(sendPage, "voxel diagnostics page and generated textures");
    trace = await waitFor(async () => {
      const response = await sendPage("Runtime.evaluate", {
        expression: "document.documentElement.dataset.traceResult ?? ''",
        returnByValue: true,
      });
      const value = response.result.value;
      return value ? JSON.parse(value) : undefined;
    }, DURATION_MS + 30_000, "fixed GPU flight trace");
  } catch (error) {
    diagnosticFailures.push(String(error));
  }

  const loadedBound = ringChunkCount(CAPTURE_RADIUS, CAPTURE_VERTICAL_RADIUS);
  if (trace) {
    if (trace.maxLoadedChunks > loadedBound || trace.finalLoadedChunks !== 0) {
      diagnosticFailures.push(`chunk residency leaked: max=${trace.maxLoadedChunks}, final=${trace.finalLoadedChunks}, bound=${loadedBound}`);
    }
    if (trace.radius !== CAPTURE_RADIUS || trace.durationMs !== DURATION_MS || trace.frameTimes.length !== trace.frames) {
      diagnosticFailures.push("page returned incomplete frame-trace metadata");
    }
    if (trace.p95 > FRAME_BUDGET_MS) {
      diagnosticFailures.push(`p95 frame time ${trace.p95.toFixed(2)}ms exceeds ${FRAME_BUDGET_MS.toFixed(1)}ms budget at radius ${CAPTURE_RADIUS}`);
    }
  }
  writeFileSync(TRACE_FILE, `${JSON.stringify({
    capture: { width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT, gpu, screenshots, comparison: comparisonPath, reference: REFERENCE },
    ambientOcclusion: ao,
    trace: trace ?? null,
    diagnosticFailures,
  }, null, 2)}\n`);

  console.log(`gpu: ${gpu}`);
  for (const captured of screenshots) console.log(`screenshot: ${captured} (${CAPTURE_WIDTH}x${CAPTURE_HEIGHT})`);
  console.log(`same-scale-a/b: ${comparisonPath} (${CAPTURE_WIDTH * 2}x${CAPTURE_HEIGHT})`);
  console.log(`capture-status: PASS`);
  if (trace) {
    console.log(`frame-trace: ${TRACE_FILE} (${trace.frames} samples over ${(trace.durationMs / 1_000).toFixed(1)}s)`);
    console.log(
      `frame-time: min=${trace.min.toFixed(2)}ms median=${trace.median.toFixed(2)}ms p95=${trace.p95.toFixed(2)}ms frames=${trace.frames}`,
    );
    console.log(`loaded-chunks: max=${trace.maxLoadedChunks} bound=${loadedBound} final=${trace.finalLoadedChunks}`);
  } else {
    console.log(`frame-trace: ${TRACE_FILE} (diagnostics unavailable)`);
  }
  console.log(
    `ambient-occlusion: mean-darker-delta=${ao.meanDarkerChannelDelta.toFixed(2)} changed=${(ao.changedPixelRatio * 100).toFixed(2)}% darker=${(ao.darkerPixelRatio * 100).toFixed(2)}% strong=${(ao.stronglyDarkerPixelRatio * 100).toFixed(2)}%`,
  );
  await send("Target.closeTarget", { targetId });
  if (diagnosticFailures.length > 0) {
    throw new Error(`capture passed; diagnostics failed separately:\n- ${diagnosticFailures.join("\n- ")}`);
  }
}

const entryPoint = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;
if (entryPoint === import.meta.url) {
  try {
    await main();
  } finally {
    for (const child of children.reverse()) {
      if (child.exitCode === null) child.kill("SIGTERM");
    }
    if (chromeProfile) rmSync(chromeProfile, { recursive: true, force: true });
    if (buildDirectory) rmSync(buildDirectory, { recursive: true, force: true });
  }
}
