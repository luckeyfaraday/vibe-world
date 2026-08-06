# Alpha Slice — "First Night"

The bar is **playable and genuinely enjoyable**, not a visual prototype. The
test is not "does it render" — it is whether someone sits down, plays for
twenty minutes without being told what to do, and wants to keep going.

## The loop the slice must deliver

> Spawn in forest at dawn → punch a tree → wood → craft a workbench → craft a
> wooden pickaxe → mine stone → craft stone tools → find a cave mouth → dig in →
> find ore → surface as light fails → build a shelter → place a torch → hostiles
> spawn in the dark outside → survive the night → reload tomorrow and everything
> you dug, placed and built is still there.

Every noun in that sentence is a system. Nothing else ships in the slice.

## Contents

**World** — one region family: forest / plains with a coastline edge. Finite
1024 × 1024 test world, seeded, with the ocean-shelf boundary. Caves under all
of it. One authored structure type stamped at a few sites (a ruin) so the world
is not pure noise.

**Blocks** — ~24 types, each with real identity: hardness, required tool tier,
drop table, step/break sound, particle colour. Grass, dirt, stone, cobble, sand,
gravel, 3 wood species (log + plank + leaves), water, coal/iron/copper ore,
torch, workbench, chest, glass, plus the ground-cover set.

**Interaction** — break with progress overlay and correct tool gating, place with
ghost preview and face-adjacency rules, drops as pooled pickup entities, block
particles and per-material audio on every hit.

**Inventory & crafting** — 36-slot inventory, 9-slot hotbar, 2×2 personal grid,
3×3 workbench grid, ~20 recipes covering the tool ladder (wood → stone → iron)
plus torches, chest, planks, sticks, doors.

**Survival** — HP / Stamina / Food per the spec sheet. Food drains slowly,
stamina gates sprinting and mining speed. Death drops inventory, respawns at
spawn point.

**Day/night** — full cycle with the sheet's Day / Sunset / Night lighting states.
Light level drives hostile spawning, which is what makes shelter *meaningful*
rather than decorative.

**Combat** — one hostile type spawning in darkness. Melee, telegraph, HP bar,
damage, death, loot drop. Supporting system, not the focus.

**Persistence** — IndexedDB. Reload restores terrain edits, placed blocks,
inventory, equipment, position, world time, and chest contents.

## Acceptance criteria

A stranger, given only the URL, can verify each of these:

1. **Performance** — 60 fps sustained at 1080p, 12-chunk radius, mid-range GPU,
   during a 5-minute roam. No frame over 50 ms during chunk streaming. Verified
   with a captured frame-time trace, not a vibe.
2. **The loop closes** — the full run above is completable in under 20 minutes by
   someone who has never seen the game, without instructions beyond in-game
   affordances.
3. **Terrain is real** — any of the ~24 blocks can be broken and placed; tool
   gating is enforced; wrong-tool mining is slow and drops nothing where the
   block says so.
4. **Persistence is real** — dig a tunnel, build a wall, fill a chest, reload:
   all present, byte-identical world state.
5. **Determinism** — same seed, same world, verified by hashing generated chunks
   across two fresh loads.
6. **Night is dangerous** — standing unlit outdoors at night gets you attacked;
   a sealed lit shelter does not.
7. **Boundary holds** — walking to the world edge reaches an impassable natural
   coastline, not a crash and not an invisible wall.
8. **Architecture holds** — `npm run check:boundaries` passes; `src/sim/` has
   zero Three.js and zero DOM imports; the full sim runs headless under Vitest.
9. **Look matches the references** — screenshots from fixed debug poses stand
   against `references/`: layered fog depth, per-vertex AO on architecture,
   warm interior light against cool exterior, dense ground cover, a horizon
   landmark. Judged by the orchestrator against the stills, not self-assessed.
10. **Clean console** — zero errors or warnings across a 10-minute session.

## Deliberately excluded from the slice

Quests, NPCs, dialog, settlements, villages, farming, the other biomes, boats,
ranged weapons, bosses, equipment visuals on the player model, minimap. These
come after the sandbox spine is proven fun. Quests in particular are supporting
systems per the brief — building them first would invert the game's priorities.
