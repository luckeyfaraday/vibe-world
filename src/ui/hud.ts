/**
 * The HUD — the five elements from the spec sheet, plus loot toasts, a
 * crosshair and a block-break meter.
 *
 * Pure presentation. It owns no game state: it takes a `HudState` snapshot and
 * renders it, which keeps the sim/render boundary intact (docs/ARCHITECTURE.md
 * §0) and means the whole HUD can be exercised headlessly with mock data —
 * which is exactly how it is being designed before the sim exists.
 */
import "./tokens.css";
import "./hud.css";
import { iconFor } from "./icons";

export interface HotbarSlot {
  readonly itemId: string;
  readonly count: number;
  /** 0–1, or null for items that do not wear out. */
  readonly durability: number | null;
}

export interface QuestObjective {
  readonly text: string;
  readonly done: boolean;
}

export interface HudState {
  readonly hp: { readonly current: number; readonly max: number };
  readonly stamina: { readonly current: number; readonly max: number };
  readonly food: { readonly current: number; readonly max: number };
  readonly level: number;
  readonly xp: { readonly current: number; readonly next: number };
  readonly quest: { readonly title: string; readonly objectives: readonly QuestObjective[] } | null;
  /** Nine slots; a null entry renders an empty slot. */
  readonly hotbar: readonly (HotbarSlot | null)[];
  readonly selectedSlot: number;
  /** Compass heading in radians, 0 = north. */
  readonly heading: number;
  readonly quick: readonly (readonly [label: string, value: string])[];
  /** 0–1 while mining, null when not. */
  readonly breakProgress: number | null;
}

export interface Toast {
  readonly itemId: string;
  readonly label: string;
  readonly count: number;
}

const HOTBAR_SLOTS = 9;
const TOAST_MS = 3200;
const MAX_TOASTS = 5;

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
};

const pct = (current: number, max: number): string =>
  `${Math.max(0, Math.min(1, max > 0 ? current / max : 0)) * 100}%`;

/** Builds the HUD DOM once and mutates it in place; no re-render churn. */
export class Hud {
  readonly root: HTMLElement;

  #hpFill!: HTMLElement;
  #hpLabel!: HTMLElement;
  #staminaFill!: HTMLElement;
  #foodFill!: HTMLElement;
  #xpFill!: HTMLElement;
  #levelValue!: HTMLElement;
  #xpValue!: HTMLElement;
  #quest!: HTMLElement;
  #questTitle!: HTMLElement;
  #questList!: HTMLElement;
  #slots: HTMLElement[] = [];
  #player!: HTMLElement;
  #quick!: HTMLElement;
  #toasts!: HTMLElement;
  #break!: HTMLElement;
  #breakFill!: HTMLElement;

  constructor(mount: HTMLElement = document.body) {
    this.root = el("div", "hud");
    this.root.append(
      this.#buildQuest(),
      this.#buildVitals(),
      this.#buildMinimap(),
      this.#buildToasts(),
      this.#buildHotbar(),
      this.#buildQuick(),
    );
    mount.append(this.root, this.#buildCrosshair(), this.#buildBreak());
  }

  #buildVitals(): HTMLElement {
    const wrap = el("div", "panel vitals");

    const level = el("div", "vitals__level");
    const lvl = el("span");
    lvl.append("Level ");
    this.#levelValue = el("b");
    lvl.append(this.#levelValue);
    this.#xpValue = el("span", "vitals__xp");
    level.append(lvl, this.#xpValue);

    const hp = el("div", "bar bar--hp");
    this.#hpFill = el("i", "bar__fill");
    this.#hpLabel = el("span", "bar__label");
    hp.append(this.#hpFill, this.#hpLabel);

    const row = el("div", "vitals__row");
    const stamina = el("div", "bar bar--thin bar--stamina");
    this.#staminaFill = el("i", "bar__fill");
    stamina.append(this.#staminaFill);
    const food = el("div", "bar bar--thin bar--food");
    this.#foodFill = el("i", "bar__fill");
    food.append(this.#foodFill);
    row.append(stamina, food);

    const xp = el("div", "bar bar--thin bar--xp");
    this.#xpFill = el("i", "bar__fill");
    xp.append(this.#xpFill);

    wrap.append(level, hp, row, xp);
    return wrap;
  }

  #buildQuest(): HTMLElement {
    this.#quest = el("div", "panel quest");
    const eyebrow = el("div", "quest__eyebrow");
    eyebrow.textContent = "Active Quest";
    this.#questTitle = el("div", "quest__title");
    this.#questList = el("ul", "quest__objectives");
    this.#quest.append(eyebrow, this.#questTitle, this.#questList);
    return this.#quest;
  }

  #buildMinimap(): HTMLElement {
    const map = el("div", "panel minimap");
    const rose = el("div", "minimap__rose");
    for (const dir of ["n", "e", "s", "w"] as const) {
      const s = el("span", dir);
      s.textContent = dir.toUpperCase();
      rose.append(s);
    }
    this.#player = el("div", "minimap__player");
    map.append(rose, this.#player);
    return map;
  }

  #buildHotbar(): HTMLElement {
    const bar = el("div", "panel hotbar");
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const slot = el("div", "slot");
      const key = el("span", "slot__key");
      key.textContent = String(i + 1);
      slot.append(key);
      this.#slots.push(slot);
      bar.append(slot);
    }
    return bar;
  }

  #buildQuick(): HTMLElement {
    this.#quick = el("div", "panel quick");
    return this.#quick;
  }

  #buildToasts(): HTMLElement {
    this.#toasts = el("div", "toasts");
    return this.#toasts;
  }

  #buildCrosshair(): HTMLElement {
    return el("div", "crosshair");
  }

  #buildBreak(): HTMLElement {
    this.#break = el("div", "break-progress");
    this.#breakFill = el("i");
    this.#break.append(this.#breakFill);
    return this.#break;
  }

  /** Apply a state snapshot. Cheap enough to call every frame. */
  update(s: HudState): void {
    this.#hpFill.style.width = pct(s.hp.current, s.hp.max);
    this.#hpLabel.textContent = `${Math.ceil(s.hp.current)} / ${s.hp.max}`;
    this.#staminaFill.style.width = pct(s.stamina.current, s.stamina.max);
    this.#foodFill.style.width = pct(s.food.current, s.food.max);
    this.#xpFill.style.width = pct(s.xp.current, s.xp.next);
    this.#levelValue.textContent = String(s.level);
    this.#xpValue.textContent = `${s.xp.current} / ${s.xp.next} XP`;

    this.#quest.hidden = s.quest === null;
    if (s.quest) {
      this.#questTitle.textContent = s.quest.title;
      this.#questList.replaceChildren(
        ...s.quest.objectives.map((o) => {
          const li = el("li");
          li.textContent = o.text;
          li.dataset["done"] = String(o.done);
          return li;
        }),
      );
    }

    for (let i = 0; i < this.#slots.length; i++) {
      const slot = this.#slots[i];
      if (!slot) continue;
      slot.dataset["selected"] = String(i === s.selectedSlot);
      this.#renderSlot(slot, s.hotbar[i] ?? null);
    }

    this.#player.style.transform = `rotate(${s.heading}rad)`;

    this.#quick.replaceChildren(
      ...s.quick.map(([label, value]) => {
        const row = el("div");
        row.append(`${label} `);
        const b = el("b");
        b.textContent = value;
        row.append(b);
        return row;
      }),
    );

    const mining = s.breakProgress !== null;
    this.#break.dataset["active"] = String(mining);
    if (mining) this.#breakFill.style.width = `${(s.breakProgress ?? 0) * 100}%`;
  }

  #renderSlot(slot: HTMLElement, item: HotbarSlot | null): void {
    slot.querySelector(".slot__icon")?.remove();
    slot.querySelector(".slot__count")?.remove();
    slot.querySelector(".slot__durability")?.remove();
    if (!item) return;

    const icon = el("img", "slot__icon");
    icon.src = iconFor(item.itemId);
    icon.alt = item.itemId;
    slot.append(icon);

    if (item.count > 1) {
      const count = el("span", "slot__count");
      count.textContent = String(item.count);
      slot.append(count);
    }

    if (item.durability !== null) {
      const bar = el("div", "slot__durability");
      const fill = el("i");
      fill.style.width = `${Math.max(0, Math.min(1, item.durability)) * 100}%`;
      bar.append(fill);
      slot.append(bar);
    }
  }

  /** Push a loot toast. Oldest is dropped past MAX_TOASTS so the stack stays readable. */
  pushToast(toast: Toast): void {
    const node = el("div", "toast");
    const icon = el("img", "toast__icon");
    icon.src = iconFor(toast.itemId);
    icon.alt = "";
    const label = el("span");
    label.textContent = toast.label;
    const count = el("span", "toast__count");
    count.textContent = `+${toast.count}`;
    node.append(icon, label, count);
    this.#toasts.append(node);

    while (this.#toasts.childElementCount > MAX_TOASTS) {
      this.#toasts.firstElementChild?.remove();
    }

    setTimeout(() => {
      node.dataset["leaving"] = "true";
      setTimeout(() => node.remove(), 260);
    }, TOAST_MS);
  }
}
