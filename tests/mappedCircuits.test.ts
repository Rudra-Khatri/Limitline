import { describe, expect, it } from 'vitest';
import { AiDriver } from '../src/ai/aiDriver';
import { DEG_TO_RAD, quatFromYawPitchRoll, vec3 } from '../src/core/math';
import { getGtCollisionShape } from '../src/physics/carCollision';
import { PHYSICS_DT, VehiclePhysics } from '../src/physics/vehiclePhysics';
import { eventFor, RACE_EVENTS, resolveRaceEvent } from '../src/sim/raceEvents';
import { PitStop } from '../src/sim/pitStop';
import { DISTRICT_CIRCUITS, createMappedCircuit, type MappedCircuitId } from '../src/track/mappedCircuits';

const venues: readonly [MappedCircuitId, number, number][] = [
  ['red-bull-ring', 4318, 65],
  ['albert-park', 5278, 8],
  ['buddh', 5125, 8],
];

describe('mapped Grand Prix circuits', () => {
  it.each(['gt-r', 'lamborghini-huracan-gt3'] as const)('settles a hard GT3 landing at Red Bull Ring with %s', async carId => {
    const event = eventFor('red-bull-ring', carId)!;
    const track = await event.circuit.createTrack();
    const ground = track.queryGround.bind(track);
    const car = new VehiclePhysics(event.defaultSetup, undefined, event.car);
    car.assists.tractionControl = 0;
    car.collisionShape = getGtCollisionShape(event.car);
    const start = track.getSampleAtS(2517);
    const yaw = Math.atan2(-start.tangent.x, -start.tangent.z);
    car.reset(start.pos, yaw, start.s, start.normal);
    car.orientation = quatFromYawPitchRoll(yaw, 0, 25 * DEG_TO_RAD);
    const speed = 28;
    car.velocity = vec3(-Math.sin(yaw) * speed, start.tangent.y * speed, -Math.cos(yaw) * speed);
    car.angularVelocity.z = 3.4;
    car.powertrain.gear = 3;
    car.wheelOmega = [speed / car.spec.tyreRadiusFrontM, speed / car.spec.tyreRadiusFrontM,
      speed / car.spec.tyreRadiusRearM, speed / car.spec.tyreRadiusRearM];

    for (let i = 0; i < 310; i++) {
      car.step({ throttle: 0.1, brake: 0, steer: 0, shiftUp: false, shiftDown: false,
        pitLimiterToggle: false }, ground, { wetness: 0, slipstreamFactor: 0 });
      const { x, z } = car.orientation;
      expect(1 - 2 * (x * x + z * z)).toBeGreaterThan(0.45);
    }
  });

  it('offers all circuits with every car and resolves links to retired tracks', () => {
    const circuits = [...venues.map(([id]) => id), ...DISTRICT_CIRCUITS.map(c => c.id)];
    const cars = new Set(RACE_EVENTS.map(event => event.car.id));
    expect(RACE_EVENTS).toHaveLength(circuits.length * cars.size);
    for (const id of circuits) {
      expect(new Set(RACE_EVENTS.filter(event => event.circuit.id === id).map(event => event.car.id))).toEqual(cars);
    }
    expect(resolveRaceEvent('valdoro-gt').id).toBe('red-bull-ring-gt');
    expect(resolveRaceEvent('porto-veloce').id).toBe('albert-park-gt');
    expect(resolveRaceEvent('moorland-arden').id).toBe('buddh-gt');
    expect(resolveRaceEvent('spa-strada-gt').id).toBe('red-bull-ring-gt');
    expect(resolveRaceEvent('monaco-bmw-m4-gt3-evo').id).toBe('red-bull-ring-bmw-m4-gt3-evo');
    expect(resolveRaceEvent('catalunya-porsche-992-gt3-r').id).toBe('red-bull-ring-porsche-992-gt3-r');
    expect(resolveRaceEvent('suzuka-gt').id).toBe('red-bull-ring-gt');
    expect(resolveRaceEvent('buddh-porsche-992-gt3-r').car.displayName).toBe('Porsche 911 GT3 R (992)');
  });

  it.each(venues)('%s has a closed racing surface, timing sectors and a separate pit lane', (id, length, relief) => {
    const track = createMappedCircuit(id);
    expect(Math.abs(track.totalLength - length)).toBeLessThan(10);
    expect(track.getInterpolatedAtS(track.totalLength).pos).toEqual(track.samples[0].pos);
    const elevations = track.samples.map(sample => sample.pos.y);
    expect(Math.max(...elevations) - Math.min(...elevations)).toBeGreaterThanOrEqual(relief - 0.01);
    expect(new Set(track.samples.map(sample => sample.sector))).toEqual(new Set([1, 2, 3]));

    for (let team = 0; team < 10; team++) {
      const box = track.getPitStation(track.getPitBoxDistance(team), track.pitLane.boxOffset)!;
      const surface = track.queryGround(box.position.x, box.position.z);
      expect(surface.surface).toBe('pitlane');
      expect(surface.barrierPenetrationM).toBe(0);
      expect(track.getPitApronWidth(track.getPitBoxDistance(team))).toBeGreaterThan(track.pitLane.boxOffset!);
    }
    expect(track.queryGround(0, 0).surface).not.toBe('pitlane');
  });

  const all = [...venues.map(([id]) => id), ...DISTRICT_CIRCUITS.map(c=>c.id)];
  it.each(all)('completes an AI lap of %s in the GT-R', async (id) => {
    const event = eventFor(id, 'gt-r')!;
    const track = await event.circuit.createTrack();
    const car = new VehiclePhysics(event.defaultSetup, undefined, event.car);
    car.assists = { ...car.assists, abs: true, tractionControl: 2 };
    const ai = new AiDriver({ name: 'Test driver', skill: 0.96, aggression: 0.6 });
    const ground = track.queryGround.bind(track);
    // A rolling start 150 m before pit entry puts the car mid-chicane at
    // Suzuka and mid-Rascasse at Monaco, already travelling at 144 km/h.
    const start = track.getSampleAtS(id.startsWith('district-') ? -60 : track.pitLane.entryS - 150);
    car.reset(start.pos, Math.atan2(-start.tangent.x, -start.tangent.z), start.s, start.normal);
    car.velocity = vec3(40 * start.tangent.x, 40 * start.tangent.y, 40 * start.tangent.z);
    car.powertrain.gear = 4;
    car.wheelOmega = [40 / event.car.tyreRadiusFrontM, 40 / event.car.tyreRadiusFrontM,
      40 / event.car.tyreRadiusRearM, 40 / event.car.tyreRadiusRearM];

    let lastS = start.s;
    let progress = 0;
    let offTime = 0;
    // Longer GP laps such as Spa take over three minutes in the GT-R.
    const lapBudget = Math.max(160, track.totalLength / 28);
    for (let step = 0; step < lapBudget / PHYSICS_DT && progress < track.totalLength; step++) {
      car.step(ai.computeInputs(car, track, [car], PHYSICS_DT), ground,
        { wetness: 0, slipstreamFactor: 0 });
      const telemetry = car.telemetry;
      progress += (telemetry.trackS - lastS + track.totalLength * 1.5) % track.totalLength - track.totalLength / 2;
      lastS = telemetry.trackS;
      if (telemetry.wheels.every(wheel => !['asphalt', 'rubbered', 'painted'].includes(wheel.surface))) offTime += PHYSICS_DT;
    }
    expect(progress).toBeGreaterThanOrEqual(track.totalLength);
    expect(offTime).toBeLessThan(0.5);
    expect(car.damage.frontWing).toBe(0);
  }, 20_000);

  it.each(all)('services a tyre change through the %s pit entry and exit', (id) => {
    const track = DISTRICT_CIRCUITS.find(c=>c.id===id)?.createTrack() ?? createMappedCircuit(id as MappedCircuitId);
    const car = new VehiclePhysics();
    car.assists = { ...car.assists, abs: true, tractionControl: 2 };
    const ai = new AiDriver({ name: 'Test driver', skill: 0.96, aggression: 0.6 });
    const ground = track.queryGround.bind(track);
    const start = track.getSampleAtS(track.pitLane.entryS - 35);
    car.reset(start.pos, Math.atan2(-start.tangent.x, -start.tangent.z), start.s, start.normal);
    const pit = new PitStop(5);
    pit.request('hard');
    for (let i = 0; i < 100 / PHYSICS_DT && pit.phase !== 'idle'; i++) {
      const controls = pit.update(car, track, PHYSICS_DT, true, 0);
      car.step(controls ?? ai.computeInputs(car, track, [car], PHYSICS_DT), ground, {
        wetness: 0, slipstreamFactor: 0, pitDriving: Boolean(controls),
        pitSpeedLimitMs: track.pitLane.speedLimitMs,
      });
    }
    expect(pit.stops, `phase ${pit.phase} at ${car.telemetry.trackS.toFixed(1)} m`).toBe(1);
    expect(car.setup.tyreCompound).toBe('hard');
    expect(pit.phase).toBe('idle');
    expect(car.damage.frontWing).toBe(0);
  }, 20_000);
});

it('keeps pit projection and station wrapping stable across cell and lap boundaries', () => {
  const track = createMappedCircuit('albert-park');
  for (let s = 0.25; s < track.pitLength; s += 1.35) {
    const p = track.getPitStation(s)!.position;
    expect(track.getPitLocation(p.x, p.z)?.s).toBeCloseTo(s, 6);
  }
  const length = track.totalLength;
  for (const sample of track.samples) {
    const wrapped = ((sample.s % length) + length) % length;
    const i = Math.floor(wrapped / length * track.samples.length) % track.samples.length;
    if (track.getSampleAtS(sample.s) !== track.samples[i]) throw new Error('Changed station at ' + sample.s);
  }
});
