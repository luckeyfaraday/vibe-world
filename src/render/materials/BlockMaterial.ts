import * as THREE from "three";
import type { BlockRegistry } from "../../sim/world/types";
import type { BlockMeshDef, PackedMeshGroup, RenderGroup } from "../meshing/types";
import { colorForBlockName } from "./palette";

/**
 * Mesh definitions for a block registry: albedo and render group per block.
 *
 * There is no texture atlas any more. The references are a flat-colour
 * micro-voxel world whose richness comes from per-voxel shade variation, and an
 * atlas gives the opposite — one uniform colour per block type, which renders
 * as plastic no matter how good the lighting is. The generated PNG set and its
 * manifest were deleted with the loader that read them.
 */
export function meshDefinitionsFromRegistry(registry: BlockRegistry): BlockMeshDef[] {
  return registry.all.map((definition): BlockMeshDef => {
    const palette = colorForBlockName(definition.name);
    return {
      id: definition.id,
      opaque: definition.opaque,
      group: definition.name === "water" ? "water" : definition.opaque ? "opaque" : "transparent",
      color: palette.rgb,
      colorJitter: palette.jitter,
      columnShade: palette.columnShade ?? false,
      sway: palette.sway ?? false,
    };
  });
}

const VERTEX_SHADER = `
precision highp float;
precision highp int;
in uint attr0;
in uint attr1;
in uint attr2;
uniform mat4 modelViewMatrix;
uniform mat4 modelMatrix;
uniform mat4 projectionMatrix;
uniform float time;
uniform float windStrength;
out vec3 vColor;
out vec4 vLight;
out float vAo;
out vec3 vNormal;
out float vFogDepth;

void main() {
  vec3 p = vec3(float(attr0 & 63u), float((attr0 >> 6u) & 63u), float((attr0 >> 12u) & 63u));
  uint normal = (attr0 >> 18u) & 7u;
  uint ao = (attr0 >> 21u) & 3u;
  vColor = vec3(
    float((attr2 >> 16u) & 255u),
    float((attr2 >> 8u) & 255u),
    float(attr2 & 255u)
  ) / 255.0;
  vLight = vec4(
    float((attr1 >> 12u) & 15u),
    float((attr1 >> 16u) & 15u),
    float((attr1 >> 20u) & 15u),
    float((attr1 >> 24u) & 15u)
  ) / 15.0;
  vAo = float(ao) / 3.0;
  if (normal == 0u) { vNormal = vec3(1,0,0); }
  else if (normal == 1u) { vNormal = vec3(-1,0,0); }
  else if (normal == 2u) { vNormal = vec3(0,1,0); }
  else if (normal == 3u) { vNormal = vec3(0,-1,0); }
  else if (normal == 4u) { vNormal = vec3(0,0,1); }
  else { vNormal = vec3(0,0,-1); }
  // Wind. Driven by world position so gusts travel across the meadow as one
  // field instead of each chunk waving to its own beat, and scaled by the sway
  // nibble so a blade bends at the tip and stays rooted.
  // Rise above the blade's root in voxels. Quadratic, so the bend is almost
  // nothing near the ground and grows toward the tip: that is the shape grass
  // actually takes, and it keeps any residual mismatch between neighbouring
  // blades far below a pixel down where they meet the ground.
  float rise = float(attr1 & 15u);
  float sway = rise * rise / 64.0;
  if (sway > 0.0) {
    vec3 worldPosition = (modelMatrix * vec4(p, 1.0)).xyz;
    float gust = 0.65 + 0.35 * sin(worldPosition.x * 0.012 + worldPosition.z * 0.009 + time * 0.55);
    float phase = worldPosition.x * 0.09 + worldPosition.z * 0.11 + time * 2.1;
    float bend = sway * windStrength * gust;
    p.x += sin(phase) * bend;
    p.z += sin(phase * 0.77 + 1.3) * bend * 0.7;
  }
  vec4 viewPosition = modelViewMatrix * vec4(p, 1.0);
  vFogDepth = length(viewPosition.xyz);
  gl_Position = projectionMatrix * viewPosition;
}`;

const FRAGMENT_SHADER = `
precision highp float;
precision highp int;
uniform vec3 sunDirection;
uniform vec3 sunColor;
uniform vec3 ambientColor;
uniform float aoStrength;
uniform float surfaceAlpha;
uniform vec3 fogColor;
uniform float fogDensity;
uniform float horizonFogDensity;
in vec3 vColor;
in vec4 vLight;
in float vAo;
in vec3 vNormal;
in float vFogDepth;
out vec4 outColor;

void main() {
  float sky = vLight.x;
  float sun = max(0.0, dot(normalize(vNormal), normalize(sunDirection))) * sky;
  vec3 blockLight = vLight.yzw;
  // Ambient is the sky, so it has to be occluded by the sky channel too. Left
  // unoccluded it puts a hard floor under every surface and a forest canopy
  // makes no difference to the ground beneath it — which is the opposite of the
  // references, where that shade is most of the depth in the image. The
  // residual term is bounced light, which does reach under a crown.
  vec3 lighting = ambientColor * (0.42 + 0.58 * sky) + sunColor * (sun * 0.72) + blockLight;
  // The classic three-neighbour voxel AO curve deliberately keeps the deepest
  // corner dark enough to read beneath foliage and at concave masonry joins.
  // Deeper and wider than a pure three-neighbour curve. Contact shading is
  // most of what gives a flat-coloured voxel world its form, and at eight
  // voxels to the metre there are a great many contacts.
  float ao = mix(1.0, mix(1.0, 0.3, pow(vAo, 0.75)), aoStrength);
  vec3 litColor = vColor * lighting * ao;
  float distanceFog = 1.0 - exp(-pow(fogDensity * vFogDepth, 2.0));
  float horizonFog = 1.0 - exp(-pow(horizonFogDensity * max(0.0, vFogDepth - 72.0), 2.0));
  float fogFactor = clamp(1.0 - (1.0 - distanceFog) * (1.0 - horizonFog * 0.38), 0.0, 1.0);
  outColor = vec4(mix(litColor, fogColor, fogFactor), surfaceAlpha);
}`;

export class BlockMaterialSet {
  readonly opaque: THREE.RawShaderMaterial;
  readonly cutout: THREE.RawShaderMaterial;
  readonly transparent: THREE.RawShaderMaterial;
  readonly water: THREE.RawShaderMaterial;

  constructor() {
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

  /** Advances the wind. Call once per frame with seconds since start. */
  setTime(seconds: number): void {
    for (const material of [this.opaque, this.cutout, this.transparent, this.water]) {
      material.uniforms["time"]!.value = seconds;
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
  }

  private createMaterial(group: RenderGroup): THREE.RawShaderMaterial {
    const blended = group === "transparent" || group === "water";
    return new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: {
        sunDirection: { value: new THREE.Vector3(0.4, 0.8, 0.2) },
        sunColor: { value: new THREE.Color(0xffffff) },
        ambientColor: { value: new THREE.Color(0.3, 0.34, 0.42) },
        aoStrength: { value: 1 },
        time: { value: 0 },
        // In voxels: a blade tip travels about a quarter of a metre.
        windStrength: { value: 2.0 },
        surfaceAlpha: { value: group === "water" ? 0.72 : group === "transparent" ? 0.55 : 1 },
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
  const third = new THREE.Uint32BufferAttribute(new Uint32Array(group.attr2), 1);
  first.gpuType = THREE.IntType;
  second.gpuType = THREE.IntType;
  third.gpuType = THREE.IntType;
  geometry.setAttribute("attr0", first);
  geometry.setAttribute("attr1", second);
  geometry.setAttribute("attr2", third);
  geometry.setIndex(new THREE.Uint32BufferAttribute(new Uint32Array(group.indices), 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(16, 16, 16), Math.sqrt(3) * 16);
  return geometry;
}
