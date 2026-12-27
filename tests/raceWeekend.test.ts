import { describe, expect, it } from 'vitest';
import { AiDriver } from '../src/ai/aiDriver';
import { PHYSICS_DT, VehiclePhysics } from '../src/physics/vehiclePhysics';
import { createMappedCircuit } from '../src/track/mappedCircuits';
import { createValdoroCircuit } from '../src/track/valdoroCircuit';
import { LapTimingSystem } from '../src/track/lapTiming';
import { PitStop } from '../src/sim/pitStop';
import { computeRaceFlags, RaceSteward } from '../src/sim/raceControl';
import { buildGrid, DRIVERS } from '../src/sim/grid';
import { completeWeekendSession, constructorStandings, createWeekend, getWeekendSession, nextCareerRound } from '../src/sim/weekend';

const track = createMappedCircuit('red-bull-ring');

describe('race weekend systems', () => {
  it('drives the Red Bull Ring pit entry, serves a penalty before changing tyres and returns to the circuit', () => {
    const car = new VehiclePhysics(undefined, {
      autoGears: true, abs: true, tractionControl: 2, steeringAssist: 0,
      brakeAssist: false, racingLine: false, pitLimiterAssist: true,
    });
    const start = track.getSampleAtS(track.pitLane.entryS - 180);
    car.reset(start.pos, Math.atan2(-start.tangent.x, -start.tangent.z), start.s, start.normal);
    car.tyreStates.forEach(tyre => { tyre.wear = 0.45; });
    car.damage.frontWing = 0.20;
    car.powertrain.fuelKg = 15;
    const ai = new AiDriver({ name: 'Test driver', skill: 0.96, aggression: 0.6 });
    const pit = new PitStop(5);
    pit.request('hard');
    let stoppedFor = 0;
    let peakLimitedSpeed = 0;
    let priorS = start.s;
    let maxProgressJump = 0;
    for (let step = 0; step < 65 / PHYSICS_DT && pit.phase !== 'idle'; step++) {
      const controls = pit.update(car, track, PHYSICS_DT, true, 5);
      if (pit.phase === 'service') stoppedFor += PHYSICS_DT;
      car.step(controls ?? ai.computeInputs(car, track, [car], PHYSICS_DT, 0),
        (x, z, s) => track.queryGround(x, z, s), {
          wetness: 0, slipstreamFactor: 0, pitDriving: Boolean(controls),
          pitSpeedLimitMs: track.pitLane.speedLimitMs,
        });
      if (car.pitLimiterActive) peakLimitedSpeed = Math.max(peakLimitedSpeed, car.telemetry.speedMs);
      const s = pit.raceStation(track, car.telemetry.trackS);
      if (step > 0) {
        const advance = (s - priorS + track.totalLength * 1.5) % track.totalLength - track.totalLength / 2;
        maxProgressJump = Math.max(maxProgressJump, Math.abs(advance));
      }
      priorS = s;
    }
    expect(pit.phase).toBe('idle');
    expect(stoppedFor).toBeCloseTo(7.65, 1);
    expect(pit.stops).toBe(1);
    expect(pit.servedSeconds).toBe(5);
    expect(peakLimitedSpeed).toBeLessThan(track.pitLane.speedLimitMs + 0.56);
    expect(car.setup.tyreCompound).toBe('hard');
    expect(Math.max(...car.tyreStates.map(tyre => tyre.wear))).toBeLessThan(0.05);
    expect(car.powertrain.fuelKg).toBeLessThan(15);
    expect(car.damage.frontWing).toBeCloseTo(0.20);
    expect(car.telemetry.trackS).toBeLessThan(track.pitLane.exitS);
    expect(maxProgressJump).toBeLessThan(12);
  });

  it('requires a legal entry and a stationary car in its own box, then holds release for traffic', () => {
    const car = new VehiclePhysics();
    const traffic = new VehiclePhysics();
    const ground = track.queryGround.bind(track);
    const place = (vehicle: VehiclePhysics, s: number, offset = 0, headingError = 0) => {
      const marker = track.getPitStation(s, offset)!;
      const surface = ground(marker.position.x, marker.position.z);
      vehicle.reset({ ...marker.position, y: surface.groundY }, marker.yaw + headingError, surface.trackS, surface.normal);
      vehicle.telemetry.wheels.forEach(wheel => { wheel.surface = surface.surface; wheel.grounded = true; });
    };
    const pit = new PitStop(5);
    const box = track.getPitBoxDistance(pit.team);
    const offset = track.pitLane.boxOffset!;
    const gate = track.pitLane.speedControl![0] - 12;
    pit.request('hard');

    place(car, track.pitLane.speedControl![0] + 20);
    expect(pit.update(car, track, PHYSICS_DT, false, 0)).toBeUndefined();
    expect(pit.phase).toBe('requested');
    place(car, gate);
    expect(pit.update(car, track, PHYSICS_DT, false, 0)).toBeUndefined();
    expect(pit.phase).toBe('approach');

    place(car, track.getPitBoxDistance(4), offset);
    expect(pit.update(car, track, PHYSICS_DT, false, 0)).toBeUndefined();
    expect(pit.stops).toBe(0);
    place(car, box, 0);
    expect(pit.update(car, track, PHYSICS_DT, false, 0)).toBeUndefined();
    place(car, box, offset, 0.3);
    expect(pit.update(car, track, PHYSICS_DT, false, 0)).toBeUndefined();
    place(car, box, offset);
    expect(pit.update(car, track, PHYSICS_DT, false, 0, true)).toBeUndefined();
    expect(pit.wait).toBe('box');

    car.telemetry.wheels.forEach(wheel => { wheel.grounded = false; });
    const braking = { throttle: 0, brake: 1, steer: 0, shiftUp: false, shiftDown: false, pitLimiterToggle: false };
    for (let i = 0; i < 300 && pit.phase === 'approach'; i++) {
      car.step(braking, ground, { wetness: 0, slipstreamFactor: 0 });
      pit.update(car, track, PHYSICS_DT, false, 0);
    }
    expect(pit.phase).toBe('service');

    place(traffic, box - 28);
    traffic.telemetry.speedMs = 22;
    for (let elapsed = 0; elapsed < 3.5; elapsed += PHYSICS_DT) {
      expect(pit.update(car, track, PHYSICS_DT, false, 0, false, [traffic])?.brake).toBe(1);
    }
    expect(pit.phase).toBe('service');
    expect(pit.wait).toBe('release');
    expect(pit.stops).toBe(1);
    expect(car.setup.tyreCompound).toBe('hard');
    expect(pit.update(car, track, PHYSICS_DT, false, 0)).toBeUndefined();
    expect(pit.phase).toBe('exit');
    expect(pit.stops).toBe(1);

    place(car, track.pitLane.speedControl![1] + 3, -0.8);
    pit.update(car, track, PHYSICS_DT, false, 0);
    expect(pit.takeExitLineCut()).toBe(false);
    place(car, track.pitLane.speedControl![1] + 4, -1.45);
    pit.update(car, track, PHYSICS_DT, false, 0);
    expect(pit.takeExitLineCut()).toBe(true);
    pit.update(car, track, PHYSICS_DT, false, 0);
    expect(pit.takeExitLineCut()).toBe(false);
  });

  it('routes an AI car through Valdoro’s team box and yields before merging', () => {
    const valdoro = createValdoroCircuit();
    const car = new VehiclePhysics(undefined, {
      autoGears: true, abs: true, tractionControl: 2, steeringAssist: 0,
      brakeAssist: false, racingLine: false, pitLimiterAssist: false,
    });
    const opponent = new VehiclePhysics();
    const pit = new PitStop(9);
    const ground = valdoro.queryGround.bind(valdoro);
    const mergeS = valdoro.pitLane.mergeS!;
    const merge = valdoro.getPitStation(mergeS)!.position;
    opponent.telemetry.trackS = ground(merge.x, merge.z).trackS - 10;
    opponent.telemetry.speedMs = 50;
    pit.request('hard');

    const straight = valdoro.getSampleAtS(valdoro.pitLane.entryS + 28);
    car.reset(straight.pos, Math.atan2(-straight.tangent.x, -straight.tangent.z), straight.s, straight.normal);
    expect(pit.update(car, valdoro, PHYSICS_DT, false, 0)).toBeUndefined();
    expect(pit.phase).toBe('requested');
    const gate = valdoro.getPitStation(53)!;
    const entry = ground(gate.position.x, gate.position.z);
    car.reset({ ...gate.position, y: entry.groundY }, gate.yaw + Math.PI, entry.trackS, entry.normal);
    expect(pit.update(car, valdoro, PHYSICS_DT, false, 0)).toBeUndefined();
    car.reset({ ...gate.position, y: entry.groundY }, gate.yaw, entry.trackS, entry.normal);

    let waitingTime = 0;
    let peakLimitedSpeed = 0;
    for (let step = 0; step < 60 / PHYSICS_DT && pit.phase !== 'idle'; step++) {
      const traffic = waitingTime < 1 ? [opponent] : [];
      const controls = pit.update(car, valdoro, PHYSICS_DT, true, 0, false, traffic, 0.25);
      if (!controls) break;
      car.step(controls, ground, {
        wetness: 0.25, slipstreamFactor: 0, pitDriving: true,
        pitSpeedLimitMs: valdoro.pitLane.speedLimitMs,
      });
      if (car.pitLimiterActive) peakLimitedSpeed = Math.max(peakLimitedSpeed, car.telemetry.speedKmh);
      if (pit.wait === 'merge' && car.telemetry.speedMs < 0.7) {
        expect(pit.station!).toBeLessThan(mergeS - 7);
        waitingTime += PHYSICS_DT;
      }
    }
    expect(waitingTime).toBeGreaterThanOrEqual(1);
    expect(peakLimitedSpeed).toBeGreaterThan(75);
    expect(peakLimitedSpeed).toBeLessThan(81);
    expect(pit.phase).toBe('idle');
    expect(pit.stops).toBe(1);
    expect(car.telemetry.trackOffset).toBeGreaterThan(2.5);
    expect(car.damage.frontWing).toBe(0);
  }, 12_000);

  it('records a time penalty on the fourth separate breach and requires a mandatory compound in the dry', () => {
    const steward = new RaceSteward();
    for (let i = 0; i < 4; i++) {
      steward.update(0.01, true, false, 40, 22, 4);
      steward.update(0.01, true, false, 40, 22, 4);
      steward.update(0.30, false, false, 40, 22, 4);
    }
    expect(steward.violations).toBe(4);
    expect(steward.timePenalty).toBe(5);
    steward.recordCompound('soft');
    expect(steward.tyreRuleMet).toBe(false);
    steward.recordCompound('medium');
    expect(steward.tyreRuleMet).toBe(true);
    steward.serve(5);
    expect(steward.timePenalty).toBe(0);
    expect(steward.update(0.2, false, true, 9, 22, -1)).toMatch(/reprimand/);

    const exempt = new RaceSteward();
    for (let i = 0; i < 5; i++) {
      expect(exempt.update(0.01, true, false, 40, 22, 4, true)).toBeUndefined();
      exempt.update(0.30, false, false, 40, 22, 4, true);
    }
    expect(exempt.violations).toBe(0);
    expect(exempt.timePenalty).toBe(0);
    expect(exempt.update(0.2, false, true, 26, 22, 2, true)).toMatch(/speeding/);
    expect(exempt.timePenalty).toBe(5);
  });

  it('keeps a race lap valid while time trials reject a track-limits breach', () => {
    const race = new LapTimingSystem(track);
    const trial = new LapTimingSystem(track);
    race.enforceTrackLimits = false;
    const cut = (timing: LapTimingSystem) =>
      timing.update(20, 875, 14, true, [0, 0, 0], [0, 0, 0, 1], 0, 45, 'soft');
    expect(cut(race).lapValid).toBe(true);
    expect(cut(trial).lapValid).toBe(false);
  });

  it('keeps two seats per team and uses qualifying order for the 20-car grid and career points', () => {
    const career = { ...createWeekend(true, 9, 'red-bull-ring-gt', 4, 0.96, false), round: 0, phase: 3 };
    const q1 = [19, ...DRIVERS.map(driver => driver.id).filter(id => id !== 19)]
      .map((driverId, rank) => ({ driverId, timeMs: 104_000 + rank * 250 }));
    const q2 = completeWeekendSession(career, q1);
    expect(getWeekendSession(q2)?.aiCount).toBe(14);
    const q3 = completeWeekendSession(q2, q1.slice(0, 15));
    expect(getWeekendSession(q3)?.aiCount).toBe(9);
    const race = completeWeekendSession(q3, q1.slice(0, 10));
    const grid = buildGrid(19, career.team, race.grid);
    expect(grid).toHaveLength(20);
    expect(grid[0].id).toBe(19);
    expect(grid.filter(driver => driver.team === 9)).toHaveLength(2);
    const done = completeWeekendSession(race, q1.map(row => ({ ...row, disqualified: row.driverId === 0 })));
    expect(done.points[19]).toBe(25);
    expect(done.points[0]).toBe(0);
    expect(constructorStandings(done).find(team => team.name === 'Limitline Works')?.points).toBe(25);
    const next = nextCareerRound(done);
    expect(next.event).toBe('albert-park-gt');
    expect(next.points[19]).toBe(25);
  });

  it('triggers Yellow Flag for stopped cars ahead and Blue Flag when approached by a lapping car', () => {
    const L = 7004;
    const clear = computeRaceFlags(
      { trackS: 1000, speedMs: 65, onTrack: true, inPit: false, progress: 1000 },
      [{ trackS: 1120, speedMs: 64, onTrack: true, inPit: false, progress: 1120 }],
      L,
      true,
    );
    expect(clear).toEqual({ yellowFlag: false, blueFlag: false });

    const yellowAndBlue = computeRaceFlags(
      { trackS: 1000, speedMs: 55, onTrack: true, inPit: false, progress: 1000 },
      [
        { trackS: 1150, speedMs: 1.5, onTrack: false, inPit: false, progress: 1150 },
        { trackS: 970, speedMs: 70, onTrack: true, inPit: false, progress: L + 970 },
      ],
      L,
      true,
    );
    expect(yellowAndBlue).toEqual({ yellowFlag: true, blueFlag: true });
  });
});
