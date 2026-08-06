import { describe, expect, it } from "vitest";
import { build } from "vite";
import { Worker as IsolatedWorker } from "node:worker_threads";
import { CHUNK_SIZE, SEA_LEVEL, WORLD_EXTENT, WORLD_HEIGHT } from "../../src/sim/world/constants";
import { blockIndex } from "../../src/sim/world/palette";
import {
  MAX_NATURAL_TERRAIN_STEP,
  ALPHA_REGION_SET,
  BIOME_TERRAIN,
  STRUCTURE_PREFABS,
  WorldgenChunkLoader,
  biomeWeightsAt,
  caveEntrances,
  cavePassAt,
  createRegionGraph,
  generate,
  installWorldgenWorker,
  placedStructures,
  regionAt,
  sampleTerrain,
  terrainHeight,
  type WorldgenRequest,
  type WorldgenResponse,
  type WorldgenWorkerClient,
  type WorldgenWorkerScope,
  type RegionSetDefinition,
} from "../../src/worldgen";

function hashChunks(seed: number, coordinates: readonly (readonly [number, number, number])[]): string {
  let hash = 2166136261;
  for (const [cx, cy, cz] of coordinates) {
    const chunk = generate(seed, cx, cy, cz);
    for (const data of [chunk.copyBlocks(), chunk.copyLight()]) {
      const bytes = new Uint8Array(data.buffer);
      for (const byte of bytes) {
        hash ^= byte;
        hash = Math.imul(hash, 16777619);
      }
    }
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

async function bundleIsolatedEntry(entryName: string, outputName: string): Promise<string> {
  const outDir = `/tmp/vibe-worldgen-${outputName}`;
  await build({
    configFile: false,
    logLevel: "silent",
    build: {
      target: "node22",
      ssr: true,
      outDir,
      emptyOutDir: true,
      rollupOptions: {
        input: new URL(entryName, import.meta.url).pathname,
        output: { entryFileNames: `${outputName}.mjs`, format: "es", inlineDynamicImports: true },
      },
    },
  });
  return `${outDir}/${outputName}.mjs`;
}

const generatedChunks = new Map<string, ReturnType<typeof generate>>();

function generatedBlock(seed: number, x: number, y: number, z: number): number {
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  const cz = Math.floor(z / CHUNK_SIZE);
  const key = `${seed},${cx},${cy},${cz}`;
  let chunk = generatedChunks.get(key);
  if (!chunk) {
    chunk = generate(seed, cx, cy, cz);
    generatedChunks.set(key, chunk);
  }
  return chunk.get(x % CHUNK_SIZE, y % CHUNK_SIZE, z % CHUNK_SIZE);
}

describe("seeded finite world generation", () => {
  it("is a byte-deterministic pure function across independent many-chunk runs", async () => {
    const coordinates = [
      [0, 0, 0], [0, 7, 0], [1, 1, 1], [4, 0, 4],
      [4, 1, 4], [4, 2, 4], [8, 1, 9], [12, 2, 11],
      [16, 0, 16], [20, 1, 18], [25, 2, 25], [31, 7, 31],
    ] as const;
    const first = hashChunks(0x5eed1234, coordinates);
    const second = hashChunks(0x5eed1234, coordinates);
    expect(second).toBe(first);
    expect(hashChunks(0x5eed1235, coordinates)).not.toBe(first);

    const runner = await bundleIsolatedEntry("./isolated-hash.fixture.ts", "isolated-hash");
    const runInFreshWorker = (): Promise<string> => new Promise((resolve, reject) => {
      const worker = new IsolatedWorker(runner);
      worker.once("message", (value) => {
        void worker.terminate();
        if (typeof value === "string") resolve(value);
        else reject(new TypeError("isolated determinism worker returned a non-string hash"));
      });
      worker.once("error", reject);
    });
    const isolatedFirst = await runInFreshWorker();
    const isolatedSecond = await runInFreshWorker();
    expect(isolatedFirst).toMatch(/^WORLDGEN_HASH=[0-9a-f]{8}$/);
    expect(isolatedSecond).toBe(isolatedFirst);

    const mutated = generate(7, 4, 1, 4);
    mutated.set(0, 0, 0, 4);
    expect(generate(7, 4, 1, 4).get(0, 0, 0)).not.toBe(4);

    const beforeMutationAttempt = hashChunks(7, coordinates);
    expect(Object.isFrozen(BIOME_TERRAIN.forest)).toBe(true);
    expect(Object.isFrozen(STRUCTURE_PREFABS["stone-wayshrine"]?.blocks[0])).toBe(true);
    expect(() => {
      (BIOME_TERRAIN.forest as { base: number }).base = 240;
    }).toThrow(TypeError);
    expect(() => {
      const firstBlock = STRUCTURE_PREFABS["stone-wayshrine"]?.blocks[0];
      if (firstBlock) (firstBlock as { block: number }).block = 5;
    }).toThrow(TypeError);
    expect(hashChunks(7, coordinates)).toBe(beforeMutationAttempt);
  }, 30_000);

  it("partitions the finite map into seeded regions, Alpha biomes, and authored site slots", () => {
    const first = createRegionGraph(91);
    const second = createRegionGraph(91);
    expect(first).toEqual(second);
    expect(first.extent).toBe(1024);
    expect(first.regions.length).toBeGreaterThan(20);
    const biomes = new Set(first.regions.map((region) => region.biome));
    expect(biomes).toEqual(new Set(["coast", "forest", "plains"]));
    expect(first.regions.every((region) => region.sites.length > 0)).toBe(true);
    expect(first.regions.flatMap((region) => region.sites).some((site) => site.prefabId === "stone-wayshrine")).toBe(true);
    expect(first.regions.filter((region) => region.biome === "forest")
      .every((region) => region.sites.every((site) => site.prefabId === "forest-grove"))).toBe(true);
    expect(createRegionGraph(92)).not.toEqual(first);
    expect(ALPHA_REGION_SET.interior.map((definition) => definition.biome)).toEqual(["forest", "plains"]);
  });

  it("accepts a fuller biome and site catalog entirely as region data", () => {
    const siteChoices = Object.freeze([
      Object.freeze({ kind: "ruin" as const, prefabId: "stone-wayshrine", weight: 1 }),
      Object.freeze({ kind: "dungeon-mouth" as const, prefabId: null, weight: 1 }),
    ]);
    const expanded: RegionSetDefinition = Object.freeze({
      id: "expanded-test",
      coastDistance: 0,
      coast: Object.freeze({ biome: "coast", weight: 1, siteCount: [1, 1] as const, sites: siteChoices }),
      interior: Object.freeze(([
        "mountains", "swamp", "desert", "tundra", "badlands", "volcanic",
        "highlands", "marsh", "ancient-woods",
      ] as const).map((biome) => Object.freeze({
        biome,
        weight: 1,
        siteCount: [1, 2] as const,
        sites: siteChoices,
      }))),
    });
    const graph = createRegionGraph(0x12345678, expanded);
    const generatedBiomes = new Set(graph.regions.map((region) => region.biome));
    expect(graph.regionSetId).toBe("expanded-test");
    expect(generatedBiomes.size).toBeGreaterThan(6);
    expect(generatedBiomes.has("forest")).toBe(false);
    expect(graph.regions.every((region) => region.sites.length >= 1 && region.sites.length <= 2)).toBe(true);
    expect(graph.regions.flatMap((region) => region.sites).every((site) =>
      site.kind === "ruin" || site.kind === "dungeon-mouth")).toBe(true);
  });

  it("smoothly blends every sampled Voronoi border and all sub-chunk seams", () => {
    const seed = 0xabad1dea;
    const graph = createRegionGraph(seed);
    const steps: number[] = [];
    for (let z = 112; z < WORLD_EXTENT - 112; z += 8) {
      for (let x = 112; x < WORLD_EXTENT - 113; x += 1) {
        if (regionAt(graph, x, z).biome === regionAt(graph, x + 1, z).biome) continue;
        const left = sampleTerrain(seed, x, z, graph);
        const right = sampleTerrain(seed, x + 1, z, graph);
        steps.push(Math.abs(left.height - right.height));
        expect(biomeWeightsAt(graph, x, z).length + biomeWeightsAt(graph, x + 1, z).length).toBeGreaterThan(2);
      }
    }
    for (let x = 112; x < WORLD_EXTENT - 112; x += 8) {
      for (let z = 112; z < WORLD_EXTENT - 113; z += 1) {
        if (regionAt(graph, x, z).biome === regionAt(graph, x, z + 1).biome) continue;
        const near = sampleTerrain(seed, x, z, graph);
        const far = sampleTerrain(seed, x, z + 1, graph);
        steps.push(Math.abs(near.height - far.height));
      }
    }
    expect(steps.length).toBeGreaterThan(100);
    expect(Math.max(...steps)).toBeLessThanOrEqual(MAX_NATURAL_TERRAIN_STEP);

    let largestChunkSeamStep = 0;
    for (let seam = CHUNK_SIZE; seam < WORLD_EXTENT; seam += CHUNK_SIZE) {
      for (let offset = 0; offset < WORLD_EXTENT; offset += 1) {
        largestChunkSeamStep = Math.max(
          largestChunkSeamStep,
          Math.abs(terrainHeight(seed, seam - 1, offset, graph) - terrainHeight(seed, seam, offset, graph)),
          Math.abs(terrainHeight(seed, offset, seam - 1, graph) - terrainHeight(seed, offset, seam, graph)),
        );
      }
    }
    expect(largestChunkSeamStep).toBeLessThanOrEqual(MAX_NATURAL_TERRAIN_STEP);
  }, 30_000);

  it("forms a coast and ocean shelf ending in a physical full-height cliff", () => {
    const seed = 73;
    const shelf = sampleTerrain(seed, 32, 512);
    expect(shelf.oceanShelf).toBe(true);
    expect(shelf.height).toBeLessThan(SEA_LEVEL);
    const shelfChunk = generate(seed, 1, 1, 16);
    expect(shelfChunk.get(0, shelf.height - CHUNK_SIZE, 0)).toBe(1);
    expect(shelfChunk.get(0, SEA_LEVEL - 1 - CHUNK_SIZE, 0)).toBe(5);

    for (let offset = 0; offset < WORLD_EXTENT; offset += 1) {
      for (const [x, z] of [[0, offset], [1, offset], [WORLD_EXTENT - 2, offset], [WORLD_EXTENT - 1, offset],
        [offset, 0], [offset, 1], [offset, WORLD_EXTENT - 2], [offset, WORLD_EXTENT - 1]] as const) {
        const edge = sampleTerrain(seed, x, z);
        expect(edge.edgeCliff).toBe(true);
        expect(edge.height).toBe(WORLD_HEIGHT - 1);
      }
    }
    for (let chunkOffset = 0; chunkOffset < WORLD_EXTENT / CHUNK_SIZE; chunkOffset += 1) {
      const cy = chunkOffset % (WORLD_HEIGHT / CHUNK_SIZE);
      const localOffset = (chunkOffset * 13) % CHUNK_SIZE;
      for (const [cx, cz, lx, lz] of [[0, chunkOffset, 0, localOffset], [31, chunkOffset, 31, localOffset],
        [chunkOffset, 0, localOffset, 0], [chunkOffset, 31, localOffset, 31]] as const) {
        const cliff = generate(seed, cx, cy, cz);
        for (let y = 0; y < CHUNK_SIZE; y += 1) expect(cliff.get(lx, y, lz)).toBe(1);
      }
      expect(() => generate(seed, -1, cy, chunkOffset)).toThrow(RangeError);
      expect(() => generate(seed, 32, cy, chunkOffset)).toThrow(RangeError);
      expect(() => generate(seed, chunkOffset, cy, -1)).toThrow(RangeError);
      expect(() => generate(seed, chunkOffset, cy, 32)).toThrow(RangeError);
    }
  }, 30_000);

  it("carves connected worm/cavern caves with a traversable surface entrance", () => {
    const seed = 24;
    const entrance = caveEntrances(seed)[0];
    expect(entrance).toBeDefined();
    const foundPasses = new Set<string>();
    for (let y = entrance!.networkY - 10; y <= entrance!.surfaceY; y += 1) {
      for (let z = entrance!.z - 12; z <= entrance!.z + 12; z += 1) {
        for (let x = entrance!.x - 12; x <= entrance!.x + 12; x += 1) {
          foundPasses.add(cavePassAt(seed, x, y, z, terrainHeight(seed, x, z)));
        }
      }
    }
    expect([...foundPasses]).toEqual(expect.arrayContaining(["worm", "cavern", "entrance"]));
    expect(generatedBlock(seed, entrance!.x, entrance!.surfaceY, entrance!.z)).toBe(0);

    const minX = entrance!.x - 8;
    const maxX = entrance!.x + 8;
    const minZ = entrance!.z - 8;
    const maxZ = entrance!.z + 8;
    const minY = entrance!.networkY;
    const maxY = entrance!.surfaceY;
    const air = new Set<string>();
    for (let y = minY; y <= maxY; y += 1) {
      for (let z = minZ; z <= maxZ; z += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          if (generatedBlock(seed, x, y, z) === 0) air.add(`${x},${y},${z}`);
        }
      }
    }
    const start = `${entrance!.x},${entrance!.surfaceY},${entrance!.z}`;
    const queue = [start];
    const reached = new Set([start]);
    const directions = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const current = queue[cursor];
      if (!current) continue;
      const [x = 0, y = 0, z = 0] = current.split(",").map(Number);
      for (const [dx, dy, dz] of directions) {
        const next = `${x + dx},${y + dy},${z + dz}`;
        if (air.has(next) && !reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }
    expect([...reached].some((key) => Number(key.split(",")[1]) <= entrance!.networkY + 2)).toBe(true);
    const reachedPasses = new Set([...reached].map((key) => {
      const [x = 0, y = 0, z = 0] = key.split(",").map(Number);
      return cavePassAt(seed, x, y, z, terrainHeight(seed, x, z));
    }));
    expect(reachedPasses.has("entrance")).toBe(true);
    expect(reachedPasses.has("worm")).toBe(true);
    expect(reachedPasses.has("cavern")).toBe(true);
  });

  it("continues worm and cavern carving through the coastal shelf bands", () => {
    const seed = 24;
    const coastalPasses = { west: new Set<string>(), east: new Set<string>(), north: new Set<string>(), south: new Set<string>() };
    const carvedPoints = new Map<string, readonly [number, number, number]>();
    const record = (side: string, x: number, y: number, z: number): void => {
      const pass = cavePassAt(seed, x, y, z, terrainHeight(seed, x, z));
      coastalPasses[side as keyof typeof coastalPasses].add(pass);
      if ((pass === "worm" || pass === "cavern") && !carvedPoints.has(`${side}:${pass}`)) {
        carvedPoints.set(`${side}:${pass}`, [x, y, z]);
      }
    };
    for (let along = 16; along < WORLD_EXTENT - 16; along += 8) {
      for (let inset = 8; inset < 112; inset += 8) {
        for (let y = 8; y <= 48; y += 4) {
          record("west", inset, y, along);
          record("east", WORLD_EXTENT - 1 - inset, y, along);
          record("north", along, y, inset);
          record("south", along, y, WORLD_EXTENT - 1 - inset);
        }
      }
    }
    for (const [side, passes] of Object.entries(coastalPasses)) {
      expect([...passes]).toEqual(expect.arrayContaining(["worm", "cavern"]));
      for (const pass of ["worm", "cavern"] as const) {
        const point = carvedPoints.get(`${side}:${pass}`);
        expect(point).toBeDefined();
        expect(generatedBlock(seed, point![0], point![1], point![2])).toBe(0);
      }
    }
  }, 15_000);

  it("keeps every advertised entrance open even when structure sites are nearby", () => {
    for (const seed of [24, 32, 801]) {
      const entrances = caveEntrances(seed);
      expect(entrances.length).toBeGreaterThan(4);
      for (const entrance of entrances) {
        expect(generatedBlock(seed, entrance.x, entrance.surfaceY, entrance.z)).toBe(0);
        expect(generatedBlock(seed, entrance.x, entrance.surfaceY - 1, entrance.z)).toBe(0);
      }
    }
  }, 15_000);

  it("keeps cave air volume sane across a world-wide chunk lattice", () => {
    let globalUnderground = 0;
    let globalCaveAir = 0;
    const columnRatios: number[] = [];
    const sampledRegionIds = new Set<number>();
    for (const seed of [24]) {
      const graph = createRegionGraph(seed);
      for (let cz = 4; cz <= 28; cz += 6) {
        for (let cx = 4; cx <= 28; cx += 6) {
          sampledRegionIds.add(regionAt(graph, cx * CHUNK_SIZE + 16, cz * CHUNK_SIZE + 16).id);
          let columnUnderground = 0;
          let columnCaveAir = 0;
          const surfaces = new Int16Array(CHUNK_SIZE * CHUNK_SIZE);
          for (let z = 0; z < CHUNK_SIZE; z += 1) {
            for (let x = 0; x < CHUNK_SIZE; x += 1) {
              surfaces[x + z * CHUNK_SIZE] = terrainHeight(
                seed,
                cx * CHUNK_SIZE + x,
                cz * CHUNK_SIZE + z,
                graph,
              );
            }
          }
          for (const cy of [0, 1]) {
            const blocks = generate(seed, cx, cy, cz).copyBlocks();
            for (let y = 0; y < CHUNK_SIZE; y += 1) {
              const worldY = cy * CHUNK_SIZE + y;
              for (let z = 0; z < CHUNK_SIZE; z += 1) {
                for (let x = 0; x < CHUNK_SIZE; x += 1) {
                  const surface = surfaces[x + z * CHUNK_SIZE] ?? 0;
                  if (worldY < 5 || worldY > surface - 4) continue;
                  columnUnderground += 1;
                  if (blocks[blockIndex(x, y, z)] === 0) columnCaveAir += 1;
                }
              }
            }
          }
          globalUnderground += columnUnderground;
          globalCaveAir += columnCaveAir;
          columnRatios.push(columnCaveAir / columnUnderground);
        }
      }
    }
    expect(sampledRegionIds.size).toBeGreaterThan(20);
    expect(globalCaveAir / globalUnderground).toBeGreaterThan(0.005);
    expect(globalCaveAir / globalUnderground).toBeLessThan(0.16);
    expect(Math.max(...columnRatios)).toBeLessThan(0.2);
  }, 30_000);

  it("terrain-conforms the data-authored prefab without floating or burying it", () => {
    const seed = 801;
    const graph = createRegionGraph(seed);
    const placement = placedStructures(seed, graph).find((candidate) => candidate.prefab.id === "stone-wayshrine");
    expect(placement).toBeDefined();
    expect(placement!.prefab.id).toBe("stone-wayshrine");
    expect(placement!.prefab.blocks.length).toBeGreaterThan(30);
    let highestTerrain = 0;
    for (let z = 0; z < 5; z += 1) {
      for (let x = 0; x < 5; x += 1) {
        const worldX = placement!.originX + x;
        const worldZ = placement!.originZ + z;
        highestTerrain = Math.max(highestTerrain, terrainHeight(seed, worldX, worldZ, graph));
        expect(generatedBlock(seed, worldX, placement!.baseY, worldZ)).toBe(1);
        expect(generatedBlock(seed, worldX, placement!.baseY - 1, worldZ)).not.toBe(0);
      }
    }
    expect(placement!.baseY).toBe(highestTerrain + 1);
    expect(placement!.baseY + placement!.prefab.size[1]).toBeLessThan(WORLD_HEIGHT);
  });

  it("stamps forest-only authored vegetation with grounded trunks and raised canopies", () => {
    const seed = 801;
    const graph = createRegionGraph(seed);
    const placement = placedStructures(seed, graph).find((candidate) => candidate.prefab.id === "forest-grove");
    expect(placement).toBeDefined();
    const owningRegion = graph.regions.find((region) => region.sites.some((site) => site.id === placement!.siteId));
    expect(owningRegion?.biome).toBe("forest");

    let trunkBlocks = 0;
    let canopyBlocks = 0;
    for (let z = 0; z < placement!.prefab.size[2]; z += 1) {
      for (let x = 0; x < placement!.prefab.size[0]; x += 1) {
        const worldX = placement!.originX + x;
        const worldZ = placement!.originZ + z;
        if (generatedBlock(seed, worldX, placement!.baseY, worldZ) === 2) {
          trunkBlocks += 1;
          expect(generatedBlock(seed, worldX, placement!.baseY - 1, worldZ)).not.toBe(0);
        }
        for (let y = placement!.baseY + 3; y < placement!.baseY + placement!.prefab.size[1]; y += 1) {
          if (generatedBlock(seed, worldX, y, worldZ) === 3) canopyBlocks += 1;
        }
      }
    }
    expect(trunkBlocks).toBe(3);
    expect(canopyBlocks).toBeGreaterThan(30);
  });

  it("executes through the transferable Web Worker protocol with no ambient state", () => {
    let posted: WorldgenResponse | undefined;
    let transfers: Transferable[] = [];
    const scope: WorldgenWorkerScope = {
      onmessage: null,
      postMessage(message, nextTransfers): void {
        posted = message;
        transfers = nextTransfers;
      },
    };
    installWorldgenWorker(scope);
    const request: WorldgenRequest = { type: "generate", requestId: 17, seed: 99, cx: 4, cy: 1, cz: 4 };
    scope.onmessage?.({ data: request } as MessageEvent<WorldgenRequest>);
    if (!posted) throw new Error("worker did not post a response");
    expect(posted.requestId).toBe(17);
    expect(new Uint16Array(posted.blocks).length).toBe(CHUNK_SIZE ** 3);
    expect(transfers).toEqual([posted.blocks, posted.light]);
    expect(new Uint16Array(posted.blocks)).toEqual(generate(99, 4, 1, 4).copyBlocks());
  });

  it("rejects mismatched, malformed, and unknown worker responses", async () => {
    class ControlledWorker implements WorldgenWorkerClient {
      onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      readonly requests: WorldgenRequest[] = [];

      postMessage(message: WorldgenRequest): void { this.requests.push(message); }
      terminate(): void { /* nothing to release in the protocol double */ }
      emit(value: unknown): void { this.onmessage?.({ data: value } as MessageEvent<unknown>); }
    }

    const worker = new ControlledWorker();
    const loader = new WorldgenChunkLoader(17, () => worker);
    const buffers = (): { blocks: ArrayBuffer; light: ArrayBuffer } => ({
      blocks: new Uint16Array(CHUNK_SIZE ** 3).buffer,
      light: new Uint16Array(CHUNK_SIZE ** 3).buffer,
    });

    const mismatched = loader.load({ cx: 4, cy: 1, cz: 5 });
    const firstRequest = worker.requests.at(-1);
    expect(firstRequest).toBeDefined();
    worker.emit({ type: "generated", requestId: firstRequest!.requestId, cx: 5, cy: 1, cz: 5, ...buffers() });
    await expect(mismatched).rejects.toThrow("different sub-chunk");

    const malformed = loader.load({ cx: 6, cy: 1, cz: 5 });
    const secondRequest = worker.requests.at(-1);
    expect(secondRequest).toBeDefined();
    worker.emit({ type: "wrong-type", requestId: secondRequest!.requestId, cx: 6, cy: 1, cz: 5, ...buffers() });
    await expect(malformed).rejects.toThrow("unexpected response type");

    const unknownVictim = loader.load({ cx: 7, cy: 1, cz: 5 });
    worker.emit({ type: "generated", requestId: 999_999, cx: 7, cy: 1, cz: 5, ...buffers() });
    await expect(unknownVictim).rejects.toThrow("unknown request id");
    loader.terminate();
  });

  it("loads chunks through the production entry in a real isolated worker", async () => {
    let entryUrl = "";
    const workerBundle = await bundleIsolatedEntry("./worker-thread-harness.ts", "worker-thread");
    const nativeWorker = new IsolatedWorker(workerBundle);
    const worker: WorldgenWorkerClient = {
      onmessage: null,
      onerror: null,
      postMessage(message): void { nativeWorker.postMessage(message); },
      terminate(): void { void nativeWorker.terminate(); },
    };
    nativeWorker.on("message", (data) => worker.onmessage?.({ data } as MessageEvent<unknown>));
    nativeWorker.on("error", (error) => worker.onerror?.({
      message: error instanceof Error ? error.message : "isolated worldgen worker failed",
    } as ErrorEvent));
    const loader = new WorldgenChunkLoader(99, (entry) => {
      entryUrl = entry.href;
      return worker;
    });
    const chunk = await loader.load({ cx: 4, cy: 1, cz: 4 });
    expect(entryUrl).toMatch(/\/src\/worldgen\/worker\.ts$/);
    expect(chunk.copyBlocks()).toEqual(generate(99, 4, 1, 4).copyBlocks());
    loader.terminate();
  }, 30_000);
});
