import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { branchTree } from './branchTree';
import { atlases as sheets } from './treeAtlas';
import { prepareFoliage } from './foliageShader';
import * as THREE from 'three';

const atlases = new Map<string, Promise<THREE.Texture>>();

// Reuse the local photographic sheets by climate. Each sheet contains
// two families with four different crowns each.
export function forestRegion(id?: string, style?: string) {
  if (style === 'alpine') return 'red-bull-ring';
  if (style === 'eucalyptus') return 'albert-park';
  if (style === 'tropical') return 'buddh';
  if (style || !id) return;
  if (sheets[id]) return id;
  if (['district-09','district-30'].includes(id)) return 'red-bull-ring';
  if (['district-06','district-11','district-25','district-26','district-27'].includes(id)) return 'albert-park';
  if (['district-08','district-12','district-13','district-14','district-15','district-18','district-19','district-22','district-28'].includes(id)) return 'buddh';
}

export function loadForestAtlas(id?: string, style?: string): Promise<THREE.Texture> {
  const circuit = forestRegion(id,style);
  const name = circuit ? `${circuit}-trees` : 'ardennes-trees';
  const cached = atlases.get(name);
  if (cached) return cached;
  const loading = new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}assets/terrain/${name}.webp`)
    .then(texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 12;
      texture.userData.region = circuit;
      return texture;
    }).catch(error => {
      atlases.delete(name);
      throw error;
    });
  atlases.set(name, loading);
  return loading;
}

// Offset upright layers break up the outline around the crossed silhouettes.
export function forestCardGeometry(detail: 0 | 1 | 2, seed = 77): THREE.BufferGeometry {
  // Keep both silhouettes in one instanced draw only in the near field.
  if (detail === 2) {
    const limbs = branchTree(seed), cards = forestCardGeometry(1);
    const merged = mergeGeometries([limbs,cards])!;
    limbs.dispose();
    cards.dispose();
    return merged;
  }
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

  // The two far planes stay in exactly the same place as detail fades.
  addCard(0,0,1.05,1.10);
  addCard(Math.PI/2,0,1.05,1.10);
  if (detail > 0) {
    addCard(Math.PI/4,1,0.96,1.06);
    addCard(-Math.PI/4,1,0.83,1.03,0.02,0.12,-0.14);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('firPosition', geometry.getAttribute('position'));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('treeLayer', new THREE.Float32BufferAttribute(layers, 1));
  geometry.setIndex(indices);
  return geometry;
}

export function forestCardMaterials(map: THREE.Texture) {
  const sheet = sheets[map.userData.region];
  const rects = sheet?.trees.map(([l,t,r,b]) => new THREE.Vector4(
    (l+1)/1254, 1-(b-1)/1254, (r-l-2)/1254, (b-t-2)/1254));
  const parameters = { map, alphaTest: 0.43, side: THREE.DoubleSide };
  const material = new THREE.MeshBasicMaterial(parameters);
  const depth = new THREE.MeshDepthMaterial({ ...parameters, depthPacking: THREE.RGBADepthPacking });

  const eye = new THREE.Vector3();
  const ranges = new THREE.Vector3(137,245,1900);
  const useCards = (shader: THREE.WebGLProgramParametersWithUniforms, color: boolean) => {
    shader.uniforms.treeEye = {value:eye};
    shader.uniforms.treeRanges = {value:ranges};
    if (rects) {
      shader.uniforms.treeRects = {value:rects};
      shader.uniforms.regionalPine = {value:map.userData.region === 'red-bull-ring'};
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        ${rects ? 'uniform vec4 treeRects[8]; uniform bool regionalPine;' : ''}
        uniform vec3 treeEye, treeRanges;
        varying vec2 treeCoverage;
        attribute float treeLayer;
        attribute vec3 firPosition;
        varying vec3 vTreeMask;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vTreeMask = vec3(uv.y, treeLayer,uv.x);
        float metres = distance(instanceMatrix[3].xyz, treeEye);
        float end3D = treeRanges.x * (0.86 + instanceColor.z*0.14);
        float cardShare = smoothstep(end3D*0.48,end3D,metres);
        float extent = treeLayer < 0.5 ? treeRanges.z : treeRanges.y;
        float fade = 1.0-smoothstep(extent*0.78,extent,metres);
        // Overlap the two masks slightly so differences in outline do not
        // hollow out the crown. Standard depth testing keeps the nearer leaf.
        float overlap = 0.82*cardShare*(1.0-cardShare);
        treeCoverage = treeLayer > 1.5 ? vec2(cardShare-overlap,1.0) : vec2(0.0,(cardShare+overlap)*fade);
        ${color ? '' : 'treeCoverage.y *= 1.0-smoothstep(62.0,92.0,metres);'}
        float species = instanceColor.x >= 4.0 ? instanceColor.x - 2.0 : instanceColor.x;
        vec2 tile = vec2(mod(species, 2.0), 1.0 - floor(species / 2.0));
        vec2 treeUv = mix(vec2(0.005), vec2(0.995), uv);
        vec2 crownScale = vec2(1.0);
        bool conifer = ${rects ? 'regionalPine' : 'species < 1.5'};
        if (treeLayer > 2.5) {
          // Sample only the leafy part of the atlas, keeping the outer cutout.
          treeUv.y = mix(conifer ? 0.14 : 0.29, 0.995, uv.y);
          ${rects ? '' : 'if (conifer) treeUv.x = 0.5 + (treeUv.x-0.5)*0.71;'}
          if (mod(treeLayer,2.0)>0.5) treeUv.x = 1.0-treeUv.x;
        }
        if (treeLayer < 1.5 && instanceColor.z > 0.5) treeUv.x = 1.0-treeUv.x;
        ${rects ? `
          int variant = int(mod(species,2.0)*4.0 + mod(floor(min(instanceColor.z,0.999)*4.0)+max(0.0,treeLayer-3.0),4.0));
          vec4 rect = treeRects[variant];
          crownScale.x = clamp(rect.z/rect.w,0.45,1.0);
          vMapUv = rect.xy + rect.zw * treeUv;
        ` : 'vMapUv = (tile + treeUv) * 0.5;'}`);
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      if (treeLayer > 1.5) {
        if (conifer) transformed = firPosition;
        float yaw = instanceColor.z*4.0*transformed.y;
        transformed.xz = mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw))*transformed.xz;
        transformed.xz *= 0.79+fract(instanceColor.z*9.7)*0.28;
        transformed.y *= 1.06;
      }
      if (treeLayer > 0.5 && treeLayer < 1.5) {
        float yaw = (instanceColor.z-0.5)*1.3;
        transformed.xz = mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw))*transformed.xz;
      }
      if (treeLayer < 1.5) {
        transformed.xz *= crownScale.x * mix(0.76,1.04,fract(instanceColor.z*7.1));
      }
      transformed.x += transformed.y * (instanceColor.z-0.5)*0.055;
      transformed *= vec3(1.07,1.18,1.07);
    `).replace('#include <project_vertex>', `#include <project_vertex>
      if (treeCoverage.y <= treeCoverage.x) gl_Position = vec4(2.,2.,2.,1.);
    `);
    if (color) {
      // Identify only depth-tested, alpha-cutout leaves in the HDR scene.
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
        '#include <opaque_fragment>\n gl_FragColor.a = 2.0;');
      // Interpolate canopy lighting from the card corners. Both sun positions
      // share an azimuth, so the bright side stays fixed as the camera turns.
      shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', `
        vec3 branch = mat3(instanceMatrix) * vec3(position.x, 0.0, position.z);
        float facing = clamp(dot(branch.xz, vec2(-0.81, 0.59)) * 0.035, -0.23, 0.23);
        float light = instanceColor.y * (0.56 + 0.68 * uv.y + facing) * (1.0 - 0.20 * min(treeLayer,1.0));
        if (treeLayer > 1.5) {
          vec3 local = conifer ? firPosition : position;
          float yaw = instanceColor.z*4.0*local.y;
          vec2 side = mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw))*local.xz;
          vec3 outward = normalize(mat3(instanceMatrix)*vec3(side.x,0.04+local.y*0.12,side.y));
          float sun = max(dot(outward,vec3(-0.68,0.54,0.49)),0.0);
          float sky = smoothstep(0.0,1.0,local.y);
          light = instanceColor.y * (0.29+0.57*sky+0.66*sun) * (0.71+0.39*uv.y);
          if (treeLayer < 2.5) light *= 0.58 + 0.25*cos(uv.x*6.28);
        }
        vec3 leaves = mix(vec3(0.72,0.88,1.04),vec3(1.19,1.04,0.73),instanceColor.z);
        if (instanceColor.x > 3.5) {
          vec3 autumn = mix(vec3(1.8, 0.84, 0.49), vec3(2.11, 1.03, 0.52), instanceColor.z);
          leaves = mix(vec3(1.0), autumn, uv.y);
        }
        vColor = leaves * light;
      `);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vTreeMask;
        varying vec2 treeCoverage;`)
      .replace('#include <map_fragment>', `
        // A stable screen-space hash avoids repeating diagonal lines.
        if (treeCoverage.x > 0.0 || treeCoverage.y < 1.0) {
          vec3 h = fract(gl_FragCoord.xyx * vec3(.1031,.1030,.0973));
          h += dot(h,h.yzx+33.33);
          float coverage = fract((h.x+h.y)*h.z);
          if (coverage < treeCoverage.x || coverage >= treeCoverage.y) discard;
        }
        vec4 foliage = texture2D(map, vMapUv, -0.48);
        if (vTreeMask.y > 1.5 && vTreeMask.y < 2.5) {
          float bark = 0.76 + 0.14 * sin(111.0*vTreeMask.z + sin(8.0*vTreeMask.x))
                        + 0.09 * cos(274.0*vTreeMask.z - 1.8*sin(14.0*vTreeMask.x));
          foliage = vec4(vec3(0.18,0.105,0.055)*bark,1.0);
        }
        else if (vTreeMask.y > 2.5) {
          vec2 edge = abs(vTreeMask.zx - 0.5)*2.0;
          float shape = dot(edge,edge) + 0.10*sin(vTreeMask.x*45.0)*cos(vTreeMask.z*36.0);
          foliage.a *= 1.0 - smoothstep(0.7,1.0,shape);
        }
        else if (vTreeMask.y > 0.5) foliage.a *= smoothstep(0.33, 0.49, vTreeMask.x);
        ${color ? 'foliage.g = min(foliage.g, max(foliage.r * 1.65, foliage.b * 2.6) + 0.035);' : ''}
        diffuseColor *= foliage;`);
  };
  prepareFoliage(material, depth, (shader, shadow) => useCards(shader, !shadow));
  material.customProgramCacheKey = () => 'forest-cards-color-' + Boolean(rects);
  depth.customProgramCacheKey = () => 'forest-cards-depth-' + Boolean(rects);
  return { material, depth, eye, ranges };
}
