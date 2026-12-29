import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';
import { engineAcousticProfile } from './exhaustAcoustics';

type EngineArch = 'cross' | 'flat8' | 'flat6' | 'i6' | 'v6' | 'v10' | 'v12' | 'boxer4';
// Design values at 6000 RPM, not measurements. Each engine carries its crank
// bank order, left/right collector balance, primary exhaust pipe mode, airbox
// intake resonance, harmonic edge, and unequal-length header timing spread.
type Voice = [arch: EngineArch, bankOrder: string, bankBalance: number, pipeHz: number, intakeHz: number, edge: number, headerSpread: number];
const cross = '01101001', even = '01010101', six = '010101';
const voices: Record<string, Voice> = {
  'gt-r':                    ['v6',     six,          .58, 255,  920, .44, .038],
  'veloce-gt':               ['flat6',  six,          .78, 365, 1550, .85, .022],
  'arden-gt':                ['cross',  cross,        .42, 245,  890, .65, .052],
  'mercedes-amg-gt3':        ['cross',  cross,        .28, 178,  740, .58, .072],
  'bmw-m4-gt3-evo':          ['i6',     '001101',     .78, 312, 1220, .42, .024],
  'lamborghini-huracan-gt3': ['v10',    '0101010101', .72, 520, 2040, .98, .016],
  'mclaren-720s-gt3':        ['flat8',  even,         .74, 428, 1580, .64, .020],
  'porsche-992-gt3-r':       ['flat6',  six,          .54, 338, 1880, 1.0, .026],
  'porsche-911-gt3-rs':      ['flat6',  six,          .82, 398, 1510, .72, .020],
  'bmw-z4-gt3':              ['cross',  cross,        .59, 344, 1250, .86, .036],
  'lexus-rc-f-gt3':          ['cross',  cross,        .46, 285, 1020, .71, .046],
  'audi-r8-lms-evo':         ['v10',    '0101010101', .46, 442, 1510, .78, .024],
  'bentley-continental-gt3': ['cross',  cross,        .38, 198,  710, .38, .062],
  'corvette-c8r-gt3':        ['flat8',  even,         .48, 378, 1290, .94, .018],
  'ferrari-296-gt3':         ['v6',     six,          .74, 355, 1560, .70, .018],
  'ferrari-488-gt3':         ['flat8',  even,         .63, 492, 1710, .76, .019],
  'ferrari-812-superfast':   ['v12',    '010101010101', .77, 595, 1890, .93, .014],
  'ford-mustang-gt3':        ['cross',  cross,        .31, 220,  960, .84, .068],
  'subaru-brz-gt300':        ['boxer4', '0011',       .48, 208,  865, .50, .145],
};

// Harmonic recipe per cylinder architecture: [sub, fundamental, h2, h3, odd/half-order].
const HARMONICS: Record<EngineArch, readonly [number, number, number, number, number, number]> = {
  cross:  [0.34, 0.92, 0.40, 0.22, 0.30, 1.50], // deep lope + heavy 1.5x rumble
  flat8:  [0.10, 0.85, 0.56, 0.42, 0.28, 3.92], // stinging high-rev flat-plane bark
  flat6:  [0.12, 0.88, 0.48, 0.52, 0.34, 2.98], // raspy metallic boxer-6 howl
  i6:     [0.14, 0.94, 0.34, 0.58, 0.24, 3.00], // pure singing inline-6 3rd-order
  v6:     [0.18, 0.90, 0.44, 0.38, 0.22, 2.48], // compact turbo V6 punch
  v10:    [0.08, 0.82, 0.48, 0.46, 0.44, 2.50], // unmistakable odd-order V10 wail
  v12:    [0.05, 0.78, 0.54, 0.56, 0.38, 4.02], // glassy F1-style V12 soprano
  boxer4: [0.42, 0.96, 0.36, 0.26, 0.36, 1.52], // pulsing unequal-length boxer-4 thrum
};

export const referenceRpm = 6000;
export function gtCycles(spec: VehiclePhysicalSpec, sampleRate: number) {
  const { cylinders, hasTurbo } = engineAcousticProfile(spec);
  const [arch, order, balance, pipe, intake, edge, spread] = voices[spec.id] ?? voices['gt-r'];
  const [wSub, w1, w2, w3, wChar, charRatio] = HARMONICS[arch];
  const cycles = 24;
  const length = Math.round(sampleRate * cycles * 120 / referenceRpm);
  const spacing = length / (cycles * cylinders);
  let seed = (pipe * 12345 + cylinders * 97 + intake) | 0;
  const variation = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) / 2147483648);
  const turboDamp = hasTurbo ? 0.84 : 1.0;

  // Reuse one shaped combustion impulse per acoustic path (0: exhaust pipe,
  // 1: cockpit intake/airbox, 2: off-throttle overrun resonance). Wrap tails
  // across the loop seam so the crank stays continuous at every RPM.
  return [pipe, intake, pipe * 0.72].map((hz, layer) => {
    const pcm = new Float32Array(length);
    const kernelSec = layer === 1 ? 0.015 : layer === 2 ? 0.022 : 0.019;
    const kernel = new Float32Array(Math.ceil(sampleRate * kernelSec));
    const rise = layer === 1 ? 2600 : layer === 2 ? 1200 : hasTurbo ? 1750 : 2300;
    const decay = layer === 1 ? 760 : layer === 2 ? 320 : 390 + (arch === 'v12' || arch === 'v10' ? 95 : 0);
    const raspDecay = layer === 1 ? 1250 : layer === 2 ? 980 : 1480;
    for (let i = 0; i < kernel.length; i++) {
      const t = i / sampleRate;
      const attack = 1 - Math.exp(-t * rise);
      const env = attack * Math.exp(-t * decay);
      const raspEnv = attack * Math.exp(-t * raspDecay);
      const phase = 2 * Math.PI * hz * t;
      let sample: number;
      if (layer === 1) {
        // Airbox plenum pulse with Helmholtz upper modes + soft turbo rush
        const air = Math.sin(phase) * env + 0.42 * Math.sin(phase * 1.98) * raspEnv
          + 0.24 * edge * Math.sin(phase * 3.12) * raspEnv;
        const rush = hasTurbo ? (variation() * 0.22 * Math.exp(-t * 520)) : 0;
        sample = air + rush;
      } else {
        const body = (wSub * Math.sin(phase * 0.5) + w1 * Math.sin(phase)) * env;
        const harmonics = (w2 * Math.sin(phase * 2.0) + w3 * Math.sin(phase * 3.0) * turboDamp
          + wChar * Math.sin(phase * charRatio)) * raspEnv;
        const rasp = (layer === 2 ? 0.24 : 0.52) * edge * Math.sin(phase * 3.27 + 0.35) * Math.exp(-t * 1720);
        sample = Math.tanh((body + harmonics * (layer === 2 ? 0.72 : 1.0) + rasp) * (layer === 2 ? 1.05 : 1.25));
      }
      kernel[i] = sample;
    }
    for (let i = 0; i < cycles * cylinders; i++) {
      const bank = order[i % order.length] === '1';
      const path = bank ? (layer === 1 ? 0.032 : 0.16 + 0.18 * (1 - balance)) : 0;
      const timing = path + spread * Math.sin((i % cylinders) * 3.7 + pipe * 0.01) + 0.026 * variation();
      const start = Math.round((i + timing) * spacing);
      const strength = (bank ? balance : 1) * (1 + variation() * (layer === 2 ? 0.48 : 0.16));
      for (let j = 0; j < kernel.length; j++) pcm[(length + start + j) % length] += kernel[j] * strength;
    }
    let sum = 0;
    for (let i = 0; i < length; i++) sum += pcm[i];
    const mean = sum / length;
    let sq = 0;
    for (let i = 0; i < length; i++) {
      const v = pcm[i] - mean;
      pcm[i] = v;
      sq += v * v;
    }
    const rms = Math.sqrt(sq / length) || 1;
    const scale = (layer === 1 ? 0.068 * edge : layer === 2 ? 0.155 : 0.175) / rms;
    let peak = 0;
    for (let i = 0; i < length; i++) {
      const v = pcm[i] * scale;
      const limited = Math.abs(v) > 0.76 ? Math.sign(v) * (0.76 + 0.14 * Math.tanh((Math.abs(v) - 0.76) / 0.14)) : v;
      pcm[i] = limited;
      const a = Math.abs(limited);
      if (a > peak) peak = a;
    }
    if (peak > 0.94) {
      const norm = 0.92 / peak;
      for (let i = 0; i < length; i++) pcm[i] *= norm;
    }
    // Re-center to guarantee negligible DC after soft-limiting.
    let postSum = 0;
    for (let i = 0; i < length; i++) postSum += pcm[i];
    const postMean = postSum / length;
    for (let i = 0; i < length; i++) pcm[i] -= postMean;
    return pcm;
  });
}

export function gtMix(load: number, revs: number, interior: boolean, weights = [0, 0, 0]) {
  weights[0] = (.37 + .63 * Math.sqrt(load)) * (interior ? .77 : 1);
  weights[1] = load * (.32 + .88 * revs) * (interior ? 1.45 : 1);
  weights[2] = (1 - load) ** 2 * (.23 + .32 * revs);
  return weights;
}
