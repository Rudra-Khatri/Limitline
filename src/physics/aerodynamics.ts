import { clamp } from '../core/math';
import type { VehicleSetup } from '../core/types';
import { GT_R_SPEC, type VehiclePhysicalSpec } from './vehicleConfig';

export interface AeroInput {
  speedForwardMs: number;
  speedLateralMs?: number;
  frontRideHeightM: number;
  rearRideHeightM: number;
  setup: VehicleSetup;
  slipstreamFactor: number;    // 0..1 (reduces drag & slightly reduces front downforce)
  frontWingDamage: number;     // 0..1
  rearWingDamage: number;      // 0..1
  floorDamage: number;         // 0..1
  downforceScale?: number;
  dragScale?: number;
}

export interface AeroOutput {
  downforceFrontN: number;
  downforceRearN: number;
  dragN: number;
  groundEffectEfficiency: number;
}

const AIR_DENSITY = 1.225; // kg/m^3 at sea level 15 C

/**
 * Computes GT3 speed-dependent aerodynamic downforce (front & rear axles) and drag,
 * incorporating adjustable splitter/wing angles, ride height & rake sensitivity,
 * damage, yaw drag, and slipstream / dirty air effects.
 */
export function evaluateAerodynamics(input: AeroInput, spec: VehiclePhysicalSpec = GT_R_SPEC): AeroOutput {
  const v = Math.max(0, input.speedForwardMs);
  const q = 0.5 * AIR_DENSITY * v * v * spec.frontalAreaM2;

  const frontRhMm = input.frontRideHeightM * 1000;
  const rearRhMm = input.rearRideHeightM * 1000;

  const fwNorm = clamp((input.setup.frontWingAngle - 12) / 26, 0, 1);
  const rwNorm = clamp((input.setup.rearWingAngle - 14) / 28, 0, 1);

  const dirtyAir = 1 - 0.045 * input.slipstreamFactor;
  const splitterEff = clamp(1.04 - Math.max(0, frontRhMm - 35) * 0.0025, 0.88, 1.04) * (1 - 0.45 * input.floorDamage);
  const gtRake = 1 + 0.0025 * clamp(rearRhMm - frontRhMm, -10, 25);
  // Rake shifts the underfloor centre of pressure forward as the nose dives.
  const rake = (input.rearRideHeightM - input.frontRideHeightM) / spec.wheelbaseM;
  const frontFraction = clamp(.46 + 4 * rake, .35, .58);
  const floor = 0.34 * splitterEff * gtRake;
  const front = (0.29 + 0.25 * fwNorm) * (1 - 0.55 * input.frontWingDamage);
  const rear = (0.31 + 0.36 * rwNorm) * (1 - 0.55 * input.rearWingDamage);
  const lateral = input.speedLateralMs ?? 0;
  const airSpeed = Math.hypot(input.speedForwardMs, lateral);
  const drag = 0.41 + 0.11 * rwNorm + 0.04 * fwNorm
    + 0.08 * input.frontWingDamage + 0.06 * input.rearWingDamage
    + 0.85 * Math.abs(lateral) / Math.max(10, airSpeed);
  const dfScale = (input.downforceScale ?? 1) * (spec.aeroDownforceScale ?? 1);
  const dragScale = (input.dragScale ?? 1) * (spec.aeroDragScale ?? 1);
  return {
    downforceFrontN: q * (front + floor * frontFraction) * dirtyAir * dfScale,
    downforceRearN: q * (rear + floor * (1 - frontFraction)) * dirtyAir * dfScale,
    dragN: 0.5 * AIR_DENSITY * airSpeed ** 2 * spec.frontalAreaM2 * drag * (1 - 0.15 * input.slipstreamFactor) * dragScale,
    groundEffectEfficiency: splitterEff,
  };
}
