/**
 * Placeholder item icons.
 *
 * Chunky, low-detail SVG standing in until the generated block/item textures
 * land (Qwen owns `public/textures/`). Shapes are deliberately blocky so the
 * HUD reads correctly against the reference now, and swapping in real textures
 * later is a one-line change in `iconFor`.
 */

const svg = (body: string): string =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${body}</svg>`,
  )}`;

const rect = (x: number, y: number, w: number, h: number, fill: string): string =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;

const HANDLE = "#8a5a34";
const HANDLE_DARK = "#6b4526";

/** Tool head over a diagonal haft, the silhouette every voxel game trains you to read. */
const tool = (head: string, edge: string): string =>
  svg(
    rect(4, 10, 2, 2, HANDLE_DARK) +
      rect(5, 8, 2, 2, HANDLE) +
      rect(6, 6, 2, 2, HANDLE) +
      rect(7, 4, 2, 2, HANDLE) +
      rect(3, 12, 2, 2, HANDLE_DARK) +
      rect(8, 2, 5, 3, head) +
      rect(8, 5, 5, 1, edge),
  );

export const ICONS: Readonly<Record<string, string>> = {
  wood_pickaxe: tool("#a9793f", "#7d5628"),
  stone_pickaxe: tool("#9aa0a6", "#6f757a"),
  iron_pickaxe: tool("#dfe3e8", "#a7adb4"),
  wood_axe: tool("#a9793f", "#7d5628"),
  stone_axe: tool("#9aa0a6", "#6f757a"),
  sword: svg(
    rect(7, 1, 2, 8, "#dfe3e8") +
      rect(7, 9, 2, 1, "#a7adb4") +
      rect(5, 10, 6, 1, "#c9a227") +
      rect(7, 11, 2, 4, HANDLE),
  ),
  torch: svg(
    rect(7, 6, 2, 9, HANDLE) + rect(6, 3, 4, 3, "#f0b45a") + rect(7, 1, 2, 2, "#ffd089"),
  ),
  log_oak: svg(rect(2, 2, 12, 12, "#7a5230") + rect(4, 4, 8, 8, "#976a3f")),
  log_pine: svg(rect(2, 2, 12, 12, "#5d4026") + rect(4, 4, 8, 8, "#75512f")),
  plank: svg(
    rect(1, 3, 14, 10, "#b07f45") +
      rect(1, 6, 14, 1, "#8c6234") +
      rect(1, 9, 14, 1, "#8c6234"),
  ),
  stone: svg(rect(2, 3, 12, 10, "#8b9096") + rect(4, 5, 4, 3, "#9ca2a8")),
  cobblestone: svg(
    rect(2, 3, 12, 10, "#7f858b") +
      rect(3, 4, 4, 3, "#9ca2a8") +
      rect(9, 6, 4, 4, "#9ca2a8") +
      rect(4, 9, 3, 3, "#6d7278"),
  ),
  dirt: svg(rect(2, 4, 12, 9, "#7a5738") + rect(5, 6, 3, 2, "#8d6642")),
  coal_ore: svg(rect(2, 3, 12, 10, "#8b9096") + rect(5, 5, 3, 3, "#26282b") + rect(9, 8, 3, 3, "#26282b")),
  iron_ore: svg(rect(2, 3, 12, 10, "#8b9096") + rect(5, 5, 3, 3, "#c98f5f") + rect(9, 8, 3, 3, "#c98f5f")),
  apple: svg(rect(4, 5, 8, 8, "#c4382f") + rect(5, 6, 2, 2, "#e35a4c") + rect(7, 2, 2, 3, "#5b7f34")),
  berries: svg(
    rect(3, 7, 4, 4, "#8e2f5e") + rect(9, 6, 4, 4, "#a63a70") + rect(6, 10, 4, 4, "#8e2f5e"),
  ),
  chest: svg(
    rect(2, 5, 12, 9, "#8a5a34") +
      rect(2, 8, 12, 1, "#5f3d22") +
      rect(7, 7, 2, 3, "#d8b04a"),
  ),
  workbench: svg(
    rect(2, 4, 12, 10, "#8a5a34") +
      rect(2, 4, 12, 2, "#a9793f") +
      rect(4, 8, 3, 3, "#5f3d22") +
      rect(9, 8, 3, 3, "#5f3d22"),
  ),
};

/** Icon for an item id, with a neutral placeholder for anything unmapped. */
export function iconFor(itemId: string): string {
  return ICONS[itemId] ?? svg(rect(3, 3, 10, 10, "#5a6069") + rect(5, 5, 6, 6, "#727984"));
}
