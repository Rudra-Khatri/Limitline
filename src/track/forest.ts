import * as THREE from 'three';
import { applySceneryTransform, type SceneryTransform } from '../studio/placement';
import type { TrackSpline } from './trackSpline';
import { forestCardGeometry, forestCardMaterials } from './forestCards';

export interface StudioForest {
  style: 'mixed' | 'conifer' | 'deciduous' | 'autumn';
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
    if (t < barrier + setback + height * 0.26 || t > barrier + depth ||
        track.getPitPavementEdge(x, z) < setback + height * 0.28 ||
        props.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 12 ** 2)) continue;
    const variant = random(col, row, seed + 81);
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
  const tileSize = 105;
  const cells = new Map<string, number[]>();
  for (let i = 0; i < trees.length; i += 5) {
    const edit = options.edits?.[forestTreeId(i)];
    if ((edit === null || (!edit && options.isOccupied?.(trees[i], trees[i + 2])) ||
        options.canopyBlocked?.(edit?.x ?? trees[i], edit?.z ?? trees[i + 2], forestCrownRadius(trees, i, edit))) &&
        !options.editable) continue;
    const key = `${Math.floor((edit?.x ?? trees[i]) / tileSize)}:${Math.floor((edit?.z ?? trees[i + 2]) / tileSize)}`;
    const cell = cells.get(key);
    if (cell) cell.push(i);
    else cells.set(key, [i]);
  }
  const { material, depth } = forestCardMaterials(atlas);
  if (options.foliageLight) material.color = options.foliageLight;
  const geometries = [forestCardGeometry(0), forestCardGeometry(1), forestCardGeometry(2)];
  const proxy = new THREE.Object3D(), tint = new THREE.Color();
  const tiles: THREE.InstancedMesh[] = [];
  const instances = new Map<number, { mesh: THREE.InstancedMesh; slot: number }>();
  const set = (mesh: THREE.InstancedMesh, slot: number, i: number, edit?: SceneryTransform | null) => {
    const base = forestTreeTransform(trees, i);
    const value = edit ?? base;
    const height = options.heightAt;
    const y = options.mapped ? trees[i + 1] + (edit && height ? height(value.x, value.z) - height(base.x, base.z) : 0) :
      height?.(value.x, value.z) ?? trees[i + 1];
    const hidden = edit === null || (edit === undefined && options.isOccupied?.(value.x, value.z)) ||
      options.canopyBlocked?.(value.x, value.z, forestCrownRadius(trees, i, edit));
    applySceneryTransform(proxy, value, y - 0.32, hidden ? 0 : trees[i + 3]);
    proxy.updateMatrix();
    mesh.setMatrixAt(slot, proxy.matrix);
  };
  for (const cell of cells.values()) {
    const mesh = new THREE.InstancedMesh(geometries[0], material, cell.length);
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
    tiles.push(mesh);
    group.add(mesh);
  }
  let lastX = Infinity, lastY = Infinity, lastZ = Infinity, previous = -1;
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
      const { x, y, z } = camera.position;
      if (detail === previous && (x - lastX) ** 2 + (y - lastY) ** 2 + (z - lastZ) ** 2 < 15 ** 2) return;
      lastX = x; lastY = y; lastZ = z; previous = detail;
      for (const tile of tiles) {
        const { center, radius } = tile.boundingSphere!;
        const distance = center.distanceTo(camera.position);
        tile.visible = distance < [650, 1250, 1900][detail] + radius;
        if (!tile.visible) continue;
        const lod = distance < (detail === 2 ? 117 : 66) + radius ? 2 : distance < 225 + radius ? 1 : 0;
        tile.geometry = geometries[lod];
        tile.castShadow = shadows && detail > 0 && distance < (detail === 2 ? 78 : 52) + radius;
      }
    },
    dispose() {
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
  return trees[index + 3] * (spread * 0.56 + tilt * (edit?.scaleY ?? 1) * 1.1);
}
