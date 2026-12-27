// Run with vite-node --script scripts/ai-race.ts for a three-lap Legend race.
import assert from 'node:assert/strict';
import { StintPlan } from '../src/ai/strategy';
import { slipstreamFactor } from '../src/sim/raceControl';
import { AiDriver } from '../src/ai/aiDriver';
import { vec3 } from '../src/core/math';
import { getGtCollisionShape, resolveCarPair } from '../src/physics/carCollision';
import { DEFAULT_GT_R_SETUP, GT_R_SPEC } from '../src/physics/vehicleConfig';
import { PHYSICS_DT, VehiclePhysics } from '../src/physics/vehiclePhysics';
import { DRIVERS, getGridOffset } from '../src/sim/grid';
import { createMappedCircuit } from '../src/track/mappedCircuits';

const spec = GT_R_SPEC;
const track = createMappedCircuit('red-bull-ring');
const cars = Array.from({ length: 5 }, (_, slot) => {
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
const drivers = cars.map((_, slot) => new AiDriver({ name: DRIVERS[slot].name, skill: 1.08 }, slot));
const plans = cars.map((car, slot) => new StintPlan(3, slot, car.powertrain.fuelKg));
const ground = track.queryGround.bind(track);
const distances = cars.map((_, i) => -14 - i * 8);
const times = cars.map(() => [] as number[]);
const length = track.totalLength;
for (let step = -220; step < 430 / PHYSICS_DT && times.some(t => t.length < 3); step++) {
  const time = step * PHYSICS_DT;
  for (const [slot, car] of cars.entries()) {
    const controls = drivers[slot].computeInputs(car, track, cars, PHYSICS_DT, 0, time);
    const before = car.telemetry.trackS;
    car.step(controls, ground, {
      wetness: 0,
      slipstreamFactor: slipstreamFactor(car, cars, track),
    });
    distances[slot] += (car.telemetry.trackS - before + 1.5 * length) % length - length / 2;
    const lap = times[slot].length + 1;
    assert(!plans[slot].shouldBox(car, lap, distances[slot] / length, 0, false, false));
    if (distances[slot] >= lap * length) {
      times[slot].push(Number(time.toFixed(2)));
    }
  }
  for (let a = 0; a < cars.length; a++) {
    for (let b = a + 1; b < cars.length; b++) resolveCarPair(cars[a], cars[b]);
  }
}
assert(times.every(t => t.length >= 3), 'Every car must finish');
const gaps = [0, 1, 2].map(i => {
  const crossings = times.map(t => t[i]);
  return Number((Math.max(...crossings) - Math.min(...crossings)).toFixed(2));
});
console.log('gt3', 'first-to-last gaps in seconds', gaps);
console.table(drivers.map(({ profile }, i) => ({ driver: profile.name, pace: profile.basePace, ...times[i] })));
assert(gaps[2] > gaps[0], 'Field should spread over three laps');
