import { describe, expect, it } from 'vitest';
import { DEG_TO_RAD } from '../src/core/math';
import { createInitialTyreState, evaluateTyre, type TyreInput } from '../src/physics/tyreModel';

const steadyForce = (load: number, slipAngleDeg: number, slipRatio: number) => {
  const state = createInitialTyreState(24);
  state.surfaceTempC = state.coreTempC = 90;
  state.relaxedSlipAngle = slipAngleDeg * DEG_TO_RAD;
  return evaluateTyre(state, {
    normalLoadN: load, wheelLinearVelLong: 40, wheelLinearVelLat: -40 * Math.tan(state.relaxedSlipAngle),
    wheelAngularVel: 40 * (1 + slipRatio) / 0.35, tyreRadiusM: 0.35, camberRad: 0,
    isLeftWheel: true, compound: 'medium', surface: 'asphalt', wetness: 0,
    trackRubbering: 0.5, targetColdPressurePsi: 24, dt: 1 / 300,
  });
};

it('trades away braking and cornering force before reaching the friction limit', () => {
  const pureBrake = steadyForce(4500, 0, -0.03);
  const pureCorner = steadyForce(4500, 2, 0);
  const trailBrake = steadyForce(4500, 2, -0.03);
  expect(Math.abs(trailBrake.longForceN)).toBeLessThan(Math.abs(pureBrake.longForceN) * 0.98);
  expect(trailBrake.latForceN).toBeLessThan(pureCorner.latForceN * 0.97);
  expect(trailBrake.longForceN).toBeLessThan(0);
  expect(trailBrake.latForceN).toBeGreaterThan(0);
});

it('shifts peak cornering force to a greater slip angle as load rises', () => {
  const peak = (load: number) => {
    let bestForce = 0;
    let bestAngle = 0;
    for (let angle = 4; angle <= 12; angle += 0.25) {
      const { latForceN } = steadyForce(load, angle, 0);
      if (latForceN > bestForce) {
        bestForce = latForceN;
        bestAngle = angle;
      }
    }
    return { force: bestForce, angle: bestAngle };
  };
  const nominal = peak(4500);
  expect(nominal.angle).toBeGreaterThanOrEqual(5);
  expect(nominal.angle).toBeLessThanOrEqual(8);
  expect(steadyForce(4500, 12, 0).latForceN).toBeGreaterThan(nominal.force * 0.9);
  const light = peak(2250);
  const heavy = peak(6750);
  expect(heavy.angle).toBeGreaterThan(light.angle + 0.5);
  expect(heavy.force).toBeGreaterThan(light.force);
  expect(heavy.force).toBeLessThan(light.force * 3);
});

describe('Pacejka Tyre Model', () => {
  it('aligns a locked tyre’s force with the slide and drops its steering torque', () => {
    const speed = 40;
    const lateralSpeed = 4;
    const radius = 0.36;
    const force = (wheelAngularVel: number) => {
      const state = createInitialTyreState(22);
      state.relaxedSlipAngle = -Math.atan2(lateralSpeed, speed);
      return evaluateTyre(state, {
        normalLoadN: 3200, wheelLinearVelLong: speed, wheelLinearVelLat: lateralSpeed,
        wheelAngularVel, tyreRadiusM: radius, camberRad: 0, isLeftWheel: true,
        compound: 'soft', surface: 'asphalt', wetness: 0, trackRubbering: 0.5,
        targetColdPressurePsi: 22, dt: 1 / 300,
      });
    };
    const rolling = force(speed / radius);
    const locked = force(0);
    expect(locked.slipRatio).toBeCloseTo(-speed / Math.hypot(speed, .5), 10);
    expect(locked.longForceN).toBeLessThan(-3000);
    expect(locked.latForceN / locked.longForceN).toBeCloseTo(lateralSpeed / speed, 5);
    expect(Math.abs(locked.latForceN)).toBeLessThan(Math.abs(rolling.latForceN) * 0.2);
    expect(locked.aligningTorqueNm).toBeCloseTo(0, 5);
  });

  it('produces zero lateral/longitudinal force at zero slip and zero normal load', () => {
    const state = createInitialTyreState(22);
    const unloaded = evaluateTyre(state, {
      normalLoadN: 0,
      wheelLinearVelLong: 30,
      wheelLinearVelLat: 2,
      wheelAngularVel: 83,
      tyreRadiusM: 0.36,
      camberRad: 0,
      isLeftWheel: true,
      compound: 'soft',
      surface: 'asphalt',
      wetness: 0,
      trackRubbering: 0.5,
      targetColdPressurePsi: 22,
      dt: 1 / 300,
    });
    expect(unloaded.longForceN).toBe(0);
    expect(unloaded.latForceN).toBe(0);

    const zeroSlip = evaluateTyre(state, {
      normalLoadN: 3200,
      wheelLinearVelLong: 40,
      wheelLinearVelLat: 0,
      wheelAngularVel: 40 / 0.36,
      tyreRadiusM: 0.36,
      camberRad: 0,
      isLeftWheel: true,
      compound: 'soft',
      surface: 'asphalt',
      wetness: 0,
      trackRubbering: 0.5,
      targetColdPressurePsi: 22,
      dt: 1 / 300,
    });
    expect(Math.abs(zeroSlip.longForceN)).toBeLessThan(1);
    expect(Math.abs(zeroSlip.latForceN)).toBeLessThan(1);
  });

  it('exhibits progressive slip angle peak and gentle post-peak falloff', () => {
    const forces: number[] = [];
    for (const deg of [1, 3, 6, 9, 14, 22]) {
      const state = createInitialTyreState(22);
      state.surfaceTempC = 96;
      state.coreTempC = 95;
      const vForward = 50;
      const vLat = -vForward * Math.tan(deg * DEG_TO_RAD);
      let out;
      // Step several ticks for relaxation length to settle
      for (let i = 0; i < 40; i++) {
        out = evaluateTyre(state, {
          normalLoadN: 3200,
          wheelLinearVelLong: vForward,
          wheelLinearVelLat: vLat,
          wheelAngularVel: vForward / 0.36,
          tyreRadiusM: 0.36,
          camberRad: 0,
          isLeftWheel: true,
          compound: 'soft',
          surface: 'asphalt',
          wetness: 0,
          trackRubbering: 0.5,
          targetColdPressurePsi: 22,
          dt: 1 / 300,
        });
      }
      forces.push(out!.latForceN);
    }

    // Peak lateral grip should occur around 6..9 deg, not abruptly vanish at 22 deg
    const peak = Math.max(...forces);
    expect(peak).toBeGreaterThan(4500);
    expect(forces[2]).toBeGreaterThan(forces[0]);
    expect(forces[5]).toBeLessThan(peak);
    expect(forces[5]).toBeGreaterThan(peak * 0.65);
  });

  it('exhibits load sensitivity and surface grip differences', () => {
    const stepOnce = (load: number, surface: 'rubbered' | 'grass', tempC = 96) => {
      const state = createInitialTyreState(22);
      state.surfaceTempC = tempC;
      state.coreTempC = tempC;
      let out;
      for (let i = 0; i < 30; i++) {
        out = evaluateTyre(state, {
          normalLoadN: load,
          wheelLinearVelLong: 45,
          wheelLinearVelLat: -45 * Math.tan(7 * DEG_TO_RAD),
          wheelAngularVel: 45 / 0.36,
          tyreRadiusM: 0.36,
          camberRad: 0,
          isLeftWheel: true,
          compound: 'soft',
          surface,
          wetness: 0,
          trackRubbering: 1,
          targetColdPressurePsi: 22,
          dt: 1 / 300,
        });
      }
      return out!;
    };

    const light = stepOnce(2000, 'rubbered');
    const heavy = stepOnce(6000, 'rubbered');
    // Effective mu decreases at higher vertical load (load sensitivity)
    expect(light.effectiveMu).toBeGreaterThan(heavy.effectiveMu);

    const asphalt = stepOnce(3200, 'rubbered');
    const grass = stepOnce(3200, 'grass');
    expect(asphalt.latForceN).toBeGreaterThan(grass.latForceN * 2.0);

    // Cold tyre has less grip than optimal 96 C tyre
    const cold = stepOnce(3200, 'rubbered', 35);
    expect(asphalt.effectiveMu).toBeGreaterThan(cold.effectiveMu);
  });
});

it('releases residual slip when a tyre catches a slide', () => {
  const state = createInitialTyreState(22);
  const speed = 12;
  const input: TyreInput = {
    normalLoadN: 3400, wheelLinearVelLong: speed,
    wheelLinearVelLat: -speed * Math.tan(25 * DEG_TO_RAD),
    wheelAngularVel: speed / 0.35, tyreRadiusM: 0.35, camberRad: 0,
    isLeftWheel: true, compound: 'medium', surface: 'asphalt', wetness: 0,
    trackRubbering: 0.5, targetColdPressurePsi: 22, dt: 1 / 300,
  };
  for (let i = 0; i < 80; i++) evaluateTyre(state, input);
  expect(state.relaxedSlipAngle).toBeGreaterThan(24 * DEG_TO_RAD);

  input.wheelLinearVelLat = speed * Math.tan(3 * DEG_TO_RAD);
  const firstCorrection = evaluateTyre(state, input);
  // Residual carcass force in the direction of the correction doesn't heat the tread.
  expect(firstCorrection.slipPowerW).toBeLessThan(30);
  for (let i = 0; i < 19; i++) evaluateTyre(state, input);
  expect(state.relaxedSlipAngle).toBeLessThan(0);
});

it('gives GT tyres progressive turn-in and preserves grip through a recoverable slide', () => {
  const response = (slipAngle: number, steps: number) => {
    const state = createInitialTyreState(22);
    let result;
    for (let step = 0; step < steps; step++) {
      result = evaluateTyre(state, {
        normalLoadN: 3400, wheelLinearVelLong: 21,
        wheelLinearVelLat: -21 * Math.tan(slipAngle * DEG_TO_RAD),
        wheelAngularVel: 21 / 0.35, tyreRadiusM: 0.35, camberRad: 0,
        isLeftWheel: true, compound: 'medium', surface: 'asphalt', wetness: 0,
        trackRubbering: 0.5, targetColdPressurePsi: 22, dt: 1 / 300,
      });
    }
    return result!;
  };
  const settled = response(9, 60);
  expect(settled.latForceN).toBeGreaterThan(4200);
  const sliding = response(26, 60);
  expect(sliding.latForceN).toBeGreaterThan(settled.latForceN * 0.65);
  expect(sliding.latForceN).toBeLessThan(settled.latForceN * 0.92);
  expect(sliding.slipPowerW).toBeGreaterThan(settled.slipPowerW * 1.7);
});
