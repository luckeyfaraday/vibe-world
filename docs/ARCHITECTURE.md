# Vibe World — Technical Plan

Browser-first voxel sandbox on Three.js + WebGL2. Finite seeded world, fully
destructible and placeable terrain, persistent edits, designed so multiplayer
can be added later without rewriting gameplay.

This document is **binding**. Workers build against it. Changes to anything
marked **[LOCKED]** require orchestrator sign-off, not a worker's judgement.

---

## 0. The one rule that governs everything

**`src/sim/` must never import Three.js, touch the DOM, or read wall-clock time.**

The simulation is a headless, deterministic, tick-based state machine. Rendering,
UI, input, audio, effects and camera are *observers* of it. This single boundary
is what buys us:

- Multiplayer later (the same sim runs on a server, authoritative)
- Real unit tests (the whole game logic is testable without a GPU)
- Deterministic replay from `seed + command journal`
- A save format that is tiny and reproducible

It is enforced mechanically by `npm run check:boundaries`, which fails the build
on any forbidden import. A worker that breaks the boundary fails review. **[LOCKED]**

```
input ──▶ Command ──▶ [ sim tick 20Hz ] ──▶ Event ──▶ render / ui / audio / fx
                            │
                            └──▶ World state (chunks, entities, inventories)
```

---

## 1. Stack **[LOCKED]**

| Layer | Choice | Why |
|---|---|---|
| Renderer | Three.js, WebGL2 | Per spec sheet. WebGL2 not WebGPU — reach matters for an Alpha |
| Language | TypeScript, strict | Sim correctness depends on it |
| Bundler | Vite | Fast HMR, worker bundling, PWA plugin path later |
| Tests | Vitest | Headless sim is trivially testable — exploit that |
| Storage | IndexedDB | Only browser store that holds a world; cloud save later |
| Workers | Web Workers + transferables | Meshing and worldgen never block the frame |

No game framework, no ECS library, no physics engine. Voxel games want a
purpose-built data layout; a generic ECS costs more than it returns here.

---

## 2. World representation

### Sizing **[LOCKED]**

| Quantity | Value | Reasoning |
|---|---|---|
| **Voxel size** | **0.125 m — eight per metre** | Matches the references. See `ART-DIRECTION.md §0`; this is the defining property of the look |
| Sub-chunk | 32 × 32 × 32 voxels | 4 m of world per chunk edge; remesh stays ~1–3 ms in a worker |
| World height | 2048 voxels = 256 m | 64 sub-chunks per column |
| Sea level | y = 512 voxels (64 m) | |
| World extent (Alpha) | 8192 voxels = 1024 m | Finite. Ships as a bounded test world |
| World extent (target) | 65536 voxels = 8192 m | "Huge but finite" |
| Boundary | Ocean shelf → sheer unclimbable cliff | Natural, not an invisible wall |

**All lengths in code are voxels, not metres.** `VOXEL_SIZE` converts once, at
the render transform. Five hundred times more voxels per cubic metre than a
1 m-block engine is the whole point — it is what makes an eroded dirt bank and a
3D grass blade possible — so meshing, LOD and culling budgets are sized for it.

Columns addressed `(cx, cz)`; sub-chunks `(cx, cy, cz)` with `cy ∈ [0,64)`.

### Storage

Per sub-chunk, a **palette-compressed** block array:

- Uniform sub-chunks (all air, all stone) collapse to a single value — the
  dominant case underground and in sky, and the main reason a 8192² world fits
  in memory at all
- Non-uniform: `Uint16Array(32768)` of palette indices + a small palette
- Lighting stored parallel: `Uint16Array(32768)`, packed `skylight:4 | r:4 | g:4 | b:4`

**RGB block light is deliberate, not a luxury.** The references live and die on
amber lantern interiors, green cult magic, and campfire orange against cool
forest. Monochrome light cannot produce that image. **[LOCKED]**

---

## 3. Meshing

Greedy meshing, visible faces only, executed in a Web Worker pool, returned as
transferable `ArrayBuffer`s so the main thread only uploads.

Four render groups per sub-chunk: `opaque`, `cutout` (foliage, grass), `transparent`
(glass), `water` (animated, back-face culled differently).

**Vertex packing** — two `uint32` attributes, no float positions:

```
attr0: x:6 | y:6 | z:6 | normal:3 | ao:2 | corner:2   (+7 spare)
attr1: colour:24 (r:8 g:8 b:8) | skylight:4 | blocklight:4
```

**There is no texture layer.** Each vertex carries the voxel's flat RGB colour
directly — per-voxel colour jitter is baked in at generation time, which is
where the entire surface richness comes from (`ART-DIRECTION.md §0`). This also
means greedy meshing merges only across voxels of *identical* colour, so the
mesher must quantise jitter into a small palette per material or quads collapse
to single voxels and the vertex count explodes.

Positions are chunk-local in [0,32], so 6 bits each. This keeps geometry buffers
roughly 4× smaller than a naive layout, which directly buys view distance.

**Per-vertex AO** from the classic 4-neighbour test. Cheap, and it is most of
what separates "readable voxel architecture" from "flat gray default voxel" that
`LOOK-AND-FEEL.md §2` calls out as the anti-pattern.

### Texturing: there is none **[LOCKED]**

No atlas, no array texture, no UVs. Voxels are flat-shaded from a per-vertex RGB
colour. The earlier `DataArrayTexture` design and the generated PNG texture set
were built against a misreading of the references and are **superseded** — see
`ART-DIRECTION.md §0`. Keep the generated textures in the repo as a colour
reference for palette work; do not sample them at runtime.

---

## 4. Lighting & atmosphere

Stylized forward shading with baked voxel light — **not** deferred PBR. The
reference look is achievable at a fraction of the cost, and PBR on 5 000 draw
calls in a browser is not.

- **Skylight** flood-fill, 4-bit, propagated in a worker; recomputed on edits
  over a bounded dirty region
- **Block light** RGB flood-fill, 4-bit per channel — torches, lanterns, lava,
  magic orbs each carry a colour
- **Sun/moon** directional term modulated by a day/night curve; sky rendered as a
  gradient dome driven by the same curve
- **Fog** exponential-squared, colour per biome, blended across biome borders.
  Fog is load-bearing: it hides the LOD boundary *and* delivers the reference's
  layered haze. Both jobs, one feature
- **Bloom** a single cheap post pass so lanterns and emissive blocks glow

---

## 5. Streaming, LOD, culling

- **Ring streaming** around the player, priority queue by distance, with a hard
  budget of N geometry uploads per frame. Hitch-free beats fast-loading
- **LOD is mandatory, not an optimisation.** At eight voxels per metre a
  sub-chunk covers only 4 m, so a 128 m view is ~3 200 columns. Full-detail
  storage for all of them does not fit in memory and full-detail meshes do not
  fit in the frame budget. Minimum three levels: full detail to ~32 m, 2×
  downsampled to ~64 m, 4× beyond, all dissolved into fog
- **Frustum culling** per sub-chunk via bounding spheres
- **Occlusion** connectivity-based cave culling: each sub-chunk precomputes which
  of its 6 faces are mutually reachable through air. Underground this culls the
  overwhelming majority of chunks and it costs one flood-fill at mesh time
- **Instancing** all foliage, props and clutter via `InstancedMesh`. The
  references demand aggressive ground-cover density; instancing is the only way
- **Pooled entities** — no allocation in the hot loop

Target: **60 fps at 1080p, ~128 m view distance, mid-range GPU, under 1 GB of
JS heap.** State the view distance in metres, never in chunks — chunk counts
stopped being meaningful when the voxel scale changed.

**The central engineering problem of this project** is holding that budget at
eight voxels per metre. Sparse storage, uniform-chunk collapse, LOD and
distance-based eviction are all load-bearing; a design that keeps dense arrays
for every resident chunk will exhaust memory long before it runs out of frame
time.

---

## 6. Simulation & multiplayer readiness

### Commands in, events out **[LOCKED]**

Every mutation is a serializable command applied through one reducer:

```ts
applyCommand(world: World, cmd: Command, tick: number): Event[]
```

Command set (Alpha): `Move`, `Look`, `BreakBlock`, `PlaceBlock`, `UseItem`,
`Attack`, `MoveItem`, `Craft`, `Interact`, `DropItem`, `Respawn`.

No gameplay system may mutate world state by any other path. This is what makes
server authority a later configuration change rather than a rewrite.

- **Stable entity IDs** — `u32` from a seeded counter, never array indices
- **20 Hz sim tick**, decoupled from render; the renderer interpolates between
  the last two states
- **Determinism** — sim reads no wall clock and no `Math.random()`; all
  randomness comes from a seeded PRNG threaded through world state

### Terrain edits are journalled, not snapshotted **[LOCKED]**

A save is `seed + per-column edit journal`. Base terrain is regenerated
deterministically and edits replayed over it. This satisfies "reproducible
world-state changes rather than visual-only edits", makes saves small enough for
cloud sync later, and gives chunk replication an obvious wire format.

### Boundaries left open for later

Server authority, chunk replication, entity replication, ownership, and
anti-cheat validation all attach at the command/event seam. They are **not**
built in the Alpha. Do not build them.

---

## 7. Persistence

IndexedDB, four stores: `world` (seed, time, spawn), `edits` (per-column
journals), `player` (position, inventory, equipment, stats), `containers`.

Auto-save every 30 s and on `visibilitychange`. Manual save points per the sheet.
Cloud save is explicitly future work.

---

## 8. Worldgen

**Not endless noise.** `LOOK-AND-FEEL.md` and the brief both insist on distinct,
handcrafted-looking regions.

1. **Region graph** — a seeded Poisson/Voronoi partition over the finite world
   assigns each region a biome and a set of *site slots*
2. **Prefab stamping** — sites receive authored structures (village, ruin,
   harbor, castle, enemy camp, dungeon mouth, farm) from a structure format,
   terrain-conformed at stamp time
3. **Noise infill** — terrain between sites from layered noise, biome-weighted
4. **Caves** — 3D worley worms + cheese caverns, carved after surface

All of it runs in workers, all of it deterministic from the seed. Alpha ships a
small polished region set; the system supports the full list without change.

---

## 9. Input & mobile-readiness

Input is abstracted to **intents**, never raw events:

```ts
interface InputIntent { move: Vec2; look: Vec2; primary: boolean;
                        secondary: boolean; jump: boolean; hotbar: number|null; ... }
```

Desktop keyboard/mouse maps to intents now. Touch maps to the same intents later
with no gameplay change. **[LOCKED]**

UI is **DOM + CSS**, not canvas-drawn: it reflows for phone screens, respects
safe areas, scales in `rem`, and is far faster to iterate on visually. Layout
uses a fixed design grid so the HUD reads identically at 1080p and on a handset.

---

## 10. Directory layout **[LOCKED]**

```
src/
  sim/        headless game state — NO three, NO dom, NO clock
    world/    chunks, palette, block registry, edit journal
    entity/   entities, stats, inventory, equipment
    command/  the reducer and command types
    craft/    recipes, crafting resolution
  worldgen/   seeded generation (pure; runs in workers)
  render/     three.js — meshing, materials, lighting, camera, effects
  ui/         DOM HUD, inventory, crafting, dialog
  input/      raw events → InputIntent
  audio/      SFX, ambience, material sounds
  persist/    IndexedDB save/load
  workers/    worker entry points
```

Cross-imports allowed: everything may import `sim`; `sim` imports nothing but
itself. `render`/`ui`/`audio` never import each other.

---

## 11. Non-goals for Alpha

Explicitly out of scope. A worker that builds these has failed review:

- Multiplayer, netcode, servers, accounts, anti-cheat
- Cloud save
- Touch input implementation (the *abstraction* is in scope; the mapping is not)
- WebGPU
- Deferred rendering, SSAO, shadow maps beyond a single cascade
- Procedural audio
- More than the Alpha region set
- Mod/plugin API
