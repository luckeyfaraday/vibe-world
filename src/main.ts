/**
 * Boot scaffold. Proves the toolchain — Three.js, WebGL2, the sim aliases and
 * the worker pipeline all resolve — and nothing else. The renderer, world and
 * gameplay are built by the milestones in docs/ORCHESTRATION.md.
 */
import * as THREE from "three";
import { CHUNK_SIZE, WORLD_HEIGHT, WORLD_EXTENT } from "@sim/world/constants";

const canvas = document.querySelector<HTMLCanvasElement>("#game");
if (!canvas) throw new Error("missing #game canvas");

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

const gl = renderer.getContext();
const isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;

const boot = document.querySelector<HTMLElement>("#boot");
if (boot) {
  const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = debugInfo
    ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL))
    : "unknown";
  boot.innerHTML = [
    "<strong>Vibe World</strong> — scaffold",
    `WebGL2: ${isWebGL2 ? "yes" : "NO — required"}`,
    `GPU: ${gpu}`,
    `chunk ${CHUNK_SIZE}³ · height ${WORLD_HEIGHT} · extent ${WORLD_EXTENT}`,
    "No systems built yet — see docs/ORCHESTRATION.md",
  ].join("<br />");
}

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
}
addEventListener("resize", resize);
resize();
