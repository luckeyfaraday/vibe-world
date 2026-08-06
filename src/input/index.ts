/**
 * Input package — raw events → device-agnostic InputIntent.
 * See docs/ARCHITECTURE.md §9.
 */

export type {
  ActionId,
  BindingCode,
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

export {
  ACTION_IDS,
  DEFAULT_BINDINGS,
  buildCodeToActions,
  cloneBindings,
  hotbarAction,
  hotbarSlot,
  isActionId,
  setActionBinding,
} from "./bindings";

export { InputManager } from "./InputManager";
