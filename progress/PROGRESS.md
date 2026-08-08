# Progress Log

Visual record of what actually exists, so the state of the build is legible at a
glance without reading code or waiting on an agent. Newest first.

Screenshots live beside this file. Every entry states what was **verified**, not
what was claimed.

---

## 2026-08-08 21:30 · the HUD and a held tool — it reads as the game now

![hud forest](2026-08-08T2130-hud-forest.png)
![hud meadow](2026-08-08T2130-hud-meadow.png)

**Verified by screenshot on the eye-level poses, all 917 chunks resident.** The
world matched the references but the *frame* did not: every reference still and
the spec sheet's HUD/UE-layout block carry a HUD and a tool in hand, and we were
shipping a bare viewport. Both are now wired.

The HUD (`src/ui/`, built at the 2026-08-06 milestone but never mounted) is now
mounted over the canvas in `main.ts` from `mockState()` / `mockHudExtras()`:
active-quest panel with checked objectives, Level + XP and red/green/orange
vitals bars, compass minimap, numbered hotbar with item icons, durability and
counts, crosshair, and a quick-info panel fed **live** depth and chunk count.
`.hud` is `pointer-events:none`, so the world stays clickable under it. On by
default; `?hud=0` strips it for a clean world look, and the perf trace never
mounts it.

A first-person **torch** is parented to the camera and drawn depth-test-free on
top of the world — flat-shaded boxes for the voxel look, a canvas radial-gradient
sprite for the flame halo (a textureless sprite drew a hard bright square), a
slow idle sway and a flame flicker. Held low-left, the way the reference torch
shots frame it.

`check:boundaries` green, tsc clean on all `src/` files, **203/204 tests**
(the one red is still the CRLF source-grep artifact).

### Still open

1. **Live sim state.** The HUD renders a believable mock, not the running
   player — hp/hotbar/quest are fixed. Wiring it to the sim is the next step.
2. **Hotbar is 1-indexed**; the references number from 0.
3. Structures in frame, and day/night (the spec shows sunset/night), remain.

---

## 2026-08-08 20:00 · calibrated to the reference vibe — lush, warm, bushy

![forest eye-level](2026-08-08T2000-lush-forest-eye.png)
![forest vista](2026-08-08T2000-lush-forest-vista.png)
![meadow vista](2026-08-08T2000-meadow-vista.png)

**Verified by screenshot at radius 6, all 917 desired chunks resident, queues
drained, on five poses.** The build was rendering the right geometry but the
wrong mood — a dim, gray-hazed, olive world against references that are bright,
warm, saturated green. Closed the gap on colour, light and ground texture:

| Lever | Was | Now | Where |
|---|---|---|---|
| Tone-mapping exposure | 0.95 | **1.12** — ACES lifts midtones, rolls off sky | `main.ts` |
| Distance fog | 0.0024, `0xb2c2c8` gray | **0.0017, `0xc4d6dc`** — thinner, cleaner | `main.ts` |
| Sun / ambient / bounce | dim | brighter, warmer (`0xfff0dc` / `0xdfe3dc` / `0x94a07a`) | `main.ts` |
| Sun weight / AO floor | 0.85 / 0.50 | **0.98 / 0.58** — shade stays green not muddy | `BlockMaterial.ts` |
| Green albedos | dark olive | brighter, more saturated grass/leaf greens | `palette.ts` |

The defining reference texture is not a grass lawn — it is a **carpet of low
rounded bushes**, grass showing between and taller tufts standing out of it. So
grass blades were pulled shorter and thinner, and a new **bush** layer was added
(`vegetation.ts` `bushesNear`/`bushOccupies`), sampled per 2.2 m cell exactly
like boulders, stamped in the `oak_leaves` block so no new block/registry churn.
That is what turns the spiky lawn into an overgrown floor. Trees were made
fuller (denser forest, bigger rounder crowns, fewer see-through holes).

Two capture aids landed with it: an **eye-level "understory" pose** (the
references are first-person, not the 12 m aerial vistas the benchmark used) that
spirals out to a clearing so it never stands inside a trunk; and a
Windows-native headless shot script, `scripts/shot-win.mjs`, that drives Chrome
over `--remote-debugging-port` + WebSocket instead of the POSIX
`--remote-debugging-pipe` fds `shot.mjs` uses.

**`npm run check:boundaries` green, tsc clean on all `src/` files, 203/204
tests pass.** The single failure — `headless-capture-readiness` asserting
`main.ts`'s `state()` body — is a Windows checkout artifact: the file has CRLF
endings and the test greps with `\n`-only regexes, so it fails locally and would
pass in a LF (CI) checkout. The code it checks is correct and unchanged.

### Still open

1. **HUD and first-person tools** are in the references but not mounted in
   `main.ts`; `src/ui/hud.ts` exists but is unwired. That is gameplay UI, not
   world look.
2. **Structures in frame** (the reference house, staircases) exist in worldgen
   but are sparse; a capture has to be aimed at one.
3. **Plains eye-level** still reads a touch spiky — a meadow fights the pose.

---

## 2026-08-08 00:15 · the world renders again, and it is walkable

![lit](2026-08-08T0015-lit-eroded.png)

**Verified by screenshot at radius 6, all 841 desired chunks resident, queues
drained.** `npm run check` green at **202 tests**. Capture is now a few seconds
via `scripts/shot.mjs` rather than a gated benchmark run.

First visual check since the rescale, and it found four real defects — none of
which any test was going to catch:

| Symptom | Cause |
|---|---|
| ~29,000 chunks wanted at radius 12 | streamer resided whole columns; `COLUMN_HEIGHT` had gone 8 → 64 |
| Camera underground at spawn | every constant in `main.ts` was metre-era; terrain is now at y≈512 |
| Concentric terraces on every hill | `SURFACE_EROSION` was declared and documented but never applied |
| Black boxes punched into the ground | skylight marked only the top face, so erosion step sides stayed ambient-only |

And one found by tracing rather than looking: the streamer had **746 loads in
flight with 3,087 queued and nothing loaded**. `loadsPerFrame` caps the issue
rate; nothing capped concurrency. The backlog migrated into the loader where it
could not be cancelled, so a moving camera starved.

The before/after on terracing is
`2026-08-08T0000-terraced-before.png` → `2026-08-08T0000-eroded-surface.png`.

**Now walkable.** `src/sim/physics/` adds gravity, voxel AABB collision,
step-up and jump — headless and tested against a predicate world. `main.ts`
drives a body; F still toggles the free camera.

### Still open, in priority order

1. **Ground cover renders as dark cubes.** It borrows the retired leaf texture.
   The fix is the flat-per-voxel-colour migration `ART-DIRECTION.md §0` calls
   for, not another texture alias.
2. **Performance is unmeasured.** Every capture here ran on SwiftShader, so no
   frame time in this entry means anything against the 60 fps criterion. Needs
   a real GPU.
3. **View distance is 48 m at radius 12** — a chunk is 4 m now, not 32 m. The
   references show long vistas; reaching them needs LOD, not a bigger radius.
4. **The loop is not built.** Physics is in; breaking, placing, inventory,
   crafting, day/night, hostiles and persistence are all still unwired. The
   sim's `applyMove` is still a stub with no collision, and `applyTick` does
   stamina and food only.

---

## 2026-08-07 19:50 · everything merged onto master, suite green

**Consolidation run.** Twelve worktrees held work in various states, four with
uncommitted changes that existed nowhere in git. All of it is now on `master`
and nothing is stranded.

**Verified:** `npm run check` passes end to end — sim boundary intact, `tsc`
clean, **189 tests passing across 19 files**, up from 94/109 with 15 failing.
Full suite runs in 46s, down from 250s.

What was recovered from worktrees and committed:

| Worktree | Was | Now |
|---|---|---|
| `m9-persist` | 11 files uncommitted | `1594ba4`, merged |
| `m8b-items` | 45 files uncommitted (44 icons + generator) | `02c855b`, merged |
| `m7-ui` | 19 files uncommitted (screen stack) | `c7a372f`, merged |
| `m10-microvoxel` | 6 files uncommitted (worldgen rescale) | `02b0d10`, merged |
| `m6-craft` | committed, unmerged | merged |

`m7-ui` was the only conflicted merge: six add/add collisions in `src/ui`
where master carried the `b5607cd` versions and the branch carried a later
iteration splitting `CraftPanel`/`Backpack` into their own files. Took the
branch side throughout — master's inlined copies would have been duplicates.

**Two real generator defects fixed**, both exposed rather than caused by the
rescale:

- The ocean-shelf noise never faded out at the shore, so the shelf and coast
  branches did not meet. The gap was the full noise amplitude — 1.5 units at
  one-metre blocks, which hid under `MAX_NATURAL_TERRAIN_STEP`, and 12 voxels
  after the rescale. Worst chunk seam is now **1 voxel**, was 11.
- Vegetation blocks added by the rework had no texture-manifest entry and threw
  during material construction. Aliased onto the leaf entry, as
  `forest_ground_cover` already was.

Everything else red was metre-era literals the rescale silently invalidated —
`COLUMN_HEIGHT` moving 8 → 64, determinism sampling a y-range that is now
bedrock (so every seed hashed alike and the purity test proved nothing), and
cave probes using ±12-voxel windows where ±12 **metres** was meant. Those are
now derived from constants rather than written as numbers.

**Not yet verified: anything visual.** The suite is green and the sim is sound,
but no screenshot has been taken since the rescale. The visual gate in
`ART-DIRECTION.md` is untested against the current build, and the streamer now
resides a 64-sub-chunk column per position where it resided 8 — that is a 64×
change in resident chunks at a given radius and has not been measured against
the 60 fps criterion.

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
