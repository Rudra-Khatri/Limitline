import { clamp, smoothstep } from '../core/math';

export const GRASS_CELL = 2;
export const MAX_GRASS_CELLS = 32_000;

export interface GrassPaint {
  cells: Record<string, number>;
  automatic: boolean;
}

export interface GrassBrush {
  radius: number;
  strength: number;
  density: number;
  height: number;
  mode: 'paint' | 'erase';
}

export const initialGrassBrush: GrassBrush = { radius: 16, strength: 0.85, density: 0.95, height: 0.21, mode: 'paint' };
export const grassKey = (x: number, z: number) => `${x},${z}`;
export const grassCellAt = (value: number) => Math.floor(value / GRASS_CELL);
export const packGrass = (density: number, height: number) =>
  (Math.round(clamp(height, 0.06, 0.65) * 100) << 8) | Math.round(clamp(density, 0, 1) * 255);
export const grassDensity = (packed: number) => (packed & 255) / 255;
export const grassHeight = (packed: number) => (packed >> 8) / 100;

export function paintGrassCell(paint: GrassPaint, brush: GrassBrush, strength: number, original?: number): number {
  const prior = original;
  const base = prior === undefined ? (paint.automatic ? 0.66 : 0) : grassDensity(prior);
  const amount = brush.strength * strength;
  const density = brush.mode === 'erase' ? base * (1 - amount) : base + (brush.density - base) * amount;
  const height = brush.mode === 'erase' && prior !== undefined ? grassHeight(prior) : brush.height;
  return packGrass(density, height);
}

export function brushCells(x: number, z: number, radius: number, visit: (key: string, strength: number) => void): void {
  for (let iz = grassCellAt(z - radius); iz <= grassCellAt(z + radius); iz++) {
    for (let ix = grassCellAt(x - radius); ix <= grassCellAt(x + radius); ix++) {
      const distance = Math.hypot((ix + 0.5) * GRASS_CELL - x, (iz + 0.5) * GRASS_CELL - z);
      const strength = 1 - smoothstep(radius * 0.58, radius, distance);
      if (strength > 0) visit(grassKey(ix, iz), strength);
    }
  }
}

export function sampleGrassPaint(paint: GrassPaint, x: number, z: number): { density: number; height: number } {
  const fx = x / GRASS_CELL - 0.5, fz = z / GRASS_CELL - 0.5;
  const ix = Math.floor(fx), iz = Math.floor(fz);
  const u = fx - ix, v = fz - iz;
  const fallback = packGrass(paint.automatic ? 0.66 : 0, 0.17);
  const first = paint.cells[grassKey(ix, iz)] ?? fallback;
  const right = paint.cells[grassKey(ix + 1, iz)] ?? fallback;
  const near = paint.cells[grassKey(ix, iz + 1)] ?? fallback;
  const corner = paint.cells[grassKey(ix + 1, iz + 1)] ?? fallback;
  const blend = (read: (value: number) => number) => (read(first) * (1 - u) + read(right) * u) * (1 - v) +
    (read(near) * (1 - u) + read(corner) * u) * v;
  return { density: blend(grassDensity), height: blend(grassHeight) };
}
