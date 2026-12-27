import { foliageRandom } from './foliagePlacement';
import type { TrackSpline } from './trackSpline';
import type { ValleyTerrain } from './valleyTerrain';

// Understory and groups of taller spruces at the ends of the existing open meadows.
const GROVES = [
  // Start, end, side, setback from the barrier and grove depth in metres.
  [328, 564, -1, 26, 57],
  [604, 962, -1, 25, 73],
  [2072, 2215, 1, 32, 68],
  [3088, 3415, -1, 20, 76],
  [3430, 3730, -1, 17, 72],
  [3612, 3800, 1, 22, 59],
  [3770, 3970, -1, 23, 71],
] as const;

export function spielbergWooded(s: number, side: number) {
  return GROVES.some(([start,end,bank]) => side === bank && s >= start && s <= end);
}

export function addSpielbergWoodland(track: TrackSpline, terrain: ValleyTerrain, mappedTrees: Float32Array,
  isOccupied: (x: number, z: number) => boolean): Float32Array {
  const trees: number[] = [];
  const occupied = new Map<string, number[]>();
  const key = (x: number, z: number) => `${x},${z}`;
  function reserve(x: number, z: number): void {
    const cell = key(Math.floor(x / 8), Math.floor(z / 8));
    const current = occupied.get(cell);
    if (current) current.push(x, z);
    else occupied.set(cell, [x, z]);
  }
  for (let i = 0; i < mappedTrees.length; i += 5) reserve(mappedTrees[i], mappedTrees[i + 2]);

  const random = foliageRandom(52810);
  const ground = { height: 0, grass: 0, moss: 0, slopeX: 0, slopeZ: 0 };
  for (const [start, end, side, setback, depth] of GROVES) {
    for (let along = start; along < end; along += 8) {
      for (let across = 0; across < depth; across += 8) {
        const { pos, right, sample } = track.getInterpolatedAtS(along + random() * 7);
        const buffer = setback + across + random() * 8 + 8 * Math.sin(along / 29);
        const d = (side < 0 ? sample.leftBarrier : sample.rightBarrier) + side * buffer;
        const x = pos.x + right.x * d, z = pos.z + right.z * d;
        const terrainClear = terrain.sampleSurface(x, z, ground) && ground.grass > 0.24;
        if (!terrainClear || isOccupied(x, z) || track.getPitPavementEdge(x, z) < 12 || random() < 0.20) continue;
        const road = track.queryVisualGround(x, z);
        if (road.surface !== 'grass' || Math.abs(road.trackOffset) < track.getSampleAtS(road.trackS).halfWidth + 16) continue;
        const cx = Math.floor(x / 8), cz = Math.floor(z / 8);
        let close = false;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const points = occupied.get(key(cx + dx, cz + dz));
            if (!points) continue;
            for (let i = 0; i < points.length; i += 2) {
              if ((points[i] - x) ** 2 + (points[i + 1] - z) ** 2 < 5.6 ** 2) close = true;
            }
          }
        }
        if (close) continue;
        const deciduous = random() < 0.25;
        const height = (across < 9 ? 4.8 : 8) + random() * (deciduous ? 7 : 12);
        trees.push(x, ground.height, z, height, (deciduous ? 2 : 0) + Number(random() < 0.53));
        reserve(x, z);
      }
    }
  }
  return new Float32Array(trees);
}

// Distant tree groups use the same atlas strips as the mapped groves. Keep
// them above the circuit's 63 m summit so the infield and sightlines stay clear.
export function spielbergRidgeGroves(mapped: Float32Array, heightAt: ValleyTerrain['heightAt']): Float32Array {
  const random = foliageRandom(5181);
  const ridge: number[] = [];
  for (let row = -2200; row < -720; row += 26) {
    for (let col = -2100; col < 1500; col += 34) {
      const x = col + random() * 34;
      const z = row + random() * 26;
      const y = heightAt(x, z);
      const clearing = Math.sin(x * 0.019 + z * 0.008) + Math.cos(z * 0.026 - x * 0.006);
      if (y < 104 + 18 * clearing || clearing + random() > 2.12) continue;
      const height = 20 + 10 * random();
      ridge.push(x, y - 5, z, height, height * (1.8 + random() * 0.6));
    }
  }
  const trees = new Float32Array(mapped.length + ridge.length);
  trees.set(mapped);
  trees.set(ridge, mapped.length);
  return trees;
}
