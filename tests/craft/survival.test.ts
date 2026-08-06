import { describe, expect, it } from "vitest";
import { createStats } from "../../src/sim/entity/stats";
import {
  advanceSurvival,
  canSprint,
  miningDurationWithStamina,
  miningSpeedMultiplier,
  stepSurvival,
} from "../../src/sim/craft";

describe("pure survival rules", () => {
  it("gates sprinting at zero stamina and regenerates when resting", () => {
    const full = createStats();
    expect(canSprint(full)).toBe(true);
    const sprinted = stepSurvival(full, 2, { sprinting: true });
    expect(sprinted.sprinting).toBe(true);
    expect(sprinted.stats.stamina).toBe(60);

    const empty = { ...full, stamina: 0, attributes: { ...full.attributes } };
    expect(canSprint(empty)).toBe(false);
    expect(stepSurvival(empty, 1, { sprinting: true }).sprinting).toBe(false);
    expect(advanceSurvival(empty, 3).stamina).toBe(30);
  });

  it("slows mining as stamina empties", () => {
    const full = createStats();
    const empty = { ...full, stamina: 0, attributes: { ...full.attributes } };
    expect(miningSpeedMultiplier(full)).toBe(1);
    expect(miningSpeedMultiplier(empty)).toBe(0.5);
    expect(miningDurationWithStamina(2, empty)).toBe(4);
  });

  it("drains food over time and costs HP once food is empty", () => {
    const stats = createStats();
    const afterTen = advanceSurvival(stats, 10);
    expect(afterTen.food).toBe(90);
    expect(afterTen.hp).toBe(100);

    const starving = { ...stats, food: 0, attributes: { ...stats.attributes } };
    const afterStarvation = advanceSurvival(starving, 3);
    expect(afterStarvation.food).toBe(0);
    expect(afterStarvation.hp).toBe(94);
  });

  it("is referentially pure over stats and activity input", () => {
    const stats = createStats();
    const before = JSON.stringify(stats);
    const activity = { sprinting: true, mining: true } as const;
    stepSurvival(stats, 1, activity);
    expect(JSON.stringify(stats)).toBe(before);
    expect(activity).toEqual({ sprinting: true, mining: true });
  });
});

