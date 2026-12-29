import { clamp } from '../core/math';
import type { Vec3 } from '../core/types';
import { TEAMS } from '../sim/grid';
import { samplePitPath, type PitLaneSpec, type TrackSpline } from '../track/trackSpline';
import { roadPosition } from './snapping';

// Offsets ride on the source lane so opening an existing layout keeps its shape.
// at is progress through the source knots, independent of edited lane length.
export interface PitControl extends Vec3 { at: number; tangent?: Vec3 }
export type PitPath = readonly Vec3[];

const emptyOffset = (at: number): PitControl => ({ at, x: 0, y: 0, z: 0 });
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => ({
  x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t,
});

export function defaultPitControls(path: PitPath): PitControl[] {
  const controls = [emptyOffset(0)];
  let distance = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    distance += Math.hypot(b.x - a.x, b.z - a.z);
    if (distance < 32 || i >= path.length - 2) continue;
    controls.push(emptyOffset(i / (path.length - 1)));
    distance = 0;
  }
  if (controls.length > 1 && distance < 16) controls.pop();
  return [...controls, emptyOffset(1)];
}

export function pitControlBase(path: PitPath, at: number): Vec3 {
  const knot = clamp(at, 0, 1) * (path.length - 1);
  const i = Math.floor(knot);
  return mix(path[i], path[i + 1] ?? path[i], knot - i);
}

export function pitControlPosition(path: PitPath, point: PitControl): Vec3 {
  const base = pitControlBase(path, point.at);
  return { x: base.x + point.x, y: base.y + point.y, z: base.z + point.z };
}

export function pitControlOffset(controls: readonly PitControl[], at: number, insert = false): PitControl {
  const next = controls.findIndex(point => point.at >= at);
  const b = controls[next] ?? controls.at(-1)!;
  const a = controls[next - 1] ?? b;
  if (a.at === b.at) return { ...b, at };
  // Keep the position and slope when splitting a span to insert a new point.
  const span = b.at - a.at;
  const t = (at - a.at) / span, u = 1 - t;
  const leftSlope = (axis: keyof Vec3) => a.tangent?.[axis] ?? 0;
  const rightSlope = (axis: keyof Vec3) => b.tangent?.[axis] ?? 0;
  const value = (axis: keyof Vec3) => a[axis] * u * u * (1 + 2 * t) + b[axis] * t * t * (1 + 2 * u) +
    span * (leftSlope(axis) * t * u * u - rightSlope(axis) * t * t * u);
  const offset = { at, x: value('x'), y: value('y'), z: value('z') };
  if (!insert) return offset;
  const slope = (axis: keyof Vec3) => 6 * t * u * (b[axis] - a[axis]) / span +
    leftSlope(axis) * u * (1 - 3 * t) + rightSlope(axis) * t * (3 * t - 2);
  return { ...offset, tangent: { x: slope('x'), y: slope('y'), z: slope('z') } };
}

export function offsetPitPath(path: PitPath, controls: readonly PitControl[]): Vec3[] {
  return path.map((_, i) => pitControlPosition(path, pitControlOffset(controls, i / (path.length - 1))));
}

export function pitJoin(track: TrackSpline, anchor: 'entry' | 'exit', station: number, base: Vec3, lateral?: number): Vec3 | undefined {
  const distance = anchor === 'entry' ? track.totalLength - station : station;
  if (distance < 0 || distance > track.totalLength) return;
  const original = track.queryGround(base.x, base.z);
  const { sample } = track.getInterpolatedAtS(station);
  return roadPosition(track, station, clamp(lateral ?? original.trackOffset, -sample.halfWidth, sample.halfWidth));
}

export function editPitPath(road: TrackSpline, original: PitLaneSpec, controls: readonly PitControl[], parallel = false): PitLaneSpec {
  if (!original.path || !original.boxes || !original.speedControl ||
      !controls.some(hasPitDisplacement)) return original;

  const before = samplePitPath(original.path).knots;
  const path = offsetPitPath(original.path, controls);
  if (parallel && original.joinStyle) {
    const [start, end] = original.speedControl;
    const pitSide = original.lateralOffset < 0 ? -1 : 1;
    for (const [i, point] of path.entries()) {
      if (!i || i === path.length - 1) continue;
      const clearance = Math.min(1, Math.max(0, Math.min(before[i] - start + 12, end + 12 - before[i]) / 12));
      if (!clearance) continue;
      const ground = road.queryGround(point.x, point.z);
      const minimum = ground.trackHalfWidth + (original.halfWidth ?? 4) + 1.1;
      const shift = pitSide * Math.max(0, minimum - pitSide * ground.trackOffset) * clearance;
      const { right } = road.getInterpolatedAtS(ground.trackS);
      point.x += right.x * shift;
      point.z += right.z * shift;
    }
  }
  const after = samplePitPath(path).knots;
  // Transfer the trackside markings to the same part of the lane after it bends.
  const station = (s: number) => {
    if (s <= 0 || s >= before.at(-1)!) return s <= 0 ? s : after.at(-1)! + (s - before.at(-1)!);
    const i = before.findIndex(distance => distance >= s);
    const t = (s - before[i - 1]) / (before[i] - before[i - 1]);
    return after[i - 1] + (after[i] - after[i - 1]) * t;
  };
  const entry = path[0], exit = path.at(-1)!;
  const firstControl = controls[0], lastControl = controls.at(-1)!;
  const entryS = firstControl.x || firstControl.z ? road.queryGround(entry.x, entry.z).trackS : original.entryS;
  const exitS = lastControl.x || lastControl.z ? road.queryGround(exit.x, exit.z).trackS : original.exitS;
  const speedControl = original.speedControl.map(station) as [number, number];
  const { firstS, spacingM } = original.boxes;
  const halfService = spacingM * (TEAMS.length - 1) / 2;
  const serviceStart = speedControl[0] + 10;
  const serviceEnd = speedControl[1] - halfService * 2 - 10;
  const first = serviceEnd >= serviceStart
    ? clamp(station(firstS + halfService) - halfService, serviceStart, serviceEnd)
    : serviceStart;
  const serviceStation = (s: number) => first + s - firstS;
  const wall = original.wall?.centerS !== undefined ? original.wall : original.wall && {
    ...original.wall,
    beforeFinish: Math.min(original.wall.beforeFinish, Math.max(0, road.totalLength - entryS - 12)),
    afterFinish: Math.min(original.wall.afterFinish, Math.max(0, exitS - 12)),
  };
  const entryT = entryS / road.totalLength;
  const exitT = exitS / road.totalLength;
  return {
    ...original, path, entryS, exitS, entryT, exitT, speedControl, wall,
    boxes: { firstS: first, spacingM },
    apron: original.apron?.map(([s, width]) => [serviceStation(s), width]),
    garageRange: original.garageRange?.map(serviceStation) as [number, number] | undefined,
    retaining: original.retaining?.map(([a, b, height]) => [station(a), station(b), height]),
    mergeS: original.mergeS === undefined ? undefined : station(original.mergeS),
    tightRunoff: original.tightRunoff?.map(([a, b]) => [station(a), station(b)]),
  };
}

export function hasPitDisplacement(point: PitControl): boolean {
  return Boolean(point.x || point.y || point.z || point.tangent?.x || point.tangent?.y || point.tangent?.z);
}

// The stored Hermite derivative is relative to the generated lane, in metres
// per unit of path progress. Display the absolute heading in the map instead.
export function pitHandle(path: PitPath, point: PitControl, reach: number) {
  const center = pitControlPosition(path, point);
  const delta = 0.5 / (path.length - 1);
  const from = Math.max(0, point.at - delta), to = Math.min(1, point.at + delta);
  const a = pitControlBase(path, from), b = pitControlBase(path, to);
  const dx = (b.x - a.x) / (to - from), dz = (b.z - a.z) / (to - from);
  const magnitude = Math.max(1, Math.hypot(dx, dz));
  const factor = (point.at === 1 ? -1 : 1) * reach / magnitude;
  const tip = {x:center.x + factor * (dx + (point.tangent?.x ?? 0)),
    z:center.z + factor * (dz + (point.tangent?.z ?? 0))};
  return { center, tip, tangent(target: Pick<Vec3,'x'|'z'>) {
    const x = (target.x-center.x)/factor, z = (target.z-center.z)/factor;
    const length = Math.hypot(x,z);
    if (length < 1e-6) return point.tangent;
    const scale = clamp(length / magnitude, 0.24, 1.9) * magnitude / length;
    return {x:x*scale-dx, z:z*scale-dz, y:point.tangent?.y ?? 0};
  }};
}
