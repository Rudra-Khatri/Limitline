import { clamp } from '../core/math';
import type { SurfaceType, Vec3 } from '../core/types';

type ModelSurfaceType = Extract<SurfaceType, 'asphalt' | 'kerb' | 'concrete' | 'grass' | 'gravel' | 'dirt'>;

export interface CircuitGround {
  height: number;
  normal: Vec3;
  surface?: ModelSurfaceType;
  interpolated?: boolean;
}

export interface CircuitWall {
  start: Vec3;
  end: Vec3;
  height: number;
}

export interface CircuitSurface {
  sample(x: number, z: number, referenceHeight: number): CircuitGround | undefined;
  walls: readonly CircuitWall[];
}

const CELL_SIZE = 10;
const KEY_STRIDE = 65536;
const TRIANGLE_WORDS = 12;
const surfaces = [undefined, 'asphalt', 'kerb', 'concrete', 'grass', 'gravel', 'dirt'] as const;

export function decodeCircuitSurface(data: ArrayBuffer): CircuitSurface {
  const headerSize = 16;
  if (data.byteLength < headerSize) throw new Error('Incomplete circuit surface data.');
  const view = new DataView(data);
  if (view.getUint32(0) !== 0x4c4c4732) throw new Error('Unsupported circuit surface format.');
  const vertices = view.getUint32(4, true);
  const faces = view.getUint32(8, true);
  const wallCount = view.getUint32(12, true);
  const faceStart = headerSize + vertices * 12;
  const wallStart = faceStart + faces * 16;
  if (vertices < 3 || faces === 0 || data.byteLength !== wallStart + wallCount * 28) {
    throw new Error('Invalid circuit surface dimensions.');
  }
  const getVertex = (vertex: number): Vec3 => {
    if (vertex >= vertices) throw new Error('Invalid circuit surface vertex.');
    const offset = headerSize + vertex * 12;
    return {
      x: view.getInt32(offset, true) * 0.005,
      y: view.getInt32(offset + 4, true) * 0.005,
      z: view.getInt32(offset + 8, true) * 0.005,
    };
  };
  const triangles = new Float32Array(faces * TRIANGLE_WORDS);
  const cells = new Map<number, number[]>();
  for (let i = 0; i < faces; i++) {
    const p = faceStart + i * 16;
    const a = getVertex(view.getUint32(p, true));
    const b = getVertex(view.getUint32(p + 4, true));
    const c = getVertex(view.getUint32(p + 8, true));
    const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
    const vx = c.x - a.x, vy = c.y - a.y, vz = c.z - a.z;
    const det = ux * vz - uz * vx;
    if (Math.abs(det) < 1e-5) continue;

    const dx = (uy * vz - uz * vy) / det;
    const dz = (ux * vy - uy * vx) / det;
    const offset = i * TRIANGLE_WORDS;
    triangles[offset] = a.x;
    triangles[offset + 1] = a.y;
    triangles[offset + 2] = a.z;
    triangles[offset + 3] = ux;
    triangles[offset + 4] = uz;
    triangles[offset + 5] = vx;
    triangles[offset + 6] = vz;
    triangles[offset + 7] = 1 / det;
    triangles[offset + 8] = dx;
    triangles[offset + 9] = dz;
    triangles[offset + 10] = view.getUint32(p + 12, true);
    // The last word is the inverse normal length of the triangle plane.
    triangles[offset + 11] = 1 / Math.hypot(dx, 1, dz);

    const minX = Math.floor(Math.min(a.x, b.x, c.x) / CELL_SIZE);
    const maxX = Math.floor(Math.max(a.x, b.x, c.x) / CELL_SIZE);
    const minZ = Math.floor(Math.min(a.z, b.z, c.z) / CELL_SIZE);
    const maxZ = Math.floor(Math.max(a.z, b.z, c.z) / CELL_SIZE);
    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        const key = x * KEY_STRIDE + z;
        const cell = cells.get(key);
        if (cell) cell.push(offset);
        else cells.set(key, [offset]);
      }
    }
  }

  const walls: CircuitWall[] = [];
  for (let i = 0; i < wallCount; i++) {
    const offset = wallStart + i * 28;
    const point = (p: number): Vec3 => ({
      x: view.getFloat32(p, true), y: view.getFloat32(p + 4, true), z: view.getFloat32(p + 8, true),
    });
    walls.push({ start: point(offset), end: point(offset + 12), height: view.getFloat32(offset + 24, true) });
  }

  const sampleFloor = (x: number, z: number, referenceHeight: number): CircuitGround | undefined => {
    const cell = cells.get(Math.floor(x / CELL_SIZE) * KEY_STRIDE + Math.floor(z / CELL_SIZE));
    if (!cell) return undefined;
    let best = -1;
    let bestScore = Infinity;
    let height = 0;
    for (const i of cell) {
      const dx = x - triangles[i];
      const dz = z - triangles[i + 2];
      const u = (dx * triangles[i + 6] - dz * triangles[i + 5]) * triangles[i + 7];
      if (u < -0.00005 || u > 1.00005) continue;
      const v = (dz * triangles[i + 3] - dx * triangles[i + 4]) * triangles[i + 7];
      if (v < -0.00005 || u + v > 1.00005) continue;
      const y = triangles[i + 1] + dx * triangles[i + 8] + dz * triangles[i + 9];
      // Route height picks the deck at overpasses, and tagged ground wins
      // over small props and nearly coplanar decoration.
      const score = Math.abs(y - referenceHeight) +
        (triangles[i + 10] === 0 ? 0.8 : 0);
      if (score >= bestScore) continue;
      best = i;
      bestScore = score;
      height = y;
    }
    if (best < 0) return undefined;
    const n = triangles[best + 11];
    return { height, surface: surfaces[triangles[best + 10]],
      normal: { x: -triangles[best + 8] * n, y: n, z: -triangles[best + 9] * n } };
  };

  return {
    walls,
    sample(x, z, referenceHeight) {
      const floor = sampleFloor(x, z, referenceHeight);
      if (floor) return floor;
      // Bridge small seams between source meshes while retaining the adjacent
      // ground grade. Generated paint requires a direct triangle hit.
      for (const distance of [0.25, 0.65, 1.4, 2.75, 4.8]) {
        for (const [dx, dz] of [[distance, 0], [-distance, 0], [0, distance], [0, -distance]]) {
          const nearby = sampleFloor(x + dx, z + dz, referenceHeight);
          if (!nearby) continue;
          const { normal } = nearby;
          const shift = (normal.x * dx + normal.z * dz) / normal.y;
          return { ...nearby, height: nearby.height + clamp(shift, -0.6, 0.6), interpolated: true };
        }
      }
    },
  };
}
