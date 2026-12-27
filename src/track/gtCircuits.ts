import { smoothstep } from '../core/math';
import { TrackSpline, type KerbZone, type TrackControlPoint } from './trackSpline';

export const PORTO_INFO = {
  id: 'porto-levante', name: 'Porto Levante Circuit', shortName: 'Porto Levante', country: 'Italy',
  pitLimitKmh: 60,
  description: 'A coastal sprint circuit with a tight opening hairpin, a wide braking zone at the end of the back straight, and a low-speed chicane before the run to the line.',
};

export const MOORLAND_INFO = {
  id: 'moorland-park', name: 'Moorland Park Circuit', shortName: 'Moorland Park', country: 'United Kingdom',
  pitLimitKmh: 60,
  description: 'A rolling inland circuit with linked direction changes, a downhill hairpin and an uphill final sector that rewards early throttle.',
};

type Point = [x: number, y: number, z: number, banking?: number];

const PORTO: Point[] = [
  [0, 1.0, 0], [0, 0.8, -155], [0, 0.3, -305], [0, 0.2, -370],
  [16, 0.2, -409, 2], [51, 0.3, -411, 3], [82, 0.6, -369, 2],
  [102, 1.1, -284], [151, 2.3, -218, -2], [213, 3.8, -224, -2],
  [268, 4.6, -281], [318, 4.5, -310, 2], [368, 3.5, -282, 3],
  [408, 1.9, -183], [456, 0.6, 0], [501, 0.7, 170],
  [499, 1.5, 231, 3], [458, 2.8, 270, 3], [378, 3.5, 278],
  [293, 3.0, 256, -2], [245, 2.3, 276, -2], [217, 2.0, 343, 2],
  [169, 1.8, 364], [99, 1.7, 385], [39, 1.6, 369, 2], [5, 1.4, 318, 2],
  [0, 1.3, 255], [0, 1.2, 140],
];

const MOORLAND: Point[] = [
  [0, 4, 0], [0, 5, -155], [0, 8, -300], [7, 10, -382],
  [51, 13, -447, 2], [129, 17, -463, 2], [218, 21, -454],
  [288, 24, -490, -2], [382, 25, -505], [444, 22, -467, 2],
  [467, 18, -391, 2], [523, 13, -321, -2], [592, 8, -305],
  [648, 2, -264, 2], [670, -2, -203], [652, -4, -150, 3],
  [604, -3, -128, 3], [544, 0, -154], [482, 3, -163, -2],
  [429, 6, -116, -2], [399, 10, -36], [383, 14, 64, 2],
  [327, 19, 127, 2], [242, 21, 152, -2], [193, 19, 218, -2],
  [171, 16, 286, 2], [107, 13, 337, 2], [44, 10, 342, 3],
  [9, 7, 309, 2], [0, 6, 252], [0, 5, 140],
];

function buildGtCircuit(layout: Point[], pitLimitKmh: number): TrackSpline {
  const points: TrackControlPoint[] = layout.map(([x, y, z, bankingDeg = 0]) => ({
    x, y, z, bankingDeg,
    width: y > 15 ? 12.5 : 13.5,
    runoffLeft: bankingDeg > 0 ? 19 : 10,
    runoffRight: x === 0 ? 17 : bankingDeg < 0 ? 19 : 10,
    gravelLeft: bankingDeg > 0,
    gravelRight: bankingDeg < 0,
  }));
  const pitBase = { entryS: Infinity, exitS: -Infinity, lateralOffset: 14, speedLimitMs: pitLimitKmh / 3.6 };
  const preliminary = new TrackSpline(points, [], pitBase, 40);
  const length = preliminary.totalLength;
  const kerbs: KerbZone[] = [];
  let start = 0;
  let active: KerbZone['side'] | undefined;
  for (const sample of preliminary.samples) {
    const side = Math.abs(sample.curvature) > 0.0045
      ? sample.curvature > 0 ? 'right' : 'left' : undefined;
    if (side === active) continue;
    if (active && sample.s - start > 12) {
      kerbs.push({ startS: start, endS: sample.s, side: active });
      kerbs.push({ startS: sample.s + 3, endS: Math.min(length, sample.s + 27), side: active === 'left' ? 'right' : 'left' });
    }
    start = sample.s;
    active = side;
  }

  const startS = -243;
  const endS = 250;
  const path = Array.from({ length: 125 }, (_, i) => {
    const s = startS + (endS - startS) * i / 124;
    const { pos, right } = preliminary.getInterpolatedAtS(s);
    const offset = 14 * smoothstep(-243, -158, s) - 11 * smoothstep(132, 250, s);
    return { x: pos.x + right.x * offset, y: pos.y + right.y * offset, z: pos.z + right.z * offset };
  });
  return new TrackSpline(points, kerbs, {
    ...pitBase,
    entryS: length + startS - 6,
    exitS: endS,
    path,
    halfWidth: 4.3,
    apron: [[91, 4.3], [114, 9.5], [355, 9.5], [381, 4.3]],
    boxOffset: 5.0,
    boxes: { firstS: 131, spacingM: 23 },
    garageDepth: 8,
    garageBarrierOffset: 32,
    wall: { beforeFinish: 162, afterFinish: 128, shoulderM: 2.0 },
    speedControl: [83, 386],
    mergeS: 457,
  }, 40);
}

export const createPortoCircuit = () => buildGtCircuit(PORTO, PORTO_INFO.pitLimitKmh);
export const createMoorlandCircuit = () => buildGtCircuit(MOORLAND, MOORLAND_INFO.pitLimitKmh);
