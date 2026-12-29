import { gtCornerOverspeed } from '../src/physics/gtBrakeAssist';
import { resolveCarPair } from '../src/physics/carCollision';
import { trafficBrakeRisk } from '../src/sim/raceControl';
import { gtContactPressure } from '../src/physics/contactMetrics';
import { gtRackRate } from '../src/input/gtSteering';
import { DigitalDrive } from '../src/input/gtSteering';
import { GT_ROSTER } from '../src/physics/gtRoster';
import { drivingAcoustics } from '../src/audio/drivingAcoustics';
import { expect, it, vi } from 'vitest';
import { clamp, quatInvRotateVec3, vec3 } from '../src/core/math';
import { InputManager, getDefaultControlSettings } from '../src/input/inputManager';
import { gripUse } from '../src/physics/contactMetrics';
import { DEFAULT_GT_R_SETUP, GT_R_SPEC } from '../src/physics/vehicleConfig';
import { PHYSICS_DT as dt, VehiclePhysics, type GroundSample } from '../src/physics/vehiclePhysics';

const dry = { wetness: 0, slipstreamFactor: 0 };
const road: GroundSample = {
  groundY: 0, normal: vec3(0, 1, 0), surface: 'asphalt', kerbBumpM: 0, trackS: 0,
  trackOffset: 0, onTrack: true, trackRubbering: 0, barrierPenetrationM: 0, barrierNormalX: 0, barrierNormalZ: 0,
};
const controls = { throttle: 0.23, brake: 0, steer: 0, shiftUp: false, shiftDown: false,
  pitLimiterToggle: false, keyboardSteering: false };
function rolling(speed = 30, assist = 0) {
  const c = new VehiclePhysics(DEFAULT_GT_R_SETUP, { abs: true, tractionControl: 2, steeringAssist: assist,
    autoGears: true, brakeAssist: false, racingLine: false, pitLimiterAssist: false }, GT_R_SPEC);
  c.reset(vec3(), 0);
  c.velocity.z = -speed;
  c.wheelOmega.fill(speed / c.spec.tyreRadiusRearM);
  c.powertrain.gear = Math.round(speed / 12);
  for (let tick = 0; tick < 90; tick++) c.step(controls, () => road, dry);
  return c;
}
function snapshot(c: VehiclePhysics) {
  const v = quatInvRotateVec3(vec3(), c.orientation, c.velocity);
  const t = c.telemetry;
  return { speed: t.speedMs, yaw: -c.angularVelocity.y, beta: Math.atan2(v.x, -v.z) * 180 / Math.PI,
    g: t.latG, long: t.longG, use: Math.max(...t.wheels.map(gripUse)),
    slip: Math.max(...t.wheels.map(w => Math.abs(w.slipAngleRad))) * 180 / Math.PI };
}

it.each([false, true])('GT-R 100 m skidpad, increasing speed %s', increasing => {
  const c = rolling(26);
  let steer = 0.35;
  const samples = [];
  // Test driver regulates yaw/speed with pedals and rack only. No pose or velocity corrections.
  for (let i = 0; i * dt < 5; i++) {
    const target = 26 + (increasing ? Math.max(0, i * dt - 1) * 2.5 : 0);
    const speed = c.telemetry.speedMs;
    steer = clamp(steer + dt * 2.8 * (speed / 100 + c.angularVelocity.y), 0, 1);
    const pedal = 0.17 + 0.48 * (target - speed);
    c.step({ ...controls, steer, throttle: Math.max(0, pedal), brake: Math.max(0, -pedal) }, () => road, dry);
    if (i * dt >= 2 && (i + 1) % 24 === 0) samples.push(snapshot(c));
  }
  const last = samples[samples.length-1];
  if (process.env.GT_REPORT) console.info('skidpad', increasing, samples[0], last);
  expect(last.speed).toBeCloseTo(increasing ? 35 : 26, 0);
  expect(last.speed / last.yaw).toBeGreaterThan(88);
  expect(last.speed / last.yaw).toBeLessThan(112);
  expect(Math.max(...samples.map(s => Math.abs(s.beta)))).toBeLessThan(2);
  expect(Math.max(...samples.map(s => s.use))).toBeLessThan(0.95);
  if (increasing) expect(last.g).toBeGreaterThan(samples[0].g + 0.3);
});

function keyboardRun(fps: number) {
  const win = new EventTarget();
  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', { getGamepads: () => [] });
  const input = new InputManager(getDefaultControlSettings());
  const c = rolling();
  const key = (code: string, down: boolean) => win.dispatchEvent(Object.assign(new Event(down ? 'keydown' : 'keyup'), { code }));
  const samples = [];
  try {
    let accumulator = 0, tick = 0;
    for (let frame = 0; frame < fps * 3; frame++) {
      if (frame === 0) { key('KeyD',true); key('KeyW',true); }
      if (frame === fps/2) { key('KeyD',false); key('KeyA',true); }
      if (frame === fps) { key('KeyA',false); key('KeyD',true); key('KeyW',false); }
      if (frame === 1.5*fps) key('KeyD',false);
      if (frame === 2*fps) key('Space',true);
      const {controls: cmd} = input.poll(1/fps, true, true, c.telemetry.speedMs);
      accumulator += 1/fps;
      while (accumulator >= dt - 1e-9) {
        input.stepGtControls(cmd, dt, c.telemetry.speedMs);
        c.step(cmd, () => road, dry);
        accumulator -= dt;
        if (++tick % 24 === 0) samples.push(snapshot(c));
      }
    }
    return samples;
  } finally { input.dispose(); vi.unstubAllGlobals(); }
}

it('replays digital step, slalom, release and braking identically at 30, 60, 120 and 144 fps', () => {
  const samples = keyboardRun(60);
  expect(keyboardRun(30)).toEqual(samples);
  expect(keyboardRun(120)).toEqual(samples);
  expect(keyboardRun(144)).toEqual(samples);
  if (process.env.GT_REPORT) console.info('digital', ...[0,4,9,14,19,23].map(i=>samples[i]));
  expect(samples[0].g).toBeGreaterThan(0.22);
  expect(samples[4].yaw).toBeGreaterThan(0.3);
  expect(samples[9].yaw).toBeLessThan(-0.3);
  expect(samples[14].yaw).toBeGreaterThan(0.3);
  expect(Math.abs(samples[19].yaw)).toBeLessThan(0.04);
  expect(samples[23].long).toBeLessThan(-0.9);
});

it('reserves lateral grip under braking and releases steering assistance on exit', () => {
  const c = rolling(26, 1);
  let intervention = 0, lateral = 0;
  for (let i = 0; i < 150; i++) {
    c.step({ ...controls, steer: 1, brake: 0.7, throttle: 0 }, () => road, dry);
    intervention = Math.max(intervention, -(c.telemetry.assistSteerRad ?? 0));
    lateral = Math.max(lateral,c.telemetry.latG);
    expect(snapshot(c).use).toBeLessThanOrEqual(1.00001);
  }
  if (process.env.GT_REPORT) console.info('combined', intervention, snapshot(c));
  expect(intervention).toBeGreaterThan(0.005);
  expect(lateral).toBeGreaterThan(0.5);
  expect(c.telemetry.longG).toBeLessThan(-0.6);
  const speed = c.telemetry.speedMs;
  for (let i=0; i<450; i++) c.step({ ...controls, steer: Math.max(0, 0.6-i/240), throttle: 0.85 }, () => road, dry);
  if (process.env.GT_REPORT) console.info('exit',snapshot(c));
  expect(c.telemetry.assistSteerRad).toBe(0);
  expect(c.telemetry.speedMs).toBeGreaterThan(speed);
  expect(Math.abs(snapshot(c).beta)).toBeLessThan(1);
});

it('crosses a 12 mm left kerb joint front then rear with a matching audio pulse and recovery', () => {
  const c = rolling(32);
  const edge = c.position.z - 3;
  const first = [-1, -1, -1, -1];
  let peak = 0;
  for (let tick = 0; tick < 240; tick++) {
    c.step(controls, (x,z) => x < 0 && z < edge && z > edge - 0.6
      ? { ...road, surface: 'kerb', kerbBumpM: 0.012 } : road, dry);
    const t = c.telemetry;
    t.wheels.forEach((w,i) => {
      if ((w.kerbImpulse ?? 0) > 0.1 && first[i] < 0) first[i] = tick;
    });
    peak = Math.max(peak, drivingAcoustics(t,0).kerb);
  }
  if (process.env.GT_REPORT) console.info('kerb', first, peak);
  expect(first[0]).toBeGreaterThan(0);
  expect(first[1]).toBe(-1);
  expect(first[3]).toBe(-1);
  expect(Math.abs((first[2]-first[0])*dt - c.spec.wheelbaseM/32)).toBeLessThan(2*dt);
  expect(peak).toBeGreaterThan(0.2);
  expect(drivingAcoustics(c.telemetry,0).kerb).toBeLessThan(0.001);
  expect(Math.abs(snapshot(c).beta)).toBeLessThan(0.1);
});

it('distinguishes front and rear scrub at identical dissipated lateral power', () => {
  const t = rolling().telemetry;
  const tones = [0,2].map(index => {
    const wheels = t.wheels.map(w => ({ ...w })) as typeof t.wheels;
    Object.assign(wheels[index], { normalLoadN: 4000, effectiveMu: 1.6, latForceN: 6300,
      contactLatMs: -2, slipPowerW: 12600, slipAngleRad: 0.07 });
    return drivingAcoustics({ ...t, wheels }, 0).axleTone;
  });
  expect(tones[0]).toBeGreaterThan(0.8);
  expect(tones[1]).toBeLessThan(-0.8);
});

// Replay the same held key with a prescribed pedal, independent of the
// throttle ramp. Start from the same 300 ms rolling approach each time.
function heldTurn(speed: number, pedal: number, porsche = false) {
  const [spec, setup] = porsche
    ? GT_ROSTER.find(([model]) => model.id === 'porsche-992-gt3-r')!
    : [GT_R_SPEC, DEFAULT_GT_R_SETUP] as const;
  const car = new VehiclePhysics(setup, { abs: true, tractionControl: 2, steeringAssist: 0,
    autoGears: true, brakeAssist: false, racingLine: false, pitLimiterAssist: false }, spec);
  car.reset(vec3(), 0);
  car.velocity.z = -speed;
  car.wheelOmega.forEach((_, i) => {
    car.wheelOmega[i] = speed / (i < 2 ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM);
  });
  car.powertrain.gear = Math.round(speed / 12);
  const win = new EventTarget();
  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', { getGamepads: () => [] });
  const input = new InputManager({ ...getDefaultControlSettings(), steerSensitivity: 2 });
  let maxBeta = 0;
  try {
    for (let i = -72; i < 264; i++) {
      if (i === 0) win.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyD' }));
      const cmd = input.poll(dt, true, true, car.telemetry.speedMs).controls;
      input.stepGtControls(cmd, dt, car.telemetry.speedMs);
      cmd.throttle = i < 0 ? 0.23 : pedal;
      car.step(cmd, () => road, dry);
      maxBeta = Math.max(maxBeta, Math.abs(snapshot(car).beta));
    }
    const result = { ...snapshot(car), maxBeta, lock: car.telemetry.steerAngleRad * 180 / Math.PI };
    if (process.env.GT_REPORT) console.info('held turn', spec.id, speed, pedal, result);
    return result;
  } finally { input.dispose(); vi.unstubAllGlobals(); }
}

it('uses remaining front grip in a fast GT-R bend at 2× keyboard sensitivity', () => {
  const t = heldTurn(45, 1);
  expect(t.speed).toBeGreaterThan(48);
  expect(t.lock).toBeGreaterThan(2.35);
  expect(t.g).toBeGreaterThan(1.68);
  expect(t.maxBeta).toBeLessThan(2);
  expect(t.slip).toBeLessThan(4);
});

it('lets the 992 lift into a bend without losing the rear at 2× keyboard sensitivity', () => {
  const t = heldTurn(35, 0, true);
  expect(t.maxBeta).toBeLessThan(5);
  expect(t.g).toBeGreaterThan(1.8);
  expect(t.speed).toBeGreaterThan(30);
});

it.each(['power exit', 'reversal'])('Audi R8 keyboard %s keeps the rear settled', scenario => {
  const [spec, setup] = GT_ROSTER.find(([s]) => s.id === 'audi-r8-lms-evo')!;
  const car = new VehiclePhysics(setup, { abs: true, autoGears: true, tractionControl: 2,
    steeringAssist: 0, brakeAssist: false, racingLine: false, pitLimiterAssist: false }, spec);
  car.reset(vec3(), 0);
  car.velocity.z = -35;
  car.wheelOmega.forEach((_, i) => {
    car.wheelOmega[i] = 35 / (i < 2 ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM);
  });
  car.powertrain.gear = 3;
  const keys = new DigitalDrive();
  const reverse = scenario === 'reversal';
  let peakBeta = 0, crossing = Infinity, peakG = 0;
  for (let i = -90; i < 510; i++) {
    keys.step(i < 0 ? 0 : reverse && i >= 180 ? -1 : 1, Number(i >= 0 && !reverse), 0, 0.25, dt);
    const steer = keys.steer * (1.2 - 0.2 * Math.abs(keys.steer));
    car.step({ ...controls, steer, keyboardSteering: true,
      throttle: i < 0 ? controls.throttle : reverse ? 0.25 : keys.throttle }, () => road, dry);
    if (i < 0) continue;
    const { beta, g } = snapshot(car);
    peakBeta = Math.max(peakBeta, Math.abs(beta));
    peakG = Math.max(peakG, g);
    if (i >= 180 && g < 0) crossing = Math.min(crossing, (i - 180) * dt);
  }
  expect(peakG).toBeGreaterThan(1);
  expect(peakBeta).toBeLessThan(3.5);
  if (reverse) expect(crossing).toBeLessThan(0.25);
  else expect(car.telemetry.speedMs).toBeGreaterThan(40);
});

it('uses measured front trail to resist lock and assist release without delaying reversal', () => {
  const c = rolling(32);
  const rate = (request: number) => gtRackRate(request, 0.025, 32, true, c.telemetry.wheels);
  const apply = rate(0.07), release = rate(0), reverse = rate(-0.05);
  for (let i = 0; i < 100; i++) c.step({ ...controls, steer: 0.7, keyboardSteering: true }, () => road, dry);
  expect(gtContactPressure(c.telemetry).lateral).toBeGreaterThan(0.35);
  expect(rate(0.07)).toBeLessThan(apply * 0.97);
  expect(rate(0)).toBeGreaterThan(release);
  expect(rate(-0.05)).toBe(reverse);
  for (const w of c.telemetry.wheels) w.grounded = false;
  expect(gtContactPressure(c.telemetry).total).toBe(0);
  expect(rate(0.07)).toBeCloseTo(apply, 2);
});

it('builds braking feedback from tyre force and releases at rest', () => {
  const c = rolling(36);
  const brake = { ...controls, throttle: 0, brake: 1 };
  expect(gtContactPressure(c.telemetry).braking).toBe(0);
  for (let i = 0; i < 75; i++) c.step(brake, () => road, dry);
  expect(gtContactPressure(c.telemetry).braking).toBeGreaterThan(0.55);
  for (let i = 0; i < 1200 && c.telemetry.speedMs > 1; i++) c.step(brake, () => road, dry);
  expect(c.telemetry.speedMs).toBeLessThanOrEqual(1);
  expect(gtContactPressure(c.telemetry).total).toBe(0);
});

it('builds GT yaw progressively through a left-right correction at 115 km/h', () => {
  const car = rolling(32);
  const keys = new DigitalDrive();
  let peakRackSpeed = 0;
  for (let i = 0; i < 210; i++) {
    keys.step(i < 105 ? 1 : -1, 0, 0, 0.25, dt);
    const steer = keys.steer * (1 + 0.2 * (1 - Math.abs(keys.steer)));
    const previous = car.telemetry.steerAngleRad;
    car.step({ ...controls, steer, keyboardSteering: true }, () => road, dry);
    peakRackSpeed = Math.max(peakRackSpeed, Math.abs(car.telemetry.steerAngleRad - previous) / dt);
    if (i === 104) expect(car.angularVelocity.y).toBeLessThan(-0.4);
  }
  expect(car.angularVelocity.y).toBeGreaterThan(0.3);
  expect(peakRackSpeed).toBeLessThan(1.6);
});

it('slows from a fast approach to 100 km/h without losing turn-in on the same pedal', () => {
  const run = (turn: boolean) => {
    const c = rolling(55), keys = new DigitalDrive();
    const start = c.position.z;
    let peakBeta = 0;
    for (let tick = 0; tick < 600; tick++) {
      keys.step(Number(turn && tick >= 90), 0, Number(!turn || tick < 300), 0.25, dt);
      c.step({ ...controls, keyboardSteering: true, steer: keys.steer, throttle: 0, brake: keys.brake }, () => road, dry);
      const t = snapshot(c);
      peakBeta = Math.max(peakBeta, Math.abs(t.beta));
      if (!turn && t.speed <= 100 / 3.6) break;
      if (turn && tick === 299) {
        expect(t.g).toBeGreaterThan(1.45);
        expect(t.long).toBeLessThan(-1);
        expect(c.position.x).toBeGreaterThan(1.4);
      }
      if (turn && tick === 344) {
        expect(t.g).toBeGreaterThan(1.55);
        expect(t.long).toBeLessThan(-0.4);
        expect(t.speed).toBeGreaterThan(31);
      }
    }
    expect(peakBeta).toBeLessThan(3.5);
    return start - c.position.z;
  };
  expect(run(false)).toBeLessThan(54);
  run(true);
});

it('helps catch a braking GT-R in the tow but leaves contact possible from too close', () => {
  const follow = (gap: number, enabled: boolean) => {
    const car = rolling(55), lead = rolling(45);
    lead.position.z = car.position.z - gap;
    const ground = (_x: number, z: number) => ({ ...road, trackS: -z });
    for (let i = 0; i < 510; i++) {
      const trafficRisk = enabled ? trafficBrakeRisk(car, [car, lead], 1000) : 0;
      car.step({ ...controls, throttle: 0, brake: 0.5 }, ground, { ...dry, trafficRisk, slipstreamFactor: 1 });
      lead.step({ ...controls, throttle: 0, brake: lead.telemetry.speedMs > 30 ? 0.39 : 0 }, ground, dry);
      if (resolveCarPair(car, lead)) return true;
    }
    return false;
  };
  expect(follow(14, false)).toBe(true);
  expect(follow(14, true)).toBe(false);
  expect(follow(8, true)).toBe(true);
});

it('checks lane overlap across the finish line and never initiates braking for traffic', () => {
  const car = rolling(45), lead = rolling(35);
  car.telemetry.trackS = 995;
  lead.telemetry.trackS = 6;
  const risk = () => trafficBrakeRisk(car, [lead], 1000);
  expect(risk()).toBeGreaterThan(0.9);
  car.step(controls, () => road, { ...dry, trafficRisk: risk() });
  expect(car.telemetry.brake).toBe(0);
  car.telemetry.trackS = 995;
  lead.telemetry.trackOffset = 2.1;
  expect(risk()).toBe(0);
  lead.telemetry.trackOffset = 0;
  lead.telemetry.speedMs = 50;
  expect(risk()).toBe(0);
});

it('holds a steady arc under repeated 80 ms steering taps and unwinds on release', () => {
  const c = rolling(31), keys = new DigitalDrive();
  const yaw = [];
  for (let i = 0; i < 672; i++) {
    keys.step(Number(i < 552 && i % 48 < 19), 0.23, 0, 0.25, dt);
    const steer = keys.steer * (1.2 - 0.2 * Math.abs(keys.steer));
    c.step({ ...controls, steer, keyboardSteering: true, throttle: keys.throttle }, () => road, dry);
    if (i >= 192 && i < 552) yaw.push(-c.angularVelocity.y);
  }
  expect(Math.min(...yaw)).toBeGreaterThan(0.10);
  expect(Math.max(...yaw) - Math.min(...yaw)).toBeLessThan(0.075);
  expect(Math.abs(c.angularVelocity.y)).toBeLessThan(0.015);
});

it.each([0, 0.35])('meters GT-R power as the wheel unwinds at wetness %s', wetness => {
  const c = rolling(31);
  let peakSpin = 0, peakJerk = 0;
  for (let i = 0; i < 552; i++) {
    const steer = clamp((408 - i) / 144, 0, 0.76);
    const before = c.telemetry.longG;
    c.step({ ...controls, steer, throttle: Number(i >= 192) }, () => road, { ...dry, wetness });
    if (i < 192) continue;
    const t = c.telemetry;
    peakJerk = Math.max(peakJerk, Math.abs(t.longG - before) / dt);
    peakSpin = Math.max(peakSpin, t.wheels[2].slipRatio, t.wheels[3].slipRatio);
  }
  expect(peakJerk).toBeLessThan(7);
  expect(peakSpin).toBeLessThan(wetness ? 0.14 : 0.21);
  expect(c.telemetry.speedKmh).toBeGreaterThan(wetness ? 114 : 129);
  expect(c.telemetry.throttle).toBe(1);
});

it('keeps fast keyboard taps small and short gaps in a loaded bend smooth', () => {
  function measure(progressive: boolean, tap: boolean) {
    const speed = (tap ? 240 : 140) / 3.6;
    const car = rolling(speed), keys = new DigitalDrive();
    let heading = 0, before = 0, retained = 0, lowest = Infinity, curvature = 0;
    for (let i = 0; i < 600; i++) {
      const key = Number(i >= 72 && (tap ? i < 96 : i < 384 || (i >= 408 && i < 480)));
      const scale = speed / Math.hypot(car.velocity.x, car.velocity.z);
      car.velocity.x *= scale;
      car.velocity.z *= scale;
      const vx = car.velocity.x, vz = car.velocity.z;
      const steer = keys.step(key, 0, 0, 0.25, dt, progressive ? speed : undefined, 1.2);
      car.step({ ...controls, keyboardSteering: true, steer }, () => road, dry);
      heading -= car.angularVelocity.y * dt * 180 / Math.PI;
      const wheels = car.telemetry.wheels;
      const angle = (wheels[0].steerAngleRad + wheels[1].steerAngleRad) / 2;
      const cross = vx * car.velocity.z - vz * car.velocity.x;
      if (i === 383) { before = angle; curvature = cross; }
      if (!tap && i === 407) retained = angle / before;
      if (!tap && i >= 384 && i < 480) lowest = Math.min(lowest, cross / curvature);
    }
    expect(Math.abs(car.telemetry.steerAngleRad)).toBeLessThan(0.001);
    return { heading, retained, lowest };
  }
  const tap = measure(true, true);
  expect(tap.heading).toBeGreaterThan(0.2);
  expect(tap.heading).toBeLessThan(measure(false, true).heading * 0.4);
  const gap = measure(true, false);
  expect(gap.retained).toBeGreaterThan(0.68);
  expect(gap.retained).toBeLessThan(0.85);
  expect(gap.lowest).toBeGreaterThan(0.9);
  expect(gap.lowest).toBeGreaterThan(measure(false, false).lowest + 0.08);
});

it('clears a sustained GT steering command on blur and preserves Classic and touch steering', () => {
  const win = new EventTarget();
  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', { getGamepads: () => [] });
  const sample = (classic: boolean, touch: boolean) => {
    const settings = getDefaultControlSettings();
    if (classic) settings.gtKeyboardSteering = 'classic';
    const input = new InputManager(settings);
    try {
      if (touch) input.setTouchControl('steerRight', true);
      else win.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyD' }));
      const cmd = input.poll(dt, true, true, 67).controls;
      for (let i = 0; i * dt < .1; i++) input.stepGtControls(cmd, dt, 67);
      const tap = cmd.steer;
      for (let i = 0; i < 400; i++) input.stepGtControls(cmd, dt, 67);
      win.dispatchEvent(new Event('blur'));
      input.stepGtControls(cmd, dt, 67);
      expect(cmd.steer).toBe(0);
      return tap;
    } finally { input.dispose(); }
  };
  try {
    const classic = sample(true, false);
    expect(sample(false, true)).toBe(classic);
    expect(sample(false, false)).toBeLessThan(classic / 2);
  } finally { vi.unstubAllGlobals(); }
});

// Deliberately low racing-line target. The preceding corner's acceleration
// estimate must never act as a speed limiter on an open GT exit.
function bend(curvature: (distance: number) => number): GroundSample {
  return { ...road, sampleAtS: s => ({
    pos: vec3(0, 0, -s), right: vec3(1, 0, 0), halfWidth: 6, racingOffset: 0,
    targetSpeedMs: 15, curvature: curvature(s),
  }) };
}

it.each([0, 1, 2])('allows full throttle through a gentle bend with GT braking assist %i', level => {
  const c = rolling(36);
  c.assists.brakeAssist = level;
  const sweep = bend(() => 0.006);
  const start = c.telemetry.speedMs;
  for (let i = 0; i < 120; i++) {
    c.step({ ...controls, throttle: 1, steer: 0.19 }, () => sweep, dry);
    expect(c.telemetry.throttle).toBe(1);
    expect(c.telemetry.brake).toBe(0);
    expect(c.telemetry.absRelease).toBe(0);
  }
  expect(c.telemetry.speedMs).toBeGreaterThan(start);
});

it('releases GT braking assistance on the first clear exit tick and still sees the next bend', () => {
  const c = rolling(45);
  c.assists.brakeAssist = 2;
  const gas = { ...controls, throttle: 1 };
  const tight = bend(s => s >= 32 ? 0.045 : 0);
  const exit = bend(s => s < 8 ? 0.045 : 0);
  const chicane = bend(s => s < 8 ? 0.045 : s >= 25 ? -0.045 : 0);
  for (let i = 0; i < 30; i++) {
    c.step(gas, () => tight, dry);
    if (i === 0) expect(c.telemetry.brake).toBe(0);
  }
  expect(c.telemetry.brake).toBeGreaterThan(0.45);
  c.step(gas, () => exit, dry);
  expect(c.telemetry.brake).toBe(0);
  expect(c.telemetry.throttle).toBe(1);
  for (let i = 0; i < 30; i++) c.step(gas, () => chicane, dry);
  expect(c.telemetry.brakeAssistAdded).toBeGreaterThan(0.35);
  c.assists.brakeAssist = false;
  c.step(gas, () => chicane, dry);
  expect(c.telemetry.throttle).toBe(1);
  expect(c.telemetry.brake).toBe(0);
});

it('accounts for wet grip while leaving manual brake demand intact', () => {
  const c = rolling(28);
  c.assists.brakeAssist = 2;
  const turn = bend(() => 0.015);
  for (let i = 0; i < 40; i++) c.step(controls, () => turn, dry);
  expect(c.telemetry.brake).toBe(0);
  for (let i = 0; i < 40; i++) c.step(controls, () => turn, { ...dry, wetness: 0.85 });
  expect(c.telemetry.brake).toBeGreaterThan(0.1);
  c.step({ ...controls, brake: 1, throttle: 0 }, () => turn, dry);
  expect(c.telemetry.brake).toBe(1);
});

it('does not amplify a light brake tap in traffic and clears the keyboard brake on power', () => {
  const c = rolling(38), keys = new DigitalDrive();
  c.step({ ...controls, brake: 0.18, throttle: 0 }, () => road, { ...dry, trafficRisk: 1 });
  expect(c.telemetry.brakeAssistAdded).toBe(0);
  for (let i = 0; i < 120; i++) keys.step(1, 0, 1, 0.25, dt);
  for (let i = 0; i < 30; i++) keys.step(1, 1, 0, 0.25, dt);
  expect(keys.brake).toBe(0);
  expect(keys.throttle).toBeGreaterThan(0.65);
});

it('makes a short GT brake tap gentler in a turn but keeps full braking available', () => {
  const pedal = (direction: number) => {
    const keys = new DigitalDrive();
    for (let i = 0; i < 180; i++) keys.step(direction, 0, 0, 0.25, dt, 40);
    for (let i = 0; i < 18; i++) keys.step(direction, 0, 1, 0.25, dt, 40);
    const tap = keys.brake;
    for (let i = 0; i < 72; i++) keys.step(direction, 0, 1, 0.25, dt, 40);
    expect(keys.brake).toBeGreaterThan(0.99);
    return tap;
  };
  const straight = pedal(0);
  expect(straight).toBeGreaterThan(0.85);
  expect(pedal(1)).toBeLessThan(0.8 * straight);
});

it('holds power through an isolated kink but responds to sustained curvature and the braking zone', () => {
  const kink = bend(s => s > 17 && s < 23 ? 0.009 : 0);
  const corner = bend(s => s > 17 ? 0.009 : 0);
  const hairpin = bend(s => s >= 70 ? 0.04 : 0);
  expect(gtCornerOverspeed(kink.sampleAtS!, 0, 47, 0, 2)).toBe(0);
  expect(gtCornerOverspeed(corner.sampleAtS!, 0, 47, 0, 2)).toBeGreaterThan(1);
  expect(gtCornerOverspeed(hairpin.sampleAtS!, 0, 45, 0, 2)).toBe(0);
  expect(gtCornerOverspeed(hairpin.sampleAtS!, 25, 45, 0, 2)).toBeGreaterThan(4);
});
