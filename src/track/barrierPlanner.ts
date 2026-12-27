import { clamp } from '../core/math';
import { getCircuitProfile, type BarrierSystem, type CircuitProfile } from './circuitProfiles';
import type { TrackSpline } from './trackSpline';
import { getBarrierPosition, isBarrierOpening } from './trackWalls';

export interface BarrierStationPlan {
  x: number;
  y: number;
  z: number;
  s: number;
  open: boolean;
  system: BarrierSystem;
  catchFence: boolean;
  /** Safe outward sidewalk width behind the barrier (0 = none). */
  sidewalkWidth: number;
  /** Terrain elevation directly under the barrier outer edge. */
  terrainY: number;
  /** World Y to which the retaining wall / embankment skirt MUST extend. */
  skirtBottomY: number;
  /** Drop from barrier deck to terrain (positive when road sits above ground). */
  dropM: number;
  /** True if a masonry/concrete retaining wall should seal the drop (vs turf embankment). */
  useHardWall: boolean;
  /** Maximum safe outward flare/run-out distance (m) before touching any opposing road arm. */
  maxOutwardFlareM: number;
  /** True when the barrier itself overhangs a lower road deck (renders as a viaduct edge fascia, not a drop wall). */
  isOverhangViaduct: boolean;
  /** True when the barrier sits inside a closely adjacent opposing road slab at similar elevation (e.g. Baku median). */
  insideOpposingRoad: boolean;
  /** True if this station hosts a trackside sponsor banner ribbon. */
  hasBanner: boolean;
}

export interface BarrierSidePlan {
  side: -1 | 1;
  stations: BarrierStationPlan[];
  runs: BarrierRun[];
}

export interface BarrierRun {
  system: BarrierSystem;
  /** Inclusive station indices into `stations`. */
  start: number;
  end: number;
}

export interface CircuitBarrierPlan {
  profile: CircuitProfile;
  sides: [BarrierSidePlan, BarrierSidePlan];
}

export interface BarrierPlanOptions {
  venueId?: string;
  profile?: CircuitProfile;
  terrainHeight?: (x: number, z: number) => number;
  brakingPoints?: readonly number[];
}

const MIN_RUN_SAMPLES = 8; // ~16 m minimum run so barrier types never flicker

function inWrappedRange(s: number, start: number, end: number, totalLength: number): boolean {
  const ws = ((s % totalLength) + totalLength) % totalLength;
  const a = ((start % totalLength) + totalLength) % totalLength;
  const b = ((end % totalLength) + totalLength) % totalLength;
  return a <= b ? ws >= a && ws <= b : ws >= a || ws <= b;
}

function circularDist(a: number, b: number, len: number): number {
  const d = Math.abs(a - b);
  return Math.min(d, len - d);
}

/**
 * Computes a deterministic, collision-aligned barrier, catch-fence, sidewalk,
 * and terrain-grounded retaining wall plan for every sample around a circuit.
 */
export function planCircuitBarriers(track: TrackSpline, options: BarrierPlanOptions = {}): CircuitBarrierPlan {
  const profile = options.profile ?? getCircuitProfile(options.venueId);
  const { samples, totalLength, pitLane } = track;
  const n = samples.length;
  const hasPitRange = Number.isFinite(pitLane.entryS) && Number.isFinite(pitLane.exitS);
  const terrainHeight = options.terrainHeight;
  const brakingPoints = options.brakingPoints ?? [];
  const street = profile.catchFencePolicy === 'street-continuous';
  const overrides = profile.barrierOverrides ?? [];

  // Build coarse spatial buckets for opposing-arm clearance checks (ALWAYS built for all 30 circuits!).
  const cellSize = 24;
  const sampleGrid = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const p = samples[i].pos;
    const key = Math.floor(p.x / cellSize) * 65536 + Math.floor(p.z / cellSize);
    let list = sampleGrid.get(key);
    if (!list) sampleGrid.set(key, list = []);
    list.push(i);
  }

  const computeSafeOutward = (i: number, side: -1 | 1, bx: number, by: number, bz: number, open: boolean): {
    sidewalkWidth: number;
    maxFlare: number;
    isOverhangViaduct: boolean;
    insideOpposingRoad: boolean;
  } => {
    const target = profile.sidewalk.widthM;
    if (open) return { sidewalkWidth: 0, maxFlare: 0, isOverhangViaduct: false, insideOpposingRoad: false };
    const s = samples[i];
    const outX = s.right.x * side;
    const outZ = s.right.z * side;
    let safeTotal = 10.0; // max distance from barrier face (sidewalk + wall flare/embankment)
    let isOverhangViaduct = false;
    let insideOpposingRoad = false;

    // Keep sidewalk clear of pit lane pavement.
    if (hasPitRange && (track.getPitPavementEdge(bx + outX * 1.2, bz + outZ * 1.2) < 1.2 ||
        (target > 0 && track.getPitPavementEdge(bx + outX * (target + 1.0), bz + outZ * (target + 1.0)) < 2.2))) {
      safeTotal = Math.min(safeTotal, 0.65);
    }

    // Check ALL opposing spline arms (no vertical skip! Prevents Mirabeau/Suzuka/Baku intrusions).
    const reach = 14 + s.halfWidth + 8;
    const minCx = Math.floor((bx - reach) / cellSize);
    const maxCx = Math.floor((bx + reach) / cellSize);
    const minCz = Math.floor((bz - reach) / cellSize);
    const maxCz = Math.floor((bz + reach) / cellSize);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        const bucket = sampleGrid.get(cx * 65536 + cz);
        if (!bucket) continue;
        for (const j of bucket) {
          if (circularDist(samples[j].s, s.s, totalLength) < 30) continue;
          const other = samples[j];
          const dx = other.pos.x - bx;
          const dz = other.pos.z - bz;
          const otherDist = Math.hypot(dx, dz);
          if (otherDist > other.halfWidth + 16) continue;
          const alongOther = Math.abs(dx * other.tangent.x + dz * other.tangent.z);
          if (alongOther > other.halfWidth + 10) continue;
          const offOther = dx * other.right.x + dz * other.right.z;
          const roadY = other.pos.y + Math.sin(other.bankingRad) * (-offOther);
          if (roadY > by + 1.0) continue;

          // Test ray points along outward normal [0 .. 10 m] to find exact clearance before hitting road asphalt!
          for (let d = 0; d <= 10.0; d += 0.35) {
            const px = bx + outX * d;
            const pz = bz + outZ * d;
            const odx = px - other.pos.x;
            const odz = pz - other.pos.z;
            const oAlong = Math.abs(odx * other.tangent.x + odz * other.tangent.z);
            if (oAlong > 5.0) continue;
            const oLat = Math.abs(odx * other.right.x + odz * other.right.z);
            if (oLat < other.halfWidth + 0.95) {
              if (d <= 0.7 && by - roadY >= 4.2) {
                isOverhangViaduct = true;
                safeTotal = 0;
              } else if (d <= 1.05 && by - roadY < 4.2) {
                insideOpposingRoad = true;
                safeTotal = 0;
              } else {
                safeTotal = Math.min(safeTotal, Math.max(0, d - 0.55));
                if (by - roadY >= 4.2 && d <= 3.6) isOverhangViaduct = true;
              }
              break;
            }
          }
        }
      }
    }

    const baseEdge = 0.55;
    const rawSidewalk = target > 0 ? Math.min(target, Math.max(0, safeTotal - baseEdge - 0.35)) : 0;
    const sidewalkWidth = rawSidewalk < 0.75 ? 0 : rawSidewalk;
    const maxFlare = Math.max(0, safeTotal - (sidewalkWidth > 0 ? 0.50 + sidewalkWidth : 0.62));
    return { sidewalkWidth, maxFlare, isOverhangViaduct, insideOpposingRoad };
  };

  const planSide = (side: -1 | 1): BarrierSidePlan => {
    const rawSystems: BarrierSystem[] = new Array(n);
    const stations: BarrierStationPlan[] = new Array(n);

    for (let i = 0; i < n; i++) {
      const s = samples[i];
      const base = getBarrierPosition(s, side);
      const open = isBarrierOpening(track, side, base, s.s);
      const outX = s.right.x * side;
      const outZ = s.right.z * side;
      const sampleDist = Math.abs(s.curvature);
      const outside = s.curvature * side < 0;

      // Measure terrain at the barrier foot AND just behind it so the retaining skirt seals any slope.
      const tyCenter = terrainHeight ? terrainHeight(base.x, base.z) : base.y - 1.5;
      const tyOuter = terrainHeight ? terrainHeight(base.x + outX * 1.4, base.z + outZ * 1.4) : base.y - 1.5;
      const ty = Math.min(tyCenter, tyOuter);
      const dropM = base.y - ty;
      const clearance = computeSafeOutward(i, side, base.x, base.y, base.z, open);
      // Treat the full Suzuka crossover bridge span (s=4620..4765 m) as a clean elevated viaduct (no mustard wedges!).
      const onSuzukaBridge = profile.id === 'district-05' && s.s >= 4620 && s.s <= 4765;
      const isViaduct = clearance.isOverhangViaduct || onSuzukaBridge;
      // Guarantee solid anchorage unless this exact station overhangs a lower road deck (viaduct edge fascia!)
      // or sits right on a squeezed parallel street median (e.g. Baku Neftchilar Ave).
      const skirtBottomY = isViaduct
        ? base.y - 0.90
        : clearance.insideOpposingRoad
          ? base.y - 0.02
          : Math.min(base.y - 1.45, ty - 1.2);
      const useHardWall = isViaduct || (profile.retaining.style !== 'embankment' && dropM > profile.embankmentWallThresholdM);

      // Check explicit signature corner overrides first.
      const override = overrides.find(o => o.side === side && inWrappedRange(s.s, o.startS, o.endS, totalLength));
      let system: BarrierSystem;
      if (override) {
        system = override.system;
      } else {
        const nearPitWall = hasPitRange && (
          s.s <= pitLane.exitS + 20 || s.s >= pitLane.entryS - 28
        );
        const nearBrakingOuter = outside && brakingPoints.some(bp => {
          const delta = s.s - bp;
          return (delta > -14 && delta < 48) || (delta + totalLength > -14 && delta + totalLength < 48);
        });
        const sharpOuter = outside && (sampleDist > 0.0052 || nearBrakingOuter);
        const verySharpStreetHairpin = street && outside && sampleDist > 0.028;

        if (nearPitWall) {
          system = 'concrete';
        } else if (verySharpStreetHairpin) {
          system = 'wrap';
        } else if (sharpOuter) {
          system = profile.cornerImpactSystem;
        } else if (!outside && sampleDist > 0.012 && (profile.archetype === 'harbor-street' || profile.archetype === 'street')) {
          system = 'armco3';
        } else {
          system = profile.primaryBarrier;
        }
      }

      rawSystems[i] = system;

      // Catch fencing policy
      const onStartFinish = s.s >= totalLength - 320 || s.s <= Math.min(440, totalLength * 0.16);
      let catchFence: boolean;
      if (override?.catchFence !== undefined) {
        catchFence = override.catchFence;
      } else if (profile.catchFencePolicy === 'street-continuous') {
        // Leave Monaco harbour tunnel roof open of fences (tunnel walls enclose it).
        const inMonacoTunnel = profile.id === 'district-04' && s.s >= 1605 && s.s <= 1885;
        catchFence = !open && !inMonacoTunnel;
      } else if (profile.catchFencePolicy === 'grandstand-and-corners') {
        catchFence = !open && ((side < 0 && onStartFinish) || (outside && sampleDist > 0.006));
      } else {
        catchFence = !open && (side < 0 && onStartFinish);
      }

      const sidewalkWidth = onSuzukaBridge ? 0 : clearance.sidewalkWidth;
      const inMonacoTunnel = profile.id === 'district-04' && s.s >= 1605 && s.s <= 1885;
      // Keep permanent/alpine/desert circuits clean of extra advert ribbons; street circuits keep subtle flush strips.
      const hasBanner = !open && !inMonacoTunnel && !clearance.insideOpposingRoad && street &&
        (outside || Math.floor(s.s / 44) % 3 === 0) && Math.floor(s.s / 18) % 2 === 0;

      stations[i] = {
        x: base.x,
        y: base.y,
        z: base.z,
        s: s.s,
        open,
        system,
        catchFence,
        sidewalkWidth,
        terrainY: ty,
        skirtBottomY,
        dropM: clamp(dropM, -20, 80),
        useHardWall,
        maxOutwardFlareM: onSuzukaBridge ? 0 : clearance.maxFlare,
        isOverhangViaduct: isViaduct,
        insideOpposingRoad: clearance.insideOpposingRoad,
        hasBanner,
      };
    }

    // Smooth out tiny flickering barrier runs (< MIN_RUN_SAMPLES) except explicit overrides.
    const isProtected = (i: number) => overrides.some(o => o.side === side && inWrappedRange(stations[i].s, o.startS, o.endS, totalLength));
    const smoothed = rawSystems.slice();
    let idx = 0;
    while (idx < n) {
      let end = idx;
      while (end + 1 < n && smoothed[end + 1] === smoothed[idx] && !stations[end + 1].open) end++;
      const runLen = end - idx + 1;
      if (runLen < MIN_RUN_SAMPLES && !stations[idx].open && !isProtected(idx)) {
        const prevSys = idx > 0 && !stations[idx - 1].open ? smoothed[idx - 1] : undefined;
        const nextSys = end + 1 < n && !stations[end + 1].open ? smoothed[end + 1] : undefined;
        const fill = prevSys ?? nextSys;
        if (fill) {
          for (let k = idx; k <= end; k++) smoothed[k] = fill;
        }
      }
      idx = end + 1;
    }

    // Disable banners on wrap/tyrewall/tecpro impact pads so sponsor ribbons only sit cleanly on steel/concrete rails.
    for (let i = 0; i < n; i++) {
      stations[i].system = smoothed[i];
      if (smoothed[i] === 'wrap' || smoothed[i] === 'tecpro' || smoothed[i] === 'tyrewall') {
        stations[i].hasBanner = false;
      }
    }

    // Build contiguous closed runs (respecting barrier openings).
    const runs: BarrierRun[] = [];
    let start = -1;
    for (let i = 0; i < n; i++) {
      const st = stations[i];
      if (st.open) {
        if (start >= 0) {
          runs.push({ system: stations[start].system, start, end: i - 1 });
          start = -1;
        }
        continue;
      }
      if (start < 0) {
        start = i;
      } else if (st.system !== stations[start].system) {
        // Share the junction sample so adjacent barrier systems join tightly with zero gap.
        runs.push({ system: stations[start].system, start, end: i });
        start = i;
      }
    }
    if (start >= 0) {
      runs.push({ system: stations[start].system, start, end: n - 1 });
    }

    return { side, stations, runs };
  };

  return {
    profile,
    sides: [planSide(-1), planSide(1)],
  };
}
