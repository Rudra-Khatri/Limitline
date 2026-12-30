import { describe, expect, it, vi } from 'vitest';
import { DEG_TO_RAD, quatInvRotateVec3, quatRotateVec3, vec3 } from '../src/core/math';
import { getDefaultControlSettings, InputManager } from '../src/input/inputManager';
import { eventFor } from '../src/sim/raceEvents';
import { createValdoroCircuit } from '../src/track/valdoroCircuit';
import { getSteeringLockRad, GroundSample, PHYSICS_DT, PHYSICS_HZ, VehiclePhysics } from '../src/physics/vehiclePhysics';
import {
  ARDEN_GT_SPEC, DEFAULT_ARDEN_GT_SETUP, DEFAULT_GT_R_SETUP,
  DEFAULT_VELOCE_GT_SETUP, GT_R_SPEC, updateGtBaselineSuspension, VELOCE_GT_SPEC,
} from '../src/physics/vehicleConfig';

const flatAsphaltGround = (): GroundSample => ({
  groundY: 0,
  normal: vec3(0, 1, 0),
  surface: 'asphalt',
  kerbBumpM: 0,
  trackS: 0,
  trackOffset: 0,
  onTrack: true,
  trackRubbering: 0.5,
  barrierPenetrationM: 0,
  barrierNormalX: 0,
  barrierNormalZ: 0,
});

const pedalsReleased = {
  throttle: 0, brake: 0, steer: 0, shiftUp: false, shiftDown: false,
  pitLimiterToggle: false,
};
const dryConditions = { wetness: 0, slipstreamFactor: 0 };

it.each([true, false])('builds GT steering lock gradually under load with keyboard steering %s', keyboardSteering => {
  const run = (speed: number) => {
    const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, undefined, GT_R_SPEC);
    car.velocity.z = -speed;
    car.wheelOmega = [speed / GT_R_SPEC.tyreRadiusFrontM, speed / GT_R_SPEC.tyreRadiusFrontM,
      speed / GT_R_SPEC.tyreRadiusRearM, speed / GT_R_SPEC.tyreRadiusRearM];
    const steer = { ...pedalsReleased, steer: 0.45, keyboardSteering };
    for (let i = 0; i < 15; i++) car.step(steer, flatAsphaltGround, dryConditions);
    const initial = car.telemetry.steerAngleRad;
    for (let i = 0; i < 75; i++) car.step(steer, flatAsphaltGround, dryConditions);
    const settled = car.telemetry.steerAngleRad;
    for (let i = 0; i < 15; i++) car.step({ ...steer, steer: 0 }, flatAsphaltGround, dryConditions);
    return { turnIn: initial / settled, unwind: car.telemetry.steerAngleRad / settled };
  };

  const hairpin = run(5);
  const fast = run(32);
  expect(fast.turnIn).toBeLessThan(hairpin.turnIn * 0.9);
  expect(fast.unwind).toBeLessThan(0.4);
});

it('builds GT3 cornering load through turn-in and transfers it back across the car in a chicane', () => {
  const { car: spec, defaultSetup } = eventFor('red-bull-ring', 'porsche-992-gt3-r')!;
  const car = new VehiclePhysics(defaultSetup, undefined, spec);
  car.assists.abs = true;
  car.assists.autoGears = false;
  const ground = (): GroundSample => ({ ...flatAsphaltGround(), surface: 'rubbered' });
  car.reset(vec3(), 0);
  car.velocity.z = -33;
  car.powertrain.gear = 4;
  car.wheelOmega = [33 / spec.tyreRadiusFrontM, 33 / spec.tyreRadiusFrontM,
    33 / spec.tyreRadiusRearM, 33 / spec.tyreRadiusRearM];
  const step = (tick: number) => {
    const seconds = tick * PHYSICS_DT;
    const brake = seconds >= -.11 && seconds < .063 ? .46 : 0;
    car.step({ ...pedalsReleased, keyboardSteering: false, brake,
      throttle: brake ? 0 : 0.19, steer: seconds < 0 ? 0 : seconds < .55 ? .6 : -.6 }, ground, dryConditions);
  };

  for (let i = -72; i <= 12; i++) step(i);
  expect(car.telemetry.latG).toBeGreaterThan(0.15);
  expect(car.telemetry.latG).toBeLessThan(0.33);
  for (let i = 13; i <= 131; i++) step(i);
  expect(car.telemetry.latG).toBeGreaterThan(1.5);
  const { x, y, z, w } = car.orientation;
  expect(Math.asin(2 * (x * y + w * z)) / DEG_TO_RAD).toBeGreaterThan(0.87);

  for (let i = 132; i <= 144; i++) step(i);
  expect(car.telemetry.steerAngleRad).toBeLessThan(0);
  expect(car.telemetry.latG).toBeGreaterThan(0.8);
  for (let i = 145; i <= 196; i++) step(i);
  expect(car.telemetry.latG).toBeLessThan(-0.9);
});

it('updates stock GT suspension in an active setup and preserves custom rates', () => {
  const { car: spec, defaultSetup } = eventFor('red-bull-ring', 'porsche-992-gt3-r')!;
  const saved = { ...defaultSetup, frontSpringRate: 125, rearSpringRate: 155, frontAntiRollBar: 49,
    rearAntiRollBar: 34, fuelLoadKg: 20 };
  expect(updateGtBaselineSuspension(saved, defaultSetup, spec)).toEqual({ ...defaultSetup, fuelLoadKg: 20 });
  const custom = { ...saved, frontAntiRollBar: 55 };
  expect(updateGtBaselineSuspension(custom, defaultSetup, spec)).toEqual(custom);
});

it('adds more inside-wheel steer in tighter turns and mirrors the geometry on both sides', () => {
  const frontAngles = (steer: number) => {
    const car = new VehiclePhysics({ ...DEFAULT_GT_R_SETUP, frontToe: 0 });
    car.reset(vec3(), 0);
    for (let step = 0; step < 120; step++) {
      car.step({ ...pedalsReleased, brake: 0.6, steer }, flatAsphaltGround, dryConditions);
    }
    return [car.telemetry.wheels[0].steerAngleRad, car.telemetry.wheels[1].steerAngleRad];
  };
  const [wideOutside, wideInside] = frontAngles(0.4);
  const [tightOutside, tightInside] = frontAngles(0.8);
  const [mirroredInside, mirroredOutside] = frontAngles(-0.8);
  expect(wideInside).toBeGreaterThan(wideOutside);
  expect(tightInside - tightOutside).toBeGreaterThan(3 * (wideInside - wideOutside));
  expect(mirroredInside).toBeCloseTo(-tightInside, 5);
  expect(mirroredOutside).toBeCloseTo(-tightOutside, 5);
});

it('applies the same physical model to every driver on track and in the pits', () => {
  const drive = (ownerBoost: boolean, pitDriving: boolean, spec = ARDEN_GT_SPEC, setup = DEFAULT_ARDEN_GT_SETUP) => {
    const car = new VehiclePhysics(setup, undefined, spec);
    car.reset(vec3(), 0);
    car.velocity.z = -42;
    car.wheelOmega = [42 / spec.tyreRadiusFrontM, 42 / spec.tyreRadiusFrontM,
      42 / spec.tyreRadiusRearM, 42 / spec.tyreRadiusRearM];
    car.powertrain.gear = 4;
    for (let i = 0; i < 240; i++) {
      car.step({ ...pedalsReleased, throttle: 1 }, flatAsphaltGround, { ...dryConditions, ownerBoost, pitDriving });
    }
    return {
      speed: car.telemetry.speedMs,
      grip: car.tyreStates[0].effectiveMu,
      downforce: car.telemetry.downforceFrontN + car.telemetry.downforceRearN,
      dragCoeff: car.telemetry.dragN / (car.telemetry.speedMs ** 2),
      fuelUsed: setup.fuelLoadKg - car.telemetry.fuelKg,
      rearWear: car.tyreStates[2].wear,
    };
  };
  expect(drive(true, false)).toEqual(drive(false, false));
  expect(drive(true, true)).toEqual(drive(false, true));
});

it.each([
  { spec: ARDEN_GT_SPEC, setup: DEFAULT_ARDEN_GT_SETUP, recoverySec: 1.4 },
  { spec: GT_R_SPEC, setup: DEFAULT_GT_R_SETUP, recoverySec: 1.4 },
])('$spec.name recovers after lifting off without steering or traction assists', ({ spec, setup, recoverySec }) => {
  const car = new VehiclePhysics(setup, {
    abs: false, autoGears: false, brakeAssist: false, steeringAssist: 0, tractionControl: 0,
    racingLine: false, pitLimiterAssist: false,
  }, spec);
  const speed = 27;
  car.reset(vec3(), 0);
  car.velocity.z = -speed;
  car.wheelOmega = [speed / spec.tyreRadiusFrontM, speed / spec.tyreRadiusFrontM,
    speed / spec.tyreRadiusRearM, speed / spec.tyreRadiusRearM];
  car.powertrain.gear = 2;
  car.powertrain.rpm = car.wheelOmega[2] * spec.gearRatios[1] * spec.baseFinalDrive * 60 / (2 * Math.PI);
  for (let i = 0; i < 90; i++) {
    car.step({ ...pedalsReleased, throttle: 0.1 }, flatAsphaltGround, dryConditions);
  }

  // Begin a recoverable oversteer event at about 100 km/h.
  car.velocity.x = -speed * Math.tan(20 * DEG_TO_RAD);
  car.angularVelocity.y = -0.8;
  const localVelocity = vec3();
  const sideslip = () => {
    quatInvRotateVec3(localVelocity, car.orientation, car.velocity);
    return Math.abs(Math.atan2(localVelocity.x, -localVelocity.z));
  };
  for (let i = 0; i < Math.ceil(recoverySec / PHYSICS_DT); i++) {
    car.step(pedalsReleased, flatAsphaltGround, dryConditions);
  }
  expect(sideslip()).toBeLessThan(2 * DEG_TO_RAD);
  const recoveredSpeed = car.telemetry.speedMs;
  expect(recoveredSpeed).toBeGreaterThan(19);
  for (let i = 0; i < 120; i++) {
    car.step({ ...pedalsReleased, throttle: 0.40 }, flatAsphaltGround, dryConditions);
    expect(sideslip()).toBeLessThan(2 * DEG_TO_RAD);
  }
  expect(car.telemetry.speedMs).toBeGreaterThan(recoveredSpeed);
});

it('recovers the Corvette on lift-off with hot rear tyres and takes throttle again', () => {
  const event = eventFor('red-bull-ring', 'corvette-c8r-gt3')!;
  const car = new VehiclePhysics(event.defaultSetup, {
    abs: false, autoGears: false, brakeAssist: false, steeringAssist: 0, tractionControl: 0,
    racingLine: false, pitLimiterAssist: false,
  }, event.car);
  const speed = 27;
  car.reset(vec3(), 0);
  car.velocity.z = -speed;
  car.wheelOmega = [speed / car.spec.tyreRadiusFrontM, speed / car.spec.tyreRadiusFrontM,
    speed / car.spec.tyreRadiusRearM, speed / car.spec.tyreRadiusRearM];
  car.powertrain.gear = 2;
  const controls = { ...pedalsReleased, keyboardSteering: false };
  for (let i = 0; i < 90; i++) {
    car.step({ ...controls, throttle: 0.15 }, flatAsphaltGround, dryConditions);
  }

  car.velocity.x = -speed * Math.tan(20 * DEG_TO_RAD);
  car.angularVelocity.y = -0.8;
  for (const tyre of car.tyreStates.slice(2)) {
    tyre.surfaceTempC = 122;
    tyre.coreTempC = 92;
  }

  for (let i = 0; i < 450; i++) car.step(controls, flatAsphaltGround, dryConditions);
  const local = quatInvRotateVec3(vec3(), car.orientation, car.velocity);
  expect(Math.abs(Math.atan2(local.x, -local.z))).toBeLessThan(2 * DEG_TO_RAD);
  expect(car.telemetry.speedMs).toBeGreaterThan(18);
  const recoveredSpeed = car.telemetry.speedMs;
  for (let i = 0; i < 105; i++) {
    car.step({ ...controls, throttle: 0.5, steer: 0.25 }, flatAsphaltGround, dryConditions);
  }
  expect(car.telemetry.speedMs).toBeGreaterThan(recoveredSpeed + 1);
  expect(Math.max(...car.telemetry.wheels.slice(2).map(wheel => Math.abs(wheel.slipAngleRad)))).toBeLessThan(4 * DEG_TO_RAD);
});

it('carries drive through a loaded GT corner without runaway wheelspin', () => {
  const spec = ARDEN_GT_SPEC;
  const run = (throttle: number) => {
    const car = new VehiclePhysics(DEFAULT_ARDEN_GT_SETUP, undefined, spec);
    car.assists.tractionControl = 2;
    car.reset(vec3(), 0);
    car.velocity.z = -24;
    car.powertrain.gear = 2;
    car.wheelOmega = [24 / spec.tyreRadiusFrontM, 24 / spec.tyreRadiusFrontM,
      24 / spec.tyreRadiusRearM, 24 / spec.tyreRadiusRearM];
    let wheelspin = 0;
    for (let i = 0; i < 300; i++) {
      const steer = Math.min(0.64, i / 65);
      car.step({ ...pedalsReleased, throttle: i < 85 ? 0.34 : throttle, steer }, flatAsphaltGround, dryConditions);
      if (i >= 85) wheelspin = Math.max(wheelspin, ...car.telemetry.wheels.slice(2).map(wheel => wheel.slipRatio));
    }
    return { speed: car.telemetry.speedMs, lateral: Math.abs(car.telemetry.latG), wheelspin };
  };
  const powered = run(1);
  expect(powered.speed).toBeGreaterThan(25.5);
  expect(powered.speed).toBeGreaterThan(run(0).speed + 3);
  expect(powered.lateral).toBeGreaterThan(0.55);
  expect(powered.wheelspin).toBeLessThan(0.40);
});

it('keeps the GT brake bias fixed in a loaded turn and reports pressure released by ABS', () => {
  const spec = GT_R_SPEC;
  const car = new VehiclePhysics({ ...DEFAULT_GT_R_SETUP, brakeBias: 61 }, undefined, spec);
  car.reset(vec3(), 0);
  const speed = 40;
  car.velocity.z = -speed;
  car.powertrain.gear = 4;
  car.wheelOmega = [speed / spec.tyreRadiusFrontM, speed / spec.tyreRadiusFrontM,
    speed / spec.tyreRadiusRearM, speed / spec.tyreRadiusRearM];

  const turn = { ...pedalsReleased, steer: 0.52 };
  for (let i = 0; i < 95; i++) car.step(turn, flatAsphaltGround, dryConditions);
  const speeds = [...car.wheelOmega];
  car.step({ ...turn, brake: 0.45 }, flatAsphaltGround, dryConditions);
  const [fl, fr, rl, rr] = car.telemetry.wheels.map((wheel, i) => (wheel.brakePowerW ?? 0) / speeds[i]);
  expect(Math.abs(car.telemetry.wheels[0].normalLoadN - car.telemetry.wheels[1].normalLoadN)).toBeGreaterThan(500);
  expect(fl).toBeCloseTo(fr, 5);
  expect(rl).toBeCloseTo(rr, 5);
  expect((fl + fr) / (fl + fr + rl + rr)).toBeCloseTo(0.61, 5);
  expect(car.telemetry.absRelease).toBe(0);

  car.assists.abs = true;
  let peakRelease = 0;
  for (let i = 0; i < 30; i++) {
    car.step({ ...turn, brake: 1 }, flatAsphaltGround, dryConditions);
    peakRelease = Math.max(peakRelease, car.telemetry.absRelease ?? 0);
  }
  expect(peakRelease).toBeGreaterThan(0.2);
  car.step(turn, flatAsphaltGround, dryConditions);
  expect(car.telemetry.absRelease).toBe(0);
});

it('cuts engine torque during a wet GT exit and restores it as the rear tyres hook up', () => {
  const spec = GT_R_SPEC;
  const run = (tractionControl: number) => {
    const car = new VehiclePhysics({ ...DEFAULT_GT_R_SETUP, tyreCompound: 'inter' }, {
      abs: true, autoGears: false, tractionControl, steeringAssist: 0,
      brakeAssist: false, racingLine: false, pitLimiterAssist: false,
    }, spec);
    car.reset(vec3(), 0);
    const speed = 27;
    car.velocity.z = -speed;
    car.powertrain.gear = 2;
    car.wheelOmega = [speed / spec.tyreRadiusFrontM, speed / spec.tyreRadiusFrontM,
      speed / spec.tyreRadiusRearM, speed / spec.tyreRadiusRearM];
    const wet = { ...dryConditions, wetness: 0.45 };
    let peakCut = 0;
    let peakSpin = 0;
    let gentleCut = 0;
    for (let i = 0; i < 540; i++) {
      const steer = i < 300 ? Math.min(0.58, i / 100) : Math.max(0, 0.58 - (i - 300) / 160);
      const throttle = i < 105 || i >= 435 ? 0.30 : 1;
      car.step({ ...pedalsReleased, steer, throttle }, flatAsphaltGround, wet);
      const cut = car.telemetry.tractionControlCut ?? 0;
      peakCut = Math.max(peakCut, cut);
      if (i < 105) gentleCut = Math.max(gentleCut, cut);
      peakSpin = Math.max(peakSpin, car.telemetry.wheels[2].slipRatio, car.telemetry.wheels[3].slipRatio);
    }
    return { peakCut, peakSpin, gentleCut, finalCut: car.telemetry.tractionControlCut, speed: car.telemetry.speedMs };
  };
  const assisted = run(2);
  const unassisted = run(0);
  expect(unassisted.peakCut).toBe(0);
  expect(assisted.peakCut).toBeGreaterThan(0.15);
  expect(assisted.gentleCut).toBeLessThan(0.01);
  expect(assisted.peakSpin).toBeLessThan(unassisted.peakSpin * 0.6);
  expect(assisted.finalCut).toBeLessThan(0.05);
  expect(assisted.speed).toBeGreaterThan(unassisted.speed);
});

it('caps Medium TC combined-slip torque cut at <= 50% on dry tarmac and recovers promptly once slip settles', () => {
  const spec = GT_R_SPEC;
  const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, {
    abs: true, autoGears: false, tractionControl: 2, steeringAssist: 0,
    brakeAssist: false, racingLine: false, pitLimiterAssist: false,
  }, spec);
  car.reset(vec3(), 0);
  car.velocity.z = -24;
  car.powertrain.gear = 2;
  car.wheelOmega = [24 / spec.tyreRadiusFrontM, 24 / spec.tyreRadiusFrontM,
    24 / spec.tyreRadiusRearM, 24 / spec.tyreRadiusRearM];
  // Warm up straight-line full throttle so initial pedal ramp is not mistaken for TC cut.
  for (let i = 0; i < 10; i++) {
    car.step({ ...pedalsReleased, throttle: 1, steer: 0 }, flatAsphaltGround, dryConditions);
  }
  let peakCut = 0;
  for (let i = 0; i < 60; i++) {
    // 8% wheelspin at high lateral slip angle isolates the combined-slip cap (was 75%, now 50%).
    car.tyreStates[2].longitudinalSlip = 0.08;
    car.tyreStates[3].longitudinalSlip = 0.08;
    car.tyreStates[2].relaxedSlipAngle = 0.16;
    car.tyreStates[3].relaxedSlipAngle = 0.16;
    car.step({ ...pedalsReleased, throttle: 1, steer: 0.9 }, flatAsphaltGround, dryConditions);
    peakCut = Math.max(peakCut, car.telemetry.tractionControlCut ?? 0);
  }
  expect(peakCut).toBeGreaterThan(0.45);
  expect(peakCut).toBeLessThanOrEqual(0.5);

  // Release lateral angle and excessive wheelspin; torque should recover promptly.
  let recoveryTicks = 0;
  for (let i = 0; i < 60; i++) {
    car.tyreStates[2].longitudinalSlip = 0.04;
    car.tyreStates[3].longitudinalSlip = 0.04;
    car.tyreStates[2].relaxedSlipAngle = 0.01;
    car.tyreStates[3].relaxedSlipAngle = 0.01;
    car.step({ ...pedalsReleased, throttle: 1, steer: 0 }, flatAsphaltGround, dryConditions);
    recoveryTicks++;
    if ((car.telemetry.tractionControlCut ?? 0) <= 0.05) break;
  }
  expect(car.telemetry.tractionControlCut ?? 0).toBeLessThanOrEqual(0.05);
  expect(recoveryTicks * PHYSICS_DT).toBeLessThanOrEqual(0.15);
});

it('keeps Auto Brake off by default and separates Traffic Braking from brakeAssistAdded', () => {
  const car = new VehiclePhysics();
  expect(car.assists.brakeAssist).toBe(false);
  car.assists.abs = true;
  car.reset(vec3(), 0);
  car.velocity.z = -40;
  car.wheelOmega.fill(40 / car.spec.tyreRadiusRearM);
  car.powertrain.gear = 4;
  car.step({ ...pedalsReleased, brake: 0.5, throttle: 0 }, flatAsphaltGround, { ...dryConditions, trafficRisk: 1 });
  expect(car.telemetry.brake).toBeGreaterThan(0.7);
  expect(car.telemetry.brakeAssistAdded).toBe(0);
});

it('uses the full yaw-dependent drag coefficient in a sideslip', () => {
  const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, undefined, GT_R_SPEC);
  const speed = 40;
  const slipRad = 6 * DEG_TO_RAD;
  const measureDrag = (latRad: number) => {
    car.reset(vec3(), 0);
    car.velocity.z = -speed * Math.cos(latRad);
    car.velocity.x = speed * Math.sin(latRad);
    car.powertrain.gear = 4;
    car.wheelOmega.fill(speed / car.spec.tyreRadiusRearM);
    car.step(pedalsReleased, flatAsphaltGround, dryConditions);
    return car.telemetry.dragN;
  };
  const zeroYaw = measureDrag(0);
  const atSixDeg = measureDrag(slipRad);
  const cd = .41 + .11 * (car.setup.rearWingAngle - 14) / 28 + .04 * (car.setup.frontWingAngle - 12) / 26;
  expect(atSixDeg / zeroYaw).toBeCloseTo(1 + .85 * Math.sin(slipRad) / cd, 6);
});

it('shifts vertical load forward cleanly under braking with ABS and avoids instant front lockup', () => {
  const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, {
    abs: true, autoGears: true, tractionControl: 2, steeringAssist: 0,
    brakeAssist: false, racingLine: false, pitLimiterAssist: false,
  }, GT_R_SPEC);
  car.reset(vec3(), 0);
  car.velocity.z = -55;
  car.wheelOmega.fill(55 / car.spec.tyreRadiusRearM);
  car.powertrain.gear = 4;
  for (let i = 0; i < 30; i++) {
    car.step({ ...pedalsReleased, throttle: 0.2 }, flatAsphaltGround, dryConditions);
  }
  const frontShare = () => {
    const w = car.telemetry.wheels;
    const front = w[0].normalLoadN + w[1].normalLoadN;
    const rear = w[2].normalLoadN + w[3].normalLoadN;
    return front / Math.max(1, front + rear);
  };
  const pitchRad = () => Math.asin(Math.max(-1, Math.min(1, quatRotateVec3(vec3(), car.orientation, vec3(0, 0, -1)).y)));
  const initialFront = frontShare();
  const initialPitch = pitchRad();
  let peakFront = initialFront;
  let peakDiveDeg = 0;
  for (let i = 0; i < 180; i++) {
    car.step({ ...pedalsReleased, brake: 1 }, flatAsphaltGround, dryConditions);
    expect(car.telemetry.wheels.some(w => w.isLocked)).toBe(false);
    peakFront = Math.max(peakFront, frontShare());
    peakDiveDeg = Math.max(peakDiveDeg, (initialPitch - pitchRad()) / DEG_TO_RAD);
  }
  expect(peakFront).toBeGreaterThan(initialFront + 0.20);
  expect(peakDiveDeg).toBeGreaterThan(0.6);
  expect(peakDiveDeg).toBeLessThan(2.5);
});

it.each([
  { name: 'Veloce GT3', spec: VELOCE_GT_SPEC, setup: DEFAULT_VELOCE_GT_SETUP },
  { name: 'Arden GT3', spec: ARDEN_GT_SPEC, setup: DEFAULT_ARDEN_GT_SETUP },
])('keeps $name front tyre scrub in check on a high-speed steering input', ({ spec, setup }) => {
  const car = new VehiclePhysics(setup, undefined, spec);
  car.reset(vec3(), 0);
  car.velocity.z = -50;
  car.wheelOmega = [50 / spec.tyreRadiusFrontM, 50 / spec.tyreRadiusFrontM,
    50 / spec.tyreRadiusRearM, 50 / spec.tyreRadiusRearM];
  car.powertrain.gear = 4;
  const inputs = { ...pedalsReleased, keyboardSteering: true, throttle: 0.30 };
  let peakSlip = 0;
  let peakLateralG = 0;
  for (let step = 0; step < 370; step++) {
    inputs.steer = Math.max(0, Math.min(1, (step - 65) / 40));
    car.step(inputs, flatAsphaltGround, dryConditions, PHYSICS_DT);
    const { wheels, latG } = car.telemetry;
    peakSlip = Math.max(peakSlip, Math.abs(wheels[0].slipAngleRad), Math.abs(wheels[1].slipAngleRad));
    peakLateralG = Math.max(peakLateralG, Math.abs(latG));
  }
  expect(peakSlip / DEG_TO_RAD).toBeLessThan(4);
  expect(peakLateralG).toBeGreaterThan(1.35);
});

describe('GT3 240Hz Vehicle Physics Validation', () => {
  it('remains stationary at rest on flat asphalt without drifting', () => {
    const car = new VehiclePhysics();
    car.reset(vec3(0, 0, 0), 0);

    for (let i = 0; i < 300; i++) {
      car.step(
        { throttle: 0, brake: 0, steer: 0, shiftUp: false, shiftDown: false, pitLimiterToggle: false },
        flatAsphaltGround,
        dryConditions,
        PHYSICS_DT
      );
    }

    expect(car.telemetry.speedKmh).toBeLessThan(0.2);
    expect(Math.abs(car.position.x)).toBeLessThan(0.01);
    expect(Math.abs(car.position.z)).toBeLessThan(0.05);
  });

  it('achieves realistic GT3 acceleration (0-100, 0-200 km/h) and top speed', () => {
    const car = new VehiclePhysics(undefined, {
      autoGears: true,
      abs: false,
      tractionControl: 2,
      steeringAssist: 0,
      brakeAssist: false,
      racingLine: false,
      pitLimiterAssist: false,
    });
    car.reset(vec3(0, 0, 0), 0);

    let timeTo100: number | null = null;
    let timeTo200: number | null = null;
    let maxSpeedKmh = 0;

    for (let i = 0; i < PHYSICS_HZ * 20; i++) {
      car.step(
        { throttle: 1, brake: 0, steer: 0, shiftUp: false, shiftDown: false, pitLimiterToggle: false },
        flatAsphaltGround,
        dryConditions,
        PHYSICS_DT
      );
      if (timeTo100 === null && car.telemetry.speedKmh >= 100) {
        timeTo100 = car.telemetry.time;
      }
      if (timeTo200 === null && car.telemetry.speedKmh >= 200) {
        timeTo200 = car.telemetry.time;
      }
      if (car.telemetry.speedKmh > maxSpeedKmh) maxSpeedKmh = car.telemetry.speedKmh;
    }

    expect(timeTo100).not.toBeNull();
    expect(timeTo100!).toBeGreaterThan(2.4);
    expect(timeTo100!).toBeLessThan(5.0);

    expect(timeTo200).not.toBeNull();
    expect(timeTo200!).toBeGreaterThan(6.5);
    expect(timeTo200!).toBeLessThan(14.0);

    expect(maxSpeedKmh).toBeGreaterThan(245);
    expect(maxSpeedKmh).toBeLessThan(320);
  });

  it('brakes realistically from high speed with front weight transfer', () => {
    const car = new VehiclePhysics(undefined, {
      autoGears: true,
      abs: true,
      tractionControl: 1,
      steeringAssist: 0,
      brakeAssist: false,
      racingLine: false,
      pitLimiterAssist: false,
    });
    car.reset(vec3(0, 0, 0), 0);

    for (let i = 0; i < PHYSICS_HZ * 10; i++) {
      car.step(
        { throttle: 1, brake: 0, steer: 0, shiftUp: false, shiftDown: false, pitLimiterToggle: false },
        flatAsphaltGround,
        dryConditions,
        PHYSICS_DT
      );
    }
    const speedBeforeBrake = car.telemetry.speedKmh;
    expect(speedBeforeBrake).toBeGreaterThan(190);

    const startZ = car.position.z;
    let peakDecelG = 0;
    let frontLoadDuringBrake = 0;
    let rearLoadDuringBrake = 0;

    for (let i = 0; i < PHYSICS_HZ * 6; i++) {
      car.step(
        { throttle: 0, brake: 1, steer: 0, shiftUp: false, shiftDown: false, pitLimiterToggle: false },
        flatAsphaltGround,
        dryConditions,
        PHYSICS_DT
      );
      if (-car.telemetry.longG > peakDecelG) {
        peakDecelG = -car.telemetry.longG;
        frontLoadDuringBrake = car.telemetry.wheels[0].normalLoadN + car.telemetry.wheels[1].normalLoadN;
        rearLoadDuringBrake = car.telemetry.wheels[2].normalLoadN + car.telemetry.wheels[3].normalLoadN;
      }
      if (car.telemetry.speedKmh < 5) break;
    }

    const stoppingDistM = Math.abs(car.position.z - startZ);
    expect(peakDecelG).toBeGreaterThan(1.2);
    expect(frontLoadDuringBrake).toBeGreaterThan(rearLoadDuringBrake);
    expect(stoppingDistM).toBeGreaterThan(35);
    expect(stoppingDistM).toBeLessThan(200);
  });

  it('stays settled at speed and brakes hard on the actual Valdoro straight', () => {
    const track = createValdoroCircuit();
    const ground = track.queryGround.bind(track);
    const car = new VehiclePhysics();
    const start = track.samples[0];
    car.reset(start.pos, Math.atan2(-start.tangent.x, -start.tangent.z), start.s);

    let maxPitchAndRoll = 0;
    for (let i = 0; i < PHYSICS_HZ * 11; i++) {
      car.step({ ...pedalsReleased, throttle: 1 }, ground, dryConditions);
      if (car.telemetry.speedKmh > 180) {
        maxPitchAndRoll = Math.max(maxPitchAndRoll, Math.hypot(car.angularVelocity.x, car.angularVelocity.z));
      }
    }
    expect(car.telemetry.speedKmh).toBeGreaterThan(200);
    expect(maxPitchAndRoll).toBeLessThan(0.25);

    const startBrakingS = car.telemetry.trackS;
    let peakDecelG = 0;
    for (let i = 0; i < PHYSICS_HZ * 7 && car.telemetry.speedKmh > 2; i++) {
      car.step({ ...pedalsReleased, brake: 1 }, ground, dryConditions);
      peakDecelG = Math.max(peakDecelG, -car.telemetry.longG);
    }
    expect(car.telemetry.speedKmh).toBeLessThanOrEqual(2);
    expect(car.telemetry.trackS - startBrakingS).toBeLessThan(180);
    expect(peakDecelG).toBeGreaterThan(1.1);
  });

  it('gains speed on grass and gravel through tyre grip and rolling resistance', () => {
    for (const surface of ['grass', 'gravel'] as const) {
      const car = new VehiclePhysics();
      const ground = () => ({ ...flatAsphaltGround(), surface, onTrack: false });
      car.reset(vec3(), 0);
      for (let i = 0; i < 900; i++) {
        car.step({ ...pedalsReleased, throttle: 1 }, ground, dryConditions);
      }
      expect(car.telemetry.speedKmh).toBeGreaterThan(25);
      expect(car.telemetry.speedKmh).toBeLessThan(80);
    }
  });

  it('slows under closed throttle alone at race speed', () => {
    const car = new VehiclePhysics();
    car.reset(vec3(), 0);
    const speedMs = 240 / 3.6;
    car.velocity.z = -speedMs;
    car.wheelOmega.fill(speedMs / car.spec.tyreRadiusRearM);
    car.powertrain.gear = 6;
    for (let i = 0; i < 300; i++) car.step(pedalsReleased, flatAsphaltGround, dryConditions);
    expect(car.telemetry.speedKmh).toBeLessThan(235);
    expect(car.telemetry.speedKmh).toBeGreaterThan(210);
    expect(car.telemetry.brake).toBe(0);
  });

  it('backs up slowly after a full stop in auto gears and drives forward again', () => {
    const car = new VehiclePhysics();
    car.reset(vec3(0, 0, 0), 0);
    const reverse = { ...pedalsReleased, autoReverse: true, brake: 1 };
    for (let i = 0; i < 120; i++) car.step(reverse, flatAsphaltGround, dryConditions);
    expect(car.telemetry.gear).toBe(1);
    for (let i = 0; i < 1200; i++) car.step(reverse, flatAsphaltGround, dryConditions);
    expect(car.telemetry.gear).toBe(-1);
    expect(car.position.z).toBeGreaterThan(8);
    expect(car.telemetry.speedKmh).toBeLessThan(18);
    expect(car.velocity.z).toBeGreaterThan(0);

    const forward = { ...pedalsReleased, autoReverse: true, throttle: 1 };
    for (let i = 0; i < 600; i++) car.step(forward, flatAsphaltGround, dryConditions);
    expect(car.telemetry.gear).toBe(1);
    expect(car.velocity.z).toBeLessThan(-5);
  });

  it('keeps the body inside both walls after high-speed lateral impacts', () => {
    const track = createValdoroCircuit();
    const ground = track.queryGround.bind(track);
    const car = new VehiclePhysics();

    for (const distance of [110, 1160, 2970]) {
      const s = track.getSampleAtS(distance);
      for (const side of [-1, 1]) {
        const barrier = side < 0 ? s.leftBarrier : s.rightBarrier;
        const offset = barrier - side * 4;
        const x = s.pos.x + s.right.x * offset;
        const z = s.pos.z + s.right.z * offset;
        const initialGround = ground(x, z, s.s);
        car.reset(vec3(x, initialGround.groundY, z), Math.atan2(-s.right.x * side, -s.right.z * side), s.s);
        car.velocity.x = s.right.x * side * 85;
        car.velocity.z = s.right.z * side * 85;

        for (let i = 0; i < 40; i++) {
          car.step(pedalsReleased, ground, dryConditions);
          const actual = ground(car.position.x, car.position.z, car.telemetry.trackS, 0);
          expect(actual.barrierPenetrationM).toBe(0);
        }
        expect(car.damage.frontWing).toBeGreaterThan(0);
        expect(side * (car.velocity.x * s.right.x + car.velocity.z * s.right.z)).toBeLessThan(0);
      }
    }
  });

  it('produces identical trajectory regardless of simulated frame rate (fixed-timestep invariance)', () => {
    const runWithFrameRate = (renderFps: number) => {
      const car = new VehiclePhysics();
      car.reset(vec3(0, 0, 0), 0);
      const frameDt = 1 / renderFps;
      let acc = 0;
      const totalDuration = 3.0;
      const frames = Math.round(totalDuration * renderFps);
      for (let f = 0; f < frames; f++) {
        acc += frameDt;
        while (acc >= PHYSICS_DT - 1e-9) {
          car.step(
            {
              throttle: 0.9,
              brake: 0,
              steer: car.telemetry.time > 1.2 ? 0.35 : 0,
              shiftUp: false,
              shiftDown: false,
              pitLimiterToggle: false,
            },
            flatAsphaltGround,
            dryConditions,
            PHYSICS_DT
          );
          acc -= PHYSICS_DT;
        }
      }
      return { x: car.position.x, z: car.position.z, speed: car.telemetry.speedKmh };
    };

    const at30 = runWithFrameRate(30);
    const at60 = runWithFrameRate(60);
    const at120 = runWithFrameRate(120);

    expect(at30.x).toBeCloseTo(at60.x, 3);
    expect(at60.x).toBeCloseTo(at120.x, 3);
    expect(at30.z).toBeCloseTo(at60.z, 3);
    expect(at60.z).toBeCloseTo(at120.z, 3);
    expect(at30.speed).toBeCloseTo(at120.speed, 2);
  });
});

it('free-revs Arden GT with the clutch and applies drive when released', () => {
  const car = new VehiclePhysics(DEFAULT_ARDEN_GT_SETUP, undefined, ARDEN_GT_SPEC);
  car.reset(vec3(), 0);
  for (let i = 0; i < 270; i++) car.step(
    { ...pedalsReleased, throttle: 0.87, clutch: true, autoReverse: true }, flatAsphaltGround, dryConditions);
  expect(car.telemetry.rpm).toBeGreaterThan(car.spec.limiterRpm * 0.80);
  expect(car.telemetry.gear).toBe(1);
  expect(car.telemetry.clutch).toBe(0);
  expect(car.telemetry.speedMs).toBeLessThan(0.1);
  for (let i = 0; i < 300; i++) car.step({ ...pedalsReleased, throttle: 0.87 }, flatAsphaltGround, dryConditions);
  expect(car.telemetry.speedMs).toBeGreaterThan(3);
});

it('keeps the rear brakes engaged when both pedals are pressed in an Arden GT', () => {
  const car = new VehiclePhysics(DEFAULT_ARDEN_GT_SETUP, undefined, ARDEN_GT_SPEC);
  car.assists.tractionControl = 3;
  car.reset(vec3(), 0);
  const bothPedals = { ...pedalsReleased, brake: 1, throttle: 1, autoReverse: true };
  for (let i = 0; i < 900; i++) car.step(bothPedals, flatAsphaltGround, dryConditions);
  expect(car.telemetry.gear).toBe(1);
  expect(car.telemetry.speedMs).toBeLessThan(3);
  expect(car.telemetry.wheels[0].wheelSpeedMs).toBeLessThan(1);
  expect(Math.abs(car.telemetry.wheels[2].wheelSpeedMs)).toBeLessThan(1);
  for (let i = 0; i < 500; i++) car.step({ ...bothPedals, brake: 0 }, flatAsphaltGround, dryConditions);
  expect(car.telemetry.speedMs).toBeGreaterThan(8);
});

it('allows upshifting out of Reverse and Neutral while still rolling in manual gears', () => {
  const car = new VehiclePhysics(undefined, {
    autoGears: false,
    abs: true,
    tractionControl: 0,
    steeringAssist: 0,
    brakeAssist: false,
    racingLine: false,
    pitLimiterAssist: false,
  });
  car.reset(vec3(), 0);
  car.velocity.z = -5; // rolling forward at 18 km/h
  car.powertrain.gear = -1;
  car.step({ ...pedalsReleased, shiftUp: true }, flatAsphaltGround, dryConditions);
  for (let i = 0; i < 20; i++) car.step(pedalsReleased, flatAsphaltGround, dryConditions);
  expect(car.telemetry.gear).toBe(0);
  car.step({ ...pedalsReleased, shiftUp: true }, flatAsphaltGround, dryConditions);
  for (let i = 0; i < 25; i++) car.step(pedalsReleased, flatAsphaltGround, dryConditions);
  expect(car.telemetry.gear).toBe(1);
});

it('tapers steering travel with speed for gt-r', () => {
  const lock = (kmh: number) => getSteeringLockRad(kmh / 3.6, GT_R_SPEC) / DEG_TO_RAD;
  expect(lock(30)).toBeGreaterThan(25);
  expect(lock(30)).toBeLessThan(30);
  expect(lock(250)).toBeGreaterThanOrEqual(3);
  expect(lock(250)).toBeLessThan(6);
  for (let speed = 35; speed <= 300; speed += 5) expect(lock(speed)).toBeLessThanOrEqual(lock(speed - 5));
});

it('builds front load and nose dive under braking, then squats on power', () => {
  const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, undefined, GT_R_SPEC);
  car.reset(vec3(), 0);
  car.velocity.z = -30;
  car.wheelOmega.fill(30 / GT_R_SPEC.tyreRadiusFrontM);
  car.powertrain.gear = 3;
  const drive = (ticks: number, brake: number, throttle: number) => {
    for (let i = 0; i < ticks; i++) car.step({ ...pedalsReleased, brake, throttle }, flatAsphaltGround, dryConditions);
    const [fl, fr, rl, rr] = car.telemetry.wheels;
    return { front: fl.normalLoadN + fr.normalLoadN, rear: rl.normalLoadN + rr.normalLoadN,
      pitch: quatRotateVec3(vec3(), car.orientation, vec3(0, 0, -1)).y };
  };
  const coast = drive(90, 0, 0.12);
  const initial = drive(4, 0.55, 0);
  const braking = drive(60, 0.55, 0);
  expect(braking.front).toBeGreaterThan(coast.front + 1000);
  expect(braking.rear).toBeLessThan(coast.rear - 1000);
  expect(braking.pitch).toBeLessThan(initial.pitch - 0.003);
  const power = drive(90, 0, 0.85);
  expect(power.pitch).toBeGreaterThan(coast.pitch);
  expect(power.rear).toBeGreaterThan(coast.rear);
});

it.each(['KeyA', 'KeyD'])('settles the GT-R after a short %s correction on a straight', code => {
  const events = new EventTarget();
  vi.stubGlobal('window', events);
  vi.stubGlobal('navigator', { getGamepads: () => [] });
  const input = new InputManager(getDefaultControlSettings());
  const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, undefined, GT_R_SPEC);
  car.reset(vec3(), 0);
  car.velocity.z = -50;
  car.wheelOmega.fill(50 / car.spec.tyreRadiusRearM);
  car.powertrain.gear = 4;
  const drive = (frames: number) => {
    for (let i = 0; i < frames; i++) {
      const { controls } = input.poll(1 / 60, true, true, car.telemetry.speedMs);
      for (let tick = 1; tick <= PHYSICS_HZ / 60; tick++) {
        controls.steer = input.keyboardSteerAt(tick * PHYSICS_DT);
        car.step(controls, flatAsphaltGround, dryConditions);
      }
    }
  };
  try {
    drive(60);
    expect(Math.abs(car.position.x)).toBeLessThan(0.005);
    events.dispatchEvent(Object.assign(new Event('keydown'), { code }));
    drive(5);
    const sign = code === 'KeyA' ? -1 : 1;
    expect(sign * car.telemetry.steerAngleRad).toBeGreaterThan(0.4 * DEG_TO_RAD);
    events.dispatchEvent(Object.assign(new Event('keyup'), { code }));
    drive(6);
    expect(Math.abs(car.telemetry.steerAngleRad)).toBeLessThan(0.12 * DEG_TO_RAD);
    drive(12);
    expect(Math.abs(car.angularVelocity.y)).toBeLessThan(0.65 * DEG_TO_RAD);
    expect(Math.abs(car.telemetry.latG)).toBeLessThan(0.12);
    drive(42);
    expect(sign * car.position.x).toBeGreaterThan(0.2);
    expect(sign * car.position.x).toBeLessThan(0.6);
  } finally {
    input.dispose();
    vi.unstubAllGlobals();
  }
});

it('keeps the GT-R planted without rolling over when striking a raised kerb at 200 km/h', () => {
  const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, undefined, GT_R_SPEC);
  car.reset(vec3(), 0);
  const flatGround: GroundSample = {
    groundY: 0, normal: vec3(0, 1, 0), surface: 'asphalt', kerbBumpM: 0,
    trackS: 0, trackOffset: 0, onTrack: true, trackRubbering: 0,
    barrierPenetrationM: 0, barrierNormalX: 0, barrierNormalZ: 0,
  };
  for (let i = 0; i < 120; i++) {
    car.velocity.z = -56;
    car.wheelOmega.fill(56 / car.spec.tyreRadiusRearM);
    car.powertrain.gear = 4;
    car.step({ throttle: 0.4, brake: 0, steer: 0, clutch: false, shiftUp: false, shiftDown: false, pitLimiterToggle: false }, () => flatGround, dryConditions);
  }
  car.position.x = 0;
  car.position.z = 0;
  const baseY = car.position.y;
  const kerbQuery = (x: number, z: number): GroundSample => {
    const onKerb = x < -0.5 && x > -1.9 && z < -25 && z > -70;
    const across = onKerb ? Math.min(1, Math.max(0, (-0.5 - x) / 1.25)) : 0;
    const edge = Math.min(1, across / 0.2) * (1 - Math.max(0, (across - 0.78) / 0.22));
    const lift = onKerb ? 0.049 * edge : 0;
    const rib = onKerb ? 0.020 * (0.5 + 0.5 * Math.sin(z * 2.8)) * Math.sin(across * Math.PI) : 0;
    return {
      ...flatGround,
      groundY: lift,
      surface: onKerb ? 'kerb' : 'asphalt',
      kerbBumpM: rib,
      kerbSpacingM: onKerb ? 1.1 : undefined,
      trackS: Math.max(0, -z),
      trackOffset: x,
    };
  };
  let maxRollDeg = 0;
  let maxLiftM = 0;
  for (let i = 0; i < 300; i++) {
    car.step({ throttle: 0.55, brake: 0, steer: i < 150 ? -0.85 : 0, clutch: false, shiftUp: false, shiftDown: false, pitLimiterToggle: false }, kerbQuery, dryConditions);
    const q = car.telemetry.orientation;
    const roll = Math.abs(Math.asin(Math.max(-1, Math.min(1, 2 * (q.w * q.z + q.x * q.y))))) * 180 / Math.PI;
    maxRollDeg = Math.max(maxRollDeg, roll);
    maxLiftM = Math.max(maxLiftM, car.position.y - baseY);
  }
  expect(maxRollDeg).toBeLessThan(3.5);
  expect(maxLiftM).toBeLessThan(0.04);
});
