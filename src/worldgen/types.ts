import type { BlockId } from "../sim/world/types";

export type BiomeId =
  | "forest"
  | "plains"
  | "coast"
  | "mountains"
  | "swamp"
  | "desert"
  | "tundra"
  | "badlands"
  | "volcanic"
  | "highlands"
  | "marsh"
  | "ancient-woods";

export type SiteKind =
  | "village"
  | "ruin"
  | "harbor"
  | "castle"
  | "enemy-camp"
  | "dungeon-mouth"
  | "farm";

export interface SiteSlot {
  readonly id: number;
  readonly kind: SiteKind;
  readonly x: number;
  readonly z: number;
  readonly prefabId: string | null;
  readonly rotation: 0 | 1 | 2 | 3;
}

/** Data-driven site choice used by a region-set definition. */
export interface SiteChoice {
  readonly kind: SiteKind;
  readonly prefabId: string | null;
  readonly weight: number;
}

/**
 * Everything that varies with a biome during graph construction lives here.
 * Adding a biome to a region set is therefore data, not a generator branch.
 */
export interface RegionBiomeDefinition {
  readonly biome: BiomeId;
  readonly weight: number;
  readonly siteCount: readonly [minimum: number, maximum: number];
  readonly sites: readonly SiteChoice[];
}

export interface RegionSetDefinition {
  readonly id: string;
  readonly coastDistance: number;
  readonly coast: RegionBiomeDefinition;
  readonly interior: readonly RegionBiomeDefinition[];
}

export interface RegionNode {
  readonly id: number;
  readonly gridX: number;
  readonly gridZ: number;
  readonly centerX: number;
  readonly centerZ: number;
  readonly biome: BiomeId;
  readonly sites: readonly SiteSlot[];
}

export interface RegionGraph {
  readonly seed: number;
  readonly extent: number;
  readonly regionSetId: string;
  readonly cellsPerAxis: number;
  readonly regions: readonly RegionNode[];
}

export interface BiomeWeight {
  readonly biome: BiomeId;
  readonly weight: number;
}

export interface TerrainSample {
  readonly height: number;
  /** 0 outside a river, rising to 1 at the channel's centre line. */
  readonly river: number;
  /** Water surface for the channel, in voxels. Only meaningful when river > 0. */
  readonly riverSurface: number;
  readonly biome: BiomeId;
  readonly biomeWeights: readonly BiomeWeight[];
  readonly edgeDistance: number;
  readonly oceanShelf: boolean;
  readonly edgeCliff: boolean;
}

/**
 * A compact authored structure. Blocks are relative to the south-west floor
 * corner. A complete y=0 floor lets the generic stamper add foundations.
 */
export interface StructurePrefab {
  readonly id: string;
  readonly size: readonly [number, number, number];
  readonly foundationBlock: BlockId;
  readonly blocks: readonly StructureBlock[];
}

export interface StructureBlock {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly block: BlockId;
}

export interface PlacedStructure {
  readonly siteId: number;
  readonly prefab: StructurePrefab;
  readonly originX: number;
  readonly baseY: number;
  readonly originZ: number;
  readonly rotation: 0 | 1 | 2 | 3;
}

export type CavePass = "solid" | "worm" | "cavern" | "entrance";

export interface CaveEntrance {
  readonly x: number;
  readonly z: number;
  readonly surfaceY: number;
  readonly networkY: number;
}

export interface WorldgenRequest {
  readonly type: "generate";
  readonly requestId: number;
  readonly seed: number;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
}

export interface WorldgenResponse {
  readonly type: "generated";
  readonly requestId: number;
  readonly cx: number;
  readonly cy: number;
  readonly cz: number;
  readonly blocks: ArrayBuffer;
  readonly light: ArrayBuffer;
}
