# Art Direction

Owned by Opus 5. Qwen 3.8 Max executes and iterates against this. Every visual
result is judged against `references/` — the stills and capture are the source
of truth, this document is their operational reading.

**One line:** *a handcrafted block world that feels lived-in and slightly
dangerous — never empty procedural dirt.*

---

## The five things that carry the look

Ranked. If budget runs out, it runs out from the bottom.

1. **Per-vertex AO on everything.** More than any other single feature, this is
   what separates the references from "default voxel". Every corner, every
   overhang, every doorway reads because of contact shading.
2. **Layered fog with depth.** Far cliffs and treelines wash toward the sky
   colour. The references never show a hard horizon. Fog also hides the LOD
   seam — it earns its cost twice.
3. **Warm interior against cool exterior.** RGB block light exists for this.
   Amber lanterns, orange firelight, red carpets inside; blue-white sky and
   green-grey shade outside. Stepping indoors should feel like a temperature
   change.
4. **Aggressive ground cover.** You walk *through* plants, not across tiles.
   Flowers, mushrooms, ferns, tall grass, fallen branches — instanced, dense,
   multi-species. Bare dirt is a bug.
5. **A landmark on every horizon.** Tower, rock pillar, ruin, cliff. The player
   should always have a "what's over there?" in frame.

---

## Palette

Every region owns a **palette cluster**. No region uses default grey.

| Region | Ground | Stone | Foliage | Sky / fog | Accent |
|---|---|---|---|---|---|
| Forest | deep green, leaf litter brown | grey-brown moss-streaked | dark pine, coral-pink undergrowth, purple stalks | soft blue-white, green-grey haze | campfire orange |
| Plains | warm yellow-green | pale limestone | scattered wide canopies | bright blue, low haze | wheat gold |
| Coastline | pale sand | cream limestone | palm, scrub | clear cyan | terracotta roofs |
| Caves | wet dark grey | near-black basalt | pale fungus | none — darkness | ore glint, torch amber |

Interiors override the regional palette entirely: warm brick, dark wood frames,
amber light, red textiles.

---

## Materials

"Realistic voxel" per the sheet: **detailed textures with depth**, not flat
colour. Every block texture needs internal variation — grain, chips, mortar,
moss — readable at one metre and coherent at thirty. Textures are 32×32,
array-texture layers, mipmapped and anisotropically filtered.

No two adjacent natural blocks should tile identically; use per-instance
rotation/variant selection to break the grid.

---

## Lighting states

Three authored states from the sheet, interpolated by the day curve:

- **Day** — high sun, blue-white sky, soft shadow, gentle haze, saturated greens
- **Sunset** — low warm sun, pink-lavender sky gradient, long contact shading,
  the sky itself becomes the light source
- **Night** — deep blue ambient, moon rim light, stars, everything readable but
  clearly dangerous; torches become the only warm colour in frame

Night must stay *legible*. Dark enough to be threatening, never so dark the
player cannot navigate.

---

## Camera

Third-person over-shoulder is the default and the identity — slightly high,
looking past the head, avatar in the lower third, world as the subject.
First-person is a switchable mode per the sheet, not the primary read.

The camera collides with terrain and never clips into blocks. Player agency
always outranks cinematic framing.

---

## HUD

Friendly, readable, slightly "gamey" — informative, not minimal-diegetic. Five
elements per the sheet: health/level, quest tracker, minimap, hotbar, quick info.

- Rounded bars with a dark translucent backing so they read over any background
- Chunky item icons with stack counts, hotbar slot highlight on selection
- Loot toasts stack bottom-centre and fade — the "world is a pantry" feedback
- Everything on a fixed design grid, `rem`-scaled, safe-area aware, so the same
  layout survives the move to a phone

---

## The visual gate — binding

**A milestone touching anything a player looks at is not done until a screenshot
of the running game, placed side by side with a reference still, reads 9/10 the
same.** A passing reviewer score does not satisfy this. Tests passing does not
satisfy this. The comparison is made against `references/`, by eye, on a real
GPU, and it either holds or the loop continues.

"9/10 the same" means matching on the things §"The five things that carry the
look" lists, judged in a direct A/B:

| Checked | Fails if |
|---|---|
| Contact shading | Corners, overhangs and concave joins are flat; no AO darkening |
| Depth | Hard horizon line; far terrain the same value as near terrain |
| Material | Untextured or flat-colour blocks; no grain, mortar, chips or moss |
| Ground density | Bare walkable surfaces; no flowers, ferns, mushrooms, litter |
| Silhouette | Nothing breaks the horizon — no tower, cliff, ruin or tree line |
| Colour | One green; regions not distinguishable by palette |
| Light temperature | Interiors the same temperature as exteriors |

Judge the *whole frame*, not a feature checklist: if a stranger shown both
images would call them the same game, it passes. If they would call one a tech
demo, it does not — and that is the current state, so the bar is real.

## Anti-patterns

Straight from `LOOK-AND-FEEL.md §12`, and each one fails visual review:

- Sparse biomes with one tree type and bare ground
- Harsh white lighting with no haze
- Flat untextured blocks
- Settlements of plain boxes with no clutter
- Gore or horror tone — danger here is playful-tense, cartoon-readable
- Silence on interaction
