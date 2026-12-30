import * as THREE from 'three';
import { clamp, smoothstep } from '../core/math';
import { VALLEY_SUN_DIRECTION } from '../graphics/valleySky';
import { PIT_WALL_HEIGHT } from './trackWalls';
import type { TrackSpline } from './trackSpline';

// 1x1 white neutral fallback keeps shaders valid in showroom, editor, and headless unit tests.
const FALLBACK_DATA = new Uint8Array([255, 255, 128, 255]);
function makeFallbackTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(FALLBACK_DATA, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

const fallbackWorldTex = makeFallbackTexture();
const fallbackTrackTex = makeFallbackTexture();

/** Shared uniforms updated once when a circuit loads or weather/time-of-day changes. */
export const bakedLightingUniforms = {
  uBakeWorldMap: { value: fallbackWorldTex as THREE.DataTexture },
  uBakeWorldBounds: { value: new THREE.Vector4(0, 0, 1, 1) },
  uBakeTrackMap: { value: fallbackTrackTex as THREE.DataTexture },
  uBakeShadowStrength: { value: 0 },
  uBakeAoStrength: { value: 0 },
  uBakeDynRadius: { value: 0 },
  uBakeActive: { value: 0 },
};

const WORLD_RES = 512;
const TRACK_U = 128;
const TRACK_V = 2048;

interface CasterBox {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface BakedLightingHandle {
  readonly worldMap: THREE.DataTexture;
  readonly trackMap: THREE.DataTexture;
  readonly worldBounds: THREE.Vector4;
  rebake(sunDir: THREE.Vector3): void;
  dispose(): void;
}

function collectCasterBoxes(groups: readonly (THREE.Object3D | undefined)[]): CasterBox[] {
  const boxes: CasterBox[] = [];
  const localBox = new THREE.Box3();
  const worldBox = new THREE.Box3();
  const mat = new THREE.Matrix4();
  const instMat = new THREE.Matrix4();

  const pushBox = (b: THREE.Box3) => {
    const sx = b.max.x - b.min.x;
    const sy = b.max.y - b.min.y;
    const sz = b.max.z - b.min.z;
    if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) return;
    // Skip tiny signs/props and massive ground planes.
    if (sy < 2.2 || sy > 58 || sx > 180 || sz > 180 || (sx < 1.2 && sz < 1.2)) return;
    boxes.push({ minX: b.min.x, minY: b.min.y, minZ: b.min.z, maxX: b.max.x, maxY: b.max.y, maxZ: b.max.z });
  };

  for (const root of groups) {
    if (!root) continue;
    root.updateWorldMatrix(true, true);
    root.traverse(node => {
      if (!(node instanceof THREE.Mesh) || !node.visible) return;
      const nm = node.name;
      if (nm.includes('terrain') || nm.includes('asphalt') || nm.includes('runoff') || nm.includes('markings')) return;
      const geom = node.geometry;
      if (!geom) return;
      if (!geom.boundingBox) geom.computeBoundingBox();
      if (!geom.boundingBox) return;
      if (node instanceof THREE.InstancedMesh) {
        if (node.count > 220) return;
        for (let i = 0; i < node.count; i++) {
          node.getMatrixAt(i, instMat);
          mat.multiplyMatrices(node.matrixWorld, instMat);
          localBox.copy(geom.boundingBox).applyMatrix4(mat);
          pushBox(localBox);
        }
      } else {
        worldBox.copy(geom.boundingBox).applyMatrix4(node.matrixWorld);
        pushBox(worldBox);
      }
    });
  }
  return boxes;
}

function hash2D(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Bakes crisp, zero-per-frame-cost static light & shadow maps once per circuit:
 *   1. `worldMap` (512×512 RGBA, 1 MB): terrain horizon relief shadows, valley concavity AO,
 *      tall forest canopy shadows, and grandstand/building shadows across the entire venue.
 *   2. `trackMap` (128×2048 RGBA, 1 MB, aligned to vRoadWear.xy): razor-sharp ~10 cm lateral
 *      shadows & crevice AO from barriers, pit wall, catch fence, grandstands, and trees.
 */
export function bakeCircuitLighting(
  track: TrackSpline,
  heightAt: (x: number, z: number) => number,
  trees: Float32Array | undefined,
  staticGroups: readonly (THREE.Object3D | undefined)[],
  initialSunDir: THREE.Vector3 = VALLEY_SUN_DIRECTION,
): BakedLightingHandle {
  // Fit world map tightly around the track + pit corridor + generous forest halo for crisp texel density.
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of track.samples) {
    minX = Math.min(minX, s.pos.x);
    maxX = Math.max(maxX, s.pos.x);
    minZ = Math.min(minZ, s.pos.z);
    maxZ = Math.max(maxZ, s.pos.z);
  }
  const pad = 165;
  minX -= pad; maxX += pad;
  minZ -= pad; maxZ += pad;
  const spanX = Math.max(100, maxX - minX);
  const spanZ = Math.max(100, maxZ - minZ);
  const invSpanX = 1 / spanX;
  const invSpanZ = 1 / spanZ;
  const worldBounds = new THREE.Vector4(minX, minZ, invSpanX, invSpanZ);

  // Precompute terrain heightfield once on a 256×256 grid (fast horizon raymarching & AO).
  const H_RES = 256;
  const heights = new Float32Array(H_RES * H_RES);
  const hCellX = spanX / (H_RES - 1);
  const hCellZ = spanZ / (H_RES - 1);
  for (let j = 0; j < H_RES; j++) {
    const wz = minZ + j * hCellZ;
    for (let i = 0; i < H_RES; i++) {
      heights[j * H_RES + i] = heightAt(minX + i * hCellX, wz);
    }
  }
  const sampleH = (wx: number, wz: number): number => {
    const fx = clamp((wx - minX) * invSpanX * (H_RES - 1), 0, H_RES - 1.001);
    const fz = clamp((wz - minZ) * invSpanZ * (H_RES - 1), 0, H_RES - 1.001);
    const ix = fx | 0;
    const iz = fz | 0;
    const u = fx - ix;
    const v = fz - iz;
    const row = iz * H_RES + ix;
    const a = heights[row];
    const b = heights[row + 1];
    const c = heights[row + H_RES];
    const d = heights[row + H_RES + 1];
    return (1 - v) * (a + (b - a) * u) + v * (c + (d - c) * u);
  };

  // Collect static architectural & tree shadow casters once.
  const boxes = collectCasterBoxes(staticGroups);

  // Preallocate GPU textures & CPU scratch arrays (zero GC on daylight <-> golden-hour rebake).
  const worldBytes = new Uint8Array(WORLD_RES * WORLD_RES * 4);
  const worldSun = new Float32Array(WORLD_RES * WORLD_RES);
  const worldAo = new Float32Array(WORLD_RES * WORLD_RES);
  const worldDapple = new Float32Array(WORLD_RES * WORLD_RES);
  const tmpBlur = new Float32Array(WORLD_RES * WORLD_RES);

  const trackBytes = new Uint8Array(TRACK_U * TRACK_V * 4);
  const trackSun = new Float32Array(TRACK_U * TRACK_V);
  const trackAo = new Float32Array(TRACK_U * TRACK_V);

  // Precompute valley-bowl terrain ambient occlusion once (independent of sun direction).
  const baseTerrainAo = new Float32Array(H_RES * H_RES);
  for (let j = 0; j < H_RES; j++) {
    const wz = minZ + j * hCellZ;
    for (let i = 0; i < H_RES; i++) {
      const wx = minX + i * hCellX;
      const h0 = heights[j * H_RES + i];
      const avg = (
        sampleH(wx - 16, wz) + sampleH(wx + 16, wz) +
        sampleH(wx, wz - 16) + sampleH(wx, wz + 16) +
        sampleH(wx - 34, wz - 34) + sampleH(wx + 34, wz + 34) +
        sampleH(wx + 34, wz - 34) + sampleH(wx - 34, wz + 34)
      ) * 0.125;
      const concavity = Math.max(0, avg - h0);
      baseTerrainAo[j * H_RES + i] = clamp(1 - concavity * 0.048, 0.52, 1.0);
    }
  }

  // Track spatial lookup grid for ultra-fast stamping onto the track-space map.
  const cellM = 28;
  const trackCells = new Map<number, number[]>();
  const sampleStep = Math.max(1, Math.floor(track.samples.length / 2048));
  for (let idx = 0; idx < track.samples.length; idx += sampleStep) {
    const p = track.samples[idx].pos;
    const key = Math.floor(p.x / cellM) * 65536 + Math.floor(p.z / cellM);
    const list = trackCells.get(key);
    if (list) list.push(idx);
    else trackCells.set(key, [idx]);
  }

  // Preallocate reusable visit token array to avoid Set allocations per tree stamp.
  const visitToken = new Int32Array(track.samples.length);
  let curToken = 0;
  const stampTrackEllipse = (
    cx: number, cz: number, rx: number, rz: number,
    sunFactor: number, aoFactor: number, dapple: boolean,
  ) => {
    const reach = Math.max(rx, rz);
    const gx0 = Math.floor((cx - reach) / cellM);
    const gx1 = Math.floor((cx + reach) / cellM);
    const gz0 = Math.floor((cz - reach) / cellM);
    const gz1 = Math.floor((cz + reach) / cellM);
    const total = track.totalLength;
    curToken++;
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const list = trackCells.get(gx * 65536 + gz);
      if (!list) continue;
      for (const idx of list) {
        if (visitToken[idx] === curToken) continue;
        visitToken[idx] = curToken;
        const s = track.samples[idx];
        const dx = cx - s.pos.x;
        const dz = cz - s.pos.z;
        const hw = s.halfWidth;
        if (Math.hypot(dx, dz) > hw + reach + 3) continue;
        const vBase = Math.round((s.s / total) * (TRACK_V - 1));
        const spanV = Math.max(1, Math.ceil((reach / total) * TRACK_V));
        for (let dv = -spanV; dv <= spanV; dv++) {
          const vi = ((vBase + dv) % TRACK_V + TRACK_V) % TRACK_V;
          const st = track.getSampleAtS((vi / (TRACK_V - 1)) * total);
          const d0x = cx - st.pos.x;
          const d0z = cz - st.pos.z;
          const along = d0x * st.tangent.x + d0z * st.tangent.z;
          if (Math.abs(along) > reach + 1.5) continue;
          for (let ui = 0; ui < TRACK_U; ui++) {
            const lat = ((ui / (TRACK_U - 1)) * 2 - 1) * st.halfWidth;
            const px = st.pos.x + st.right.x * lat;
            const pz = st.pos.z + st.right.z * lat;
            const qx = (px - cx) / rx;
            const qz = (pz - cz) / rz;
            const d2 = qx * qx + qz * qz;
            if (d2 >= 1) continue;
            let falloff = (1 - d2);
            falloff *= falloff;
            if (dapple) falloff *= 0.62 + 0.38 * hash2D(px * 2, pz * 2);
            const k = vi * TRACK_U + ui;
            trackSun[k] = Math.min(trackSun[k], 1 - (1 - sunFactor) * falloff);
            trackAo[k] = Math.min(trackAo[k], 1 - (1 - aoFactor) * falloff * 0.72);
          }
        }
      }
    }
  };

  const stampWorldEllipse = (
    cx: number, cz: number, rx: number, rz: number,
    sunFactor: number, aoFactor: number, dapple: boolean,
  ) => {
    const x0 = Math.max(0, Math.floor((cx - rx - minX) * invSpanX * (WORLD_RES - 1)));
    const x1 = Math.min(WORLD_RES - 1, Math.ceil((cx + rx - minX) * invSpanX * (WORLD_RES - 1)));
    const z0 = Math.max(0, Math.floor((cz - rz - minZ) * invSpanZ * (WORLD_RES - 1)));
    const z1 = Math.min(WORLD_RES - 1, Math.ceil((cz + rz - minZ) * invSpanZ * (WORLD_RES - 1)));
    if (x0 > x1 || z0 > z1) return;
    const invRx = 1 / Math.max(0.5, rx);
    const invRz = 1 / Math.max(0.5, rz);
    for (let j = z0; j <= z1; j++) {
      const wz = minZ + (j / (WORLD_RES - 1)) * spanZ;
      const qz = (wz - cz) * invRz;
      const qz2 = qz * qz;
      const row = j * WORLD_RES;
      for (let i = x0; i <= x1; i++) {
        const wx = minX + (i / (WORLD_RES - 1)) * spanX;
        const qx = (wx - cx) * invRx;
        const d2 = qx * qx + qz2;
        if (d2 >= 1) continue;
        let falloff = 1 - d2;
        falloff *= falloff;
        const k = row + i;
        if (dapple) {
          const leaf = 0.65 + 0.35 * hash2D(i, j);
          worldSun[k] = Math.min(worldSun[k], 1 - (1 - sunFactor) * falloff * leaf);
          worldDapple[k] = Math.min(worldDapple[k], 1 - falloff * 0.45);
        } else {
          worldSun[k] = Math.min(worldSun[k], 1 - (1 - sunFactor) * falloff);
        }
        worldAo[k] = Math.min(worldAo[k], 1 - (1 - aoFactor) * falloff);
      }
    }
  };

  const stampWorldBox = (
    b: CasterBox, sx: number, sz: number, sunY: number,
  ) => {
    const h = b.maxY - b.minY;
    const reach = Math.min(42, h / Math.max(0.36, sunY));
    const ox = -sx * reach;
    const oz = -sz * reach;
    const bMinX = Math.min(b.minX, b.minX + ox) - 1.5;
    const bMaxX = Math.max(b.maxX, b.maxX + ox) + 1.5;
    const bMinZ = Math.min(b.minZ, b.minZ + oz) - 1.5;
    const bMaxZ = Math.max(b.maxZ, b.maxZ + oz) + 1.5;
    const x0 = Math.max(0, Math.floor((bMinX - minX) * invSpanX * (WORLD_RES - 1)));
    const x1 = Math.min(WORLD_RES - 1, Math.ceil((bMaxX - minX) * invSpanX * (WORLD_RES - 1)));
    const z0 = Math.max(0, Math.floor((bMinZ - minZ) * invSpanZ * (WORLD_RES - 1)));
    const z1 = Math.min(WORLD_RES - 1, Math.ceil((bMaxZ - minZ) * invSpanZ * (WORLD_RES - 1)));
    if (x0 > x1 || z0 > z1) return;
    const midX = (b.minX + b.maxX) * 0.5 + ox * 0.5;
    const midZ = (b.minZ + b.maxZ) * 0.5 + oz * 0.5;
    const hx = (bMaxX - bMinX) * 0.5;
    const hz = (bMaxZ - bMinZ) * 0.5;
    for (let j = z0; j <= z1; j++) {
      const wz = minZ + (j / (WORLD_RES - 1)) * spanZ;
      const row = j * WORLD_RES;
      for (let i = x0; i <= x1; i++) {
        const wx = minX + (i / (WORLD_RES - 1)) * spanX;
        const ux = Math.abs(wx - midX) / Math.max(0.5, hx);
        const uz = Math.abs(wz - midZ) / Math.max(0.5, hz);
        const edge = Math.max(ux, uz);
        if (edge >= 1) continue;
        const fall = 1 - smoothstep(0.68, 1.0, edge);
        const k = row + i;
        worldSun[k] = Math.min(worldSun[k], 1 - 0.78 * fall);
        worldAo[k] = Math.min(worldAo[k], 1 - 0.42 * fall);
      }
    }
    // Also project onto the high-resolution track strip if near the road.
    stampTrackEllipse(midX, midZ, Math.max(2, hx * 0.95), Math.max(2, hz * 0.95), 0.24, 0.55, false);
  };

  const blur512 = (arr: Float32Array) => {
    for (let j = 0; j < WORLD_RES; j++) {
      const r = j * WORLD_RES;
      tmpBlur[r] = arr[r];
      tmpBlur[r + WORLD_RES - 1] = arr[r + WORLD_RES - 1];
      for (let i = 1; i < WORLD_RES - 1; i++) {
        tmpBlur[r + i] = (arr[r + i - 1] + arr[r + i] * 2 + arr[r + i + 1]) * 0.25;
      }
    }
    for (let j = 1; j < WORLD_RES - 1; j++) {
      const r = j * WORLD_RES;
      for (let i = 0; i < WORLD_RES; i++) {
        arr[r + i] = (tmpBlur[r - WORLD_RES + i] + tmpBlur[r + i] * 2 + tmpBlur[r + WORLD_RES + i]) * 0.25;
      }
    }
  };

  const worldMap = new THREE.DataTexture(worldBytes, WORLD_RES, WORLD_RES, THREE.RGBAFormat);
  worldMap.colorSpace = THREE.NoColorSpace;
  worldMap.minFilter = THREE.LinearFilter;
  worldMap.magFilter = THREE.LinearFilter;
  worldMap.wrapS = THREE.ClampToEdgeWrapping;
  worldMap.wrapT = THREE.ClampToEdgeWrapping;
  worldMap.generateMipmaps = false;

  const trackMap = new THREE.DataTexture(trackBytes, TRACK_U, TRACK_V, THREE.RGBAFormat);
  trackMap.colorSpace = THREE.NoColorSpace;
  trackMap.minFilter = THREE.LinearFilter;
  trackMap.magFilter = THREE.LinearFilter;
  trackMap.wrapS = THREE.ClampToEdgeWrapping;
  trackMap.wrapT = THREE.RepeatWrapping;
  trackMap.generateMipmaps = false;

  const sun = new THREE.Vector3();
  const raySteps = [8, 18, 34, 58, 92, 140, 210, 300] as const;
  let lastSunX = NaN, lastSunY = NaN, lastSunZ = NaN;

  const rebake = (sunDir: THREE.Vector3) => {
    sun.copy(sunDir).normalize();
    if (Math.abs(sun.x - lastSunX) < 0.01 && Math.abs(sun.y - lastSunY) < 0.01 && Math.abs(sun.z - lastSunZ) < 0.01) {
      return;
    }
    lastSunX = sun.x; lastSunY = sun.y; lastSunZ = sun.z;

    const sunY = Math.max(0.20, sun.y);
    const sx = sun.x;
    const sz = sun.z;

    // 1. World terrain self-shadowing (8-step horizon raymarch on 256×256, upsampled bilinearly to 512×512).
    const hSun = new Float32Array(H_RES * H_RES);
    for (let j = 0; j < H_RES; j++) {
      const wz = minZ + j * hCellZ;
      for (let i = 0; i < H_RES; i++) {
        const wx = minX + i * hCellX;
        const h0 = heights[j * H_RES + i];
        let occ = 0;
        for (let k = 0; k < raySteps.length; k++) {
          const dist = raySteps[k];
          const hitH = sampleH(wx + sx * dist, wz + sz * dist);
          const diff = hitH - (h0 + sunY * dist);
          if (diff > 0.6) {
            occ = Math.max(occ, clamp(diff / (6 + dist * 0.06), 0, 1));
          }
        }
        hSun[j * H_RES + i] = 1 - occ * 0.85;
      }
    }

    for (let j = 0; j < WORLD_RES; j++) {
      const fz = (j / (WORLD_RES - 1)) * (H_RES - 1);
      const iz = Math.min(H_RES - 2, fz | 0);
      const v = fz - iz;
      const row = j * WORLD_RES;
      for (let i = 0; i < WORLD_RES; i++) {
        const fx = (i / (WORLD_RES - 1)) * (H_RES - 1);
        const ix = Math.min(H_RES - 2, fx | 0);
        const u = fx - ix;
        const hr = iz * H_RES + ix;
        const sVal = (1 - v) * (hSun[hr] + (hSun[hr + 1] - hSun[hr]) * u)
          + v * (hSun[hr + H_RES] + (hSun[hr + H_RES + 1] - hSun[hr + H_RES]) * u);
        const aVal = (1 - v) * (baseTerrainAo[hr] + (baseTerrainAo[hr + 1] - baseTerrainAo[hr]) * u)
          + v * (baseTerrainAo[hr + H_RES] + (baseTerrainAo[hr + H_RES + 1] - baseTerrainAo[hr + H_RES]) * u);
        worldSun[row + i] = sVal;
        worldAo[row + i] = aVal;
        worldDapple[row + i] = 1;
      }
    }

    // 2. Initialize high-resolution track strip from terrain shadow + subtle barrier edge AO.
    const total = track.totalLength;
    for (let vi = 0; vi < TRACK_V; vi++) {
      const s = (vi / (TRACK_V - 1)) * total;
      const st = track.getSampleAtS(s);
      const hw = st.halfWidth;
      const row = vi * TRACK_U;
      for (let ui = 0; ui < TRACK_U; ui++) {
        const uNorm = ui / (TRACK_U - 1);
        const lat = (uNorm * 2 - 1) * hw;
        const wx = st.pos.x + st.right.x * lat;
        const wz = st.pos.z + st.right.z * lat;
        const tx = Math.round(clamp((wx - minX) * invSpanX * (WORLD_RES - 1), 0, WORLD_RES - 1));
        const tz = Math.round(clamp((wz - minZ) * invSpanZ * (WORLD_RES - 1), 0, WORLD_RES - 1));
        const wk = tz * WORLD_RES + tx;
        const edgeDist = Math.min(uNorm, 1 - uNorm) * hw * 2;
        const kerbAo = mixFloat(0.76, 1.0, smoothstep(0.0, 1.35, edgeDist));
        trackSun[row + ui] = worldSun[wk];
        trackAo[row + ui] = Math.min(worldAo[wk], kerbAo);
      }
    }

    // 3. Stamp gigantic volumetric trees onto BOTH worldMap and trackMap (offset away from sun).
    if (trees && trees.length >= 5) {
      const stretch = Math.min(2.1, 0.88 / Math.max(0.42, sunY));
      for (let i = 0; i < trees.length; i += 5) {
        const tx = trees[i];
        const tz = trees[i + 2];
        const h = trees[i + 3] * 1.48;
        const crownR = Math.max(2.6, trees[i + 3] * 0.62);
        const shX = tx - sx * h * stretch * 0.52;
        const shZ = tz - sz * h * stretch * 0.52;
        const shR = crownR * 1.25;
        stampWorldEllipse(shX, shZ, shR, shR, 0.28, 0.60, true);
        stampWorldEllipse(tx, tz, crownR * 1.05, crownR * 1.05, 0.72, 0.44, true);
        // Only touch trackMap for trees whose shadow cell overlaps a track sample cell.
        const gx = Math.floor(shX / cellM);
        const gz = Math.floor(shZ / cellM);
        if (trackCells.has(gx * 65536 + gz)) {
          stampTrackEllipse(shX, shZ, shR * 1.08, shR * 1.08, 0.30, 0.68, true);
        }
      }
    }

    // 4. Stamp grandstands, pit buildings, gantries, and bridges.
    for (const b of boxes) stampWorldBox(b, sx, sz, sunY);

    // 5. Stamp crisp pit wall + FIA catch fence shadow & contact AO onto the high-res track strip.
    const pitWallReach = Math.min(9.5, (PIT_WALL_HEIGHT + 3.5) / Math.max(0.42, sunY));
    const pitWallStations = track.walls.pitWallStations;
    if (pitWallStations.length > 1) {
      for (let i = 0; i < pitWallStations.length; i += 2) {
        const ws = pitWallStations[i];
        const g = track.queryGround(ws.position.x, ws.position.z);
        const sIdx = Math.round((g.trackS / total) * (TRACK_V - 1)) % TRACK_V;
        const st = track.getSampleAtS((sIdx / (TRACK_V - 1)) * total);
        const hw = st.halfWidth;
        const wallLat = g.trackOffset;
        const shadowDirLat = -(sx * st.right.x + sz * st.right.z);
        const solidReach = Math.min(3.5, PIT_WALL_HEIGHT / Math.max(0.42, sunY));
        const row = sIdx * TRACK_U;
        for (let ui = 0; ui < TRACK_U; ui++) {
          const lat = ((ui / (TRACK_U - 1)) * 2 - 1) * hw;
          const dLat = (lat - wallLat) * (shadowDirLat >= 0 ? 1 : -1);
          const absEdge = Math.abs(lat - wallLat);
          if (absEdge < 1.6) {
            trackAo[row + ui] = Math.min(trackAo[row + ui], mixFloat(0.62, 1.0, absEdge / 1.6));
          }
          if (dLat > 0 && dLat < pitWallReach) {
            const wallSh = dLat < solidReach ? 0.34 : mixFloat(0.60, 1.0, (dLat - solidReach) / Math.max(0.5, pitWallReach - solidReach));
            trackSun[row + ui] = Math.min(trackSun[row + ui], wallSh);
          }
        }
      }
    }

    // 6. Stamp tight barrier grounding AO + short barrier sun shadow along left/right track edges.
    for (let vi = 0; vi < TRACK_V; vi++) {
      const s = (vi / (TRACK_V - 1)) * total;
      const st = track.getSampleAtS(s);
      const hw = st.halfWidth;
      const shadowLat = -(sx * st.right.x + sz * st.right.z);
      const barReach = Math.min(2.6, 1.05 / Math.max(0.45, sunY));
      const row = vi * TRACK_U;
      for (const side of [-1, 1] as const) {
        const barOff = side < 0 ? st.leftBarrier : st.rightBarrier;
        const gapFromEdge = Math.abs(barOff) - hw;
        if (gapFromEdge > barReach + 1.2) continue;
        const castsOntoTrack = (side < 0 && shadowLat > 0.08) || (side > 0 && shadowLat < -0.08);
        if (!castsOntoTrack) continue;
        const reachOnTrack = Math.max(0, barReach - gapFromEdge);
        if (reachOnTrack <= 0.05) continue;
        for (let ui = 0; ui < TRACK_U; ui++) {
          const lat = ((ui / (TRACK_U - 1)) * 2 - 1) * hw;
          const distFromEdge = side < 0 ? lat + hw : hw - lat;
          if (distFromEdge < reachOnTrack) {
            const t = distFromEdge / reachOnTrack;
            trackSun[row + ui] = Math.min(trackSun[row + ui], mixFloat(0.46, 1.0, t));
          }
        }
      }
    }

    // Soft penumbra pass eliminates any pixel stair-stepping on terrain & foliage shadows.
    blur512(worldSun);
    blur512(worldAo);

    for (let i = 0; i < WORLD_RES * WORLD_RES; i++) {
      worldBytes[i * 4] = Math.round(clamp(worldSun[i], 0, 1) * 255);
      worldBytes[i * 4 + 1] = Math.round(clamp(worldAo[i], 0, 1) * 255);
      worldBytes[i * 4 + 2] = Math.round(clamp(worldDapple[i], 0, 1) * 255);
      worldBytes[i * 4 + 3] = 255;
    }
    worldMap.needsUpdate = true;

    for (let i = 0; i < TRACK_U * TRACK_V; i++) {
      trackBytes[i * 4] = Math.round(clamp(trackSun[i], 0, 1) * 255);
      trackBytes[i * 4 + 1] = Math.round(clamp(trackAo[i], 0, 1) * 255);
      trackBytes[i * 4 + 2] = 255;
      trackBytes[i * 4 + 3] = 255;
    }
    trackMap.needsUpdate = true;

    bakedLightingUniforms.uBakeWorldMap.value = worldMap;
    bakedLightingUniforms.uBakeWorldBounds.value.copy(worldBounds);
    bakedLightingUniforms.uBakeTrackMap.value = trackMap;
    bakedLightingUniforms.uBakeActive.value = 1;
  };

  rebake(initialSunDir);

  return {
    worldMap,
    trackMap,
    worldBounds,
    rebake,
    dispose() {
      if (bakedLightingUniforms.uBakeWorldMap.value === worldMap) {
        bakedLightingUniforms.uBakeWorldMap.value = fallbackWorldTex;
        bakedLightingUniforms.uBakeTrackMap.value = fallbackTrackTex;
        bakedLightingUniforms.uBakeActive.value = 0;
      }
      worldMap.dispose();
      trackMap.dispose();
    },
  };
}

function mixFloat(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Injects baked world/track shadow & AO lookup into any MeshStandardMaterial shader.
 * Mode 'road' reads both the high-res track strip (vRoadWear.xy) and world canopy dapple.
 * Mode 'world' reads only the world-space map (zero extra vertex attributes).
 */
export function applyBakedWorldLighting(
  shader: THREE.WebGLProgramParametersWithUniforms,
  mode: 'world' | 'road',
): void {
  Object.assign(shader.uniforms, bakedLightingUniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vBakeWorldPos;')
    .replace('#include <project_vertex>', /* glsl */ `
      #include <project_vertex>
      vec4 bakeWp = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        bakeWp = instanceMatrix * bakeWp;
      #endif
      vBakeWorldPos = ( modelMatrix * bakeWp ).xyz;
    `);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', /* glsl */ `
      #include <common>
      varying vec3 vBakeWorldPos;
      uniform sampler2D uBakeWorldMap;
      uniform vec4 uBakeWorldBounds;
      ${mode === 'road' ? 'uniform sampler2D uBakeTrackMap;' : ''}
      uniform float uBakeShadowStrength;
      uniform float uBakeAoStrength;
      uniform float uBakeDynRadius;
      uniform float uBakeActive;
    `)
    .replace('#include <lights_fragment_end>', /* glsl */ `
      #include <lights_fragment_end>
      if ( uBakeActive > 0.5 ) {
        vec2 bakeWuv = ( vBakeWorldPos.xz - uBakeWorldBounds.xy ) * uBakeWorldBounds.zw;
        bool inBake = all( greaterThanEqual( bakeWuv, vec2( 0.0 ) ) ) && all( lessThanEqual( bakeWuv, vec2( 1.0 ) ) );
        vec3 bakeWorld = inBake ? texture2D( uBakeWorldMap, bakeWuv ).rgb : vec3( 1.0 );
        ${mode === 'road' ? `
          vec2 bakeRd = texture2D( uBakeTrackMap, vec2( vRoadWear.x, vRoadWear.y ) ).rg;
          float bakeSun = min( bakeWorld.r, bakeRd.r );
          float bakeAo = min( bakeWorld.g, bakeRd.g );
        ` : `
          float bakeSun = bakeWorld.r;
          float bakeAo = bakeWorld.g;
        `}
        float bakeAoMul = mix( 1.0, mix( 0.42, 1.0, bakeAo ), uBakeAoStrength );
        reflectedLight.indirectDiffuse *= bakeAoMul;
        reflectedLight.indirectSpecular *= mix( 0.62, 1.0, bakeAoMul );
        float bakeDist = length( vBakeWorldPos - cameraPosition );
        float bakeFade = uBakeDynRadius > 1.0 ? smoothstep( uBakeDynRadius * 0.72, uBakeDynRadius * 1.15, bakeDist ) : 1.0;
        float bakeSunMul = mix( 1.0, mix( 0.34, 1.0, bakeSun ), uBakeShadowStrength * bakeFade );
        reflectedLight.directDiffuse *= bakeSunMul;
        reflectedLight.directSpecular *= mix( 0.38, 1.0, bakeSunMul );
        // Subtle cool-azure skylight fill inside deep baked shadows avoids muddy black crevices.
        float deepSh = ( 1.0 - bakeSunMul ) * ( 0.65 + 0.35 * bakeAoMul );
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3( 0.032, 0.052, 0.088 ) * deepSh;
      }
    `);
}
