import * as THREE from "three";
import { CHUNK_SIZE, WORLD_EXTENT } from "@sim/world/constants";
import { DEFAULT_BLOCKS } from "@sim/world/registry";
import { VoxelWorld } from "@sim/world/world";
import { BlockMaterialSet, createBlockTexture } from "@render/materials/BlockMaterial";
import { ChunkStreamer, LayeredChunkLoader } from "@render/streaming/ChunkStreamer";
import { MeshWorkerPool } from "./workers/MeshWorkerPool";

const canvas = document.querySelector<HTMLCanvasElement>("#game");
if (!canvas) throw new Error("missing #game canvas");

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x92b8d8);
scene.fog = new THREE.Fog(0x92b8d8, 150, 330);

const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 700);
camera.rotation.order = "YXZ";
camera.position.set(WORLD_EXTENT * 0.5 - 32, 84, WORLD_EXTENT * 0.5);
let yaw = -Math.PI * 0.5;
let pitch = -0.22;

function blockTexture(): THREE.DataArrayTexture {
  const width = 16;
  const height = 16;
  const colors = [
    [255, 0, 255, 0],
    [112, 118, 125, 255],
    [117, 78, 48, 255],
    [83, 145, 60, 255],
    [179, 217, 231, 150],
    [48, 119, 185, 185],
  ] as const;
  const data = new Uint8Array(width * height * colors.length * 4);
  for (let layer = 0; layer < colors.length; layer += 1) {
    const color = colors[layer];
    if (!color) continue;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (layer * width * height + y * width + x) * 4;
        const variation = (x + y) % 5 === 0 ? 0.87 : 1;
        data[offset] = Math.round(color[0] * variation);
        data[offset + 1] = Math.round(color[1] * variation);
        data[offset + 2] = Math.round(color[2] * variation);
        data[offset + 3] = color[3];
      }
    }
  }
  return createBlockTexture({ data, width, height, layers: colors.length }, renderer.capabilities.getMaxAnisotropy());
}

const world = new VoxelWorld(0x51be_2026, DEFAULT_BLOCKS);
const materials = new BlockMaterialSet(blockTexture());
materials.setSun(
  new THREE.Vector3(0.45, 0.85, 0.3).normalize(),
  new THREE.Color(0xfff1cf),
  new THREE.Color(0x66758d),
);
const workers = new MeshWorkerPool();
const STREAM_RADIUS = 12;
const streamer = new ChunkStreamer(world, DEFAULT_BLOCKS, scene, materials, workers, new LayeredChunkLoader(), {
  radius: STREAM_RADIUS,
  loadsPerFrame: 8,
  meshesPerFrame: 2,
  uploadsPerFrame: 3,
  uploadBudgetMs: 3,
});

const boot = document.querySelector<HTMLElement>("#boot");
const keys = new Set<string>();
window.addEventListener("keydown", (event) => keys.add(event.code));
window.addEventListener("keyup", (event) => keys.delete(event.code));
canvas.addEventListener("click", () => void canvas.requestPointerLock());
window.addEventListener("mousemove", (event) => {
  if (document.pointerLockElement !== canvas) return;
  yaw -= event.movementX * 0.002;
  pitch = THREE.MathUtils.clamp(pitch - event.movementY * 0.002, -Math.PI * 0.49, Math.PI * 0.49);
});

function resize(): void {
  const width = innerWidth;
  const height = innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / Math.max(1, height);
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);
resize();

const query = new URLSearchParams(location.search);
const traceMode = query.has("trace");
const traceDurationMs = Math.max(1_000, Number(query.get("duration") ?? 30_000));
const frameTimes: number[] = [];
const clock = new THREE.Clock();
let elapsedMs = 0;
let lastHudUpdate = 0;
let lastStats = streamer.update(camera);
let traceComplete = false;

interface TraceResult {
  readonly frames: number;
  readonly durationMs: number;
  readonly radius: number;
  readonly frameTimes: readonly number[];
  readonly min: number;
  readonly median: number;
  readonly p95: number;
  readonly maxLoadedChunks: number;
  readonly finalLoadedChunks: number;
}

let maximumLoadedChunks = 0;

function percentile(sorted: readonly number[], fraction: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] ?? 0;
}

function finishTrace(): void {
  if (traceComplete || frameTimes.length === 0) return;
  traceComplete = true;
  // The timeout fallback can run before the next animation frame. Force the
  // final outside-world position and one streaming update so residency is
  // measured after the complete traverse, not one frame before its endpoint.
  elapsedMs = Math.max(elapsedMs, traceDurationMs);
  moveCamera(0);
  camera.rotation.set(pitch, yaw, 0);
  lastStats = streamer.update(camera);
  maximumLoadedChunks = Math.max(maximumLoadedChunks, world.loadedChunkCount);
  const sorted = [...frameTimes].sort((a, b) => a - b);
  const result: TraceResult = {
    frames: sorted.length,
    durationMs: traceDurationMs,
    radius: STREAM_RADIUS,
    frameTimes: [...frameTimes],
    min: percentile(sorted, 0),
    median: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    maxLoadedChunks: maximumLoadedChunks,
    finalLoadedChunks: world.loadedChunkCount,
  };
  (window as unknown as { __VOXEL_TRACE__: TraceResult }).__VOXEL_TRACE__ = result;
  document.documentElement.dataset["trace"] = "complete";
  document.documentElement.dataset["traceResult"] = JSON.stringify(result);
  console.info(
    `[voxel-trace] frames=${result.frames} min=${result.min.toFixed(2)}ms median=${result.median.toFixed(2)}ms `
      + `p95=${result.p95.toFixed(2)}ms loaded-max=${result.maxLoadedChunks} loaded-final=${result.finalLoadedChunks}`,
  );
}

if (traceMode) window.setTimeout(finishTrace, traceDurationMs + 100);

function moveCamera(delta: number): void {
  if (traceMode) {
    const progress = Math.min(1, elapsedMs / traceDurationMs);
    const outsideWorld = (STREAM_RADIUS + 2) * CHUNK_SIZE;
    camera.position.x = THREE.MathUtils.lerp(-outsideWorld, WORLD_EXTENT + outsideWorld, progress);
    camera.position.y = 84 + Math.sin(progress * Math.PI * 4) * 12;
    camera.position.z = WORLD_EXTENT * 0.5 + Math.sin(progress * Math.PI * 2) * 96;
    yaw = -Math.PI * 0.5;
    pitch = -0.2;
    return;
  }

  const speed = (keys.has("ShiftLeft") || keys.has("ShiftRight")) ? 110 : 45;
  const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  if (keys.has("KeyW")) camera.position.addScaledVector(forward, speed * delta);
  if (keys.has("KeyS")) camera.position.addScaledVector(forward, -speed * delta);
  if (keys.has("KeyD")) camera.position.addScaledVector(right, speed * delta);
  if (keys.has("KeyA")) camera.position.addScaledVector(right, -speed * delta);
  if (keys.has("Space")) camera.position.y += speed * delta;
  if (keys.has("ControlLeft") || keys.has("ControlRight")) camera.position.y -= speed * delta;
}

function frame(): void {
  requestAnimationFrame(frame);
  const rawDelta = clock.getDelta();
  const delta = Math.min(rawDelta, 0.1);
  elapsedMs += rawDelta * 1_000;
  if (traceMode && rawDelta > 0 && elapsedMs > 250) frameTimes.push(rawDelta * 1_000);
  moveCamera(delta);
  camera.rotation.set(pitch, yaw, 0);
  lastStats = streamer.update(camera);
  maximumLoadedChunks = Math.max(maximumLoadedChunks, world.loadedChunkCount);
  renderer.render(scene, camera);
  if (traceMode && elapsedMs >= traceDurationMs) finishTrace();

  if (boot && elapsedMs - lastHudUpdate >= 250) {
    lastHudUpdate = elapsedMs;
    boot.textContent = traceMode
      ? `30s edge traverse · ${Math.min(100, elapsedMs / traceDurationMs * 100).toFixed(0)}% · chunks ${world.loadedChunkCount}`
      : `Vibe World · click to fly · WASD / Space / Ctrl · chunks ${world.loadedChunkCount} · visible ${lastStats.visibleChunks}`;
  }
}
requestAnimationFrame(frame);

window.addEventListener("beforeunload", () => {
  streamer.dispose();
  workers.terminate();
  materials.dispose();
  renderer.dispose();
});
