import { ACTION_IDS, cloneBindings, setActionBinding } from "./bindings";
import type {
  ActionId,
  DocumentLike,
  InputIntent,
  InputManagerOptions,
  JustPressed,
  KeyBindingMap,
  LookConfig,
  MutableKeyBindingMap,
  PointerLockTarget,
  Vec2,
  WindowLike,
} from "./types";

const ZERO: Vec2 = Object.freeze({ x: 0, y: 0 });
const NO_EDGE: JustPressed = Object.freeze({
  primary: false,
  secondary: false,
  jump: false,
  sprint: false,
  crouch: false,
  interact: false,
  inventory: false,
});

function mouseCode(button: number): string {
  return `Mouse${button}`;
}

function emptyIntent(): InputIntent {
  return Object.freeze({
    move: ZERO,
    look: ZERO,
    primary: false,
    secondary: false,
    jump: false,
    sprint: false,
    crouch: false,
    interact: false,
    inventory: false,
    hotbar: null,
    justPressed: NO_EDGE,
  });
}

function firstConnected(pads: ReadonlyArray<Gamepad | null>): Gamepad | null {
  for (const p of pads) {
    if (p && p.connected) return p;
  }
  return null;
}

/**
 * Translates raw browser events into a stable per-frame `InputIntent`.
 *
 * Call `sample()` once per frame; `getIntent()` is then stable until the next
 * sample. Attach to a canvas for pointer lock + DOM events, or drive purely via
 * synthetic handlers for headless tests (no real browser required).
 */
export class InputManager {
  private bindings: MutableKeyBindingMap;
  private lookConfig: LookConfig;
  private requirePointerLockForLook: boolean;

  /** Codes currently held (keyboard codes + MouseN). */
  private readonly heldCodes = new Set<string>();

  /**
   * Action-level rising edges since the last sample.
   * Set when an action transitions false→true (not when a second binding for an
   * already-held action goes down). Survives a same-frame press-and-release so
   * the edge is still visible at sample time.
   */
  private readonly actionPressed = new Set<ActionId>();

  /** Gamepad-driven action levels (merged into digital sampling). */
  private readonly gamepadHeld = new Set<ActionId>();
  private gamepadMoveX = 0;
  private gamepadMoveY = 0;

  /**
   * After blur / pointer-lock loss / detach, ignore gamepad until the pad is
   * fully idle. Without this, the next sample() would re-poll still-held
   * buttons/axes and resume movement without a new press.
   */
  private gamepadSuppressed = false;

  private lookAccumX = 0;
  private lookAccumY = 0;
  private pointerLocked = false;

  private intent: InputIntent = emptyIntent();
  private sampled = false;

  private attached = false;
  private canvas: PointerLockTarget | null = null;
  private doc: DocumentLike | null = null;
  private win: WindowLike | null = null;

  private readonly onKeyDown = (event: Event): void => {
    const e = event as KeyboardEvent;
    if (e.code === "Tab") e.preventDefault?.();
    if (e.code === "Escape") {
      this.releasePointerLock();
      return;
    }
    if (e.repeat) return;
    this.handleCodeDown(e.code);
  };

  private readonly onKeyUp = (event: Event): void => {
    const e = event as KeyboardEvent;
    if (e.code === "Escape") return;
    this.handleCodeUp(e.code);
  };

  /** Pointer lock engages on canvas click (ARCHITECTURE acceptance). */
  private readonly onClick = (event: Event): void => {
    const e = event as MouseEvent;
    // Only left-click engages lock; other buttons still flow via mousedown.
    if (e.button !== 0 && e.button !== undefined) return;
    if (this.pointerLocked) return;
    if (!this.canvas?.requestPointerLock) return;
    try {
      this.canvas.requestPointerLock();
    } catch {
      // Pointer lock may be blocked (non-secure context, permissions, etc.).
    }
  };

  private readonly onMouseDown = (event: Event): void => {
    const e = event as MouseEvent;
    this.handleCodeDown(mouseCode(e.button));
  };

  private readonly onMouseUp = (event: Event): void => {
    const e = event as MouseEvent;
    this.handleCodeUp(mouseCode(e.button));
  };

  /**
   * Document-level mousemove: after pointer lock, browsers dispatch movement
   * on the document, not only the canvas element.
   */
  private readonly onMouseMove = (event: Event): void => {
    const e = event as MouseEvent;
    if (this.requirePointerLockForLook && !this.pointerLocked) return;
    this.accumulateLook(e.movementX ?? 0, e.movementY ?? 0);
  };

  private readonly onPointerLockChange = (): void => {
    if (!this.doc) return;
    const el = this.doc.pointerLockElement ?? null;
    const locked =
      el != null &&
      (this.canvas == null || el === (this.canvas as unknown as Element));
    this.handlePointerLockChange(Boolean(locked));
  };

  private readonly onBlur = (): void => {
    this.handleBlur();
  };

  private readonly onVisibility = (): void => {
    // Treat hidden tab like blur so held keys cannot stick.
    this.handleBlur();
  };

  private readonly onContextMenu = (event: Event): void => {
    event.preventDefault?.();
  };

  constructor(options: InputManagerOptions = {}) {
    this.bindings = cloneBindings(options.bindings);
    this.lookConfig = {
      sensitivity: options.look?.sensitivity ?? 0.002,
      invertY: options.look?.invertY ?? false,
    };
    // Pure synthetic usage does not require pointer lock for look.
    this.requirePointerLockForLook = options.requirePointerLockForLook ?? false;
  }

  /**
   * Wire real DOM listeners. Pointer lock engages on canvas click and releases
   * on Escape (via `exitPointerLock`) or when the browser fires pointerlockchange.
   */
  attach(
    canvas: PointerLockTarget,
    options: { document?: DocumentLike; window?: WindowLike } = {},
  ): void {
    if (this.attached) this.detach();

    this.canvas = canvas;
    this.doc =
      options.document ?? (typeof document !== "undefined" ? document : null);
    this.win =
      options.window ?? (typeof window !== "undefined" ? window : null);

    // Prefer pointer lock for look once attached to a real surface.
    this.requirePointerLockForLook = true;

    this.win?.addEventListener("keydown", this.onKeyDown);
    this.win?.addEventListener("keyup", this.onKeyUp);
    this.win?.addEventListener("blur", this.onBlur);

    canvas.addEventListener("click", this.onClick);
    canvas.addEventListener("mousedown", this.onMouseDown);
    // mouseup on canvas alone leaves Mouse0/Mouse1 stuck if the button is
    // released outside the element (esp. when pointer lock fails). Document
    // (and window as fallback) captures releases anywhere.
    canvas.addEventListener("mouseup", this.onMouseUp);
    this.doc?.addEventListener("mouseup", this.onMouseUp);
    this.win?.addEventListener("mouseup", this.onMouseUp);
    canvas.addEventListener("contextmenu", this.onContextMenu);

    // Document-level movement so mouse look works after pointer lock engages.
    this.doc?.addEventListener("mousemove", this.onMouseMove);
    this.doc?.addEventListener("pointerlockchange", this.onPointerLockChange);
    this.doc?.addEventListener("visibilitychange", this.onVisibility);

    this.attached = true;
  }

  detach(): void {
    if (!this.attached) return;

    this.win?.removeEventListener("keydown", this.onKeyDown);
    this.win?.removeEventListener("keyup", this.onKeyUp);
    this.win?.removeEventListener("blur", this.onBlur);
    this.win?.removeEventListener("mouseup", this.onMouseUp);

    this.canvas?.removeEventListener("click", this.onClick);
    this.canvas?.removeEventListener("mousedown", this.onMouseDown);
    this.canvas?.removeEventListener("mouseup", this.onMouseUp);
    this.canvas?.removeEventListener("contextmenu", this.onContextMenu);

    this.doc?.removeEventListener("mouseup", this.onMouseUp);
    this.doc?.removeEventListener("mousemove", this.onMouseMove);
    this.doc?.removeEventListener("pointerlockchange", this.onPointerLockChange);
    this.doc?.removeEventListener("visibilitychange", this.onVisibility);

    // Exit browser pointer lock while we still hold the document ref.
    // Leaving pointerLocked true would make a later attach skip requesting lock.
    if (this.doc?.exitPointerLock) {
      try {
        this.doc.exitPointerLock();
      } catch {
        // Some environments reject exitPointerLock outside a lock session.
      }
    }
    this.pointerLocked = false;

    this.canvas = null;
    this.doc = null;
    this.win = null;
    this.attached = false;
    this.clearHeldState();
  }

  /** Current binding map (copy). Safe to inspect; mutate via `setBinding`. */
  getBindings(): KeyBindingMap {
    return cloneBindings(this.bindings);
  }

  /**
   * Reassign an action at runtime. Handler code is unchanged — only the data
   * map is rewritten. Subsequent events use the new mapping.
   */
  setBinding(action: ActionId, codes: readonly string[]): void {
    setActionBinding(this.bindings, action, codes);
  }

  setLookConfig(partial: Partial<LookConfig>): void {
    if (partial.sensitivity !== undefined) {
      this.lookConfig.sensitivity = partial.sensitivity;
    }
    if (partial.invertY !== undefined) {
      this.lookConfig.invertY = partial.invertY;
    }
  }

  getLookConfig(): Readonly<LookConfig> {
    return { ...this.lookConfig };
  }

  isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  // ── Synthetic / headless API ───────────────────────────────────────────

  handleKeyDown(code: string): void {
    if (code === "Escape") {
      this.releasePointerLock();
      return;
    }
    this.handleCodeDown(code);
  }

  handleKeyUp(code: string): void {
    if (code === "Escape") return;
    this.handleCodeUp(code);
  }

  handleMouseDown(button: number): void {
    this.handleCodeDown(mouseCode(button));
  }

  handleMouseUp(button: number): void {
    this.handleCodeUp(mouseCode(button));
  }

  handleMouseMove(dx: number, dy: number): void {
    if (this.requirePointerLockForLook && !this.pointerLocked) return;
    this.accumulateLook(dx, dy);
  }

  /**
   * Update pointer-lock flag. Losing lock (or observing `false` after a missed
   * transition) clears held and pressed state so inputs cannot stick.
   */
  handlePointerLockChange(locked: boolean): void {
    this.pointerLocked = locked;
    if (!locked) {
      this.clearHeldState();
    }
  }

  /** Window blur / tab hide — clear all held keys and look accumulation. */
  handleBlur(): void {
    this.clearHeldState();
  }

  /**
   * Release pointer lock (Escape path). Calls `document.exitPointerLock` when
   * available; always clears lock flag + held state for synthetic/headless use.
   */
  releasePointerLock(): void {
    if (this.doc?.exitPointerLock) {
      try {
        this.doc.exitPointerLock();
      } catch {
        // Some environments reject exitPointerLock outside a lock session.
      }
    }
    // Always apply unlock semantics so synthetic paths (and a stuck lock flag)
    // clear held state even when the browser API is a no-op.
    this.handlePointerLockChange(false);
  }

  // ── Frame sampling ─────────────────────────────────────────────────────

  /**
   * Build the intent for this frame from accumulated raw state.
   * Call once per frame. Subsequent `getIntent()` calls return the same
   * snapshot until the next `sample()`.
   */
  sample(): InputIntent {
    this.pollGamepad();

    const move = this.computeMove();
    const look = this.computeLook();

    const primary = this.isActionHeld("primary");
    const secondary = this.isActionHeld("secondary");
    const jump = this.isActionHeld("jump");
    const sprint = this.isActionHeld("sprint");
    const crouch = this.isActionHeld("crouch");
    const interact = this.isActionHeld("interact");
    const inventory = this.isActionHeld("inventory");

    // Edges are independent of current held level: a press-and-release between
    // samples still surfaces justPressed; a second binding while already held
    // does not (action-level false→true only — see noteActionEdge).
    const justPressed: JustPressed = Object.freeze({
      primary: this.isActionPressed("primary"),
      secondary: this.isActionPressed("secondary"),
      jump: this.isActionPressed("jump"),
      sprint: this.isActionPressed("sprint"),
      crouch: this.isActionPressed("crouch"),
      interact: this.isActionPressed("interact"),
      inventory: this.isActionPressed("inventory"),
    });

    this.intent = Object.freeze({
      move: Object.freeze(move),
      look: Object.freeze(look),
      primary,
      secondary,
      jump,
      sprint,
      crouch,
      interact,
      inventory,
      hotbar: this.sampleHotbar(),
      justPressed,
    });

    // Edges are consumed for this sample; held codes remain.
    this.actionPressed.clear();
    this.lookAccumX = 0;
    this.lookAccumY = 0;
    // Gamepad analog move is re-polled each sample; clear override after use.
    this.gamepadMoveX = 0;
    this.gamepadMoveY = 0;

    this.sampled = true;
    return this.intent;
  }

  /**
   * Last sampled intent. Stable when read twice in the same frame.
   * If `sample()` has never been called, returns an empty (idle) intent.
   */
  getIntent(): InputIntent {
    if (!this.sampled) return emptyIntent();
    return this.intent;
  }

  // ── Internals ──────────────────────────────────────────────────────────

  private handleCodeDown(code: string): void {
    if (this.heldCodes.has(code)) return;
    // Record action-level edges before adding the code so isActionHeld reflects
    // prior state (ShiftRight while ShiftLeft held → no new sprint edge).
    for (const action of ACTION_IDS) {
      const codes = this.bindings[action];
      if (!codes || !codes.includes(code)) continue;
      this.noteActionEdge(action);
    }
    this.heldCodes.add(code);
  }

  private handleCodeUp(code: string): void {
    this.heldCodes.delete(code);
  }

  /**
   * Mark a rising edge only when the action is not already active from any
   * source (keyboard codes or gamepad).
   */
  private noteActionEdge(action: ActionId): void {
    if (!this.isActionHeld(action)) {
      this.actionPressed.add(action);
    }
  }

  private accumulateLook(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.lookAccumX += dx;
    this.lookAccumY += dy;
  }

  private clearHeldState(): void {
    this.heldCodes.clear();
    this.actionPressed.clear();
    this.clearGamepadState();
    // Suppress gamepad until the pad goes fully idle so pollGamepad cannot
    // immediately re-apply still-held buttons/axes after blur or lock loss.
    this.gamepadSuppressed = true;
    this.lookAccumX = 0;
    this.lookAccumY = 0;
  }

  private clearGamepadState(): void {
    this.gamepadHeld.clear();
    this.gamepadMoveX = 0;
    this.gamepadMoveY = 0;
  }

  /** True if any keyboard/mouse binding for the action is currently held. */
  private isKeyboardActionHeld(action: ActionId): boolean {
    const codes = this.bindings[action];
    if (!codes) return false;
    for (const code of codes) {
      if (this.heldCodes.has(code)) return true;
    }
    return false;
  }

  private isActionHeld(action: ActionId): boolean {
    if (this.gamepadHeld.has(action)) return true;
    return this.isKeyboardActionHeld(action);
  }

  private isActionPressed(action: ActionId): boolean {
    return this.actionPressed.has(action);
  }

  private sampleHotbar(): number | null {
    // Lowest slot wins if multiple fire in one frame (deterministic).
    for (let slot = 0; slot <= 8; slot++) {
      const action = `hotbar${slot}` as ActionId;
      if (this.isActionPressed(action)) return slot;
    }
    return null;
  }

  /**
   * Opposing keys cancel to 0. Axes are −1, 0, or +1 from keys.
   *
   * Keyboard move bindings take priority whenever *any* of them are held —
   * including when opposing keys cancel to zero. Gamepad stick must not
   * override a deliberate W+S / A+D cancel (reviewer finding #2).
   */
  private computeMove(): { x: number; y: number } {
    const keyForward = this.isKeyboardActionHeld("forward");
    const keyBack = this.isKeyboardActionHeld("back");
    const keyLeft = this.isKeyboardActionHeld("left");
    const keyRight = this.isKeyboardActionHeld("right");
    const keyboardActive = keyForward || keyBack || keyLeft || keyRight;

    if (keyboardActive) {
      let x = 0;
      let y = 0;
      if (keyRight) x += 1;
      if (keyLeft) x -= 1;
      if (keyForward) y += 1;
      if (keyBack) y -= 1;
      return { x, y };
    }

    // No keyboard move keys: allow gamepad stick (or gamepad face move if any).
    // Digital gamepad move is not used; stick only.
    return { x: this.gamepadMoveX, y: this.gamepadMoveY };
  }

  private computeLook(): { x: number; y: number } {
    const s = this.lookConfig.sensitivity;
    const x = this.lookAccumX * s;
    const y = this.lookAccumY * s * (this.lookConfig.invertY ? -1 : 1);
    return { x, y };
  }

  private static readonly GAMEPAD_DEADZONE = 0.2;

  /** True when sticks are at rest and all buttons are released. */
  private isGamepadIdle(pad: Gamepad): boolean {
    const dead = InputManager.GAMEPAD_DEADZONE;
    for (let i = 0; i < 4; i++) {
      if (Math.abs(pad.axes[i] ?? 0) >= dead) return false;
    }
    for (const btn of pad.buttons) {
      if (btn && (btn.pressed || btn.value > 0.5)) return false;
    }
    return true;
  }

  /**
   * Optional gamepad poll. Left stick → move, right stick → look, face buttons
   * → jump/crouch/interact/inventory, LT/RT → primary/secondary, LB → sprint.
   * Transient API failures clear gamepad-driven state so actions cannot stick.
   *
   * When `gamepadSuppressed` (after blur / lock loss / detach), output stays
   * cleared until the pad is fully idle, then suppression lifts so a new press
   * can register (reviewer finding #1).
   */
  private pollGamepad(): void {
    const nav = this.win?.navigator ?? (typeof navigator !== "undefined" ? navigator : undefined);
    const raw = nav?.getGamepads;
    if (typeof raw !== "function") return;

    // Native Navigator#getGamepads requires the correct `this` binding.
    let getGamepads: () => ReadonlyArray<Gamepad | null>;
    try {
      getGamepads = raw.bind(nav) as () => ReadonlyArray<Gamepad | null>;
    } catch {
      this.clearGamepadState();
      return;
    }

    let pads: ReadonlyArray<Gamepad | null>;
    try {
      pads = getGamepads();
    } catch {
      this.clearGamepadState();
      return;
    }

    const pad = firstConnected(pads);
    if (!pad) {
      this.clearGamepadState();
      // No pad connected — safe to lift suppression for the next connection.
      this.gamepadSuppressed = false;
      return;
    }

    if (this.gamepadSuppressed) {
      if (!this.isGamepadIdle(pad)) {
        // Still held from before blur/lock loss — keep cleared, do not re-apply.
        this.clearGamepadState();
        return;
      }
      // Pad fully released; re-arm. Fall through so a fresh press this sample works.
      this.gamepadSuppressed = false;
    }

    const DEAD = InputManager.GAMEPAD_DEADZONE;
    const stick = (v: number): number => (Math.abs(v) < DEAD ? 0 : v);

    const lx = stick(pad.axes[0] ?? 0);
    const ly = stick(pad.axes[1] ?? 0);
    const rx = stick(pad.axes[2] ?? 0);
    const ry = stick(pad.axes[3] ?? 0);

    // Normalize -0 from stick math so deep equality with {x:0,y:0} holds.
    this.gamepadMoveX = lx || 0;
    this.gamepadMoveY = (-ly) || 0; // stick up is negative axis y → forward

    if (rx !== 0 || ry !== 0) {
      const STICK_LOOK = 40;
      this.lookAccumX += rx * STICK_LOOK;
      this.lookAccumY += ry * STICK_LOOK;
    }

    // Standard mapping: 0 A, 1 B, 2 X, 3 Y, 4 LB, 6 LT, 7 RT
    this.syncGamepadButton(pad, 0, "jump");
    this.syncGamepadButton(pad, 1, "crouch");
    this.syncGamepadButton(pad, 2, "interact");
    this.syncGamepadButton(pad, 3, "inventory");
    this.syncGamepadButton(pad, 4, "sprint");
    this.syncGamepadButton(pad, 6, "primary");
    this.syncGamepadButton(pad, 7, "secondary");
  }

  private syncGamepadButton(pad: Gamepad, index: number, action: ActionId): void {
    const btn = pad.buttons[index];
    const down = Boolean(btn && (btn.pressed || btn.value > 0.5));
    if (down) {
      if (!this.gamepadHeld.has(action)) {
        // Edge only when the action is not already active (e.g. keyboard).
        this.noteActionEdge(action);
        this.gamepadHeld.add(action);
      }
    } else {
      this.gamepadHeld.delete(action);
    }
  }
}
