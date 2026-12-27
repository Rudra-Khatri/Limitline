import * as THREE from 'three';
import { clamp, smoothstep } from '../core/math';
import { applyAerialPerspective } from '../graphics/atmosphere';
import { scans } from '../graphics/realSurfaces';
import { filterCarSpecular } from '../graphics/specularAntialiasing';
import { turfTime, type TurfOptions } from './scannedGround';

const SHELL_TEX_SIZE = 256;
const MAX_SHELL_LAYERS = 6;
const SHELL_MAX_HEIGHT_M = 0.115;
const SHELL_BAND_M = 6.4;
// Push fade well past 2.5 seconds of travel at 300 km/h so grass never visibly draws in ahead.
const SHELL_FADE_START_M = 115.0;
const SHELL_FADE_END_M = 230.0;
const LIP_HEIGHT_M = 0.105;

export interface VergeShellSample {
  wx: number;
  wy: number;
  wz: number;
  nx: number;
  ny: number;
  nz: number;
  distFromGrass: number;
  grassWeight: number;
  bankStrength: number;
  lapM: number;
  outX: number;
  outZ: number;
  side: -1 | 1;
}

export interface VergeShellGrass {
  group: THREE.Group;
  basePositions: THREE.BufferAttribute;
  update(detail: 0 | 1 | 2, eye: THREE.Vector3): void;
  dispose(): void;
}

let cachedShellTexture: THREE.DataTexture | undefined;

/** Deterministic seeded PRNG (Mulberry32) so blade layout is identical across runs and platforms. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a tileable 256x256 procedural volumetric grass blade map in pure memory
 * (zero network requests, zero canvas dependency, works identically in browser & Node tests):
 * - R: tapered tilted blade-strand height (0 = soil gap, 1 = tallest tip)
 * - G: per-blade chlorophyll warmth / olive-emerald tint variation
 * - B: organic tuft clump density / micro-AO
 * - A: 255
 */
export function getTurfShellTexture(): THREE.DataTexture {
  if (cachedShellTexture) return cachedShellTexture;
  const size = SHELL_TEX_SIZE;
  const height = new Float32Array(size * size);
  const warmth = new Float32Array(size * size);
  const clump = new Float32Array(size * size);
  const rand = mulberry32(0x2026f1);

  // Smooth multi-harmonic clump base so blades naturally gather into lush real tufts.
  for (let y = 0; y < size; y++) {
    const v = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const c = 0.50
        + 0.20 * Math.sin(u * 2 + Math.cos(v * 3))
        + 0.16 * Math.cos(v * 2 - Math.sin(u * 2 + 0.7))
        + 0.14 * Math.sin(u * 5 + v * 4 + 1.4);
      const idx = y * size + x;
      clump[idx] = clamp(c, 0.15, 1.0);
      height[idx] = 0.08 + 0.10 * clump[idx];
      warmth[idx] = 0.42 + 0.20 * clump[idx];
    }
  }

  // Paint ~4,600 overlapping tapered tilted grass blades (~5,600 blades/m^2 at 0.90 m tile).
  const bladeCount = 4600;
  for (let b = 0; b < bladeCount; b++) {
    const bx = rand() * size;
    const by = rand() * size;
    const angle = rand() * Math.PI * 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const px = -dy;
    const py = dx;
    const localClump = clump[((Math.floor(by) % size) * size) + (Math.floor(bx) % size)];
    const bladeLen = 4.2 + rand() * 5.8;
    const halfWidthRoot = 1.05 + rand() * 0.95;
    const peakH = clamp(0.42 + rand() * 0.58 * (0.72 + 0.34 * localClump), 0.30, 1.0);
    const bladeWarm = clamp(0.18 + rand() * 0.72 + (peakH - 0.65) * 0.22, 0.0, 1.0);

    const steps = Math.ceil(bladeLen * 2);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const hw = halfWidthRoot * (1.0 - t * 0.74);
      const spineH = peakH * (1.0 - t * 0.30);
      const cx = bx + dx * (t * bladeLen);
      const cy = by + dy * (t * bladeLen);
      const wSteps = Math.max(1, Math.ceil(hw));
      for (let w = -wSteps; w <= wSteps; w++) {
        const across = Math.abs(w) / Math.max(hw, 0.45);
        if (across > 1.0) continue;
        const h = spineH * (1.0 - across * across * 0.42);
        const ix = ((Math.floor(cx + px * w) % size) + size) % size;
        const iy = ((Math.floor(cy + py * w) % size) + size) % size;
        const idx = iy * size + ix;
        if (h > height[idx]) {
          height[idx] = h;
          warmth[idx] = bladeWarm;
        }
      }
    }
  }

  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = Math.round(clamp(height[i], 0, 1) * 255);
    data[i * 4 + 1] = Math.round(clamp(warmth[i], 0, 1) * 255);
    data[i * 4 + 2] = Math.round(clamp(clump[i], 0, 1) * 255);
    data[i * 4 + 3] = 255;
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  cachedShellTexture = texture;
  return texture;
}

/**
 * Shared verge embankment lift curve so GP runoff and 3D shell grass hug
 * identically with zero floating or Z-fighting.
 */
export function vergeBankLift(
  distFromGrass: number,
  vergeSpan: number,
  outer: number,
  wx: number,
  wz: number,
  bankStrength: number,
  pitFade: number,
): number {
  if (bankStrength <= 0.001 || pitFade <= 0.001) return 0;
  const moundNoise = 0.5 + 0.30 * Math.sin(wx * 0.065 + wz * 0.041)
    + 0.20 * Math.cos(wx * 0.14 - wz * 0.11);
  const lipRise = smoothstep(0.0, 0.78, distFromGrass) * 0.095;
  const rollRise = smoothstep(0.45, Math.min(4.6, vergeSpan * 0.72), distFromGrass) * (0.12 + 0.18 * moundNoise);
  const barrierTuck = 1.0 - 0.92 * smoothstep(0.68, 1.0, outer);
  return bankStrength * pitFade * (lipRise + rollRise * barrierTuck);
}

// Both shaders discard by interpolated distance to the original vertex.
// A block entirely beyond the fade cannot contribute, even with wind or lift.
// Preserve index order and both draw calls. Never move the tyre sampler's vertices.
function grassWindow(geometry: THREE.BufferGeometry, indicesPerBlock: number) {
  const index = geometry.index!.setUsage(THREE.DynamicDrawUsage);
  const source = index.array.slice();
  const positions = geometry.getAttribute('position');
  const blocks: { bounds: THREE.Box3; indices: typeof source; visible: boolean }[] = [];
  const vertex = new THREE.Vector3();
  for (let start = 0; start < source.length; start += indicesPerBlock) {
    const indices = source.subarray(start, start + indicesPerBlock);
    const bounds = new THREE.Box3();
    for (const i of indices) bounds.expandByPoint(vertex.fromBufferAttribute(positions, i));
    blocks.push({ bounds, indices, visible: true });
  }
  return (eye: THREE.Vector3, radius: number) => {
    let changed = false;
    for (const block of blocks) {
      const visible = block.bounds.distanceToPoint(eye) <= radius;
      if (visible !== block.visible) changed = true;
      block.visible = visible;
    }
    if (!changed) return;
    let count = 0;
    for (const block of blocks) {
      if (!block.visible) continue;
      index.array.set(block.indices, count);
      count += block.indices.length;
    }
    geometry.setDrawRange(0, count);
    if (count) {
      index.clearUpdateRanges();
      index.addUpdateRange(0, count);
      index.needsUpdate = true;
    }
  };
}

export function buildVergeShellGrass(
  strips: readonly (readonly VergeShellSample[])[],
  colsPerRow: number,
  turf: Required<TurfOptions>,
): VergeShellGrass {
  const group = new THREE.Group();
  group.name = 'Verge shell grass';

  const shellTex = getTurfShellTexture();
  const grassScan = scans.grass?.map ?? null;
  const tintVec = new THREE.Vector3(turf.tint[0], turf.tint[1], turf.tint[2]);
  const shellCountUniform = { value: MAX_SHELL_LAYERS };
  const fadeStartUniform = { value: SHELL_FADE_START_M };
  const fadeEndUniform = { value: SHELL_FADE_END_M };

  // 1) Multi-layer top-down volumetric shell ribbon
  const sPos: number[] = [];
  const sNrm: number[] = [];
  const sMask: number[] = []; // (distFromGrass, grassWeight, bankStrength, lapM)
  const sIdx: number[] = [];

  // 2) Continuous vertical angled grass lip fringe directly along the edge of the white line / kerb
  const lPos: number[] = [];
  const lNrm: number[] = [];
  const lUv: number[] = []; // (alongM, topFrac 0..1)
  const lMask: number[] = []; // (grassWeight, bankStrength)
  const lIdx: number[] = [];

  const nRows = strips.length;
  for (let i = 0; i < nRows; i++) {
    const row = strips[i];
    const base = sPos.length / 3;
    for (let c = 0; c < colsPerRow; c++) {
      const p = row[c];
      sPos.push(p.wx, p.wy, p.wz);
      sNrm.push(p.nx, p.ny, p.nz);
      sMask.push(p.distFromGrass, p.grassWeight, p.bankStrength, p.lapM);
    }
    if (i + 1 < nRows) {
      const next = strips[i + 1];
      const nextBase = base + colsPerRow;
      // Only stitch consecutive track samples on the same side without crossing pit/escape gaps.
      const jump = Math.hypot(next[0].wx - row[0].wx, next[0].wz - row[0].wz);
      const sideSign = row[0].side;
      if (jump < 18 && next[0].side === sideSign) {
        for (let c = 0; c < colsPerRow - 1; c++) {
          const maxG = Math.max(row[c].grassWeight, row[c + 1].grassWeight, next[c].grassWeight, next[c + 1].grassWeight);
          const maxB = Math.max(row[c].bankStrength, row[c + 1].bankStrength, next[c].bankStrength, next[c + 1].bankStrength);
          if (maxG < 0.04 || maxB < 0.04) continue;
          const a = base + c;
          const b = nextBase + c;
          // Match GP runoff CCW +Y-up winding (outward row order differs between left & right sides, so verify cross)
          if (sideSign > 0) sIdx.push(a, b + 1, b, a, a + 1, b + 1);
          else sIdx.push(a, b, b + 1, a, b + 1, a + 1);
        }

        // Angled overhanging blade fringe right along column 0 (the white line / kerb edge)
        const p0 = row[0];
        const p1 = next[0];
        if (Math.max(p0.grassWeight, p1.grassWeight) > 0.12 && Math.max(p0.bankStrength, p1.bankStrength) > 0.10) {
          const lb = lPos.length / 3;
          // Lean tips slightly back over the turf bank while rooting slightly inside the soil crease.
          const rootOff = -0.02;
          const tipOff = 0.06;
          lPos.push(
            p0.wx + p0.outX * rootOff, p0.wy - 0.015, p0.wz + p0.outZ * rootOff,
            p0.wx + p0.outX * tipOff, p0.wy + LIP_HEIGHT_M * p0.grassWeight * p0.bankStrength, p0.wz + p0.outZ * tipOff,
            p1.wx + p1.outX * rootOff, p1.wy - 0.015, p1.wz + p1.outZ * rootOff,
            p1.wx + p1.outX * tipOff, p1.wy + LIP_HEIGHT_M * p1.grassWeight * p1.bankStrength, p1.wz + p1.outZ * tipOff,
          );
          lNrm.push(p0.nx, p0.ny, p0.nz, p0.nx, p0.ny, p0.nz, p1.nx, p1.ny, p1.nz, p1.nx, p1.ny, p1.nz);
          lUv.push(p0.lapM * 1.15, 0, p0.lapM * 1.15, 1, p1.lapM * 1.15, 0, p1.lapM * 1.15, 1);
          lMask.push(p0.grassWeight, p0.bankStrength, p0.grassWeight, p0.bankStrength, p1.grassWeight, p1.bankStrength, p1.grassWeight, p1.bankStrength);
          lIdx.push(lb, lb + 2, lb + 1, lb + 1, lb + 2, lb + 3);
        }
      }
    }
  }

  const shellGeom = new THREE.BufferGeometry();
  const basePositions = new THREE.Float32BufferAttribute(sPos, 3);
  shellGeom.setAttribute('position', basePositions);
  shellGeom.setAttribute('normal', new THREE.Float32BufferAttribute(sNrm, 3));
  shellGeom.setAttribute('shellMask', new THREE.Float32BufferAttribute(sMask, 4));
  // Draw order: instance 0 = tallest tips, instance N-1 = dense base (maximizes hardware early-Z!)
  const layerAttr = new THREE.InstancedBufferAttribute(new Float32Array([0, 1, 2, 3, 4, 5]), 1);
  shellGeom.setAttribute('shellIdx', layerAttr);
  shellGeom.setIndex(sIdx);
  shellGeom.computeBoundingSphere();

  const shellMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.FrontSide,
  });
  shellMat.customProgramCacheKey = () => (grassScan ? 'verge-shell-grass-scan' : 'verge-shell-grass');
  filterCarSpecular(shellMat, shader => {
    shader.uniforms.uShellTex = { value: shellTex };
    shader.uniforms.uShellCount = shellCountUniform;
    shader.uniforms.uShellFadeStart = fadeStartUniform;
    shader.uniforms.uShellFadeEnd = fadeEndUniform;
    shader.uniforms.uTurfTime = turfTime;
    shader.uniforms.uTurfTint = { value: tintVec };
    shader.uniforms.uTurfDryness = { value: turf.dryness };
    if (grassScan) shader.uniforms.uGrassScan = { value: grassScan };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 shellMask;
        attribute float shellIdx;
        uniform float uShellCount;
        uniform float uShellFadeStart;
        uniform float uShellFadeEnd;
        uniform float uTurfTime;
        varying vec2 vShellXZ;
        varying float vShellH;
        varying float vShellDist;
        varying vec3 vShellViewVec;
        varying float vShellDensity;
      `)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float hNorm = clamp((uShellCount - shellIdx) / max(uShellCount, 1.0), 0.0, 1.0);
        vec3 baseWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        float camDist = length(cameraPosition - baseWorld);
        float tipBias = mix(0.0, 32.0, smoothstep(0.45, 1.0, hNorm));
        float distFade = 1.0 - smoothstep(max(40.0, uShellFadeStart - tipBias), max(80.0, uShellFadeEnd - tipBias), camDist);
        float innerTaper = smoothstep(0.0, 0.34, shellMask.x);
        float outerTaper = 1.0 - smoothstep(${(SHELL_BAND_M - 2.0).toFixed(1)}, ${SHELL_BAND_M.toFixed(1)}, shellMask.x);
        float patchNoise = 0.78 + 0.22 * sin(baseWorld.x * 0.37 + baseWorld.z * 0.29)
          + 0.16 * cos(baseWorld.x * 0.81 - baseWorld.z * 0.67);
        float density = clamp(shellMask.y * shellMask.z * innerTaper * outerTaper * patchNoise, 0.0, 1.0);
        float windGust = sin(dot(baseWorld.xz, vec2(0.31, 0.24)) - uTurfTime * 1.9) * 0.65
          + sin(dot(baseWorld.xz, vec2(-0.19, 0.44)) - uTurfTime * 2.7) * 0.35;
        float sway = hNorm * hNorm * 0.045 * windGust * distFade * density;
        float lift = hNorm * ${SHELL_MAX_HEIGHT_M.toFixed(3)} * distFade * (0.28 + 0.72 * density);
        transformed += normalize(objectNormal) * lift;
        transformed.x += sway;
        transformed.z += sway * 0.62;
        vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
        vShellXZ = baseWorld.xz;
        vShellH = hNorm;
        vShellDist = camDist;
        vShellViewVec = cameraPosition - worldPos.xyz;
        vShellDensity = density;
      `);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uShellTex;
        uniform float uShellFadeStart;
        uniform float uShellFadeEnd;
        uniform vec3 uTurfTint;
        uniform float uTurfDryness;
        ${grassScan ? 'uniform sampler2D uGrassScan;' : ''}
        varying vec2 vShellXZ;
        varying float vShellH;
        varying float vShellDist;
        varying vec3 vShellViewVec;
        varying float vShellDensity;
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (vShellDist > uShellFadeEnd || vShellDensity < 0.04) discard;
        // Fade all layers together into the underlying turf. A shared threshold
        // prevents lower layers filling every gap until the last few metres.
        float shellFade = smoothstep(uShellFadeStart, uShellFadeEnd, vShellDist);
        float threshold = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (threshold < shellFade) discard;
        // High-density rotated dual-scale blade lookup eliminates grid repetition across long straights.
        vec2 bladeUv = vShellXZ / 0.88;
        vec4 blade = texture2D(uShellTex, bladeUv);
        vec2 bladeUv2 = vec2(vShellXZ.x * 0.7986 - vShellXZ.y * 0.6018, vShellXZ.x * 0.6018 + vShellXZ.y * 0.7986) / 2.3;
        vec4 bladeMacro = texture2D(uShellTex, bladeUv2);
        float bladeH = blade.r * 0.82 + bladeMacro.r * 0.18;
        float cutoff = pow(max(vShellH, 0.001), 1.32);
        // Preserve turf fullness as mipmaps average fine blades together out to the far fade horizon.
        float mipFill = smoothstep(10.0, 80.0, vShellDist) * 0.44;
        float edgeTrim = (1.0 - vShellDensity) * 0.45;
        if (vShellH > 0.19 && bladeH + mipFill - edgeTrim < cutoff) discard;
        if (vShellH <= 0.19 && vShellDensity < 0.20) discard;

        // Color-match the embankment underneath with rich dark root AO & sunlit olive-emerald tips.
        ${grassScan ? `
        vec3 scanCol = texture2D(uGrassScan, vShellXZ / 2.5).rgb;
        vec3 scanMacro = texture2D(uGrassScan, vec2(vShellXZ.x * 0.7986 - vShellXZ.y * 0.6018, vShellXZ.x * 0.6018 + vShellXZ.y * 0.7986) / 9.4).rgb;
        vec3 baseGrass = mix(scanCol, scanMacro, smoothstep(18.0, 95.0, vShellDist) * 0.48);
        ` : `
        vec3 baseGrass = vec3(0.135, 0.236, 0.027);
        `}
        float dryMix = clamp(bladeMacro.b * 0.55 + uTurfDryness * 0.40, 0.0, 1.0);
        vec3 bladeTint = mix(vec3(0.84, 0.96, 0.80), vec3(1.18, 1.08, 0.78), blade.g * 0.62 + dryMix * 0.38);
        float farMatch = smoothstep(uShellFadeStart * 0.65, uShellFadeEnd, vShellDist);
        float rootAo = mix(mix(0.26, 1.24, pow(max(vShellH, 0.001), 0.70)), 1.0, farMatch * 0.85);
        vec3 shellAlbedo = baseGrass * uTurfTint * mix(bladeTint, vec3(1.0), farMatch * 0.6) * rootAo * mix(0.86 + 0.30 * blade.b, 1.0, farMatch * 0.7);
        diffuseColor.rgb = shellAlbedo;
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.92, 0.58, vShellH);
      `)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        vec3 shellViewDir = vShellViewVec / max(length(vShellViewVec), 0.0001);
        float shellSunUp = clamp(uSunDir.y * 4.0, 0.0, 1.0);
        float shellBack = clamp(dot(-shellViewDir, uSunDir), 0.0, 1.0);
        float shellSss = shellBack * shellBack * shellBack * (0.25 + 0.75 * vShellH) * shellSunUp;
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.50, 1.72, 0.56) * shellSss * 0.34;
        float shellNdotV = clamp(dot(normal, geometryViewDir), 0.0, 1.0);
        float shellFresnel = pow(max(1.0 - shellNdotV, 0.0), 3.0);
        reflectedLight.indirectSpecular += vec3(0.56, 0.68, 0.38) * shellFresnel * (0.045 + 0.06 * vShellH) * shellSunUp;
      `);
    applyAerialPerspective(shader);
  });

  const shellMesh = new THREE.InstancedMesh(shellGeom, shellMat, MAX_SHELL_LAYERS);
  shellMesh.name = 'Verge grass shells';
  shellMesh.receiveShadow = true;
  shellMesh.castShadow = false;
  shellMesh.frustumCulled = false;
  const idMat = new THREE.Matrix4();
  for (let k = 0; k < MAX_SHELL_LAYERS; k++) shellMesh.setMatrixAt(k, idMat);
  shellMesh.instanceMatrix.needsUpdate = true;
  if (sIdx.length > 0) group.add(shellMesh);

  // 2) Continuous overhanging blade fringe hugging the white edge line / kerb
  const lipGeom = new THREE.BufferGeometry();
  lipGeom.setAttribute('position', new THREE.Float32BufferAttribute(lPos, 3));
  lipGeom.setAttribute('normal', new THREE.Float32BufferAttribute(lNrm, 3));
  lipGeom.setAttribute('lipUv', new THREE.Float32BufferAttribute(lUv, 2));
  lipGeom.setAttribute('lipMask', new THREE.Float32BufferAttribute(lMask, 2));
  lipGeom.setIndex(lIdx);
  lipGeom.computeBoundingSphere();

  const lipMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  lipMat.customProgramCacheKey = () => (grassScan ? 'verge-grass-lip-scan' : 'verge-grass-lip');
  filterCarSpecular(lipMat, shader => {
    shader.uniforms.uShellTex = { value: shellTex };
    shader.uniforms.uShellFadeStart = fadeStartUniform;
    shader.uniforms.uShellFadeEnd = fadeEndUniform;
    shader.uniforms.uTurfTime = turfTime;
    shader.uniforms.uTurfTint = { value: tintVec };
    if (grassScan) shader.uniforms.uGrassScan = { value: grassScan };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec2 lipUv;
        attribute vec2 lipMask;
        uniform float uTurfTime;
        varying vec2 vLipUv;
        varying vec2 vLipXZ;
        varying float vLipDist;
        varying float vLipDense;
      `)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 lw = (modelMatrix * vec4(transformed, 1.0)).xyz;
        float lipCam = length(cameraPosition - lw);
        float sway = lipUv.y * lipUv.y * 0.03 * sin(dot(lw.xz, vec2(0.35, 0.25)) - uTurfTime * 2.1);
        transformed.x += sway;
        transformed.z += sway * 0.6;
        vLipUv = lipUv;
        vLipXZ = lw.xz;
        vLipDist = lipCam;
        vLipDense = lipMask.x * lipMask.y;
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uShellTex;
        uniform float uShellFadeStart;
        uniform float uShellFadeEnd;
        uniform vec3 uTurfTint;
        ${grassScan ? 'uniform sampler2D uGrassScan;' : ''}
        varying vec2 vLipUv;
        varying vec2 vLipXZ;
        varying float vLipDist;
        varying float vLipDense;
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (vLipDist > uShellFadeEnd || vLipDense < 0.08) discard;
        vec4 strand = texture2D(uShellTex, vec2(vLipUv.x, 0.35 + vLipUv.y * 0.45));
        float lipFade = 1.0 - smoothstep(uShellFadeStart, uShellFadeEnd, vLipDist);
        float tipHeight = (0.28 + strand.r * 0.72 * vLipDense) * lipFade;
        if (vLipUv.y > tipHeight) discard;
        ${grassScan ? `
        vec3 scanCol = texture2D(uGrassScan, vLipXZ / 2.5).rgb;
        ` : `
        vec3 scanCol = vec3(0.135, 0.236, 0.027);
        `}
        float ao = mix(0.32, 1.18, vLipUv.y);
        diffuseColor.rgb = scanCol * uTurfTint * mix(vec3(0.86, 0.96, 0.80), vec3(1.16, 1.08, 0.78), strand.g) * ao;
      `);
    applyAerialPerspective(shader);
  });

  const lipMesh = new THREE.Mesh(lipGeom, lipMat);
  lipMesh.name = 'Verge grass lip';
  lipMesh.receiveShadow = true;
  lipMesh.castShadow = false;
  if (lIdx.length > 0) group.add(lipMesh);

  const shells = grassWindow(shellGeom, 16 * (colsPerRow - 1) * 6);
  const fringe = grassWindow(lipGeom, 16 * 6);
  const lastEye = new THREE.Vector3(Infinity, Infinity, Infinity);
  const refreshM = 8;
  let currentDetail: 0 | 1 | 2 = 2;
  return {
    group, basePositions,
    update(detail, eye) {
      if (detail === currentDetail && (!detail || lastEye.distanceToSquared(eye) < refreshM ** 2)) return;
      currentDetail = detail;
      if (detail === 0) {
        group.visible = false;
        return;
      }
      lastEye.copy(eye);
      group.visible = true;
      const count = detail === 2 ? MAX_SHELL_LAYERS : 4;
      shellMesh.count = count;
      shellCountUniform.value = count;
      fadeStartUniform.value = detail === 2 ? SHELL_FADE_START_M : 95.0;
      fadeEndUniform.value = detail === 2 ? SHELL_FADE_END_M : 195.0;
      // Allow a full refresh interval of movement plus floating-point margin.
      const radius = fadeEndUniform.value + refreshM + 1;
      shells(eye, radius);
      fringe(eye, radius);
    },
    dispose() {
      shellGeom.dispose();
      shellMat.dispose();
      lipGeom.dispose();
      lipMat.dispose();
    },
  };
}
