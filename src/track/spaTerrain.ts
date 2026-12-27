import { terrainSurfaceShader } from './terrainSurfaceShader';
import { surfaceAnisotropy } from '../graphics/realSurfaces';
import { activeMaxAnisotropy } from '../graphics/textureGenerator';
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/math';
import type { TerrainSurface, ValleyTerrain } from './valleyTerrain';
import type { TrackSpline } from './trackSpline';

const STEP_M = 12;
const GRID_SIZE = 461;
const TILE_CELLS = 30;
const PIT_PATCH_CELLS = 40;

export interface CircuitLandscapeProfile {
  region?: string;
  buildings?: readonly (readonly number[])[];
  turns?: readonly number[];
  id: string;
  name: string;
  accent: string;
  brakingPoints: readonly number[];
  bounds: readonly number[];
  lake: readonly (readonly number[])[];
  stands: readonly (readonly (readonly number[])[])[];
}

export interface SpaLandscape {
  elevation: Int16Array;
  aerialBlend: Uint8Array;
  groundTone: Uint8Array;
  aerial: THREE.Texture;
  trees: Float32Array;
  regionalGroves?: boolean;
  profile?: CircuitLandscapeProfile;
}

const woodlandFiles = new Map<string, Promise<Float32Array>>();

export function loadMappedWoodland(id: string, regional = false): Promise<Float32Array> {
  const key = id + (regional ? '-groves' : '-woodland');
  const current = woodlandFiles.get(key);
  if (current) return current;
  const version = regional ? '?v=2' : '';
  const loading = fetch(`${import.meta.env.BASE_URL}assets/circuits/${key}.bin${version}`).then(async response => {
    if (!response.ok) throw new Error(`Circuit woodland returned HTTP ${response.status}.`);
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength % 20 !== 0) throw new Error('The circuit woodland data is incomplete.');
    return new Float32Array(bytes);
  });
  woodlandFiles.set(key, loading);
  void loading.catch(() => woodlandFiles.delete(key));
  return loading;
}

export async function loadSpaLandscape(profile?: CircuitLandscapeProfile, regionalGroves = false): Promise<SpaLandscape> {
  const base = `${import.meta.env.BASE_URL}assets/`;
  const path = profile ? `circuits/${profile.id}-` : 'spa/';
  const load = async (name: string): Promise<ArrayBuffer> => {
    const res = await fetch(base + name);
    if (!res.ok) throw new Error(`Circuit asset ${name} returned HTTP ${res.status}`);
    return res.arrayBuffer();
  };
  const textures = new THREE.TextureLoader();
  const loadTexture = (name: string): Promise<THREE.Texture> => textures.loadAsync(base + name).catch((cause: unknown) => {
    throw new Error(`Could not load circuit texture ${name}.`, { cause });
  });
  const [relief, aerial] = await Promise.all([
    load(`${path}relief.bin`),
    loadTexture(`${path}${profile ? 'ground.webp' : 'ardennes-aerial.webp'}`),
  ]);
  const treePositions = new Float32Array(0);
  const cells = GRID_SIZE ** 2;
  if (relief.byteLength !== cells * 4) {
    throw new Error('The circuit terrain data is incomplete.');
  }
  aerial.colorSpace = THREE.SRGBColorSpace;
  aerial.userData.terrain = true;
  aerial.anisotropy = surfaceAnisotropy(aerial, activeMaxAnisotropy);
  aerial.userData.anisotropic = true;
  return {
    elevation: new Int16Array(relief, 0, cells),
    aerialBlend: new Uint8Array(relief, cells * 2, cells),
    groundTone: new Uint8Array(relief, cells * 3, cells),
    aerial, trees: treePositions, profile, regionalGroves,
  };
}

export function buildSpaTerrain(landscape: SpaLandscape, detail: THREE.Texture, track: TrackSpline): ValleyTerrain {
  const [minX, minZ, maxX, maxZ] = landscape.profile?.bounds ?? [-1400, -1400, 1400, 1400];
  const material = new THREE.MeshStandardMaterial({ map: landscape.aerial, roughness: 0.96, metalness: 0.0 });
  terrainSurfaceShader(material, landscape, detail);
  const heightScale = landscape.profile ? 0.025 : 0.01;
  const readHeight = (x: number, z: number) => landscape.elevation[z * GRID_SIZE + x] * heightScale;
  const group = new THREE.Group();
  group.name = landscape.profile ? 'Mapped circuit terrain' : 'Spa and Ardennes terrain';
  const normals = new THREE.Vector3();
  const pitBounds = new THREE.Box2();
  for (const p of track.pitLane.path ?? []) pitBounds.expandByPoint(new THREE.Vector2(p.x, p.z));
  pitBounds.expandByScalar(27);

  // Precompute a C0-continuous track-cradle engraving delta on the terrain grid so
  // terrain can NEVER poke through or overlap asphalt, kerbs, or runoff, while ramping
  // smoothly back up to the surveyed relief behind the barriers with zero cell seams.
  const cellCount = GRID_SIZE * GRID_SIZE;
  const cradleDistSq = new Float32Array(cellCount).fill(Infinity);
  const cradleBedY = new Float32Array(cellCount);
  const cradleBarrier = new Float32Array(cellCount);
  const cradleOuter = 20;
  const isMonaco = landscape.profile?.id === 'district-04';
  const trackTileBoxes: THREE.Box2[] = [];
  for (let i = 0; i < track.samples.length; i += 2) {
    const s = track.samples[i];
    if (isMonaco && s.s >= 1595 && s.s <= 1895) continue; // Keep hillside intact over harbour tunnel.
    const maxBar = Math.max(-s.leftBarrier, s.rightBarrier);
    const radius = maxBar + cradleOuter;
    const radiusSq = radius * radius;
    const x0 = Math.max(0, Math.floor((s.pos.x - radius - minX) / STEP_M));
    const x1 = Math.min(GRID_SIZE - 1, Math.ceil((s.pos.x + radius - minX) / STEP_M));
    const z0 = Math.max(0, Math.floor((s.pos.z - radius - minZ) / STEP_M));
    const z1 = Math.min(GRID_SIZE - 1, Math.ceil((s.pos.z + radius - minZ) / STEP_M));
    if (i % 12 === 0) {
      trackTileBoxes.push(new THREE.Box2(
        new THREE.Vector2(s.pos.x - maxBar - 18, s.pos.z - maxBar - 18),
        new THREE.Vector2(s.pos.x + maxBar + 18, s.pos.z + maxBar + 18),
      ));
    }
    const bank = Math.sin(s.bankingRad);
    for (let gz = z0; gz <= z1; gz++) {
      const wz = minZ + gz * STEP_M;
      const dz = wz - s.pos.z;
      for (let gx = x0; gx <= x1; gx++) {
        const wx = minX + gx * STEP_M;
        const dx = wx - s.pos.x;
        const d2 = dx * dx + dz * dz;
        if (d2 >= radiusSq) continue;
        const v = gz * GRID_SIZE + gx;
        const soilH = readHeight(gx, gz);
        const lat = dx * s.right.x + dz * s.right.z;
        const bedY = s.pos.y + clamp(lat, -s.halfWidth - 2, s.halfWidth + 2) * bank;
        // Skip cliffs far above tunnels or deep valleys far below elevated overpasses (e.g. Suzuka crossover).
        if (soilH - bedY > 15 || bedY - soilH > 12) continue;
        if (d2 >= cradleDistSq[v]) continue;
        cradleDistSq[v] = d2;
        cradleBedY[v] = bedY;
        cradleBarrier[v] = lat < 0 ? -s.leftBarrier : s.rightBarrier;
      }
    }
  }

  // Collapse distance/bed/barrier into a single smooth negative delta per vertex for bilinear queries.
  const cradleDelta = new Float32Array(cellCount);
  for (let v = 0; v < cellCount; v++) {
    const d2 = cradleDistSq[v];
    if (!Number.isFinite(d2)) continue;
    const dist = Math.sqrt(d2);
    const inner = cradleBarrier[v] + 1.6;
    const outer = cradleBarrier[v] + cradleOuter;
    if (dist >= outer) continue;
    const soilH = landscape.elevation[v] * heightScale;
    const cut = Math.min(0, cradleBedY[v] - 0.72 - soilH);
    cradleDelta[v] = dist <= inner ? cut : lerp(cut, 0, smoothstep(inner, outer, dist));
  }

  function engraveHeight(x: number, z: number, soil: number): number {
    const fx = (x - minX) / STEP_M;
    const fz = (z - minZ) / STEP_M;
    if (fx < 0 || fz < 0 || fx > GRID_SIZE - 1 || fz > GRID_SIZE - 1) return soil;
    const ix = Math.min(GRID_SIZE - 2, Math.floor(fx));
    const iz = Math.min(GRID_SIZE - 2, Math.floor(fz));
    const u = fx - ix;
    const v = fz - iz;
    const row0 = iz * GRID_SIZE + ix;
    const row1 = row0 + GRID_SIZE;
    const d0 = lerp(cradleDelta[row0], cradleDelta[row0 + 1], u);
    const d1 = lerp(cradleDelta[row1], cradleDelta[row1 + 1], u);
    return soil + lerp(d0, d1, v);
  }

  const base = { height: 0, grass: 0, moss: 0, slopeX: 0, slopeZ: 0 };
  function cutPitGrade(x: number, z: number, soil: number): number {
    const engraved = engraveHeight(x, z, soil);
    const pit = track.getPitLocation(x, z);
    if (!pit) return engraved;
    const right = pit.offset > 0;
    const width = right ? track.getPitApronWidth(pit.s) : track.pitLane.halfWidth ?? 3.6;
    const edge = pit.distance - width;
    const garage = right ? track.getPitGarageDepth(pit.s) : 0;
    const edgeDistance = edge - garage;
    if (edgeDistance >= 5.4) return engraved;
    const road = track.queryGround(x, z);
    const rise = Math.max(0, edgeDistance - 1.25) ** 2 * 0.055;
    const grade = Math.min(engraved, road.groundY - 0.35 + rise);
    return lerp(grade, engraved, smoothstep(1.25, 5.4, edgeDistance));
  }
  for (let gz = 0; gz < GRID_SIZE - 1; gz += TILE_CELLS) {
    for (let gx = 0; gx < GRID_SIZE - 1; gx += TILE_CELLS) {
      const cellsX = Math.min(TILE_CELLS, GRID_SIZE - 1 - gx);
      const cellsZ = Math.min(TILE_CELLS, GRID_SIZE - 1 - gz);
      const local = new THREE.Box2(new THREE.Vector2(minX + gx * STEP_M, minZ + gz * STEP_M),
        new THREE.Vector2(minX + (gx + cellsX) * STEP_M, minZ + (gz + cellsZ) * STEP_M));
      // Subdivide pit works (4x) and track cradle tiles (2x) so engraved slopes hug curves
      // with zero coarse diagonal triangles poking through the road or grass banks.
      const nearTrack = trackTileBoxes.some(box => local.intersectsBox(box));
      const divisions = local.intersectsBox(pitBounds) ? 4 : nearTrack ? 2 : 1;
      const width = cellsX * divisions;
      const depth = cellsZ * divisions;
      const stride = width + 1;
      const positions: number[] = [];
      const vertexNormals: number[] = [];
      const uv: number[] = [];
      const surfaceBlend: number[] = [];
      const indices: number[] = [];

      for (let j = 0; j <= depth; j++) {
        const z = gz + j / divisions;
        for (let i = 0; i <= width; i++) {
          const x = gx + i / divisions;
          const wx = minX + x * STEP_M, wz = minZ + z * STEP_M;
          sampleBase(wx, wz, base);
          const height = divisions > 1 ? cutPitGrade(wx, wz, base.height) : base.height;
          positions.push(wx, height, wz);
          uv.push(x / (GRID_SIZE - 1), 1 - z / (GRID_SIZE - 1));
          const id = Math.round(z) * GRID_SIZE + Math.round(x);
          surfaceBlend.push(landscape.aerialBlend[id] / 255, landscape.groundTone[id] / 255);
          if (divisions === 1) {
            const west = Math.max(0, x - 1), east = Math.min(GRID_SIZE - 1, x + 1);
            const north = Math.max(0, z - 1), south = Math.min(GRID_SIZE - 1, z + 1);
            normals.set(
              (readHeight(west, z) - readHeight(east, z)) / ((east - west) * STEP_M), 1,
              (readHeight(x, north) - readHeight(x, south)) / ((south - north) * STEP_M),
            ).normalize().toArray(vertexNormals, vertexNormals.length);
          }
          if (i === width || j === depth) continue;
          const a = j * stride + i;
          indices.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geometry.setAttribute('spaSurface', new THREE.Float32BufferAttribute(surfaceBlend, 2));
      geometry.setIndex(indices);
      if (divisions === 1) {
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(vertexNormals, 3));
        addTile(geometry);
      } else {
        // Compute normals across the full tile before giving each dense patch its own culling bounds.
        geometry.computeVertexNormals();
        const position = geometry.getAttribute('position');
        const point = new THREE.Vector3();
        for (let z = 0; z < depth; z += PIT_PATCH_CELLS) {
          const endZ = Math.min(z + PIT_PATCH_CELLS, depth);
          for (let x = 0; x < width; x += PIT_PATCH_CELLS) {
            const endX = Math.min(x + PIT_PATCH_CELLS, width);
            const patchIndices: number[] = [];
            const bounds = new THREE.Box3();
            for (let j = z; j <= endZ; j++) {
              if (j < endZ) patchIndices.push(...indices.slice((j * width + x) * 6, (j * width + endX) * 6));
              for (let i = x; i <= endX; i++) bounds.expandByPoint(point.fromBufferAttribute(position, j * stride + i));
            }
            const patch = new THREE.BufferGeometry();
            for (const [name, attribute] of Object.entries(geometry.attributes)) patch.setAttribute(name, attribute);
            patch.setIndex(patchIndices);
            patch.boundingBox = bounds;
            patch.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
            addTile(patch);
          }
        }
      }
    }
  }

  function addTile(geometry: THREE.BufferGeometry): void {
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  function sampleBase(x: number, z: number, surface: TerrainSurface): boolean {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return false;
    const fx = (x - minX) / STEP_M;
    const fz = (z - minZ) / STEP_M;
    const ix = Math.min(GRID_SIZE - 2, Math.floor(fx));
    const iz = Math.min(GRID_SIZE - 2, Math.floor(fz));
    const u = fx - ix;
    const v = fz - iz;
    const a = readHeight(ix, iz);
    const b = readHeight(ix + 1, iz);
    const c = readHeight(ix, iz + 1);
    const d = readHeight(ix + 1, iz + 1);
    const lower = u + v <= 1;
    const dx = lower ? b - a : d - c;
    const dz = lower ? c - a : d - b;
    surface.height = lower ? a + dx * u + dz * v : d + dx * (u - 1) + dz * (v - 1);
    surface.slopeX = dx / STEP_M;
    surface.slopeZ = dz / STEP_M;
    const tone = landscape.groundTone[iz * GRID_SIZE + ix] / 255;
    surface.grass = tone * (1 - clamp(Math.hypot(surface.slopeX, surface.slopeZ) * 0.70, 0, 1));
    surface.moss = 0.20;
    return true;
  }
  function sampleSurface(x: number, z: number, surface: TerrainSurface): boolean {
    if (!sampleBase(x, z, surface)) return false;
    surface.height = cutPitGrade(x, z, surface.height);
    return true;
  }
  const scratch: TerrainSurface = { height: 0, grass: 0, moss: 0, slopeX: 0, slopeZ: 0 };
  const heightAt = (x: number, z: number) => sampleSurface(x, z, scratch) ? scratch.height : 0;
  return { group, sampleSurface, heightAt };
}
