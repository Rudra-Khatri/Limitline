import { clamp, lerp, smoothstep } from '../core/math';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';

export interface EngineAcousticProfile {
  cylinders: number;
  pitchScale: number;
  subGain: number;
  growlGain: number;
  chestHz: number;
  barkHz: number;
  hasTurbo: boolean;
  turboLevel: number;
  gearWhineLevel: number;
  crackleRate: number;
  boomPitch: number;
  boomWeight: number;
}

export type ExhaustBurstKind = 'downshift-boom' | 'limiter-bang' | 'upshift-crack' | 'pop' | 'crackle';

export interface ExhaustBurstEvent {
  kind: ExhaustBurstKind;
  intensity: number;
  delaySec: number;
}

export interface ExhaustVoiceState {
  exhaustHeat: number;
  boost: number;
  lastThrottle: number;
  lastRpm: number;
  lastGear?: number;
  lastSpeedMs: number;
  speedChangeMs2: number;
  topSpeedBlend: number;
  downshiftBlipUntil: number;
  blipPeak: number;
  nextOverrunAt: number;
  nextLimiterAt: number;
}

export interface ExhaustStepInput {
  rpm: number;
  throttle: number;
  ignition: number;
  speedMs: number;
  wheelspin: number;
  gear: number;
  gtTopGear?: boolean;
  dt: number;
  now: number;
  profile: EngineAcousticProfile;
  random?: () => number;
}

export interface ExhaustStepResult {
  bursts: ExhaustBurstEvent[];
  blipEnvelope: number;
  limiterActive: number;
  topSpeedBlend: number;
  bovStrength: number;
  burnoutIntensity: number;
}

export function createExhaustVoiceState(): ExhaustVoiceState {
  return {
    exhaustHeat: 0,
    boost: 0,
    lastThrottle: 0,
    lastRpm: 0,
    lastGear: undefined,
    lastSpeedMs: 0,
    speedChangeMs2: 0,
    topSpeedBlend: 0,
    downshiftBlipUntil: -Infinity,
    blipPeak: 0,
    nextOverrunAt: 0,
    nextLimiterAt: 0,
  };
}

const CAR_ACOUSTIC_PROFILES: Partial<Record<string, EngineAcousticProfile>> = {
  // Naturally aspirated V12
  'ferrari-812-superfast': {
    cylinders: 12, pitchScale: 1.15, subGain: 0.52, growlGain: 0.40,
    chestHz: 260, barkHz: 2450, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.44, crackleRate: 1.14, boomPitch: 1.08, boomWeight: 1.08,
  },
  // Naturally aspirated V10
  'lamborghini-huracan-gt3': {
    cylinders: 10, pitchScale: 1.10, subGain: 0.56, growlGain: 0.43,
    chestHz: 242, barkHz: 2240, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.64, crackleRate: 1.32, boomPitch: 1.04, boomWeight: 1.16,
  },
  'audi-r8-lms-evo': {
    cylinders: 10, pitchScale: 1.06, subGain: 0.60, growlGain: 0.45,
    chestHz: 222, barkHz: 1960, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.58, crackleRate: 1.18, boomPitch: 0.99, boomWeight: 1.18,
  },
  // Naturally aspirated flat-six
  'porsche-992-gt3-r': {
    cylinders: 6, pitchScale: 1.08, subGain: 0.50, growlGain: 0.37,
    chestHz: 242, barkHz: 2380, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.72, crackleRate: 1.30, boomPitch: 1.04, boomWeight: 1.06,
  },
  'porsche-911-gt3-rs': {
    cylinders: 6, pitchScale: 1.05, subGain: 0.53, growlGain: 0.38,
    chestHz: 226, barkHz: 2020, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.52, crackleRate: 1.22, boomPitch: 1.00, boomWeight: 1.08,
  },
  'veloce-gt': {
    cylinders: 6, pitchScale: 1.04, subGain: 0.54, growlGain: 0.38,
    chestHz: 225, barkHz: 1950, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.58, crackleRate: 1.18, boomPitch: 1.00, boomWeight: 1.08,
  },
  // Flat-plane naturally aspirated V8
  'corvette-c8r-gt3': {
    cylinders: 8, pitchScale: 1.02, subGain: 0.60, growlGain: 0.50,
    chestHz: 215, barkHz: 2180, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.58, crackleRate: 1.38, boomPitch: 0.96, boomWeight: 1.22,
  },
  // Cross-plane naturally aspirated V8s
  'mercedes-amg-gt3': {
    cylinders: 8, pitchScale: 0.81, subGain: 0.92, growlGain: 0.54,
    chestHz: 142, barkHz: 1260, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.46, crackleRate: 1.42, boomPitch: 0.74, boomWeight: 1.48,
  },
  'ford-mustang-gt3': {
    cylinders: 8, pitchScale: 0.85, subGain: 0.84, growlGain: 0.52,
    chestHz: 158, barkHz: 1520, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.50, crackleRate: 1.35, boomPitch: 0.79, boomWeight: 1.38,
  },
  'lexus-rc-f-gt3': {
    cylinders: 8, pitchScale: 0.89, subGain: 0.79, growlGain: 0.48,
    chestHz: 174, barkHz: 1590, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.52, crackleRate: 1.24, boomPitch: 0.84, boomWeight: 1.30,
  },
  'bmw-z4-gt3': {
    cylinders: 8, pitchScale: 0.96, subGain: 0.68, growlGain: 0.46,
    chestHz: 198, barkHz: 1890, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.60, crackleRate: 1.34, boomPitch: 0.91, boomWeight: 1.20,
  },
  'arden-gt': {
    cylinders: 8, pitchScale: 0.87, subGain: 0.82, growlGain: 0.48,
    chestHz: 165, barkHz: 1450, hasTurbo: false, turboLevel: 0,
    gearWhineLevel: 0.50, crackleRate: 1.28, boomPitch: 0.82, boomWeight: 1.35,
  },
  // Twin-turbo inline-6 & V6
  'bmw-m4-gt3-evo': {
    cylinders: 6, pitchScale: 0.99, subGain: 0.68, growlGain: 0.42,
    chestHz: 198, barkHz: 1760, hasTurbo: true, turboLevel: 0.76,
    gearWhineLevel: 0.56, crackleRate: 1.38, boomPitch: 0.92, boomWeight: 1.24,
  },
  'ferrari-296-gt3': {
    cylinders: 6, pitchScale: 1.05, subGain: 0.62, growlGain: 0.40,
    chestHz: 218, barkHz: 1980, hasTurbo: true, turboLevel: 0.68,
    gearWhineLevel: 0.58, crackleRate: 1.30, boomPitch: 0.96, boomWeight: 1.18,
  },
  'gt-r': {
    cylinders: 6, pitchScale: 0.94, subGain: 0.76, growlGain: 0.46,
    chestHz: 176, barkHz: 1580, hasTurbo: true, turboLevel: 0.80,
    gearWhineLevel: 0.52, crackleRate: 1.36, boomPitch: 0.86, boomWeight: 1.30,
  },
  // Twin-turbo V8s (flat-plane & cross-plane)
  'mclaren-720s-gt3': {
    cylinders: 8, pitchScale: 0.97, subGain: 0.66, growlGain: 0.44,
    chestHz: 192, barkHz: 1820, hasTurbo: true, turboLevel: 0.72,
    gearWhineLevel: 0.54, crackleRate: 1.34, boomPitch: 0.90, boomWeight: 1.24,
  },
  'ferrari-488-gt3': {
    cylinders: 8, pitchScale: 1.01, subGain: 0.62, growlGain: 0.43,
    chestHz: 208, barkHz: 1940, hasTurbo: true, turboLevel: 0.66,
    gearWhineLevel: 0.56, crackleRate: 1.28, boomPitch: 0.94, boomWeight: 1.20,
  },
  'bentley-continental-gt3': {
    cylinders: 8, pitchScale: 0.84, subGain: 0.88, growlGain: 0.50,
    chestHz: 152, barkHz: 1320, hasTurbo: true, turboLevel: 0.58,
    gearWhineLevel: 0.44, crackleRate: 1.40, boomPitch: 0.78, boomWeight: 1.40,
  },
  // Turbo flat-four boxer
  'subaru-brz-gt300': {
    cylinders: 4, pitchScale: 0.88, subGain: 0.82, growlGain: 0.50,
    chestHz: 162, barkHz: 1540, hasTurbo: true, turboLevel: 0.86,
    gearWhineLevel: 0.55, crackleRate: 1.48, boomPitch: 0.86, boomWeight: 1.32,
  },
};

export function engineAcousticProfile(spec: VehiclePhysicalSpec): EngineAcousticProfile {
  const exact = CAR_ACOUSTIC_PROFILES[spec.id];
  if (exact) return exact;

  const label = spec.engineLabel.toLowerCase();
  const hasTurbo = spec.engineFamily === 'gt-r' || spec.id === 'gt-r' || label.includes('turbo');

  if (label.includes('v12')) {
    return {
      cylinders: 12,
      pitchScale: 1.11,
      subGain: 0.56,
      growlGain: 0.42,
      chestHz: 245,
      barkHz: 2150,
      hasTurbo: false,
      turboLevel: 0,
      gearWhineLevel: 0.42,
      crackleRate: 1.12,
      boomPitch: 1.05,
      boomWeight: 1.12,
    };
  }

  if (label.includes('v10')) {
    return {
      cylinders: 10,
      pitchScale: 1.08,
      subGain: 0.58,
      growlGain: 0.44,
      chestHz: 235,
      barkHz: 2050,
      hasTurbo: false,
      turboLevel: 0,
      gearWhineLevel: 0.62,
      crackleRate: 1.25,
      boomPitch: 1.02,
      boomWeight: 1.16,
    };
  }

  if (label.includes('flat-six') || spec.engineFamily === 'veloce-gt' || spec.id === 'veloce-gt') {
    return {
      cylinders: 6,
      pitchScale: 1.04,
      subGain: 0.54,
      growlGain: 0.38,
      chestHz: 225,
      barkHz: 1950,
      hasTurbo: false,
      turboLevel: 0,
      gearWhineLevel: 0.58,
      crackleRate: 1.18,
      boomPitch: 1.0,
      boomWeight: 1.08,
    };
  }

  if (hasTurbo) {
    const cylinders = label.includes('v8') ? 8 : label.includes('four') ? 4 : 6;
    return {
      cylinders,
      pitchScale: cylinders === 8 ? 0.93 : 0.96,
      subGain: 0.74,
      growlGain: 0.45,
      chestHz: 185,
      barkHz: 1650,
      hasTurbo: true,
      turboLevel: cylinders === 8 ? 0.60 : 0.74,
      gearWhineLevel: 0.52,
      crackleRate: 1.35,
      boomPitch: 0.88,
      boomWeight: 1.28,
    };
  }

  // Naturally aspirated V8 muscle/GT3 roar
  return {
    cylinders: 8,
    pitchScale: 0.87,
    subGain: 0.82,
    growlGain: 0.48,
    chestHz: 165,
    barkHz: 1450,
    hasTurbo: false,
    turboLevel: 0,
    gearWhineLevel: 0.50,
    crackleRate: 1.28,
    boomPitch: 0.82,
    boomWeight: 1.35,
  };
}

export function createExhaustStep() {
  return {
    bursts: [] as ExhaustBurstEvent[], blipEnvelope: 0, limiterActive: 0, topSpeedBlend: 0, bovStrength: 0,
    burnoutIntensity: 0,
  };
}

export function stepExhaustVoice(state: ExhaustVoiceState, input: ExhaustStepInput, out = createExhaustStep()): ExhaustStepResult {
  const { rpm, throttle, ignition, speedMs, wheelspin, gear, dt, now, profile } = input;
  const rng = input.random ?? Math.random;
  const bursts = out.bursts;
  bursts.length = 0;

  const burnoutIntensity = clamp(
    smoothstep(0.16, 0.55, wheelspin) * smoothstep(0.35, 0.85, throttle) * (1 - smoothstep(14, 34, speedMs)),
    0,
    1,
  );
  // At sustained road speed the final gear can sit on a small torque cut. It
  // should sound like a loaded engine at steady RPM, without a loop of limiter bangs.
  const prevGear = state.lastGear;
  if (input.gtTopGear && prevGear === gear) {
    const speedChange = Math.abs(speedMs - state.lastSpeedMs) / Math.max(0.005, dt);
    const blend = 1 - Math.exp(-dt * 5);
    state.speedChangeMs2 = lerp(state.speedChangeMs2, speedChange, blend);
    const steady = (1 - smoothstep(0.15, 0.65, state.speedChangeMs2))
      * smoothstep(50, 65, speedMs) * smoothstep(0.87, 0.94, rpm)
      * smoothstep(0.65, 0.90, throttle) * smoothstep(0.35, 0.72, ignition);
    state.topSpeedBlend = lerp(state.topSpeedBlend, steady, blend);
  } else {
    state.speedChangeMs2 = 0;
    state.topSpeedBlend = 0;
  }
  state.lastSpeedMs = speedMs;
  const limiterActive = rpm > 0.91 && ignition < 0.92
    ? clamp((0.95 - ignition) * 1.6 + smoothstep(0.92, 1.0, rpm) * 0.55, 0, 1)
      * (1 - smoothstep(0.12, 0.72, state.topSpeedBlend))
    : 0;

  // Track exhaust header temperature so hot exhaust pops aggressively on overrun & shifts.
  const heatBuild = throttle * (0.25 + 0.75 * rpm) * 0.65 + burnoutIntensity * 0.9 + limiterActive * 0.8;
  const heatCool = (0.14 + 0.10 * smoothstep(10, 65, speedMs)) * (1 - throttle * 0.6);
  state.exhaustHeat = clamp(state.exhaustHeat + (heatBuild - heatCool) * dt, 0, 1);

  // Model turbo spool and blow-off pressure release on sudden throttle lift.
  let bovStrength = 0;
  if (profile.hasTurbo) {
    const targetBoost = throttle * smoothstep(0.14, 0.68, rpm);
    const rate = targetBoost > state.boost ? 4.8 : 6.2;
    const prevBoost = state.boost;
    state.boost = clamp(state.boost + (targetBoost - state.boost) * clamp(dt * rate, 0, 1), 0, 1);
    const liftDrop = state.lastThrottle - throttle;
    if (prevBoost > 0.30 && liftDrop > 0.18) {
      bovStrength = clamp(prevBoost * liftDrop * 1.45, 0.18, 1);
    }
  } else {
    state.boost = 0;
  }

  // Gear shift events: explosive downshift boom + trailing pops, or crisp upshift ignition-cut crack.
  if (prevGear !== undefined && prevGear > 0 && gear > 0 && gear !== prevGear) {
    if (gear < prevGear) {
      state.downshiftBlipUntil = now + 0.24;
      state.blipPeak = clamp(0.66 + 0.34 * rpm, 0.66, 1.0);
      state.exhaustHeat = Math.min(1, state.exhaustHeat + 0.18);
      const boomIntensity = clamp((0.82 + 0.38 * rpm) * profile.boomWeight, 0.75, 1.35);
      bursts.push({ kind: 'downshift-boom', intensity: boomIntensity, delaySec: 0 });
      if (rpm > 0.26) {
        bursts.push({ kind: 'pop', intensity: clamp(0.55 + 0.38 * rpm, 0.45, 1.0), delaySec: 0.055 + rng() * 0.03 });
      }
      if (rpm > 0.52) {
        bursts.push({ kind: 'crackle', intensity: clamp(0.45 + 0.35 * rpm, 0.4, 0.9), delaySec: 0.12 + rng() * 0.05 });
      }
    } else if (throttle > 0.32 || rpm > 0.52) {
      const crackIntensity = clamp((0.48 + 0.46 * throttle + 0.22 * rpm) * Math.sqrt(profile.boomWeight), 0.4, 1.15);
      bursts.push({ kind: 'upshift-crack', intensity: crackIntensity, delaySec: 0 });
      if (throttle > 0.78 && rpm > 0.78 && rng() < 0.55) {
        bursts.push({ kind: 'pop', intensity: crackIntensity * 0.72, delaySec: 0.048 + rng() * 0.025 });
      }
    }
  }
  state.lastGear = gear;

  // Sudden throttle snap-shut after revving or accelerating triggers immediate exhaust backfire pop.
  const liftDelta = state.lastThrottle - throttle;
  if (liftDelta > 0.15 && rpm > 0.22) {
    const snapIntensity = clamp((liftDelta * 0.85 + rpm * 0.45 + state.exhaustHeat * 0.30) * profile.boomWeight, 0.35, 1.2);
    bursts.push({ kind: snapIntensity > 0.72 ? 'pop' : 'crackle', intensity: snapIntensity, delaySec: 0.01 });
    if (rpm > 0.45) {
      bursts.push({ kind: 'crackle', intensity: snapIntensity * 0.78, delaySec: 0.065 + rng() * 0.045 });
    }
    state.nextOverrunAt = now + (0.09 + rng() * 0.07) / profile.crackleRate;
  }

  // Sustained overrun burble & crackles while decelerating or falling from a rev.
  const revFalling = state.lastRpm - rpm > 0.004;
  const overrunActive = throttle < 0.14 && rpm > 0.23 && (state.exhaustHeat > 0.09 || rpm > 0.42 || revFalling);
  if (overrunActive && now >= state.nextOverrunAt) {
    const heatFactor = 0.42 + 0.58 * Math.max(state.exhaustHeat, rpm * 0.65);
    const popChance = clamp((0.25 + 0.45 * rpm) * profile.crackleRate, 0.2, 0.85);
    const kind: ExhaustBurstKind = rng() < popChance * 0.45 ? 'pop' : 'crackle';
    const intensity = clamp((0.32 + 0.46 * rpm) * heatFactor * profile.boomWeight, 0.28, 1.05);
    bursts.push({ kind, intensity, delaySec: rng() * 0.025 });
    if (rpm > 0.52 && rng() < 0.48) {
      bursts.push({ kind: 'crackle', intensity: intensity * 0.72, delaySec: 0.032 + rng() * 0.03 });
    }
    const baseInterval = lerp(0.165, 0.048, clamp((rpm - 0.2) / 0.75, 0, 1));
    state.nextOverrunAt = now + (baseInterval * (0.65 + rng() * 0.85)) / profile.crackleRate;
  }

  // Rev-limiter & burnout exhaust gunfire bangs.
  const limiterBangZone = limiterActive > 0.18 || (burnoutIntensity > 0.25 && rpm > 0.84 && throttle > 0.55);
  if (limiterBangZone && now >= state.nextLimiterAt) {
    const bangIntensity = clamp((0.68 + 0.35 * burnoutIntensity + 0.22 * limiterActive) * profile.boomWeight, 0.6, 1.32);
    bursts.push({ kind: 'limiter-bang', intensity: bangIntensity, delaySec: rng() * 0.015 });
    if (burnoutIntensity > 0.35 && rng() < 0.6) {
      bursts.push({ kind: 'pop', intensity: bangIntensity * 0.75, delaySec: 0.038 + rng() * 0.025 });
    }
    const interval = burnoutIntensity > 0.25 ? 0.068 + rng() * 0.048 : 0.075 + rng() * 0.055;
    state.nextLimiterAt = now + interval / Math.sqrt(profile.crackleRate);
  }

  const blipRemaining = clamp((state.downshiftBlipUntil - now) / 0.24, 0, 1);
  const blipEnvelope = blipRemaining > 0 ? state.blipPeak * Math.sin(blipRemaining * Math.PI * 0.5) : 0;

  state.lastThrottle = throttle;
  state.lastRpm = rpm;

  out.blipEnvelope = blipEnvelope;
  out.limiterActive = limiterActive;
  out.topSpeedBlend = state.topSpeedBlend;
  out.bovStrength = bovStrength;
  out.burnoutIntensity = burnoutIntensity;
  return out;
}

export interface DynamicEngineTone {
  effectiveThrottle: number;
  lowpassHz: number;
  bassDb: number;
  chestDb: number;
  barkDb: number;
  ignitionGain: number;
  firingHz: number;
  subHz: number;
  roarNoiseGain: number;
  subOscGain: number;
  growlOscGain: number;
}

export function createTone() {
  return {
    effectiveThrottle: 0, lowpassHz: 0, bassDb: 0, chestDb: 0, barkDb: 0,
    ignitionGain: 0, firingHz: 0, subHz: 0, roarNoiseGain: 0, subOscGain: 0,
    growlOscGain: 0,
  };
}

export function dynamicEngineTone(
  rpmActual: number,
  rpmNorm: number,
  throttle: number,
  ignition: number,
  speedMs: number,
  blipEnvelope: number,
  limiterActive: number,
  burnoutIntensity: number,
  profile: EngineAcousticProfile,
  now: number,
  out = createTone(),
): DynamicEngineTone {
  // On downshifts (or the brief shift-cut while off-throttle into a braking zone),
  // spike the effective throttle for the acoustic mix and never muffle the ignition path.
  const effectiveThrottle = clamp(Math.max(throttle, blipEnvelope * 0.90), 0, 1);
  const offThrottleShiftCut = throttle < 0.25 && ignition < 0.35 && speedMs > 5;
  const safeIgnition = blipEnvelope > 0.04 || offThrottleShiftCut ? Math.max(ignition, 0.94) : ignition;

  // Keep overrun open with RPM so engine braking has metallic rasp instead of 650Hz mud,
  // and open wide on throttle and downshift blips for maximum roar.
  const overrunCutoff = lerp(1750, 5600, smoothstep(0.08, 0.85, rpmNorm));
  const loadCutoff = lerp(4200, 14000, clamp(effectiveThrottle * 0.62 + rpmNorm * 0.38, 0, 1));
  const lowpassHz = clamp(
    Math.max(lerp(overrunCutoff, loadCutoff, smoothstep(0.05, 0.32, effectiveThrottle)), blipEnvelope * 12500),
    1500,
    15500,
  );

  const loadEnergy = clamp(effectiveThrottle * 0.72 + rpmNorm * 0.28 + burnoutIntensity * 0.25, 0, 1.25);
  const bassDb = clamp(4.5 + 8.5 * effectiveThrottle + 4.5 * blipEnvelope + 2.5 * burnoutIntensity, 4, 15);
  const chestDb = clamp(2.0 + 5.8 * loadEnergy + 4.0 * blipEnvelope, 1.5, 10.5);
  const barkDb = clamp(1.5 + 6.5 * (effectiveThrottle * 0.6 + rpmNorm * 0.4) + 4.5 * blipEnvelope, 1.0, 10.0);

  // Rhythmic rev-limiter staccato gate when bouncing off redline.
  let limiterGate = 1;
  if (limiterActive > 0.05) {
    const cutHz = 19 + 8 * rpmNorm;
    const pulse = 0.5 + 0.5 * Math.sin(2 * Math.PI * cutHz * now);
    const floor = lerp(0.55, 0.14, limiterActive);
    limiterGate = pulse > 0.42 ? 1.08 : floor;
  }

  const ignitionGain = clamp(
    (0.14 + 0.86 * safeIgnition ** 0.55) * limiterGate * (1 + 0.22 * blipEnvelope),
    0.10,
    1.35,
  );

  const firingHz = clamp((rpmActual / 60) * (profile.cylinders * 0.5), 28, 950);
  const subHz = clamp(firingHz * 0.5, 24, 320);
  const subOscGain = profile.subGain * (0.28 + 0.72 * clamp(effectiveThrottle * 0.7 + rpmNorm * 0.3 + blipEnvelope * 0.65, 0, 1));
  const growlOscGain = profile.growlGain * (0.18 + 0.82 * clamp(effectiveThrottle * 0.65 + rpmNorm * 0.35 + blipEnvelope * 0.55, 0, 1));
  const roarNoiseGain = (0.08 + 0.34 * effectiveThrottle * smoothstep(0.12, 0.95, rpmNorm) + 0.22 * blipEnvelope + 0.16 * burnoutIntensity);

  out.effectiveThrottle = effectiveThrottle;
  out.lowpassHz = lowpassHz;
  out.bassDb = bassDb;
  out.chestDb = chestDb;
  out.barkDb = barkDb;
  out.ignitionGain = ignitionGain;
  out.firingHz = firingHz;
  out.subHz = subHz;
  out.roarNoiseGain = roarNoiseGain;
  out.subOscGain = subOscGain;
  out.growlOscGain = growlOscGain;
  return out;
}
