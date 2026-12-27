import { describe, expect, it } from 'vitest';
import { AiDriver } from '../src/ai/aiDriver';
import { vec3 } from '../src/core/math';
import { getGtCollisionShape, resolveCarPair } from '../src/physics/carCollision';
import { DEFAULT_GT_R_SETUP, DEFAULT_VELOCE_GT_SETUP, GT_R_SPEC, VELOCE_GT_SPEC } from '../src/physics/vehicleConfig';
import { PHYSICS_DT, VehiclePhysics } from '../src/physics/vehiclePhysics';
import { getGridOffset } from '../src/sim/grid';
import { createMoorlandCircuit, createPortoCircuit } from '../src/track/gtCircuits';
import { createMappedCircuit } from '../src/track/mappedCircuits';
import { createValdoroCircuit } from '../src/track/valdoroCircuit';

const dry = { wetness: 0, slipstreamFactor: 0 };
const neutralInputs = {
  throttle: 0,
  brake: 0,
  steer: 0,
  shiftUp: false,
  shiftDown: false,
  pitLimiterToggle: false,
};

describe('GT3 Assists, Repelling ABS & Competitive AI Pace', () => {
  it('threshold ABS repels wheel lockups under full braking while maximizing deceleration', () => {
    const track = createMappedCircuit('red-bull-ring');
    const ground = track.queryGround.bind(track);
    const car = new VehiclePhysics(undefined, {
      autoGears: true,
      abs: true,
      tractionControl: 2,
      steeringAssist: 0,
      brakeAssist: 0,
      racingLine: false,
      pitLimiterAssist: false,
    });
    // Place on straight approach toward T3 hairpin
    const smp = track.getSampleAtS(820);
    car.reset(smp.pos, Math.atan2(-smp.tangent.x, -smp.tangent.z), smp.s, smp.normal);
    const v0 = 72; // 259 km/h
    car.velocity = vec3(smp.tangent.x * v0, smp.tangent.y * v0, smp.tangent.z * v0);
    car.wheelOmega.fill(v0 / GT_R_SPEC.tyreRadiusRearM);
    car.powertrain.gear = 6;

    let anyLocked = false;
    let peakDecelG = 0;
    let steps = 0;
    for (let i = 0; i < 300 * 4 && (i === 0 || car.telemetry.speedKmh > 60); i++) {
      car.step({ ...neutralInputs, brake: 1 }, ground, dry, PHYSICS_DT);
      steps++;
      if (car.telemetry.wheels.some((w) => w.isLocked)) anyLocked = true;
      peakDecelG = Math.max(peakDecelG, -car.telemetry.longG);
    }

    expect(steps).toBeGreaterThan(30);
    expect(anyLocked).toBe(false);
    expect(peakDecelG).toBeGreaterThan(1.3);
    expect(car.telemetry.speedKmh).toBeLessThan(65);
  });

  it('AI pushes full throttle out of corners and holds strong GT3 straight velocity', () => {
    const track = createMappedCircuit('red-bull-ring');
    const ground = track.queryGround.bind(track);
    const aiCar = new VehiclePhysics(undefined, {
      autoGears: true,
      abs: true,
      tractionControl: 2,
      steeringAssist: 0,
      brakeAssist: false,
      racingLine: false,
      pitLimiterAssist: false,
    });
    const driver = new AiDriver({ name: 'Legend AI', skill: 1.04, aggression: 0.8 });

    // Start accelerating uphill out of Turn 1 toward Turn 3
    const s = track.getSampleAtS(460);
    aiCar.reset(s.pos, Math.atan2(-s.tangent.x, -s.tangent.z), s.s, s.normal);
    const vInit = 52;
    aiCar.velocity = vec3(s.tangent.x * vInit, s.tangent.y * vInit, s.tangent.z * vInit);
    aiCar.wheelOmega.fill(vInit / GT_R_SPEC.tyreRadiusRearM);
    aiCar.powertrain.gear = 4;

    let peakKmh = 0;
    let sawFullThrottle = false;
    for (let i = 0; i < 300 * 7; i++) {
      const inputs = driver.computeInputs(aiCar, track, [aiCar], PHYSICS_DT);
      if (inputs.throttle > 0.96) sawFullThrottle = true;
      aiCar.step(inputs, ground, dry, PHYSICS_DT);
      peakKmh = Math.max(peakKmh, aiCar.telemetry.speedKmh);
    }

    expect(sawFullThrottle).toBe(true);
    expect(peakKmh).toBeGreaterThan(210);
    expect(aiCar.telemetry.onTrack).toBe(true);
  });

  it.each([
    ['Red Bull Ring in the GT-R', () => createMappedCircuit('red-bull-ring'), GT_R_SPEC, DEFAULT_GT_R_SETUP],
    ['Valdoro in the GT-R', createValdoroCircuit, GT_R_SPEC, DEFAULT_GT_R_SETUP],
    ['Porto Levante in the Veloce', createPortoCircuit, VELOCE_GT_SPEC, DEFAULT_VELOCE_GT_SETUP],
    ['Moorland Park in the Veloce', createMoorlandCircuit, VELOCE_GT_SPEC, DEFAULT_VELOCE_GT_SETUP],
  ] as const)(
    'drives a clean lap of %s with the GT braking and cornering limits',
    (_name, createTrack, spec, setup) => {
      const track = createTrack();
      const car = new VehiclePhysics(setup, undefined, spec);
      car.collisionShape = getGtCollisionShape(spec);
      car.assists = { ...car.assists, abs: true, tractionControl: 2 };
      const driver = new AiDriver({ name: 'GT driver', skill: 0.96, aggression: 0.6 });
      const ground = track.queryGround.bind(track);
      const start = track.getSampleAtS(track.pitLane.entryS - 150);
      car.reset(start.pos, Math.atan2(-start.tangent.x, -start.tangent.z), start.s, start.normal);
      car.velocity = vec3(40 * start.tangent.x, 40 * start.tangent.y, 40 * start.tangent.z);
      car.powertrain.gear = 3;
      car.wheelOmega = [40 / spec.tyreRadiusFrontM, 40 / spec.tyreRadiusFrontM,
        40 / spec.tyreRadiusRearM, 40 / spec.tyreRadiusRearM];

      let lastS = start.s;
      let progress = 0;
      let offTime = 0;
      for (let step = 0; step < 210 / PHYSICS_DT && progress < track.totalLength; step++) {
        car.step(driver.computeInputs(car, track, [car], PHYSICS_DT), ground, dry);
        const telemetry = car.telemetry;
        progress += (telemetry.trackS - lastS + track.totalLength * 1.5) % track.totalLength - track.totalLength / 2;
        lastS = telemetry.trackS;
        if (telemetry.wheels.every(wheel => !['asphalt', 'rubbered', 'painted'].includes(wheel.surface))) offTime += PHYSICS_DT;
      }
      expect(progress).toBeGreaterThanOrEqual(track.totalLength);
      expect(offTime).toBeLessThan(0.5);
      expect(car.damage.frontWing).toBe(0);
    },
    20_000,
  );

  it.each([['Red Bull Ring', () => createMappedCircuit('red-bull-ring')], ['Valdoro', createValdoroCircuit]] as const)(
    'launches a full %s grid in two lanes without a chain of stopped cars',
    (_name, createTrack) => {
      const track = createTrack();
      const ground = track.queryGround.bind(track);
      const cars = Array.from({ length: 20 }, (_, slot) => {
        const car = new VehiclePhysics();
        car.assists = { ...car.assists, abs: true, tractionControl: 2 };
        const s = track.totalLength - 14 - slot * 8;
        const { pos, right, normal, tangent } = track.getInterpolatedAtS(s);
        const lateral = getGridOffset(slot);
        car.reset(vec3(pos.x + right.x * lateral, pos.y + right.y * lateral, pos.z + right.z * lateral),
          Math.atan2(-tangent.x, -tangent.z), s, normal);
        car.telemetry.trackOffset = lateral;
        return car;
      });
      const drivers = cars.map((_, slot) => new AiDriver({
        name: `Driver ${slot}`, skill: 0.96 + (9 - slot) * 0.004, aggression: 0.55 + (slot % 3) * 0.18,
      }, slot));

      for (let step = -150; step < 900; step++) {
        for (const [slot, car] of cars.entries()) {
          const controls = drivers[slot].computeInputs(car, track, cars, PHYSICS_DT, 0, step * PHYSICS_DT);
          car.step(controls, ground, dry);
          if (step === -1) {
            expect(car.powertrain.rpm).toBeGreaterThan(car.spec.limiterRpm * 0.60);
            expect(car.telemetry.speedMs).toBeLessThan(0.15);
          }
        }
        for (let a = 0; a < cars.length; a++) {
          for (let b = a + 1; b < cars.length; b++) resolveCarPair(cars[a], cars[b]);
        }
      }
      for (const [slot, car] of cars.entries()) {
        expect(car.telemetry.speedKmh).toBeGreaterThan(58);
        expect(Math.abs(car.telemetry.trackOffset - getGridOffset(slot))).toBeLessThan(0.5);
        expect(car.damage.frontWing).toBe(0);
      }
    }, 15_000,
  );

  it('absorbs substantial speed on angled wall collisions instead of gliding at full speed', () => {
    const track = createMappedCircuit('red-bull-ring');
    const ground = track.queryGround.bind(track);
    const car = new VehiclePhysics();
    const s = track.getSampleAtS(700);
    // Point car ~25 degrees toward right barrier at 250 km/h
    const baseYaw = Math.atan2(-s.tangent.x, -s.tangent.z);
    car.reset(
      vec3(s.pos.x + s.right.x * (s.rightBarrier - 2.5), s.pos.y, s.pos.z + s.right.z * (s.rightBarrier - 2.5)),
      baseYaw - 0.44,
      s.s,
      s.normal
    );
    const vImpact = 70; // 252 km/h
    const dirX = Math.sin(-(baseYaw - 0.44));
    const dirZ = -Math.cos(-(baseYaw - 0.44));
    car.velocity = vec3(dirX * vImpact, 0, dirZ * vImpact);
    car.wheelOmega.fill(vImpact / 0.36);
    car.powertrain.gear = 6;

    for (let i = 0; i < 60; i++) {
      car.step(neutralInputs, ground, dry, PHYSICS_DT);
    }
    expect(car.telemetry.speedKmh).toBeLessThan(165);
  });

  it('caps sustained speed on grass at roughly 40% below asphalt top speed', () => {
    const carGrass = new VehiclePhysics(undefined, {
      autoGears: true,
      abs: false,
      tractionControl: 2,
      steeringAssist: 0,
      brakeAssist: 0,
      racingLine: false,
      pitLimiterAssist: false,
    });
    const carAsphalt = new VehiclePhysics(undefined, { ...carGrass.assists });
    const makeGround = (surface: 'asphalt' | 'grass') => () => ({
      groundY: 0,
      normal: vec3(0, 1, 0),
      surface,
      kerbBumpM: 0,
      trackS: 0,
      trackOffset: surface === 'grass' ? 14 : 0,
      onTrack: surface === 'asphalt',
      trackRubbering: 0,
      barrierPenetrationM: 0,
      barrierNormalX: 0,
      barrierNormalZ: 0,
    });

    carAsphalt.reset(vec3(), 0);
    carGrass.reset(vec3(), 0);
    const startSpeed = 78; // Enter grass at 280 km/h under full throttle
    carAsphalt.velocity.z = -startSpeed;
    carAsphalt.wheelOmega.fill(startSpeed / 0.36);
    carAsphalt.powertrain.gear = 6;
    carGrass.velocity.z = -startSpeed;
    carGrass.wheelOmega.fill(startSpeed / 0.36);
    carGrass.powertrain.gear = 6;

    for (let i = 0; i < 300 * 10; i++) {
      carAsphalt.step({ ...neutralInputs, throttle: 1 }, makeGround('asphalt'), dry, PHYSICS_DT);
      carGrass.step({ ...neutralInputs, throttle: 1 }, makeGround('grass'), dry, PHYSICS_DT);
    }

    expect(carGrass.telemetry.speedKmh).toBeLessThan(carAsphalt.telemetry.speedKmh * 0.65);
    expect(carGrass.telemetry.speedKmh).toBeGreaterThan(120);
  });

  it('leaves GT steering neutral when approaching a corner with full steering assistance', () => {
    const track = createPortoCircuit();
    const ground = track.queryGround.bind(track);
    const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, {
      autoGears: true,
      abs: true,
      tractionControl: 2,
      steeringAssist: 1,
      brakeAssist: 2,
      racingLine: false,
      pitLimiterAssist: false,
    }, GT_R_SPEC);
    car.collisionShape = getGtCollisionShape(GT_R_SPEC);
    const start = track.getSampleAtS(track.pitLane.entryS - 150);
    car.reset(start.pos, Math.atan2(-start.tangent.x, -start.tangent.z), start.s, start.normal);
    car.velocity = { x: start.tangent.x * 26, y: start.tangent.y * 26, z: start.tangent.z * 26 };
    car.wheelOmega.fill(26 / GT_R_SPEC.tyreRadiusRearM);
    for (let i = 0; i < 180; i++) {
      car.step({ ...neutralInputs, keyboardSteering: true, throttle: 0.4 }, ground, dry, PHYSICS_DT);
      expect(car.telemetry.steerAngleRad).toBe(0);
    }
  }, 15_000);
});
