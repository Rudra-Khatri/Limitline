import { clamp, quatFromYawPitchRoll, smoothstep, vec3 } from '../core/math';
import type { Quat, Vec3 } from '../core/types';
import {
  GT_R_COLLISION_SHAPE, projectCarShape, supportFaceOffset, supportFaceRadius, supportRadius,
  type CollisionContact, type CollisionPart,
} from '../physics/carCollision';
import type { TrackSamplePoint, TrackSpline } from './trackSpline';
import type { CircuitWall } from './circuitSurface';
import { pitDividerSpan } from './pitMerges';

export const BARRIER_SAMPLE_STEP = 1;
export const PIT_WALL_WIDTH = 0.46;
export const PIT_WALL_HEIGHT = 0.89;

export function getBarrierPosition(sample: TrackSamplePoint, side: number): Vec3 {
  const offset = side < 0 ? sample.leftBarrier : sample.rightBarrier;
  return vec3(
    sample.pos.x + sample.right.x * offset,
    sample.pos.y + clamp(offset, -sample.halfWidth - 2, sample.halfWidth + 2) * Math.sin(sample.bankingRad),
    sample.pos.z + sample.right.z * offset,
  );
}

export function isBarrierOpening(track: TrackSpline, side: number, position: Vec3, trackS: number): boolean {
  const { wall, apron, garageBarrierOffset, lateralOffset } = track.pitLane;
  const pitSide = lateralOffset < 0 ? -1 : 1;
  if (garageBarrierOffset) return side === pitSide && track.isInMappedPitCorridor(position.x, position.z);
  const garageFrontage = side === pitSide && !garageBarrierOffset && apron && wall &&
    track.inPitWall(trackS);
  if (garageFrontage) return true;
  const pit = track.getPitLocation(position.x, position.z);
  if (!pit || Math.abs(position.y - pit.y) > 3.5) return false;
  // Clear the paved apron, garage frontage, fast lane, AND outer retaining wall / embankment
  // footprint so main-track barriers never double up or spill earth ramps across the pit lane.
  const isApronSide = pitSide * pit.offset > 0;
  const width = isApronSide
    ? track.getPitApronWidth(pit.s) + track.getPitGarageDepth(pit.s)
    : track.getPitLaneHalfWidth(pit.s);
  const pad = side === pitSide ? (isApronSide ? 5.6 : 2.8) : 1.50;
  return pit.distance < width + pad;
}

interface PitWallSection {
  center: Vec3;
  tangent: Vec3;
  length: number;
}

export interface PitWallStation {
  position: Vec3;
  right: Vec3;
  tangent: Vec3;
  curvature: number;
  s: number;
}

export interface PitRetainingStation {
  position: Vec3;
  right: Vec3;
  height: number;
}

export const PIT_RETAINING_WIDTH = 0.32;

const CELL_SIZE = 12;
const BODY_REACH = 3.65;

interface WallSegment {
  start: Vec3;
  slope: number;
  tx: number;
  tz: number;
  length: number;
  halfWidth: number;
  height: number;
  material: 'guardrail' | 'concrete';
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const cellKey = (x: number, z: number): number => x * 65536 + z;

/** Shares the guardrail path and pit wall sections used by the rendered scene. */
export class TrackWalls {
  public readonly pitWallStations: PitWallStation[] = [];
  public readonly pitWallSections: PitWallSection[] = [];
  public readonly pitRetainingRuns: PitRetainingStation[][] = [];
  private readonly grid = new Map<number, WallSegment[]>();

  constructor(track: TrackSpline) {
    if (track.usesModelSurface) return;
    const { samples, pitLane } = track;
    for (const side of [-1, 1]) {
      let start = getBarrierPosition(samples[0], side);
      let openStart = isBarrierOpening(track, side, start, samples[0].s);
      for (let i = 0; i < samples.length;) {
        i = Math.min(i + BARRIER_SAMPLE_STEP, samples.length);
        const station = samples[i % samples.length];
        const end = getBarrierPosition(station, side);
        const openEnd = isBarrierOpening(track, side, end, station.s);
        if (!openStart && !openEnd) this.addSegment(start, end, 0.055, 1.01, 'guardrail');
        start = end;
        openStart = openEnd;
      }
    }

    if (!pitLane.path || !pitLane.wall) return;
    const wall = pitLane.wall;
    const pitSide: -1 | 1 = pitLane.lateralOffset < 0 ? -1 : 1;
    const total = track.totalLength;
    const wrapFwd = (from: number, to: number) => ((to - from) % total + total) % total;
    const signedFwd = (from: number, to: number) => {
      const d = wrapFwd(from, to);
      return d > total * 0.5 ? d - total : d;
    };
    const centerS = wall.centerS ?? 0;
    const wallStartS = ((centerS - wall.beforeFinish) % total + total) % total;
    const wallLenAuthored = wall.beforeFinish + wall.afterFinish;
    const wallEndS = (wallStartS + wallLenAuthored) % total;
    const span = pitDividerSpan(track);

    // Measure continuous distance from the main track outer edge to the pit fast-lane inner edge.
    const measurePitGap = (s: number, maxProbe: number): number => {
      const st = track.getInterpolatedAtS(s);
      const hw = st.sample.halfWidth;
      const inPit = (off: number): boolean => {
        const px = st.pos.x + st.right.x * pitSide * (hw + off);
        const pz = st.pos.z + st.right.z * pitSide * (hw + off);
        const p = track.getPitLocation(px, pz);
        return Boolean(p && p.distance < track.getPitLaneHalfWidth(p.s));
      };
      let prev = 0;
      for (let probe = 0.25; probe <= maxProbe; probe += 0.25) {
        if (inPit(probe)) {
          let lo = prev;
          let hi = probe;
          for (let iter = 0; iter < 6; iter++) {
            const mid = (lo + hi) * 0.5;
            if (inPit(mid)) hi = mid;
            else lo = mid;
          }
          return (lo + hi) * 0.5;
        }
        prev = probe;
      }
      return Infinity;
    };

    let startS = wallStartS;
    let spanLen = wallLenAuthored;
    let entryAnchorOff = wall.shoulderM;
    let exitAnchorOff = wall.shoulderM;
    let useSpan = false;
    if (span) {
      // Project both attenuator rear frames onto the main track centerline so the wall never folds back past an anchor.
      const entryG = track.queryGround(span.entry.wallAnchor.x, span.entry.wallAnchor.z);
      const exitG = track.queryGround(span.exit.wallAnchor.x, span.exit.wallAnchor.z);
      const candidateLen = wrapFwd(entryG.trackS, exitG.trackS);
      if (candidateLen > 2 && candidateLen < total * 0.55) {
        useSpan = true;
        startS = entryG.trackS;
        spanLen = candidateLen;
        entryAnchorOff = Math.max(0.45, pitSide * entryG.trackOffset - entryG.trackHalfWidth);
        exitAnchorOff = Math.max(0.45, pitSide * exitG.trackOffset - exitG.trackHalfWidth);
      }
    }

    // Solve a smooth C² lateral-offset curve on a uniform 1 m grid along the entire pit-wall span.
    const gridN = Math.max(2, Math.ceil(spanLen));
    const gridStep = spanLen / gridN;
    const offsets = new Float64Array(gridN + 1);
    const hardCap = new Float64Array(gridN + 1);
    const entryLead = useSpan ? Math.max(0, signedFwd(startS, wallStartS)) : 0;
    const exitTail = useSpan ? Math.max(0, signedFwd(wallEndS, (startS + spanLen) % total)) : 0;
    const entryBlend = Math.min(45, entryLead > 1 ? entryLead : Math.min(30, spanLen * 0.25));
    const exitBlend = Math.min(45, exitTail > 1 ? exitTail : Math.min(30, spanLen * 0.25));

    for (let i = 0; i <= gridN; i++) {
      const d = i * gridStep;
      let target = wall.shoulderM;
      if (useSpan) {
        const tIn = entryBlend > 1e-3 ? smoothstep(0, entryBlend, d) : 1;
        const tOut = exitBlend > 1e-3 ? smoothstep(spanLen - exitBlend, spanLen, d) : 0;
        target = entryAnchorOff + (wall.shoulderM - entryAnchorOff) * tIn;
        target = target + (exitAnchorOff - target) * tOut;
      }
      const gap = measurePitGap(startS + d, target + 1.5);
      // Keep the wall smoothly centered whenever the pit corridor narrows — zero discontinuous jumps.
      const cap = gap < Infinity ? Math.max(0.35, gap * 0.5) : Infinity;
      hardCap[i] = cap;
      offsets[i] = Math.min(target, cap);
    }
    if (useSpan) {
      offsets[0] = entryAnchorOff;
      offsets[gridN] = exitAnchorOff;
    }

    // Alternate clamped smoothing with pure smoothing so the curve stays strictly clear of the pit fast lane and C² smooth.
    const tmp = new Float64Array(gridN + 1);
    for (let pass = 0; pass < 18; pass++) {
      tmp[0] = offsets[0];
      tmp[gridN] = offsets[gridN];
      const enforceCap = pass < 12;
      for (let i = 1; i < gridN; i++) {
        const avg = (offsets[i - 1] + 2 * offsets[i] + offsets[i + 1]) * 0.25;
        tmp[i] = enforceCap ? Math.min(avg, hardCap[i]) : avg;
      }
      offsets.set(tmp);
    }

    const offsetAtD = (d: number): number => {
      const u = clamp(d / gridStep, 0, gridN);
      const lo = Math.min(gridN - 1, Math.floor(u));
      const f = u - lo;
      return offsets[lo] + (offsets[lo + 1] - offsets[lo]) * f;
    };

    const rawPointAt = (d: number): { pos: Vec3; s: number } => {
      const s = (startS + d) % total;
      const st = track.getInterpolatedAtS(s);
      const signed = pitSide * (st.sample.halfWidth + offsetAtD(d));
      return {
        s,
        pos: vec3(
          st.pos.x + st.right.x * signed,
          st.pos.y + signed * Math.sin(st.sample.bankingRad),
          st.pos.z + st.right.z * signed,
        ),
      };
    };

    // Pin endpoints seamlessly into the exact rear frame of both crash attenuators.
    const startRaw = rawPointAt(0).pos;
    const endRaw = rawPointAt(spanLen).pos;
    const dStart = useSpan && span
      ? vec3(span.entry.wallAnchor.x - startRaw.x, span.entry.wallAnchor.y - startRaw.y, span.entry.wallAnchor.z - startRaw.z)
      : vec3(0, 0, 0);
    const dEnd = useSpan && span
      ? vec3(span.exit.wallAnchor.x - endRaw.x, span.exit.wallAnchor.y - endRaw.y, span.exit.wallAnchor.z - endRaw.z)
      : vec3(0, 0, 0);

    // Resample adaptively so bends get sub-meter stations while straights stay lean.
    const dsList: number[] = [0];
    let cursor = 0;
    while (cursor < spanLen - 0.1) {
      const curS = (startS + cursor) % total;
      const absCurv = Math.abs(track.getInterpolatedAtS(curS).sample.curvature);
      const step = absCurv > 0.028 ? 0.65 : absCurv > 0.010 ? 1.0 : 1.75;
      if (spanLen - cursor <= step * 1.25) {
        dsList.push(spanLen);
        break;
      }
      cursor += step;
      dsList.push(cursor);
    }

    const wallPts: Vec3[] = [];
    const wallSs: number[] = [];
    const taperLen = Math.min(8, spanLen * 0.25);
    for (let i = 0; i < dsList.length; i++) {
      const d = dsList[i];
      if (useSpan && span && i === 0) {
        wallPts.push(vec3(span.entry.wallAnchor.x, span.entry.wallAnchor.y, span.entry.wallAnchor.z));
        wallSs.push(startS);
        continue;
      }
      if (useSpan && span && i === dsList.length - 1) {
        wallPts.push(vec3(span.exit.wallAnchor.x, span.exit.wallAnchor.y, span.exit.wallAnchor.z));
        wallSs.push((startS + spanLen) % total);
        continue;
      }
      const { pos, s } = rawPointAt(d);
      if (useSpan) {
        const wIn = 1 - smoothstep(0, taperLen, d);
        const wOut = smoothstep(spanLen - taperLen, spanLen, d);
        pos.x += dStart.x * wIn + dEnd.x * wOut;
        pos.y += dStart.y * wIn + dEnd.y * wOut;
        pos.z += dStart.z * wIn + dEnd.z * wOut;
      }
      wallPts.push(pos);
      wallSs.push(s);
    }

    // Arc-length Taubin fairing removes 2 m centerline spline facets on sharp turns (e.g. RBR Turn 1)
    // without shrinking circular arcs inward or shifting points along adaptive spacing transitions.
    if (wallPts.length >= 4) {
      const scratch = wallPts.map(p => vec3(p.x, p.y, p.z));
      const taubinPass = (factor: number) => {
        scratch[0] = wallPts[0];
        scratch[wallPts.length - 1] = wallPts[wallPts.length - 1];
        for (let i = 1; i < wallPts.length - 1; i++) {
          const prev = wallPts[i - 1];
          const curr = wallPts[i];
          const next = wallPts[i + 1];
          const l1 = Math.hypot(curr.x - prev.x, curr.z - prev.z);
          const l2 = Math.hypot(next.x - curr.x, next.z - curr.z);
          const t = l1 + l2 > 1e-6 ? l1 / (l1 + l2) : 0.5;
          const mx = prev.x + (next.x - prev.x) * t;
          const my = prev.y + (next.y - prev.y) * t;
          const mz = prev.z + (next.z - prev.z) * t;
          scratch[i].x = curr.x + factor * (mx - curr.x);
          scratch[i].y = curr.y + factor * (my - curr.y);
          scratch[i].z = curr.z + factor * (mz - curr.z);
        }
        for (let i = 1; i < wallPts.length - 1; i++) {
          wallPts[i].x = scratch[i].x;
          wallPts[i].y = scratch[i].y;
          wallPts[i].z = scratch[i].z;
        }
      };
      for (let pass = 0; pass < 10; pass++) {
        taubinPass(0.5);
        taubinPass(-0.48);
      }
    }

    // Compute smooth central-difference tangents, horizontal normals, and local curve curvature.
    for (let i = 0; i < wallPts.length; i++) {
      const prev = wallPts[Math.max(0, i - 1)];
      const next = wallPts[Math.min(wallPts.length - 1, i + 1)];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const dz = next.z - prev.z;
      const tLen = Math.hypot(dx, dy, dz) || 1;
      const hLen = Math.hypot(dx, dz) || 1;
      const tangent = vec3(dx / tLen, dy / tLen, dz / tLen);
      const right = vec3(-dz / hLen, 0, dx / hLen);
      let curvature = 0;
      if (i > 0 && i < wallPts.length - 1) {
        const ax = wallPts[i].x - prev.x;
        const az = wallPts[i].z - prev.z;
        const bx = next.x - wallPts[i].x;
        const bz = next.z - wallPts[i].z;
        const l1 = Math.hypot(ax, az);
        const l2 = Math.hypot(bx, bz);
        if (l1 > 1e-3 && l2 > 1e-3) {
          const cross = (ax * bz - az * bx) / (l1 * l2);
          const dot = clamp((ax * bx + az * bz) / (l1 * l2), -1, 1);
          curvature = Math.abs(Math.atan2(cross, dot)) / ((l1 + l2) * 0.5);
        }
      } else {
        curvature = Math.abs(track.getInterpolatedAtS(wallSs[i]).sample.curvature);
      }
      this.pitWallStations.push({ position: wallPts[i], right, tangent, curvature, s: wallSs[i] });
    }
    // Propagate neighbor curvature to endpoints for crisp bay sizing at crash cushions.
    if (this.pitWallStations.length >= 3) {
      this.pitWallStations[0].curvature = Math.max(this.pitWallStations[0].curvature, this.pitWallStations[1].curvature);
      const last = this.pitWallStations.length - 1;
      this.pitWallStations[last].curvature = Math.max(this.pitWallStations[last].curvature, this.pitWallStations[last - 1].curvature);
    }

    for (let i = 1; i < wallPts.length; i++) {
      const start = wallPts[i - 1];
      const end = wallPts[i];
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const dz = end.z - start.z;
      const length = Math.hypot(dx, dy, dz);
      if (length < 0.05) continue;
      this.pitWallSections.push({
        center: vec3((start.x + end.x) * 0.5, (start.y + end.y) * 0.5 + PIT_WALL_HEIGHT / 2,
          (start.z + end.z) * 0.5),
        tangent: vec3(dx / length, dy / length, dz / length),
        length,
      });
      this.addSegment(start, end, (PIT_WALL_WIDTH + 0.07) / 2, PIT_WALL_HEIGHT + 0.10);
    }
    // Cover the FULL outer shoulder from pit entry mouth to garages and garages to pit exit mouth.
    // A run ends cleanly only where the pit outer edge joins the main track barrier.
    if (!pitLane.retaining?.length && pitLane.garageRange && pitLane.speedControl) {
      const [front, back] = pitLane.garageRange;
      const ranges = pitLane.garageStyle === 'open'
        ? [[2, Math.max(2, track.pitLength - 2)]]
        : [[2, Math.max(2, front - 1)], [Math.min(track.pitLength - 2, back + 1), Math.max(2, track.pitLength - 2)]];
      for (const [from, to] of ranges) {
        const steps = Math.ceil((to - from) / 1.25);
        if (steps < 2) continue;
        const collected: PitRetainingStation[][] = [];
        let run: PitRetainingStation[] = [];
        for (let i = 0; i <= steps; i++) {
          const s = from + (to - from) * i / steps;
          const station = track.getPitStation(s, pitSide * (track.getPitApronWidth(s) + 1.85))!;
          const position = station.position;
          const g = track.queryGround(position.x, position.z);
          if (Math.abs(g.trackOffset) < g.trackHalfWidth + 1.2 || track.getPitPavementEdge(position.x, position.z) < 1.15) {
            if (run.length >= 2) collected.push(run);
            run = [];
            continue;
          }
          const right = vec3(Math.cos(station.yaw), 0, -Math.sin(station.yaw));
          const height = 0.96 + 0.06 * smoothstep(0, 4, Math.min(s - from, to - s));
          run.push({ position, right, height });
        }
        if (run.length >= 2) collected.push(run);
        for (const r of collected) {
          // Fair outer retaining wall curves smoothly with pinned endpoints.
          if (r.length >= 4) {
            const tmp = r.map(st => vec3(st.position.x, st.position.y, st.position.z));
            const smoothPass = (k: number) => {
              for (let i = 1; i < r.length - 1; i++) {
                const a = r[i - 1].position;
                const b = r[i].position;
                const c = r[i + 1].position;
                tmp[i].x = b.x + k * ((a.x + c.x) * 0.5 - b.x);
                tmp[i].y = b.y + k * ((a.y + c.y) * 0.5 - b.y);
                tmp[i].z = b.z + k * ((a.z + c.z) * 0.5 - b.z);
              }
              for (let i = 1; i < r.length - 1; i++) {
                r[i].position.x = tmp[i].x;
                r[i].position.y = tmp[i].y;
                r[i].position.z = tmp[i].z;
              }
            };
            for (let p = 0; p < 6; p++) {
              smoothPass(0.5);
              smoothPass(-0.47);
            }
          }
          for (let i = 1; i < r.length; i++) {
            this.addSegment(r[i - 1].position, r[i].position, PIT_RETAINING_WIDTH / 2, (r[i - 1].height + r[i].height) * 0.5);
          }
          this.pitRetainingRuns.push(r);
        }
      }
    }
    for (const [from, to, height] of pitLane.retaining ?? []) {
      const run: PitRetainingStation[] = [];
      const steps = Math.ceil((to - from) / 1.15);
      for (let i = 0; i <= steps; i++) {
        const distance = from + (to - from) * i / steps;
        const width = track.getPitApronWidth(distance);
        const station = track.getPitStation(distance, pitSide * (width + 4.1))!;
        const position = station.position;
        const lane = track.getPitStation(distance)!.position;
        position.y = track.queryVisualGround(lane.x, lane.z).groundY;
        const right = vec3(Math.cos(station.yaw), 0, -Math.sin(station.yaw));
        const taper = smoothstep(from, from + 12, distance) * (1 - smoothstep(to - 12, to, distance));
        const section = { position, right, height: height * taper };
        const previous = run.at(-1);
        if (previous && previous.height + section.height > 0.16) {
          this.addSegment(previous.position, position, PIT_RETAINING_WIDTH / 2, (previous.height + section.height) * 0.5);
        }
        run.push(section);
      }
      this.pitRetainingRuns.push(run);
    }
  }

  public setModelWalls(walls: readonly CircuitWall[]): void {
    this.grid.clear();
    for (const wall of walls) this.addSegment(wall.start, wall.end, 0.045, wall.height);
  }

  public addBoard(start:Vec3, end:Vec3, depth:number, height:number):void {
    this.addSegment(start,end,depth/2,height,'guardrail');
  }

  public addGarageWall(start: Vec3, end: Vec3, height: number): void {
    this.addSegment(start, end, 0.055, height);
  }

  private addSegment(start: Vec3, end: Vec3, halfWidth: number, height: number,
    material: WallSegment['material'] = 'concrete'): void {
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.001) return;
    const segment = {
      start, slope: (end.y - start.y) / length, tx: dx / length, tz: dz / length, length, halfWidth, height, material,
      minX: Math.min(start.x, end.x) - halfWidth, maxX: Math.max(start.x, end.x) + halfWidth,
      minZ: Math.min(start.z, end.z) - halfWidth, maxZ: Math.max(start.z, end.z) + halfWidth,
    };
    // Index the space that a car center can occupy while its nose, side or tail touches the wall.
    const minX = Math.floor((segment.minX - BODY_REACH) / CELL_SIZE);
    const maxX = Math.floor((segment.maxX + BODY_REACH) / CELL_SIZE);
    const minZ = Math.floor((segment.minZ - BODY_REACH) / CELL_SIZE);
    const maxZ = Math.floor((segment.maxZ + BODY_REACH) / CELL_SIZE);
    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        const key = cellKey(x, z);
        const segments = this.grid.get(key);
        if (segments) segments.push(segment);
        else this.grid.set(key, [segment]);
      }
    }
  }

  // Stop the boom on the car side of the fence, including the mesh above concrete.
  cameraClearance(p: Vec3, dx: number, dz: number, reach: number): number {
    const endX = p.x + dx*reach, endZ = p.z + dz*reach;
    for (let x = Math.floor(Math.min(p.x,endX)/CELL_SIZE); x <= Math.floor(Math.max(p.x,endX)/CELL_SIZE); x++) {
      for (let z = Math.floor(Math.min(p.z,endZ)/CELL_SIZE); z <= Math.floor(Math.max(p.z,endZ)/CELL_SIZE); z++) {
        const walls = this.grid.get(cellKey(x,z));
        if (!walls) continue;
        for (const { start, tx, tz, length, halfWidth, height } of walls) {
          if (start.y > p.y+8 || start.y+height < p.y-2) continue;
          const cross = dz*tx - dx*tz;
          if (Math.abs(cross) < 1e-5) continue;
          const ax = start.x-p.x, az = start.z-p.z;
          const distance = (az*tx-ax*tz)/cross;
          const along = (distance*dx-ax)*tx + (distance*dz-az)*tz;
          if (distance > 0 && along >= -.5 && along <= length+.5) {
            reach = Math.min(reach, Math.max(0,distance-(halfWidth+.42)/Math.abs(cross)));
          }
        }
      }
    }
    return reach;
  }

  public readonly findContact = (
    position: Vec3, forward: Vec3, previousX: number, previousZ: number,
    shape: readonly CollisionPart[] = GT_R_COLLISION_SHAPE, orientation?: Quat,
  ): CollisionContact | null => {
    const segments = this.grid.get(cellKey(Math.floor(position.x / CELL_SIZE), Math.floor(position.z / CELL_SIZE)));
    if (!segments) return null;
    const projected = projectCarShape(position,
      orientation ?? quatFromYawPitchRoll(Math.atan2(-forward.x, -forward.z), 0, 0), shape);
    const deltaX = position.x - previousX;
    const deltaZ = position.z - previousZ;
    const minX = projected.minX - Math.max(0, deltaX);
    const maxX = projected.maxX - Math.min(0, deltaX);
    const minZ = projected.minZ - Math.max(0, deltaZ);
    const maxZ = projected.maxZ - Math.min(0, deltaZ);
    let contact: CollisionContact | null = null;
    for (const segment of segments) {
      if (minX > segment.maxX || maxX < segment.minX || minZ > segment.maxZ || maxZ < segment.minZ) continue;
      const { start, tx, tz, length, height, halfWidth } = segment;
      const nx = -tz;
      const nz = tx;
      const halfLength = length * 0.5;
      for (const box of projected.boxes) {
        const localX = box.x - start.x;
        const localZ = box.z - start.z;
        const normal = nx * localX + nz * localZ;
        const previousNormal = normal - nx * deltaX - nz * deltaZ;
        const radius = supportRadius(box, nx, nz) + halfWidth;
        const crossed = normal * previousNormal < 0 && Math.abs(previousNormal) >= radius - 0.02;
        if (!crossed && Math.abs(normal) >= radius) continue;
        const time = crossed ? clamp((Math.abs(previousNormal) - radius) / Math.abs(previousNormal - normal), 0, 1) : 1;
        const sweepX = localX - deltaX * (1 - time) - tx * halfLength;
        const sweepZ = localZ - deltaZ * (1 - time) - tz * halfLength;
        const along = sweepX * tx + sweepZ * tz + halfLength;
        const alongRadius = supportRadius(box, tx, tz);
        if (along < -alongRadius || along > length + alongRadius) continue;
        const uDot = box.ux * tx + box.uz * tz;
        const vDot = box.ux * tz - box.uz * tx;
        // Test the car's axes as well as the wall's. A diagonal nose can clear
        // the end of a section even when it overlaps its track-aligned bounds.
        if (Math.abs(sweepX * box.ux + sweepZ * box.uz) >=
          box.halfX + Math.abs(uDot) * halfLength + Math.abs(vDot) * halfWidth + 1e-6 ||
          Math.abs(-sweepX * box.uz + sweepZ * box.ux) >=
          box.halfZ + Math.abs(vDot) * halfLength + Math.abs(uDot) * halfWidth + 1e-6) continue;
        const sign = (crossed ? previousNormal : normal) < 0 ? -1 : 1;
        const depth = radius - sign * normal;
        if (contact && contact.depth >= depth) continue;
        const face = along + sign * supportFaceOffset(box, -nx * sign, -nz * sign);
        const extent = supportFaceRadius(box, nx, nz);
        const hit = (clamp(face - extent, 0, length) + clamp(face + extent, 0, length)) * 0.5;
        const groundY = start.y + segment.slope * hit;
        if (box.minY > groundY + height || box.maxY < groundY - 0.10) continue;
        const bottom = Math.max(box.minY, groundY);
        const top = Math.min(box.maxY, groundY + height);
        contact = {
          depth, nx: nx * sign, nz: nz * sign, barrierMaterial: segment.material, regionA: box.region,
          x: start.x + tx * hit + nx * sign * halfWidth, z: start.z + tz * hit + nz * sign * halfWidth,
          y: bottom + (top - bottom) * box.contactHeightFraction,
        };
      }
    }
    return contact;
  };
}
