import { clamp, smoothstep } from '../core/math';
import type { Vec3 } from '../core/types';
import { TEAMS } from '../sim/grid';
import type { PitLaneSpec, TrackSpline } from '../track/trackSpline';
import type { PitControl } from './pitRoute';

export type StudioGarageStyle = NonNullable<PitLaneSpec['garageStyle']>;

export interface StudioPit {
  route: 'parallel' | 'venue';
  entryBefore: number;
  exitAfter: number;
  width: number;
  gap: number;
  speedKmh: number;
  boxSpacing: number;
  servicePosition: number;
  garageStyle: StudioGarageStyle;
  garageDepth: number;
  /** Optional normalized [0, 1) main-track spline station for pit entry. */
  entryT?: number;
  /** Optional normalized [0, 1) main-track spline station for pit exit. */
  exitT?: number;
  /** Optional signed lateral offset from main centerline to pit centerline (m; + right, - left). */
  lateralOffset?: number;
  /** Optional alias for fast-lane width (m) when authored parametrically. */
  pitWidth?: number;
  points?: PitControl[];
  joinStyle?: 'chevrons' | 'lines';
}

export interface ParametricPitParams {
  entryT: number;
  exitT: number;
  lateralOffset: number;
  pitWidth: number;
  speedKmh?: number;
  boxSpacing?: number;
  servicePosition?: number;
  garageStyle?: StudioGarageStyle;
  garageDepth?: number;
  joinStyle?: 'chevrons' | 'lines';
}

const wrap01 = (t: number) => ((t % 1) + 1) % 1;

export const NO_STUDIO_PIT: PitLaneSpec = {
  entryS: Infinity, exitS: -Infinity, lateralOffset: 15, speedLimitMs: 80 / 3.6,
};

export function parallelPitDefaults(track: TrackSpline): StudioPit {
  return {
    route: 'parallel',
    entryBefore: Math.round(Math.min(180, track.totalLength * 0.38)),
    exitAfter: Math.round(Math.min(205, track.totalLength * 0.38)),
    width: 8.2, gap: 3.1, speedKmh: 60, boxSpacing: 15, servicePosition: 50, garageStyle: 'club', garageDepth: 9.5,
  };
}

export function venuePitDefaults(track: TrackSpline): StudioPit {
  return {
    ...parallelPitDefaults(track),
    route: 'venue',
    width: (track.pitLane.halfWidth ?? 4) * 2,
    speedKmh: Math.round(track.pitLane.speedLimitMs * 3.6),
    garageStyle: track.pitLane.garageStyle ?? 'grand-prix',
    garageDepth: track.pitLane.garageDepth ?? 9.5,
  };
}

export function editVenuePit(original: PitLaneSpec, draft: StudioPit): PitLaneSpec {
  const halfWidth = draft.width / 2;
  return {
    ...original, halfWidth,
    speedLimitMs: draft.speedKmh / 3.6,
    apron: original.apron?.map(([station, width]) => [station, Math.max(halfWidth, width)]),
    garageStyle: draft.garageStyle,
    garageDepth: draft.garageStyle === 'open' ? 0 : draft.garageDepth,
    joinStyle: draft.joinStyle,
  };
}

/**
 * Converts distance-based StudioPit settings into normalized parametric spline
 * stations `(entryT, exitT, lateralOffset, pitWidth)`.
 */
export function deriveParametricPit(road: TrackSpline, draft: StudioPit): ParametricPitParams {
  const pitWidth = draft.pitWidth ?? draft.width;
  const entryT = draft.entryT !== undefined ? wrap01(draft.entryT) : wrap01(1 - draft.entryBefore / road.totalLength);
  const exitT = draft.exitT !== undefined ? wrap01(draft.exitT) : wrap01(draft.exitAfter / road.totalLength);
  const finishHalfWidth = road.getSampleAtS(0).halfWidth;
  const lateralOffset = draft.lateralOffset ?? (finishHalfWidth + draft.gap + pitWidth / 2);
  return {
    entryT, exitT, lateralOffset, pitWidth,
    speedKmh: draft.speedKmh,
    boxSpacing: draft.boxSpacing,
    servicePosition: draft.servicePosition,
    garageStyle: draft.garageStyle,
    garageDepth: draft.garageDepth,
    joinStyle: draft.joinStyle,
  };
}

/**
 * Generates a seamless FIA-grade pit lane parametrically from main-track spline
 * stations `(entryT, exitT, lateralOffset, pitWidth)` using smoothstep S-curves
 * for entry branching and exit rejoining. Supports right (+) and left (-) sides
 * and routes the perimeter barrier cleanly around the outer garage corridor.
 */
export function buildParametricPit(road: TrackSpline, params: ParametricPitParams): PitLaneSpec {
  const L = road.totalLength;
  const entryT = wrap01(params.entryT);
  const exitT = wrap01(params.exitT);
  const entryS = entryT * L;
  const exitS = exitT * L;
  const span = wrap01(exitT - entryT) * L;
  const straddlesFinish = entryT > exitT && L-entryS >= 75 && exitS >= 75;
  const before = straddlesFinish ? L - entryS : span * 0.5;
  const after = straddlesFinish ? exitS : span * 0.5;
  if (span < 150 || span >= L * 0.84) return NO_STUDIO_PIT;


  const pitWidth = clamp(params.pitWidth, 6.0, 14.0);
  const halfWidth = pitWidth / 2;
  const pitSide = params.lateralOffset < 0 ? -1 : 1;
  const targetOffsetAbs = Math.max(halfWidth + 2.5, Math.abs(params.lateralOffset));
  const lead = clamp(Math.min(before, after) * 0.30, 43, 83);
  const path: Vec3[] = [];
  const stations: number[] = [];
  const count = Math.ceil(span / 2.5);
  let maxOuterEdge = 0;

  for (let i = 0; i <= count; i++) {
    const localS = span * i / count;
    const s = entryS + localS;
    const { pos, right, sample } = road.getInterpolatedAtS(s);
    const split = smoothstep(0, lead, localS) * (1 - smoothstep(span - lead, span, localS));
    const startOffset = sample.halfWidth - 2.8;
    const fullOffset = Math.max(sample.halfWidth + halfWidth + 2.5, targetOffsetAbs);
    const gap = fullOffset - startOffset;
    const offset = pitSide * (startOffset + gap * split);
    const bank = Math.sin(sample.bankingRad) * clamp(offset, -(sample.halfWidth + 2), sample.halfWidth + 2);
    const point = { x: pos.x + right.x * offset, y: pos.y + bank, z: pos.z + right.z * offset };
    const prior = path.at(-1);
    stations.push(prior ? stations.at(-1)! + Math.hypot(prior.x - point.x, prior.z - point.z) : 0);
    path.push(point);
    maxOuterEdge = Math.max(maxOuterEdge, fullOffset);
  }
  const distanceAt = (localS: number) => stations[Math.round(clamp(localS / span, 0, 1) * count)];
  const start = distanceAt(lead + 2);
  const end = distanceAt(span - lead - 4);
  const boxSpacing = params.boxSpacing ?? 15;
  const serviceLength = boxSpacing * (TEAMS.length - 1);
  const minFirst = start + 31;
  const maxFirst = end - serviceLength - 22;
  if (maxFirst < minFirst) return NO_STUDIO_PIT;
  const first = minFirst + (maxFirst - minFirst) * clamp(params.servicePosition ?? 50, 0, 100) / 100;
  const last = first + serviceLength;
  const boxOffset = halfWidth + 1.65;
  const apronWidth = boxOffset + 3.65;
  const garageStyle = params.garageStyle ?? 'club';
  const garageDepth = garageStyle === 'open' ? 0 : (params.garageDepth ?? 9.5);
  const finishHalfWidth = road.getSampleAtS(0).halfWidth;
  const effectiveGap = Math.max(2.5, targetOffsetAbs - finishHalfWidth - halfWidth);
  const garageBarrierOffset = maxOuterEdge + apronWidth + garageDepth + 2.5;

  return {
    path,
    entryS,
    exitS,
    entryT,
    exitT,
    pitWidth,
    lateralOffset: pitSide * targetOffsetAbs,
    halfWidth,
    boxOffset,
    speedLimitMs: (params.speedKmh ?? 60) / 3.6,
    boxes: { firstS: first, spacingM: boxSpacing },
    apron: [[first - 28, halfWidth], [first - 16, apronWidth], [last + 13, apronWidth], [last + 24, halfWidth]],
    garageStyle,
    garageDepth,
    garageRange: [first - boxSpacing / 2, last + boxSpacing / 2],
    garageBarrierOffset,
    wall: {
      centerS: straddlesFinish ? 0 : (entryS + span / 2) % L,
      beforeFinish: Math.max(0, before - lead - 8),
      afterFinish: Math.max(0, after - lead - 8),
      shoulderM: Math.min(1.5, effectiveGap / 2),
    },
    speedControl: [start, end],
    mergeS: distanceAt(span - lead * 0.50),
    joinStyle: params.joinStyle ?? 'chevrons',
    tightRunoff: [[0, Infinity]],
  };
}

export function buildParallelPit(road: TrackSpline, draft: StudioPit): PitLaneSpec {
  const before = draft.entryBefore;
  const after = draft.exitAfter;
  if (before < 75 || after < 75 || before + after >= road.totalLength * 0.84) return NO_STUDIO_PIT;
  const pitWidth = draft.width;
  const halfWidth = pitWidth / 2;
  const entryT = wrap01(1 - before / road.totalLength);
  const exitT = wrap01(after / road.totalLength);
  const pitSide = draft.lateralOffset !== undefined && draft.lateralOffset < 0 ? -1 : 1;
  // Preserve exact distance-based gap along the pit straight even on tracks whose
  // width varies around the lap.
  const lead = clamp(Math.min(before, after) * 0.30, 43, 83);
  const path: Vec3[] = [];
  const stations: number[] = [];
  const count = Math.ceil((before + after) / 2.5);
  let maxOuterEdge = 0;
  for (let i = 0; i <= count; i++) {
    const s = -before + (before + after) * i / count;
    const { pos, right, sample } = road.getInterpolatedAtS(s);
    const split = smoothstep(-before, -before + lead, s) * (1 - smoothstep(after - lead, after, s));
    const offsetAbs = sample.halfWidth - 2.8 + (halfWidth + draft.gap + 2.8) * split;
    const offset = pitSide * offsetAbs;
    const bank = Math.sin(sample.bankingRad) * clamp(offset, -(sample.halfWidth + 2), sample.halfWidth + 2);
    const point = { x: pos.x + right.x * offset, y: pos.y + bank, z: pos.z + right.z * offset };
    const prior = path.at(-1);
    stations.push(prior ? stations.at(-1)! + Math.hypot(prior.x - point.x, prior.z - point.z) : 0);
    path.push(point);
    maxOuterEdge = Math.max(maxOuterEdge, sample.halfWidth + draft.gap + halfWidth);
  }
  const distanceAt = (s: number) => stations[Math.round(clamp((s + before) / (before + after), 0, 1) * count)];
  const start = distanceAt(-before + lead + 2);
  const end = distanceAt(after - lead - 4);
  const serviceLength = draft.boxSpacing * (TEAMS.length - 1);
  const minFirst = start + 31;
  const maxFirst = end - serviceLength - 22;
  if (maxFirst < minFirst) return NO_STUDIO_PIT;
  const first = minFirst + (maxFirst - minFirst) * clamp(draft.servicePosition, 0, 100) / 100;
  const last = first + serviceLength;
  const boxOffset = halfWidth + 1.65;
  const apronWidth = boxOffset + 3.65;
  const garageDepth = draft.garageStyle === 'open' ? 0 : draft.garageDepth;
  const finishHalfWidth = road.getSampleAtS(0).halfWidth;
  return {
    path,
    entryS: road.totalLength - before,
    exitS: after,
    entryT,
    exitT,
    pitWidth,
    lateralOffset: pitSide * (finishHalfWidth + draft.gap + halfWidth),
    halfWidth,
    boxOffset,
    speedLimitMs: draft.speedKmh / 3.6,
    boxes: { firstS: first, spacingM: draft.boxSpacing },
    apron: [[first - 28, halfWidth], [first - 16, apronWidth], [last + 13, apronWidth], [last + 24, halfWidth]],
    garageStyle: draft.garageStyle,
    garageDepth,
    garageRange: [first - draft.boxSpacing / 2, last + draft.boxSpacing / 2],
    garageBarrierOffset: maxOuterEdge + apronWidth + garageDepth + 2.5,
    wall: { beforeFinish: Math.max(0, before - lead - 8), afterFinish: Math.max(0, after - lead - 8),
      shoulderM: Math.min(1.5, draft.gap / 2) },
    speedControl: [start, end], mergeS: distanceAt(after - lead * 0.50),
    joinStyle: draft.joinStyle ?? 'chevrons',
    tightRunoff: [[0, Infinity]],
  };
}

export function studioPitIssue(track: TrackSpline, parallel: boolean, edited: boolean): string | undefined {
  const { boxes, path, boxOffset, speedControl, lateralOffset } = track.pitLane;
  const pitSide = lateralOffset < 0 ? -1 : 1;
  if (!path || !boxes || !speedControl) return 'Move the pit entry and exit farther apart to fit the pit boxes.';

  if (edited && (speedControl[1] - speedControl[0] < boxes.spacingM * (TEAMS.length - 1) + 20)) {
    return 'Extend the pit service area to fit the team boxes and speed limit zones.';
  }
  if (edited) {
    for (const end of [path[0], path.at(-1)!]) {
      const ground = track.queryGround(end.x, end.z);
      if (Math.abs(ground.trackOffset) > ground.trackHalfWidth + 0.35 ||
          Math.abs(end.y - ground.trackSurfaceY) > 0.8) return 'Connect both pit joins to the road surface.';
    }
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 0.12) return 'Separate overlapping pit lane points.';
      if (Math.abs(b.y - a.y) > length * 0.35) return 'Soften steep elevation changes in the pit lane.';
    }
  }
  if (parallel || edited) {
    const [start, end] = speedControl;
    for (let s = start; s <= end; s += 5) {
      const { position: { x, z } } = track.getPitStation(s)!;
      const ground = track.queryGround(x, z);
      const lane = track.getPitLocation(x, z);
      if (ground.surface !== 'pitlane' || !lane || Math.abs(lane.s - s) > 6) {
        return 'Keep the pit service lane clear of other sections and the main road.';
      }
      if (track.pitLane.joinStyle) {
        const edge = track.getPitStation(s, -pitSide * track.getPitLaneHalfWidth(s))!.position;
        const clearance = track.queryGround(edge.x, edge.z);
        if (Math.abs(clearance.trackOffset) < clearance.trackHalfWidth + 0.15) {
          return 'Move the pit service lane away from the racing surface or reduce its width.';
        }
      }
    }
  }
  for (const [i, team] of TEAMS.entries()) {
    const s = track.getPitBoxDistance(i);
    const station = track.getPitStation(s, pitSide * (boxOffset ?? 5))!;
    const ground = track.queryGround(station.position.x, station.position.z);
    if (!ground.pitLimited || ground.surface !== 'pitlane') {
      return `The ${team.name} pit box overlaps the main road or is outside the speed limit zone.`;
    }
  }
}
