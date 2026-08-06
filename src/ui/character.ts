/**
 * The character panel: paper doll, the seven equipment slots, and the stat
 * block — the spec sheet's "CHARACTER & PROGRESSION" card, made live.
 *
 * Slot callouts sit exactly where the sheet puts them: helmet / chest / legs /
 * boots down the left of the figure, weapon / offhand / accessory down the
 * right. The figure is DOM, not an image, so equipping a piece can tint the
 * matching body part — the cheapest possible "my gear is on" feedback until the
 * renderer can show the avatar itself.
 */
import { el, pct } from "./dom";
import { EQUIP_LABELS, EQUIP_SLOTS, type EquipSlot } from "./items";
import { createSlotCell, paintCell, type SlotHandlers } from "./slot-grid";
import type { UiState } from "./inventory";

/** Left column reads top-down as armour; right column as what you hold and wear. */
const LEFT: readonly EquipSlot[] = ["helmet", "chest", "legs", "boots"];
const RIGHT: readonly EquipSlot[] = ["weapon", "offhand", "accessory"];

const AVATAR_PARTS = [
  "hair",
  "head",
  "face",
  "torso",
  "belt",
  "arm-l",
  "arm-r",
  "hand-l",
  "hand-r",
  "leg-l",
  "leg-r",
  "boot-l",
  "boot-r",
] as const;

export class CharacterPanel {
  readonly root: HTMLElement;
  readonly cells: readonly HTMLButtonElement[];

  #avatar: HTMLElement;
  #hpFill: HTMLElement;
  #hpLabel: HTMLElement;
  #staminaFill: HTMLElement;
  #staminaLabel: HTMLElement;
  #foodFill: HTMLElement;
  #foodLabel: HTMLElement;
  #xpFill: HTMLElement;
  #xpLabel: HTMLElement;
  #level: HTMLElement;
  #name: HTMLElement;
  #attributes: HTMLElement;

  constructor(handlers: SlotHandlers) {
    this.root = el("div", "character");

    const cells: HTMLButtonElement[] = [];
    const column = (slots: readonly EquipSlot[], side: string): HTMLElement => {
      const col = el("div", `equip-col equip-col--${side}`);
      for (const slot of slots) {
        const index = EQUIP_SLOTS.indexOf(slot);
        const wrap = el("div", "equip");
        const label = el("span", "equip__label");
        label.textContent = EQUIP_LABELS[slot];
        const cell = createSlotCell("equipment", index, handlers);
        cell.classList.add("slot--equip");
        cell.dataset["emptyLabel"] = `${EQUIP_LABELS[slot]} slot, empty`;
        cell.dataset["equip"] = slot;
        cell.tabIndex = index === 0 ? 0 : -1;
        cells[index] = cell;
        wrap.append(label, cell);
        col.append(wrap);
      }
      return col;
    };

    this.#avatar = el("div", "avatar");
    for (const part of AVATAR_PARTS) this.#avatar.append(el("i", `avatar__${part}`));

    const doll = el("div", "doll");
    doll.append(column(LEFT, "left"), this.#avatar, column(RIGHT, "right"));
    this.cells = cells;

    const stats = el("div", "stats");
    this.#name = el("div", "stats__name");
    this.#level = el("span", "stats__level");
    const nameRow = el("div", "stats__head");
    nameRow.append(this.#name, this.#level);

    const bar = (
      kind: string,
      label: string,
    ): { row: HTMLElement; fill: HTMLElement; value: HTMLElement } => {
      const row = el("div", "stat");
      const name = el("span", "stat__label");
      name.textContent = label;
      const track = el("div", `bar bar--${kind}`);
      const fill = el("i", "bar__fill");
      track.append(fill);
      const value = el("span", "stat__value");
      row.append(name, track, value);
      return { row, fill, value };
    };

    const hp = bar("hp", "HP");
    const stamina = bar("stamina", "Stamina");
    const food = bar("food", "Food");
    const xp = bar("xp", "XP");
    this.#hpFill = hp.fill;
    this.#hpLabel = hp.value;
    this.#staminaFill = stamina.fill;
    this.#staminaLabel = stamina.value;
    this.#foodFill = food.fill;
    this.#foodLabel = food.value;
    this.#xpFill = xp.fill;
    this.#xpLabel = xp.value;

    const attrHead = el("div", "stats__eyebrow");
    attrHead.textContent = "Attributes";
    this.#attributes = el("dl", "attributes");

    stats.append(nameRow, hp.row, stamina.row, food.row, xp.row, attrHead, this.#attributes);
    this.root.append(doll, stats);
  }

  update(state: UiState): void {
    for (let i = 0; i < this.cells.length; i++) {
      const cell = this.cells[i];
      if (cell) paintCell(cell, state.equipment[i] ?? null);
    }

    // The figure wears what the slots hold.
    for (const slot of EQUIP_SLOTS) {
      const index = EQUIP_SLOTS.indexOf(slot);
      this.#avatar.dataset[slot] = String(state.equipment[index] != null);
    }

    const c = state.character;
    this.#name.textContent = c.name;
    this.#level.textContent = `Level ${c.level}`;
    this.#hpFill.style.width = pct(c.hp.current, c.hp.max);
    this.#hpLabel.textContent = `${Math.ceil(c.hp.current)}/${c.hp.max}`;
    this.#staminaFill.style.width = pct(c.stamina.current, c.stamina.max);
    this.#staminaLabel.textContent = `${Math.ceil(c.stamina.current)}/${c.stamina.max}`;
    this.#foodFill.style.width = pct(c.food.current, c.food.max);
    this.#foodLabel.textContent = `${Math.ceil(c.food.current)}/${c.food.max}`;
    this.#xpFill.style.width = pct(c.xp.current, c.xp.next);
    this.#xpLabel.textContent = `${c.xp.current}/${c.xp.next}`;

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
