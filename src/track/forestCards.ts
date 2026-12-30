import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { branchTree } from './branchTree';
import { atlases as sheets } from './treeAtlas';
import { prepareFoliage } from './foliageShader';
import { aerialPerspective } from '../graphics/atmosphere';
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
  addCard(0,0,1.08,1.12);
  addCard(Math.PI/2,0,1.08,1.12);
  if (detail > 0) {
    addCard(Math.PI/4,1,1.02,1.09);
    addCard(-Math.PI/4,1,0.92,1.06,0.02,0.12,-0.14);
    // Softly pitched upper umbrella boughs close hollow cross-card slots from chase/elevated views.
    addCard(Math.PI/6,1,0.90,0.72,0.40,0.06,0.56);
    addCard(-Math.PI/3,1,0.88,0.68,0.52,-0.06,-0.52);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('firPosition', geometry.getAttribute('position'));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('treeLayer', new THREE.Float32BufferAttribute(layers, 1));
  geometry.setIndex(indices);
  return geometry;
}

// Exact normalized WebGL V ranges (0=bottom, 1=top) for the pre-baked dense panorama
// strips inside each 1254x1254 regional tree sheet (1px inset prevents bleed).
export const PANORAMA_BANDS: Readonly<Record<string, readonly [readonly [number, number], readonly [number, number]]>> = {
  'red-bull-ring': [[1 - 980 / 1254, 1 - 731 / 1254], [1 - 1233 / 1254, 1 - 998 / 1254]],
  'albert-park': [[1 - 935 / 1254, 1 - 644 / 1254], [1 - 1235 / 1254, 1 - 972 / 1254]],
  'buddh': [[1 - 917 / 1254, 1 - 660 / 1254], [1 - 1229 / 1254, 1 - 952 / 1254]],
};

export function forestCardMaterials(map: THREE.Texture) {
  const sheet = sheets[map.userData.region];
  const rects = sheet?.trees.map(([l,t,r,b]) => new THREE.Vector4(
    (l+1)/1254, 1-(b-1)/1254, (r-l-2)/1254, (b-t-2)/1254));
  const parameters = { map, alphaTest: 0.29, side: THREE.DoubleSide };
  const material = new THREE.MeshBasicMaterial(parameters);
  const depth = new THREE.MeshDepthMaterial({ ...parameters, alphaTest: 0.36, depthPacking: THREE.RGBADepthPacking });

  const eye = new THREE.Vector3();
  const ranges = new THREE.Vector3(152,420,2400);
  const windTime = { value: 0 };
  const useCards = (shader: THREE.WebGLProgramParametersWithUniforms, color: boolean) => {
    shader.uniforms.treeEye = {value:eye};
    shader.uniforms.treeRanges = {value:ranges};
    shader.uniforms.treeWindTime = windTime;
    shader.uniforms.treeSunDir = aerialPerspective.uSunDir;
    if (rects) {
      shader.uniforms.treeRects = {value:rects};
      shader.uniforms.regionalPine = {value:map.userData.region === 'red-bull-ring'};
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        ${rects ? 'uniform vec4 treeRects[8]; uniform bool regionalPine;' : ''}
        uniform vec3 treeEye, treeRanges, treeSunDir;
        uniform float treeWindTime;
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
          // Give tall conifers fuller natural silhouette width instead of skinny toothpicks.
          crownScale.x = clamp((rect.z/rect.w)*1.45,0.78,1.32);
          vMapUv = rect.xy + rect.zw * treeUv;
        ` : 'vMapUv = (tile + treeUv) * 0.5;'}`);
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      if (treeLayer > 1.5) {
        if (conifer) transformed = firPosition;
        float yaw = instanceColor.z*4.0*transformed.y;
        transformed.xz = mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw))*transformed.xz;
        transformed.xz *= 1.00+fract(instanceColor.z*9.7)*0.36;
        transformed.y *= 1.12;
      }
      if (treeLayer > 0.5 && treeLayer < 1.5) {
        float yaw = (instanceColor.z-0.5)*1.3;
        transformed.xz = mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw))*transformed.xz;
      }
      if (treeLayer < 1.5) {
        transformed.xz *= crownScale.x * mix(1.02,1.36,fract(instanceColor.z*7.1));
      }
      transformed.x += transformed.y * (instanceColor.z-0.5)*0.055;
      // Gentle calm breeze sway anchored firmly at the roots (both color & shadow passes stay synced).
      float swayFlex = smoothstep(0.08, 0.96, uv.y);
      float swayPhase = treeWindTime * 1.15 + dot(instanceMatrix[3].xz, vec2(0.073, 0.091)) + instanceColor.z * 6.2831;
      transformed.x += (sin(swayPhase) + 0.42 * sin(swayPhase * 2.13 + 1.4)) * swayFlex * 0.032;
      transformed.z += cos(swayPhase * 0.87 + 2.1) * swayFlex * 0.022;
      // Monumental GT7 alpine forest scale with power-biased hero giant variation (zero extra instances).
      float giantBoost = 0.92 + 0.42 * pow(max(fract(instanceColor.z * 13.37), 0.001), 1.6);
      transformed *= vec3(1.36, 1.48 * giantBoost, 1.36);
    `).replace('#include <project_vertex>', `#include <project_vertex>
      if (treeCoverage.y <= treeCoverage.x) gl_Position = vec4(2.,2.,2.,1.);
    `);
    if (color) {
      // Identify only depth-tested, alpha-cutout leaves in the HDR scene.
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>',
        '#include <opaque_fragment>\n gl_FragColor.a = 2.0;');
      // Volumetric crown shading: deep shadowed forest core, sunlit directional crown rim
      // synced to scene sun, and cool sky-bounce fill in shadows.
      shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', `
        vec3 sunDir = normalize(treeSunDir);
        vec3 branch = mat3(instanceMatrix) * vec3(position.x, 0.0, position.z);
        float branchLen = length(branch.xz);
        float radialAo = mix(0.70, 1.08, smoothstep(0.05, 0.55, length(position.xz)));
        float facing = branchLen > 0.001 ? clamp(dot(branch.xz / branchLen, sunDir.xz) * 0.34, -0.26, 0.32) : 0.0;
        float crownLift = smoothstep(0.0, 0.95, uv.y);
        float coreShadow = mix(0.36, 1.0, smoothstep(0.0, 0.62, crownLift));
        float light = instanceColor.y * (coreShadow * (0.62 + 0.66 * crownLift) + facing * (0.45 + 0.55 * crownLift)) * radialAo * (1.0 - 0.08 * min(treeLayer,1.0));
        if (treeLayer > 1.5) {
          vec3 local = conifer ? firPosition : position;
          float yaw = instanceColor.z*4.0*local.y;
          vec2 side = mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw))*local.xz;
          vec3 outward = normalize(mat3(instanceMatrix)*vec3(side.x,0.12+local.y*0.24,side.y));
          float sun = max(dot(outward, sunDir), 0.0);
          float wrapSun = max(0.0, dot(outward, sunDir) * 0.5 + 0.5);
          float sky = smoothstep(0.0, 1.0, local.y);
          light = instanceColor.y * (0.28 + 0.58 * sky + 0.72 * sun + 0.16 * wrapSun) * (0.68 + 0.44 * uv.y);
          if (treeLayer < 2.5) light *= 0.58 + 0.24*cos(uv.x*6.28);
        }
        // GT7 Red Bull Ring vibrant foliage palette: cool emerald shadows -> lush mid-green -> warm sunlit crowns.
        vec3 coolPine = vec3(0.72, 0.96, 0.80);
        vec3 lushMid = vec3(0.98, 1.16, 0.84);
        vec3 sunLeaf = vec3(1.26, 1.20, 0.74);
        vec3 leaves = instanceColor.z < 0.5
          ? mix(coolPine, lushMid, instanceColor.z * 2.0)
          : mix(lushMid, sunLeaf, (instanceColor.z - 0.5) * 2.0);
        // Subtle cool azure sky bounce inside shadowed lower branches vs warm golden crown tips.
        vec3 skyShadow = vec3(0.78, 0.90, 1.08);
        vec3 sunTop = vec3(1.10, 1.06, 0.90);
        leaves *= mix(skyShadow, sunTop, smoothstep(0.18, 0.88, crownLift + max(0.0, facing) * 0.55));
        if (instanceColor.x > 3.5) {
          vec3 autumn = mix(vec3(1.85, 0.88, 0.48), vec3(2.14, 1.06, 0.50), instanceColor.z);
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
        ${color ? 'foliage.g = min(foliage.g, max(foliage.r * 2.15, foliage.b * 3.1) + 0.055);' : ''}
        diffuseColor *= foliage;`);
  };
  prepareFoliage(material, depth, (shader, shadow) => useCards(shader, !shadow));
  material.customProgramCacheKey = () => 'forest-cards-color-' + Boolean(rects);
  depth.customProgramCacheKey = () => 'forest-cards-depth-' + Boolean(rects);
  return { material, depth, eye, ranges, windTime };
}

/**
 * Squat 3-plane crossed shrub geometry for low woodland-edge underbrush (0 extra atlas bytes).
 */
export function forestShrubGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let p = 0; p < 3; p++) {
    const a = (p * Math.PI) / 3;
    const c = Math.cos(a), s = Math.sin(a);
    const start = positions.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const r = (u - 0.5) * 1.65;
      const y = -0.14 + v * 1.04;
      positions.push(c * r, y, s * r);
      uvs.push(u, v);
    }
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.42, 0), 1.05);
  return geom;
}

/**
 * Dense low leafy bush material sampling only the crown region of the circuit's existing atlas
 * (no trunks visible), softly shaded from grounded forest shadow to sunlit leaf tips.
 */
export function forestShrubMaterial(map: THREE.Texture, foliageLight?: THREE.Color, windTime?: { value: number }): THREE.MeshBasicMaterial {
  const sheet = sheets[map.userData.region];
  const rects = sheet?.trees.map(([l, t, r, b]) => new THREE.Vector4(
    (l + 1) / 1254, 1 - (b - 1) / 1254, (r - l - 2) / 1254, (b - t - 2) / 1254));
  const time = windTime ?? { value: 0 };
  const material = new THREE.MeshBasicMaterial({
    map,
    alphaTest: 0.30,
    side: THREE.DoubleSide,
    depthWrite: true,
    transparent: false,
  });
  if (foliageLight) material.color = foliageLight;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.shrubWindTime = time;
    if (rects) shader.uniforms.shrubRects = { value: rects };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float shrubWindTime;
        ${rects ? 'uniform vec4 shrubRects[8];' : ''}`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        // Sample strictly from the dense leafy canopy band (skip bare lower trunk).
        vec2 leafUv = vec2(mix(0.08, 0.92, uv.x), mix(0.42, 0.95, uv.y));
        if (instanceColor.z > 0.5) leafUv.x = 1.0 - leafUv.x;
        ${rects ? `
          int sv = int(mod(floor(instanceColor.x), 8.0));
          vec4 srect = shrubRects[sv];
          vMapUv = srect.xy + srect.zw * leafUv;
        ` : `
          float sp = mod(floor(instanceColor.x), 4.0);
          vec2 tile = vec2(mod(sp, 2.0), 1.0 - floor(sp * 0.5));
          vMapUv = (tile + leafUv) * 0.5;
        `}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float bFlex = smoothstep(0.05, 0.95, uv.y);
        float bPhase = shrubWindTime * 1.45 + dot(instanceMatrix[3].xz, vec2(0.11, 0.13)) + instanceColor.z * 6.2831;
        transformed.x += sin(bPhase) * bFlex * 0.032;
        transformed.z += cos(bPhase * 0.9 + 1.2) * bFlex * 0.022;`)
      .replace('#include <color_vertex>', `
        float bLift = smoothstep(0.0, 0.92, uv.y);
        float shade = instanceColor.y * (0.28 + 0.80 * bLift);
        vec3 sTint = mix(vec3(0.68, 0.94, 0.78), vec3(1.20, 1.16, 0.72), instanceColor.z);
        sTint *= mix(vec3(0.80, 0.92, 1.06), vec3(1.08, 1.05, 0.90), bLift);
        vColor = sTint * shade;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', `
        vec4 bush = texture2D(map, vMapUv, -0.35);
        bush.g = min(bush.g * 1.04, max(bush.r * 2.1, bush.b * 3.0) + 0.05);
        diffuseColor *= bush;`)
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\n gl_FragColor.a = 2.0;');
  };
  material.customProgramCacheKey = () => 'forest-shrub-' + Boolean(rects);
  return material;
}

/**
 * Single-draw-call dense panoramic canopy wall material reusing the track's existing tree atlas.
 * Regional sheets sample their pre-baked full-width forest wall strips; the ardennes sheet
 * composites staggered overlapping crowns directly in the fragment shader with zero extra textures.
 */
export function forestCanopyWallMaterial(map: THREE.Texture, foliageLight?: THREE.Color, eye?: THREE.Vector3, windTime?: { value: number }): THREE.MeshBasicMaterial {
  const region = map.userData.region as string | undefined;
  const bands = region ? PANORAMA_BANDS[region] : undefined;
  const wallEye = eye ?? new THREE.Vector3();
  const time = windTime ?? { value: 0 };
  const material = new THREE.MeshBasicMaterial({
    map,
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    vertexColors: true,
    depthWrite: true,
    transparent: false,
  });
  if (foliageLight) material.color = foliageLight;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.wallEye = { value: wallEye };
    shader.uniforms.wallWindTime = time;
    if (bands) {
      shader.uniforms.wallBandA = { value: new THREE.Vector2(bands[0][0], bands[0][1]) };
      shader.uniforms.wallBandB = { value: new THREE.Vector2(bands[1][0], bands[1][1]) };
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float wallWindTime;
        attribute float wallEdge;
        attribute float wallLayer;
        varying float vWallEdge;
        varying float vWallLayer;
        varying vec2 vWallUv;
        varying vec3 vWallWorld;`)
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        vWallEdge = wallEdge;
        vWallLayer = wallLayer;
        vWallUv = uv;
        transformed.x += sin(wallWindTime * 0.85 + uv.x * 5.2 + wallLayer * 1.7) * uv.y * 0.24;
        vWallWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 wallEye;
        ${bands ? 'uniform vec2 wallBandA; uniform vec2 wallBandB;' : ''}
        varying float vWallEdge;
        varying float vWallLayer;
        varying vec2 vWallUv;
        varying vec3 vWallWorld;`)
      .replace('#include <map_fragment>', `
        // Dissolve away any close ridge quad so the player ONLY ever sees real 3D trees nearby.
        float wallDist = distance(vWallWorld, wallEye);
        float distFade = smoothstep(58.0, 130.0, wallDist);
        if (distFade <= 0.005) discard;
        if (distFade < 0.995) {
          vec3 wh = fract(gl_FragCoord.xyx * vec3(.1031,.1030,.0973));
          wh += dot(wh, wh.yzx + 33.33);
          if (fract((wh.x + wh.y) * wh.z) >= distFade) discard;
        }
        vec4 wallSample;
        ${bands ? `
          vec2 band = vWallLayer < 0.5 ? wallBandB : wallBandA;
          // Continuous ping-pong mirror wrap avoids any fract() mipmap seam spike.
          float tileU = abs(fract(vWallUv.x * 0.5) * 2.0 - 1.0);
          vec2 sUv = vec2(mix(0.004, 0.996, tileU), mix(band.x, band.y, clamp(vWallUv.y, 0.0, 1.0)));
          wallSample = texture2D(map, sUv, -0.35);
        ` : `
          // Composite two staggered overlapping trees from the 2x2 ardennes sheet for a seamless ridge.
          float uA = abs(fract(vWallUv.x * 0.95) * 2.0 - 1.0);
          float uB = abs(fract((vWallUv.x + 0.27) * 0.95) * 2.0 - 1.0);
          float rowA = mod(floor(vWallUv.x * 0.95) + vWallLayer, 4.0);
          float rowB = mod(floor((vWallUv.x + 0.27) * 0.95) + 2.0 + vWallLayer, 4.0);
          vec2 tA = (vec2(mod(rowA, 2.0), 1.0 - floor(rowA * 0.5)) + vec2(mix(0.03, 0.97, uA), mix(0.06, 0.98, clamp(vWallUv.y * 1.08, 0.0, 1.0)))) * 0.5;
          vec2 tB = (vec2(mod(rowB, 2.0), 1.0 - floor(rowB * 0.5)) + vec2(mix(0.03, 0.97, uB), mix(0.14, 0.98, clamp(vWallUv.y * 1.18, 0.0, 1.0)))) * 0.5;
          vec4 cA = texture2D(map, tA, -0.3);
          vec4 cB = texture2D(map, tB, -0.3);
          wallSample = cA.a >= cB.a ? cA : cB;
          wallSample.a = max(cA.a, cB.a);
        `}
        // Soft natural taper at run ends so ridges dissolve behind real 3D trees with no hard cut.
        wallSample.a *= smoothstep(0.0, 0.22 + vWallUv.y * 0.18, vWallEdge);
        // Subtle lush emerald vibrance matching the real 3D trees in front.
        wallSample.g = min(wallSample.g * 1.05, max(wallSample.r * 2.1, wallSample.b * 3.0) + 0.05);
        // Gentle cool alpine haze fade separates deep mountain canopy ridges by depth.
        float alpineHaze = smoothstep(220.0, 1150.0, wallDist) * (0.34 + 0.14 * vWallLayer);
        wallSample.rgb = mix(wallSample.rgb, vec3(0.18, 0.30, 0.38), alpineHaze);
        diffuseColor *= wallSample;`)
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\n gl_FragColor.a = 2.0;');
  };
  material.customProgramCacheKey = () => 'forest-canopy-wall-v2-' + Boolean(bands);
  return material;
}
