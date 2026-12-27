import * as THREE from 'three';
import type { SurfaceType } from '../core/types';
import type { TrackSpline } from './trackSpline';
import type { TerrainSurface, ValleyTerrain } from './valleyTerrain';

export function foliageRandom(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export interface FoliageSite extends TerrainSurface {
  verge: boolean;
}

export function createFoliagePlacement(
  track: TrackSpline, terrain: ValleyTerrain, grandstands: THREE.Group, isOccupied?: (x: number, z: number) => boolean,
) {
  const roadCell = 28;
  const roadside = new Map<number, { distance: number; s: number }>();
  const cellKey = (x: number, z: number) => x * 65536 + z;
  for (let i = 0; i < track.samples.length; i += 3) {
    const sample = track.samples[i];
    const { x, z } = sample.pos;
    const radius = Math.max(-sample.leftBarrier, sample.rightBarrier) + 19;
    for (let ix = Math.floor((x - radius) / roadCell); ix <= Math.floor((x + radius) / roadCell); ix++) {
      for (let iz = Math.floor((z - radius) / roadCell); iz <= Math.floor((z + radius) / roadCell); iz++) {
        const key = cellKey(ix, iz);
        const distance = (x - (ix + 0.5) * roadCell) ** 2 + (z - (iz + 0.5) * roadCell) ** 2;
        if (distance < (roadside.get(key)?.distance ?? Infinity)) roadside.set(key, { distance, s: sample.s });
      }
    }
  }

  const stands = grandstands.children.find((child): child is THREE.InstancedMesh =>
    child instanceof THREE.InstancedMesh && child.name === 'Grandstand tiers');
  const standFootprints: THREE.Box3[] = [];
  if (stands) {
    stands.geometry.computeBoundingBox();
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < stands.count; i++) {
      stands.getMatrixAt(i, matrix);
      standFootprints.push(stands.geometry.boundingBox!.clone().applyMatrix4(matrix));
    }
  }

  function sample(x: number, z: number, result: FoliageSite): boolean {
    if (isOccupied?.(x, z) || track.getPitPavementEdge(x, z) < 1.35) return false;
    const road = roadside.get(cellKey(Math.floor(x / roadCell), Math.floor(z / roadCell)));
    if (road) {
      const ground = track.queryGround(x, z, road.s, 0);
      for (const stand of standFootprints) {
        const gap = 0.6;
        if (x > stand.min.x - gap && x < stand.max.x + gap && z > stand.min.z - gap && z < stand.max.z + gap) {
          return false;
        }
      }
      if (ground.barrierPenetrationM === 0) {
        if (!hasGrassyVerge(x, z, track, ground.trackS, ground.trackOffset, ground.surface)) return false;
        result.height = ground.groundY - 0.025;
        result.grass = 0.96;
        result.moss = 0.14;
        result.slopeX = -ground.normal.x / ground.normal.y;
        result.slopeZ = -ground.normal.z / ground.normal.y;
        result.verge = true;
        return true;
      }
      if (ground.barrierPenetrationM < 0.95) return false;
    }
    result.verge = false;
    return terrain.sampleSurface(x, z, result) && result.grass > 0.20;
  }

  return sample;
}

function hasGrassyVerge(
  x: number,
  z: number,
  track: TrackSpline,
  s: number,
  offset: number,
  surface: SurfaceType
): boolean {
  if (surface !== 'grass') return false;
  const station = track.getSampleAtS(s);
  // Reserve a margin beside the paved apron and the outer wall for leaves that bend in the wind.
  const distance = Math.abs(offset);
  const barrier = offset < 0 ? -station.leftBarrier : station.rightBarrier;
  if (distance < station.halfWidth + 3.85 || distance > barrier - 0.72) return false;
  const pit = track.pitLane;
  if (s >= pit.entryS - 3 || s <= pit.exitS + 3) {
    return Math.abs(offset - pit.lateralOffset) > 4.2;
  }
  // Intersections with an adjacent segment can occur at the inside of tight bends.
  const next = track.queryGround(x, z, undefined, 0);
  return next.surface === 'grass';
}
