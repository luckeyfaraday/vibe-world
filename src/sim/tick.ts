import { TICK_SECONDS, TICK_RATE } from "./world/constants";
import { applyCommand } from "./command/reducer";
import type { Command } from "./command/types";
import type { Event } from "./events";
import type { SimulationWorld } from "./entity/world-state";

export { TICK_RATE, TICK_SECONDS };

export interface TickLoop {
  accumulatorSeconds: number;
  tick: number;
  pendingCommands: Command[];
}

export interface TickResult {
  loop: TickLoop;
  events: Event[];
  steps: number;
}

export function createTickLoop(startTick = 0): TickLoop {
  if (!Number.isSafeInteger(startTick) || startTick < 0) throw new RangeError("tick loop start must be a non-negative safe integer");
  return { accumulatorSeconds: 0, tick: startTick, pendingCommands: [] };
}

/**
 * Accumulate caller-provided real time and execute zero or more fixed 20 Hz
 * simulation steps. This function never reads a clock; rendering owns timing.
 */
export function advanceTickLoop(
  world: SimulationWorld,
  loop: TickLoop,
  realSecondsPassed: number,
  commands: readonly Command[] = [],
): TickResult {
  if (!Number.isFinite(realSecondsPassed) || realSecondsPassed < 0) {
    throw new RangeError("realSecondsPassed must be a finite non-negative number");
  }
  let accumulatorSeconds = loop.accumulatorSeconds + realSecondsPassed;
  let currentTick = loop.tick;
  let pendingCommands = [...loop.pendingCommands, ...commands];
  const events: Event[] = [];
  let steps = 0;

  const epsilon = 1e-9;
  while (accumulatorSeconds + epsilon >= TICK_SECONDS) {
    accumulatorSeconds -= TICK_SECONDS;
    currentTick += 1;
    events.push(...applyCommand(world, { type: "Tick" }, currentTick));
    if (pendingCommands.length > 0) {
      for (const command of pendingCommands) events.push(...applyCommand(world, command, currentTick));
      pendingCommands = [];
    }
    steps += 1;
  }

  return {
    loop: { accumulatorSeconds, tick: currentTick, pendingCommands },
    events,
    steps,
  };
}

/** Short alias for callers that already use "fixed step" terminology. */
export const advanceFixedStep = advanceTickLoop;
