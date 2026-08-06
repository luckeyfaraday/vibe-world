import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@sim": r("./src/sim"),
      "@worldgen": r("./src/worldgen"),
      "@render": r("./src/render"),
      "@ui": r("./src/ui"),
      "@input": r("./src/input"),
      "@audio": r("./src/audio"),
      "@persist": r("./src/persist"),
    },
  },
  // Meshing and worldgen run off the main thread; ES workers keep the same
  // module graph and aliases as the app. See docs/ARCHITECTURE.md §3, §8.
  worker: { format: "es" },
  build: { target: "es2022", sourcemap: true },
});
