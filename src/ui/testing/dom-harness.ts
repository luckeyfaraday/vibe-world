/**
 * A DOM small enough to test this folder against, and nothing more.
 *
 * The tests run under Vitest's `node` environment because the project has no
 * DOM-environment dependency and adding one is out of scope for the UI work.
 * Rather than test around that — asserting on pure reducers and calling the
 * pointer behaviour "unverified" — this stands up the handful of DOM features
 * `src/ui` actually uses: elements, attributes, `dataset`, `style`, bubbling
 * events, focus, and a hit test whose geometry the test supplies.
 *
 * It is deliberately literal: no layout engine, no CSS, no cascade. Rects come
 * from `layout()`, and `elementFromPoint` returns the deepest laid-out element
 * containing the point. That is enough to drive a drag from one slot to
 * another, and honest about what it is not measuring.
 *
 * Nothing in the shipped UI imports this file.
 */

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const EMPTY_BOX: Box = { x: 0, y: 0, width: 0, height: 0 };

type Listener = (ev: SynthEvent) => void;

/** An event object with whatever extra fields the test wants on it. */
export class SynthEvent {
  [key: string]: unknown;

  type: string;
  bubbles: boolean;
  defaultPrevented = false;
  cancelBubble = false;
  target: unknown = null;
  currentTarget: unknown = null;

  constructor(type: string, props: Record<string, unknown> = {}) {
    this.type = type;
    this.bubbles = props["bubbles"] !== false;
    Object.assign(this, props);
  }

  preventDefault(): void {
    this.defaultPrevented = true;
  }

  stopPropagation(): void {
    this.cancelBubble = true;
  }
}

/** A style object: named properties plus `setProperty` for custom ones. */
export class FakeStyle {
  [key: string]: string | ((name: string, value: string) => void);

  setProperty(name: string, value: string): void {
    this[name] = value;
  }
}

/** Listener bookkeeping shared by elements, the document and the window. */
class EventTargetBase {
  readonly listeners = new Map<string, Listener[]>();

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type);
    if (list) list.push(fn);
    else this.listeners.set(type, [fn]);
  }

  removeEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }

  fire(ev: SynthEvent, on: unknown): void {
    const list = this.listeners.get(ev.type);
    if (!list) return;
    ev.currentTarget = on;
    for (const fn of [...list]) fn(ev);
  }
}

export class FakeElement extends EventTargetBase {
  readonly tagName: string;
  readonly childNodes: (FakeElement | string)[] = [];
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string | undefined> = {};
  readonly style = new FakeStyle();

  parentNode: FakeElement | null = null;
  className = "";
  hidden = false;
  tabIndex: number;
  src = "";
  alt = "";
  type = "";
  /** Set by `layout()`; drives rects, offset sizes and hit testing. */
  box: Box = EMPTY_BOX;

  constructor(tagName: string) {
    super();
    this.tagName = tagName.toUpperCase();
    // Matches the browser: buttons are focusable, plain containers are not.
    this.tabIndex = this.tagName === "BUTTON" ? 0 : -1;
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((n): n is FakeElement => typeof n !== "string");
  }

  get childElementCount(): number {
    return this.children.length;
  }

  get firstElementChild(): FakeElement | null {
    return this.children[0] ?? null;
  }

  get textContent(): string {
    return this.childNodes.map((n) => (typeof n === "string" ? n : n.textContent)).join("");
  }

  set textContent(value: string) {
    this.#detachAll();
    if (value !== "") this.childNodes.push(value);
  }

  get offsetWidth(): number {
    return this.box.width;
  }

  get offsetHeight(): number {
    return this.box.height;
  }

  append(...nodes: (FakeElement | string)[]): void {
    for (const node of nodes) {
      if (typeof node === "string") {
        this.childNodes.push(node);
        continue;
      }
      node.remove();
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }

  replaceChildren(...nodes: (FakeElement | string)[]): void {
    this.#detachAll();
    this.append(...nodes);
  }

  remove(): void {
    const parent = this.parentNode;
    if (!parent) return;
    const i = parent.childNodes.indexOf(this);
    if (i >= 0) parent.childNodes.splice(i, 1);
    this.parentNode = null;
  }

  contains(node: FakeElement | null): boolean {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }

  getAttribute(name: string): string | null {
    if (name === "class") return this.className;
    if (name.startsWith("data-")) return this.dataset[camel(name.slice(5))] ?? null;
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    if (name === "class") this.className = value;
    else if (name.startsWith("data-")) this.dataset[camel(name.slice(5))] = value;
    else this.attributes.set(name, value);
  }

  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement): void => {
      for (const child of node.children) {
        if (matches(child, selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  closest(selector: string): FakeElement | null {
    for (let n: FakeElement | null = this; n; n = n.parentNode) {
      if (matches(n, selector)) return n;
    }
    return null;
  }

  getBoundingClientRect(): Box & { top: number; left: number; right: number; bottom: number } {
    const b = this.box;
    return {
      ...b,
      top: b.y,
      left: b.x,
      right: b.x + b.width,
      bottom: b.y + b.height,
    };
  }

  focus(): void {
    const env = current();
    const previous = env.document.activeElement;
    if (previous === this) return;
    env.document.activeElement = this;
    previous?.dispatchEvent(new SynthEvent("blur", { bubbles: false }));
    this.dispatchEvent(new SynthEvent("focus", { bubbles: false }));
  }

  blur(): void {
    const env = current();
    if (env.document.activeElement !== this) return;
    env.document.activeElement = null;
    this.dispatchEvent(new SynthEvent("blur", { bubbles: false }));
  }

  /** Bubbles up the tree, then to the document and the window, like the real thing. */
  dispatchEvent(ev: SynthEvent): boolean {
    ev.target ??= this;
    let node: FakeElement | null = this;
    while (node) {
      node.fire(ev, node);
      if (!ev.bubbles || ev.cancelBubble) return !ev.defaultPrevented;
      node = node.parentNode;
    }
    const env = ENV;
    if (env && !ev.cancelBubble) {
      env.document.fire(ev, env.document);
      if (!ev.cancelBubble) env.window.fire(ev, env.window);
    }
    return !ev.defaultPrevented;
  }

  #detachAll(): void {
    for (const child of this.children) child.parentNode = null;
    this.childNodes.length = 0;
  }
}

export class FakeDocument extends EventTargetBase {
  readonly body = new FakeElement("body");
  readonly documentElement = new FakeElement("html");
  activeElement: FakeElement | null = null;

  createElement(tag: string): FakeElement {
    return new FakeElement(tag);
  }

  createElementNS(_namespace: string, tag: string): FakeElement {
    return new FakeElement(tag);
  }

  querySelector(selector: string): FakeElement | null {
    return matches(this.body, selector) ? this.body : this.body.querySelector(selector);
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.body.querySelectorAll(selector);
  }

  /** Deepest laid-out, unhidden element containing the point. */
  elementFromPoint(x: number, y: number): FakeElement | null {
    let hit: FakeElement | null = null;
    let depth = -1;
    const visit = (node: FakeElement, level: number): void => {
      if (node.hidden) return;
      const b = node.box;
      const inside =
        b.width > 0 && b.height > 0 && x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
      if (inside && level > depth) {
        hit = node;
        depth = level;
      }
      for (const child of node.children) visit(child, level + 1);
    };
    visit(this.body, 0);
    return hit;
  }

  dispatchEvent(ev: SynthEvent): boolean {
    ev.target ??= this;
    this.fire(ev, this);
    const env = ENV;
    if (env && ev.bubbles && !ev.cancelBubble) env.window.fire(ev, env.window);
    return !ev.defaultPrevented;
  }
}

export class FakeWindow extends EventTargetBase {
  innerWidth = 1600;
  innerHeight = 900;

  dispatchEvent(ev: SynthEvent): boolean {
    ev.target ??= this;
    this.fire(ev, this);
    return !ev.defaultPrevented;
  }
}

export interface FakeEnv {
  readonly document: FakeDocument;
  readonly window: FakeWindow;
}

let ENV: FakeEnv | null = null;

function current(): FakeEnv {
  if (!ENV) throw new Error("installDom() has not been called");
  return ENV;
}

/**
 * Point the globals at a fresh fake DOM. Call it in `beforeEach`.
 *
 * `Element` and `HTMLElement` are installed too, because `instanceof` checks in
 * `slot-grid.ts` and `screen.ts` are how the real code narrows a hit or a
 * focus target.
 */
export function installDom(): FakeEnv {
  const env: FakeEnv = { document: new FakeDocument(), window: new FakeWindow() };
  ENV = env;
  Object.assign(globalThis, {
    document: env.document,
    window: env.window,
    Element: FakeElement,
    HTMLElement: FakeElement,
    HTMLImageElement: FakeElement,
  });
  return env;
}

export function uninstallDom(): void {
  ENV = null;
}

/** Give a node (and optionally its box) a position, so it can be hit-tested. */
export function layout(node: unknown, box: Box): void {
  asFake(node).box = box;
}

/** Lay a run of cells out left to right, the way a slot row really sits. */
export function layoutRow(nodes: readonly unknown[], x: number, y: number, size: number): void {
  nodes.forEach((node, i) => layout(node, { x: x + i * size, y, width: size, height: size }));
}

export const asFake = (node: unknown): FakeElement => node as unknown as FakeElement;

/** A node's inline style as plain strings, for assertions. */
export const styleOf = (node: unknown): Record<string, string> =>
  asFake(node).style as unknown as Record<string, string>;

/** Dispatch a pointer event at a node. Coordinates default to its centre. */
export function pointer(
  node: unknown,
  type: string,
  props: Record<string, unknown> = {},
): SynthEvent {
  const el = asFake(node);
  const b = el.box;
  const ev = new SynthEvent(type, {
    button: 0,
    shiftKey: false,
    clientX: b.x + b.width / 2,
    clientY: b.y + b.height / 2,
    ...props,
  });
  el.dispatchEvent(ev);
  return ev;
}

/** Dispatch a window-level pointer event — a move or a release mid-gesture. */
export function windowPointer(type: string, x: number, y: number): SynthEvent {
  const ev = new SynthEvent(type, { clientX: x, clientY: y, button: 0 });
  current().window.dispatchEvent(ev);
  return ev;
}

/** Dispatch a keydown from a node (or the body, which bubbles to the window). */
export function keydown(key: string, props: Record<string, unknown> = {}, from?: unknown): SynthEvent {
  const env = current();
  const target = from ? asFake(from) : (env.document.activeElement ?? env.document.body);
  const ev = new SynthEvent("keydown", { key, shiftKey: false, repeat: false, ...props });
  target.dispatchEvent(ev);
  return ev;
}

const camel = (name: string): string => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

const classesOf = (node: FakeElement): string[] => node.className.split(/\s+/).filter(Boolean);

/** Supports the selector shapes this folder uses: tag, `.class`, `#id`, `[attr=…]`. */
function matches(node: FakeElement, selector: string): boolean {
  return selector
    .split(",")
    .some((group) => matchesCompound(node, group.trim()));
}

function matchesCompound(node: FakeElement, selector: string): boolean {
  const tokens = selector.match(/\[[^\]]*\]|[.#]?[^.#[\]]+/g);
  if (!tokens) return false;
  for (const token of tokens) {
    if (token.startsWith(".")) {
      if (!classesOf(node).includes(token.slice(1))) return false;
    } else if (token.startsWith("#")) {
      if (node.getAttribute("id") !== token.slice(1)) return false;
    } else if (token.startsWith("[")) {
      const inner = token.slice(1, -1);
      const eq = inner.indexOf("=");
      if (eq < 0) {
        if (!node.hasAttribute(inner)) return false;
      } else if (node.getAttribute(inner.slice(0, eq)) !== unquote(inner.slice(eq + 1))) {
        return false;
      }
    } else if (node.tagName !== token.toUpperCase()) {
      return false;
    }
  }
  return true;
}

const unquote = (value: string): string => value.replace(/^["']|["']$/g, "");
