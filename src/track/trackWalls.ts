import { clamp, quatFromYawPitchRoll, smoothstep, vec3 } from '../core/math';
import type { Quat, Vec3 } from '../core/types';
import {
  GT_R_COLLISION_SHAPE, projectCarShape, supportFaceOffset, supportFaceRadius, supportRadius,
  type CollisionContact, type CollisionPart,
} from '../physics/carCollision';
import type { TrackSamplePoint, TrackSpline } from './trackSpline';
import type { CircuitWall } from './circuitSurface';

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
  const { wall, apron, garageBarrierOffset } = track.pitLane;
  if (garageBarrierOffset) return side > 0 && track.isInMappedPitCorridor(position.x, position.z);
  const garageFrontage = side > 0 && !garageBarrierOffset && apron && wall &&
    (trackS >= track.totalLength - wall.beforeFinish || trackS <= wall.afterFinish);
  if (garageFrontage) return true;
  const pit = track.getPitLocation(position.x, position.z);
  if (!pit || Math.abs(position.y - pit.y) > 2.8) return false;
  // Clear the paved apron and garage frontage as well as the fast lane.
  // The same openings drive the rail mesh and the collision grid.
  const width = pit.offset > 0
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
    const wallLength = wall.beforeFinish + wall.afterFinish;
    const count = Math.ceil(wallLength / 5);
    const spacing = wallLength / count;
    const edge = (distance: number) => {
      const station = track.getInterpolatedAtS(distance - wall.beforeFinish);
      const offset = station.sample.halfWidth + wall.shoulderM;
      return vec3(station.pos.x + station.right.x * offset,
        station.pos.y + offset * Math.sin(station.sample.bankingRad),
        station.pos.z + station.right.z * offset);
    };
    let start = edge(0);
    for (let i = 1; i <= count; i++) {
      const end = edge(i * spacing);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const dz = end.z - start.z;
      const length = Math.hypot(dx, dy, dz);
      this.pitWallSections.push({
        center: vec3((start.x + end.x) * 0.5, (start.y + end.y) * 0.5 + PIT_WALL_HEIGHT / 2,
          (start.z + end.z) * 0.5),
        tangent: vec3(dx / length, dy / length, dz / length),
        length: length - 0.035,
      });
      this.addSegment(start, end, (PIT_WALL_WIDTH + 0.07) / 2, PIT_WALL_HEIGHT + 0.10);
      start = end;
    }
    for (const [from, to, height] of pitLane.retaining ?? []) {
      const run: PitRetainingStation[] = [];
      const steps = Math.ceil((to - from) / 1.15);
      for (let i = 0; i <= steps; i++) {
        const distance = from + (to - from) * i / steps;
        const width = track.getPitApronWidth(distance);
        const station = track.getPitStation(distance, width + 4.1)!;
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
