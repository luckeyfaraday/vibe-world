import * as THREE from "three";
import type { PackedMeshGroup, RenderGroup } from "../meshing/types";

export interface BlockTextureArraySource {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly layers: number;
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
  vAo = 1.0 - float(ao) * 0.16;
  if (normal == 0u) { vNormal = vec3(1,0,0); vUv = p.zy; }
  else if (normal == 1u) { vNormal = vec3(-1,0,0); vUv = p.yz; }
  else if (normal == 2u) { vNormal = vec3(0,1,0); vUv = p.zx; }
  else if (normal == 3u) { vNormal = vec3(0,-1,0); vUv = p.xz; }
  else if (normal == 4u) { vNormal = vec3(0,0,1); vUv = p.xy; }
  else { vNormal = vec3(0,0,-1); vUv = p.yx; }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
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
in vec2 vUv;
flat in uint vLayer;
in vec4 vLight;
in float vAo;
in vec3 vNormal;
out vec4 outColor;

void main() {
  vec4 texel = texture(blockTextures, vec3(vUv, float(vLayer)));
  if (texel.a < alphaCutoff) discard;
  float sun = max(0.0, dot(normalize(vNormal), normalize(sunDirection))) * vLight.x;
  vec3 blockLight = vLight.yzw;
  vec3 lighting = ambientColor + sunColor * sun + blockLight;
  outColor = vec4(texel.rgb * lighting * vAo, texel.a);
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
