import { describe, expect, it, vi } from 'vitest';
import {
  createExhaustVoiceState,
  dynamicEngineTone,
  engineAcousticProfile,
  stepExhaustVoice,
} from '../src/audio/exhaustAcoustics';
import { SoundEngine } from '../src/audio/soundEngine';
import { GT_ROSTER } from '../src/physics/gtRoster';
import { ARDEN_GT_SPEC, DEFAULT_ARDEN_GT_SETUP, GT_R_SPEC, VELOCE_GT_SPEC } from '../src/physics/vehicleConfig';
import { VehiclePhysics } from '../src/physics/vehiclePhysics';

describe('exhaust acoustics', () => {
  it('assigns distinct physical profiles across V8, V10, V12, flat-six and turbo GT cars', () => {
    const v8 = engineAcousticProfile(ARDEN_GT_SPEC);
    const gtr = engineAcousticProfile(GT_R_SPEC);
    const flat6 = engineAcousticProfile(VELOCE_GT_SPEC);
    const v10 = engineAcousticProfile(GT_ROSTER.find(([s]) => s.id === 'lamborghini-huracan-gt3')![0]);
    const v12 = engineAcousticProfile(GT_ROSTER.find(([s]) => s.id === 'ferrari-812-superfast')![0]);

    expect(v8).toMatchObject({ cylinders: 8, hasTurbo: false });
    expect(gtr).toMatchObject({ cylinders: 6, hasTurbo: true });
    expect(flat6).toMatchObject({ cylinders: 6, hasTurbo: false });
    expect(v12.pitchScale).toBeGreaterThan(v8.pitchScale);
    expect(v8.subGain).toBeGreaterThan(flat6.subGain);
    expect(v10.cylinders).toBe(10);
    expect(v12.cylinders).toBe(12);

    const cars = [ARDEN_GT_SPEC, GT_R_SPEC, VELOCE_GT_SPEC, ...GT_ROSTER.map(([s]) => s)];
    const profiles = new Set<string>();
    for (const car of cars) {
      const p = engineAcousticProfile(car);
      profiles.add(`${p.cylinders}:${p.pitchScale}:${p.chestHz}:${p.barkHz}:${p.hasTurbo}:${p.turboLevel}`);
    }
    expect(profiles.size).toBe(cars.length);

    const byId = (id: string) => engineAcousticProfile(GT_ROSTER.find(([s]) => s.id === id)![0]);
    expect(byId('corvette-c8r-gt3').barkHz).toBeGreaterThan(byId('mercedes-amg-gt3').barkHz);
    expect(byId('mercedes-amg-gt3').subGain).toBeGreaterThan(byId('bmw-z4-gt3').subGain);
    expect(byId('lamborghini-huracan-gt3').barkHz).toBeGreaterThan(byId('audi-r8-lms-evo').barkHz);
    expect(byId('porsche-992-gt3-r').barkHz).toBeGreaterThan(byId('porsche-911-gt3-rs').barkHz);
    expect(byId('subaru-brz-gt300')).toMatchObject({ cylinders: 4, hasTurbo: true });
  });

  it('triggers an explosive downshift boom and opens tone without muffling when shifting down off-throttle', () => {
    const profile = engineAcousticProfile(ARDEN_GT_SPEC);
    const state = createExhaustVoiceState();

    // Establish coasting/braking in 4th gear before the downshift.
    stepExhaustVoice(state, {
      rpm: 0.55, throttle: 0, ignition: 1, speedMs: 42, wheelspin: 0, gear: 4,
      dt: 1 / 30, now: 1.0, profile, random: () => 0.5,
    });

    // Shift down into 3rd gear with throttle closed.
    const downshift = stepExhaustVoice(state, {
      rpm: 0.78, throttle: 0, ignition: 0.05, speedMs: 40, wheelspin: 0, gear: 3,
      dt: 1 / 30, now: 1.033, profile, random: () => 0.5,
    });

    expect(downshift.bursts.some(b => b.kind === 'downshift-boom' && b.intensity >= 0.8)).toBe(true);
    expect(downshift.bursts.some(b => b.kind === 'pop' && b.delaySec > 0)).toBe(true);
    expect(downshift.blipEnvelope).toBeGreaterThan(0.5);

    const tone = dynamicEngineTone(
      6200, 0.78, 0, 0.05, 40,
      downshift.blipEnvelope, downshift.limiterActive, downshift.burnoutIntensity, profile, 1.033,
    );
    expect(tone.lowpassHz).toBeGreaterThan(8000);
    expect(tone.bassDb).toBeGreaterThan(10);
    expect(tone.ignitionGain).toBeGreaterThan(0.95);
    expect(tone.effectiveThrottle).toBeGreaterThan(0.5);
  });

  it('keeps high-RPM overrun unmuffled compared to idle while spiking roar under full throttle', () => {
    const profile = engineAcousticProfile(GT_R_SPEC);
    const idleTone = dynamicEngineTone(1100, 0, 0, 1, 0, 0, 0, 0, profile, 0);
    const overrunTone = dynamicEngineTone(6800, 0.8, 0, 1, 60, 0, 0, 0, profile, 0.5);
    const fullLoadTone = dynamicEngineTone(7600, 0.95, 1, 1, 80, 0, 0, 0, profile, 1.0);

    expect(idleTone.lowpassHz).toBeGreaterThanOrEqual(1500);
    expect(overrunTone.lowpassHz).toBeGreaterThan(4000);
    expect(fullLoadTone.lowpassHz).toBeGreaterThan(12000);
    expect(fullLoadTone.bassDb).toBeGreaterThan(idleTone.bassDb);
    expect(fullLoadTone.subOscGain).toBeGreaterThan(idleTone.subOscGain);
  });

  it('emits upshift cracks, lift-off overrun pops, turbo blow-off, and burnout/limiter bangs', () => {
    const turboProfile = engineAcousticProfile(GT_R_SPEC);
    const state = createExhaustVoiceState();

    // Build load & turbo boost in 2nd gear.
    for (let i = 0; i < 20; i++) {
      stepExhaustVoice(state, {
        rpm: 0.85, throttle: 1, ignition: 1, speedMs: 32, wheelspin: 0, gear: 2,
        dt: 1 / 30, now: i / 30, profile: turboProfile, random: () => 0.2,
      });
    }
    expect(state.exhaustHeat).toBeGreaterThan(0.3);
    expect(state.boost).toBeGreaterThan(0.5);

    // Upshift under full load -> upshift crack.
    const upshift = stepExhaustVoice(state, {
      rpm: 0.88, throttle: 1, ignition: 0.05, speedMs: 35, wheelspin: 0, gear: 3,
      dt: 1 / 30, now: 0.7, profile: turboProfile, random: () => 0.2,
    });
    expect(upshift.bursts.some(b => b.kind === 'upshift-crack')).toBe(true);

    // Snap off throttle -> immediate lift-off pops + turbo blow-off.
    const liftoff = stepExhaustVoice(state, {
      rpm: 0.78, throttle: 0, ignition: 1, speedMs: 35, wheelspin: 0, gear: 3,
      dt: 1 / 30, now: 0.74, profile: turboProfile, random: () => 0.2,
    });
    expect(liftoff.bursts.some(b => b.kind === 'pop' || b.kind === 'crackle')).toBe(true);
    expect(liftoff.bovStrength).toBeGreaterThan(0.2);

    // Sustained overrun crackles.
    const overrunBursts = [];
    for (let i = 0; i < 12; i++) {
      const res = stepExhaustVoice(state, {
        rpm: 0.72 - i * 0.02, throttle: 0, ignition: 1, speedMs: 30, wheelspin: 0, gear: 3,
        dt: 1 / 30, now: 0.8 + i / 30, profile: turboProfile, random: () => 0.1,
      });
      overrunBursts.push(...res.bursts);
    }
    expect(overrunBursts.length).toBeGreaterThan(0);

    // Burnout + rev limiter -> limiter bangs + burnout intensity.
    const burnout = stepExhaustVoice(state, {
      rpm: 0.98, throttle: 1, ignition: 0.45, speedMs: 2.5, wheelspin: 0.95, gear: 1,
      dt: 1 / 30, now: 1.5, profile: turboProfile, random: () => 0.2,
    });
    expect(burnout.burnoutIntensity).toBeGreaterThan(0.8);
    expect(burnout.limiterActive).toBeGreaterThan(0.5);
    expect(burnout.bursts.some(b => b.kind === 'limiter-bang')).toBe(true);
  });

  it.each([0.91, 1])('settles to a steady GT engine sound at top speed with ignition %s', (ignition) => {
    const state = createExhaustVoiceState();
    const profile = engineAcousticProfile(GT_R_SPEC);
    const dt = 1 / 60;
    const input = { rpm: 0.99, throttle: 1, ignition, speedMs: 73, wheelspin: 0, gear: 6,
      gtTopGear: true, dt, now: 0, profile, random: () => 0.5 };
    for (let frame = 0; frame < 60; frame++) {
      input.speedMs += 1.3 * dt;
      input.now += dt;
      const pulling = stepExhaustVoice(state, input);
      if (frame > 30) expect(pulling.topSpeedBlend).toBeLessThan(0.05);
    }

    for (let frame = 0; frame < 120; frame++) {
      input.now += dt;
      const steady = stepExhaustVoice(state, input);
      if (frame > 85) {
        expect(steady.topSpeedBlend).toBeGreaterThan(0.99);
        expect(steady.limiterActive).toBe(0);
        expect(steady.bursts).toEqual([]);
      }
    }

    const downshift = stepExhaustVoice(state, { ...input, gear: 5, gtTopGear: false, ignition: 0.05, now: input.now + 1 });
    expect(downshift.topSpeedBlend).toBe(0);
    expect(downshift.bursts.some(b => b.kind === 'downshift-boom')).toBe(true);
    const lowerGearCut = stepExhaustVoice(state, { ...input, gear: 5, gtTopGear: false, ignition: 0.72, now: input.now + 2 });
    expect(lowerGearCut.bursts.some(b => b.kind === 'limiter-bang')).toBe(true);
  });

  it('drives SoundEngine through acceleration, shifts and steady top speed', async () => {
    const param = () => ({
      value: 0,
      setTargetAtTime: vi.fn(),
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    });
    const startedSources: Array<{ playbackRate: { value: number }; onended: (() => void) | null }> = [];

    class MockAudioContext {
      sampleRate = 24000;
      state: AudioContextState = 'running';
      currentTime = 0;
      destination = {};
      resume = vi.fn(async () => { this.state = 'running'; });
      close = vi.fn(async () => { this.state = 'closed'; });
      decodeAudioData = vi.fn(async () => this.createBuffer(1, 24000));
      createBuffer(_ch: number, length: number) {
        const data = new Float32Array(length);
        return { duration: length / this.sampleRate, getChannelData: () => data };
      }
      createGain = () => ({ gain: param(), connect: vi.fn(), disconnect: vi.fn() });
      createBiquadFilter = () => ({ type: 'lowpass', frequency: param(), Q: param(), gain: param(), connect: vi.fn(), disconnect: vi.fn() });
      createStereoPanner = () => ({ pan: param(), connect: vi.fn(), disconnect: vi.fn() });
      createDelay = () => ({ delayTime: param(), connect: vi.fn(), disconnect: vi.fn() });
      createWaveShaper = () => ({ curve: null, oversample: 'none', connect: vi.fn(), disconnect: vi.fn() });
      createDynamicsCompressor = () => ({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(), connect: vi.fn() });
      createPeriodicWave = vi.fn(() => ({}));
      createOscillator = () => ({ type: 'sine', frequency: param(), setPeriodicWave: vi.fn(), connect: vi.fn(), start: vi.fn(), stop: vi.fn() });
      createBufferSource = () => {
        const src = { buffer: null, loop: false, playbackRate: param(), connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null };
        startedSources.push(src);
        return src;
      };
    }

    const mockCtx = new MockAudioContext();
    vi.stubGlobal('window', { AudioContext: vi.fn(() => mockCtx) });
    vi.stubGlobal('document', { hidden: false });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(16), { status: 200 })));

    try {
      const sound = new SoundEngine({ masterVolume: 0.8, engineVolume: 0.85, tyresVolume: 0.7, ambienceVolume: 0.65, muted: false }, ARDEN_GT_SPEC);
      await sound.resume();
      await new Promise(resolve => setTimeout(resolve, 10));

      const car = new VehiclePhysics(DEFAULT_ARDEN_GT_SETUP, undefined, ARDEN_GT_SPEC).telemetry;
      car.gear = 2;
      car.rpm = 6500;
      car.throttle = 1;
      car.speedMs = 35;

      const advance = (t: number) => {
        mockCtx.currentTime = t;
        sound.update(car, 'chase', false);
      };

      advance(0.1);
      // Upshift under load
      car.gear = 3;
      car.rpm = 7200;
      advance(0.15);
      const countAfterUpshift = startedSources.length;

      // Lift off and downshift -> downshift boom + trailing pops
      car.throttle = 0;
      car.ignitionFraction = 0.05;
      car.gear = 2;
      car.rpm = 6800;
      advance(0.20);
      expect(startedSources.length).toBeGreaterThan(countAfterUpshift);

      // At top speed a small, sustained torque cut no longer schedules bursts.
      car.throttle = car.combustionThrottle = 1;
      car.ignitionFraction = 0.91;
      car.gear = ARDEN_GT_SPEC.gearRatios.length;
      car.rpm = ARDEN_GT_SPEC.limiterRpm + 20;
      car.speedMs = 78;
      for (let frame = 1; frame <= 50; frame++) advance(0.20 + frame / 25);
      const countAtTopSpeed = startedSources.length;
      for (let frame = 51; frame <= 100; frame++) advance(0.20 + frame / 25);
      expect(startedSources).toHaveLength(countAtTopSpeed);

      // An ECU torque cut should not be heard as the driver lifting or hitting the limiter.
      car.ignitionFraction = 1;
      car.tractionControlCut = 0.55;
      advance(4.24);
      expect(startedSources).toHaveLength(countAtTopSpeed);

      // Clean up ended transient hits
      for (const s of startedSources) s.onended?.();
      sound.reset();
      sound.dispose();
      expect(mockCtx.close).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
