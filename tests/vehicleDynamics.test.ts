import { describe, expect, it } from 'vitest';
import { GRAVITY, vec3 } from '../src/core/math';
import { PHYSICS_DT, PHYSICS_HZ, VehiclePhysics, type GroundSample } from '../src/physics/vehiclePhysics';

const asphalt: GroundSample = {
  groundY: 0, normal: vec3(0, 1, 0), surface: 'asphalt', kerbBumpM: 0,
  trackS: 0, trackOffset: 0, onTrack: true, trackRubbering: .5,
  barrierPenetrationM: 0, barrierNormalX: 0, barrierNormalZ: 0,
};
const ground = () => asphalt;
const dry = { wetness: 0, slipstreamFactor: 0 };
const neutral = { brake: 0, steer: 0, throttle: 0, shiftUp: false, shiftDown: false, pitLimiterToggle: false };

function fixture() {
  const car = new VehiclePhysics();
  car.assists.autoGears = false;
  car.assists.tractionControl = 0;
  car.reset(vec3(), 0);
  return car;
}

function axleLoads(car: VehiclePhysics) {
  const [fl, fr, rl, rr] = car.telemetry.wheels;
  return [fl.normalLoadN + fr.normalLoadN, rl.normalLoadN + rr.normalLoadN];
}

function rolling(kmh: number) {
  const car = fixture();
  car.powertrain.gear = 6;
  // Constant-speed rig for the approach only. Allow heave and pitch to settle
  // under the actual aero forces before releasing the car for the brake test.
  for (let i = 0; i < PHYSICS_HZ; i++) {
    car.velocity.z = -kmh / 3.6;
    for (let j = 0; j < 4; j++) {
      car.wheelOmega[j] = -car.velocity.z / (j < 2 ? car.spec.tyreRadiusFrontM : car.spec.tyreRadiusRearM);
    }
    car.step({ ...neutral, clutch: true }, ground, dry);
  }
  return car;
}

describe('GT3 fixed-step vehicle dynamics', () => {
  it('holds static equilibrium for five seconds without jitter', () => {
    const car = fixture();
    let peak = 0;
    for (let i = 0; i < 5 * PHYSICS_HZ; i++) {
      car.step(neutral, ground, dry);
      const { position, angularVelocity, orientation } = car;
      peak = Math.max(peak, Math.hypot(position.x, position.y - car.restCgHeight, position.z),
        car.telemetry.speedMs, Math.hypot(angularVelocity.x, angularVelocity.y, angularVelocity.z),
        Math.hypot(orientation.x, orientation.y, orientation.z), ...car.wheelOmega.map(Math.abs));
    }
    expect(car.telemetry.time).toBeCloseTo(5, 9);
    expect(peak).toBeLessThan(1e-9);
    expect(axleLoads(car).reduce((a, b) => a + b)).toBeCloseTo(car.telemetry.totalMassKg * GRAVITY, 6);
    console.info('Peak rest deviation', peak);
  });

  it('moves load forward under hard braking from 200 km/h', () => {
    const car = rolling(200);
    car.assists.abs = true;
    const [front, rear] = axleLoads(car);
    for (let i = 0; i < PHYSICS_HZ / 5; i++) {
      car.step({ ...neutral, brake: 1 }, ground, dry);
    }
    const [brakedFront, brakedRear] = axleLoads(car);
    expect(car.telemetry.speedKmh).toBeLessThan(195);
    expect(brakedFront).toBeGreaterThan(front + 1000);
    expect(brakedRear).toBeLessThan(rear - 1000);
    expect(brakedRear).toBeGreaterThan(0);
    console.info('Brake axle loads N', front, rear, brakedFront, brakedRear);
  });

  it('spins both rear tyres and completes a first-gear donut with TC off', () => {
    const car = fixture();
    const command = { ...neutral, steer: 1, throttle: 1 };
    let heading = 0, previous = 0, spinningTime = 0;
    for (let i = 0; i < PHYSICS_HZ * 6; i++) {
      car.step(command, ground, dry);
      const { x, y, z, w } = car.orientation;
      const yaw = Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
      heading += Math.atan2(Math.sin(yaw - previous), Math.cos(yaw - previous));
      previous = yaw;
      const [, , left, right] = car.telemetry.wheels;
      if (left.grounded && right.grounded && Math.min(left.slipRatio, right.slipRatio) > .5) spinningTime += PHYSICS_DT;
    }
    expect(car.telemetry.gear).toBe(1);
    expect(spinningTime).toBeGreaterThan(1);
    expect(Math.abs(heading)).toBeGreaterThan(2 * Math.PI);
    console.info('Net rotation degrees, simultaneous wheelspin seconds', heading * 180 / Math.PI, spinningTime);
  });

  it('supports the calculated aerodynamic load at 240 km/h', () => {
    const car = rolling(240);
    const { totalMassKg, downforceFrontN, downforceRearN } = car.telemetry;
    const weight = totalMassKg * GRAVITY;
    const [front, rear] = axleLoads(car);
    expect(front + rear).toBeGreaterThan(weight * 1.2);
    expect(Math.abs(front + rear - weight - downforceFrontN - downforceRearN)).toBeLessThan(50);
    console.info('Static weight and 240 km/h contact load N', weight, front + rear);
  });

  it('takes four fixed steps at 60 FPS and bounds tab stalls', () => {
    const car = fixture();
    const reference = fixture();
    const command = { ...neutral, throttle: 1 };
    expect(PHYSICS_DT).toBe(1 / 240);
    car.step(command, ground, dry, 1 / 60);
    for (let i = 0; i < 4; i++) reference.step(command, ground, dry);
    expect(car.telemetry).toEqual(reference.telemetry);
    car.step(command, ground, dry, 3600);
    car.step(command, ground, dry, NaN);
    expect(car.telemetry.time).toBeCloseTo(1 / 60 + .1, 9);
    expect(Number.isFinite(car.telemetry.speedMs)).toBe(true);
  });
});
