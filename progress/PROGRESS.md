# Progress Log

Visual record of what actually exists, so the state of the build is legible at a
glance without reading code or waiting on an agent. Newest first.

Screenshots live beside this file. Every entry states what was **verified**, not
what was claimed.

---

## 2026-08-07 04:10 · master is intentionally red

`658bdb7` merged the M4 integration (worldgen now wired into `main.ts` — Qwen
standing in for rate-limited Sol, reviewed 8/10) on top of the voxel-scale
change. **13 of 109 tests now fail**, all from that rescale:

```
tests/worldgen/worldgen.test.ts   expected 4096 to be 1024   (WORLD_EXTENT)
tests/render/chunk-streamer-errors.test.ts
```

The worldgen and streamer were written against 1 m blocks and a 1024-unit world.
Rescaling them to 0.25 m voxels is the first task of the micro-voxel rework, not
a regression to hunt separately. `tsc` and the sim boundary check are clean.

---

## 2026-08-07 · Art direction corrected — micro-voxels

**Status: the world is being rebuilt against a corrected spec.**

The new reference captures (`references/vibeshot-2026-08-07T01-5*.png`) showed
the previous art direction was aimed at the wrong target. Corrected in
`docs/ART-DIRECTION.md §0`:

| | Was building | Actually needed |
|---|---|---|
| Voxel size | 1 m blocks | **0.25 m — four per metre** |
| Surface | Texture atlas | **Flat per-voxel colour, no textures at all** |
| Detail from | Texture pixels | **Geometry density + ambient occlusion** |
| Grass | Texture on a flat face | **3D blades, 2–6 voxels tall** |

Consequences: `VOXEL_SIZE` added to constants and every length is now in voxels;
the vertex format carries RGB instead of a texture layer; the generated PNG
texture set is superseded (kept as palette reference only).

---

## 2026-08-06 23:00 · Engine renders, world does not match

![baseline](2026-08-06T2300-baseline.png)

**Verified:** streams a voxel world at 12-chunk radius on real GPU (Intel Iris,
not SwiftShader). 3,528 chunks resident, 283 visible. `tsc` clean, sim boundary
intact, **81 tests passing across 9 files**.

**Visual gate: FAILED all seven rows.** Flat green mounds with concentric ring
artefacts, no textures, no AO, no fog, hard horizon. Cause was integration, not
quality — `main.ts` booted a placeholder loader while the real worldgen and the
generated textures sat on disk unreferenced.

Merged from six parallel workers in isolated worktrees (`b5607cd`).

---

## 2026-08-06 18:00 · HUD

![hud](2026-08-06T1800-hud.png)

**Verified by screenshot over reference stills.** Five spec-sheet elements, loot
toasts, crosshair, block-break meter. Design tokens scale from one `--hud-unit`
and read safe-area insets, so the phone layout is a scale change not a rewrite.

Superseded in part: the newer captures show a sparer HUD — diamond status icon
with two slim bars, top-right objective panel, numbered hotbar from 0. Recorded
in `ART-DIRECTION.md §4`.

---

## Subsystems built and verified

| Area | State | Evidence |
|---|---|---|
| Voxel core — palette storage, greedy meshing in workers, streaming, culling | merged | 26 tests |
| Sim spine — command reducer, events, 20 Hz tick, entities, seeded RNG | merged, **5/10** | 27 tests; encapsulation still open |
| Worldgen — region graph, biomes, 3D caves, prefab stamping | merged | 31 tests |
| Input — intents, pointer lock, rebinding, focus-loss safety | merged, **8/10** | 48 tests |
| Block textures — 65 deterministic PNGs | merged, **superseded** by flat-colour direction | byte-identical across runs |
| Crafting, tool ladder, survival stats | branch `m6-craft`, unreviewed | **92 tests**, verified locally |
| Persistence — IndexedDB, edit journal | branch `m9-persist`, unreviewed | **93 tests**, verified locally |
| UI screens — inventory, crafting, container, death | branch `m7-ui`, partial | — |

## Known blockers

- **Codex (Sol + Luna) exhausted until 2026-08-09 07:00.** Both the backend
  workhorses and most reviewer pairings. Work re-routed to Opus, Grok, Qwen, Kimi.
- Sim spine encapsulation is unsatisfiable until it is scoped to *both*
  `src/sim/world` and `src/sim/command` — see `ORCHESTRATION.md`.
