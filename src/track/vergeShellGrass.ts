import * as THREE from 'three';
import { clamp, smoothstep } from '../core/math';
import { applyAerialPerspective } from '../graphics/atmosphere';
import { scans } from '../graphics/realSurfaces';
import { filterCarSpecular } from '../graphics/specularAntialiasing';
import { turfTime, type TurfOptions } from './scannedGround';

const SHELL_TEX_SIZE = 256;
const MAX_SHELL_LAYERS = 6;
const SHELL_MAX_HEIGHT_M = 0.125;
const SHELL_BAND_M = 9.2;
// Push fade well past 2.5 seconds of travel at 300 km/h so grass never visibly draws in ahead.
const SHELL_FADE_START_M = 115.0;
const SHELL_FADE_END_M = 230.0;
const LIP_HEIGHT_M = 0.115;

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

  // Multi-harmonic + seeded random irregular tuft pockets so blades grow in organic clumps
  // with taller wild clusters and shorter/sparser mown hollows instead of uniform carpet.
  const patches: { x: number; y: number; r: number; boost: number }[] = [];
  for (let p = 0; p < 42; p++) {
    patches.push({
      x: rand() * size,
      y: rand() * size,
      r: 14 + rand() * 34,
      boost: (rand() < 0.42 ? -1 : 1) * (0.22 + rand() * 0.42),
    });
  }
  for (let y = 0; y < size; y++) {
    const v = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      let c = 0.50
        + 0.22 * Math.sin(u * 2 + Math.cos(v * 3))
        + 0.17 * Math.cos(v * 2 - Math.sin(u * 2 + 0.7))
        + 0.13 * Math.sin(u * 5 + v * 4 + 1.4);
      for (let p = 0; p < patches.length; p++) {
        const pt = patches[p];
        let dx = Math.abs(x - pt.x);
        let dy = Math.abs(y - pt.y);
        if (dx > size * 0.5) dx = size - dx;
        if (dy > size * 0.5) dy = size - dy;
        const d2 = dx * dx + dy * dy;
        const r2 = pt.r * pt.r;
        if (d2 < r2) {
          const w = 1 - d2 / r2;
          c += pt.boost * w * w;
        }
      }
      const idx = y * size + x;
      clump[idx] = clamp(c, 0.08, 1.0);
      height[idx] = 0.04 + 0.10 * clump[idx];
      warmth[idx] = clamp(0.32 + 0.28 * (1 - clump[idx]), 0.10, 0.90);
    }
  }

  // Paint ~4,800 overlapping curved, tapered grass blades grouped into natural uneven tufts.
  const bladeCount = 4800;
  for (let b = 0; b < bladeCount; b++) {
    const bx = rand() * size;
    const by = rand() * size;
    const localClump = clump[((Math.floor(by) % size) * size) + (Math.floor(bx) % size)];
    // Skip a few blades inside sparse pockets so soil/roots peek through naturally.
    if (localClump < 0.24 && rand() < 0.42) continue;
    const angle = rand() * Math.PI * 2;
    const curve = (rand() - 0.5) * 0.9;
    const bladeLen = 3.2 + rand() * 7.2 * (0.62 + 0.52 * localClump);
    const halfWidthRoot = 0.95 + rand() * 1.1;
    const wildTuft = rand() < 0.14 ? 0.18 : 0.0;
    const peakH = clamp(0.24 + rand() * 0.72 * (0.50 + 0.62 * localClump) + wildTuft, 0.18, 1.0);
    const bladeWarm = clamp(0.10 + rand() * 0.84 + (peakH - 0.60) * 0.26 + (1 - localClump) * 0.18, 0.0, 1.0);

    const steps = Math.ceil(bladeLen * 2);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const curAngle = angle + curve * t * t;
      const dx = Math.cos(curAngle);
      const dy = Math.sin(curAngle);
      const px = -dy;
      const py = dx;
      const hw = halfWidthRoot * (1.0 - t * 0.78);
      const spineH = peakH * (1.0 - t * 0.34);
      const cx = bx + Math.cos(angle + curve * t * 0.33) * (t * bladeLen);
      const cy = by + Math.sin(angle + curve * t * 0.33) * (t * bladeLen);
      const wSteps = Math.max(1, Math.ceil(hw));
      for (let w = -wSteps; w <= wSteps; w++) {
        const across = Math.abs(w) / Math.max(hw, 0.45);
        if (across > 1.0) continue;
        const h = spineH * (1.0 - across * across * 0.46);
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
  const sTan: number[] = []; // track-forward unit tangent (matches scannedGround mowing stripes)
  const sIdx: number[] = [];

  // 2) Continuous organic angled grass lip fringe directly along the edge of the white line / kerb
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
      sTan.push(-p.side * p.outZ, p.side * p.outX);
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

        // Angled overhanging blade fringe right along column 0 with subtle organic lateral wobble.
        const p0 = row[0];
        const p1 = next[0];
        if (Math.max(p0.grassWeight, p1.grassWeight) > 0.12 && Math.max(p0.bankStrength, p1.bankStrength) > 0.10) {
          const lb = lPos.length / 3;
          const w0 = 0.03 * Math.sin(p0.lapM * 0.83 + p0.wx * 0.21) + 0.02 * Math.cos(p0.lapM * 2.1);
          const w1 = 0.03 * Math.sin(p1.lapM * 0.83 + p1.wx * 0.21) + 0.02 * Math.cos(p1.lapM * 2.1);
          const root0 = -0.025 + w0;
          const tip0 = 0.065 + w0 * 1.3;
          const root1 = -0.025 + w1;
          const tip1 = 0.065 + w1 * 1.3;
          lPos.push(
            p0.wx + p0.outX * root0, p0.wy - 0.015, p0.wz + p0.outZ * root0,
            p0.wx + p0.outX * tip0, p0.wy + LIP_HEIGHT_M * p0.grassWeight * p0.bankStrength, p0.wz + p0.outZ * tip0,
            p1.wx + p1.outX * root1, p1.wy - 0.015, p1.wz + p1.outZ * root1,
            p1.wx + p1.outX * tip1, p1.wy + LIP_HEIGHT_M * p1.grassWeight * p1.bankStrength, p1.wz + p1.outZ * tip1,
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
  shellGeom.setAttribute('shellTan', new THREE.Float32BufferAttribute(sTan, 2));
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
  shellMat.customProgramCacheKey = () => (grassScan ? 'verge-shell-grass-scan-v2' : 'verge-shell-grass-v2');
  const shellNoiseGlsl = `
    float shHash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float shNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(shHash21(i), shHash21(i + vec2(1.0, 0.0)), f.x),
        mix(shHash21(i + vec2(0.0, 1.0)), shHash21(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }
    float shFbm(vec2 p) {
      return shNoise(p) * 0.62 + shNoise(p * 2.07 + vec2(19.3, 7.1)) * 0.38;
    }
  `;
  const mowUniform = new THREE.Vector3(turf.stripeWidthM, turf.crossStripes, turf.stripeStrength);
  filterCarSpecular(shellMat, shader => {
    shader.uniforms.uShellTex = { value: shellTex };
    shader.uniforms.uShellCount = shellCountUniform;
    shader.uniforms.uShellFadeStart = fadeStartUniform;
    shader.uniforms.uShellFadeEnd = fadeEndUniform;
    shader.uniforms.uTurfTime = turfTime;
    shader.uniforms.uTurfTint = { value: tintVec };
    shader.uniforms.uTurfDryness = { value: turf.dryness };
    shader.uniforms.uTurfMow = { value: mowUniform };
    if (grassScan) shader.uniforms.uGrassScan = { value: grassScan };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 shellMask;
        attribute vec2 shellTan;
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
        varying float vShellEdgeDist;
        varying vec2 vShellTan;
        ${shellNoiseGlsl}
      `)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float hNorm = clamp((uShellCount - shellIdx) / max(uShellCount, 1.0), 0.0, 1.0);
        vec3 baseWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        float camDist = length(cameraPosition - baseWorld);
        float tipBias = mix(0.0, 32.0, smoothstep(0.45, 1.0, hNorm));
        float distFade = 1.0 - smoothstep(max(40.0, uShellFadeStart - tipBias), max(80.0, uShellFadeEnd - tipBias), camDist);
        // Domain-warped organic inner & outer shell boundaries break up straight parallel carpet edges.
        float innerWarp = (shNoise(baseWorld.xz * 0.36 + vec2(4.2, -2.7)) - 0.5) * 0.38
          + (shNoise(baseWorld.xz * 1.15 - vec2(1.9, 6.4)) - 0.5) * 0.18;
        float innerTaper = smoothstep(0.0, 0.36, shellMask.x + innerWarp);
        float outerWarp = (shFbm(baseWorld.xz * 0.11 + vec2(-7.1, 3.8)) - 0.5) * 4.4;
        float outerTaper = 1.0 - smoothstep(${(SHELL_BAND_M - 3.6).toFixed(1)}, ${SHELL_BAND_M.toFixed(1)}, shellMask.x + outerWarp);
        // Multi-scale FBM meadow clumping creates irregular tall tufts and shorter worn/cut hollows.
        float patchNoise = clamp(0.42 + 0.72 * shFbm(baseWorld.xz * 0.19 + vec2(12.3, -8.4))
          + 0.22 * (shNoise(baseWorld.xz * 0.65) - 0.5), 0.18, 1.0);
        float density = clamp(shellMask.y * shellMask.z * innerTaper * outerTaper * patchNoise, 0.0, 1.0);
        float windGust = sin(dot(baseWorld.xz, vec2(0.31, 0.24)) - uTurfTime * 1.9) * 0.65
          + sin(dot(baseWorld.xz, vec2(-0.19, 0.44)) - uTurfTime * 2.7) * 0.35;
        float sway = hNorm * hNorm * 0.048 * windGust * distFade * density;
        float lift = hNorm * ${SHELL_MAX_HEIGHT_M.toFixed(3)} * distFade * (0.22 + 0.78 * density);
        transformed += normalize(objectNormal) * lift;
        transformed.x += sway;
        transformed.z += sway * 0.62;
        vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
        vShellXZ = baseWorld.xz;
        vShellH = hNorm;
        vShellDist = camDist;
        vShellViewVec = cameraPosition - worldPos.xyz;
        vShellDensity = density;
        vShellEdgeDist = shellMask.x;
        vShellTan = shellTan;
      `);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uShellTex;
        uniform float uShellFadeStart;
        uniform float uShellFadeEnd;
        uniform vec3 uTurfTint;
        uniform float uTurfDryness;
        uniform vec3 uTurfMow;
        ${grassScan ? 'uniform sampler2D uGrassScan;' : ''}
        varying vec2 vShellXZ;
        varying float vShellH;
        varying float vShellDist;
        varying vec3 vShellViewVec;
        varying float vShellDensity;
        varying float vShellEdgeDist;
        varying vec2 vShellTan;
        ${shellNoiseGlsl}
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        // Evaluate mowing derivative before any discard/branch.
        float shBroad = shFbm(vShellXZ * 0.017 + vec2(3.7, 9.2));
        float shClump = shFbm(vShellXZ * 0.088 + vec2(-11.4, 5.8));
        float shTuft = shNoise(vShellXZ * 0.38 + vec2(7.3, -4.1));
        float shMowWobble = (shClump - 0.5) * 0.20 + (shBroad - 0.5) * 0.16;
        float shLane = (vShellEdgeDist + shMowWobble * 1.4) / max(uTurfMow.x, 1.0);
        float shLaneAA = clamp(fwidth(shLane) * 1.35, 0.04, 0.48);

        if (vShellDist > uShellFadeEnd || vShellDensity < 0.04) discard;
        // Fade all layers together into the underlying turf. A shared threshold
        // prevents lower layers filling every gap until the last few metres.
        float shellFade = smoothstep(uShellFadeStart, uShellFadeEnd, vShellDist);
        float threshold = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (threshold < shellFade) discard;
        // Dual-scale rotated blade lookup with slight domain warp breaks up grid repetition.
        vec2 bladeWarp = (vec2(shClump, shTuft) - 0.5) * 0.18;
        vec2 bladeUv = vShellXZ / 0.88 + bladeWarp;
        vec4 blade = texture2D(uShellTex, bladeUv);
        vec2 bladeUv2 = vec2(vShellXZ.x * 0.7986 - vShellXZ.y * 0.6018, vShellXZ.x * 0.6018 + vShellXZ.y * 0.7986) / 2.35;
        vec4 bladeMacro = texture2D(uShellTex, bladeUv2);
        float bladeH = blade.r * 0.78 + bladeMacro.r * 0.22;
        float cutoff = pow(max(vShellH, 0.001), 1.30);
        // Preserve turf fullness as mipmaps average fine blades together out to the far fade horizon.
        float mipFill = smoothstep(10.0, 80.0, vShellDist) * 0.44;
        float edgeTrim = (1.0 - vShellDensity) * 0.52;
        if (vShellH > 0.19 && bladeH + mipFill - edgeTrim < cutoff) discard;
        if (vShellH <= 0.19 && vShellDensity < 0.18) discard;

        // Match scannedGround's multi-scale organic meadow patches & curved mowing bands seamlessly.
        ${grassScan ? `
        vec3 scanCol = texture2D(uGrassScan, vShellXZ / 2.5).rgb;
        vec3 scanMacro = texture2D(uGrassScan, vec2(vShellXZ.x * 0.7986 - vShellXZ.y * 0.6018, vShellXZ.x * 0.6018 + vShellXZ.y * 0.7986) / 9.4).rgb;
        vec3 baseGrass = mix(scanCol, scanMacro, smoothstep(18.0, 95.0, vShellDist) * 0.48);
        ` : `
        vec3 baseGrass = vec3(0.135, 0.236, 0.027);
        `}
        float dryMix = smoothstep(0.36, 0.80, shBroad * 0.55 + shClump * 0.35 + uTurfDryness * 0.42);
        float cloverMix = smoothstep(0.56, 0.84, shClump * 0.72 + shTuft * 0.28) * (1.0 - dryMix * 0.65);
        float dampMix = smoothstep(0.18, 0.52, 1.0 - shBroad);
        vec3 organicTint = mix(vec3(0.76, 0.92, 0.72), vec3(1.26, 1.08, 0.66), dryMix);
        organicTint = mix(organicTint, vec3(1.10, 1.20, 0.78), cloverMix * 0.55);
        organicTint = mix(organicTint, vec3(0.70, 0.82, 0.66), dampMix * 0.35);

        vec3 shViewDir = vShellViewVec / max(length(vShellViewVec), 0.0001);
        float mowWave = sin(shLane * 3.14159265);
        float mowDir = smoothstep(-shLaneAA, shLaneAA, mowWave) * 2.0 - 1.0;
        float mowSeam = 1.0 - smoothstep(0.0, 0.14 + shLaneAA, abs(mowWave));
        vec2 bladeLean = normalize(vShellTan + vec2(0.00001)) * mowDir;
        float stripeAniso = 0.55 * dot(bladeLean, normalize(shViewDir.xz + vec2(0.00001)))
          + 0.45 * dot(bladeLean, normalize(uSunDir.xz + vec2(0.00001)));
        float mowSheen = 0.5 + 0.5 * clamp(mowDir * 0.46 + stripeAniso * 0.68, -1.0, 1.0);
        float mowAmp = uTurfMow.z * 0.54 * (0.68 + 0.32 * shBroad) * smoothstep(0.14, 0.62, vShellEdgeDist)
          * (1.0 - smoothstep(160.0, 440.0, vShellDist));
        vec3 mowTint = mix(vec3(1.0), mix(vec3(0.84, 0.88, 0.79), vec3(1.14, 1.12, 0.94), mowSheen), mowAmp);
        mowTint *= 1.0 - 0.08 * mowSeam * mowAmp;

        vec3 bladeTint = mix(vec3(0.80, 0.96, 0.76), vec3(1.22, 1.08, 0.72), blade.g * 0.62 + dryMix * 0.38);
        float farMatch = smoothstep(uShellFadeStart * 0.65, uShellFadeEnd, vShellDist);
        float rootAo = mix(mix(0.24, 1.28, pow(max(vShellH, 0.001), 0.72)), 1.0, farMatch * 0.85);
        float clumpShade = 0.78 + 0.28 * shBroad + 0.16 * (shClump - 0.5);
        vec3 shellAlbedo = baseGrass * uTurfTint * organicTint * mowTint * clumpShade
          * mix(bladeTint, vec3(1.0), farMatch * 0.6) * rootAo * mix(0.82 + 0.36 * blade.b, 1.0, farMatch * 0.7);
        diffuseColor.rgb = shellAlbedo;
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.92, 0.56, vShellH);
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

  // 2) Continuous organic overhanging blade fringe hugging the white edge line / kerb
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
  lipMat.customProgramCacheKey = () => (grassScan ? 'verge-grass-lip-scan-v2' : 'verge-grass-lip-v2');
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
        ${shellNoiseGlsl}
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (vLipDist > uShellFadeEnd || vLipDense < 0.08) discard;
        vec4 strand = texture2D(uShellTex, vec2(vLipUv.x, 0.35 + vLipUv.y * 0.45));
        float lipFade = 1.0 - smoothstep(uShellFadeStart, uShellFadeEnd, vLipDist);
        // Organic tuft gaps & varied blade heights eliminate any straight ruler-cut lip.
        float lipClump = shNoise(vLipXZ * 0.72 + vec2(3.1, -5.4));
        float lipFine = shNoise(vLipXZ * 2.4 - vec2(1.7, 2.9));
        float tipHeight = (0.08 + strand.r * (0.45 + 0.55 * lipClump) * (0.72 + 0.28 * lipFine) * vLipDense) * lipFade;
        if (vLipUv.y > tipHeight) discard;
        ${grassScan ? `
        vec3 scanCol = texture2D(uGrassScan, vLipXZ / 2.5).rgb;
        ` : `
        vec3 scanCol = vec3(0.135, 0.236, 0.027);
        `}
        float dryLip = smoothstep(0.45, 0.85, lipClump);
        vec3 organicLip = mix(vec3(0.84, 0.96, 0.76), vec3(1.22, 1.04, 0.68), dryLip * 0.65 + strand.g * 0.35);
        float ao = mix(0.28, 1.22, vLipUv.y);
        diffuseColor.rgb = scanCol * uTurfTint * organicLip * ao;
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
