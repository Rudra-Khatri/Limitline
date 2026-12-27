import { prepareFoliage } from './foliageShader';
import * as THREE from 'three';

const atlases = new Map<string, Promise<THREE.Texture>>();

export function loadForestAtlas(circuit?: string): Promise<THREE.Texture> {
  const name = circuit ? `${circuit}-trees` : 'ardennes-trees';
  const cached = atlases.get(name);
  if (cached) return cached;
  const loading = new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}assets/terrain/${name}.webp`)
    .then(texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      return texture;
    }).catch(error => {
      atlases.delete(name);
      throw error;
    });
  // Keep only the editor atlas in memory across sessions. The browser's
  // asset cache handles returning to a previously visited venue.
  if (!circuit) atlases.set(name, loading);
  return loading;
}

// Offset upright layers break up the outline around the crossed silhouettes.
export function forestCardGeometry(detail: 0 | 1 | 2): THREE.BufferGeometry {
  const positions: number[] = [], uv: number[] = [], layers: number[] = [], indices: number[] = [];

  const addCard = (angle: number, kind: 0 | 1, width: number, height: number,
    elevation = 0, offset = 0, pitch = 0) => {
    const start = positions.length / 3;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const x = (u - 0.5) * width;
      const rise = v * height;
      const y = elevation + rise * Math.cos(pitch);
      const z = offset + rise * Math.sin(pitch);
      positions.push(x * cos - z * sin, y, x * sin + z * cos);
      uv.push(u, v);
      layers.push(kind);
    }
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  };

  const vertical = detail === 2 ? 3 : 2;
  for (let i = 0; i < vertical; i++) {
    addCard(i * Math.PI / vertical, 0, 1.05, 1.10);
  }
  if (detail > 0) addCard(0.58, 1, 0.83, 1.03, 0.02, 0.12, -0.14);
  if (detail === 2) addCard(2.18, 1, 0.80, 1.08, -0.03, -0.10, 0.17);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('treeLayer', new THREE.Float32BufferAttribute(layers, 1));
  geometry.setIndex(indices);
  return geometry;
}

export function forestCardMaterials(map: THREE.Texture) {
  const parameters = { map, alphaTest: 0.49, side: THREE.DoubleSide };
  const material = new THREE.MeshBasicMaterial(parameters);
  const depth = new THREE.MeshDepthMaterial({ ...parameters, depthPacking: THREE.RGBADepthPacking });

  const useCards = (shader: THREE.WebGLProgramParametersWithUniforms, color: boolean) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float treeLayer;
        varying vec2 vTreeMask;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vTreeMask = vec2(uv.y, treeLayer);
        float species = instanceColor.x >= 4.0 ? instanceColor.x - 2.0 : instanceColor.x;
        vec2 tile = vec2(mod(species, 2.0), 1.0 - floor(species / 2.0));
        vec2 treeUv = mix(vec2(0.005), vec2(0.995), uv);
        vMapUv = (tile + treeUv) * 0.5;`);
    if (color) {
      // Interpolate canopy lighting from the card corners. Both sun positions
      // share an azimuth, so the bright side stays fixed as the camera turns.
      shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', `
        vec3 branch = mat3(instanceMatrix) * vec3(position.x, 0.0, position.z);
        float facing = clamp(dot(branch.xz, vec2(-0.81, 0.59)) * 0.035, -0.23, 0.23);
        float light = instanceColor.y * (0.56 + 0.68 * uv.y + facing) * (1.0 - 0.20 * treeLayer);
        vec3 leaves = vec3(0.86 + instanceColor.z * 0.15, 0.93, 0.99 + instanceColor.z * 0.17);
        if (instanceColor.x > 3.5) {
          vec3 autumn = mix(vec3(1.8, 0.84, 0.49), vec3(2.11, 1.03, 0.52), instanceColor.z);
          leaves = mix(vec3(1.0), autumn, uv.y);
        }
        vColor = leaves * light;
      `);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec2 vTreeMask;`)
      .replace('#include <map_fragment>', `
        vec4 foliage = texture2D(map, vMapUv);
        if (vTreeMask.y > 0.5) foliage.a *= smoothstep(0.33, 0.49, vTreeMask.x);
        ${color ? 'foliage.g = min(foliage.g, max(foliage.r * 1.65, foliage.b * 2.6) + 0.035);' : ''}
        diffuseColor *= foliage;`);
  };
  prepareFoliage(material, depth, (shader, shadow) => useCards(shader, !shadow));
  material.customProgramCacheKey = () => 'forest-cards-color';
  depth.customProgramCacheKey = () => 'forest-cards-depth';
  return { material, depth };
}
