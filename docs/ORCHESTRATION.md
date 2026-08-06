# Orchestration — roster, routing, review pairing

Driven through `master-workflow`: a fresh worker gets a self-contained brief,
the harness captures the real git diff, and a **different** model reviews it
read-only and scores it 0–10. Threshold 9. The worker never grades itself.

## Roster

| Role | Model | Backend | Invocation |
|---|---|---|---|
| Orchestrator · game direction · art direction · UI/UX · world design · final visual review | **Opus 5** | — | this session |
| Design worker — environments, assets, layouts, frontend styling, rapid visual iteration | **Qwen 3.8 Max Preview** (xhigh) | `opencode` | `alibaba-token-plan/qwen3.8-max-preview` |
| Complex backend — procgen, persistence, networking foundations, simulation, perf-critical | **GPT-5.6 Sol** (xhigh) | `codex` | `gpt-5.6-sol` |
| General backend — gameplay systems, tools, tests, infrastructure | **GPT-5.6 Luna** (max) | `codex` | `gpt-5.6-luna` |
| Fast implementation — prototypes, bug fixes, isolated features, parallel work | **Grok 4.5** | `grok` | `grok-4.5` |

All five installed and authenticated on this machine.

### Launching an opencode worker

**There are two opencode installs on this machine and PATH resolves the wrong
one.** `~/.npm-global/bin/opencode` is a June build whose schema no longer
matches the session DB that the current build migrated; every headless run under
it dies with `SQLiteError: no such column: replacement_seq` before reaching the
model, which reads as a provider outage but is not one. Always prefix:

```
PATH=/home/alan/.nvm/versions/node/v22.22.0/bin:$PATH   # 0.0.0-dev-202608060824
```

xhigh reasoning is the machine's opencode default, so no `--variant` is needed.

**Codex effort:** Sol and Luna inherit `model_reasoning_effort` from
`~/.codex/config.toml` (currently `high`). Codex accepts up to `xhigh` and `max`,
but master-workflow's codex adapter does not pass effort through — so "Sol xhigh"
and "Luna max" require the adapter seam change, not configuration.

## Design ownership

Design is **shared between Opus 5 and Qwen 3.8 Max**, not delegated away. Opus
sets art direction, judges every visual result against `references/`, and does
design work directly. Qwen executes and iterates on visual design underneath
that direction. Neither ships visual work the other has not seen.

Practically: Opus writes the art direction and the HUD/UX layout, Qwen builds and
iterates the environment/asset/styling passes, Opus reviews the screenshots
against the stills and sends findings back.

## Review pairing

Never the same model writing and judging. Standing pairs:

| Work | Worker | Reviewer |
|---|---|---|
| Voxel core, worldgen, persistence, perf | Sol | Luna, then Opus verifies |
| Gameplay systems, crafting, inventory, tests | Luna | Sol |
| Environment / asset / styling passes | Qwen | Opus (visual) + Luna (code) |
| HUD & UX implementation | Qwen | Opus (visual) + Sol (code) |
| Isolated features, bug fixes | Grok | Luna or Sol |

Opus additionally does a final visual pass on anything a player looks at, with
screenshots compared against `references/` — a code review cannot catch "this
does not look like the game".

## Rules learned the expensive way

Each of these cost a full run. They are binding on every future brief.

**Every parallel worker gets its own git worktree.** The harness captures the
diff from git. Four workers in one working tree means every reviewer sees the
other three's half-finished code and blames its own worker for it — one review
told its worker to "remove the extensive scope creep" while citing a file a
different worker owned. Branch per worker, merge on pass.

**A worker can never fix a finding in a file it is forbidden to touch.** The sim
spine sat at 5/10 for four straight iterations because the criteria demanded the
reducer be the only mutation path while the constraints forbade touching
`src/sim/world/`, where the offending mutators live. The brief was unsatisfiable
at any effort level. Before shipping a brief, check that every acceptance
criterion is reachable from inside the declared file scope.

**API-breaking work never runs concurrently with its consumers.** Encapsulating
or renaming an exported surface must wait until the milestones calling that
surface have merged, or the merge conflicts are guaranteed.

**The reviewer runs read-only, so plain `vitest` cannot start.** Vite tries to
write `node_modules/.vite-temp` and fails, the suite never runs, and the reviewer
discounts every test claim as unverified — which quietly capped scores around
7-8 across the whole first wave. The fix, found by a worker rather than by us:

```
npx vitest run --configLoader runner
```

Put that exact command in the acceptance criteria of every brief so both the
worker and the reviewer can prove the suite green. Keep verifying it yourself
too — the orchestrator's run is the one that counts.

**Keep generated and machine-written files out of git.** A tracked
`.claude/scheduled_tasks.lock` that the scheduler rewrites constantly blocked
every worktree merge with "Entry not uptodate".

## Milestones

Sequenced so the interface-definer always goes first. Parallel work only on
disjoint file scopes.

| # | Milestone | Worker | Scope |
|---|---|---|---|
| **M1** | Voxel core — chunk storage, palette, greedy meshing in workers, packed vertices, array-texture material, ring streaming, frustum + connectivity culling | **Sol** | `src/sim/world/`, `src/render/mesh/`, `src/workers/` |
| **M2** | Sim spine — command reducer, event bus, entity/inventory model, 20 Hz tick, boundary enforcement, headless tests | **Luna** | `src/sim/`, `scripts/`, `tests/` |
| **M3** | Worldgen — region graph, biome assignment, noise infill, 3D caves, prefab stamping, determinism tests | **Sol** | `src/worldgen/` |
| **M4** | Lighting & atmosphere — skylight + RGB block-light flood fill, AO, day/night curve, sky dome, per-biome fog, bloom | **Sol** (light propagation) → **Qwen** (look pass) | `src/sim/world/light/`, `src/render/` |
| **M5** | Player & interaction — controller, camera rig (FP/TP switchable), voxel collision, break/place with progress + ghost, drops, particles | **Luna** | `src/sim/entity/`, `src/render/camera/`, `src/input/` |
| **M6** | Inventory, crafting, tool ladder, survival stats | **Luna** | `src/sim/craft/`, `src/sim/entity/` |
| **M7** | HUD & UI — hotbar, inventory, crafting grids, bars, quick info | **Qwen** under Opus direction | `src/ui/` |
| **M8** | Blocks, materials, textures, ground cover, props, audio bindings | **Qwen** + **Grok** in parallel | `src/render/blocks/`, `public/textures/`, `src/audio/` |
| **M9** | Persistence — IndexedDB, edit journal, save/load, autosave | **Sol** | `src/persist/` |
| **M10** | Combat + night spawning | **Grok** | `src/sim/entity/combat/` |
| **M11** | Performance pass to the 60 fps bar | **Sol** | cross-cutting |
| **M12** | Art direction pass — screenshots against `references/`, Opus findings, Qwen iterations | **Opus + Qwen** | `src/render/`, `src/ui/` |

M1 and M2 define the interfaces everything else builds on and are the only
strictly serial pair at the start. M3/M5 can run parallel once M1+M2 land.

## Verification

Reviewer score ≥ 9 is necessary, never sufficient. Before any milestone is
reported done, the orchestrator:

1. Reads the actual diff
2. Runs `npm run check` (boundaries + types + tests)
3. Launches the game and screenshots it — the browser must run with GPU
   acceleration forced; heavy WebGL falls back to SwiftShader on this machine
   and freezes, which reads as a bug that is not there
4. Compares visuals against `references/` by eye

Orchestrator verification outranks the reviewer's score.

**The visual gate is a stop condition, not a note.** For any milestone a player
looks at, step 4 is a direct side-by-side against `references/` at the bar set
in `docs/ART-DIRECTION.md` — 9/10 the same. Below that bar the milestone is not
done regardless of its score, the loop continues, and the specific failing rows
of that table become the findings folded into the next brief.
