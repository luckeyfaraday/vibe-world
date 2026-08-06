/**
 * Device-agnostic input intents (docs/ARCHITECTURE.md §9).
 *
 * Raw keyboard/mouse/gamepad events never leave the input package.
 * Consumers (controller, camera, UI) read only `InputIntent`.
 */

/** 2D vector used for move axes and look deltas. */
export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

/**
 * Rising-edge flags for digital actions in one sample frame.
 * Level (held) state lives on the top-level booleans of `InputIntent`.
 * Mining uses the held booleans; one-shots use `justPressed` / `hotbar`.
 */
export interface JustPressed {
  readonly primary: boolean;
  readonly secondary: boolean;
  readonly jump: boolean;
  readonly sprint: boolean;
  readonly crouch: boolean;
  readonly interact: boolean;
  readonly inventory: boolean;
}

/**
 * One frame of player intent. The only surface the rest of the game may read.
 *
 * Matches docs/ARCHITECTURE.md §9:
 *   move, look, primary, secondary, jump, hotbar, …
 *
 * - `move` — local planar axes: x = strafe (−1 left … +1 right), y = forward
 *   (−1 back … +1 forward). Simultaneous opposing keys cancel to 0.
 * - `look` — yaw/pitch delta for this frame (already scaled by sensitivity /
 *   invert-Y). Cleared after each sample so it is not reapplied.
 * - Digital action booleans are **held** level this sample (mining holds).
 * - `justPressed` exposes the rising edge for every digital action.
 * - `hotbar` — slot 0–8 if a hotbar key was just pressed this frame, else null.
 */
export interface InputIntent {
  readonly move: Vec2;
  readonly look: Vec2;
  readonly primary: boolean;
  readonly secondary: boolean;
  readonly jump: boolean;
  readonly sprint: boolean;
  readonly crouch: boolean;
  readonly interact: boolean;
  readonly inventory: boolean;
  readonly hotbar: number | null;
  readonly justPressed: JustPressed;
}

/** Named actions that can be bound to keys / mouse buttons / gamepad. */
export type ActionId =
  | "forward"
  | "back"
  | "left"
  | "right"
  | "jump"
  | "sprint"
  | "crouch"
  | "primary"
  | "secondary"
  | "interact"
  | "inventory"
  | "hotbar0"
  | "hotbar1"
  | "hotbar2"
  | "hotbar3"
  | "hotbar4"
  | "hotbar5"
  | "hotbar6"
  | "hotbar7"
  | "hotbar8";

/**
 * Keyboard `KeyboardEvent.code` values and synthetic mouse codes
 * (`Mouse0` LMB, `Mouse1` RMB, `Mouse2` MMB).
 */
export type BindingCode = string;

/** Map from action id → one or more binding codes. First match wins for display. */
export type KeyBindingMap = Readonly<Record<ActionId, readonly BindingCode[]>>;

/** Mutable copy of a binding map used while rebinding. */
export type MutableKeyBindingMap = Record<ActionId, BindingCode[]>;

export interface LookConfig {
  /** Multiplier applied to raw mouse / stick deltas. Default 0.002. */
  sensitivity: number;
  /** When true, positive mouse dy looks up instead of down. */
  invertY: boolean;
}

export interface InputManagerOptions {
  /** Initial key/mouse bindings. Defaults to standard WASD FPS map. */
  bindings?: KeyBindingMap;
  /** Look sensitivity / invert. */
  look?: Partial<LookConfig>;
  /**
   * When false, mouse look is applied even without pointer lock
   * (useful for headless tests). Default true in attached mode, false in pure
   * synthetic construction without attach.
   */
  requirePointerLockForLook?: boolean;
}

/** Minimal document surface used for pointer lock and focus listeners. */
export interface DocumentLike {
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
  pointerLockElement?: Element | null;
  exitPointerLock?: () => void;
}

/** Minimal element surface for canvas click → pointer lock. */
export interface PointerLockTarget {
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
  requestPointerLock?: () => void;
}

/** Window-like surface for keyboard, blur, and optional gamepad. */
export interface WindowLike {
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
  navigator?: {
    getGamepads?: () => ReadonlyArray<Gamepad | null>;
  };
}
