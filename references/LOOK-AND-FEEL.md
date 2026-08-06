# Vibe World — Look & Feel Reference

Observations distilled from gameplay capture (`IMG_2873.MP4`) and stills in this folder. Intended as a rebuild / from-scratch design reference: how the world *looks*, *moves*, and *feels* — not packaging or marketing.

---

## 1. Core identity

A **third-person voxel sandbox** that reads as soft fantasy adventure with modern survival tools. Not pure medieval, not pure sci-fi: wooden watchtowers and pistols, stone ruins with green glow, sailboats and jackhammers, cozy interiors and cultists in the woods.

**Emotional register**

| Axis | Pulls toward… |
|------|----------------|
| Wonder | Dense, colorful landscapes; layered distance; landmarks that invite “what’s over there?” |
| Comfort | Warm interiors, lanterns, cafés, coastal villages, soft sky gradients |
| Threat | Night desert ruins, forest cultists, quests about ooze / monsters / buried treasure |
| Playfulness | Blocky characters, chunky tools, loot popups, slightly toy-like props |

**One-line feel:** *“Explore a handcrafted block world that feels lived-in and slightly dangerous, not empty procedural dirt.”*

---

## 2. Visual language

### Voxel grammar

- Classic block construction, but **high density of detail** per view: flowers, mushrooms, vines, props, rails, planters, awnings.
- Materials read clearly at a distance: sandstone / limestone towns, red canyon stone, snow-capped gray rock, warm brick interiors, dark wood frames.
- Silhouettes matter more than texture resolution: treehouses on stilts, Petra-like cliff facades, harbor arches, tall pines.

### Color & light

- **Day outdoors:** soft blue-white sky, gentle haze, saturated greens and pinks in undergrowth, warm stone and terracotta.
- **Interiors:** amber lantern light, orange columns, red carpets, hanging patterned lamps — intimate and golden.
- **Desert / canyon:** terracotta, ochre, pink rock, cool sky contrast; firelight and purple glass at night.
- **Snow:** desaturated blue-gray rock, white ground, pops of red architecture and purple plants.
- **Forest combat / dusk vibe:** cooler green-gray mist, green magic orbs, campfire orange as accent.

Avoid flat gray “default voxel.” Every biome should own a **palette cluster** (warm coastal, cool snow, green-pink wild forest, red-gold desert).

### Atmosphere

- Distance fog / haze softens far cliffs and trees so the world feels large without hard LOD pop.
- Water reflections on harbors and canals (still frames: ships, arches, white facades mirrored).
- Vegetation fills ground plane aggressively — walking should feel *through* plants, not across bare dirt tiles.
- Landmarks break the horizon: towers, giant rock pillars, cliff towns, castle on a hill, hanging vines from cave mouths.

---

## 3. Biomes & place types (from stills + capture)

Use these as rebuild targets. The gameplay video mostly stays in **wild forest edge**; stills show the fuller set.

### Wild forest / meadow (primary video biome)

- Tall dark-green pines, twisted wide-canopy trees, mixed underbrush.
- Pink / coral low foliage, purple stalks, mushrooms, berry-like plants.
- Dirt patches, stone outcrops, wooden platforms.
- Human structures: **stilt watchtowers**, multi-level **treehouses**, loose scaffolding.
- Occasional wrecked or parked **vehicles** (red truck-like shape) — modern debris in fantasy nature.
- Distant mountains and more towers in haze.

**Feel:** lush, slightly overgrown frontier; scavenger’s playground.

### Coastal Mediterranean town

- Cream / white stone buildings, terracotta roofs, arches, balconies, planters.
- Striped awnings, docks, sailboats, canal reflections.
- Cliffs and green trees behind the town; bright clear sky.
- Feels inhabited and picturesque — vacation + trade port.

### Cliffside / industrial-cozy coastal

- Brick and plaster buildings on a waterside road.
- Rooftop tanks, pipes, street lamps, trash bins, autumn trees.
- Mix of quaint and slightly industrial props.

### Cozy inland village

- Timber houses, chimney smoke warmth, dirt paths, yellow crop patches.
- Fences, gardens, a large building or castle uphill against the sea/sky.
- Pastoral, safe-haven energy.

### Forest café / outdoor dining

- Teal iron railings, white tables, street lamp glow.
- Brick café with striped awning under giant canopy trees.
- Dusk-lavender sky through leaves — social, restful.

### Desert canyons & ruins

- Vertical red-pink rock, arches, palm clusters, yellow scrub.
- Carved temple facades (monumental stairs, columns, dark door glow).
- Scaffold platforms, camps, night sky with moon and stars.
- NPCs by cookfires; jackhammer / tool fantasy for “build a well” style work.

### Snow mountains

- Steep gray cliffs, snow fields, rope/wood bridges.
- Isolated red outpost buildings, hanging lanterns.
- Cold, vertical, slightly lonely; quests about survival gear (boots, food).

### Cave mouth / pillar forest vista

- Looking out from dark stone pillars draped in vines toward bright multi-biome distance (snow, trees, color).
- Threshold fantasy: shelter vs open world.

### Grand interiors

- **Library / hall:** massive wooden columns, hanging geometric lanterns, balconies, rugs, shelves, warm volumetric feel.
- **Tavern / inn:** brick, upper loft, fireplace, tables, friendly NPC wave.
- **Shop / dens:** shelves, model ships, skull banners, window light onto street.

**Feel:** interiors should be denser and warmer than outdoors; places to *stop*, not just loot rooms.

---

## 4. Characters & creatures

### Player avatar (video)

- Blocky humanoid, brown hair / light hat silhouette, tan / yellow clothing.
- Read from **over-the-shoulder** more than full body.
- Hands / tools enter frame when aiming or harvesting.

### NPCs (stills)

- Simple block faces, readable body language (wave, stand behind counters).
- Distinct roles via clothing and setting: innkeeper, shopkeeper, desert cook, quest givers named in UI (e.g. Judd, Erin, Frederick the Thirsty, Lost Girl).

### Hostiles

- **Ooze cultists:** green hooded robes, yellow faces, staves with green tips, green orbs.
- Stand on crates / platforms; campfire and crates as set dressing.
- Alert mark (`!`) and nameplates with level.
- Night or misty forest framing makes them feel cultish, not random zombies.

**Feel of threat:** cartoon-readable enemies, not gore horror. Danger is playful-tense.

---

## 5. Camera & movement feel

### Camera

- Default **third-person over-shoulder**, slightly high, looking past head/hat.
- Head and shoulders occupy lower-right; world is the real subject.
- Occasional first-person-ish tool view when interacting (weapon in lower right).
- Free look + run creates a “player is exploring,” not cinematic lock — for a rebuild, preserve **player agency camera** even if you add photo mode later.

### Motion

- Continuous walk/run through uneven voxel terrain.
- Frequent micro-stops to harvest or aim.
- Combat: aim reticle, projectile/hitscan lines, approach and kite around landmarks.
- Verticality exists (towers, cliffs, bridges) but the capture stays mostly mid-slope wandering.

### Pace

- Default loop is **slow curious roam**, punctuated by gather feedback and short fights.
- The world should reward looking around more than sprinting hallway to hallway.

---

## 6. Interaction & systems feel

These are *experiential*, not full design docs.

### Gathering

- Point at plant / rock / structure → harvest.
- Immediate **loot toasts** (“Received: Tomato (2)”, “Wood Material (176)”, “Cotton”, “Plant Material”, “Wheat”, “Candle”).
- Hotbar fills with chunky icons (logs, plants, boxes, ammo).
- Feel: satisfying inventory growth; the world is a pantry.

### Combat

- Hotbar weapons: pistol (ammo counts), sword/melee options in other builds, crossbow, jackhammer-as-tool.
- Crosshair / reticle center screen.
- Enemy HP bar + name + level above target.
- Player HP bar top-center; XP ticks (`+5 XP`, `+9 XP`) on actions.
- Feel: light action-RPG / survival shooter hybrid inside a block world — not pure melee Minecraft, not hardcore milsim.

### Quests

- Top-left quest text always present in gameplay.
- Examples of tone:
  - *Activate the World Core / Deliver World Core Cells* (mystery MacGuffin)
  - *Kill the Ooze Cultists / Find the Buried Treasure*
  - *Talk to …* (social / hub)
  - *Make some Boots / Craft Fruit Salad* (survival craft)
  - *Build a Well on the Mountain* (place-building objective)
  - *Kill the Ooze in the Town* (defense / clear)
- Feel: many small named tasks; world full of people with jobs for you.

### HUD texture

- Rounded health heart bar, food bar in some builds.
- Hotbar slots with counts.
- Compass / minimap circle with N/E/S/W.
- Sometimes FPS or frame-time debug (dev-only for a clean rebuild).
- Interact prompts and loot lists stack left side.

**Feel of UI:** friendly, readable, slightly “gamey” — not minimal diegetic-only. Rebuild can slim it, but the original identity is **informative HUD**, not pure immersion strip.

---

## 7. Audio feel (from capture)

- Sparse diegetic mix: footsteps, harvest hits, gunfire spikes, quiet ambience.
- Long soft gaps between events — the forest can feel empty between actions.
- No constant music bed in the recorded session; atmosphere is mostly quiet nature + SFX.
- Loud peaks on combat/tools; average presence is low and soft.

**For a from-scratch rebuild:** decide deliberately whether quiet diegesis is the intended calm, or whether soft music should sit under exploration. The capture’s *feel* is **calm, sparse, SFX-led**.

---

## 8. Props, set dressing & “lived-in” rules

What makes places feel built by someone:

| Category | Examples |
|----------|----------|
| Architecture details | Arches, balconies, railings, stairs, shutters, chimneys, water tanks, pipes |
| Soft life | Planters, hanging vines, rugs, banners, awnings, lanterns |
| Trade / work | Crates, barrels, shelves, tools, cookfires, docks, bridges |
| Playful clutter | Model ships, skull flags, café tables, trash cans, striped umbrellas |
| Nature props | Flowers, mushrooms, wheat, palms, hanging moss, rock arches |

**Rule of thumb:** empty flat walls are rare; every settlement surface gets at least one human-scale prop.

---

## 9. Fantasy blend (important for rebuild)

Do **not** force a single pure genre. The observed world happily mixes:

- Classical ruins & Mediterranean stone  
- Fairy-tale forests & cult magic  
- Early industrial / modern tools (pistol, ammo crate, jackhammer, pipes, vehicles)  
- Cozy slice-of-life (cafés, inns, gardens)

That blend is the personality. A rebuild that sandboxes only “medieval blocks” or only “sci-fi blocks” will miss the vibe.

**Working name for the blend:** *blocky soft adventure with scavenger tech.*

---

## 10. Spatial storytelling patterns

Recurring compositions worth recreating:

1. **Landmark on horizon** — tower / mountain / temple always visible while you walk the midground.
2. **Path through color** — pink/yellow ground cover leads the eye between trees.
3. **Threshold** — cave mouth or arch framing a bright vista beyond.
4. **Harbor mirror** — architecture + boat doubled in water.
5. **Warm room, cool outside** — window light and outdoor color contrast.
6. **Vertical stack** — treehouse / cliff building / temple stairs climb the frame.
7. **Campfire punctuation** — small orange light as human presence in wild or desert.

---

## 11. What a from-scratch build should prioritize

Ordered for *feel*, not features:

1. **Biome palettes + fog + sky** that make each region emotionally distinct.
2. **Ground vegetation density** so traversal feels rich.
3. **Landmark architecture** every few hundred meters of travel.
4. **Settlement prop density** (lanterns, crates, planters, railings).
5. **Third-person over-shoulder** with readable avatar silhouette.
6. **Gather feedback** (toasts + hotbar icons) that makes the world edible/lootable.
7. **Light combat** with named enemies and clear HP.
8. **Quest names with personality** (humor + mystery + survival).
9. **Warm interior lighting** as a reward for going inside.
10. **Genre mash props** (guns + ruins + cafés) so the world doesn’t sterilize into one theme.

---

## 12. Anti-patterns (things that would break the observed feel)

- Sparse empty biomes with only grass and one tree type  
- Harsh pure-white lighting with no haze  
- Sterile modern UI only, or conversely no UI and no feedback  
- Gore-heavy horror tone  
- Completely empty silence with no SFX on interact  
- Settlements that are only box houses with no clutter  
- Removing all modern/scavenger tools in favor of pure medieval (or vice versa)

---

## 13. Sensory summary (for artists / designers)

| Sense | Target |
|-------|--------|
| Sight | Saturated nature, soft haze, warm interiors, strong silhouettes |
| Space | Open vistas with vertical accents; cozy rooms as contrast |
| Tempo | Curious walking, short action spikes |
| Touch (virtual) | Chunky harvest, solid wooden structures, soft plant fill |
| Social | Named NPCs, quest chatter, inhabited furniture |
| Danger | Green cult magic, night ruins, clear enemy read |
| Comfort | Lantern gold, cafés, coastal sun, village paths |

---

## 14. Source notes

| Source | What it contributed |
|--------|---------------------|
| `IMG_2873.MP4` (~1:50, forest/meadow roam + cultist fight) | Movement, HUD, gather loop, combat, forest palette, third-person camera |
| `ss_*.jpg` stills (1080p) | Full biome set, architecture quality bar, interiors, night desert, snow, harbors |

Video = **how it plays day-to-day in the wild**.  
Stills = **how the whole world can look at its best**.

Rebuild toward the stills’ breadth of place, while keeping the video’s over-shoulder gather-and-explore cadence.
