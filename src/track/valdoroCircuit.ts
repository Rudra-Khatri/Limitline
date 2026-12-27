import { TrackControlPoint, TrackSpline } from './trackSpline';
import { smoothstep } from '../core/math';

/**
 * Valdoro Grand Prix Circuit (Original FIA Grade 1-inspired layout, ~5.1 km)
 * Clockwise direction, starting on the main straight heading -Z.
 * Features:
 * - 900m Main Pit Straight
 * - T1 Prima Curva: Heavy braking right-hander
 * - T2-T3 Salita Esses: Uphill sweeping left-right crest
 * - T4 Curva Valdoro: Fast banked right sweeper
 * - Back Straight
 * - T5-T6 Variante del Bosco: Technical chicane
 * - T7 Tornante Sud: Downhill valley hairpin
 * - T8-T9-T10 Misto Veloce: High-speed aero S-complex
 * - T11 Curva Finale: Banked accelerating right-hander onto main straight
 */
const VALDORO_RAW_CONTROL_POINTS: TrackControlPoint[] = [
  // Main Pit Straight (S/F line near x=0, z=0 heading -Z)
  { x: 0, y: 2.0, z: 240, width: 15.0, bankingDeg: 0, runoffLeft: 12, runoffRight: 16 },
  { x: 0, y: 1.5, z: 0, width: 15.0, bankingDeg: 0, runoffLeft: 12, runoffRight: 16 },
  { x: 0, y: 0.5, z: -260, width: 15.0, bankingDeg: 0, runoffLeft: 14, runoffRight: 16 },
  { x: 0, y: 0.0, z: -500, width: 15.0, bankingDeg: 0, runoffLeft: 28, runoffRight: 14, gravelLeft: true },

  // T1 Prima Curva (Heavy braking right-hander)
  { x: 35, y: 0.5, z: -610, width: 15.0, bankingDeg: 2.0, runoffLeft: 32, runoffRight: 14, gravelLeft: true },
  { x: 115, y: 2.0, z: -630, width: 14.5, bankingDeg: 2.5, runoffLeft: 26, runoffRight: 14, gravelLeft: true },

  // T2-T3 Salita Esses (Uphill sweeping left -> right)
  { x: 205, y: 6.5, z: -580, width: 16.0, bankingDeg: -1.5, runoffLeft: 11, runoffRight: 20 },
  { x: 265, y: 12.0, z: -660, width: 15.5, bankingDeg: 1.5, runoffLeft: 20, runoffRight: 18 },
  { x: 370, y: 17.0, z: -690, width: 14.0, bankingDeg: 2.5, runoffLeft: 24, runoffRight: 16, gravelLeft: true },

  // T4 Curva Valdoro (High-speed banked right sweeper)
  { x: 520, y: 18.5, z: -630, width: 14.5, bankingDeg: 3.8, runoffLeft: 28, runoffRight: 15, gravelLeft: true },
  { x: 645, y: 16.0, z: -500, width: 14.5, bankingDeg: 3.2, runoffLeft: 26, runoffRight: 15, gravelLeft: true },

  // Rettilineo Nord-Est (Back straight descending toward Variante del Bosco)
  { x: 700, y: 11.0, z: -300, width: 14.0, bankingDeg: 0, runoffLeft: 16, runoffRight: 16 },
  { x: 730, y: 5.5, z: -60, width: 14.0, bankingDeg: 0, runoffLeft: 22, runoffRight: 18 },

  // T5-T6 Variante del Bosco (Technical left-right chicane)
  { x: 710, y: 2.0, z: 95, width: 15.5, bankingDeg: 0, runoffLeft: 24, runoffRight: 24, gravelLeft: true },
  { x: 635, y: 0.5, z: 140, width: 15.5, bankingDeg: -1.5, runoffLeft: 18, runoffRight: 24, gravelRight: true },
  { x: 615, y: -1.5, z: 245, width: 15.5, bankingDeg: 1.0, runoffLeft: 20, runoffRight: 18 },

  // T7 Tornante Sud (Valley hairpin)
  { x: 650, y: -4.5, z: 380, width: 14.5, bankingDeg: 2.5, runoffLeft: 28, runoffRight: 16, gravelLeft: true },
  { x: 585, y: -5.5, z: 470, width: 14.5, bankingDeg: 2.0, runoffLeft: 28, runoffRight: 16, gravelLeft: true },
  { x: 470, y: -4.0, z: 430, width: 14.0, bankingDeg: 0, runoffLeft: 18, runoffRight: 18 },

  // T8-T9-T10 Misto Veloce (High-speed aero S-bend)
  { x: 375, y: -1.5, z: 330, width: 14.0, bankingDeg: -2.0, runoffLeft: 18, runoffRight: 22 },
  { x: 260, y: 1.0, z: 365, width: 14.0, bankingDeg: 2.2, runoffLeft: 24, runoffRight: 18, gravelLeft: true },
  { x: 160, y: 2.5, z: 455, width: 14.0, bankingDeg: 2.0, runoffLeft: 22, runoffRight: 18 },

  // T11 Curva Finale (Accelerating right-hander onto main pit straight)
  { x: 45, y: 2.8, z: 445, width: 14.5, bankingDeg: 2.8, runoffLeft: 26, runoffRight: 16, gravelLeft: true },
  { x: 2, y: 2.4, z: 360, width: 15.0, bankingDeg: 1.5, runoffLeft: 18, runoffRight: 16 },
];

const VALDORO_CONTROL_POINTS: TrackControlPoint[] = VALDORO_RAW_CONTROL_POINTS.map((p) => ({
  ...p,
  x: p.x * 1.44,
  y: p.y * 1.2,
  z: p.z * 1.44,
}));

export function createValdoroCircuit(): TrackSpline {
  // Rotate the control points so the timing line is at the pit straight origin.
  let sfIdx = 0;
  let bestD = Infinity;
  for (let i = 0; i < VALDORO_CONTROL_POINTS.length; i++) {
    const cp = VALDORO_CONTROL_POINTS[i];
    const d = cp.x * cp.x + cp.z * cp.z;
    if (d < bestD) {
      bestD = d;
      sfIdx = i;
    }
  }

  const rotatedPoints = [
    ...VALDORO_CONTROL_POINTS.slice(sfIdx),
    ...VALDORO_CONTROL_POINTS.slice(0, sfIdx),
  ];

  const preliminary = new TrackSpline(rotatedPoints, [], {
    entryS: Infinity,
    exitS: -Infinity,
    lateralOffset: 11.2,
    speedLimitMs: 22.22,
  });

  const L = preliminary.totalLength;
  const kerbs: { startS: number; endS: number; side: 'left' | 'right' }[] = [];
  let rInKerb: 'left' | 'right' | null = null;
  let rStart = 0;
  for (let i = 0; i < preliminary.samples.length; i++) {
    const smp = preliminary.samples[i];
    const absCurv = Math.abs(smp.curvature);
    const side: 'left' | 'right' | null =
      absCurv > 0.0042 ? (smp.curvature > 0 ? 'right' : 'left') : null;
    if (side !== rInKerb) {
      if (rInKerb !== null && smp.s - rStart > 16) {
        kerbs.push({ startS: rStart, endS: smp.s, side: rInKerb });
        kerbs.push({
          startS: Math.min(L - 5, smp.s + 6),
          endS: Math.min(L - 2, smp.s + 54),
          side: rInKerb === 'right' ? 'left' : 'right',
        });
      }
      rInKerb = side;
      rStart = smp.s;
    }
  }

  const path = Array.from({ length: 157 }, (_, index) => {
    const distance = index * 4;
    const point = preliminary.getInterpolatedAtS(distance - 330);
    const offset = 14.5 * smoothstep(0, 84, distance) - 11 * smoothstep(520, 620, distance);
    return {
      x: point.pos.x + point.right.x * offset,
      y: point.pos.y + point.right.y * Math.min(offset, 9),
      z: point.pos.z + point.right.z * offset,
    };
  });
  const distances = [0];
  for (let i = 1; i < path.length; i++) {
    distances.push(distances[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z));
  }

  return new TrackSpline(rotatedPoints, kerbs, {
    entryS: L - 340,
    exitS: 294,
    lateralOffset: 14.5,
    speedLimitMs: 22.22,
    path,
    halfWidth: 4.3,
    apron: [[141, 4.3], [168, 10.8], [457, 10.8], [489, 4.3]],
    boxOffset: 4.5,
    boxes: { firstS: 187, spacingM: 28 },
    garageDepth: 10,
    garageBarrierOffset: 35,
    wall: { beforeFinish: 203, afterFinish: 156, shoulderM: 2.1 },
    speedControl: [distances[24], distances[133]],
    mergeS: 581,
  });
}

export const VALDORO_INFO = {
  id: 'valdoro-gp',
  name: 'Valdoro Grand Prix Circuit',
  shortName: 'Valdoro',
  country: 'Italy',
  corners: 11,
  pitLimitKmh: 80,
  description:
    'A sweeping 5.1 km FIA Grade 1-inspired European circuit combining a 900m slipstream straight, steep uphill Salita Esses, fast banked Curva Valdoro, and technical Variante del Bosco.',
};
