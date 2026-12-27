import { pavementReliefM } from '../src/track/trackSpline';
import { describe, expect, it } from 'vitest';
import { DEG_TO_RAD, quatInvRotateVec3, vec3 } from '../src/core/math';
import { createInitialTyreState, evaluateTyre, type TyreInput } from '../src/physics/tyreModel';
import { DEFAULT_GT_R_SETUP, GT_R_SPEC } from '../src/physics/vehicleConfig';
import { PHYSICS_HZ, VehiclePhysics, waterFilmMm, type GroundSample } from '../src/physics/vehiclePhysics';

const road: GroundSample = {
  groundY: 0, normal: vec3(0, 1, 0), surface: 'asphalt', kerbBumpM: 0, trackS: 0, trackOffset: 0,
  onTrack: true, trackRubbering: 0, barrierPenetrationM: 0, barrierNormalX: 0, barrierNormalZ: 0,
};
const inputs = { throttle: 0.28, brake: 0, steer: 0, shiftUp: false, shiftDown: false,
  pitLimiterToggle: false, keyboardSteering: false };
const dry = { wetness: 0, slipstreamFactor: 0 };

function rollingCar(speed: number, frontDriveShare = 0) {
  const car = new VehiclePhysics({ ...DEFAULT_GT_R_SETUP, tyreCompound: 'medium' }, undefined, { ...GT_R_SPEC, frontDriveShare });
  car.assists.autoGears = false;
  car.assists.tractionControl = 0;
  car.reset(vec3(), 0);
  car.velocity.z = -speed;
  car.powertrain.gear = speed >= 32 ? 3 : 2;
  car.wheelOmega.fill(speed / car.spec.tyreRadiusRearM);
  return car;
}

function sideslip(car: VehiclePhysics) {
  const v = quatInvRotateVec3(vec3(), car.orientation, car.velocity);
  return Math.atan2(v.x, -v.z) / DEG_TO_RAD;
}

describe('Driver authority at the limit', () => {
  it.each([-1, 1])('lets a short countersteer arrest yaw and catch a slide in direction %i', sign => {
    const run = (steer: number) => {
      const car = rollingCar(35);
      car.velocity.x = sign * 35 * Math.tan(14 * DEG_TO_RAD);
      car.angularVelocity.y = sign * 0.85;
      for (let tick = 0; tick < 54; tick++) car.step({ ...inputs, steer: steer * sign }, () => road, dry);
      const yaw = car.angularVelocity.y * sign;
      for (let tick = 54; tick < .75 * PHYSICS_HZ; tick++) car.step(inputs, () => road, dry);
      return { yaw, slip: Math.abs(sideslip(car)), speed: car.telemetry.speedMs };
    };
    const caught = run(0.8);
    expect(caught.yaw).toBeLessThan(run(0).yaw - 0.4);
    expect(caught.slip).toBeLessThan(1);
    expect(caught.speed).toBeGreaterThan(33);
    expect(run(-0.8).slip).toBeGreaterThan(6);
  });

  it('breaks traction on full power, then responds to steering and a lift', () => {
    const car = rollingCar(25);
    for (let i = 0; i < PHYSICS_HZ; i++) car.step({ ...inputs, throttle: 1, steer: 1 }, () => road, dry);
    expect(sideslip(car)).toBeLessThan(-5);
    expect(car.telemetry.speedMs).toBeGreaterThan(27);
    for (let i = 0; i < PHYSICS_HZ; i++) car.step({ ...inputs, steer: i < PHYSICS_HZ / 6 ? -0.8 : 0, throttle: 0.15 }, () => road, dry);
    expect(Math.abs(sideslip(car))).toBeLessThan(1);
    expect(Math.abs(car.angularVelocity.y)).toBeLessThan(0.05);
  });

  it('routes torque to the selected axles and changes the balance on exit', () => {
    const run = (share: number) => {
      const car = rollingCar(25, share);
      car.assists.tractionControl = 2;
      const power = { ...inputs, throttle: 1, steer: 0.75 };
      for (let i = 0; i < 50; i++) car.step(power, () => road, dry);
      const wheels = car.telemetry.wheels;
      const front = wheels[0].longForceN + wheels[1].longForceN;
      const rear = wheels[2].longForceN + wheels[3].longForceN;
      for (let i = 50; i < 225; i++) car.step(power, () => road, dry);
      return { front, rear, yaw: Math.abs(car.angularVelocity.y), speed: car.telemetry.speedMs };
    };
    const rwd = run(0), awd = run(0.4), fwd = run(1);
    expect(rwd.rear).toBeGreaterThan(10 * Math.abs(rwd.front));
    expect(fwd.front).toBeGreaterThan(10 * Math.abs(fwd.rear));
    expect(Math.min(awd.front, awd.rear)).toBeGreaterThan(2000);
    expect(awd.speed).toBeGreaterThan(Math.max(fwd.speed, rwd.speed));
    expect(rwd.yaw).toBeGreaterThan(fwd.yaw);
  });

  it('samples grip and water separately at each wheel', () => {
    const car = rollingCar(38);
    const slope = { ...road, normal: vec3(0, 0.995, 0.1) };
    expect(waterFilmMm(slope, 1)).toBeLessThan(waterFilmMm(road, 1) / 2);
    car.step(inputs, (x, z) => x < 0 ? { ...road, surface: z < 0 ? 'grass' : 'gravel' } : road, { ...dry, wetness: 0.7 });
    const [fl, fr, rl, rr] = car.telemetry.wheels;
    expect(fl.waterDepthMm).toBe(0);
    expect(fr.waterDepthMm).toBeGreaterThan(1);
    expect(fl.effectiveMu).toBeLessThan(fr.effectiveMu);
    expect(rl.effectiveMu).toBeLessThan(rr.effectiveMu);
  });
});

const patch: TyreInput = {
  normalLoadN: 4200, wheelLinearVelLong: 55, wheelLinearVelLat: -6, wheelAngularVel: 55 / 0.35,
  tyreRadiusM: 0.35, camberRad: 0, isLeftWheel: true, compound: 'medium', surface: 'asphalt',
  wetness: 0, trackRubbering: 0, targetColdPressurePsi: 25, dt: 1 / 300,
};

it('keeps all slip combinations inside a single friction ellipse', () => {
  for (const wheelSpeed of [0, 23, 51, 55, 58, 80, 150]) {
    for (const lateral of [-24, -4, 0, 4, 24]) {
      const tyre = createInitialTyreState(25);
      tyre.relaxedSlipAngle = -Math.atan2(lateral, 55);
      const out = evaluateTyre(tyre, { ...patch, wheelAngularVel: wheelSpeed / 0.35, wheelLinearVelLat: lateral });
      const capacity = patch.normalLoadN * out.effectiveMu;
      expect(Math.hypot(out.longForceN / 1.05, out.latForceN / 1.03)).toBeLessThanOrEqual(capacity + 1e-6);
      expect(out.longForceN * (wheelSpeed - 55) - out.latForceN * lateral).toBeGreaterThanOrEqual(0);
    }
  }
});

it('accounts for tread drainage, brake heat, ambient conditions, overheating and wear', () => {
  const mu = (temp: number, wear: number, input = patch) => {
    const state = createInitialTyreState(25);
    state.coreTempC = state.surfaceTempC = temp;
    state.wear = wear;
    return evaluateTyre(state, input).effectiveMu;
  };
  expect(mu(140, 0)).toBeLessThan(mu(96, 0));
  expect(mu(140, 0.9)).toBeLessThan(mu(140, 0) * 0.85);
  const flooded = { ...patch, wetness: 1, waterDepthMm: 2.3 };
  expect(mu(96, 0, flooded)).toBeLessThan(mu(96, 0, { ...flooded, waterDepthMm: 0 }) * 0.65);
  expect(mu(60, 0, { ...flooded, compound: 'wet' })).toBeGreaterThan(mu(96, 0, flooded));
  const warm = createInitialTyreState(25), cool = createInitialTyreState(25);
  for (let i = 0; i < 900; i++) {
    evaluateTyre(warm, { ...patch, brakeTempC: 750, roadTempC: 44, airTempC: 30 });
    evaluateTyre(cool, { ...patch, brakeTempC: 60, roadTempC: 8, airTempC: 6 });
  }
  expect(warm.coreTempC).toBeGreaterThan(cool.coreTempC + 0.5);
  expect(warm.surfaceTempC).toBeGreaterThan(cool.surfaceTempC + 1);
  expect(warm.wear).toBeGreaterThan(0);
});

it('limits both acceleration and cornering on loose and wet surfaces', () => {
  const run = (surface: GroundSample['surface'], wetness = 0) => {
    const car = rollingCar(28);
    car.assists.tractionControl = 2;
    if (wetness) car.fitTyres('wet');
    const ground = { ...road, surface };
    const env = { ...dry, wetness };
    const controls = { ...inputs, throttle: 0.75, steer: 0.85 };
    for (let i = 0; i < 210; i++) car.step(controls, () => ground, env);
    return { speed: car.telemetry.speedMs, latG: Math.abs(car.telemetry.latG) };
  };
  const asphalt = run('asphalt');
  for (const loose of [run('grass'), run('dirt'), run('gravel'), run('asphalt', 0.8)]) {
    expect(loose.speed).toBeLessThan(asphalt.speed);
    expect(loose.latG).toBeLessThan(asphalt.latG);
  }
});

describe('GT contact with the road', () => {
  it('moves the body by millimetres on uneven pavement while holding a straight line', () => {
    const smooth = rollingCar(40);
    const textured = rollingCar(40);
    const ground = (x: number, z: number) => ({ ...road, pavementM: pavementReliefM(x, z) });
    let heave = 0, roll = 0, pitch = 0;
    for (let i = 0; i < PHYSICS_HZ * 3; i++) {
      smooth.step(inputs, () => road, dry);
      textured.step(inputs, ground, dry);
      if (i < PHYSICS_HZ / 2) continue;
      heave = Math.max(heave, Math.abs(textured.position.y - smooth.position.y));
      roll = Math.max(roll, Math.abs(textured.orientation.z - smooth.orientation.z));
      pitch = Math.max(pitch, Math.abs(textured.orientation.x - smooth.orientation.x));
    }
    expect(heave).toBeGreaterThan(0.002);
    expect(heave).toBeLessThan(0.009);
    expect(roll).toBeGreaterThan(0.0001);
    expect(pitch).toBeGreaterThan(0.0001);
    expect(Math.abs(textured.position.x - smooth.position.x)).toBeLessThan(0.03);
  });

  it('loads only the damper that crosses a kerb joint and clears the response on reset', () => {
    const car = rollingCar(32);
    const reference = rollingCar(32);
    for (let i = 0; i < 90; i++) {
      car.step(inputs, () => road, dry);
      reference.step(inputs, () => road, dry);
    }
    const frontZ = car.position.z;
    car.step(inputs, (x, z) => x < 0 && z < frontZ ? { ...road, surface: 'kerb', kerbBumpM: 0.012 } : road, dry);
    reference.step(inputs, () => road, dry);
    const response = car.telemetry.wheels.map((w, i) =>
      w.suspensionVelocity - reference.telemetry.wheels[i].suspensionVelocity);
    expect(response[0]).toBeGreaterThan(0.03);
    expect(response[0]).toBeLessThan(0.06);
    expect(response.slice(1)).toEqual([0, 0, 0]);
    car.reset(vec3(), 0);
    car.step(inputs, () => road, dry);
    expect(car.telemetry.wheels[0].suspensionVelocity).toBeCloseTo(0, 6);
  });
});
