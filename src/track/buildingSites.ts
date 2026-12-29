import { Euler, Quaternion, Vector3 } from 'three';
import type { SceneryTransform } from '../studio/placement';
import type { TrackSpline } from './trackSpline';
import { TEAMS } from '../sim/grid';

type Point = { x: number; z: number };
export interface BuildingSite {
  id: string;
  name: string;
  outline: Point[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function rectangleOutline(width: number, depth: number, centerX = 0, centerZ = 0): Point[] {
  const w = width * 0.5, d = depth * 0.5;
  return [{ x: centerX - w, z: centerZ - d }, { x: centerX + w, z: centerZ - d },
    { x: centerX + w, z: centerZ + d }, { x: centerX - w, z: centerZ + d }];
}

export function buildingSite(id: string, name: string, outline: Point[], transform: SceneryTransform, height = 0): BuildingSite {
  const angle = Math.PI / 180;
  const rotation = new Quaternion().setFromEuler(new Euler((transform.pitch ?? 0) * angle, transform.yaw * angle,
    (transform.roll ?? 0) * angle, 'YXZ'));
  const origin = new Vector3();
  const layers = height && (transform.pitch || transform.roll) ? [0, height] : [0];
  const corners = layers.flatMap(y => outline.map(point => {
    const p = origin.set(point.x * (transform.scaleX ?? 1), y * (transform.scaleY ?? 1),
      point.z * (transform.scaleZ ?? 1)).applyQuaternion(rotation);
    return { x: transform.x + p.x, z: transform.z + p.z };
  }));
  const polygon = convexHull(corners);
  return { id, name, outline: polygon, minX: Math.min(...polygon.map(p => p.x)), maxX: Math.max(...polygon.map(p => p.x)),
    minZ: Math.min(...polygon.map(p => p.z)), maxZ: Math.max(...polygon.map(p => p.z)) };
}

function convexHull(points: Point[]): Point[] {
  points.sort((a, b) => a.x - b.x || a.z - b.z);
  const half = (sorted: Point[]) => {
    const result: Point[] = [];
    for (const c of sorted) {
      while (result.length >= 2) {
        const a = result[result.length - 2], b = result[result.length - 1];
        if ((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x) > 1e-9) break;
        result.pop();
      }
      result.push(c);
    }
    result.pop();
    return result;
  };
  return [...half(points), ...half(points.reverse())];
}

export function buildingsOverlap(a: BuildingSite, b: BuildingSite): boolean {
  const seam = 0.04;
  if (Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) <= seam ||
      Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ) <= seam) return false;
  for (const outline of [a.outline, b.outline]) for (const [i, p] of outline.entries()) {
    const q = outline[(i + 1) % outline.length];
    const dz = q.z - p.z, dx = q.x - p.x;
    const span = Math.hypot(dz, dx);
    if (span < 1e-6) continue;
    const project = (points: Point[]) => points.map(v => (v.x * dz - v.z * dx) / span);
    const first = project(a.outline), second = project(b.outline);
    if (Math.min(Math.max(...first), Math.max(...second)) - Math.max(Math.min(...first), Math.min(...second)) <= seam) {
      return false;
    }
  }
  return true;
}

export function buildingNear(site: BuildingSite, x: number, z: number, clearance = 0): boolean {
  if (x < site.minX - clearance || x > site.maxX + clearance || z < site.minZ - clearance || z > site.maxZ + clearance) return false;
  let inside = true;
  for (const [i, a] of site.outline.entries()) {
    const b = site.outline[(i + 1) % site.outline.length];
    const dx = b.x - a.x, dz = b.z - a.z;
    if (dx * (z - a.z) - dz * (x - a.x) < 0) inside = false;
    if (!clearance) continue;
    const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    if ((x - a.x - t * dx) ** 2 + (z - a.z - t * dz) ** 2 <= clearance ** 2) return true;
  }
  return inside;
}

export const garageFrontage = (track: TrackSpline, distance: number) => track.getPitApronWidth(distance) + 0.12;
export const pitGarageDepth = (track: TrackSpline) => track.pitLane.garageDepth ?? 9.5;

export function pitGarageBay(track: TrackSpline, index: number) {
  const halfBay = track.pitLane.boxes!.spacingM / 2;
  const s = track.getPitBoxDistance(index);
  const start = track.getPitStation(s - halfBay, track.pitSide * garageFrontage(track, s - halfBay))!;
  const end = track.getPitStation(s + halfBay, track.pitSide * garageFrontage(track, s + halfBay))!;
  const [a,b] = track.pitSide < 0 ? [end.position,start.position] : [start.position,end.position];
  const chord = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2;
  const depth = pitGarageDepth(track);
  const heading = Math.atan2(a.x - b.x, a.z - b.z);
  const yaw = heading * 180 / Math.PI;
  const pitch = Math.asin(Math.max(-1, Math.min(1, (b.y - a.y) / (chord || 1))));
  const height = track.pitLane.garageStyle === 'club' ? 5.4 : 8.8;
  // Leave a joint between modules and extra room for their outer corners on bends.
  const taper = (depth + 0.2) * Math.max(Math.abs(Math.sin(start.yaw - heading)), Math.abs(Math.sin(end.yaw - heading)));
  const length = Math.max(chord * 0.52, chord - 0.92 - 2 * taper - height * Math.abs(Math.sin(pitch)));
  const site = buildingSite(`pit:${index}`, 'Pit garages', rectangleOutline(depth + 2.24, length + 0.54, depth / 2 - 0.87),
    { x, z, yaw, pitch: pitch * 180 / Math.PI, lift: 0 }, height);
  return { a, b, length, depth, site };
}

export function pitBuildingSites(track?: TrackSpline): BuildingSite[] {
  return track?.pitLane.boxes && track.pitLength > 0 && track.pitLane.speedControl && track.pitLane.garageStyle !== 'open' ?
    TEAMS.map((_, index) => pitGarageBay(track, index).site) : [];
}
