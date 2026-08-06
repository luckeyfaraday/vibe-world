#!/usr/bin/env node
/**
 * Enforces the one architectural rule that makes multiplayer possible later:
 * the simulation is headless. See docs/ARCHITECTURE.md §0.
 *
 * `src/sim/` and `src/worldgen/` must not import Three.js, touch the DOM, or
 * read the wall clock. Everything else may import them; they import nothing but
 * each other. Breaking this is a review failure, so it fails the build instead
 * of waiting for a human to notice.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;

/** Directories that must stay headless, and what they may not reach for. */
const HEADLESS = ["src/sim", "src/worldgen"];

const FORBIDDEN = [
  { pattern: /\bfrom\s+["']three["']|\brequire\(["']three["']\)/, why: "imports three.js" },
  { pattern: /\b(document|window|navigator|localStorage|HTMLElement)\b/, why: "touches the DOM" },
  { pattern: /\bDate\.now\(\)|\bperformance\.now\(\)|new Date\(\)/, why: "reads the wall clock" },
  { pattern: /\bMath\.random\(\)/, why: "uses non-seeded randomness" },
];

function walk(dir) {
  let out = [];
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out; // directory not created yet — nothing to check
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out = out.concat(walk(full));
    else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

const violations = [];
for (const base of HEADLESS) {
  for (const file of walk(join(ROOT, base))) {
    const src = readFileSync(file, "utf8");
    src.split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // comments may mention them
      for (const { pattern, why } of FORBIDDEN) {
        if (pattern.test(line)) {
          violations.push(`${relative(ROOT, file)}:${i + 1}  ${why}\n    ${line.trim()}`);
        }
      }
    });
  }
}

if (violations.length) {
  console.error(
    `\nsim boundary violated — ${violations.length} problem(s).\n` +
      `src/sim and src/worldgen must stay headless and deterministic ` +
      `(docs/ARCHITECTURE.md §0).\n\n` +
      violations.join("\n\n") +
      "\n",
  );
  process.exit(1);
}

console.log("sim boundary intact");
