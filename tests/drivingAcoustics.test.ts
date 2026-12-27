import { describe, expect, it } from 'vitest';
import { drivingAcoustics } from '../src/audio/drivingAcoustics';
import { VehiclePhysics } from '../src/physics/vehiclePhysics';

function rollingCar() {
  const car = new VehiclePhysics().telemetry;
  Object.assign(car, { speedMs: 55, gear: 4 });
  for (const wheel of car.wheels) Object.assign(wheel, { grounded: true, normalLoadN: 3300, surface: 'asphalt' });
  return car;
}

describe('driving acoustics', () => {
  it('builds a cue from loaded GT tyres before they start to squeal', () => {
    const car = rollingCar();
    expect(drivingAcoustics(car, 0).cornerLoad).toBe(0);
    for (const i of [0, 2]) {
      Object.assign(car.wheels[i], { normalLoadN: 5150, latForceN: 4260, slipAngleRad: 0.028, wheelSpeedMs: 54 });
    }
    const dry = drivingAcoustics(car, 0);
    expect(dry.cornerLoad).toBeGreaterThan(0.5);
    expect(dry.surfacePan).toBeLessThan(-0.3);
    expect(dry.squeal).toBe(0);
    expect(drivingAcoustics(car, 1).cornerLoad).toBeLessThan(dry.cornerLoad * 0.5);
  });

  it('softens high-speed wind as the car enters a wake', () => {
    const car = rollingCar();
    const clean = drivingAcoustics(car, 0);
    expect(clean.highSpeedWind).toBeGreaterThan(0);
    car.slipstreamGain = 0.9;
    const draft = drivingAcoustics(car, 0);
    expect(draft.highSpeedWind).toBeLessThan(clean.highSpeedWind);
    car.speedMs = 8;
    expect(drivingAcoustics(car, 0).highSpeedWind).toBe(0);
  });

  it('keeps brake and slip quiet without energy and during reverse', () => {
    const car = rollingCar();
    car.brake = 1;
    expect(drivingAcoustics(car, 0)).toMatchObject({ scrub: 0, brakeFriction: 0 });
    Object.assign(car.wheels[0], { brakeTempC: 690, brakePowerW: 34000, slipPowerW: 14000 });
    const hot = drivingAcoustics(car, 0);
    expect(hot.brakeFriction).toBeGreaterThan(0.9);
    expect(hot.scrub).toBeGreaterThan(0.5);
    expect(hot.surfacePan).toBeLessThan(-0.5);
    car.gear = -1;
    expect(drivingAcoustics(car, 0)).toMatchObject({ scrub: 0, brakeFriction: 0 });
  });

  it('distinguishes wet asphalt, unloaded wheels, kerbs and gravel', () => {
    const car = rollingCar();
    const dry = drivingAcoustics(car, 0);
    expect(dry.road).toBeGreaterThan(0.7);
    expect(dry.spray).toBe(0);
    expect(drivingAcoustics(car, 0.9).spray).toBeGreaterThan(0.9);
    Object.assign(car.wheels[0], { surface: 'kerb', suspensionVelocity: 1.7 });
    Object.assign(car.wheels[2], { surface: 'gravel' });
    const overRunoff = drivingAcoustics(car, 0);
    expect(overRunoff.kerb).toBeGreaterThan(0.35);
    expect(overRunoff.gravel).toBe(0.5);
    expect(overRunoff.suspension).toBeGreaterThan(0.5);
    for (const wheel of car.wheels) wheel.grounded = false;
    expect(drivingAcoustics(car, 1)).toMatchObject({ road: 0, suspension: 0, spray: 0, gravel: 0, kerb: 0 });
  });

  it('separates loaded wheelspin, lock-up and flat-spot cadence', () => {
    const car = rollingCar();
    const wheel = car.wheels[2];
    Object.assign(wheel, { longForceN: 4200, slipRatio: 0.54, slipPowerW: 34000, flatSpot: 0.15, angularVelocity: 2 * Math.PI * 16 });
    expect(drivingAcoustics(car, 0)).toMatchObject({ wheelspin: 1, lockup: 0, treadFrequency: 16 });
    wheel.isLocked = true;
    expect(drivingAcoustics(car, 0)).toMatchObject({ wheelspin: 0, lockup: 1 });
    wheel.grounded = false;
    expect(drivingAcoustics(car, 0)).toMatchObject({ wheelspin: 0, lockup: 0, treadPulse: 0 });
  });

  it('adds high-speed air above 180 km/h and audible lateral slip before full lock-up', () => {
    const car = rollingCar();
    car.speedMs = 50;
    expect(drivingAcoustics(car, 0).highSpeedWind).toBe(0);
    car.speedMs = 72;
    const clean = drivingAcoustics(car, 0);
    expect(clean.highSpeedWind).toBeGreaterThan(0.35);
    expect(clean.squeal).toBe(0);
    Object.assign(car.wheels[0], { slipAngleRad: 0.15, wheelSpeedMs: 68, latForceN: 4200 });
    const cornering = drivingAcoustics(car, 0);
    expect(cornering.squeal).toBeGreaterThan(0.6);
    expect(cornering.surfacePan).toBeLessThan(-0.4);
    expect(drivingAcoustics(car, 1).squeal).toBeLessThan(cornering.squeal * 0.5);
    car.wheels[0].grounded = false;
    expect(drivingAcoustics(car, 0).squeal).toBe(0);
  });
});

it('ramps low tyre groan before squeal on loaded pavement', () => {
  const car = rollingCar();
  const at = (degrees: number) => {
    for (const wheel of car.wheels) wheel.slipAngleRad = degrees * Math.PI / 180;
    return drivingAcoustics(car, 0);
  };
  expect(at(2).groan).toBe(0);
  const onset = at(3);
  expect(onset.groan).toBeGreaterThan(onset.squeal);
  expect(at(5).groan).toBeGreaterThan(onset.groan);
  expect(at(7).groan).toBeGreaterThan(0.8);
  expect(drivingAcoustics(car, 1).groan).toBeLessThan(0.5);
  car.gear = -1;
  expect(at(7).groan).toBe(0);
  car.gear = 2;
  for (const wheel of car.wheels) wheel.grounded = false;
  expect(at(7).groan).toBe(0);
});
