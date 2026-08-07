import * as THREE from "three";
import type { BlockRegistry } from "../../sim/world/types";
import type { PackedMeshGroup, RenderGroup } from "../meshing/types";
import type { BlockMeshDef } from "../meshing/types";

export interface BlockTextureArraySource {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly layers: number;
}

export interface BlockTextureManifestLayer {
  readonly index: number;
  readonly key: string;
  readonly variant: number;
  readonly file: string;
  readonly group: RenderGroup;
}

interface ManifestFace {
  readonly key: string;
  readonly variants: readonly number[];
}

const MANIFEST_FACES = ["top", "bottom", "front", "side"] as const;
const MANIFEST_GROUPS: readonly RenderGroup[] = ["opaque", "cutout", "transparent", "water"];

export interface BlockTextureManifest {
  readonly version: number;
  readonly size: number;
  readonly layerCount: number;
  readonly layers: readonly BlockTextureManifestLayer[];
  readonly blocks: Readonly<Record<string, Readonly<Record<"top" | "bottom" | "front" | "side", ManifestFace>>>>;
}

function assertManifest(value: unknown): asserts value is BlockTextureManifest {
  if (typeof value !== "object" || value === null) throw new TypeError("block texture manifest must be an object");
  const candidate = value as Partial<BlockTextureManifest>;
  if (candidate.version !== 1 || !Number.isInteger(candidate.size) || candidate.size! < 1
    || !Number.isInteger(candidate.layerCount) || candidate.layerCount! < 1
    || !Array.isArray(candidate.layers) || candidate.layers.length !== candidate.layerCount) {
    throw new TypeError("block texture manifest has an unsupported version, dimensions, or layer count");
  }
  const indices = new Set<number>();
  for (const [position, layer] of candidate.layers.entries()) {
    if (!Number.isInteger(layer.index) || layer.index < 0 || layer.index >= candidate.layerCount!
      || layer.index !== position
      || typeof layer.key !== "string" || layer.key.length === 0
      || !Number.isInteger(layer.variant) || layer.variant < 0
      || typeof layer.file !== "string" || layer.file.length === 0
      || !MANIFEST_GROUPS.includes(layer.group) || indices.has(layer.index)) {
      throw new TypeError("block texture manifest has an invalid layer entry");
    }
    indices.add(layer.index);
  }
  if (typeof candidate.blocks !== "object" || candidate.blocks === null) {
    throw new TypeError("block texture manifest is missing block face definitions");
  }
  for (const [blockName, block] of Object.entries(candidate.blocks)) {
    if (!blockName || typeof block !== "object" || block === null) {
      throw new TypeError("block texture manifest has an invalid block definition");
    }
    for (const faceName of MANIFEST_FACES) {
      const face = block[faceName];
      if (typeof face !== "object" || face === null || typeof face.key !== "string" || face.key.length === 0
        || !Array.isArray(face.variants) || face.variants.length === 0) {
        throw new TypeError(`block texture manifest is missing ${blockName}.${faceName}`);
      }
      for (const index of face.variants) {
        const layer = Number.isInteger(index) ? candidate.layers[index] : undefined;
        if (!layer || layer.index !== index || layer.key !== face.key) {
          throw new TypeError(`block texture manifest has invalid layer ${String(index)} for ${blockName}.${faceName}`);
        }
      }
    }
  }
}

/** Public validation seam used by tooling and tests before any GPU resources are allocated. */
export function validateBlockTextureManifest(value: unknown): BlockTextureManifest {
  assertManifest(value);
  return value;
}

function imageElement(url: URL): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () => resolve(image), { once: true });
    image.addEventListener("error", () => reject(new Error(`failed to load block texture ${url.pathname}`)), { once: true });
    image.src = url.href;
  });
}

async function imagePixels(url: URL, size: number): Promise<Uint8ClampedArray> {
  const source = url.protocol === "file:"
    ? await imageElement(url)
    : await (async () => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`failed to load block texture ${url.pathname}: ${response.status}`);
      return createImageBitmap(await response.blob(), {
        colorSpaceConversion: "none",
        premultiplyAlpha: "none",
      });
    })();
  try {
    if (source.width !== size || source.height !== size) {
      throw new RangeError(`block texture ${url.pathname} is ${source.width}x${source.height}, expected ${size}x${size}`);
    }
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("2D canvas is unavailable while decoding block textures");
    context.clearRect(0, 0, size, size);
    context.drawImage(source, 0, 0);
    return context.getImageData(0, 0, size, size).data;
  } finally {
    if (source instanceof ImageBitmap) source.close();
  }
}

function loadJson(url: URL): Promise<unknown> {
  if (url.protocol !== "file:") {
    return fetch(url).then((response) => {
      if (!response.ok) throw new Error(`failed to load block texture manifest: ${response.status}`);
      return response.json() as Promise<unknown>;
    });
  }
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("GET", url.href);
    request.addEventListener("load", () => {
      try {
        resolve(JSON.parse(request.responseText) as unknown);
      } catch (error) {
        reject(error);
      }
    }, { once: true });
    request.addEventListener("error", () => reject(new Error("failed to load block texture manifest")), { once: true });
    request.send();
  });
}

/** Loads the generated manifest and its PNG layers in explicit manifest order. */
export async function loadBlockTextureArray(
  manifestPath = "/textures/blocks/manifest.json",
  anisotropy = 1,
): Promise<{ readonly texture: THREE.DataArrayTexture; readonly manifest: BlockTextureManifest }> {
  const manifestUrl = new URL(manifestPath, location.href);
  const value = await loadJson(manifestUrl);
  const manifest = validateBlockTextureManifest(value);
  const baseUrl = new URL(".", manifestUrl);
  const pixels = await Promise.all(manifest.layers.map(async (layer) => ({
    index: layer.index,
    data: await imagePixels(new URL(layer.file, baseUrl), manifest.size),
  })));
  const data = new Uint8Array(manifest.size * manifest.size * manifest.layerCount * 4);
  const layerStride = manifest.size * manifest.size * 4;
  for (const layer of pixels) data.set(layer.data, layer.index * layerStride);
  return {
    texture: createBlockTexture({ data, width: manifest.size, height: manifest.size, layers: manifest.layerCount }, anisotropy),
    manifest,
  };
}

/**
 * The generated texture set is superseded by flat per-voxel colour
 * (docs/ART-DIRECTION.md §0) and is kept as a palette reference, so no new
 * textures are authored for blocks added after it. The vegetation blocks the
 * micro-voxel rework introduced borrow the leaf entry — like
 * `forest_ground_cover` already did — which keeps them in the same cutout
 * render group and keeps this loader's no-silent-fallback validation honest.
 */
const TEXTURE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  plains_grass: "grass",
  forest_ground_cover: "oak_leaves",
  grass_blade: "oak_leaves",
  flower_violet: "oak_leaves",
  flower_red: "oak_leaves",
  flower_orange: "oak_leaves",
});

function faceLayer(
  manifest: BlockTextureManifest,
  blockName: string,
  face: (typeof MANIFEST_FACES)[number],
  variant = 0,
): number {
  const textureName = TEXTURE_ALIASES[blockName] ?? blockName;
  const block = manifest.blocks[textureName];
  if (!block) throw new Error(`block texture manifest has no definition for registered block ${blockName}`);
  const variants = block[face].variants;
  const layer = variants[variant];
  if (layer === undefined) {
    throw new RangeError(`block texture manifest has no ${blockName}.${face} variant ${variant}`);
  }
  return layer;
}

function renderGroupForLayers(manifest: BlockTextureManifest, blockName: string, layers: readonly number[]): RenderGroup {
  const groups = new Set(layers.map((index) => manifest.layers[index]?.group));
  if (groups.has(undefined) || groups.size !== 1) {
    throw new Error(`block texture manifest gives ${blockName} inconsistent render groups`);
  }
  const group = groups.values().next().value;
  if (!group) throw new Error(`block texture manifest gives ${blockName} no render group`);
  return group;
}

/** Maps simulation block names to the generated manifest's directional layers. */
export function meshDefinitionsFromManifest(
  registry: BlockRegistry,
  manifest: BlockTextureManifest,
): BlockMeshDef[] {
  const definitions = registry.all.map((definition): BlockMeshDef => {
    if (definition.id === 0) {
      return { id: 0, opaque: false, group: "opaque", textureLayers: [0, 0, 0, 0, 0, 0] };
    }
    const variant = definition.name === "plains_grass" ? 1 : 0;
    const topVariant = definition.name === "plains_grass" ? 2 : variant;
    const layers = [
      faceLayer(manifest, definition.name, "side", variant),
      faceLayer(manifest, definition.name, "side", variant),
      faceLayer(manifest, definition.name, "top", topVariant),
      faceLayer(manifest, definition.name, "bottom", variant),
      faceLayer(manifest, definition.name, "front", variant),
      faceLayer(manifest, definition.name, "side", variant),
    ] as const;
    return {
      id: definition.id,
      opaque: definition.opaque,
      group: renderGroupForLayers(manifest, definition.name, layers),
      textureLayers: layers,
    };
  });
  return definitions;
}

/** Builds the required sampler2DArray texture; no atlas coordinates are used. */
export function createBlockTexture(source: BlockTextureArraySource, anisotropy = 1): THREE.DataArrayTexture {
  if (source.data.length !== source.width * source.height * source.layers * 4) {
    throw new RangeError("block texture array must contain width × height × layers RGBA texels");
  }
  const texture = new THREE.DataArrayTexture(source.data, source.width, source.height, source.layers);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.max(1, anisotropy);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

const VERTEX_SHADER = `
precision highp float;
precision highp int;
in uint attr0;
in uint attr1;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
out vec2 vUv;
flat out uint vLayer;
out vec4 vLight;
out float vAo;
out vec3 vNormal;
out float vFogDepth;

void main() {
  vec3 p = vec3(float(attr0 & 63u), float((attr0 >> 6u) & 63u), float((attr0 >> 12u) & 63u));
  uint normal = (attr0 >> 18u) & 7u;
  uint ao = (attr0 >> 21u) & 3u;
  vLayer = attr1 & 4095u;
  vLight = vec4(
    float((attr1 >> 12u) & 15u),
    float((attr1 >> 16u) & 15u),
    float((attr1 >> 20u) & 15u),
    float((attr1 >> 24u) & 15u)
  ) / 15.0;
  vAo = float(ao) / 3.0;
  if (normal == 0u) { vNormal = vec3(1,0,0); vUv = p.zy; }
  else if (normal == 1u) { vNormal = vec3(-1,0,0); vUv = p.yz; }
  else if (normal == 2u) { vNormal = vec3(0,1,0); vUv = p.zx; }
  else if (normal == 3u) { vNormal = vec3(0,-1,0); vUv = p.xz; }
  else if (normal == 4u) { vNormal = vec3(0,0,1); vUv = p.xy; }
  else { vNormal = vec3(0,0,-1); vUv = p.yx; }
  vec4 viewPosition = modelViewMatrix * vec4(p, 1.0);
  vFogDepth = length(viewPosition.xyz);
  gl_Position = projectionMatrix * viewPosition;
}`;

const FRAGMENT_SHADER = `
precision highp float;
precision highp int;
precision highp sampler2DArray;
uniform sampler2DArray blockTextures;
uniform vec3 sunDirection;
uniform vec3 sunColor;
uniform vec3 ambientColor;
uniform float alphaCutoff;
uniform float aoStrength;
uniform vec3 fogColor;
uniform float fogDensity;
uniform float horizonFogDensity;
in vec2 vUv;
flat in uint vLayer;
in vec4 vLight;
in float vAo;
in vec3 vNormal;
in float vFogDepth;
out vec4 outColor;

void main() {
  vec4 texel = texture(blockTextures, vec3(vUv, float(vLayer)));
  if (texel.a < alphaCutoff) discard;
  float sun = max(0.0, dot(normalize(vNormal), normalize(sunDirection))) * vLight.x;
  vec3 blockLight = vLight.yzw;
  vec3 lighting = ambientColor + sunColor * sun + blockLight;
  // The classic three-neighbour voxel AO curve deliberately keeps the deepest
  // corner dark enough to read beneath foliage and at concave masonry joins.
  float ao = mix(1.0, mix(1.0, 0.42, vAo), aoStrength);
  vec3 litColor = texel.rgb * lighting * ao;
  float distanceFog = 1.0 - exp(-pow(fogDensity * vFogDepth, 2.0));
  float horizonFog = 1.0 - exp(-pow(horizonFogDensity * max(0.0, vFogDepth - 72.0), 2.0));
  float fogFactor = clamp(1.0 - (1.0 - distanceFog) * (1.0 - horizonFog * 0.38), 0.0, 1.0);
  outColor = vec4(mix(litColor, fogColor, fogFactor), texel.a);
}`;

export class BlockMaterialSet {
  readonly texture: THREE.DataArrayTexture;
  readonly opaque: THREE.RawShaderMaterial;
  readonly cutout: THREE.RawShaderMaterial;
  readonly transparent: THREE.RawShaderMaterial;
  readonly water: THREE.RawShaderMaterial;

  constructor(texture: THREE.DataArrayTexture) {
    this.texture = texture;
    this.opaque = this.createMaterial("opaque");
    this.cutout = this.createMaterial("cutout");
    this.transparent = this.createMaterial("transparent");
    this.water = this.createMaterial("water");
  }

  material(group: RenderGroup): THREE.RawShaderMaterial {
    return this[group];
  }

  setSun(direction: THREE.Vector3, color: THREE.Color, ambient: THREE.Color): void {
    for (const material of [this.opaque, this.cutout, this.transparent, this.water]) {
      material.uniforms["sunDirection"]!.value.copy(direction);
      material.uniforms["sunColor"]!.value.copy(color);
      material.uniforms["ambientColor"]!.value.copy(ambient);
    }
  }

  setFog(color: THREE.Color, density: number, horizonDensity = density * 1.7): void {
    for (const material of [this.opaque, this.cutout, this.transparent, this.water]) {
      material.uniforms["fogColor"]!.value.copy(color);
      material.uniforms["fogDensity"]!.value = density;
      material.uniforms["horizonFogDensity"]!.value = horizonDensity;
    }
  }

  setAmbientOcclusion(enabled: boolean): void {
    for (const material of [this.opaque, this.cutout, this.transparent, this.water]) {
      material.uniforms["aoStrength"]!.value = enabled ? 1 : 0;
    }
  }

  dispose(): void {
    this.opaque.dispose();
    this.cutout.dispose();
    this.transparent.dispose();
    this.water.dispose();
    this.texture.dispose();
  }

  private createMaterial(group: RenderGroup): THREE.RawShaderMaterial {
    const blended = group === "transparent" || group === "water";
    return new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: {
        blockTextures: { value: this.texture },
        sunDirection: { value: new THREE.Vector3(0.4, 0.8, 0.2) },
        sunColor: { value: new THREE.Color(0xffffff) },
        ambientColor: { value: new THREE.Color(0.3, 0.34, 0.42) },
        alphaCutoff: { value: group === "cutout" ? 0.5 : 0.001 },
        aoStrength: { value: 1 },
        fogColor: { value: new THREE.Color(0x92b8d8) },
        fogDensity: { value: 0.006 },
        horizonFogDensity: { value: 0.01 },
      },
      transparent: blended,
      depthWrite: !blended,
      side: group === "water" ? THREE.DoubleSide : THREE.FrontSide,
    });
  }
}

export function geometryFromPackedMesh(group: PackedMeshGroup): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const first = new THREE.Uint32BufferAttribute(new Uint32Array(group.attr0), 1);
  const second = new THREE.Uint32BufferAttribute(new Uint32Array(group.attr1), 1);
  first.gpuType = THREE.IntType;
  second.gpuType = THREE.IntType;
  geometry.setAttribute("attr0", first);
  geometry.setAttribute("attr1", second);
  geometry.setIndex(new THREE.Uint32BufferAttribute(new Uint32Array(group.indices), 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(16, 16, 16), Math.sqrt(3) * 16);
  return geometry;
}
