/**
 * The three DOM helpers every panel in this folder needs, and nothing else.
 *
 * There is no framework here on purpose: the UI is built once and mutated in
 * place, which is cheaper than diffing and keeps the whole surface inspectable
 * in devtools as plain elements.
 */

export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
};

/** A `<button type="button">` — never a form submitter, always keyboard-native. */
export const button = (className: string, label?: string): HTMLButtonElement => {
  const node = el("button", className);
  node.type = "button";
  if (label !== undefined) node.textContent = label;
  return node;
};

export const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

/** A 0–100% width string, the one unit every bar fill in the UI speaks. */
export const pct = (current: number, max: number): string =>
  `${clamp01(max > 0 ? current / max : 0) * 100}%`;
