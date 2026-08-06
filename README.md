# Vibe World

A browser-based voxel sandbox on Three.js + WebGL2. Explore, dig, gather, craft,
build and permanently reshape a finite seeded world. Quests, NPCs, settlements
and combat exist as supporting systems — the sandbox is the game.

## Status

**Pre-Alpha, scaffold only.** No gameplay systems built yet.

## Getting started

```bash
npm install
npm run dev      # http://localhost:5173
npm run check    # boundaries + types + tests
```

Chrome must run with GPU acceleration enabled. Heavy WebGL falls back to
SwiftShader software rendering and appears to freeze.

## Documents

| File | What it governs |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | The technical plan. Binding on all work |
| [`docs/ALPHA-SLICE.md`](docs/ALPHA-SLICE.md) | The first playable slice and its acceptance criteria |
| [`docs/ART-DIRECTION.md`](docs/ART-DIRECTION.md) | How it should look, and how that is judged |
| [`docs/ORCHESTRATION.md`](docs/ORCHESTRATION.md) | Model roster, routing, review pairing, milestones |
| [`references/`](references/) | Source of truth for visual direction — stills, capture, spec sheet |

## The rule

`src/sim/` is headless: no Three.js, no DOM, no wall clock, no unseeded
randomness. The simulation is a deterministic tick-based state machine that
rendering, UI, input and audio observe. This is what allows multiplayer to be
added later without rewriting gameplay, and it is enforced by
`npm run check:boundaries`.
