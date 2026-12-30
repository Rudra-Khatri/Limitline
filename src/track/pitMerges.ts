import * as THREE from 'three';
import { clamp, smoothstep } from '../core/math';
import type { Vec3 } from '../core/types';
import { scans } from '../graphics/realSurfaces';
import { getCircuitProfile } from './circuitProfiles';
import { TRACK_SURFACE_LIFTS, type TrackSpline } from './trackSpline';

export interface MergeSection {
  left: Vec3;       // exact main-track outer edge (zero overlap into racing asphalt)
  right: Vec3;      // exact pit-lane inner edge (zero overlap into pit asphalt)
  station: number;  // pit-lane arc station (m)
  gap: number;      // horizontal clearance between mainEdge and pitEdge (m)
  zone: 'entry' | 'exit';
  pitSide: -1 | 1;
  mainS: number;
}

export interface DividerEndpoint {
  station: number;
  mainS: number;
  gap: number;
  center: Vec3;     // exact center of the yellow/black crash attenuator
  wallAnchor: Vec3; // exact rear frame point where concrete pit wall + debris fence plug in
  yaw: number;
  length: number;
  width: number;
  shoulderOffset: number; // lateral distance from main-track outer edge (positive toward pit lane)
}

export interface PitDividerSpan {
  entry: DividerEndpoint;
  exit: DividerEndpoint;
  pitSide: -1 | 1;
}

const mergeCache = new WeakMap<TrackSpline, MergeSection[][]>();
const mergeBoxCache = new WeakMap<TrackSpline, { minX: number; maxX: number; minZ: number; maxZ: number; rows: MergeSection[] }[]>();
const MAX_GORE_GAP = 4.55;
const GORE_KERB_START_GAP = 0.62;
const BORDER_LINE_W = 0.16;
const ATTEN_MIN_GAP = 1.55;

type Pt2 = [number, number];

/** Sutherland–Hodgman polygon clipper against half-plane (p - a) x (b - a) <= 0 (left side of directed edge a->b). */
function clipPolygonHalfPlane(poly: Pt2[], ax: number, ay: number, bx: number, by: number): Pt2[] {
  if (!poly.length) return poly;
  const ex = bx - ax;
  const ey = by - ay;
  // Signed side: >= 0 keeps points on the CCW interior side of edge a->b.
  const side = (p: Pt2) => ex * (p[1] - ay) - ey * (p[0] - ax);
  const out: Pt2[] = [];
  let prev = poly[poly.length - 1];
  let prevS = side(prev);
  for (const curr of poly) {
    const currS = side(curr);
    if (currS >= -1e-7) {
      if (prevS < -1e-7) {
        const t = prevS / (prevS - currS);
        out.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t]);
      }
      out.push(curr);
    } else if (prevS >= -1e-7) {
      const t = prevS / (prevS - currS);
      out.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t]);
    }
    prev = curr;
    prevS = currS;
  }
  return out;
}

/** Ensures a 2D polygon is CCW wound (positive signed area). */
function ensureCCW(poly: Pt2[]): Pt2[] {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area < 0 ? poly.slice().reverse() : poly;
}

/** Clips a convex quad (or polygon) against a CCW convex polygon. */
export function clipConvexPolygon(subject: Pt2[], clipPoly: Pt2[]): Pt2[] {
  const clip = ensureCCW(clipPoly);
  let out = subject.slice();
  for (let i = 0; i < clip.length && out.length >= 3; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    out = clipPolygonHalfPlane(out, a[0], a[1], b[0], b[1]);
  }
  return out;
}

function sampleMergeAt(track: TrackSpline, station: number, zone: 'entry' | 'exit', pitSide: -1 | 1): MergeSection | null {
  const pitHalf = track.getPitLaneHalfWidth(station);
  const pitStation = track.getPitStation(station, -pitSide * pitHalf);
  if (!pitStation) return null;
  const pitPos = pitStation.position;
  const ground = track.queryGround(pitPos.x, pitPos.z, undefined, 0);
  const signedGap = pitSide * ground.trackOffset - ground.trackHalfWidth;
  const { pos, right, sample } = track.getInterpolatedAtS(ground.trackS);
  const mainOff = pitSide * ground.trackHalfWidth;
  const bankSin = Math.sin(sample.bankingRad);
  const mainEdge: Vec3 = {
    x: pos.x + mainOff * right.x,
    y: pos.y + mainOff * bankSin,
    z: pos.z + mainOff * right.z,
  };
  const pitEdge: Vec3 = {
    x: pitPos.x,
    y: ground.groundY,
    z: pitPos.z,
  };
  return {
    left: mainEdge,
    right: pitEdge,
    station,
    gap: signedGap,
    zone,
    pitSide,
    mainS: ground.trackS,
  };
}

/** Binary-searches the exact pit station where the pit inner edge crosses `gap === 0`. */
function findZeroGapStation(
  track: TrackSpline,
  sNeg: number,
  sPos: number,
  zone: 'entry' | 'exit',
  pitSide: -1 | 1,
): MergeSection | null {
  let lo = sNeg;
  let hi = sPos;
  for (let iter = 0; iter < 12; iter++) {
    const mid = (lo + hi) * 0.5;
    const probe = sampleMergeAt(track, mid, zone, pitSide);
    if (!probe) break;
    if (probe.gap < 0) lo = mid;
    else hi = mid;
  }
  const exact = sampleMergeAt(track, hi, zone, pitSide);
  if (!exact) return null;
  exact.gap = Math.max(0, exact.gap);
  return exact;
}

/**
 * Finds the contiguous entry split (diverging) and exit merge (converging)
 * V-zones between the main track outer edge and the pit lane inner edge.
 * Starts/ends cleanly at the exact interpolated `gap = 0` apex point so zero
 * grass triangle can ever appear at the splitter tip.
 */
export function pitMergeSections(track: TrackSpline): MergeSection[][] {
  if (!track.pitLane.path || track.pitLane.path.length < 2 || track.pitLength <= 0) return [];
  const cached = mergeCache.get(track);
  if (cached) return cached;

  const pitSide: -1 | 1 = track.pitLane.lateralOffset < 0 ? -1 : 1;
  const speedControl = track.pitLane.speedControl;
  const entryEnd = speedControl ? speedControl[0] : track.pitLength * 0.45;
  const exitStart = speedControl ? speedControl[1] : track.pitLength * 0.55;

  const step = 0.55;
  const count = Math.ceil(track.pitLength / step);
  const entryRuns: MergeSection[][] = [];
  const exitRuns: MergeSection[][] = [];
  let activeRun: MergeSection[] = [];
  let activeZone: 'entry' | 'exit' | null = null;
  let prevSample: MergeSection | null = null;

  const flush = (nextSample: MergeSection | null) => {
    if (activeRun.length >= 3 && activeZone) {
      // Snap the exit end right down to gap === 0 so no grass sliver remains at the merge point.
      if (nextSample && nextSample.gap < 0 && activeRun.at(-1)!.gap > 0.01) {
        const apex = findZeroGapStation(track, nextSample.station, activeRun.at(-1)!.station, activeZone, pitSide);
        if (apex) {
          apex.left = { ...apex.left };
          apex.right = { ...apex.left };
          apex.gap = 0;
          activeRun.push(apex);
        }
      }
      (activeZone === 'entry' ? entryRuns : exitRuns).push(activeRun);
    }
    activeRun = [];
    activeZone = null;
  };

  for (let i = 0; i <= count; i++) {
    const station = (i * track.pitLength) / count;
    const zone: 'entry' | 'exit' | null =
      station <= entryEnd ? 'entry' : station >= exitStart ? 'exit' : null;
    if (!zone) {
      flush(null);
      prevSample = null;
      continue;
    }

    const row = sampleMergeAt(track, station, zone, pitSide);
    if (!row || row.gap < 0.0 || row.gap > MAX_GORE_GAP) {
      flush(row);
      prevSample = row;
      continue;
    }

    // Guard against twisted / backwards cross-sections on tight curvature.
    if (activeRun.length > 0 && activeZone === zone) {
      const prev = activeRun[activeRun.length - 1];
      const fMainX = row.left.x - prev.left.x;
      const fMainZ = row.left.z - prev.left.z;
      const fPitX = row.right.x - prev.right.x;
      const fPitZ = row.right.z - prev.right.z;
      if (fMainX * fPitX + fMainZ * fPitZ < -0.05) {
        flush(row);
        prevSample = row;
        continue;
      }
    }

    if (activeZone !== zone) {
      flush(row);
      activeZone = zone;
      // Snap entry start right back to the exact gap === 0 apex vertex.
      if (prevSample && prevSample.zone === zone && prevSample.gap < 0 && row.gap > 0.01) {
        const apex = findZeroGapStation(track, prevSample.station, row.station, zone, pitSide);
        if (apex) {
          apex.right = { ...apex.left };
          apex.gap = 0;
          activeRun.push(apex);
        }
      }
    }
    row.gap = Math.hypot(row.right.x - row.left.x, row.right.z - row.left.z);
    activeRun.push(row);
    prevSample = row;
  }
  flush(null);

  const choose = (runs: MergeSection[][], preferEnd: 'start' | 'end'): MergeSection[] | undefined => {
    if (!runs.length) return undefined;
    const ranked = runs
      .map(run => {
        const maxGap = Math.max(...run.map(r => r.gap));
        const minGap = Math.min(...run.map(r => r.gap));
        const spans = maxGap - minGap;
        const posScore = preferEnd === 'start' ? -run[0].station * 0.001 : run.at(-1)!.station * 0.001;
        return { run, score: spans * 4 + (minGap < 0.8 ? 5 : 0) + run.length * 0.02 + posScore, maxGap };
      })
      .filter(item => item.maxGap >= 0.45)
      .sort((a, b) => b.score - a.score);
    return ranked[0]?.run;
  };

  const result: MergeSection[][] = [];
  const entry = choose(entryRuns, 'start');
  const exit = choose(exitRuns, 'end');
  if (entry) result.push(entry);
  if (exit) result.push(exit);
  mergeCache.set(track, result);
  return result;
}

function interpolateRow(run: MergeSection[], targetS: number): MergeSection {
  if (targetS <= run[0].station) return run[0];
  const last = run[run.length - 1];
  if (targetS >= last.station) return last;
  let lo = 0;
  let hi = run.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (run[mid].station <= targetS) lo = mid;
    else hi = mid;
  }
  const a = run[lo];
  const b = run[hi];
  const span = b.station - a.station;
  const t = span > 1e-6 ? clamp((targetS - a.station) / span, 0, 1) : 0;
  return {
    left: {
      x: THREE.MathUtils.lerp(a.left.x, b.left.x, t),
      y: THREE.MathUtils.lerp(a.left.y, b.left.y, t),
      z: THREE.MathUtils.lerp(a.left.z, b.left.z, t),
    },
    right: {
      x: THREE.MathUtils.lerp(a.right.x, b.right.x, t),
      y: THREE.MathUtils.lerp(a.right.y, b.right.y, t),
      z: THREE.MathUtils.lerp(a.right.z, b.right.z, t),
    },
    station: targetS,
    gap: THREE.MathUtils.lerp(a.gap, b.gap, t),
    zone: a.zone,
    pitSide: a.pitSide,
    mainS: THREE.MathUtils.lerp(a.mainS, b.mainS, t),
  };
}

function computeEndpoint(run: MergeSection[], isEntry: boolean): DividerEndpoint | null {
  const goreRows = run.filter(row => row.gap >= GORE_KERB_START_GAP);
  if (goreRows.length < 3) return null;
  const maxGap = Math.max(...goreRows.map(r => r.gap));
  if (maxGap < 1.05) return null;
  const ordered = isEntry ? goreRows : goreRows.slice().reverse();
  const tipRow = ordered[0];
  const baseRow = ordered[ordered.length - 1];
  const islandLength = Math.abs(baseRow.station - tipRow.station);
  if (islandLength < 3.0) return null;
  const tipCandidate = ordered.find(row => row.gap >= 0.92) ?? ordered.find(row => row.gap >= 0.62) ?? tipRow;
  const attenRow = ordered
    .slice()
    .reverse()
    .find(row => row.gap >= ATTEN_MIN_GAP && Math.abs(row.station - tipCandidate.station) >= 3.0);
  if (!attenRow) return null;

  const baseLift = TRACK_SURFACE_LIFTS.asphalt;
  const centerArr = pointOnRow(attenRow, 0.5, baseLift);
  const aheadRow = interpolateRow(
    goreRows,
    clamp(attenRow.station + (isEntry ? -1.4 : 1.4), goreRows[0].station, goreRows.at(-1)!.station),
  );
  const aheadArr = pointOnRow(aheadRow, 0.5, baseLift);
  const dx = aheadArr[0] - centerArr[0];
  const dz = aheadArr[2] - centerArr[2];
  const dLen = Math.hypot(dx, dz) || 1;
  const yaw = Math.atan2(-dx, -dz);
  const length = clamp(Math.min(2.6, islandLength * 0.28), 1.4, 2.8);
  // Concrete pit wall + debris fence plugs squarely into the flat steel back of the crash cushion.
  const backOffset = length * 0.45 + 0.02;
  const bx = -(dx / dLen);
  const bz = -(dz / dLen);
  return {
    station: attenRow.station,
    mainS: attenRow.mainS,
    gap: attenRow.gap,
    center: { x: centerArr[0], y: centerArr[1], z: centerArr[2] },
    wallAnchor: { x: centerArr[0] + bx * backOffset, y: centerArr[1], z: centerArr[2] + bz * backOffset },
    yaw,
    length,
    width: attenRow.gap,
    shoulderOffset: Math.max(0.55, attenRow.gap * 0.5),
  };
}

/**
 * Returns the exact shared entry & exit crash-attenuator endpoints so the
 * concrete pit wall + FIA debris fence plugs seamlessly into both cushions.
 */
export function pitDividerSpan(track: TrackSpline): PitDividerSpan | null {
  const runs = pitMergeSections(track);
  const entryRun = runs.find(r => r[0]?.zone === 'entry');
  const exitRun = runs.find(r => r[0]?.zone === 'exit');
  if (!entryRun || !exitRun) return null;
  const entry = computeEndpoint(entryRun, true);
  const exit = computeEndpoint(exitRun, false);
  if (!entry || !exit) return null;
  return { entry, exit, pitSide: entryRun[0].pitSide };
}

/**
 * Signed horizontal distance from (x, z) to the pit entry/exit V-gore merge island.
 * Negative inside the dark merge apron between main-track edge and pit-lane inner edge;
 * used to clip GP runoff, grass shells, and concrete pit shoulders cleanly out of the gore.
 */
export function pitMergeClearance(track: TrackSpline, x: number, z: number): number {
  const runs = pitMergeSections(track);
  if (!runs.length) return Infinity;
  let boxes = mergeBoxCache.get(track);
  if (!boxes) {
    boxes = runs.map(rows => {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const r of rows) {
        minX = Math.min(minX, r.left.x, r.right.x);
        maxX = Math.max(maxX, r.left.x, r.right.x);
        minZ = Math.min(minZ, r.left.z, r.right.z);
        maxZ = Math.max(maxZ, r.left.z, r.right.z);
      }
      return { minX: minX - 4, maxX: maxX + 4, minZ: minZ - 4, maxZ: maxZ + 4, rows };
    });
    mergeBoxCache.set(track, boxes);
  }
  let best = Infinity;
  for (const b of boxes) {
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
    const rows = b.rows;
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1];
      const c = rows[i];
      const ax = (a.left.x + a.right.x) * 0.5;
      const az = (a.left.z + a.right.z) * 0.5;
      const cx = (c.left.x + c.right.x) * 0.5;
      const cz = (c.left.z + c.right.z) * 0.5;
      const tx = cx - ax;
      const tz = cz - az;
      const segLen2 = tx * tx + tz * tz;
      const t = segLen2 > 1e-6 ? clamp(((x - ax) * tx + (z - az) * tz) / segLen2, 0, 1) : 0;
      const lx = a.left.x + (c.left.x - a.left.x) * t;
      const lz = a.left.z + (c.left.z - a.left.z) * t;
      const rx = a.right.x + (c.right.x - a.right.x) * t;
      const rz = a.right.z + (c.right.z - a.right.z) * t;
      const wx = rx - lx;
      const wz = rz - lz;
      const wLen = Math.hypot(wx, wz);
      if (wLen < 1e-4) {
        best = Math.min(best, Math.hypot(x - lx, z - lz));
        continue;
      }
      const proj = ((x - lx) * wx + (z - lz) * wz) / wLen;
      const acrossDist = proj < 0 ? -proj : proj > wLen ? proj - wLen : -Math.min(proj, wLen - proj);
      const alongDist = Math.abs((x - lx) * (-wz / wLen) + (z - lz) * (wx / wLen));
      const halfSeg = Math.sqrt(segLen2) * 0.5;
      const signed = acrossDist <= 0 && alongDist <= halfSeg + 0.35
        ? Math.max(acrossDist, alongDist - (halfSeg + 0.35))
        : Math.hypot(Math.max(0, acrossDist), Math.max(0, alongDist - (halfSeg + 0.35)));
      if (signed < best) best = signed;
    }
  }
  return best;
}

function pointOnRow(row: MergeSection, t: number, lift: number): [number, number, number] {
  return [
    THREE.MathUtils.lerp(row.left.x, row.right.x, t),
    THREE.MathUtils.lerp(row.left.y, row.right.y, t) + lift,
    THREE.MathUtils.lerp(row.left.z, row.right.z, t),
  ];
}

// Emits an upward (+Y) CCW quad regardless of pit side or entry/exit direction.
function pushUpQuad(
  out: number[],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  colors?: number[],
  cA?: [number, number, number],
  cB?: [number, number, number],
  cC?: [number, number, number],
  cD?: [number, number, number],
): void {
  // The apex row has coincident corners. Only one of the two triangles
  // collapses there, so test winding and degeneracy independently.
  type Vertex = typeof a;
  function triangle(p: Vertex, q: Vertex, r: Vertex, cp?: Vertex, cq?: Vertex, cr?: Vertex) {
    const ny = (q[2]-p[2])*(r[0]-p[0]) - (q[0]-p[0])*(r[2]-p[2]);
    if (Math.abs(ny) < 1e-9) return;
    if (ny > 0) out.push(...p, ...q, ...r);
    else out.push(...p, ...r, ...q);
    if (colors && cp && cq && cr) {
      if (ny > 0) colors.push(...cp, ...cq, ...cr);
      else colors.push(...cp, ...cr, ...cq);
    }
  }
  triangle(a,b,c,cA,cB,cC);
  triangle(a,c,d,cA,cC,cD);
}

function makeHazardChevronTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f2be1a';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#181a1d';
  for (let x = -128; x < 384; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 32, 0);
    ctx.lineTo(x + 64, 64);
    ctx.lineTo(x + 32, 128);
    ctx.lineTo(x, 128);
    ctx.lineTo(x + 32, 64);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Builds a clean, non-ConeGeometry pit-entry/exit flexible bollard.
 */
function buildGoreBollard(isEntry: boolean): THREE.Group {
  const bollard = new THREE.Group();
  bollard.name = isEntry ? 'Pit entry bollard' : 'Pit exit bollard';

  const baseMat = new THREE.MeshStandardMaterial({ color: 0x1c2024, roughness: 0.9, metalness: 0.05 });
  const bodyMat = new THREE.MeshStandardMaterial({ color: isEntry ? 0xe64d1f : 0xf0ede6, roughness: 0.42, metalness: 0.0 });
  const bandMat = new THREE.MeshStandardMaterial({ color: 0xf4f4ef, roughness: 0.25, metalness: 0.1 });
  const capMat = new THREE.MeshStandardMaterial({ color: isEntry ? 0xf59e0b : 0x38bdf8, roughness: 0.35, metalness: 0.05 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 0.08, 12), baseMat);
  base.position.y = 0.03;
  base.castShadow = base.receiveShadow = true;
  bollard.add(base);

  const postH = isEntry ? 0.86 : 0.70;
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.10, postH, 12), bodyMat);
  post.position.y = 0.07 + postH * 0.5;
  post.castShadow = post.receiveShadow = true;
  bollard.add(post);

  for (const frac of [0.32, 0.62, 0.85]) {
    const r = THREE.MathUtils.lerp(0.102, 0.077, frac);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(r, r + 0.003, 0.085, 12), bandMat);
    band.position.y = 0.07 + postH * frac;
    bollard.add(band);
  }

  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.076, 12, 8), capMat);
  dome.scale.y = 0.7;
  dome.position.y = 0.07 + postH;
  bollard.add(dome);

  if (isEntry) {
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.05, 12),
      new THREE.MeshStandardMaterial({ color: 0x0b5cab, roughness: 0.38, metalness: 0.05 }));
    collar.position.y = 0.07 + postH * 0.73;
    bollard.add(collar);
  }
  return bollard;
}

/**
 * Builds a grounded FIA-grade yellow/black impact attenuator crash cushion.
 */
function buildImpactAttenuator(width: number, length: number, hazardTex: THREE.CanvasTexture | null): THREE.Group {
  const unit = new THREE.Group();
  unit.name = 'Pit gore impact attenuator';

  const bodyW = clamp(width * 0.72, 0.68, 1.38);
  const bodyL = clamp(length, 1.4, 2.8);
  const bodyH = 0.86;
  const sideMat = new THREE.MeshStandardMaterial({
    color: hazardTex ? 0xffffff : 0xf2be1a,
    map: hazardTex,
    roughness: 0.56,
    metalness: 0.1,
  });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x2a2f35, roughness: 0.68, metalness: 0.5 });
  const cushionMat = new THREE.MeshStandardMaterial({ color: 0xf2be1a, roughness: 0.58, metalness: 0.05 });

  const skid = new THREE.Mesh(new THREE.BoxGeometry(bodyW + 0.08, 0.08, bodyL + 0.16), frameMat);
  skid.position.y = 0.03;
  skid.castShadow = skid.receiveShadow = true;
  unit.add(skid);

  const rearL = bodyL * 0.48;
  const rear = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, rearL), frameMat);
  rear.position.set(0, 0.07 + bodyH * 0.5, rearL * 0.45);
  rear.castShadow = rear.receiveShadow = true;
  unit.add(rear);

  const midL = bodyL * 0.36;
  const midW = bodyW * 0.82;
  const mid = new THREE.Mesh(new THREE.BoxGeometry(midW, bodyH * 0.94, midL), sideMat);
  mid.position.set(0, 0.07 + bodyH * 0.47, -bodyL * 0.12);
  mid.castShadow = mid.receiveShadow = true;
  unit.add(mid);

  const noseR = Math.min(midW * 0.42, 0.34);
  const nose = new THREE.Mesh(new THREE.CylinderGeometry(noseR, noseR * 1.04, bodyH * 0.92, 14), cushionMat);
  nose.position.set(0, 0.07 + bodyH * 0.46, -bodyL * 0.34);
  nose.castShadow = nose.receiveShadow = true;
  unit.add(nose);

  const plate = new THREE.Mesh(new THREE.BoxGeometry(midW * 0.94, bodyH * 0.82, 0.06), sideMat);
  plate.position.set(0, 0.07 + bodyH * 0.48, -bodyL * 0.34 - noseR * 0.82);
  unit.add(plate);

  return unit;
}

/**
 * Generates seamless pit-junction geometry for BOTH pre-built and community tracks:
 *   Child 0: `Pit merge asphalt aprons` — stitched apron from exact `gap = 0` apex point
 *   Child 1: `Pit gore splitter islands` — tapered double-sided 3D beveled kerbs,
 *              uniform-width Sutherland–Hodgman clipped parallel diagonal chevrons,
 *              pit-entry/exit bollard (with chevron keep-out zone), and impact attenuator
 *   Child 2: `Pit merge blend lines` — white infill at the apex
 */
export function buildPitMergePaint(track: TrackSpline, preview = false, venueId?: string): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Paved pit merge tapers';

  const apronPos: number[] = [];
  const blendPos: number[] = [];
  const kerbPos: number[] = [];
  const kerbCols: number[] = [];
  const chevronPos: number[] = [];

  const profile = getCircuitProfile(venueId);
  const primaryColor = new THREE.Color(profile.kerbs.primary);
  const secondaryColor = new THREE.Color(profile.kerbs.secondary);

  const goreIslands = new THREE.Group();
  goreIslands.name = 'Pit gore splitter islands';

  const baseLift = TRACK_SURFACE_LIFTS.asphalt;
  const paintLift = baseLift + 0.011;
  const chevronLift = baseLift + 0.012;
  const hazardTex = makeHazardChevronTexture();

  const isClearOfBothRoads = (x: number, z: number, pad = 0.08): boolean => {
    const g = track.queryGround(x, z, undefined, 0);
    if (Math.abs(g.trackOffset) < g.trackHalfWidth + pad) return false;
    const pit = track.getPitLocation(x, z);
    if (pit && pit.distance < track.getPitLaneHalfWidth(pit.s) + pad) return false;
    return true;
  };

  for (const run of pitMergeSections(track)) {
    const isEntry = run[0].zone === 'entry';
    // 1. Seamless stitched asphalt apron starting from exact gap = 0 apex point.
    // Tuck 0.08 m laterally beneath the main/pit edge lines so zero green sliver can ever appear.
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1];
      const b = run[i];
      const tuckRow = (row: MergeSection): [Pt2, Pt2] => {
        const dx = row.right.x - row.left.x;
        const dz = row.right.z - row.left.z;
        const len = Math.hypot(dx, dz);
        if (len < 1e-4) return [[row.left.x, row.left.z], [row.right.x, row.right.z]];
        const ux = dx / len, uz = dz / len;
        return [
          [row.left.x - ux * 0.08, row.left.z - uz * 0.08],
          [row.right.x + ux * 0.08, row.right.z + uz * 0.08],
        ];
      };
      const [aL, aR] = tuckRow(a);
      const [bL, bR] = tuckRow(b);
      pushUpQuad(
        apronPos,
        [aL[0], a.left.y + baseLift, aL[1]],
        [aR[0], a.right.y + baseLift, aR[1]],
        [bR[0], b.right.y + baseLift, bR[1]],
        [bL[0], b.left.y + baseLift, bL[1]],
      );

      // Both roads already have a white edge. Close only the narrow V-tip
      // cleanly into one crisp white apex so the two strokes never split apart.
      const join = (row: MergeSection) => clamp((0.44 - row.gap) / 0.28, 0, 1);
      if (join(a) || join(b)) {
        pushUpQuad(blendPos, pointOnRow(a, 1 - join(a), paintLift), pointOnRow(a, 1, paintLift),
          pointOnRow(b, 1, paintLift), pointOnRow(b, 1 - join(b), paintLift));
      }
    }

    // 2. Exact triangular gore / splitter island inside the V-zone.
    const goreRows = run.filter(row => row.gap >= GORE_KERB_START_GAP);
    if (goreRows.length < 3) continue;
    const maxGap = Math.max(...goreRows.map(r => r.gap));
    if (maxGap < 1.05) continue;

    // Order from narrow tip -> wide base for clean progressive tapering.
    const ordered = isEntry ? goreRows : goreRows.slice().reverse();
    const tipRow = ordered[0];
    const baseRow = ordered[ordered.length - 1];
    const islandLength = Math.abs(baseRow.station - tipRow.station);
    if (islandLength < 3.0) continue;

    const stripeLen = 1.4;
    // Place the red/white V-kerbs strictly INSIDE both white border lines (0.16m line + 0.08m clean gap)
    // so red kerb paint never bleeds onto or breaks the crisp white edge lines.
    const kerbOffsetFromEdge = (row: MergeSection) => Math.min(BORDER_LINE_W + 0.08, row.gap * 0.30);
    const kerbWidthAt = (row: MergeSection) => {
      const avail = Math.max(0, row.gap - 2 * kerbOffsetFromEdge(row));
      const distFromTip = Math.abs(row.station - tipRow.station);
      const taper = smoothstep(0, Math.min(2.6, islandLength * 0.28), distFromTip);
      return Math.min(avail * 0.46, clamp(row.gap * 0.16, 0.06, 0.32) * (0.25 + 0.75 * taper));
    };
    const kerbHeightAt = (row: MergeSection) => {
      const distFromTip = Math.abs(row.station - tipRow.station);
      return 0.008 + 0.050 * smoothstep(0, Math.min(3.0, islandLength * 0.32), distFromTip);
    };

    // (a) Double-sided 3D beveled kerbs lining BOTH V-edges, tapered flush with the white lines.
    for (const leg of [0, 1] as const) {
      for (let i = 1; i < ordered.length; i++) {
        const a = ordered[i - 1];
        const b = ordered[i];
        const distMid = Math.abs((a.station + b.station) * 0.5 - tipRow.station);
        const stripeColor = Math.floor(distMid / stripeLen) % 2 === 0 ? primaryColor : secondaryColor;

        const wA = kerbWidthAt(a);
        const wB = kerbWidthAt(b);
        const oA = kerbOffsetFromEdge(a);
        const oB = kerbOffsetFromEdge(b);
        const hA = kerbHeightAt(a);
        const hB = kerbHeightAt(b);
        const footLift = baseLift - 0.012;

        const frac = (row: MergeSection, off: number, w: number, k: number) => {
          const d = off + k * w;
          const t = d / Math.max(0.25, row.gap);
          return leg === 0 ? t : 1 - t;
        };
        const prof: [number, number, number][] = [
          [0.0, footLift, 0.78],
          [0.24, baseLift + hA, 0.96],
          [0.76, baseLift + hA, 1.0],
          [1.0, footLift, 0.80],
        ];
        const profB: [number, number, number][] = [
          [0.0, footLift, 0.78],
          [0.24, baseLift + hB, 0.96],
          [0.76, baseLift + hB, 1.0],
          [1.0, footLift, 0.80],
        ];
        for (let seg = 0; seg < 3; seg++) {
          const [ka0, ya0, ao0] = prof[seg];
          const [ka1, ya1, ao1] = prof[seg + 1];
          const [kb0, yb0] = profB[seg];
          const [kb1, yb1] = profB[seg + 1];
          const c0: [number, number, number] = [stripeColor.r * ao0, stripeColor.g * ao0, stripeColor.b * ao0];
          const c1: [number, number, number] = [stripeColor.r * ao1, stripeColor.g * ao1, stripeColor.b * ao1];
          pushUpQuad(
            kerbPos,
            pointOnRow(a, frac(a, oA, wA, ka0), ya0),
            pointOnRow(a, frac(a, oA, wA, ka1), ya1),
            pointOnRow(b, frac(b, oB, wB, kb1), yb1),
            pointOnRow(b, frac(b, oB, wB, kb0), yb0),
            kerbCols,
            c0, c1, c1, c0,
          );
        }
      }
      // Closed end-cap at the blunt wide end of each kerb leg.
      const wEnd = kerbWidthAt(baseRow);
      const oEnd = kerbOffsetFromEdge(baseRow);
      const hEnd = kerbHeightAt(baseRow);
      const footLift = baseLift - 0.012;
      const f = (k: number) => {
        const t = (oEnd + k * wEnd) / Math.max(0.25, baseRow.gap);
        return leg === 0 ? t : 1 - t;
      };
      const endColor: [number, number, number] = [primaryColor.r * 0.78, primaryColor.g * 0.78, primaryColor.b * 0.78];
      const p0 = pointOnRow(baseRow, f(0), footLift);
      const p1 = pointOnRow(baseRow, f(0.24), baseLift + hEnd);
      const p2 = pointOnRow(baseRow, f(0.76), baseLift + hEnd);
      const p3 = pointOnRow(baseRow, f(1.0), footLift);
      kerbPos.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
      for (let v = 0; v < 6; v++) kerbCols.push(...endColor);
    }

    // (c) Place the tip bollard cleanly inside the triangle (with breathing room behind the sharp tip).
    const tipCandidate = ordered.find(row => row.gap >= 0.92) ?? ordered.find(row => row.gap >= 0.62) ?? tipRow;
    const tipPos = pointOnRow(tipCandidate, 0.5, baseLift);
    const hasBollard = tipCandidate.gap >= 0.52 && isClearOfBothRoads(tipPos[0], tipPos[2], 0.12);
    if (hasBollard) {
      const bollard = buildGoreBollard(isEntry);
      bollard.position.set(tipPos[0], tipPos[1], tipPos[2]);
      goreIslands.add(bollard);
    }

    // (b) Uniform-width parallel FIA diagonal chevrons in local Cartesian frame,
    // mathematically clipped via Sutherland–Hodgman against the inner kerb polygon!
    const showChevrons = track.pitLane.joinStyle !== 'lines';
    if (showChevrons) {
      // Build local orthonormal basis (u = tip -> base axis, v = perpendicular across triangle)
      const tipMid: Pt2 = [(tipRow.left.x + tipRow.right.x) * 0.5, (tipRow.left.z + tipRow.right.z) * 0.5];
      const baseMid: Pt2 = [(baseRow.left.x + baseRow.right.x) * 0.5, (baseRow.left.z + baseRow.right.z) * 0.5];
      const axisDx = baseMid[0] - tipMid[0];
      const axisDz = baseMid[1] - tipMid[1];
      const axisLen = Math.hypot(axisDx, axisDz) || 1;
      const ux = axisDx / axisLen;
      const uz = axisDz / axisLen;
      const vx = -uz;
      const vz = ux;
      const toLocal = (x: number, z: number): Pt2 => [
        (x - tipMid[0]) * ux + (z - tipMid[1]) * uz,
        (x - tipMid[0]) * vx + (z - tipMid[1]) * vz,
      ];
      const toWorldY = (x: number, z: number): number => {
        const u = (x - tipMid[0]) * ux + (z - tipMid[1]) * uz;
        const frac = clamp(u / axisLen, 0, 1);
        const sTarget = THREE.MathUtils.lerp(tipRow.station, baseRow.station, frac);
        const row = interpolateRow(goreRows, sTarget);
        const g = Math.max(0.05, row.gap);
        const t = clamp(
          ((x - row.left.x) * (row.right.x - row.left.x) + (z - row.left.z) * (row.right.z - row.left.z)) / (g * g),
          0,
          1,
        );
        return THREE.MathUtils.lerp(row.left.y, row.right.y, t) + chevronLift;
      };
      const toWorldXZ = (p: Pt2): [number, number] => [
        tipMid[0] + p[0] * ux + p[1] * vx,
        tipMid[1] + p[0] * uz + p[1] * vz,
      ];

      // Exact inner triangle polygon (inset cleanly inside both kerbs, starting after bollard keep-out).
      const bollardU = hasBollard ? toLocal(tipPos[0], tipPos[2])[0] + 0.52 : 0.35;
      const leftEdge: Pt2[] = [];
      const rightEdge: Pt2[] = [];
      for (const row of ordered) {
        const inset = kerbOffsetFromEdge(row) + kerbWidthAt(row) + 0.08;
        const tL = clamp(inset / Math.max(0.25, row.gap), 0, 0.49);
        const tR = 1 - tL;
        if (tR - tL < 0.04) continue;
        const lp = pointOnRow(row, tL, 0);
        const rp = pointOnRow(row, tR, 0);
        const lLoc = toLocal(lp[0], lp[2]);
        const rLoc = toLocal(rp[0], rp[2]);
        if (lLoc[0] < bollardU && rLoc[0] < bollardU) continue;
        leftEdge.push(lLoc);
        rightEdge.push(rLoc);
      }

      if (leftEdge.length >= 2 && rightEdge.length >= 2) {
        const clipPoly = ensureCCW([...leftEdge, ...rightEdge.slice().reverse()]);
        const uMin = Math.max(bollardU, Math.min(...clipPoly.map(p => p[0])));
        const uMax = Math.max(...clipPoly.map(p => p[0]));
        const maxAbsV = Math.max(...clipPoly.map(p => Math.abs(p[1]))) + 0.5;
        const spacing = 1.65;
        const stripeW = 0.40;
        const slant = 0.92; // uniform parallel chevron slope ratio (du / dv)
        const dir = 1; // V points cleanly toward the sharp apex tip on both entry split & exit merge!

        // Clip each wing bar cleanly against its half-plane (v >= 0 or v <= 0) and the inner gore polygon.
        for (let uApex = uMin + 0.15; uApex < uMax + maxAbsV * slant; uApex += spacing) {
          for (const wing of [-1, 1] as const) {
            const vFar = wing * (maxAbsV + 0.4);
            const bar: Pt2[] = [
              [uApex, 0],
              [uApex + dir * slant * (maxAbsV + 0.4), vFar],
              [uApex + stripeW + dir * slant * (maxAbsV + 0.4), vFar],
              [uApex + stripeW, 0],
            ];
            // Restrict each bar strictly to its own half of the centerline to form a crisp center V.
            const wingClip = wing > 0
              ? clipPolygonHalfPlane(bar, uMin - 5, 0, uMax + 10, 0)
              : clipPolygonHalfPlane(bar, uMax + 10, 0, uMin - 5, 0);
            const clipped = clipConvexPolygon(wingClip, clipPoly);
            if (clipped.length < 3) continue;
            // Triangulate convex clipped polygon with consistent +Y upward winding.
            const worldPts: [number, number, number][] = clipped.map(pt => {
              const [wx, wz] = toWorldXZ(pt);
              return [wx, toWorldY(wx, wz), wz];
            });
            for (let k = 1; k + 1 < worldPts.length; k++) {
              const a = worldPts[0];
              const b = worldPts[k];
              const c = worldPts[k + 1];
              const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
              if (Math.abs(ny) < 1e-8) continue;
              if (ny >= 0) chevronPos.push(...a, ...b, ...c);
              else chevronPos.push(...a, ...c, ...b);
            }
          }
        }
      }
    }

    const endpoint = computeEndpoint(run, isEntry);
    if (endpoint && isClearOfBothRoads(endpoint.center.x, endpoint.center.z, 0.35)) {
      const attenuator = buildImpactAttenuator(endpoint.width, endpoint.length, hazardTex);
      attenuator.position.set(endpoint.center.x, endpoint.center.y, endpoint.center.z);
      attenuator.rotation.y = endpoint.yaw;
      goreIslands.add(attenuator);
    }
  }

  const makeMesh = (
    positions: number[],
    material: THREE.Material,
    name: string,
    receiveShadow: boolean,
    colors?: number[],
  ): THREE.Mesh => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    if (colors && colors.length === positions.length) {
      geom.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    }
    geom.computeVertexNormals();
    geom.computeBoundingSphere();
    const mesh = new THREE.Mesh(geom, material);
    mesh.name = name;
    mesh.receiveShadow = receiveShadow;
    return mesh;
  };

  const apronMat = new THREE.MeshStandardMaterial({
    color: preview ? 0x3b4044 : scans.asphalt_track ? 0xb4b8bc : 0x2f3337,
    ...(scans.asphalt_track && !preview ? { map: scans.asphalt_track.map } : {}),
    roughness: 0.90,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  group.add(makeMesh(apronPos, apronMat, 'Pit merge asphalt aprons', true));

  track.setSplitterSurface(kerbPos);
  if (kerbPos.length) {
    const kerbMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.80,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const kerbMesh = makeMesh(kerbPos, kerbMat, 'Gore triangle beveled kerbs', true, kerbCols);
    kerbMesh.castShadow = true;
    goreIslands.add(kerbMesh);
  }
  if (chevronPos.length) {
    const chevronMat = new THREE.MeshStandardMaterial({
      color: 0xeeeae0,
      roughness: 0.72,
      metalness: 0.0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    goreIslands.add(makeMesh(chevronPos, chevronMat, 'Gore triangle chevron markings', true));
  }
  group.add(goreIslands);

  const blendMat = new THREE.MeshStandardMaterial({
    color: 0xe8e5db,
    roughness: 0.74,
    metalness: 0.0,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  group.add(makeMesh(blendPos, blendMat, 'Pit merge blend lines', true));

  return group;
}
