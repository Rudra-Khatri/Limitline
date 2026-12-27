import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';
import { engineAcousticProfile } from './exhaustAcoustics';

// Design values at 6000 RPM, not measurements. The two banks have different
// path lengths and gains. Cross-plane engines group consecutive pulses.
type Voice = [bankOrder: string, bankBalance: number, pipeHz: number, intakeHz: number, edge: number];
const cross = '01101001', even = '01010101', six = '010101';
const voices: Record<string, Voice> = {
  'gt-r': [six, .58, 255, 910, .42],
  'veloce-gt': [six, .78, 365, 1550, .85],
  'arden-gt': [cross, .42, 245, 890, .65],
  'mercedes-amg-gt3': [cross, .28, 185, 780, .52],
  'bmw-m4-gt3-evo': ['001101', .78, 305, 1190, .38],
  'lamborghini-huracan-gt3': ['0101010101', .72, 515, 2010, .97],
  'mclaren-720s-gt3': [even, .74, 430, 1580, .62],
  'porsche-992-gt3-r': [six, .54, 320, 1810, 1],
  'porsche-911-gt3-rs': [six, .82, 395, 1480, .70],
  'bmw-z4-gt3': [cross, .59, 340, 1230, .86],
  'lexus-rc-f-gt3': [cross, .46, 285, 1010, .71],
  'audi-r8-lms-evo': ['0101010101', .46, 440, 1490, .76],
  'bentley-continental-gt3': [cross, .38, 205, 730, .32],
  'corvette-c8r-gt3': [even, .48, 370, 1240, .92],
  'ferrari-296-gt3': [six, .74, 345, 1520, .68],
  'ferrari-488-gt3': [even, .63, 490, 1690, .74],
  'ferrari-812-superfast': ['010101010101', .77, 590, 1830, .91],
  'ford-mustang-gt3': [cross, .31, 225, 970, .84],
  'subaru-brz-gt300': ['0011', .52, 215, 865, .45],
};

export const referenceRpm = 6000;
export function gtCycles(spec: VehiclePhysicalSpec, sampleRate: number) {
  const { cylinders } = engineAcousticProfile(spec);
  const [order, balance, pipe, intake, edge] = voices[spec.id] ?? voices['gt-r'];
  const cycles = 24;
  const length = Math.round(sampleRate * cycles * 120 / referenceRpm);
  const spacing = length / (cycles * cylinders);
  let seed = pipe * 12345;
  const variation = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 2147483648);
  // Reuse one pressure impulse per path. Wrap the tails over the loop
  // boundary so the crank never misses a firing event, even at idle.
  return [pipe, intake, pipe * .74].map((hz, layer) => {
    const pcm = new Float32Array(length);
    const kernel = new Float32Array(Math.ceil(sampleRate * .017));
    for (let i = 0; i < kernel.length; i++) {
      const t = i / sampleRate;
      const phase = 2 * Math.PI * hz * t;
      const body = Math.sin(phase) * Math.exp(-t * (layer === 1 ? 890 : 440));
      const rasp = Math.sin(phase * 3.23) * Math.exp(-t * 1650);
      kernel[i] = body + edge * (layer === 2 ? .18 : .58) * rasp;
    }
    for (let i = 0; i < cycles * cylinders; i++) {
      const bank = order[i % order.length] === '1';
      const path = bank ? (layer === 1 ? .035 : .19 + .18 * (1 - balance)) : 0;
      const start = Math.round((i + path + .035 * Math.sin(i % cylinders * 4) + .025 * variation()) * spacing);
      const strength = (bank ? balance : 1) * (1 + variation() * (layer === 2 ? .44 : .15));
      for (let j = 0; j < kernel.length; j++) pcm[(length + start + j) % length] += kernel[j] * strength;
    }
    const mean = pcm.reduce((sum, n) => sum + n, 0) / length;
    const rms = Math.sqrt(pcm.reduce((sum, n) => sum + (n - mean) ** 2, 0) / length);
    const scale = (layer === 1 ? .062 * edge : .16) / rms;
    for (let i = 0; i < length; i++) pcm[i] = (pcm[i] - mean) * scale;
    return pcm;
  });
}

export function gtMix(load: number, revs: number, interior: boolean, weights = [0, 0, 0]) {
  weights[0] = (.37 + .63 * Math.sqrt(load)) * (interior ? .77 : 1);
  weights[1] = load * (.32 + .88 * revs) * (interior ? 1.45 : 1);
  weights[2] = (1 - load) ** 2 * (.23 + .32 * revs);
  return weights;
}
