import * as THREE from 'three';
import { treeCorridorBlocker } from './circuitAssets';
import { applySceneryTransform, type SceneryTransform } from '../studio/placement';
import type { TrackSpline } from './trackSpline';
import { forestCardGeometry, forestCardMaterials } from './forestCards';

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
const CROWN = 0.73, TIP = 1.60;

export function forestSites(track: TrackSpline, options: StudioForest, props: readonly Point[] = []): Float32Array {
  const sites: number[] = [];
  const grid = 5.4;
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
  const limit = 16000;
  const thin = Math.min(1, limit * 1.35 / candidates.size);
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

export function buildForest(trees: Float32Array, atlas: THREE.Texture, options: {
  heightAt?: Height; mapped?: boolean; edits?: TreeEdits; editable?: boolean; isOccupied?: Occupied;
  foliageLight?: THREE.Color;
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
    new THREE.Sphere(new THREE.Vector3(0,.76,0),1.08);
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
      ranges.set([46,93,137][detail],245,[650,1250,1900][detail]);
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
