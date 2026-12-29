import * as THREE from 'three';
import { finishPaint } from './circuitPaint';
import { clamp } from '../core/math';
import { clipConvexPolygon } from './pitMerges';
import type { TrackSpline } from './trackSpline';

export type LineKind = 'solid' | 'dashed' | 'double' | 'blend' | 'chevron';
export type LineColor = 'white' | 'yellow' | 'red' | 'blue';

export interface StudioLinePoint {
  x: number;
  z: number;
}

export interface StudioLine {
  id: string;
  points: StudioLinePoint[];
  kind: LineKind;
  color: LineColor;
  width: number;
  dash?: number;
  closed?: boolean;
  /** When enabled, pairs of points near the road auto-curve smoothly along the spline. */
  followTrack?: boolean;
}

export const LINE_COLORS: Record<LineColor, number> = {
  white: 0xeeeae0,
  yellow: 0xf4c430,
  red: 0xcf2f2b,
  blue: 0x2c6ec8,
};

/**
 * Expands a StudioLine's control points into smooth world XZ samples.
 * When `followTrack` is enabled and two adjacent control points lie near the road,
 * the span smoothly follows the spline's curvature while interpolating lateral offset.
 */
export function resolveLinePoints(track: TrackSpline, line: StudioLine): StudioLinePoint[] {
  const src = line.points;
  if (src.length < 2) return src.slice();
  const out: StudioLinePoint[] = [];
  const totalSpans = line.closed ? src.length : src.length - 1;
  const L = track.totalLength;

  for (let i = 0; i < totalSpans; i++) {
    const a = src[i];
    const b = src[(i + 1) % src.length];
    if (i === 0) out.push({ x: a.x, z: a.z });

    const chord = Math.hypot(b.x - a.x, b.z - a.z);
    if (line.followTrack !== false && line.kind !== 'chevron' && chord > 1.2) {
      const ga = track.queryGround(a.x, a.z, undefined, 0);
      const gb = track.queryGround(b.x, b.z, undefined, 0);
      const nearA = Math.abs(ga.trackOffset) <= ga.trackHalfWidth + 14;
      const nearB = Math.abs(gb.trackOffset) <= gb.trackHalfWidth + 14;
      let ds = gb.trackS - ga.trackS;
      if (ds > L * 0.5) ds -= L;
      if (ds < -L * 0.5) ds += L;
      if (nearA && nearB && Math.abs(ds) > 0.5 && Math.abs(ds) < Math.min(L * 0.45, Math.max(25, chord * 1.45))) {
        const steps = Math.max(2, Math.ceil(Math.abs(ds) / 1.25));
        for (let k = 1; k < steps; k++) {
          const t = k / steps;
          const s = ga.trackS + ds * t;
          const off = ga.trackOffset + (gb.trackOffset - ga.trackOffset) * t;
          const frame = track.getInterpolatedAtS(s);
          out.push({
            x: frame.pos.x + frame.right.x * off,
            z: frame.pos.z + frame.right.z * off,
          });
        }
        out.push({ x: b.x, z: b.z });
        continue;
      }
    }

    const segs = Math.max(1, Math.ceil(chord / 2.5));
    for (let k = 1; k <= segs; k++) {
      const t = k / segs;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
    }
  }
  return out;
}

function appendStrokeRibbon(
  track: TrackSpline,
  pts: readonly StudioLinePoint[],
  halfW: number,
  lateralShift: number,
  lift: number,
  out: number[],
): void {
  if (pts.length < 2) return;
  pts = pts.filter((p,i) => !i || Math.hypot(p.x-pts[i-1].x,p.z-pts[i-1].z)>1e-6);
  const n = pts.length;
  if (n < 2) return;
  const closed = n > 3 && Math.hypot(pts[0].x-pts[n-1].x,pts[0].z-pts[n-1].z)<1e-5;
  const leftPts: [number, number, number][] = [];
  const rightPts: [number, number, number][] = [];
  const normal = (a:StudioLinePoint, b:StudioLinePoint) => {
    const length = Math.hypot(b.x-a.x,b.z-a.z) || 1;
    return {x:(a.z-b.z)/length, z:(b.x-a.x)/length};
  };
  for (let i = 0; i < n; i++) {
    // Equal-distance miter even with unequal segment lengths. Reuse the
    // first join at the lap seam and limit spikes at reversing corners.
    const p = pts[i];
    const prev = pts[i-1] ?? (closed ? pts[n-2] : undefined);
    const next = pts[i+1] ?? (closed ? pts[1] : undefined);
    const a = prev ? normal(prev,p) : normal(p,next!);
    const b = next ? normal(p,next) : a;
    const dot = a.x*b.x + a.z*b.z;
    const scale = 1 / Math.max(0.25, 1+dot);
    const nx = dot < -0.98 ? b.x : (a.x+b.x)*scale;
    const nz = dot < -0.98 ? b.z : (a.z+b.z)*scale;
    const lx = pts[i].x + nx * (lateralShift - halfW);
    const lz = pts[i].z + nz * (lateralShift - halfW);
    const rx = pts[i].x + nx * (lateralShift + halfW);
    const rz = pts[i].z + nz * (lateralShift + halfW);
    const ly = track.queryVisualGround(lx, lz).groundY + lift;
    const ry = track.queryVisualGround(rx, rz).groundY + lift;
    leftPts.push([lx, ly, lz]);
    rightPts.push([rx, ry, rz]);
  }

  for (let i = 1; i < n; i++) {
    const a = leftPts[i - 1];
    const b = rightPts[i - 1];
    const c = rightPts[i];
    const d = leftPts[i];
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    if (ny >= 0) out.push(...a, ...b, ...c, ...a, ...c, ...d);
    else out.push(...a, ...c, ...b, ...a, ...d, ...c);
  }
}

function appendDashedRibbon(
  track: TrackSpline,
  pts: readonly StudioLinePoint[],
  halfW: number,
  dashLen: number,
  lift: number,
  out: number[],
): void {
  if (pts.length < 2) return;
  const dists: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    dists.push(dists[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  }
  const total = dists[dists.length - 1];
  const period = Math.max(0.8, dashLen * 2);
  const sampleAt = (s: number): StudioLinePoint => {
    const c = clamp(s, 0, total);
    let lo = 0, hi = dists.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (dists[mid] <= c) lo = mid;
      else hi = mid;
    }
    const span = dists[hi] - dists[lo];
    const t = span > 1e-6 ? (c - dists[lo]) / span : 0;
    return {
      x: pts[lo].x + (pts[hi].x - pts[lo].x) * t,
      z: pts[lo].z + (pts[hi].z - pts[lo].z) * t,
    };
  };
  for (let s = 0; s < total - 0.1; s += period) {
    const end = Math.min(total, s + dashLen);
    if (end - s < 0.15) continue;
    const sub: StudioLinePoint[] = [sampleAt(s)];
    const steps = Math.max(1, Math.ceil((end - s) / 1.5));
    for (let k = 1; k <= steps; k++) sub.push(sampleAt(s + (end - s) * k / steps));
    appendStrokeRibbon(track, sub, halfW, 0, lift, out);
  }
}

function appendChevronPolygon(
  track: TrackSpline,
  line: StudioLine,
  lift: number,
  out: number[],
): void {
  const poly: [number, number][] = line.points.map(p => [p.x, p.z]);
  if (poly.length < 3) return;
  // Local orthonormal frame aligned to the longest edge or first edge (p0 -> p1).
  let ax = poly[1][0] - poly[0][0];
  let az = poly[1][1] - poly[0][1];
  const len = Math.hypot(ax, az) || 1;
  ax /= len;
  az /= len;
  const vx = -az;
  const vz = ax;
  const ox = poly[0][0];
  const oz = poly[0][1];
  const toLocal = (p: [number, number]): [number, number] => [(p[0] - ox) * ax + (p[1] - oz) * az, (p[0] - ox) * vx + (p[1] - oz) * vz];
  const toWorld = (u: number, v: number): [number, number, number] => {
    const x = ox + u * ax + v * vx;
    const z = oz + u * az + v * vz;
    return [x, track.queryVisualGround(x, z).groundY + lift, z];
  };
  const clip = poly.map(toLocal);
  const us = clip.map(p => p[0]);
  const vs = clip.map(p => p[1]);
  const uMin = Math.min(...us), uMax = Math.max(...us);
  const vMin = Math.min(...vs), vMax = Math.max(...vs);
  const stripeW = clamp(line.width, 0.14, 1.5);
  const spacing = clamp(line.dash ?? Math.max(stripeW * 3.2, 1.4), stripeW + 0.3, 8);
  const slant = (vMax - vMin) * 0.85;
  for (let u = uMin - slant - stripeW; u < uMax + slant + stripeW; u += spacing) {
    const bar: [number, number][] = [
      [u, vMin - 0.5],
      [u + slant, vMax + 0.5],
      [u + slant + stripeW, vMax + 0.5],
      [u + stripeW, vMin - 0.5],
    ];
    const clipped = clipConvexPolygon(bar, clip);
    if (clipped.length < 3) continue;
    const world = clipped.map(p => toWorld(p[0], p[1]));
    for (let k = 1; k + 1 < world.length; k++) {
      const a = world[0], b = world[k], c = world[k + 1];
      const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
      if (ny >= 0) out.push(...a, ...b, ...c);
      else out.push(...a, ...c, ...b);
    }
  }
  // Crisp thin outline around the polygon perimeter.
  appendStrokeRibbon(track, [...line.points, line.points[0]], 0.08, 0, lift, out);
}

/**
 * Builds crisp, non-flickering polygonOffset meshes for all user-authored
 * paint lines, pit blend lines, dashed stripes, and custom chevron hatch zones.
 */
export function buildCustomLines(
  track: TrackSpline,
  lines: readonly StudioLine[] | undefined,
  preview = false,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Custom track paint lines';
  if (!lines?.length) return group;

  const lift = preview ? 0.020 : 0.015;
  const buckets = new Map<LineColor, number[]>();
  const getBuf = (color: LineColor) => {
    let arr = buckets.get(color);
    if (!arr) buckets.set(color, arr = []);
    return arr;
  };

  for (const line of lines) {
    if (line.points.length < 2) continue;
    const out = getBuf(line.color);
    const halfW = clamp(line.width, 0.06, 1.2) * 0.5;
    if (line.kind === 'chevron') {
      appendChevronPolygon(track, line, lift, out);
      continue;
    }
    const resolved = resolveLinePoints(track, line);
    if (line.kind === 'dashed') {
      appendDashedRibbon(track, resolved, halfW, clamp(line.dash ?? 3.0, 0.4, 20), lift, out);
    } else if (line.kind === 'double') {
      const gap = Math.max(halfW * 2.2, 0.22);
      appendStrokeRibbon(track, resolved, halfW, -gap * 0.5, lift, out);
      appendStrokeRibbon(track, resolved, halfW, gap * 0.5, lift, out);
    } else {
      appendStrokeRibbon(track, resolved, halfW, 0, lift, out);
    }
  }

  for (const [color, verts] of buckets) {
    if (!verts.length) continue;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
    const mat = new THREE.MeshStandardMaterial({
      color: LINE_COLORS[color],
      roughness: 0.72,
      metalness: 0.0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    finishPaint(mat);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = `Custom paint · ${color}`;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
