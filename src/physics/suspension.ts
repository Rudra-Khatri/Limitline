import { clamp } from '../core/math';
import type { VehicleSetup } from '../core/types';
import { GT_R_SPEC, type VehiclePhysicalSpec } from './vehicleConfig';

export interface CornerSuspensionResult {
  normalForceN: number;
  compressionM: number;
  compressionVelMs: number;
  rideHeightM: number;
  grounded: boolean;
  bottomingOut: boolean;
}

/**
 * Computes 4-wheel independent spring, asymmetric bump/rebound damper,
 * anti-roll bar, and bump-stop vertical suspension forces.
 */
export function evaluateSuspension(
  compressions: [number, number, number, number],
  compressionSpeeds: [number, number, number, number],
  staticCornerLoadsN: [number, number, number, number],
  setup: VehicleSetup,
  damage: [number, number, number, number],
  spec: VehiclePhysicalSpec = GT_R_SPEC,
): [CornerSuspensionResult, CornerSuspensionResult, CornerSuspensionResult, CornerSuspensionResult] {
  const maxTravel = spec.suspensionMaxTravelM;
  const nominalComp = 0.026; // nominal static compression in m

  // Convert N/mm -> N/m
  const kFront = setup.frontSpringRate * 1000;
  const kRear = setup.rearSpringRate * 1000;
  const kArbFront = setup.frontAntiRollBar * 1000;
  const kArbRear = setup.rearAntiRollBar * 1000;

  // Anti-roll bar roll stiffness across each axle
  const arbFrontForce = kArbFront * (compressions[0] - compressions[1]);
  const arbRearForce = kArbRear * (compressions[2] - compressions[3]);
  const arbForces = [arbFrontForce, -arbFrontForce, arbRearForce, -arbRearForce];

  const results: CornerSuspensionResult[] = [];
  for (let i = 0; i < 4; i++) {
    const isFront = i < 2;
    const comp = compressions[i];
    const grounded = comp > 0.0005;

    if (!grounded) {
      results.push({
        normalForceN: 0,
        compressionM: 0,
        compressionVelMs: compressionSpeeds[i],
        rideHeightM: (isFront ? setup.frontRideHeight : setup.rearRideHeight) * 0.001 + nominalComp,
        grounded: false,
        bottomingOut: false,
      });
      continue;
    }

    const dmgScale = 1 - 0.35 * damage[i];
    const k = (isFront ? kFront : kRear) * dmgScale;
    const cBump = isFront ? setup.frontBumpDamper : setup.rearBumpDamper;
    const cRebound = isFront ? setup.frontReboundDamper : setup.rearReboundDamper;

    // Preload calibrated so at comp === nominalComp, spring produces exact static corner load
    const springForce = staticCornerLoadsN[i] + k * (comp - nominalComp);
    const v = compressionSpeeds[i];
    const damperForce = v * (v >= 0 ? cBump : cRebound);

    // Progressive elastomer bump stop above maxTravel (smoothly saturated so sharp kerb steps
    // or heavy landings compress firmly without firing runaway 40kN+ launch spikes on one wheel).
    let bumpStopForce = 0;
    let bottomingOut = false;
    if (comp > maxTravel) {
      const over = comp - maxTravel;
      const engagement = clamp(over / 0.018, 0, 1);
      const rawBump = engagement * (over * spec.bumpStopStiffness + v * 4500);
      const bumpCap = Math.max(8500, staticCornerLoadsN[i] * 3.0);
      bumpStopForce = Math.max(0, bumpCap * Math.tanh(rawBump / bumpCap));
      bottomingOut = true;
    }

    const totalNormal = Math.max(0, springForce + damperForce + arbForces[i] + bumpStopForce);
    const targetRhM = (isFront ? setup.frontRideHeight : setup.rearRideHeight) * 0.001;
    const rideHeightM = Math.max(0.001, targetRhM - (comp - nominalComp));

    results.push({
      normalForceN: totalNormal,
      compressionM: comp,
      compressionVelMs: v,
      rideHeightM,
      grounded: totalNormal > 1,
      bottomingOut: bottomingOut || rideHeightM < 0.006,
    });
  }

  return results as [
    CornerSuspensionResult,
    CornerSuspensionResult,
    CornerSuspensionResult,
    CornerSuspensionResult
  ];
}
