import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isCaptureReady, MINIMUM_DESIRED_CHUNKS } from "../../scripts/headless-voxel.mjs";

const READY = Object.freeze({
  view: 1,
  desired: 3528,
  loaded: 3528,
  visibleDrawCalls: 8,
  loading: 0,
  queuedLoads: 0,
  queuedMeshes: 0,
  queuedUploads: 0,
  activeMeshes: 0,
});

describe("native fixed-pose capture readiness", () => {
  it("accepts the selected pose only after every streaming stage drains", () => {
    expect(isCaptureReady(READY, 1)).toBe(true);
    expect(isCaptureReady({ ...READY, view: 0 }, 1)).toBe(false);
  });

  it("rejects a boot error instead of capturing over a failed world", () => {
    expect(isCaptureReady({ ...READY, bootError: "load failed at 0,0,0" }, 1)).toBe(false);
  });

  it("requires the full requested ring, not a weak absolute floor", () => {
    expect(isCaptureReady({ ...READY, loaded: READY.desired - 1 }, 1)).toBe(false);
    expect(isCaptureReady({ ...READY, desired: 120, loaded: 120 }, 1)).toBe(false);
    expect(isCaptureReady({ ...READY, desired: undefined }, 1)).toBe(false);
    expect(MINIMUM_DESIRED_CHUNKS).toBeGreaterThan(120);
  });

  it.each(["loading", "queuedLoads", "queuedMeshes", "queuedUploads", "activeMeshes"])(
    "rejects a pose while %s remains active",
    (field) => {
      expect(isCaptureReady({ ...READY, [field]: 1 }, 1)).toBe(false);
    },
  );

  it("retains the fresh-view draw-call requirement", () => {
    expect(isCaptureReady({ ...READY, visibleDrawCalls: 7 }, 1)).toBe(false);
  });

  it("commits culling stats from the newly selected pose before exposing state", () => {
    const source = readFileSync(new URL("../../src/main.ts", import.meta.url), "utf8");
    const setView = source.match(/setView\(index: number\): void \{([\s\S]*?)\n  \},/)?.[1] ?? "";
    const applyAt = setView.indexOf("applyBenchmarkView(index)");
    const refreshAt = setView.indexOf("lastStats = streamer.update(camera)");
    expect(applyAt).toBeGreaterThanOrEqual(0);
    expect(refreshAt).toBeGreaterThan(applyAt);
  });

  it("reports current visibility stats from the benchmark state, not stale ones", () => {
    const source = readFileSync(new URL("../../src/main.ts", import.meta.url), "utf8");
    const stateBody = source.match(/state\(\): object \{([\s\S]*?)\n  \},\n\};/)?.[1] ?? "";
    expect(stateBody).toContain("streamer.visibility(camera)");
    expect(stateBody).toContain("desired: streamer.desiredCount");
    expect(stateBody).not.toContain("lastStats.visibleChunks");
  });
});
