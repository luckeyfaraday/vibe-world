/**
 * The snapshot transforms — the rules every screen shares, tested without a DOM.
 *
 * Anything provable about *what a move does* belongs here; `interaction.test.ts`
 * covers how a pointer and a keyboard reach these transforms.
 */
import { describe, expect, it } from "vitest";
import {
  canAccept,
  reduce,
  slotRef,
  slotsOf,
  stackAt,
  type UiState,
} from "./inventory";
import { craftResult, matchRecipe } from "./recipes";
import { mockState, stack } from "./mock-state";

const at = (state: UiState, area: Parameters<typeof slotsOf>[1], index: number) =>
  stackAt(state, slotRef(area, index));

/** How many of an item the player is carrying, backpack plus hotbar. */
const carried = (state: UiState, itemId: string): number =>
  state.inventory
    .concat(state.hotbar)
    .reduce((n, s) => n + (s?.itemId === itemId ? s.count : 0), 0);

describe("moving stacks", () => {
  it("moves a stack between any two slots, in either area", () => {
    const start = mockState();
    const routes = [
      [slotRef("inventory", 0), slotRef("inventory", 35)],
      [slotRef("inventory", 3), slotRef("hotbar", 8)],
      [slotRef("hotbar", 3), slotRef("container", 26)],
      [slotRef("container", 1), slotRef("inventory", 30)],
      [slotRef("inventory", 26), slotRef("equipment", 6)],
    ] as const;

    for (const [from, to] of routes) {
      const moved = stackAt(start, from);
      expect(moved).not.toBeNull();

      const lifted = reduce(start, { kind: "pick", ref: from, mode: "all" });
      expect(lifted.cursor?.stack).toEqual(moved);
      expect(stackAt(lifted, from)).toBeNull();

      const dropped = reduce(lifted, { kind: "place", ref: to, mode: "all" });
      expect(stackAt(dropped, to)).toEqual(moved);
      expect(dropped.cursor).toBeNull();
      // Purity: the starting snapshot is untouched by either step.
      expect(stackAt(start, from)).toEqual(moved);
    }
  });

  it("swaps when the destination is occupied", () => {
    const start = mockState();
    const from = slotRef("inventory", 0);
    const to = slotRef("inventory", 2);
    const a = stackAt(start, from);
    const b = stackAt(start, to);

    const swapped = reduce(
      reduce(start, { kind: "pick", ref: from, mode: "all" }),
      { kind: "place", ref: to, mode: "all" },
    );
    expect(stackAt(swapped, to)).toEqual(a);
    expect(swapped.cursor?.stack).toEqual(b);
    // The displaced stack adopts the slot it came out of, so a miss goes here.
    expect(swapped.cursor?.origin).toEqual(to);
  });

  it("merges into a partial stack of the same item, up to the stack limit", () => {
    const base = mockState();
    const start: UiState = {
      ...base,
      inventory: base.inventory.map((s, i) =>
        i === 0 ? stack("cobblestone", 40) : i === 1 ? stack("cobblestone", 40) : s,
      ),
    };

    const merged = reduce(
      reduce(start, { kind: "pick", ref: slotRef("inventory", 0), mode: "all" }),
      { kind: "place", ref: slotRef("inventory", 1), mode: "all" },
    );
    expect(at(merged, "inventory", 1)?.count).toBe(64);
    // The 16 that did not fit stay on the cursor rather than vanishing.
    expect(merged.cursor?.stack.count).toBe(16);
  });
});

describe("splitting", () => {
  it("takes half of a stack, rounding the odd unit onto the cursor", () => {
    const start = mockState();
    const ref = slotRef("inventory", 0);
    expect(stackAt(start, ref)?.count).toBe(64);

    const half = reduce(start, { kind: "pick", ref, mode: "half" });
    expect(half.cursor?.stack.count).toBe(32);
    expect(stackAt(half, ref)?.count).toBe(32);

    const odd = reduce(half, { kind: "pick", ref: slotRef("inventory", 6), mode: "half" });
    // Nothing lifts while the cursor is full.
    expect(odd).toBe(half);
  });

  it("places a single unit at a time from the cursor", () => {
    const start = reduce(mockState(), {
      kind: "pick",
      ref: slotRef("inventory", 0),
      mode: "all",
    });
    const one = reduce(start, { kind: "place", ref: slotRef("inventory", 35), mode: "one" });
    expect(at(one, "inventory", 35)?.count).toBe(1);
    expect(one.cursor?.stack.count).toBe(63);
  });
});

describe("invalid drops", () => {
  it("refuses gear in the wrong equipment slot", () => {
    const start = mockState();
    const cobble = stack("cobblestone", 8);
    // index 0 is the helmet slot; index 2 is legs.
    expect(canAccept(start, slotRef("equipment", 0), cobble)).toBe(false);
    expect(canAccept(start, slotRef("equipment", 2), stack("legs_leather", 1, 1))).toBe(true);
    expect(canAccept(start, slotRef("equipment", 0), stack("legs_leather", 1, 1))).toBe(false);
    // Result slots hand out, never in.
    expect(canAccept(start, slotRef("result3", 0), cobble)).toBe(false);
  });

  it("returns a held stack to the slot it was lifted from", () => {
    const start = mockState();
    const ref = slotRef("inventory", 3);
    const original = stackAt(start, ref);

    const lifted = reduce(start, { kind: "pick", ref, mode: "all" });
    expect(stackAt(lifted, ref)).toBeNull();

    const returned = reduce(lifted, { kind: "return" });
    expect(stackAt(returned, ref)).toEqual(original);
    expect(returned.cursor).toBeNull();
  });

  it("returns a split remainder by merging back onto what stayed behind", () => {
    const start = mockState();
    const ref = slotRef("inventory", 0);
    const returned = reduce(reduce(start, { kind: "pick", ref, mode: "half" }), { kind: "return" });
    expect(stackAt(returned, ref)?.count).toBe(64);
    expect(returned.cursor).toBeNull();
  });

  it("falls back to the backpack when the origin slot is gone", () => {
    const base = mockState();
    const lifted = reduce(base, { kind: "pick", ref: slotRef("container", 0), mode: "all" });
    // The chest closed while the stack was in the air.
    const orphaned: UiState = { ...lifted, container: null };
    const returned = reduce(orphaned, { kind: "return" });
    expect(returned.cursor).toBeNull();
    // The 12 ingots from the chest join the 2 already carried — nothing is lost.
    expect(carried(returned, "iron_ingot")).toBe(carried(base, "iron_ingot") + 12);
  });
});

describe("crafting", () => {
  it("resolves the 3×3 grid into the result slot", () => {
    const start = mockState();
    expect(matchRecipe(start.craft3, 3)?.id).toBe("stone_pickaxe");
    expect(slotsOf(start, "result3")[0]?.itemId).toBe("stone_pickaxe");
    // Same recipe, laid out in the bottom-right corner instead.
    const shifted: UiState = {
      ...start,
      craft3: [null, null, null, null, null, null, null, null, null].map((_, i) =>
        i === 0 ? stack("cobblestone", 3) : null,
      ),
    };
    expect(craftResult(shifted.craft3, 3)).toBeNull();
  });

  it("consumes one of each input when the result is taken", () => {
    const start = mockState();
    const taken = reduce(start, { kind: "pick", ref: slotRef("result3", 0), mode: "all" });

    expect(taken.cursor?.stack.itemId).toBe("stone_pickaxe");
    expect(taken.craft3[0]?.count).toBe(11);
    expect(taken.craft3[1]?.count).toBe(11);
    expect(taken.craft3[2]?.count).toBe(11);
    expect(taken.craft3[4]?.count).toBe(5);
    expect(taken.craft3[7]?.count).toBe(5);
    // Untouched cells stay empty.
    expect(taken.craft3[3]).toBeNull();
    // And the grid still resolves, so the next craft is one more click.
    expect(craftResult(taken.craft3, 3)?.itemId).toBe("stone_pickaxe");
  });

  it("empties the grid on the last craft", () => {
    const base = mockState();
    const single: UiState = {
      ...base,
      craft3: base.craft3.map((cell) => (cell ? { ...cell, count: 1 } : null)),
    };
    const taken = reduce(single, { kind: "pick", ref: slotRef("result3", 0), mode: "all" });
    expect(taken.craft3.every((cell) => cell === null)).toBe(true);
    expect(craftResult(taken.craft3, 3)).toBeNull();
  });

  it("crafts on the 2×2 grid with the same rules", () => {
    const start = mockState();
    expect(slotsOf(start, "result2")[0]).toEqual(stack("plank", 4));
    const taken = reduce(start, { kind: "pick", ref: slotRef("result2", 0), mode: "all" });
    expect(taken.cursor?.stack.count).toBe(4);
    expect(taken.craft2[0]?.count).toBe(2);
  });

  it("leaves the craft on the bench when the cursor is holding something else", () => {
    const holding = reduce(mockState(), {
      kind: "pick",
      ref: slotRef("inventory", 0),
      mode: "all",
    });
    const refused = reduce(holding, { kind: "pick", ref: slotRef("result3", 0), mode: "all" });
    expect(refused).toBe(holding);
  });
});

describe("container transfers", () => {
  it("shift-clicks a stack out of the chest and into the backpack", () => {
    const start = mockState();
    const ref = slotRef("container", 4);
    const moved = stackAt(start, ref);

    const next = reduce(start, { kind: "quick-move", ref, to: ["inventory", "hotbar"] });
    expect(stackAt(next, ref)).toBeNull();
    const landed = next.inventory.concat(next.hotbar).filter((s) => s?.itemId === moved?.itemId);
    const total = landed.reduce((n, s) => n + (s?.count ?? 0), 0);
    // 24 already on the hotbar plus the 32 from the chest.
    expect(total).toBe(56);
  });

  it("shift-clicks a stack out of the backpack and into the chest", () => {
    const start = mockState();
    const ref = slotRef("inventory", 2);
    const moved = stackAt(start, ref);

    const next = reduce(start, { kind: "quick-move", ref, to: ["container"] });
    expect(stackAt(next, ref)).toBeNull();
    const inChest = (next.container?.slots ?? []).filter((s) => s?.itemId === moved?.itemId);
    expect(inChest.reduce((n, s) => n + (s?.count ?? 0), 0)).toBe(moved?.count);
  });

  it("merges into partial stacks in the chest before taking a free slot", () => {
    const base = mockState();
    const start: UiState = {
      ...base,
      container: { title: "Camp Chest", slots: [stack("plank", 60), null, null] },
      inventory: base.inventory.map((s, i) => (i === 0 ? stack("plank", 20) : s)),
    };
    const next = reduce(start, { kind: "quick-move", ref: slotRef("inventory", 0), to: ["container"] });
    expect(next.container?.slots[0]?.count).toBe(64);
    expect(next.container?.slots[1]?.count).toBe(16);
    expect(at(next, "inventory", 0)).toBeNull();
  });

  it("leaves the snapshot alone when there is nowhere for the stack to go", () => {
    const base = mockState();
    const start: UiState = {
      ...base,
      container: { title: "Full Chest", slots: [stack("stone", 64)] },
    };
    const next = reduce(start, { kind: "quick-move", ref: slotRef("inventory", 3), to: ["container"] });
    expect(next).toBe(start);
  });
});

describe("respawn", () => {
  it("clears the death state and restores the player", () => {
    const base = mockState();
    const dead: UiState = {
      ...base,
      death: { cause: "Fell", killedBy: null, respawnAt: "Camp", stacksDropped: 3 },
      character: { ...base.character, hp: { current: 0, max: 100 } },
    };
    const alive = reduce(dead, { kind: "respawn" });
    expect(alive.death).toBeNull();
    expect(alive.character.hp.current).toBe(100);
    expect(alive.character.stamina.current).toBe(100);
  });
});
