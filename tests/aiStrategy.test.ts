import { expect, it } from 'vitest';
import { AiDriver } from '../src/ai/aiDriver';
import { StintPlan, pitWindow } from '../src/ai/strategy';
import { DEFAULT_GT_R_SETUP, GT_R_SPEC } from '../src/physics/vehicleConfig';
import { PHYSICS_DT, VehiclePhysics } from '../src/physics/vehiclePhysics';
import { TrackSpline } from '../src/track/trackSpline';
import { strategies } from '../src/sim/tyrePlan';

it('keeps every sprint entrant out even on worn tyres and low fuel, except critical damage', () => {
  const car = new VehiclePhysics();
  car.tyreStates[0].wear = 1;
  car.powertrain.fuelKg = 0.1;
  for (const laps of [3, 5]) {
    expect(strategies(0, laps)[0].stops).toHaveLength(0);
    for (let id = 0; id < 20; id++) {
      const plan = new StintPlan(laps, id, 28);
      for (let lap = 1; lap <= laps; lap++) {
        expect(plan.shouldBox(car, lap, lap - 0.1, 0, false, false)).toBe(false);
      }
    }
  }
  car.damage.suspension[0] = 1;
  expect(new StintPlan(3, 0, 28).shouldBox(car, 2, 1.5, 0, false, false)).toBe(true);
});

it('splits teammates, defers for a busy box and protects the final two laps', () => {
  const car = new VehiclePhysics();
  for (let laps = 6; laps <= 44; laps++) {
    for (let id = 0; id < 20; id += 2) {
      const { target, open, close } = pitWindow(laps, id);
      expect(target).not.toBe(pitWindow(laps, id + 1).target);
      expect(target).toBeGreaterThanOrEqual(open);
      expect(target).toBeLessThanOrEqual(close);
      const plan = new StintPlan(laps, id, car.powertrain.fuelKg);
      expect(plan.shouldBox(car, target, target - 0.5, 0, false, false)).toBe(true);
      expect(plan.shouldBox(car, target, target - 0.5, 0, false, true)).toBe(target === close);
      expect(plan.shouldBox(car, laps - 1, laps - 1.5, 0, false, false)).toBe(false);
    }
  }
  const plan = new StintPlan(12, 1, 21);
  car.powertrain.fuelKg = 1;
  expect(plan.shouldBox(car, 11, 10, 1, false, false)).toBe(true);
  plan.service(car, 10);
  expect(car.powertrain.fuelKg).toBeGreaterThan(4);
});

it('matches full pedal and beats a delayed exit (gt)', () => {
  const track = new TrackSpline([[0,0],[0,-1000],[0,-2000],[0,-3000],[0,-4000],[0,-5000],[0,-6000],
    [500,-6000],[500,0]].map(([x,z]) => ({ x, z, y: 0, width: 14, bankingDeg: 0, runoffLeft: 5, runoffRight: 5 })),
    [], { entryS: 0, exitS: 100, lateralOffset: 10, speedLimitMs: 20 });
  const driver = new AiDriver({ name: 'Legend', skill: 1.08 });
  const ground = track.queryGround.bind(track);
  const start = track.getSampleAtS(1200);
  const cars = Array.from({length: 3}, () => {
    const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, undefined, GT_R_SPEC);
    car.reset(start.pos, 0, start.s, start.normal);
    car.velocity.z = -30;
    car.powertrain.gear = 3;
    car.wheelOmega = [30/GT_R_SPEC.tyreRadiusFrontM, 30/GT_R_SPEC.tyreRadiusFrontM, 30/GT_R_SPEC.tyreRadiusRearM, 30/GT_R_SPEC.tyreRadiusRearM];
    return car;
  });
  const [ai, player, slow] = cars;
  const env = { wetness: 0, slipstreamFactor: 0 };
  let minThrottle = 1;
  for (let i = 0; i < 35 / PHYSICS_DT; i++) {
    const input = driver.computeInputs(ai, track, [ai], PHYSICS_DT);
    minThrottle = Math.min(minThrottle, input.throttle);
    ai.step(input, ground, env);
    player.step({ ...input, steer: 0, throttle: 1, brake: 0 }, ground, env);
    slow.step({ ...input, steer: 0, throttle: i < 300 ? 0.4 : 1, brake: 0 }, ground, env);
    if (i === 1500) expect(ai.telemetry.trackS - slow.telemetry.trackS).toBeGreaterThan(5);
  }
  expect(minThrottle).toBe(1);
  expect(ai.telemetry.speedKmh).toBeGreaterThan(player.telemetry.speedKmh - 0.5);
}, 20000);

it.each([-1, 1])('takes the open side of a stopped car without waiting behind it (side %i)', side => {
  const track = new TrackSpline([[0,0],[0,-500],[0,-1000],[0,-1500],[0,-2000],[500,-2000],[500,0]]
    .map(([x,z]) => ({ x, z, y: 0, width: 12, bankingDeg: 0, runoffLeft: 5, runoffRight: 5 })),
    [], { entryS: 0, exitS: 100, lateralOffset: 10, speedLimitMs: 20 });
  const driver = new AiDriver({ name: 'Legend', skill: 1.08 });
  const ground = track.queryGround.bind(track);
  const cars = [new VehiclePhysics(), new VehiclePhysics()];
  const [ai, blocker] = cars;
  const start = track.getSampleAtS(800);
  const obstacle = track.getSampleAtS(875);
  ai.reset(start.pos, 0, start.s, start.normal);
  ai.velocity.z = -40;
  ai.telemetry.speedMs = 40;
  ai.wheelOmega.fill(40 / ai.spec.tyreRadiusRearM);
  ai.powertrain.gear = 4;
  blocker.reset({ ...obstacle.pos, x: obstacle.pos.x + side * 1.5 }, 0, obstacle.s, obstacle.normal);
  blocker.telemetry.trackOffset = side * 1.5;
  let clearance = Infinity;
  for (let step = 0; step < 2.5 / PHYSICS_DT; step++) {
    const controls = driver.computeRaceInputs(ai, track, cars, PHYSICS_DT);
    ai.step(controls, ground, { wetness: 0, slipstreamFactor: 0 });
    if (Math.abs(ai.telemetry.trackS - obstacle.s) < 5) {
      clearance = Math.min(clearance, side * (blocker.telemetry.trackOffset - ai.telemetry.trackOffset));
    }
  }
  expect(ai.telemetry.trackS).toBeGreaterThan(obstacle.s + 8);
  expect(ai.telemetry.speedMs).toBeGreaterThan(36);
  expect(clearance).toBeGreaterThan(2.5);
  expect(ai.telemetry.onTrack).toBe(true);
});
