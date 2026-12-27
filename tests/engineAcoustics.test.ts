import { describe, expect, it } from 'vitest';
import { combustionState, enginePropagation } from '../src/audio/engineAcoustics';
import { vec3 } from '../src/core/math';
import { createInitialPowertrainState, stepPowertrain } from '../src/physics/powertrain';
import { GT_R_SPEC, DEFAULT_GT_R_SETUP } from '../src/physics/vehicleConfig';
import { VehiclePhysics } from '../src/physics/vehiclePhysics';

describe('engine acoustics', () => {
  it('uses effective throttle and ignition from the powertrain under pit limiting and shifts', () => {
    const car = new VehiclePhysics().telemetry;
    const state = createInitialPowertrainState(20, GT_R_SPEC);
    Object.assign(state, { gear: 2, pendingGear: 3, shiftTimerSec: 0.08 });
    const result = stepPowertrain(state, {
      throttle: 1, brake: 0, speedMs: 22.4, drivenWheelAvgOmega: 69, wheelDiffDeltaOmega: 0,
      setup: DEFAULT_GT_R_SETUP, pitLimiterActive: true, dt: 1 / 300,
    }, GT_R_SPEC);
    Object.assign(car, result, { throttle: 1, clutch: 1 });
    const sound = combustionState(car, GT_R_SPEC);
    expect(sound.throttle).toBeLessThan(0.5);
    expect(sound.ignition).toBeCloseTo(0.05);
    expect(sound.rpm).toBeGreaterThan(0);
  });

  it('models approaching and receding sources, a co-moving listener and the reflected path', () => {
    const car = new VehiclePhysics().telemetry;
    Object.assign(car, { position: vec3(3, 0.5, 20), velocity: vec3(0, 0, -51) });
    const listener = { position: vec3(0, 1.6, 0), right: vec3(1, 0, 0), velocity: vec3(0, 0, 0) };
    const coming = enginePropagation(car, listener, GT_R_SPEC, 0);
    expect(coming.pitch).toBeGreaterThan(1);
    expect(coming.pan).toBeGreaterThan(0);
    expect(enginePropagation(car, { ...listener, velocity: car.velocity }, GT_R_SPEC, 0).pitch).toBeCloseTo(1);
    expect(enginePropagation(car, listener, GT_R_SPEC, 1).groundLevel).toBeGreaterThan(coming.groundLevel);
    car.position.z = -44;
    const gone = enginePropagation(car, listener, GT_R_SPEC, 0);
    expect(gone.pitch).toBeLessThan(1);
    expect(gone.level).toBeLessThan(coming.level);
    expect(gone.exhaust).toBeGreaterThan(coming.exhaust);
  });
});
