import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/math';
import { createGroundMaterial } from './groundMaterial';
import { resolveTurfOptions } from './scannedGround';
import { lakeDistance, VALLEY_LAKE } from './valleyLake';
import type { TrackSpline } from './trackSpline';

const TILE_SEGMENTS = 24;
const INNER_TILES = 8;
const OUTER_TILE_SCALES = [1.8, 3.3];
const OUTER_SEGMENTS = OUTER_TILE_SCALES.length * TILE_SEGMENTS;
const INNER_SEGMENTS = INNER_TILES * TILE_SEGMENTS;

const ridges = [
  { x: -570, z: -290, length: 1090, width: 470, angle: 1.27, height: 400, seed: 1.8 },
  { x: -280, z: -1510, length: 1130, width: 650, angle: -0.34, height: 750, seed: 5.2 },
  { x: 900, z: -1840, length: 1380, width: 810, angle: 0.25, height: 1060, seed: 8.1 },
  { x: 1740, z: -490, length: 1120, width: 490, angle: 1.35, height: 530, seed: 4.3 },
  { x: 2330, z: 270, length: 1250, width: 710, angle: -1.08, height: 830, seed: 6.3 },
  { x: 1300, z: 1280, length: 1150, width: 670, angle: 0.63, height: 570, seed: 2.7 },
  { x: 380, z: 1760, length: 1160, width: 720, angle: -0.22, height: 790, seed: 8.9 },
  { x: -690, z: 1120, length: 990, width: 590, angle: -1.01, height: 560, seed: 3.1 },
  { x: -1430, z: -300, length: 1370, width: 680, angle: 1.38, height: 990, seed: 6.7 },
  { x: -810, z: -2530, length: 1350, width: 820, angle: -0.16, height: 1310, seed: 0.7 },
].map((ridge) => ({ ...ridge, cos: Math.cos(ridge.angle), sin: Math.sin(ridge.angle) }));

function lattice(x: number, z: number): number {
  const n = Math.imul(x, 374761393) + Math.imul(z, 668265263);
  return (Math.imul(n ^ (n >>> 13), 1274126177) >>> 0) / 4294967295;
}

function terrainNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const tx = smoothstep(0, 1, x - ix);
  const tz = smoothstep(0, 1, z - iz);
  return lerp(
    lerp(lattice(ix, iz), lattice(ix + 1, iz), tx),
    lerp(lattice(ix, iz + 1), lattice(ix + 1, iz + 1), tx),
    tz,
  );
}

function valleyHeight(x: number, z: number): number {
  let mountain = 0;
  for (const ridge of ridges) {
    const dx = x - ridge.x;
    const dz = z - ridge.z;
    const along = (dx * ridge.cos + dz * ridge.sin) / ridge.length;
    if (Math.abs(along) >= 1) continue;
    const cross = (dz * ridge.cos - dx * ridge.sin) / ridge.width;
    if (Math.abs(cross) >= 1.38) continue;

    // A curved spine with irregular summits, subsidiary spurs, and deep gullies.
    const spine = 0.16 * Math.sin(along * 4.1 + ridge.seed) + 0.055 * Math.sin(along * 12);
    const flank = cross - spine;
    const distance = Math.abs(flank) / (flank > 0 ? 1.18 : 0.87);
    if (distance >= 1) continue;
    const foothill = 1 - smoothstep(0.02, 1, Math.abs(along));
    const face = Math.pow(1 - distance, 1.45) * (1 - smoothstep(0.75, 1, distance));
    const summits = 0.74 + 0.18 * Math.sin(along * 6.6 + ridge.seed)
      + 0.13 * Math.cos(along * 13.3 + ridge.seed * 0.6)
      + 0.16 * (terrainNoise(along * 8, ridge.seed) - 0.5);
    const carving = terrainNoise(along * 13 + flank * 3.0, flank * 5 + ridge.seed);
    const scree = terrainNoise(along * 26 - flank * 4.8, flank * 11 - ridge.seed);
    const erosion = smoothstep(0.025, 0.35, distance) * (1 - smoothstep(0.65, 1, distance));
    const elevation = ridge.height * foothill * (face * summits
      + erosion * (0.14 * (carving - 0.50) + 0.045 * (scree - 0.5)));
    if (elevation <= 0) continue;
    const overlap = Math.max(0, 1 - Math.abs(elevation - mountain) / 36);
    mountain = Math.max(mountain, elevation) + 9 * overlap * overlap;
  }

  // Low rolling moraine breaks up the basin between the engineered road cuts.
  return -3.2 + (terrainNoise(x * 0.0027 + 15, z * 0.0027) - 0.5) * 24
    + (terrainNoise(x * 0.0092, z * 0.0092 + 40) - 0.5) * 6 + mountain;
}

function buildGridAxis(min: number, max: number): Float32Array {
  const tileWidth = (max - min) / INNER_TILES;
  const scales = [...OUTER_TILE_SCALES].reverse()
    .concat(Array<number>(INNER_TILES).fill(1), OUTER_TILE_SCALES);
  const points = new Float32Array(scales.length * TILE_SEGMENTS + 1);
  const margin = OUTER_TILE_SCALES.reduce((sum, scale) => sum + scale, 0) * tileWidth;
  let start = min - margin;
  scales.forEach((scale, tile) => {
    const width = tileWidth * scale;
    for (let i = 0; i < TILE_SEGMENTS; i++) points[tile * TILE_SEGMENTS + i] = start + i * width / TILE_SEGMENTS;
    start += width;
  });
  points[points.length - 1] = start;
  return points;
}

function findCell(axis: Float32Array, coordinate: number): number {
  let lo = 0;
  let hi = axis.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (coordinate < axis[mid]) hi = mid;
    else lo = mid;
  }
  return lo;
}

export interface TerrainSurface {
  height: number;
  grass: number;
  moss: number;
  slopeX: number;
  slopeZ: number;
}

export interface ValleyTerrain {
  group: THREE.Group;
  sampleSurface: (x: number, z: number, surface: TerrainSurface) => boolean;
  heightAt: (x: number, z: number) => number;
}

export type TerrainProfile = 'coastal' | 'desert' | 'moorland' | 'studio';
const COASTAL_WATER_Y = -6.4;

function clubLandscapeHeight(x: number, z: number, profile: TerrainProfile): number {
  if (profile === 'studio') return -5;
  const coastal = profile === 'coastal';
  const hills = terrainNoise(x * 0.0015 + 12, z * 0.0015 + 30);
  const detail = terrainNoise(x * 0.007, z * 0.007);
  const land = (coastal ? -7 : -11) + hills ** 2 * (coastal ? 28 : 86) + detail * (coastal ? 2 : 7);
  const shore = -275 + 50 * Math.sin(z * 0.004) + 36 * Math.sin(z * 0.0017);
  return coastal ? lerp(-16, land, smoothstep(shore - 95, shore + 95, x)) : land;
}

export function buildValleyTerrain(
  track: TrackSpline,
  coverTexture: THREE.Texture,
  cliffTexture?: THREE.Texture,
  profile?: TerrainProfile,
): ValleyTerrain {
  const studio = profile === 'studio';
  const extent = (axis: 'x' | 'z'): [number, number] => {
    const positions = track.samples.map(sample => sample.pos[axis]);
    const min = Math.min(...positions), max = Math.max(...positions);
    const pad = Math.max(180, (700 - (max - min)) * 0.5);
    return [min - pad, max + pad];
  };
  const [minX, maxX] = studio ? extent('x') : [-640, 1560];
  const [minZ, maxZ] = studio ? extent('z') : [-1420, 1160];
  const gridX = buildGridAxis(minX, maxX);
  const gridZ = buildGridAxis(minZ, maxZ);
  const stride = gridX.length;
  const gridSegs = stride - 1;
  const vertCount = stride * stride;
  const nearestDistSq = new Float32Array(vertCount).fill(Infinity);
  const nearestBedY = new Float32Array(vertCount);
  const nearestVerge = new Float32Array(vertCount);
  const gradeRadius = 230;
  const gradeRadiusSq = gradeRadius ** 2;

  for (let i = 0; i < track.samples.length; i += 3) {
    const s = track.samples[i];
    const x0 = findCell(gridX, s.pos.x - gradeRadius);
    const x1 = findCell(gridX, s.pos.x + gradeRadius) + 1;
    const z0 = findCell(gridZ, s.pos.z - gradeRadius);
    const z1 = findCell(gridZ, s.pos.z + gradeRadius) + 1;
    const bank = Math.sin(s.bankingRad);
    for (let gz = z0; gz <= z1; gz++) {
      const dz = gridZ[gz] - s.pos.z;
      for (let gx = x0; gx <= x1; gx++) {
        const dx = gridX[gx] - s.pos.x;
        const d2 = dx * dx + dz * dz;
        const v = gz * stride + gx;
        if (d2 >= gradeRadiusSq || d2 >= nearestDistSq[v]) continue;
        const lat = dx * s.right.x + dz * s.right.z;
        nearestDistSq[v] = d2;
        nearestBedY[v] = s.pos.y + clamp(lat, -s.halfWidth - 2, s.halfWidth + 2) * bank - (studio ? 1.35 : 0.92);
        nearestVerge[v] = lat < 0 ? -s.leftBarrier : s.rightBarrier;
      }
    }
  }

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const colors = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const cliffBlend = new Float32Array(vertCount);
  const groundCover = new Float32Array(vertCount * 2);
  const groundAngle = 0.36;
  const cos = Math.cos(groundAngle);
  const sin = Math.sin(groundAngle);
  for (let gz = 0; gz <= gridSegs; gz++) {
    const z = gridZ[gz];
    for (let gx = 0; gx <= gridSegs; gx++) {
      const x = gridX[gx];
      const v = gz * stride + gx;
      const edge = Math.min(x - gridX[0], gridX[gridSegs] - x, z - gridZ[0], gridZ[gridSegs] - z);
      const landscapeHeight = profile ? clubLandscapeHeight(x, z, profile) : valleyHeight(x, z);
      let height = lerp(-14, landscapeHeight, smoothstep(0, 475, edge));
      const lakeR = profile ? Infinity : lakeDistance(x, z);
      if (lakeR < 1.55) {
        const basin = lerp(VALLEY_LAKE.waterY - 3.1, VALLEY_LAKE.waterY + 2.2, smoothstep(0.38, 1.30, lakeR));
        height = lerp(basin, height, smoothstep(1.12, 1.55, lakeR));
      }
      const d2 = nearestDistSq[v];
      if (d2 < gradeRadiusSq) {
        const shoulder = nearestVerge[v] + 13;
        height = lerp(nearestBedY[v], height, smoothstep(shoulder, gradeRadius, Math.sqrt(d2)));
      }

      positions[v * 3] = x;
      positions[v * 3 + 1] = height;
      positions[v * 3 + 2] = z;
      uvs[v * 2] = (x * cos - z * sin) / 5.2;
      uvs[v * 2 + 1] = (x * sin + z * cos) / 5.2;
    }
  }

  // A pit can sit well below the nearest main-road sample. Lower every
  // corner of cells under the full paved cross-section, including garages.
  if (track.pitLength > 0) {
    const steps = Math.ceil(track.pitLength / 1.5);
    for (let i = 0; i <= steps; i++) {
      const s = i * track.pitLength / steps;
      const inner = -track.getPitLaneHalfWidth(s);
      const outer = track.getPitApronWidth(s) + track.getPitGarageDepth(s);
      const count = Math.ceil((outer-inner)/2);
      for (let j = 0; j <= count; j++) {
        const {x,z} = track.getPitStation(s, track.pitSide * lerp(inner,outer,j/count))!.position;
        const floor = track.queryGround(x,z,undefined,0).groundY - 0.8;
        const cell = findCell(gridX,x) + stride * findCell(gridZ,z);
        for (const index of [cell,cell+1,cell+stride,cell+stride+1]) {
          const y = index*3+1;
          positions[y] = Math.min(positions[y],floor);
        }
      }
    }
  }

  const drySoil = new THREE.Color(0x857b6b);
  const scree = new THREE.Color(0xa09583);
  const limestone = new THREE.Color(0x9d9a86);
  const shale = new THREE.Color(0x626d63);
  const sunlitGrass = new THREE.Color(profile === 'desert' ? 0xd5b57e : profile === 'coastal' ? 0xb0a462 : 0x92a653);
  const meadowGrass = new THREE.Color(profile === 'desert' ? 0xb69761 : profile === 'moorland' ? 0x506742 : 0x567948);
  const dampMoss = new THREE.Color(0x385d48);
  const greenery = new THREE.Color();
  const tint = new THREE.Color();
  const stone = new THREE.Color();
  const normal = new THREE.Vector3();
  const getHeight = (gx: number, gz: number) => positions[(gz * stride + gx) * 3 + 1];
  for (let gz = 0; gz <= gridSegs; gz++) {
    const top = Math.max(0, gz - 1);
    const bottom = Math.min(gridSegs, gz + 1);
    const z = gridZ[gz];
    for (let gx = 0; gx <= gridSegs; gx++) {
      const left = Math.max(0, gx - 1);
      const right = Math.min(gridSegs, gx + 1);
      const x = gridX[gx];
      const y = getHeight(gx, gz);
      const v = gz * stride + gx;
      const dx = (getHeight(right, gz) - getHeight(left, gz)) / (gridX[right] - gridX[left]);
      const dz = (getHeight(gx, bottom) - getHeight(gx, top)) / (gridZ[bottom] - gridZ[top]);
      normal.set(-dx, 1, -dz).normalize().toArray(normals, v * 3);
      const slope = 1 - normal.y;
      const variation = terrainNoise(x * 0.0038 - 32, z * 0.0038 + 20);
      const layers = 0.52 + 0.21 * Math.sin(y * 0.041 + x * 0.006 + z * 0.004)
        + (terrainNoise(x * 0.005, z * 0.005) - 0.5) * 0.45;
      const crease = (getHeight(left, gz) + getHeight(right, gz) + getHeight(gx, top) + getHeight(gx, bottom)) * 0.25 - y;
      // Meadow and alpine grass follow slope and moisture, with exposed rock on steep faces.
      const patches = terrainNoise(x * 0.0085 + z * 0.0034 + 7, z * 0.0085 - x * 0.0034);
      const lakeR = profile ? Infinity : lakeDistance(x, z);
      const nearLake = 1 - smoothstep(1.02, 1.8, lakeR);
      const valleyFloor = 1 - smoothstep(14, 105, y);
      const moisture = clamp(0.22 + 0.49 * variation + 0.24 * patches + 0.16 * nearLake
        + 0.08 * valleyFloor + 0.13 * smoothstep(4, 32, crease), 0, 1);
      const rockFace = smoothstep(0.33, 0.68, slope + (patches - 0.5) * 0.17);
      const outcrop = smoothstep(0.09, 0.41, slope) * smoothstep(0.67, 0.86, layers + 0.1 * patches);
      const exposed = Math.max(rockFace, outcrop * 0.58);
      const meadow = smoothstep(0.27, 0.60, moisture);
      const alpine = smoothstep(24, 134, y) * (0.91 + 0.09 * variation);
      const grassline = profile === 'coastal' ? smoothstep(COASTAL_WATER_Y, COASTAL_WATER_Y + 4, y)
        : smoothstep(0.94, 1.12, lakeR);
      const cover = Math.max(meadow, alpine) * (1 - exposed) * grassline;
      const moss = smoothstep(0.44, 0.87, moisture);
      groundCover[v * 2] = cover;
      groundCover[v * 2 + 1] = moss;
      cliffBlend[v] = exposed * smoothstep(12, 125, y);
      greenery.lerpColors(sunlitGrass, meadowGrass, moisture).lerp(dampMoss, moss * 0.7);
      stone.lerpColors(shale, limestone, clamp(layers, 0, 1));
      tint.lerpColors(drySoil, scree, variation).lerp(stone, exposed).lerp(greenery, cover);
      tint.multiplyScalar(1 - 0.23 * smoothstep(3, 35, crease)).toArray(colors, v * 3);
    }
  }

  const group = new THREE.Group();
  group.name = profile ? 'Circuit terrain' : 'Valdoro terrain';
  const material = createGroundMaterial(coverTexture, cliffTexture, false, true, resolveTurfOptions(undefined, profile));

  const tileStride = TILE_SEGMENTS + 1;
  const tileVertexCount = tileStride * tileStride;
  const indices = [];
  for (let z = 0; z < TILE_SEGMENTS; z++) {
    for (let x = 0; x < TILE_SEGMENTS; x++) {
      const a = z * tileStride + x;
      const b = a + 1;
      const c = a + tileStride;
      indices.push(a, c, b, b, c, c + 1);
    }
  }
  const index = new THREE.Uint16BufferAttribute(indices, 1);
  for (let gz = 0; gz < gridSegs; gz += TILE_SEGMENTS) {
    for (let gx = 0; gx < gridSegs; gx += TILE_SEGMENTS) {
      const geometry = new THREE.BufferGeometry();
      const attributes = [
        ['position', positions, 3],
        ['normal', normals, 3],
        ['color', colors, 3],
        ['uv', uvs, 2],
        ['cliffBlend', cliffBlend, 1],
        ['groundCover', groundCover, 2],
      ] as const;
      for (const [name, source, itemSize] of attributes) {
        const values = new Float32Array(tileVertexCount * itemSize);
        for (let row = 0; row < tileStride; row++) {
          const start = ((gz + row) * stride + gx) * itemSize;
          values.set(source.subarray(start, start + tileStride * itemSize), row * tileStride * itemSize);
        }
        geometry.setAttribute(name, new THREE.BufferAttribute(values, itemSize));
      }
      geometry.setIndex(index);
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = gx >= OUTER_SEGMENTS && gx < OUTER_SEGMENTS + INNER_SEGMENTS
        && gz >= OUTER_SEGMENTS && gz < OUTER_SEGMENTS + INNER_SEGMENTS;
      group.add(mesh);
    }
  }

  if (profile === 'coastal') {
    const water = new THREE.Mesh(new THREE.PlaneGeometry(6000, 9000),
      new THREE.MeshStandardMaterial({ color: 0x317686, roughness: 0.48, metalness: 0.20 }));
    water.name = 'Porto Levante bay';
    water.position.set(-3140, COASTAL_WATER_Y, 0);
    water.rotation.x = -Math.PI / 2;
    group.add(water);
  }

  const bounds = { minX: gridX[0], maxX: gridX[gridSegs], minZ: gridZ[0], maxZ: gridZ[gridSegs] };

  function heightAt(x: number, z: number): number {
    const gx = findCell(gridX, x);
    const gz = findCell(gridZ, z);
    const tx = clamp((x - gridX[gx]) / (gridX[gx + 1] - gridX[gx]), 0, 1);
    const tz = clamp((z - gridZ[gz]) / (gridZ[gz + 1] - gridZ[gz]), 0, 1);
    const a = gz * stride + gx;
    return sampleTriangle(positions, 3, a, 1, tx, tz);
  }

  function sampleTriangle(values: Float32Array, size: number, a: number, offset: number, tx: number, tz: number): number {
    const b = a + 1;
    const c = a + stride;
    const d = c + 1;
    return tx + tz <= 1
      ? values[a * size + offset] * (1 - tx - tz) + values[b * size + offset] * tx + values[c * size + offset] * tz
      : values[d * size + offset] * (tx + tz - 1) + values[c * size + offset] * (1 - tx) + values[b * size + offset] * (1 - tz);
  }

  function sampleSurface(x: number, z: number, surface: TerrainSurface): boolean {
    if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return false;
    const gx = findCell(gridX, x);
    const gz = findCell(gridZ, z);
    const tx = (x - gridX[gx]) / (gridX[gx + 1] - gridX[gx]);
    const tz = (z - gridZ[gz]) / (gridZ[gz + 1] - gridZ[gz]);
    const a = gz * stride + gx;
    surface.height = sampleTriangle(positions, 3, a, 1, tx, tz);
    surface.grass = sampleTriangle(groundCover, 2, a, 0, tx, tz);
    surface.moss = sampleTriangle(groundCover, 2, a, 1, tx, tz);
    const lowerTriangle = tx + tz <= 1;
    const startX = lowerTriangle ? a : a + stride;
    const startZ = lowerTriangle ? a : a + 1;
    surface.slopeX = (positions[(startX + 1) * 3 + 1] - positions[startX * 3 + 1]) / (gridX[gx + 1] - gridX[gx]);
    surface.slopeZ = (positions[(startZ + stride) * 3 + 1] - positions[startZ * 3 + 1]) / (gridZ[gz + 1] - gridZ[gz]);
    return true;
  }

  return { group, heightAt, sampleSurface };
}
