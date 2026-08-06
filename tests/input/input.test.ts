import { describe, expect, it } from "vitest";
import {
  DEFAULT_BINDINGS,
  InputManager,
  type InputIntent,
  type KeyBindingMap,
} from "../../src/input";

function sample(manager: InputManager): InputIntent {
  return manager.sample();
}

describe("InputIntent surface", () => {
  it("exposes the architecture §9 fields as booleans (not DigitalAction)", () => {
    const input = new InputManager();
    const intent = sample(input);

    expect(intent).toEqual({
      move: { x: 0, y: 0 },
      look: { x: 0, y: 0 },
      primary: false,
      secondary: false,
      jump: false,
      sprint: false,
      crouch: false,
      interact: false,
      inventory: false,
      hotbar: null,
      justPressed: {
        primary: false,
        secondary: false,
        jump: false,
        sprint: false,
        crouch: false,
        interact: false,
        inventory: false,
      },
    });

    // Locked architecture shape: primary/secondary/jump are booleans.
    expect(typeof intent.primary).toBe("boolean");
    expect(typeof intent.secondary).toBe("boolean");
    expect(typeof intent.jump).toBe("boolean");
    expect(typeof intent.hotbar === "number" || intent.hotbar === null).toBe(true);

    // Consumers only see intent data — no KeyboardEvent / MouseEvent fields.
    expect("code" in intent).toBe(false);
    expect("key" in intent).toBe(false);
    expect("target" in intent).toBe(false);
  });
});

describe("keyboard → move", () => {
  it("maps WASD to move axes", () => {
    const input = new InputManager();

    input.handleKeyDown("KeyW");
    expect(sample(input).move).toEqual({ x: 0, y: 1 });

    input.handleKeyDown("KeyD");
    expect(sample(input).move).toEqual({ x: 1, y: 1 });

    input.handleKeyUp("KeyW");
    input.handleKeyUp("KeyD");
    input.handleKeyDown("KeyS");
    input.handleKeyDown("KeyA");
    expect(sample(input).move).toEqual({ x: -1, y: -1 });
  });

  it("resolves simultaneous opposing keys deterministically (cancel to zero)", () => {
    const input = new InputManager();

    input.handleKeyDown("KeyW");
    input.handleKeyDown("KeyS");
    expect(sample(input).move).toEqual({ x: 0, y: 0 });

    input.handleKeyUp("KeyS");
    expect(sample(input).move).toEqual({ x: 0, y: 1 });

    input.handleKeyDown("KeyA");
    input.handleKeyDown("KeyD");
    expect(sample(input).move).toEqual({ x: 0, y: 1 });
  });

  it("does not stick when one of a pair is released", () => {
    const input = new InputManager();
    input.handleKeyDown("KeyA");
    input.handleKeyDown("KeyD");
    expect(sample(input).move.x).toBe(0);

    input.handleKeyUp("KeyA");
    expect(sample(input).move.x).toBe(1);

    input.handleKeyUp("KeyD");
    expect(sample(input).move.x).toBe(0);
  });
});

describe("held vs just-pressed", () => {
  it("distinguishes held from pressed for primary (mining holds)", () => {
    const input = new InputManager();

    input.handleMouseDown(0);
    const first = sample(input);
    expect(first.primary).toBe(true);
    expect(first.justPressed.primary).toBe(true);

    const second = sample(input);
    expect(second.primary).toBe(true);
    expect(second.justPressed.primary).toBe(false);

    input.handleMouseUp(0);
    const third = sample(input);
    expect(third.primary).toBe(false);
    expect(third.justPressed.primary).toBe(false);
  });

  it("exposes pressed edges for jump, sprint, crouch, interact, inventory", () => {
    const input = new InputManager();

    input.handleKeyDown("Space");
    input.handleKeyDown("ShiftLeft");
    input.handleKeyDown("ControlLeft");
    input.handleKeyDown("KeyE");
    input.handleKeyDown("KeyI");

    const down = sample(input);
    expect(down.jump).toBe(true);
    expect(down.sprint).toBe(true);
    expect(down.crouch).toBe(true);
    expect(down.interact).toBe(true);
    expect(down.inventory).toBe(true);
    expect(down.justPressed.jump).toBe(true);
    expect(down.justPressed.sprint).toBe(true);
    expect(down.justPressed.crouch).toBe(true);
    expect(down.justPressed.interact).toBe(true);
    expect(down.justPressed.inventory).toBe(true);

    const held = sample(input);
    expect(held.jump).toBe(true);
    expect(held.justPressed.jump).toBe(false);
    expect(held.justPressed.sprint).toBe(false);
    expect(held.justPressed.crouch).toBe(false);
    expect(held.justPressed.interact).toBe(false);
    expect(held.justPressed.inventory).toBe(false);
  });

  it("emits justPressed for a press-and-release that occurs entirely between samples", () => {
    const input = new InputManager();

    // Tap jump between frames: must still surface the rising edge once.
    input.handleKeyDown("Space");
    input.handleKeyUp("Space");
    const intent = sample(input);
    expect(intent.jump).toBe(false);
    expect(intent.justPressed.jump).toBe(true);

    // Consumed after sample.
    expect(sample(input).justPressed.jump).toBe(false);
  });

  it("does not re-emit justPressed when a second binding for an already-held action goes down", () => {
    const input = new InputManager();

    input.handleKeyDown("ShiftLeft");
    expect(sample(input).justPressed.sprint).toBe(true);
    expect(sample(input).sprint).toBe(true); // still held, edge consumed

    // ShiftRight is also bound to sprint; action is already held.
    input.handleKeyDown("ShiftRight");
    const intent = sample(input);
    expect(intent.sprint).toBe(true);
    expect(intent.justPressed.sprint).toBe(false);

    // Releasing one of two still leaves action held; no edge.
    input.handleKeyUp("ShiftLeft");
    expect(sample(input).sprint).toBe(true);
    expect(sample(input).justPressed.sprint).toBe(false);

    // Full release then press again → new edge.
    input.handleKeyUp("ShiftRight");
    expect(sample(input).sprint).toBe(false);
    input.handleKeyDown("ShiftRight");
    expect(sample(input).justPressed.sprint).toBe(true);
  });

  it("hotbar selection is edge-only (not held across frames)", () => {
    const input = new InputManager();

    input.handleKeyDown("Digit3");
    const first = sample(input);
    expect(first.hotbar).toBe(2); // Digit3 → slot 2 (0-based)

    // Still held, but selection must not re-fire.
    const second = sample(input);
    expect(second.hotbar).toBeNull();

    input.handleKeyUp("Digit3");
    input.handleKeyDown("Digit1");
    expect(sample(input).hotbar).toBe(0);
  });

  it("secondary mouse button maps to secondary action", () => {
    const input = new InputManager();
    input.handleMouseDown(1);
    const intent = sample(input);
    expect(intent.secondary).toBe(true);
    expect(intent.justPressed.secondary).toBe(true);
  });
});

describe("rebindable key map", () => {
  it("ships with a data map of default bindings", () => {
    const input = new InputManager();
    const bindings = input.getBindings();
    expect(bindings.forward).toEqual(DEFAULT_BINDINGS.forward);
    expect(bindings.jump).toContain("Space");
    expect(bindings.primary).toContain("Mouse0");
  });

  it("reassigns a binding at runtime and changes the resulting intent", () => {
    const input = new InputManager();

    // Default: KeyW → forward
    input.handleKeyDown("KeyW");
    expect(sample(input).move.y).toBe(1);
    input.handleKeyUp("KeyW");
    sample(input);

    // Rebind forward to KeyI without touching handler code.
    input.setBinding("forward", ["KeyI"]);

    input.handleKeyDown("KeyW");
    expect(sample(input).move.y).toBe(0); // old key no longer moves

    input.handleKeyUp("KeyW");
    input.handleKeyDown("KeyI");
    expect(sample(input).move.y).toBe(1); // new key does
  });

  it("accepts a custom initial binding map", () => {
    const custom: KeyBindingMap = {
      ...DEFAULT_BINDINGS,
      jump: ["KeyK"],
    };
    const input = new InputManager({ bindings: custom });
    input.handleKeyDown("Space");
    expect(sample(input).jump).toBe(false);
    input.handleKeyDown("KeyK");
    expect(sample(input).jump).toBe(true);
  });
});

describe("mouse look", () => {
  it("accumulates look deltas with configurable sensitivity", () => {
    const input = new InputManager({
      look: { sensitivity: 0.5 },
      requirePointerLockForLook: false,
    });

    input.handleMouseMove(10, -4);
    const intent = sample(input);
    expect(intent.look.x).toBeCloseTo(5);
    expect(intent.look.y).toBeCloseTo(-2);

    // Look is cleared after sample — not reapplied next frame.
    expect(sample(input).look).toEqual({ x: 0, y: 0 });
  });

  it("supports inverted Y", () => {
    const input = new InputManager({
      look: { sensitivity: 1, invertY: true },
      requirePointerLockForLook: false,
    });

    input.handleMouseMove(0, 10);
    expect(sample(input).look.y).toBeCloseTo(-10);

    input.setLookConfig({ invertY: false });
    input.handleMouseMove(0, 10);
    expect(sample(input).look.y).toBeCloseTo(10);
  });

  it("ignores look when pointer lock is required and not engaged", () => {
    const input = new InputManager({
      look: { sensitivity: 1 },
      requirePointerLockForLook: true,
    });

    input.handleMouseMove(100, 100);
    expect(sample(input).look).toEqual({ x: 0, y: 0 });

    input.handlePointerLockChange(true);
    input.handleMouseMove(10, 0);
    expect(sample(input).look.x).toBeCloseTo(10);
  });
});

describe("pointer lock and focus safety", () => {
  it("clears all held state when pointer lock is lost", () => {
    const input = new InputManager({ requirePointerLockForLook: true });
    input.handlePointerLockChange(true);

    input.handleKeyDown("KeyW");
    input.handleKeyDown("ShiftLeft");
    input.handleMouseDown(0);
    expect(sample(input).move.y).toBe(1);
    expect(sample(input).sprint).toBe(true);
    expect(sample(input).primary).toBe(true);

    // Simulate Escape / browser releasing pointer lock.
    input.handlePointerLockChange(false);

    const intent = sample(input);
    expect(intent.move).toEqual({ x: 0, y: 0 });
    expect(intent.sprint).toBe(false);
    expect(intent.primary).toBe(false);
    expect(intent.jump).toBe(false);
    expect(input.isPointerLocked()).toBe(false);
  });

  it("clears held state on handlePointerLockChange(false) even if never locked", () => {
    // Missed lock transition must not leave inputs stuck: clear is unconditional.
    const input = new InputManager();
    input.handleKeyDown("KeyW");
    input.handleKeyDown("ShiftLeft");
    input.handleMouseDown(0);
    expect(sample(input).move.y).toBe(1);
    expect(sample(input).sprint).toBe(true);
    expect(sample(input).primary).toBe(true);

    expect(input.isPointerLocked()).toBe(false);
    input.handlePointerLockChange(false);

    const intent = sample(input);
    expect(intent.move).toEqual({ x: 0, y: 0 });
    expect(intent.sprint).toBe(false);
    expect(intent.primary).toBe(false);
    expect(intent.justPressed.sprint).toBe(false);
  });

  it("clears all held state on window blur so the player never runs away", () => {
    const input = new InputManager();
    input.handleKeyDown("KeyW");
    input.handleKeyDown("KeyD");
    input.handleKeyDown("Space");
    input.handleMouseDown(0);

    let intent = sample(input);
    expect(intent.move).toEqual({ x: 1, y: 1 });
    expect(intent.jump).toBe(true);
    expect(intent.primary).toBe(true);

    input.handleBlur();

    intent = sample(input);
    expect(intent.move).toEqual({ x: 0, y: 0 });
    expect(intent.jump).toBe(false);
    expect(intent.primary).toBe(false);
    expect(intent.look).toEqual({ x: 0, y: 0 });
  });

  it("Escape calls exitPointerLock and clears held state", () => {
    let exitCalls = 0;
    let pointerLockElement: Element | null = null;
    const listeners = new Map<string, Set<EventListener>>();
    const add = (type: string, fn: EventListener) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    };
    const fire = (type: string, event: object = {}) => {
      for (const fn of listeners.get(type) ?? []) fn(event as Event);
    };

    const fakeCanvas = {
      requestPointerLock: () => {
        pointerLockElement = fakeCanvas as unknown as Element;
        fire("pointerlockchange");
      },
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(type, fn as EventListener);
      },
      removeEventListener: () => {},
    };

    const fakeDoc = {
      get pointerLockElement() {
        return pointerLockElement;
      },
      exitPointerLock: () => {
        exitCalls += 1;
        pointerLockElement = null;
        fire("pointerlockchange");
      },
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(type, fn as EventListener);
      },
      removeEventListener: () => {},
    };

    const fakeWin = {
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(`win:${type}`, fn as EventListener);
      },
      removeEventListener: () => {},
    };

    const input = new InputManager();
    input.attach(fakeCanvas, { document: fakeDoc, window: fakeWin });

    fire("click", { button: 0 });
    expect(input.isPointerLocked()).toBe(true);

    fire("win:keydown", { code: "KeyW", repeat: false });
    expect(sample(input).move.y).toBe(1);

    // Escape must request exitPointerLock (synthetic + browser path).
    fire("win:keydown", { code: "Escape", repeat: false });
    expect(exitCalls).toBeGreaterThanOrEqual(1);
    expect(input.isPointerLocked()).toBe(false);
    expect(sample(input).move.y).toBe(0);

    // Headless Escape path without attach still works via synthetic API.
    const solo = new InputManager({ requirePointerLockForLook: true });
    solo.handlePointerLockChange(true);
    solo.handleKeyDown("KeyW");
    expect(sample(solo).move.y).toBe(1);
    solo.handleKeyDown("Escape");
    expect(solo.isPointerLocked()).toBe(false);
    expect(sample(solo).move.y).toBe(0);

    input.detach();
  });
});

describe("per-frame sampling stability", () => {
  it("returns a stable intent when read twice in the same frame", () => {
    const input = new InputManager({
      look: { sensitivity: 1 },
      requirePointerLockForLook: false,
    });
    input.handleKeyDown("KeyW");
    input.handleMouseMove(3, 4);

    const a = input.sample();
    const b = input.getIntent();
    const c = input.getIntent();

    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(a.move).toEqual({ x: 0, y: 1 });
    expect(a.look).toEqual({ x: 3, y: 4 });
  });

  it("produces a new sample each frame without carrying look or pressed edges", () => {
    const input = new InputManager();
    input.handleKeyDown("Space");

    const frame1 = sample(input);
    expect(frame1.jump).toBe(true);
    expect(frame1.justPressed.jump).toBe(true);

    const frame2 = sample(input);
    expect(frame2.justPressed.jump).toBe(false);
    expect(frame2.jump).toBe(true);
    // Distinct snapshots across frames.
    expect(frame2).not.toBe(frame1);
  });
});

describe("attach pointer lock wiring (synthetic DOM)", () => {
  it("requests pointer lock on canvas click and tracks document mousemove", () => {
    const listeners = new Map<string, Set<EventListener>>();
    const add = (type: string, fn: EventListener) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    };
    const remove = (type: string, fn: EventListener) => {
      listeners.get(type)?.delete(fn);
    };
    const fire = (type: string, event: object) => {
      for (const fn of listeners.get(type) ?? []) fn(event as Event);
    };

    let pointerLockElement: Element | null = null;
    const fakeCanvas = {
      requestPointerLock: () => {
        pointerLockElement = fakeCanvas as unknown as Element;
        fire("pointerlockchange", {});
      },
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(type, fn as EventListener);
      },
      removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        remove(type, fn as EventListener);
      },
    };

    const fakeDoc = {
      get pointerLockElement() {
        return pointerLockElement;
      },
      exitPointerLock: () => {
        pointerLockElement = null;
        fire("pointerlockchange", {});
      },
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(type, fn as EventListener);
      },
      removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        remove(type, fn as EventListener);
      },
    };

    const fakeWin = {
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(`win:${type}`, fn as EventListener);
      },
      removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        remove(`win:${type}`, fn as EventListener);
      },
    };

    const input = new InputManager({ look: { sensitivity: 1 } });
    input.attach(fakeCanvas, { document: fakeDoc, window: fakeWin });

    // Canvas click → requestPointerLock (not mousedown alone)
    expect(listeners.has("click")).toBe(true);
    fire("click", { button: 0 });
    expect(input.isPointerLocked()).toBe(true);

    // Document-level mousemove drives look after lock
    expect(listeners.has("mousemove")).toBe(true);
    fire("mousemove", { movementX: 12, movementY: -3 });
    const lookIntent = sample(input);
    expect(lookIntent.look.x).toBeCloseTo(12);
    expect(lookIntent.look.y).toBeCloseTo(-3);

    // Keyboard via window
    fire("win:keydown", { code: "KeyW", repeat: false });
    expect(sample(input).move.y).toBe(1);

    // Primary still tracks via mousedown while locked
    fire("mousedown", { button: 0 });
    expect(sample(input).primary).toBe(true);

    // Escape-style unlock via exitPointerLock
    fakeDoc.exitPointerLock();
    expect(input.isPointerLocked()).toBe(false);
    expect(sample(input).move.y).toBe(0); // held state cleared
    expect(sample(input).primary).toBe(false);

    input.detach();
  });

  it("releases mouse buttons via document/window mouseup when release is outside canvas", () => {
    const listeners = new Map<string, Set<EventListener>>();
    const add = (type: string, fn: EventListener) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    };
    const fire = (type: string, event: object) => {
      for (const fn of listeners.get(type) ?? []) fn(event as Event);
    };

    const stub = {
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(`canvas:${type}`, fn as EventListener);
      },
      removeEventListener: () => {},
    };
    const fakeDoc = {
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(`doc:${type}`, fn as EventListener);
      },
      removeEventListener: () => {},
      pointerLockElement: null,
    };
    const fakeWin = {
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(`win:${type}`, fn as EventListener);
      },
      removeEventListener: () => {},
    };

    const input = new InputManager();
    input.attach(stub, { document: fakeDoc, window: fakeWin });

    // Document- and window-scoped mouseup must be wired (not only canvas).
    expect(listeners.has("doc:mouseup")).toBe(true);
    expect(listeners.has("win:mouseup")).toBe(true);

    fire("canvas:mousedown", { button: 0 });
    fire("canvas:mousedown", { button: 1 });
    expect(sample(input).primary).toBe(true);
    expect(sample(input).secondary).toBe(true);

    // Release outside canvas — only document/window receive mouseup.
    fire("doc:mouseup", { button: 0 });
    fire("win:mouseup", { button: 1 });
    const intent = sample(input);
    expect(intent.primary).toBe(false);
    expect(intent.secondary).toBe(false);

    input.detach();
  });
});

/** Build a standard-layout Gamepad stub for headless tests. */
function makePad(partial: {
  axes?: number[];
  buttonDown?: number[];
}): Gamepad {
  const buttons = Array.from({ length: 16 }, () => ({
    pressed: false,
    touched: false,
    value: 0,
  }));
  for (const i of partial.buttonDown ?? []) {
    buttons[i] = { pressed: true, touched: true, value: 1 };
  }
  return {
    axes: partial.axes ?? [0, 0, 0, 0],
    buttons,
    connected: true,
    id: "test-pad",
    index: 0,
    mapping: "standard",
    timestamp: 0,
    hapticActuators: [],
    vibrationActuator: null,
  } as unknown as Gamepad;
}

function attachWithPad(
  input: InputManager,
  getPad: () => Gamepad | null,
): { detach: () => void } {
  const fakeNavigator = {
    getGamepads(this: unknown) {
      if (this !== fakeNavigator) {
        throw new TypeError("Illegal invocation");
      }
      const p = getPad();
      return p ? [p] : [];
    },
  };
  const fakeWin = {
    addEventListener: () => {},
    removeEventListener: () => {},
    navigator: fakeNavigator,
  };
  const stub = {
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  input.attach(stub, {
    window: fakeWin,
    document: {
      addEventListener: () => {},
      removeEventListener: () => {},
      pointerLockElement: null,
    },
  });
  return { detach: () => input.detach() };
}

describe("gamepad (cheap path)", () => {
  it("maps left stick to move when no keyboard move is held", () => {
    const pad = makePad({ axes: [0.8, -0.9, 0, 0] });
    const input = new InputManager();
    const { detach } = attachWithPad(input, () => pad);

    const intent = sample(input);
    expect(intent.move.x).toBeCloseTo(0.8);
    expect(intent.move.y).toBeCloseTo(0.9);

    detach();
  });

  it("maps face button 0 to jump pressed/held", () => {
    const pad = makePad({ buttonDown: [0] });
    const input = new InputManager();
    const { detach } = attachWithPad(input, () => pad);

    const first = sample(input);
    expect(first.jump).toBe(true);
    expect(first.justPressed.jump).toBe(true);

    const second = sample(input);
    expect(second.jump).toBe(true);
    expect(second.justPressed.jump).toBe(false);

    detach();
  });

  it("clears gamepad-held actions when getGamepads throws", () => {
    const pad = makePad({ axes: [0.5, 0, 0, 0], buttonDown: [0] });
    let fail = false;
    const input = new InputManager();
    const fakeWin = {
      addEventListener: () => {},
      removeEventListener: () => {},
      navigator: {
        getGamepads: () => {
          if (fail) throw new Error("transient gamepad API failure");
          return [pad];
        },
      },
    };
    const stub = {
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    input.attach(stub, {
      window: fakeWin,
      document: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });

    const ok = sample(input);
    expect(ok.jump).toBe(true);
    expect(ok.move.x).toBeCloseTo(0.5);

    fail = true;
    const after = sample(input);
    expect(after.jump).toBe(false);
    expect(after.justPressed.jump).toBe(false);
    expect(after.move).toEqual({ x: 0, y: 0 });

    input.detach();
  });

  it("does not re-apply still-held gamepad input after blur until pad is idle", () => {
    // Reviewer finding #1: clearGamepadState was undone by the next sample().
    let pad = makePad({ axes: [0.7, -0.8, 0, 0], buttonDown: [0, 6] });
    const input = new InputManager();
    const { detach } = attachWithPad(input, () => pad);

    const before = sample(input);
    expect(before.move.x).toBeCloseTo(0.7);
    expect(before.move.y).toBeCloseTo(0.8);
    expect(before.jump).toBe(true);
    expect(before.primary).toBe(true);

    input.handleBlur();

    // Pad still reports held buttons/axes — must stay cleared.
    const afterBlur = sample(input);
    expect(afterBlur.move).toEqual({ x: 0, y: 0 });
    expect(afterBlur.jump).toBe(false);
    expect(afterBlur.primary).toBe(false);
    expect(afterBlur.justPressed.jump).toBe(false);

    // Still held next frame — still suppressed.
    expect(sample(input).move).toEqual({ x: 0, y: 0 });
    expect(sample(input).jump).toBe(false);

    // Pad returns to idle — re-arms suppression.
    pad = makePad({ axes: [0, 0, 0, 0] });
    expect(sample(input).jump).toBe(false);
    expect(sample(input).move).toEqual({ x: 0, y: 0 });

    // Fresh press after idle is accepted.
    pad = makePad({ buttonDown: [0] });
    const reengage = sample(input);
    expect(reengage.jump).toBe(true);
    expect(reengage.justPressed.jump).toBe(true);

    detach();
  });

  it("does not re-apply still-held gamepad input after pointer-lock loss", () => {
    let pad = makePad({ axes: [0.5, 0, 0, 0], buttonDown: [0] });
    const input = new InputManager({ requirePointerLockForLook: true });
    const { detach } = attachWithPad(input, () => pad);

    input.handlePointerLockChange(true);
    expect(sample(input).jump).toBe(true);
    expect(sample(input).move.x).toBeCloseTo(0.5);

    input.handlePointerLockChange(false);

    const after = sample(input);
    expect(after.jump).toBe(false);
    expect(after.move).toEqual({ x: 0, y: 0 });

    // Still held on pad — still suppressed.
    pad = makePad({ axes: [0.5, 0, 0, 0], buttonDown: [0] });
    expect(sample(input).jump).toBe(false);
    expect(sample(input).move).toEqual({ x: 0, y: 0 });

    detach();
  });

  it("does not let gamepad stick override cancelled opposing keyboard keys", () => {
    // Reviewer finding #2: W+S cancel must stay zero even if stick is pushed.
    const pad = makePad({ axes: [0.9, -0.9, 0, 0] });
    const input = new InputManager();
    const { detach } = attachWithPad(input, () => pad);

    input.handleKeyDown("KeyW");
    input.handleKeyDown("KeyS");
    expect(sample(input).move).toEqual({ x: 0, y: 0 });

    input.handleKeyDown("KeyA");
    input.handleKeyDown("KeyD");
    expect(sample(input).move).toEqual({ x: 0, y: 0 });

    // Releasing opposing pair restores keyboard axis; stick still ignored.
    input.handleKeyUp("KeyS");
    expect(sample(input).move).toEqual({ x: 0, y: 1 });

    // All keyboard move keys released → stick may drive move again.
    input.handleKeyUp("KeyW");
    input.handleKeyUp("KeyA");
    input.handleKeyUp("KeyD");
    const stickOnly = sample(input);
    expect(stickOnly.move.x).toBeCloseTo(0.9);
    expect(stickOnly.move.y).toBeCloseTo(0.9);

    detach();
  });
});

describe("detach pointer lock cleanup", () => {
  it("exits browser pointer lock and resets isPointerLocked so re-attach can lock", () => {
    // Reviewer finding #3: detach left pointerLocked true and skipped re-request.
    let exitCalls = 0;
    let pointerLockElement: Element | null = null;
    let lockRequestCalls = 0;
    const listeners = new Map<string, Set<EventListener>>();
    const add = (type: string, fn: EventListener) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    };
    const remove = (type: string, fn: EventListener) => {
      listeners.get(type)?.delete(fn);
    };
    const fire = (type: string, event: object = {}) => {
      for (const fn of listeners.get(type) ?? []) fn(event as Event);
    };

    const fakeCanvas = {
      requestPointerLock: () => {
        lockRequestCalls += 1;
        pointerLockElement = fakeCanvas as unknown as Element;
        fire("pointerlockchange");
      },
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(type, fn as EventListener);
      },
      removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        remove(type, fn as EventListener);
      },
    };

    const fakeDoc = {
      get pointerLockElement() {
        return pointerLockElement;
      },
      exitPointerLock: () => {
        exitCalls += 1;
        pointerLockElement = null;
        fire("pointerlockchange");
      },
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(type, fn as EventListener);
      },
      removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        remove(type, fn as EventListener);
      },
    };

    const fakeWin = {
      addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        add(`win:${type}`, fn as EventListener);
      },
      removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
        remove(`win:${type}`, fn as EventListener);
      },
    };

    const input = new InputManager();
    input.attach(fakeCanvas, { document: fakeDoc, window: fakeWin });

    fire("click", { button: 0 });
    expect(input.isPointerLocked()).toBe(true);
    expect(lockRequestCalls).toBe(1);

    fire("win:keydown", { code: "KeyW", repeat: false });
    expect(sample(input).move.y).toBe(1);

    input.detach();

    expect(exitCalls).toBeGreaterThanOrEqual(1);
    expect(input.isPointerLocked()).toBe(false);
    // Held state must also be gone after detach.
    expect(sample(input).move.y).toBe(0);

    // Re-attach and click must request lock again (not skip because flag stuck true).
    listeners.clear();
    input.attach(fakeCanvas, { document: fakeDoc, window: fakeWin });
    fire("click", { button: 0 });
    expect(lockRequestCalls).toBe(2);
    expect(input.isPointerLocked()).toBe(true);

    input.detach();
  });
});
