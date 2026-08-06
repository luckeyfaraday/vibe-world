/**
 * Death overlay.
 *
 * The world stays visible and stays lit — it is dimmed and pushed warm-red, not
 * blacked out, because seeing the cliff you fell off is half the lesson. States
 * the cause in one line, says what it cost, and offers exactly one action.
 *
 * This is the one screen that is not dismissible: there is no "back to the
 * game" from here, only respawn.
 */
import { el, button } from "./dom";
import { Screen } from "./screen";
import type { UiState } from "./inventory";

export class DeathOverlay extends Screen {
  readonly respawnButton: HTMLButtonElement;

  #cause: HTMLElement;
  #detail: HTMLElement;
  #where: HTMLElement;

  constructor(onRespawn: () => void) {
    super("death", "You died", { dismissible: false });
    this.root.classList.add("screen--death");
    this.panel.classList.add("screen__panel--death");

    const title = el("div", "death__title");
    title.textContent = "You Died";

    this.#cause = el("p", "death__cause");
    this.#detail = el("p", "death__detail");

    this.respawnButton = button("btn btn--primary", "Respawn");
    this.respawnButton.addEventListener("click", onRespawn);

    this.#where = el("p", "death__where");

    this.body.append(title, this.#cause, this.#detail, this.respawnButton, this.#where);
  }

  override update(state: UiState): void {
    const death = state.death;
    if (!death) return;

    this.#cause.textContent = death.killedBy
      ? `Slain by ${death.killedBy}`
      : death.cause;
    this.#detail.textContent =
      death.stacksDropped > 0
        ? `${death.stacksDropped} stacks dropped where you fell.`
        : "You were carrying nothing.";
    this.#where.textContent = `Respawn point: ${death.respawnAt}`;
  }

  override focusFirst(): void {
    this.respawnButton.focus();
  }
}
