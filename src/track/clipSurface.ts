import { lerp } from '../core/math';

export function clipSurface(
  positions: number[], indices: number[], signedDistance: (x: number, z: number) => number,
  attributes: { values: number[]; size: number }[] = [],
): number[] {
  const distance: number[] = [];
  for (let i = 0; i < positions.length; i += 3) distance.push(signedDistance(positions[i], positions[i + 2]));
  const crossings = new Map<number, number>();
  const vertexCount = distance.length;
  const streams = [{ values: positions, size: 3 }, ...attributes];
  const clipped: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    if (distance[a] >= 0 && distance[b] >= 0 && distance[c] >= 0) {
      clipped.push(a, b, c);
      continue;
    }
    if (distance[a] < 0 && distance[b] < 0 && distance[c] < 0) continue;
    const polygon: number[] = [];
    let previous = c;
    for (const current of [a, b, c]) {
      if ((distance[previous] < 0) !== (distance[current] < 0)) {
        const key = Math.min(previous, current) * vertexCount + Math.max(previous, current);
        let crossing = crossings.get(key);
        if (crossing === undefined) {
          let low = 0;
          let high = 1;
          const from = previous * 3;
          const to = current * 3;
          for (let step = 0; step < 9; step++) {
            const t = (low + high) * 0.5;
            const x = lerp(positions[from], positions[to], t);
            const z = lerp(positions[from + 2], positions[to + 2], t);
            if ((signedDistance(x, z) < 0) === (distance[previous] < 0)) low = t;
            else high = t;
          }
          const t = (low + high) * 0.5;
          crossing = positions.length / 3;
          for (const { values, size } of streams) {
            for (let component = 0; component < size; component++) {
              values.push(lerp(values[previous * size + component], values[current * size + component], t));
            }
          }
          crossings.set(key, crossing);
        }
        polygon.push(crossing);
      }
      if (distance[current] >= 0) polygon.push(current);
      previous = current;
    }
    for (let j = 1; j + 1 < polygon.length; j++) clipped.push(polygon[0], polygon[j], polygon[j + 1]);
  }
  return clipped;
}
