/** Serializable state for the simulation's deterministic PRNG. */
export interface RngState {
  readonly seed: number;
  readonly state: number;
}

const UINT32_RANGE = 0x1_0000_0000;

function u32(value: number): number {
  return value >>> 0;
}

/** Create a reproducible PRNG state from a world seed. */
export function createRng(seed: number): RngState {
  const normalized = u32(seed);
  return { seed: normalized, state: normalized === 0 ? 0x6d2b79f5 : normalized };
}

/** Pure Mulberry32 step. The caller stores the returned state in world state. */
export function nextRng(rng: RngState): { readonly rng: RngState; readonly value: number } {
  const nextState = u32(rng.state + 0x6d2b79f5);
  let value = nextState;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  const result = u32(value ^ (value >>> 14));
  return { rng: { seed: rng.seed, state: nextState }, value: result / UINT32_RANGE };
}

/** Pure bounded integer sample, inclusive of min and max. */
export function randomInt(rng: RngState, min: number, max: number): { readonly rng: RngState; readonly value: number } {
  if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
    throw new RangeError("randomInt requires integer bounds with max >= min");
  }
  const sample = nextRng(rng);
  return { rng: sample.rng, value: min + Math.floor(sample.value * (max - min + 1)) };
}

/** Seed the stable entity-ID counter without using an array index as an ID. */
export function seedEntityIdCounter(seed: number): number {
  const mixed = u32(seed ^ 0x9e3779b9);
  return mixed === 0 ? 1 : mixed;
}

/** Pure counter step. IDs are non-zero u32 values and wrap deterministically. */
export function nextEntityId(counter: number): { readonly id: number; readonly counter: number } {
  const id = u32(counter) || 1;
  const next = u32(id + 1) || 1;
  return { id, counter: next };
}

/** Allocate the next non-zero ID that is absent from the supplied reservation set. */
export function allocateEntityId(
  counter: number,
  reserved: ReadonlySet<number>,
): { readonly id: number; readonly counter: number } {
  const id = nextAvailableEntityIdCounter(counter, reserved);
  return nextEntityId(id);
}

/** Find the stable starting counter without consuming an ID. */
export function nextAvailableEntityIdCounter(counter: number, reserved: ReadonlySet<number>): number {
  let candidate = (counter >>> 0) || 1;
  for (let attempts = 0; attempts <= 0xffff_ffff; attempts += 1) {
    if (!reserved.has(candidate)) return candidate;
    candidate = nextEntityId(candidate).counter;
  }
  throw new RangeError("no free u32 entity IDs remain");
}
