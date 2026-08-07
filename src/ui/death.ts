/**
 * Death and respawn.
 *
 * The one screen that is not dismissible: Escape and E do nothing here, because
 * there is no state to go back to — the only way out is the respawn button. It
 * is built on `Screen` anyway, so the focus trap is the same one every other
 * panel uses and the button cannot be tabbed away from.
 *
 * The world behind is dimmed and drained rather than hidden: you should be able
 * to see where you died. The scrim carries a red cast (`--scrim-death`), which
 * is the whole of the "danger" signal — the tone stays playful-tense, never
 * gory (docs/ART-DIRECTION.md anti-patterns).
 */
import { button, el } from "./dom";
import { Screen } from "./screen";
import type { DeathState } from "./inventory";

export class DeathOverlay extends Screen {
  readonly respawnButton: HTMLButtonElement;

  #cause: HTMLElement;
  #killedBy: HTMLElement;
  #details: HTMLElement;

  constructor() {
    super("death", "You Died", { closable: false, className: "screen--death" });

    this.#cause = el("p", "death__cause");
    this.#killedBy = el("p", "death__killer");
    this.#details = el("dl", "death__details");

    this.respawnButton = button("btn btn--primary death__respawn", "Respawn");
    const actions = el("div", "death__actions");
    actions.append(this.respawnButton);

    this.body.append(this.#cause, this.#killedBy, this.#details, actions);
  }

  override focusFirst(): void {
    this.respawnButton.focus();
  }

  /** Paint the death report. Safe to call while hidden. */
  paint(state: DeathState | null): void {
    if (!state) return;
    this.#cause.textContent = state.cause;
    this.#killedBy.textContent = state.killedBy === null ? "" : `Killed by ${state.killedBy}`;
    this.#killedBy.hidden = state.killedBy === null;

    const rows: (readonly [string, string])[] = [
      ["Respawn point", state.respawnAt],
      [
        "Items dropped",
        state.stacksDropped === 0
          ? "Nothing — you were carrying nothing"
          : `${state.stacksDropped} stack${state.stacksDropped === 1 ? "" : "s"} left where you fell`,
      ],
    ];

    this.#details.replaceChildren(
      ...rows.flatMap(([label, value]) => {
        const dt = el("dt");
        dt.textContent = label;
        const dd = el("dd");
        dd.textContent = value;
        return [dt, dd];
      }),
    );
  }
}
