import type { RosterCarId } from './vehicleConfig';

interface GtEngine {
  peakKw: number;
  powerRpm: number;
  torqueRpm: number;
  limitRpm: number;
  lowEnd: number;
  gearingKmh: number;
  drag: number;
  downforce: number;
}

// Limitline's dry race trim. Rev ranges are informed by manufacturer and
// competition data. Power and aero trims bring the mixed GT field closer together.
export const GT_PERFORMANCE: Record<RosterCarId | 'gt-r', GtEngine> = {
  'gt-r':                    { peakKw: 398, powerRpm: 6700, torqueRpm: 4850, limitRpm: 7800, lowEnd: .66, gearingKmh: 287, drag: 1.02, downforce: 1.00 },
  'mercedes-amg-gt3':        { peakKw: 402, powerRpm: 6750, torqueRpm: 5050, limitRpm: 7700, lowEnd: .78, gearingKmh: 286, drag: 1.00, downforce: 1.02 },
  'bmw-m4-gt3-evo':          { peakKw: 411, powerRpm: 7100, torqueRpm: 4650, limitRpm: 8000, lowEnd: .72, gearingKmh: 290, drag: 1.03, downforce: 1.04 },
  'lamborghini-huracan-gt3': { peakKw: 400, powerRpm: 8050, torqueRpm: 6250, limitRpm: 8500, lowEnd: .57, gearingKmh: 282, drag: 1.02, downforce: 1.09 },
  'mclaren-720s-gt3':        { peakKw: 401, powerRpm: 7300, torqueRpm: 5200, limitRpm: 8100, lowEnd: .64, gearingKmh: 285, drag: 1.04, downforce: 1.07 },
  'porsche-992-gt3-r':       { peakKw: 394, powerRpm: 8450, torqueRpm: 6650, limitRpm: 9250, lowEnd: .56, gearingKmh: 281, drag: 1.02, downforce: 1.07 },
  'porsche-911-gt3-rs':      { peakKw: 386, powerRpm: 8500, torqueRpm: 6300, limitRpm: 9000, lowEnd: .59, gearingKmh: 296, drag: .98, downforce: 1.12 },
  'bmw-z4-gt3':              { peakKw: 391, powerRpm: 7550, torqueRpm: 6000, limitRpm: 8300, lowEnd: .59, gearingKmh: 281, drag: 1.03, downforce: 1.03 },
  'lexus-rc-f-gt3':          { peakKw: 399, powerRpm: 6750, torqueRpm: 5100, limitRpm: 7200, lowEnd: .70, gearingKmh: 287, drag: .99, downforce: .99 },
  'audi-r8-lms-evo':         { peakKw: 398, powerRpm: 7900, torqueRpm: 6050, limitRpm: 8550, lowEnd: .60, gearingKmh: 284, drag: 1.01, downforce: 1.05 },
  'bentley-continental-gt3': { peakKw: 408, powerRpm: 6800, torqueRpm: 4800, limitRpm: 7500, lowEnd: .75, gearingKmh: 289, drag: 1.00, downforce: .98 },
  'corvette-c8r-gt3':        { peakKw: 398, powerRpm: 7400, torqueRpm: 5750, limitRpm: 8000, lowEnd: .65, gearingKmh: 285, drag: 1.02, downforce: 1.05 },
  'ferrari-296-gt3':         { peakKw: 409, powerRpm: 7250, torqueRpm: 5500, limitRpm: 8000, lowEnd: .71, gearingKmh: 287, drag: 1.02, downforce: 1.07 },
  'ferrari-488-gt3':         { peakKw: 402, powerRpm: 7050, torqueRpm: 4950, limitRpm: 7800, lowEnd: .74, gearingKmh: 284, drag: 1.02, downforce: 1.05 },
  'ferrari-812-superfast':   { peakKw: 423, powerRpm: 8250, torqueRpm: 6600, limitRpm: 8900, lowEnd: .64, gearingKmh: 292, drag: .99, downforce: 1.02 },
  'ford-mustang-gt3':        { peakKw: 407, powerRpm: 7530, torqueRpm: 5710, limitRpm: 8250, lowEnd: .72, gearingKmh: 290, drag: 1.01, downforce: 1.01 },
  'subaru-brz-gt300':        { peakKw: 378, powerRpm: 6250, torqueRpm: 4700, limitRpm: 7150, lowEnd: .65, gearingKmh: 274, drag: .98, downforce: 1.08 },
};

export function gtPowertrain(id: keyof typeof GT_PERFORMANCE, rearRadius: number, topRatio: number) {
  const { peakKw, powerRpm, torqueRpm, limitRpm, lowEnd, gearingKmh, drag, downforce } = GT_PERFORMANCE[id];
  const peakPowerTorque = peakKw * 30_000 / (Math.PI * powerRpm);
  const peakTorque = peakPowerTorque * (1.10 + (1 - torqueRpm / powerRpm) * .32);
  const idleRpm = Math.round(limitRpm * .165 / 50) * 50;
  return {
    iceTorqueCurve: [
      [idleRpm, peakTorque * .30], [2300, peakTorque * lowEnd],
      [Math.round(torqueRpm * .76), peakTorque * (.83 + lowEnd * .11)],
      [torqueRpm, peakTorque], [powerRpm, peakPowerTorque],
      [limitRpm, peakPowerTorque * (powerRpm / limitRpm) * .93], [limitRpm + 350, 0],
    ] as const,
    idleRpm,
    limiterRpm: limitRpm,
    shiftUpRpm: limitRpm - 160,
    shiftDownRpm: Math.round((torqueRpm * .88) / 50) * 50,
    baseFinalDrive: limitRpm * Math.PI * rearRadius * .12 / (gearingKmh * topRatio),
    aeroDragScale: drag,
    aeroDownforceScale: downforce,
  };
}
