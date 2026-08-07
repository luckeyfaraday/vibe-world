# Art Direction

Owned by Opus 5. Every visual result is judged against `references/` — the
stills and captures are the source of truth, this document is their operational
reading.

**One line:** *a dense micro-voxel world of flat-coloured cubes, where all the
detail comes from geometry and light — never from textures.*

---

## 0. The correction that governs everything

**This is not Minecraft. Blocks are not one metre and there are no textures.**

An earlier version of this document called for "realistic voxel — detailed
textures with depth, grain, mortar". That was wrong, and everything built
against it aimed at the wrong target. The references show the opposite:

| | Wrong (what we built) | Right (the references) |
|---|---|---|
| Voxel size | 1 m | **0.125 m — eight per metre** |
| Surface | Texture atlas / array texture | **One flat colour per voxel** |
| Detail source | Texture pixels | **Geometry density + light** |
| Grass | A green texture on a flat top face | **3D blades, 2–6 voxels tall, varying height** |
| Cliff face | A smooth staircase of big blocks | **Thousands of small cubes at varying depth** |
| Tree canopy | Cubes with a leaf texture | **Thousands of green voxels, per-voxel colour jitter** |

### How the scale was measured

Not guessed — counted off the references, and the number moved twice, so verify
before changing it:

| Reference | Feature | Count | Implies |
|---|---|---|---|
| `vibeshot 01-55-32` (cave) | central rock pillar, ~1.5 m wide | ~12 voxels | ~8 / m |
| `ss_0a2cb8d8` (house) | stone courses on the tower wall | ~10 per m | ~10 / m |
| `ss_cbd3760c` (dirt bank) | eroded bank face | very fine | ≥8 / m |

**Eight per metre** is the conservative read. Sanity checks for any screenshot:

- Tree trunk: **12–16 voxels** across
- Grass blade: **1–2 voxels** wide, **4–12** tall
- Stone course in a wall: **1–2 voxels** tall
- Door: **~12 voxels** wide

**Held items and small props are modelled at twice terrain resolution** (16 / m).
In the cave capture the torch flame and hammer head are visibly finer than the
cave wall behind them — they are separate voxel models, not world voxels.

**There are no textures in this renderer.** Voxels carry an RGB colour. The
richness in the references comes from three things and nothing else:

1. **Per-voxel colour jitter** — a dirt bank is fifty shades of brown, sampled
   per voxel, not one brown with a texture over it
2. **Surface roughness in the geometry** — voxels protrude and recede by one or
   two units, so a cliff is noisy and eroded rather than a clean step function
3. **Light** — strong ambient occlusion in every crevice, soft sun shadows,
   deep shade under canopies

---

## 1. The five things that carry the look

Ranked. If budget runs out, it runs out from the bottom.

1. **Voxel density.** Four voxels per metre, everywhere, with no exceptions for
   terrain. This is the single thing that makes the references read the way they
   do, and it is the thing we currently get most wrong.
2. **Ambient occlusion.** Crevices, undersides, the gaps between grass blades,
   the inside of a doorway — all visibly darker. In the references AO is doing
   more work than any other single effect.
3. **Per-voxel colour variation.** Never a flat fill. Every material is a base
   hue with per-voxel jitter in value and slight hue drift.
4. **Volumetric vegetation.** Grass is geometry you walk *into*, not a texture
   you walk *on*. Ground cover is dense enough to hide the ground plane.
5. **Soft sun and sky light.** Warm directional sun, cool sky ambient, real
   shadows. Bright blue sky with soft white clouds.

---

## 2. Palette

Flat colours, per material, with jitter ranges. No textures, so the palette *is*
the art.

| Material | Base | Jitter |
|---|---|---|
| Grass blade | olive to yellow-green `#6f8f3a`–`#9ec25a` | wide, per blade and per voxel |
| Grass ground | deeper green `#4c6b2c` | medium |
| Dirt / earth bank | terracotta brown `#8a5a34`–`#b07a4a` | wide, this is the noisiest surface |
| Stone cliff | grey-green `#6d7169`–`#9aa094` | medium, with darker crevices |
| Cut stone / castle | warm cream `#c9bc93`–`#ded3ad` | narrow, courses read as bands |
| Wood beam | warm brown `#7a5230`–`#9b6a3f` | narrow, grain runs along the beam |
| Tree canopy | deep to bright green `#2f5a24`–`#6ba03c` | wide — this is what makes canopies read |
| Water | bright teal `#2a9d9a`–`#48c4bd` | narrow, slight animation |
| Flowers | violet `#9b6fd4`, red `#c4382f`, orange `#e08b3a` | narrow, used sparingly as accents |
| Sky | `#7fb2e8` to `#a8cdf0` toward horizon | clouds soft white, slightly blocky |

---

## 3. Lighting

- **Sun** warm directional with real shadow casting; shadows are soft-edged, not
  hard. Under a canopy the ground goes deep green-black.
- **Sky ambient** cool blue fill so shadowed faces stay readable and slightly blue.
- **Ambient occlusion** per-voxel, strong. This is non-negotiable — see §1.
- **Fog** light and atmospheric, only at real distance. The references have
  visible depth haze on far hills, but the near and mid field are crisp.
- Day / sunset / night states still apply, with warm emitters (lanterns,
  campfires, torches) as the only warm colour at night.

---

## 4. HUD

The captures show a deliberately spare HUD, and it supersedes the busier spec
sheet layout:

- Top-left: a diamond/rhombus status icon with two slim bars beside it (health
  red, stamina/mana blue). No numbers on the bars.
- Top-right: a bordered objective panel — title, then one or two objective
  lines with a progress count and a small item icon.
- Bottom-centre: hotbar, slots numbered from 0, thin bevelled border, item
  count bottom-right of each slot.
- Bottom-right: contextual control hints in small caps (`⟨LMB⟩ Use Flint Dagger`).
- Centre: a single small dot crosshair, not a cross.

Type is a rounded, slightly condensed sans with wide letter-spacing.

---

## 5. The visual gate — binding

**A milestone touching anything a player looks at is not done until a screenshot
of the running game, placed side by side with a reference still, reads 9/10 the
same.** A passing reviewer score does not satisfy this. Tests passing does not
satisfy this. The comparison is made against `references/`, by eye, on a real
GPU, and it either holds or the loop continues.

| Checked | Fails if |
|---|---|
| **Voxel scale** | Blocks read as ~1 m. A tree trunk is fewer than 8 voxels across |
| **Surface** | Any texture is visible; any flat single-colour fill with no jitter |
| Contact shading | Corners, crevices and undersides are not visibly darker |
| Ground density | The ground plane is visible; grass is a flat surface not 3D blades |
| Depth | Hard horizon line, or no aerial perspective on distant terrain |
| Silhouette | Nothing breaks the horizon — no tree line, cliff, tower or ruin |
| Colour | One flat green; regions not distinguishable by palette |

Judge the *whole frame*, not a checklist: if a stranger shown both images would
call them the same game, it passes.

**Primary references, in priority order.** These supersede the older stills:

1. `references/vibeshot-2026-08-07T01-5*.png` — seven captures, the definitive target
2. `references/ss_cbd3760cb6c21287f3ffd43b77f26e173749b83a.1920x1080.jpg` — earth bank and castle; the clearest read on voxel scale and surface noise
3. `references/ss_0a2cb8d849e98c33576131bb581b928588ab6e4a.1920x1080.jpg` — house in forest; the clearest read on canopy, grass volume and AO
4. Everything else in `references/` — still important, still core

---

## 6. Anti-patterns

- **Any texture at all.** Flat per-voxel colour only
- **One-metre blocks.** The single most damaging error
- Flat single-colour fills with no per-voxel jitter
- Grass as a texture on a flat top face
- Cliffs as clean staircases instead of eroded noisy banks
- Harsh white lighting, no AO, no haze
- Gore or horror tone — danger here is playful-tense
