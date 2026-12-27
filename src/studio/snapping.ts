import { clamp } from '../core/math';
import type { Vec3 } from '../core/types';
import type { TrackSpline } from '../track/trackSpline';
import type { MapPoint } from './map';
import { snapValue } from './placement';

export type RoadSnap = 'auto' | 'center' | 'edge' | 'off';
export type SnapMarker = { position: Vec3; label: string; origin?: MapPoint };

export function adaptiveGrid(metresPerPixel: number): number {
  return [0.25, 0.5, 1, 2, 5, 10, 25].find(step => step >= metresPerPixel * 8) ?? 25;
}

export function roadPosition(track: TrackSpline, station: number, offset: number): Vec3 {
  const { pos, right } = track.getInterpolatedAtS(station);
  return { x: pos.x + right.x * offset, y: pos.y + right.y * offset, z: pos.z + right.z * offset };
}

export function snapToRoad(track: TrackSpline, point: MapPoint, mode: Exclude<RoadSnap, 'off'>, tolerance: number,
  grid: number, join?: 'entry' | 'exit'): SnapMarker | undefined {
  const ground = track.queryGround(point.x, point.z);
  const distance = join === 'entry' ? track.totalLength - ground.trackS : ground.trackS;
  const rounded = snapValue(distance, grid);
  const s = join === 'entry' ? track.totalLength - rounded : rounded;
  if (join && (rounded < 10 || rounded > track.totalLength * 0.49)) return;
  const { sample } = track.getInterpolatedAtS(s);
  const edge = sample.halfWidth * Math.sign(ground.trackOffset || 1);
  const offset = mode === 'center' ? 0 : mode === 'edge' ? edge :
    join ? clamp(snapValue(ground.trackOffset, Math.min(grid, 1)), -sample.halfWidth + 0.35, sample.halfWidth - 0.35) :
      Math.abs(ground.trackOffset - edge) < Math.abs(ground.trackOffset) ? edge : 0;
  // Test proximity before rounding the station. A coarse grid can move the
  // finished point farther along the road without breaking the magnet.
  const magnet = roadPosition(track, ground.trackS, join && mode === 'auto' ?
    clamp(ground.trackOffset, -ground.trackHalfWidth, ground.trackHalfWidth) : offset);
  if (Math.hypot(point.x - magnet.x, point.z - magnet.z) > tolerance) return;
  const label = join && mode === 'auto' ? 'Road surface' : offset ? 'Road edge' : 'Road center';
  return { position: roadPosition(track, s, offset), label };
}

export function alignPoint(point: MapPoint, neighbors: readonly MapPoint[], tolerance: number): MapPoint | undefined {
  // One axis at a time keeps parallel straights easy to draw without merging points.
  let best = tolerance;
  let aligned: MapPoint | undefined;
  for (const neighbor of neighbors) {
    if (Math.hypot(point.x - neighbor.x, point.z - neighbor.z) < 6) continue;
    for (const axis of ['x', 'z'] as const) {
      const delta = Math.abs(point[axis] - neighbor[axis]);
      if (delta >= best) continue;
      best = delta;
      aligned = { ...point, [axis]: neighbor[axis] };
    }
  }
  return aligned;
}

// Snap in world space, with a screen-space capture radius. The previous
// segment supplies local axes even when the layout is rotated off the grid.
export function constructionSnap(point: Vec3, origin: MapPoint, previous: MapPoint | undefined,
  tolerance: number, degrees: number, grid: number): SnapMarker | undefined {
  const dx = point.x - origin.x, dz = point.z - origin.z;
  const length = Math.hypot(dx, dz);
  if (length < 5) return;
  const angle = Math.atan2(dz, dx);
  const increment = (degrees || 45) * Math.PI / 180;
  const heading = previous && Math.atan2(origin.z - previous.z, origin.x - previous.x);
  const candidates = [Math.round(angle / increment) * increment];
  if (heading !== undefined) candidates.push(heading, heading + Math.PI / 2, heading - Math.PI / 2);
  let best = Infinity, result: SnapMarker | undefined;
  candidates.forEach((a, i) => {
    const delta = 2 * length * Math.abs(Math.sin((angle - a) / 2));
    if (delta > best || (!degrees && delta > Math.min(tolerance, length * 0.12))) return;
    best = delta;
    const distance = Math.max(5, snapValue(length, grid) || length);
    const position = { x: origin.x + Math.cos(a) * distance, y: point.y, z: origin.z + Math.sin(a) * distance };
    const label = i === 1 ? 'Straight' : i > 1 ? 'Perpendicular' : Math.round(a * 180 / Math.PI) + '°';
    result = { position, label: label + ' · ' + +distance.toFixed(1) + ' m', origin };
  });
  return result;
}
