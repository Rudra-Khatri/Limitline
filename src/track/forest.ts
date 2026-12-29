import * as THREE from 'three';
import { treeCorridorBlocker } from './circuitAssets';
import { applySceneryTransform, type SceneryTransform } from '../studio/placement';
import { forestCanopyWallMaterial, forestCardGeometry, forestCardMaterials } from './forestCards';
import type { TrackSpline } from './trackSpline';

export interface StudioForest {
  style: 'mixed' | 'conifer' | 'deciduous' | 'autumn' | 'alpine' | 'eucalyptus' | 'tropical';
  density: number;
  depth: number;
  setback: number;
  seed: number;
}

export const forestDefaults: StudioForest = { style: 'mixed', density: 92, depth: 190, setback: 8, seed: 1 };
type Point = { x: number; z: number };
type Height = (x: number, z: number) => number;
type Occupied = (x: number, z: number) => boolean;
type TreeEdits = Record<string, SceneryTransform | null>;

const random = (x: number, z: number, seed: number) => {
  let h = Math.imul(x + seed * 17, 0x27d4eb2d) ^ Math.imul(z - seed * 11, 0x165667b1);
  h = Math.imul(h ^ h >>> 15, 0x85ebca6b);
  return ((h ^ h >>> 13) >>> 0) / 4294967296;
};

// Includes maximum shader widening, lean and the outer corners of angled
// leaf sprays. Share the same envelope for placement and editor transforms.
const CROWN = 0.64, TIP = 1.60;

export function forestSites(track: TrackSpline, options: StudioForest, props: readonly Point[] = []): Float32Array {
  const sites: number[] = [];
  const grid = 4.8;
  const candidates = new Set<number>();
  const { seed, density, depth, setback } = options;
  const radius = Math.ceil((depth + 35) / grid);
  for (let i = 0; i < track.samples.length; i += 16) {
    const p = track.samples[i].pos;
    const x = Math.round(p.x / grid), z = Math.round(p.z / grid);
    for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) {
      candidates.add((x + dx + 2048) * 4096 + z + dz + 2048);
    }
  }
  const limit = 19000;
  const thin = Math.min(1, limit * 1.4 / candidates.size);
  for (const cell of candidates) {
    const col = (cell >>> 12) - 2048, row = (cell & 4095) - 2048;
    const chance = random(col, row, seed);
    const grove = 0.81 + 0.16 * Math.sin(col * 0.29 + seed) * Math.cos(row * 0.24);
    if (chance > density / 100 * grove * thin) continue;
    const x = (col + random(col, row, seed + 12) * 0.9) * grid;
    const z = (row + random(col, row, seed + 22) * 0.9) * grid;
    const ground = track.queryGround(x, z, undefined, 0);
    const station = track.getInterpolatedAtS(ground.trackS);
    const barrier = ground.trackOffset < 0 ? -station.sample.leftBarrier : station.sample.rightBarrier;
    const t = Math.hypot(x - station.pos.x, z - station.pos.z);
    const age = random(col, row, seed + 51);
    const height = 4.8 + 16 * age ** 0.78;
    if (t < barrier + setback + height * CROWN || t > barrier + depth ||
        track.getPitPavementEdge(x, z) < setback + height * CROWN ||
        treeCorridorBlocker(track,x,z,height*CROWN+setback) ||
        props.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 12 ** 2)) continue;
    // Species cluster in stands, with scattered individuals between them.
    const patch = 0.5 + 0.25*Math.sin(x/41 + seed) + 0.25*Math.cos(z/32 - seed);
    const variant = (random(col,row,seed+81) + patch*0.48) / 1.48;
    const species = options.style === 'conifer' ? (variant < 0.54 ? 0 : 1) :
      options.style === 'deciduous' ? (variant < 0.52 ? 2 : 3) :
      options.style === 'autumn' ? (variant < 0.15 ? 1 : variant < 0.61 ? 4 : 5) : Math.floor(variant * 4);
    sites.push(x, 0, z, height, species);
    if (sites.length / 5 === limit) break;
  }
  return new Float32Array(sites);
}

export const forestTreeId = (index: number) => `tree-${index / 5}`;
export function forestTreeTransform(trees: Float32Array, index: number): SceneryTransform {
  return { x: trees[index], z: trees[index + 2], lift: 0, yaw: (index * 137.508) % 360 };
}

/**
 * Build a single-draw-call undulating 3-depth GT7-style canopy ridge wall hugging the terrain
 * strictly along wooded stretches behind the barriers (never crossing roads, pits, or buildings).
 */
function buildCanopyRidgeWall(
  track: TrackSpline,
  trees: Float32Array,
  atlas: THREE.Texture,
  heightAt: Height,
  blocked: (x: number, z: number, r: number) => boolean,
  foliageLight?: THREE.Color,
): THREE.Mesh | null {
  if (!trees.length) return null;
  const cells = new Map<number, number[]>();
  const key = (x: number, z: number) => Math.floor(x / 36) * 65536 + Math.floor(z / 36);
  for (let i = 0; i < trees.length; i += 5) {
    const k = key(trees[i], trees[i + 2]);
    const list = cells.get(k);
    if (list) list.push(i);
    else cells.set(k, [i]);
  }
  const hasWoodsNear = (x: number, z: number): boolean => {
    let count = 0;
    for (let dx = -36; dx <= 36; dx += 36) {
      for (let dz = -36; dz <= 36; dz += 36) {
        const list = cells.get(key(x + dx, z + dz));
        if (!list) continue;
        for (const i of list) {
          if ((trees[i] - x) ** 2 + (trees[i + 2] - z) ** 2 <= 42 ** 2) {
            if (++count >= 3) return true;
          }
        }
      }
    }
    return false;
  };
  const isClear = (x: number, z: number, r: number): boolean => {
    if (blocked(x, z, r) || track.getPitPavementEdge(x, z) < r + 4) return false;
    const g = track.queryVisualGround(x, z);
    const s = track.getSampleAtS(g.trackS);
    return g.trackOffset < s.leftBarrier - r || g.trackOffset > s.rightBarrier + r;
  };

  const offsets = [16, 33, 58] as const;
  const layerTints = [
    [0.92, 1.06, 0.78], // front understory + lush mixed crowns
    [0.86, 1.02, 0.80], // midground packed conifer wall
    [0.74, 0.92, 0.84], // deep horizon alpine ridge
  ] as const;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const edges: number[] = [];
  const layers: number[] = [];
  const indices: number[] = [];

  type Col = { x: number; y: number; z: number; h: number; u: number };
  const emitCol = (p: Col, layer: number, join: boolean, edgeVal: number) => {
    const base = positions.length / 3;
    const skirt = 2.6 + layer * 0.8;
    positions.push(p.x, p.y - skirt, p.z, p.x, p.y + p.h, p.z);
    uvs.push(p.u, 0, p.u, 1);
    edges.push(edgeVal, edgeVal);
    layers.push(layer, layer);
    const t = layerTints[layer];
    colors.push(t[0] * 0.34, t[1] * 0.42, t[2] * 0.32, t[0] * 1.24, t[1] * 1.30, t[2] * 1.02);
    if (join) indices.push(base - 2, base, base + 1, base - 2, base + 1, base - 1);
  };

  const stepM = 9;
  const steps = Math.max(12, Math.ceil(track.totalLength / stepM));
  for (const side of [-1, 1]) {
    const runs: Col[][] = offsets.map(() => []);
    const flush = (layer: number) => {
      const run = runs[layer];
      if (run.length > 1) {
        for (let j = 0; j < run.length; j++) {
          const end = j === 0 || j === run.length - 1;
          emitCol(run[j], layer, j > 0, end && run.length > 2 ? 0 : 1);
        }
      }
      run.length = 0;
    };
    for (let i = 0; i <= steps; i++) {
      const s = (i * track.totalLength) / steps;
      const { pos, right, sample } = track.getInterpolatedAtS(s);
      const rail = side < 0 ? sample.leftBarrier : sample.rightBarrier;
      const bx = pos.x + rail * right.x;
      const bz = pos.z + rail * right.z;
      const nx = side * right.x;
      const nz = side * right.z;
      const woodsHere = hasWoodsNear(bx + nx * 24, bz + nz * 24) || hasWoodsNear(bx + nx * 52, bz + nz * 52);
      if (!woodsHere) {
        flush(0); flush(1); flush(2);
        continue;
      }
      for (let layer = 0; layer < offsets.length; layer++) {
        const d = offsets[layer] + 3.2 * Math.sin(s * 0.043 + layer * 2.1 + side);
        const x = bx + d * nx;
        const z = bz + d * nz;
        if (!isClear(x, z, 5.5)) {
          flush(layer);
          continue;
        }
        const y = heightAt(x, z);
        const prev = runs[layer].at(-1);
        const dist = prev ? Math.hypot(x - prev.x, z - prev.z) : 0;
        const join = Boolean(prev) && dist < 18 && Math.abs(y - prev!.y) < 10 &&
          isClear((prev!.x + x) * 0.5, (prev!.z + z) * 0.5, 5.0);
        const wave = 1.6 * Math.sin(s * 0.051 + layer * 1.7) + 1.1 * Math.cos(s * 0.117 + side * 0.9);
        const h = (13.5 + layer * 6.5) + wave;
        const span = 58 + layer * 16;
        const u = join ? prev!.u + dist / span : (s * 0.017 + layer * 0.37) % 1;
        if (!join) flush(layer);
        runs[layer].push({ x, y, z, h, u });
      }
    }
    flush(0); flush(1); flush(2);
  }
  if (!indices.length) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geom.setAttribute('wallEdge', new THREE.Float32BufferAttribute(edges, 1));
  geom.setAttribute('wallLayer', new THREE.Float32BufferAttribute(layers, 1));
  geom.setIndex(indices);
  geom.computeBoundingSphere();
  const mat = forestCanopyWallMaterial(atlas, foliageLight);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'Woodland canopy ridge';
  mesh.frustumCulled = false;
  return mesh;
}

export function buildForest(trees: Float32Array, atlas: THREE.Texture, options: {
  heightAt?: Height; mapped?: boolean; edits?: TreeEdits; editable?: boolean; isOccupied?: Occupied;
  foliageLight?: THREE.Color; track?: TrackSpline;
  canopyBlocked?: (x: number, z: number, radius: number) => boolean;
} = {}) {
  const group = new THREE.Group();
  group.name = 'Layered woodland';
  const tileSize = 84;
  const cells = new Map<string, number[]>();
  const blocked = (i: number, edit?: SceneryTransform | null) => edit === null ||
    (!edit && options.isOccupied?.(trees[i],trees[i+2])) ||
    options.canopyBlocked?.(edit?.x ?? trees[i],edit?.z ?? trees[i+2],forestCrownRadius(trees,i,edit));
  for (let i = 0; i < trees.length; i += 5) {
    const edit = options.edits?.[forestTreeId(i)];
    if (!options.editable && blocked(i,edit)) continue;
    const key = `${Math.floor((edit?.x ?? trees[i]) / tileSize)}:${Math.floor((edit?.z ?? trees[i + 2]) / tileSize)}`;
    const cell = cells.get(key);
    if (cell) cell.push(i);
    else cells.set(key, [i]);
  }
  const { material, depth, eye, ranges } = forestCardMaterials(atlas);
  if (options.foliageLight) material.color = options.foliageLight;
  const geometries = [forestCardGeometry(0), forestCardGeometry(1),
    ...[77,138,321,590].map(seed => forestCardGeometry(2,seed))];
  // Include shader growth and the tips of inclined branches in frustum bounds.
  for (const geometry of geometries) geometry.boundingSphere =
    new THREE.Sphere(new THREE.Vector3(0,.82,0),1.32);
  const proxy = new THREE.Object3D(), tint = new THREE.Color();
  const tiles: THREE.InstancedMesh[] = [];
  const instances = new Map<number, { mesh: THREE.InstancedMesh; slot: number }>();
  const set = (mesh: THREE.InstancedMesh, slot: number, i: number, edit?: SceneryTransform | null) => {
    const base = forestTreeTransform(trees, i);
    const value = edit ?? base;
    const height = options.heightAt;
    const y = options.mapped ? trees[i + 1] + (edit && height ? height(value.x, value.z) - height(base.x, base.z) : 0) :
      height?.(value.x, value.z) ?? trees[i + 1];
    const hidden = options.editable && blocked(i,edit);
    applySceneryTransform(proxy, value, y - 0.32, hidden ? 0 : trees[i + 3]);
    proxy.updateMatrix();
    mesh.setMatrixAt(slot, proxy.matrix);
  };
  const clusters = new Map<string, THREE.InstancedMesh[]>();
  for (const cell of cells.values()) {
    const mesh = new THREE.InstancedMesh(geometries[0], material, cell.length);
    mesh.userData.crownIndex = 2 + tiles.length%4;
    mesh.customDepthMaterial = depth;
    if (options.editable) mesh.userData.woodlandIndices = cell;
    for (let j = 0; j < cell.length; j++) {
      const i = cell[j];
      set(mesh, j, i, options.edits?.[forestTreeId(i)]);
      const tone = 0.78 + random(i, Math.floor(trees[i]), 12) * 0.39;
      mesh.setColorAt(j, tint.setRGB(trees[i + 4], tone, random(i, 19, 1)));
      if (options.editable) instances.set(i, { mesh, slot: j });
    }
    mesh.computeBoundingSphere();
    // Static distant trees use a single draw for up to nine small tiles.
    // Keep small tiles for close views, shadow culling and live editor moves.
    if (!options.editable) {
      const key = Math.floor(trees[cell[0]]/(tileSize*3))+':'+Math.floor(trees[cell[0]+2]/(tileSize*3));
      const cluster = clusters.get(key);
      if (cluster) cluster.push(mesh); else clusters.set(key,[mesh]);
    }
    tiles.push(mesh);
    group.add(mesh);
  }
  const distant: {batch:THREE.InstancedMesh; children:THREE.InstancedMesh[]}[] = [];
  for (const children of clusters.values()) {
    if (children.length < 2) continue;
    const count = children.reduce((sum,tile)=>sum+tile.count,0);
    const batch = new THREE.InstancedMesh(geometries[0],material,count);
    batch.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(count*3),3);
    batch.customDepthMaterial = depth;
    batch.boundingSphere = children[0].boundingSphere!.clone();
    let offset = 0;
    for (const tile of children) {
      batch.instanceMatrix.array.set(tile.instanceMatrix.array,offset*16);
      batch.instanceColor.array.set(tile.instanceColor!.array,offset*3);
      batch.boundingSphere.union(tile.boundingSphere!);
      offset += tile.count;
    }
    batch.visible = false;
    group.add(batch);
    distant.push({batch,children});
  }
  const canopyWall = options.track && !options.editable && atlas.image
    ? buildCanopyRidgeWall(
      options.track,
      trees,
      atlas,
      options.heightAt ?? (() => 0),
      (x, z, r) => Boolean(options.isOccupied?.(x, z) || options.canopyBlocked?.(x, z, r)),
      options.foliageLight,
    )
    : null;
  if (canopyWall) group.add(canopyWall);
  let lastX = Infinity, lastY = Infinity, lastZ = Infinity, previous = -1, previousShadows = false;
  return {
    group,
    moveTree(index: number, edit?: SceneryTransform | null) {
      const i = instances.get(index);
      if (!i) return;
      set(i.mesh, i.slot, index, edit);
      i.mesh.instanceMatrix.needsUpdate = true;
      i.mesh.computeBoundingSphere();
      lastX = Infinity;
    },
    update(camera: THREE.PerspectiveCamera, detail: 0 | 1 | 2, shadows = true) {
      eye.copy(camera.position);
      const { x, y, z } = eye;
      if (detail === previous && shadows === previousShadows && (x - lastX) ** 2 + (y - lastY) ** 2 + (z - lastZ) ** 2 < 6 ** 2) return;
      ranges.set([56,108,152][detail],420,[950,1650,2400][detail]);
      lastX = x; lastY = y; lastZ = z; previous = detail; previousShadows = shadows;
      for (const tile of tiles) {
        const { center, radius } = tile.boundingSphere!;
        const distance = center.distanceTo(camera.position);
        tile.visible = distance < ranges.z + radius + 6;
        if (!tile.visible) continue;
        const lod = distance < ranges.x + radius + 6
          ? tile.userData.crownIndex : distance < ranges.y + radius + 6 ? 1 : 0;
        if (tile.geometry !== geometries[lod]) tile.geometry = geometries[lod];
        tile.castShadow = shadows && detail > 0 && distance < 98 + radius;
      }
      for (const {batch,children} of distant) {
        let combine = true;
        for (const tile of children) {
          if (!tile.visible || tile.geometry !== geometries[0]) { combine = false; break; }
        }
        batch.visible = combine;
        if (combine) for (const tile of children) tile.visible = false;
      }
    },
    dispose() {
      if (canopyWall) {
        canopyWall.geometry.dispose();
        (canopyWall.material as THREE.Material).dispose();
      }
      for (const {batch} of distant) batch.dispose();
      for (const mesh of tiles) mesh.dispose();
      for (const geometry of geometries) geometry.dispose();
      material.dispose();
      depth.dispose();
      group.removeFromParent();
    },
  };
}

export function forestCrownRadius(trees: Float32Array, index: number, edit?: SceneryTransform | null): number {
  const spread = Math.max(edit?.scaleX ?? 1, edit?.scaleZ ?? 1);
  const tilt = Math.sin(Math.min(Math.PI / 2, Math.hypot(edit?.pitch ?? 0, edit?.roll ?? 0) * Math.PI / 180));
  return trees[index + 3] * (spread * CROWN + tilt * (edit?.scaleY ?? 1) * TIP);
}
