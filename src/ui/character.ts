/**
 * The character panel: paper doll, seven equipment slots, stats, attributes.
 *
 * Laid out from the spec sheet's CHARACTER & PROGRESSION block — helmet, chest,
 * legs and boots called out down the left of the figure, weapon, offhand and
 * accessory down the right, stats and attributes stacked beside it. The order
 * is `EQUIP_SLOTS`, so index 0–3 land in the left column and 4–6 in the right,
 * and the arrow keys walk those same two columns around the doll.
 *
 * The doll is a CSS voxel figure, not an image: oblique top and side faces on
 * every block, and gear overlays (cap, jerkin, trousers, boots, blade, shield)
 * that appear only when the piece is actually equipped.
 */
import { el, pct } from "./dom";
import { EQUIP_LABELS, EQUIP_SLOTS } from "./items";
import { SlotGrid, type SlotHandlers } from "./slot-grid";
import type { UiState } from "./inventory";

/** Armour slots are the left column; the rest hang down the right. */
const LEFT_COLUMN = 4;

/** Arrow keys follow the two visual columns around the doll. */
function equipNavigate(from: number, key: string): number | null {
  const left = from < LEFT_COLUMN;
  switch (key) {
    case "ArrowDown":
      return from + 1 < (left ? LEFT_COLUMN : EQUIP_SLOTS.length) ? from + 1 : null;
    case "ArrowUp":
      return left ? (from > 0 ? from - 1 : null) : from > LEFT_COLUMN ? from - 1 : null;
    case "ArrowRight":
      return left && from + LEFT_COLUMN < EQUIP_SLOTS.length ? from + LEFT_COLUMN : null;
    case "ArrowLeft":
      return left ? null : from - LEFT_COLUMN;
    default:
      return null;
  }
}

/** The doll's body blocks, outermost first — each is one tinted voxel box. */
const BODY_PARTS = ["hair", "head", "torso", "arm-l", "arm-r", "leg-l", "leg-r"] as const;

/** Gear overlays, one per equipment slot, hidden until the slot is filled. */
const GEAR_PARTS = [...EQUIP_SLOTS] as const;

export class CharacterPanel {
  readonly root: HTMLElement;
  readonly equipment: SlotGrid;

  #doll: HTMLElement;
  #name: HTMLElement;
  #level: HTMLElement;
  #bars = new Map<string, HTMLElement>();
  #values = new Map<string, HTMLElement>();
  #xpValue: HTMLElement;
  #attributes: HTMLElement;

  constructor(handlers: SlotHandlers) {
    this.root = el("div", "character");

    this.equipment = new SlotGrid(
      "equipment",
      EQUIP_SLOTS.length,
      {
        columns: 2,
        label: "Equipment",
        className: "slots--equip",
        navigate: equipNavigate,
      },
      handlers,
    );

    for (let i = 0; i < EQUIP_SLOTS.length; i++) {
      const slot = EQUIP_SLOTS[i];
      const cell = this.equipment.cells[i];
      if (!slot || !cell) continue;
      const label = EQUIP_LABELS[slot];
      cell.dataset["emptyLabel"] = `${label} slot, empty`;
      cell.dataset["equip"] = slot;
    }

    for (let i = 0; i < EQUIP_SLOTS.length; i++) {
      const slot = EQUIP_SLOTS[i];
      if (!slot) continue;
      const callout = el("span", "equip__callout");
      callout.dataset["callout"] = slot;
      callout.textContent = EQUIP_LABELS[slot];
      this.equipment.root.append(callout);
    }

    this.#doll = el("div", "doll");
    for (const part of BODY_PARTS) this.#doll.append(el("i", `doll__${part}`));
    for (const part of GEAR_PARTS) this.#doll.append(el("i", `doll__gear doll__${part}`));
    this.equipment.root.append(this.#doll);

    const stats = el("div", "character__stats");
    const head = el("div", "character__head");
    this.#name = el("div", "character__name");
    this.#level = el("div", "character__level");
    head.append(this.#name, this.#level);

    const meters = el("div", "character__meters");
    for (const [key, label] of [
      ["hp", "HP"],
      ["stamina", "Stamina"],
      ["food", "Food"],
    ] as const) {
      meters.append(this.#buildMeter(key, label));
    }

    const xp = el("div", "character__xp");
    const xpBar = el("div", "bar bar--thin bar--xp");
    const xpFill = el("i", "bar__fill");
    xpBar.append(xpFill);
    this.#bars.set("xp", xpFill);
    this.#xpValue = el("span", "character__xp-value");
    xp.append(xpBar, this.#xpValue);

    const attrTitle = el("h3", "section__title");
    attrTitle.textContent = "Attributes";
    this.#attributes = el("dl", "character__attrs");

    stats.append(head, meters, xp, attrTitle, this.#attributes);
    this.root.append(this.equipment.root, stats);
  }

  #buildMeter(key: string, label: string): HTMLElement {
    const row = el("div", "meter");
    const name = el("span", "meter__label");
    name.textContent = label;
    const bar = el("div", `bar bar--${key}`);
    const fill = el("i", "bar__fill");
    bar.append(fill);
    const value = el("span", "meter__value");
    row.append(name, bar, value);
    this.#bars.set(key, fill);
    this.#values.set(key, value);
    return row;
  }

  paint(state: UiState): void {
    const c = state.character;
    this.equipment.paint(state.equipment);

    for (const [key, meter] of [
      ["hp", c.hp],
      ["stamina", c.stamina],
      ["food", c.food],
    ] as const) {
      const fill = this.#bars.get(key);
      if (fill) fill.style.width = pct(meter.current, meter.max);
      const value = this.#values.get(key);
      if (value) value.textContent = `${Math.ceil(meter.current)}/${meter.max}`;
    }

    const xpFill = this.#bars.get("xp");
    if (xpFill) xpFill.style.width = pct(c.xp.current, c.xp.next);
    this.#xpValue.textContent = `${c.xp.current}/${c.xp.next} XP`;

    this.#name.textContent = c.name;
    this.#level.textContent = `Level ${c.level}`;

    for (let i = 0; i < EQUIP_SLOTS.length; i++) {
      const slot = EQUIP_SLOTS[i];
      if (slot) this.#doll.dataset[slot] = String(state.equipment[i] != null);
    }

    this.#attributes.replaceChildren(
      ...c.attributes.flatMap(([label, value]) => {
        const dt = el("dt");
        dt.textContent = label;
        const dd = el("dd");
        dd.textContent = String(value);
        return [dt, dd];
      }),
    );
  }
}
