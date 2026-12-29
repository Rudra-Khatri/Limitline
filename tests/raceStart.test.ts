import { expect, it } from 'vitest';
import { AiDriver } from '../src/ai/aiDriver';
import { vec3 } from '../src/core/math';
import { getGtCollisionShape, resolveCarPair } from '../src/physics/carCollision';
import { DEFAULT_GT_R_SETUP, GT_R_SPEC } from '../src/physics/vehicleConfig';
import { PHYSICS_DT, VehiclePhysics } from '../src/physics/vehiclePhysics';
import { DRIVERS, getGridOffset } from '../src/sim/grid';
import { createMappedCircuit } from '../src/track/mappedCircuits';

it.each([0.96, 1.08].map(skill => ({ spec: GT_R_SPEC, skill })))(
  'runs a full grid through Turn 1 (gt at $skill)', ({ spec, skill }) => {
  const track = createMappedCircuit('albert-park');
  const cars = Array.from({ length: 20 }, (_, slot) => {
    const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, undefined, spec);
    car.collisionShape = getGtCollisionShape(spec);
    car.assists = { ...car.assists, abs: true, tractionControl: 2, steeringAssist: 0, brakeAssist: false };
    const s = track.totalLength - 14 - slot * 8;
    const { pos, right, normal, tangent } = track.getInterpolatedAtS(s);
    const lateral = getGridOffset(slot);
    car.reset(vec3(pos.x + right.x * lateral, pos.y + right.y * lateral, pos.z + right.z * lateral),
      Math.atan2(-tangent.x, -tangent.z), s, normal);
    car.telemetry.trackOffset = lateral;
    return car;
  });
  const drivers = cars.map((_, slot) => new AiDriver({ name: DRIVERS[slot].name, skill }, slot));
  const ground = track.queryGround.bind(track);
  const lanes = new Set<number>();
  for (let step = -220; step < 18 * 300; step++) {
    for (const [slot, car] of cars.entries()) {
      const controls = drivers[slot].computeRaceInputs(car, track, cars, PHYSICS_DT, 0, step * PHYSICS_DT);
      car.step(controls, ground, { wetness: 0, slipstreamFactor: 0 });
      if (car.telemetry.trackS > 250 && car.telemetry.trackS < 260 && Math.abs(car.telemetry.trackOffset) > 1.2) {
        lanes.add(Math.sign(car.telemetry.trackOffset));
      }
      if (step === -1) {
        expect(car.powertrain.rpm).toBeGreaterThan(spec.limiterRpm * 0.60);
        expect(car.telemetry.speedMs).toBeLessThan(0.15);
      }
      if (step === 600) {
        expect(car.telemetry.speedKmh).toBeGreaterThan(58);
        expect(car.telemetry.trackOffset).toBeCloseTo(getGridOffset(slot), 0);
      }
    }
    for (let a = 0; a < cars.length; a++) {
      for (let b = a + 1; b < cars.length; b++) resolveCarPair(cars[a], cars[b]);
    }
  }
  expect(lanes.size).toBe(2);
  for (const car of cars) {
    expect(car.telemetry.trackS).toBeGreaterThan(210);
    expect(car.telemetry.trackS).toBeLessThan(1200);
    expect(car.telemetry.speedKmh).toBeGreaterThan(20);
    expect(car.damage.frontWing + car.damage.floor + car.damage.rearWing).toBeLessThan(0.10);
  }
}, 60_000);
