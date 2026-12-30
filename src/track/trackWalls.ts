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
  if (!pit || Math.abs(position.y - pit.y) > 2.8) return false;
  // Clear the paved apron and garage frontage as well as the fast lane.
  // The same openings drive the rail mesh and the collision grid.
  const isApronSide = pitSide * pit.offset > 0;
  const width = isApronSide
    ? track.getPitApronWidth(pit.s) + track.getPitGarageDepth(pit.s)
    : track.getPitLaneHalfWidth(pit.s);
  return pit.distance < width + 1.50;
}

interface PitWallSection {
  center: Vec3;
  tangent: Vec3;
  length: number;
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
    const pitSide = pitLane.lateralOffset < 0 ? -1 : 1;
    const total = track.totalLength;
    const wrapFwd = (from: number, to: number) => ((to - from) % total + total) % total;
    const centerS = wall.centerS ?? 0;
    const wallStartS = ((centerS - wall.beforeFinish) % total + total) % total;
    const wallLenAuthored = wall.beforeFinish + wall.afterFinish;
    const wallEndS = (wallStartS + wallLenAuthored) % total;
    const span = pitDividerSpan(track);

    const wallPts: Vec3[] = [];
    const safeOffset = (s: number, targetShoulder: number): Vec3 => {
      const station = track.getInterpolatedAtS(s);
      const hw = station.sample.halfWidth;
      let off = targetShoulder;
      // Keep the separating pit wall strictly clear of the pit fast lane on entry/exit curves.
      const probe = track.getPitLocation(
        station.pos.x + station.right.x * pitSide * (hw + off),
        station.pos.z + station.right.z * pitSide * (hw + off),
      );
      if (probe && probe.distance < track.getPitLaneHalfWidth(probe.s) + 0.58) {
        const pitInner = track.getPitStation(probe.s, -pitSide * track.getPitLaneHalfWidth(probe.s));
        if (pitInner) {
          const innerOff = pitSide * ((pitInner.position.x - station.pos.x) * station.right.x
            + (pitInner.position.z - station.pos.z) * station.right.z) - hw;
          if (innerOff > 1.05) off = clamp(innerOff * 0.5, 0.55, targetShoulder);
        }
      }
      const signed = pitSide * (hw + off);
      return vec3(
        station.pos.x + station.right.x * signed,
        station.pos.y + signed * Math.sin(station.sample.bankingRad),
        station.pos.z + station.right.z * signed,
      );
    };

    if (span) {
      const signedFwd = (from: number, to: number) => {
        const d = wrapFwd(from, to);
        return d > total * 0.5 ? d - total : d;
      };
      const entryLead = signedFwd(span.entry.mainS, wallStartS);
      const exitTail = signedFwd(wallEndS, span.exit.mainS);
      const sampleSpan = (len: number, fromOff: number, toOff: number, originS: number, skipFirst: boolean) => {
        const steps = Math.max(1, Math.ceil(len / 2.5));
        for (let i = skipFirst ? 1 : 0; i <= steps; i++) {
          const t = i / steps;
          const off = fromOff + (toOff - fromOff) * smoothstep(0, 1, t);
          wallPts.push(safeOffset(originS + len * t, off));
        }
      };

      const trimmedStart = entryLead < 0 ? Math.min(wallLenAuthored, -entryLead) : 0;
      const trimmedEnd = exitTail < 0 ? Math.max(trimmedStart, wallLenAuthored + exitTail) : wallLenAuthored;
      wallPts.push(vec3(span.entry.wallAnchor.x, span.entry.wallAnchor.y, span.entry.wallAnchor.z));
      if (entryLead > 0.2 && entryLead < total * 0.35) {
        sampleSpan(entryLead, span.entry.shoulderOffset, wall.shoulderM, span.entry.mainS, true);
      }
      const midLen = Math.max(0, trimmedEnd - trimmedStart);
      if (midLen > 0.2) {
        const authoredSteps = Math.max(1, Math.ceil(midLen / 2.5));
        for (let i = 1; i <= authoredSteps; i++) {
          const d = trimmedStart + (midLen * i) / authoredSteps;
          wallPts.push(safeOffset(wallStartS + d, wall.shoulderM));
        }
      }
      if (exitTail > 0.2 && exitTail < total * 0.35) {
        sampleSpan(exitTail, wall.shoulderM, span.exit.shoulderOffset, wallEndS, true);
      }
      wallPts.push(vec3(span.exit.wallAnchor.x, span.exit.wallAnchor.y, span.exit.wallAnchor.z));
    } else {
      const count = Math.ceil(wallLenAuthored / 2.5);
      for (let i = 0; i <= count; i++) {
        wallPts.push(safeOffset(wallStartS + (wallLenAuthored * i) / count, wall.shoulderM));
      }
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
        length: length + 0.045,
      });
      this.addSegment(start, end, (PIT_WALL_WIDTH + 0.07) / 2, PIT_WALL_HEIGHT + 0.10);
    }
    // Wrap the outer shoulder on either side of the garages. A run ends
    // before the main road or another part of the lane crosses its path.
    if (!pitLane.retaining?.length && pitLane.garageRange && pitLane.speedControl) {
      const [front,back] = pitLane.garageRange;
      const [limitStart,limitEnd] = pitLane.speedControl;
      const ranges = pitLane.garageStyle === 'open' ? [[limitStart,limitEnd]] :
        [[Math.max(10,limitStart-35),front-1],[back+1,Math.min(track.pitLength-10,limitEnd+35)]];
      for (const [from,to] of ranges) {
        const steps = Math.ceil((to-from)/1.25);
        if (steps < 2) continue;
        let run: PitRetainingStation[] = [];
        for (let i=0; i<=steps; i++) {
          const s = from+(to-from)*i/steps;
          const station = track.getPitStation(s,pitSide*(track.getPitApronWidth(s)+1.85))!;
          const position = station.position;
          const g = track.queryGround(position.x,position.z);
          if (Math.abs(g.trackOffset) < g.trackHalfWidth+1 || track.getPitPavementEdge(position.x,position.z)<1.15) {
            run = [];
            continue;
          }
          const previous = run.at(-1);
          const right = vec3(Math.cos(station.yaw),0,-Math.sin(station.yaw));
          const height = 0.86 + 0.17*smoothstep(0,5,Math.min(s-from,to-s));
          if (previous) {
            if (run.length === 1) this.pitRetainingRuns.push(run);
            this.addSegment(previous.position,position,PIT_RETAINING_WIDTH/2,height);
          }
          run.push({position,right,height});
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
