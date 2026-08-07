import { CHUNK_SIZE } from "../sim/world/constants";
import type { BlockEdit } from "../sim/world/types";
import type { ColumnEditRecord, JournalTarget } from "./types";

/** Column map key for a world block or column coordinate. */
export function columnKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

/** World block → column coordinates. */
export function blockToColumn(x: number, z: number): { cx: number; cz: number } {
  return {
    cx: Math.floor(x / CHUNK_SIZE),
    cz: Math.floor(z / CHUNK_SIZE),
  };
}

/**
 * Group a flat edit stream into per-column journals, each ordered by tick
 * (stable by original index for equal ticks).
 */
export function groupEditsByColumn(edits: readonly BlockEdit[]): ColumnEditRecord[] {
  const buckets = new Map<string, BlockEdit[]>();
  const indexed = edits.map((edit, index) => ({ edit, index }));
  indexed.sort((a, b) => {
    if (a.edit.tick !== b.edit.tick) return a.edit.tick - b.edit.tick;
    return a.index - b.index;
  });

  for (const { edit } of indexed) {
    const { cx, cz } = blockToColumn(edit.x, edit.z);
    const key = columnKey(cx, cz);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(Object.freeze({ x: edit.x, y: edit.y, z: edit.z, id: edit.id, tick: edit.tick }));
  }

  const columns: ColumnEditRecord[] = [];
  for (const [key, columnEdits] of buckets) {
    const [cxText, czText] = key.split(",");
    columns.push({
      key,
      cx: Number(cxText),
      cz: Number(czText),
      edits: Object.freeze([...columnEdits]),
    });
  }
  columns.sort((a, b) => (a.cx - b.cx) || (a.cz - b.cz));
  return columns;
}

/** Flatten column journals into a single tick-ordered edit list. */
export function flattenColumnJournals(columns: readonly ColumnEditRecord[]): BlockEdit[] {
  const all: { edit: BlockEdit; order: number }[] = [];
  let order = 0;
  for (const column of columns) {
    for (const edit of column.edits) {
      all.push({ edit, order });
      order += 1;
    }
  }
  all.sort((a, b) => {
    if (a.edit.tick !== b.edit.tick) return a.edit.tick - b.edit.tick;
    return a.order - b.order;
  });
  return all.map(({ edit }) => edit);
}

/**
 * Replay a tick-ordered journal onto a regenerated terrain world.
 * Idempotent: replaying the same ordered journal twice yields the same blocks
 * (later writes to a cell override earlier ones; a second pass re-applies the
 * same final id).
 */
export function replayEdits(target: JournalTarget, edits: readonly BlockEdit[]): void {
  const ordered = [...edits].sort((a, b) => a.tick - b.tick);
  let tick = target.tick;
  for (const edit of ordered) {
    if (edit.tick > tick) {
      if (typeof target.setTick === "function") target.setTick(edit.tick);
      tick = edit.tick;
    } else if (edit.tick < tick && typeof target.setTick === "function") {
      // Journals are expected sorted; still apply the write without rewinding.
    }
    const previous = target.setBlock(edit.x, edit.y, edit.z, edit.id);
    if (previous === null) {
      throw new Error(
        `Cannot replay edit at (${edit.x},${edit.y},${edit.z}): chunk not loaded or out of bounds`,
      );
    }
  }
}

/**
 * Approximate serialized size of a journal payload (JSON UTF-16 code units × 2).
 * Used by tests to prove we never store generated terrain.
 */
export function estimateJournalBytes(columns: readonly ColumnEditRecord[]): number {
  return JSON.stringify(columns).length * 2;
}
