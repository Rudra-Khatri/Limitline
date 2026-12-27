import * as THREE from 'three';
import type { TrackSpline } from './trackSpline';

export interface AuditIssue {
  kind:
    | 'road-intrusion'
    | 'floating-skirt'
    | 'mirrored-text'
    | 'bad-bounds'
    | 'non-finite'
    | 'low-clearance'
    | 'building-on-road';
  mesh: string;
  stationS: number;
  detail: string;
}

export interface CircuitAuditResult {
  venueId: string;
  issues: AuditIssue[];
  counts: Record<AuditIssue['kind'], number>;
}

/** Spatial index over 3D track road slabs for fast exact intrusion checks. */
export function buildRoadEnvelopeIndex(track: TrackSpline) {
  const cellSize = 18;
  const grid = new Map<number, number[]>();
  const { samples } = track;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i].pos;
    const hw = samples[i].halfWidth + 1.0;
    const minCx = Math.floor((p.x - hw) / cellSize);
    const maxCx = Math.floor((p.x + hw) / cellSize);
    const minCz = Math.floor((p.z - hw) / cellSize);
    const maxCz = Math.floor((p.z + hw) / cellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const key = cx * 65536 + cz;
        let list = grid.get(key);
        if (!list) grid.set(key, list = []);
        list.push(i);
      }
    }
  }

  /**
   * Returns the intruded road sample if `(x, y, z)` lies INSIDE a drivable road volume
   * (`|offset| < halfWidth - margin` AND `roadY - 0.1 < y < roadY + maxHeight`).
   */
  const hitRoadVolume = (
    x: number, y: number, z: number,
    edgeMargin = 0.05,
    minAbove = 0.08,
    maxAbove = 4.6,
  ): { s: number; offset: number; roadY: number; halfWidth: number } | null => {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    const bucket = grid.get(cx * 65536 + cz);
    if (!bucket) return null;
    for (const idx of bucket) {
      const sp = samples[idx];
      const next = samples[(idx + 1) % samples.length];
      const dx = next.pos.x - sp.pos.x;
      const dz = next.pos.z - sp.pos.z;
      const lenSq = dx * dx + dz * dz || 1;
      const t = ((x - sp.pos.x) * dx + (z - sp.pos.z) * dz) / lenSq;
      if (t < -0.15 || t > 1.15) continue;
      const px = sp.pos.x + dx * t;
      const py = sp.pos.y + (next.pos.y - sp.pos.y) * t;
      const pz = sp.pos.z + dz * t;
      const rx = sp.right.x + (next.right.x - sp.right.x) * t;
      const rz = sp.right.z + (next.right.z - sp.right.z) * t;
      const rLen = Math.hypot(rx, rz) || 1;
      const off = ((x - px) * rx + (z - pz) * rz) / rLen;
      const hw = sp.halfWidth + (next.halfWidth - sp.halfWidth) * t;
      if (Math.abs(off) >= hw - edgeMargin) continue;
      const roadY = py + Math.sin(sp.bankingRad) * off;
      if (y > roadY + minAbove && y < roadY + maxAbove) {
        return { s: sp.s, offset: off, roadY, halfWidth: hw };
      }
    }
    return null;
  };

  /**
   * Returns the highest road Y strictly BELOW `y` within horizontal distance `halfWidth + pad`
   * (used to stop retaining walls cleanly at an overhang/terrace ledge instead of cutting into lower roads!).
   */
  const roadBelowAt = (x: number, y: number, z: number, pad = 1.2): number | null => {
    let highest: number | null = null;
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const bucket = grid.get((cx + ox) * 65536 + (cz + oz));
        if (!bucket) continue;
        for (const idx of bucket) {
          const sp = samples[idx];
          const dx = x - sp.pos.x;
          const dz = z - sp.pos.z;
          const along = dx * sp.tangent.x + dz * sp.tangent.z;
          if (Math.abs(along) > 3.2) continue;
          const off = Math.abs(dx * sp.right.x + dz * sp.right.z);
          if (off > sp.halfWidth + pad) continue;
          const roadY = sp.pos.y + Math.sin(sp.bankingRad) * (dx * sp.right.x + dz * sp.right.z);
          if (roadY < y - 0.5 && (highest === null || roadY > highest)) highest = roadY;
        }
      }
    }
    return highest;
  };

  return { hitRoadVolume, roadBelowAt };
}

/**
 * Audits a built circuit scene graph against every geometric defect class:
 * road intrusion by walls/embankments/sidewalks/landmarks, mirrored banner UVs,
 * stale InstancedMesh bounding spheres, and non-finite geometry.
 */
export function auditCircuitScene(
  venueId: string,
  track: TrackSpline,
  root: THREE.Object3D,
  maxIssuesPerKind = 25,
): CircuitAuditResult {
  const env = buildRoadEnvelopeIndex(track);
  const issues: AuditIssue[] = [];
  const counts: Record<AuditIssue['kind'], number> = {
    'road-intrusion': 0,
    'floating-skirt': 0,
    'mirrored-text': 0,
    'bad-bounds': 0,
    'non-finite': 0,
    'low-clearance': 0,
    'building-on-road': 0,
  };

  const record = (issue: AuditIssue) => {
    counts[issue.kind]++;
    if (counts[issue.kind] <= maxIssuesPerKind) issues.push(issue);
  };

  const intrusionTargets = new Set([
    'Retaining walls',
    'Runoff embankments',
    'Trackside sidewalk',
    'Barrier concrete plinth',
    'Monaco Fairmont Hairpin island',
  ]);

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const mid = new THREE.Vector3();

  root.updateMatrixWorld(true);
  root.traverse(obj => {
    if (obj instanceof THREE.InstancedMesh) {
      const pos = obj.geometry.getAttribute('position');
      if (pos) {
        for (let i = 0; i < pos.count; i++) {
          if (!Number.isFinite(pos.getX(i)) || !Number.isFinite(pos.getY(i)) || !Number.isFinite(pos.getZ(i))) {
            record({ kind: 'non-finite', mesh: obj.name, stationS: 0, detail: `non-finite vertex ${i}` });
            break;
          }
        }
      }
      if (!obj.boundingSphere || !Number.isFinite(obj.boundingSphere.radius)) {
        record({ kind: 'bad-bounds', mesh: obj.name, stationS: 0, detail: 'missing/NaN boundingSphere' });
      } else if (obj.count > 10 && obj.boundingSphere.radius < 2) {
        record({ kind: 'bad-bounds', mesh: obj.name, stationS: 0, detail: `suspicious tiny radius=${obj.boundingSphere.radius.toFixed(2)}` });
      }
      return;
    }

    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    const uv = geom.getAttribute('uv');
    const idx = geom.getIndex();
    if (!pos) return;

    for (let i = 0; i < pos.count; i++) {
      if (!Number.isFinite(pos.getX(i)) || !Number.isFinite(pos.getY(i)) || !Number.isFinite(pos.getZ(i))) {
        record({ kind: 'non-finite', mesh: obj.name, stationS: 0, detail: `non-finite vertex ${i}` });
        break;
      }
    }

    const parentName = obj.parent?.name ?? '';
    const checkIntrusion = intrusionTargets.has(obj.name) || intrusionTargets.has(parentName);
    const checkBanner = obj.name === 'Trackside sponsor ribbons';
    const triCount = idx ? idx.count / 3 : pos.count / 3;

    if (checkIntrusion) {
      for (let t = 0; t < triCount; t++) {
        const ia = idx ? idx.getX(t * 3) : t * 3;
        const ib = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const ic = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        vA.fromBufferAttribute(pos, ia).applyMatrix4(obj.matrixWorld);
        vB.fromBufferAttribute(pos, ib).applyMatrix4(obj.matrixWorld);
        vC.fromBufferAttribute(pos, ic).applyMatrix4(obj.matrixWorld);
        // Sample centroid AND edge midpoints to catch walls passing right across a road!
        const probes = [
          mid.set((vA.x + vB.x + vC.x) / 3, (vA.y + vB.y + vC.y) / 3, (vA.z + vB.z + vC.z) / 3),
          vA.clone().lerp(vB, 0.5),
          vB.clone().lerp(vC, 0.5),
          vC.clone().lerp(vA, 0.5),
        ];
        // Also interpolate vertically inside tall vertical retaining wall quads!
        if (obj.name === 'Retaining walls' || obj.name === 'Runoff embankments') {
          const minY = Math.min(vA.y, vB.y, vC.y);
          const maxY = Math.max(vA.y, vB.y, vC.y);
          if (maxY - minY > 3) {
            const cx = (vA.x + vB.x + vC.x) / 3;
            const cz = (vA.z + vB.z + vC.z) / 3;
            for (let y = minY + 1.5; y < maxY - 0.5; y += 2.0) {
              probes.push(new THREE.Vector3(cx, y, cz));
            }
          }
        }
        for (const p of probes) {
          const hit = env.hitRoadVolume(p.x, p.y, p.z, 0.15, 0.12, 4.5);
          if (hit) {
            record({
              kind: 'road-intrusion',
              mesh: obj.name || parentName,
              stationS: hit.s,
              detail: `at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) hits road s=${hit.s.toFixed(0)} off=${hit.offset.toFixed(2)}m roadY=${hit.roadY.toFixed(1)}m`,
            });
            break;
          }
        }
      }
    }

    if (checkBanner && uv) {
      // For each banner quad (2 triangles starting at even t), check horizontal UV reading direction from road center
      for (let t = 0; t < triCount; t += 2) {
        const ia = idx ? idx.getX(t * 3) : t * 3;
        const ib = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        vA.fromBufferAttribute(pos, ia).applyMatrix4(obj.matrixWorld);
        vB.fromBufferAttribute(pos, ib).applyMatrix4(obj.matrixWorld);
        const du = uv.getX(ib) - uv.getX(ia);
        if (Math.abs(du) < 1e-6) continue;
        const quadIdx = t / 2;
        const ownSides = obj.userData.bannerSides as (-1 | 1)[] | undefined;
        const ownStations = obj.userData.bannerStations as number[] | undefined;
        let sp: (typeof track.samples)[number];
        let sideSign: -1 | 1;
        if (ownSides && ownStations && ownSides[quadIdx] !== undefined) {
          sp = track.getSampleAtS(ownStations[quadIdx]);
          sideSign = ownSides[quadIdx];
        } else {
          const mx = (vA.x + vB.x) * 0.5;
          const my = (vA.y + vB.y) * 0.5;
          const mz = (vA.z + vB.z) * 0.5;
          let bestIdx = 0;
          let bestScore = Infinity;
          for (let si = 0; si < track.samples.length; si++) {
            const sp0 = track.samples[si];
            const dy = Math.abs(my - sp0.pos.y);
            if (dy > 3.2) continue;
            const dx = mx - sp0.pos.x, dz = mz - sp0.pos.z;
            const along = Math.abs(dx * sp0.tangent.x + dz * sp0.tangent.z);
            if (along > 3.2) continue;
            const off = dx * sp0.right.x + dz * sp0.right.z;
            const barrier = off >= 0 ? sp0.rightBarrier : sp0.leftBarrier;
            const score = Math.abs(off - barrier) + dy * 2.0 + along * 0.3;
            if (score < bestScore) { bestScore = score; bestIdx = si; }
          }
          sp = track.samples[bestIdx];
          sideSign = ((mx - sp.pos.x) * sp.right.x + (mz - sp.pos.z) * sp.right.z) >= 0 ? 1 : -1;
        }
        // Vector from road center to banner center (points AWAY from road = viewForward)
        const nx = sp.right.x * sideSign;
        const nz = sp.right.z * sideSign;
        // Looking at banner from road center, screen-right = viewForward × up = (-nz, 0, nx)
        const screenRightX = -nz;
        const screenRightZ = nx;
        const dx = vB.x - vA.x;
        const dz = vB.z - vA.z;
        const dirSign = (dx * screenRightX + dz * screenRightZ) * Math.sign(du);
        if (dirSign < 0) {
          record({
            kind: 'mirrored-text',
            mesh: obj.name,
            stationS: sp.s,
            detail: `backwards UV at s=${sp.s.toFixed(0)} side=${sideSign > 0 ? '+1' : '-1'}`,
          });
        }
      }
    }
  });

  return { venueId, issues, counts };
}
