import { clampStats, type Stats } from "../entity/stats";

export interface StaminaSource {
  readonly stamina: number;
  readonly maxStamina: number;
}

export interface SurvivalRules {
  readonly staminaRegenPerSecond: number;
  readonly sprintStaminaPerSecond: number;
  readonly miningStaminaPerSecond: number;
  readonly foodDrainPerSecond: number;
  readonly starvationDamagePerSecond: number;
  readonly sprintSpeedMultiplier: number;
  readonly emptyStaminaMiningSpeedMultiplier: number;
}

export const DEFAULT_SURVIVAL_RULES: Readonly<SurvivalRules> = Object.freeze({
  staminaRegenPerSecond: 10,
  sprintStaminaPerSecond: 20,
  miningStaminaPerSecond: 2,
  foodDrainPerSecond: 1,
  starvationDamagePerSecond: 2,
  sprintSpeedMultiplier: 1.5,
  emptyStaminaMiningSpeedMultiplier: 0.5,
});

function validDuration(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds < 0) throw new RangeError("survival duration must be finite and non-negative");
  return seconds;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Sprint requires a live player with a non-empty stamina bar. */
export function canSprint(stats: Pick<Stats, "hp" | "stamina">): boolean {
  return stats.hp > 0 && stats.stamina > 0;
}

export function sprintSpeedMultiplier(
  stats: Pick<Stats, "hp" | "stamina">,
  requested: boolean,
  rules: SurvivalRules = DEFAULT_SURVIVAL_RULES,
): number {
  return requested && canSprint(stats) ? rules.sprintSpeedMultiplier : 1;
}

/** Mining is full speed at full stamina and bottoms out at half speed. */
export function miningSpeedMultiplier(
  source: StaminaSource,
  rules: SurvivalRules = DEFAULT_SURVIVAL_RULES,
): number {
  const ratio = source.maxStamina <= 0 ? 0 : clamp(source.stamina / source.maxStamina, 0, 1);
  return rules.emptyStaminaMiningSpeedMultiplier + (1 - rules.emptyStaminaMiningSpeedMultiplier) * ratio;
}

export function miningDurationWithStamina(
  baseDurationSeconds: number,
  source: StaminaSource,
  rules: SurvivalRules = DEFAULT_SURVIVAL_RULES,
): number {
  if (!Number.isFinite(baseDurationSeconds) || baseDurationSeconds < 0) return Number.POSITIVE_INFINITY;
  return baseDurationSeconds / miningSpeedMultiplier(source, rules);
}

export function applyDamage(stats: Stats, amount: number): Stats {
  if (!Number.isFinite(amount) || amount < 0) throw new RangeError("damage must be finite and non-negative");
  return clampStats({ ...stats, hp: stats.hp - amount, attributes: { ...stats.attributes } });
}

export function restoreFood(stats: Stats, amount: number): Stats {
  if (!Number.isFinite(amount) || amount < 0) throw new RangeError("food restore must be finite and non-negative");
  return clampStats({ ...stats, food: stats.food + amount, attributes: { ...stats.attributes } });
}

export interface SurvivalActivity {
  readonly sprinting?: boolean;
  readonly mining?: boolean;
}

export interface SurvivalStep {
  readonly stats: Stats;
  readonly sprinting: boolean;
  readonly starved: boolean;
  readonly staminaSpent: number;
  readonly foodLost: number;
  readonly hpLostToStarvation: number;
}

/** Advances all Alpha survival meters by a deterministic caller-supplied duration. */
export function stepSurvival(
  stats: Stats,
  seconds: number,
  activity: SurvivalActivity = {},
  rules: SurvivalRules = DEFAULT_SURVIVAL_RULES,
): SurvivalStep {
  const duration = validDuration(seconds);
  const sprinting = Boolean(activity.sprinting) && canSprint(stats);
  const staminaCost = (sprinting ? rules.sprintStaminaPerSecond : 0)
    + (activity.mining ? rules.miningStaminaPerSecond : 0);
  const regeneration = sprinting ? 0 : rules.staminaRegenPerSecond;
  const staminaSpent = Math.min(Math.max(0, stats.stamina), staminaCost * duration);
  const stamina = clamp(stats.stamina + regeneration * duration - staminaCost * duration, 0, stats.maxStamina);
  const foodLost = Math.min(Math.max(0, stats.food), rules.foodDrainPerSecond * duration);
  const food = clamp(stats.food - rules.foodDrainPerSecond * duration, 0, stats.maxFood);
  const starvedSeconds = rules.foodDrainPerSecond > 0
    ? Math.max(0, duration - Math.min(Math.max(0, stats.food), stats.maxFood) / rules.foodDrainPerSecond)
    : 0;
  const hpLostToStarvation = rules.starvationDamagePerSecond * starvedSeconds;
  const next = clampStats({
    ...stats,
    hp: stats.hp - hpLostToStarvation,
    stamina,
    food,
    attributes: { ...stats.attributes },
  });
  return {
    stats: next,
    sprinting,
    starved: food <= 0 && duration > 0,
    staminaSpent,
    foodLost,
    hpLostToStarvation,
  };
}

export function advanceSurvival(
  stats: Stats,
  seconds: number,
  activity: SurvivalActivity = {},
  rules: SurvivalRules = DEFAULT_SURVIVAL_RULES,
): Stats {
  return stepSurvival(stats, seconds, activity, rules).stats;
}

export const tickSurvival = advanceSurvival;

