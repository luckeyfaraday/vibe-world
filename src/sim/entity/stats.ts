export interface Attributes {
  readonly strength: number;
  readonly agility: number;
  readonly vitality: number;
  readonly intelligence: number;
  readonly luck: number;
}

export interface Stats {
  readonly hp: number;
  readonly maxHp: number;
  readonly stamina: number;
  readonly maxStamina: number;
  readonly food: number;
  readonly maxFood: number;
  readonly level: number;
  readonly xp: number;
  readonly attributes: Attributes;
}

export const DEFAULT_ATTRIBUTES: Readonly<Attributes> = Object.freeze({
  strength: 1,
  agility: 1,
  vitality: 1,
  intelligence: 1,
  luck: 1,
});

export function createStats(): Stats {
  return {
    hp: 100,
    maxHp: 100,
    stamina: 100,
    maxStamina: 100,
    food: 100,
    maxFood: 100,
    level: 1,
    xp: 0,
    attributes: { ...DEFAULT_ATTRIBUTES },
  };
}

export function resetStats(stats: Stats): Stats {
  return {
    ...stats,
    hp: stats.maxHp,
    stamina: stats.maxStamina,
    food: stats.maxFood,
    attributes: { ...stats.attributes },
  };
}

export function clampStats(stats: Stats): Stats {
  return {
    ...stats,
    hp: Math.max(0, Math.min(stats.maxHp, stats.hp)),
    stamina: Math.max(0, Math.min(stats.maxStamina, stats.stamina)),
    food: Math.max(0, Math.min(stats.maxFood, stats.food)),
    attributes: { ...stats.attributes },
  };
}
