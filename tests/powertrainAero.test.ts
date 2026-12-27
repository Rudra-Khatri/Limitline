import { describe, expect, it } from 'vitest';
import { evaluateAerodynamics } from '../src/physics/aerodynamics';
import { createInitialPowertrainState, requestGearShift, stepPowertrain } from '../src/physics/powertrain';
import { DEFAULT_GT_R_SETUP, GT_R_SPEC } from '../src/physics/vehicleConfig';

describe('Aerodynamics & Powertrain', () => {
  it('transfers GT differential torque through preload and independent drive/coast ramps', () => {
    const drive = (throttle: number, diffOnPower: number, diffOffPower: number, clutch = false) => {
      const state = createInitialPowertrainState(20, GT_R_SPEC);
      state.gear = 2;
      const out = stepPowertrain(state, {
        throttle, brake: 0, speedMs: 27, drivenWheelAvgOmega: 84, wheelDiffDeltaOmega: 80,
        setup: { ...DEFAULT_GT_R_SETUP, diffOnPower, diffOffPower }, pitLimiterActive: false, dt: 1 / 300, clutch,
      }, GT_R_SPEC);
      return {
        transfer: (out.leftDriveTorqueNm - out.rightDriveTorqueNm) / 2,
        total: out.leftDriveTorqueNm + out.rightDriveTorqueNm,
      };
    };
    const preload = drive(0, 30, 25, true);
    expect(preload.transfer).toBeGreaterThan(0);
    expect(preload.total).toBe(0);
    const lowDriveLock = drive(1, 30, 25);
    const highDriveLock = drive(1, 80, 25);
    expect(highDriveLock.transfer).toBeGreaterThan(lowDriveLock.transfer);
    expect(highDriveLock.total).toBeCloseTo(lowDriveLock.total, 8);
    expect(drive(0, 30, 70).transfer).toBeGreaterThan(drive(0, 30, 25).transfer);
    expect(drive(0, 80, 25)).toEqual(drive(0, 30, 25));
  });

  it('scales downforce & drag quadratically with speed and reduces drag with slipstream', () => {
    const base = {
      frontRideHeightM: 0.052,
      rearRideHeightM: 0.062,
      setup: DEFAULT_GT_R_SETUP,
      slipstreamFactor: 0,
      frontWingDamage: 0,
      rearWingDamage: 0,
      floorDamage: 0,
    };
    const low = evaluateAerodynamics({ ...base, speedForwardMs: 30 }, GT_R_SPEC);
    const high = evaluateAerodynamics({ ...base, speedForwardMs: 60 }, GT_R_SPEC);

    const dfRatio = (high.downforceFrontN + high.downforceRearN) / (low.downforceFrontN + low.downforceRearN);
    expect(dfRatio).toBeCloseTo(4.0, 2);

    const slip = evaluateAerodynamics({ ...base, speedForwardMs: 70, slipstreamFactor: 0.8 }, GT_R_SPEC);
    const clean = evaluateAerodynamics({ ...base, speedForwardMs: 70 }, GT_R_SPEC);
    expect(slip.dragN).toBeLessThan(clean.dragN);
    expect(slip.downforceFrontN + slip.downforceRearN).toBeLessThan(clean.downforceFrontN + clean.downforceRearN);
  });

  it('cuts GT drive torque for 50 ms on upshifts and preserves downshift timing', () => {
    const state = createInitialPowertrainState(20, GT_R_SPEC);
    const step = () => stepPowertrain(state, {
      throttle: 1, brake: 0, speedMs: 18, drivenWheelAvgOmega: 51,
      wheelDiffDeltaOmega: 0, setup: DEFAULT_GT_R_SETUP, pitLimiterActive: false, dt: 1 / 300,
    }, GT_R_SPEC);
    const drive = step();
    requestGearShift(state, 2, GT_R_SPEC);
    for (let i = 0; i < 15; i++) {
      const cut = step();
      expect(cut.ignitionFraction).toBeLessThanOrEqual(0.05);
      expect(cut.engineTorqueNm).toBeLessThan(drive.engineTorqueNm * 0.15);
    }
    expect(state.gear).toBe(2);
    expect(step().ignitionFraction).toBe(1);
    requestGearShift(state, 1, GT_R_SPEC);
    expect(state.shiftTimerSec).toBe(0.075);
  });
});
