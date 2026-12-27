import { clamp, smoothstep } from '../core/math';
import type { VehicleSetup } from '../core/types';
import { GT_R_SPEC, type EngineFamily, type VehiclePhysicalSpec } from './vehicleConfig';

const REVERSE_LIMIT_MS = 5; // 18 km/h

export interface PowertrainState {
  rpm: number;
  gear: number; // -1 = R, 0 = N, 1..6
  shiftTimerSec: number;
  pendingGear: number;
  fuelKg: number;
  clutchEngagement: number; // 0..1
}

export interface PowertrainInput {
  throttle: number;             // 0..1
  brake: number;                // 0..1
  drivenWheelAvgOmega: number;  // speed at the differential input, rad/s
  wheelDiffDeltaOmega: number;  // right - left rear wheel rad/s
  frontDiffDeltaOmega?: number;
  setup: VehicleSetup;
  pitLimiterActive: boolean;
  speedMs: number;
  dt: number;
  pitSpeedLimitMs?: number;
  gridHold?: boolean;
  clutch?: boolean;
  raceLaunch?: boolean;
  tractionControlCut?: number; // fraction of positive ICE torque requested by GT traction control
}

export interface PowertrainOutput {
  frontLeftDriveTorqueNm: number;
  frontRightDriveTorqueNm: number;
  frontPowerUnitBrakeTorqueNm: number;
  leftDriveTorqueNm: number; // rear
  rightDriveTorqueNm: number;
  engineTorqueNm: number;
  enginePowerKw: number;
  rearPowerUnitBrakeTorqueNm: number; // net braking at the rear axle, before differential torque transfer
  combustionThrottle: number;
  ignitionFraction: number;
  rpm: number;
  gear: number;
}

export function createInitialPowertrainState(fuelKg: number, spec: VehiclePhysicalSpec = GT_R_SPEC): PowertrainState {
  return {
    rpm: spec.idleRpm,
    gear: 1,
    shiftTimerSec: 0,
    pendingGear: 1,
    fuelKg,
    clutchEngagement: 1,
  };
}

const GT_R_TORQUE: readonly (readonly [number, number])[] = [
  [1100, 195], [1800, 265], [2800, 460], [4000, 650], [5200, 660],
  [6400, 620], [7200, 550], [7800, 475], [8200, 0],
];

const TORQUE_CURVES: Record<EngineFamily, readonly (readonly [number, number])[]> = {
  'gt-r': GT_R_TORQUE,
  'veloce-gt': [[1300, 155], [2800, 310], [4600, 410], [6700, 495], [8200, 490], [9250, 430], [9650, 0]],
  'arden-gt': [[1100, 225], [2400, 425], [3900, 570], [5300, 600], [6800, 565], [7950, 480], [8350, 0]],
};

export function getIceTorqueCurveNm(rpm: number, spec: VehiclePhysicalSpec = GT_R_SPEC): number {
  const pts = spec.iceTorqueCurve ?? TORQUE_CURVES[spec.engineFamily ?? spec.id];
  if (rpm <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [r0, t0] = pts[i];
    const [r1, t1] = pts[i + 1];
    if (rpm <= r1) {
      const f = (rpm - r0) / (r1 - r0);
      return t0 + (t1 - t0) * f;
    }
  }
  return 0;
}

export function getGearRatio(gear: number, finalDriveScale: number, spec: VehiclePhysicalSpec = GT_R_SPEC): number {
  const fd = spec.baseFinalDrive * finalDriveScale;
  if (gear === 0) return 0;
  if (gear < 0) return spec.reverseRatio * fd;
  const idx = clamp(gear - 1, 0, spec.gearRatios.length - 1);
  return spec.gearRatios[idx] * fd;
}

export function requestGearShift(state: PowertrainState, targetGear: number, spec: VehiclePhysicalSpec = GT_R_SPEC): void {
  const clamped = clamp(Math.round(targetGear), -1, spec.gearRatios.length);
  if (clamped === state.gear || state.shiftTimerSec > 0) return;
  if (clamped === 0) {
    state.gear = 0;
    return;
  }
  state.pendingGear = clamped;
  const upshift = state.gear > 0 && clamped > state.gear;
  state.shiftTimerSec = upshift ? 0.050 : spec.shiftTimeSec;
}

// Clutch preload and ramp locking act separately on each driven axle.
function differentialBias(torque: number, delta: number, lock: number, inertia: number, dt: number): number {
  // The clutch pack can transfer preload plus the selected ramp fraction
  // of half-shaft torque. Limit the impulse to equalising the two speeds.
  const capacity = 36 + .5 * Math.abs(torque) * lock;
  const synchronisingTorque = .5 * inertia * delta / dt;
  return clamp(synchronisingTorque, -capacity, capacity);
}

export function stepPowertrain(state: PowertrainState, input: PowertrainInput, spec: VehiclePhysicalSpec = GT_R_SPEC): PowertrainOutput {
  const { throttle, drivenWheelAvgOmega, wheelDiffDeltaOmega, setup, pitLimiterActive, speedMs, dt } = input;

  // Handle sequential shift ignition cut
  let shiftCut = 1.0;
  if (state.shiftTimerSec > 0) {
    state.shiftTimerSec -= dt;
    shiftCut = 0.05;
    if (state.shiftTimerSec <= 1e-9) {
      state.gear = state.pendingGear;
      state.shiftTimerSec = 0;
    }
  }

  const pitCutoff = (input.pitSpeedLimitMs ?? 80 / 3.6) - (80 / 3.6 - 21.8);
  let effThrottle = throttle;
  if (pitLimiterActive && speedMs > pitCutoff) {
    effThrottle *= clamp(1 - (speedMs - pitCutoff) * 1.4, 0, 1);
  }

  if (state.gear < 0) {
    effThrottle *= 0.36 * clamp((REVERSE_LIMIT_MS - speedMs) / 1.3, 0, 1);
  }

  const ratio = getGearRatio(state.gear, setup.finalDriveScale, spec);
  const hasFuel = state.fuelKg > 0.01;
  if (!hasFuel) effThrottle = 0;

  const clutchOpen = state.gear === 0 || input.gridHold || input.clutch;
  const wheelRpm = Math.abs(drivenWheelAvgOmega * ratio * 60 / (2 * Math.PI));
  // Automatic clutch. Below the take-up speed the engine can accelerate
  // independently of the gearbox. Once coupled, the shaft sets engine speed.
  const takeUpRpm = spec.limiterRpm * (input.raceLaunch ? .56 : .46);
  // Keep a synchronised clutch locked during deceleration until idle. A
  // falling shaft speed alone must not feed flywheel torque back into a brake event.
  const slipping = wheelRpm < spec.idleRpm ||
    (state.clutchEngagement < 1 && wheelRpm < takeUpRpm && state.rpm > wheelRpm);
  if (!clutchOpen && !slipping) state.rpm = Math.max(spec.idleRpm, wheelRpm);
  const engagement = smoothstep(spec.idleRpm, takeUpRpm, state.rpm);
  state.clutchEngagement = clutchOpen ? 0 : slipping ? engagement : 1;

  // Hard rev limiter cut
  let limiterCut = 1.0;
  if (state.rpm >= spec.limiterRpm) {
    limiterCut = clamp(1 - (state.rpm - spec.limiterRpm) / 220, 0, 1);
  }

  // Pumping and friction losses build as the throttle closes and revs rise.
  // Fade through clutch disengagement at parking speed so the driveline can creep.
  const peakIceNm = getIceTorqueCurveNm(state.rpm, spec);
  const rpmLoad = smoothstep(spec.idleRpm, spec.limiterRpm * (11500 / 15000), state.rpm);
  const lift = (1 - effThrottle) ** 2;
  const engineBrakeNm = -(18 + 46 * rpmLoad) * lift;
  const driveScale = 1 - (input.tractionControlCut ?? 0);
  const totalEngineTorqueNm = (peakIceNm * effThrottle * limiterCut * driveScale + engineBrakeNm) * shiftCut;

  const engineOmega = Math.max(100, (state.rpm * 2 * Math.PI) / 60);
  const totalEnginePowerKw = (totalEngineTorqueNm * engineOmega) / 1000;

  // Fuel consumption proportional to positive ICE power
  if (hasFuel && totalEngineTorqueNm > 0) {
    const burnKgPerSec = (totalEnginePowerKw * spec.fuelBurnKgPerKwH) / 3600;
    state.fuelKg = Math.max(0, state.fuelKg - burnKgPerSec * dt);
  }

  // Output axle torque with drivetrain efficiency (93%) and limited-slip differential
  const drivetrainEff = 0.93;
  let clutchTorque = totalEngineTorqueNm;
  if (clutchOpen || slipping) {
    const capacity = 850 * state.clutchEngagement;
    const shaftOmega = wheelRpm * Math.PI / 30;
    const syncTorque = totalEngineTorqueNm + (engineOmega - shaftOmega) * spec.engineInertia / dt;
    clutchTorque = clamp(syncTorque, 0, capacity);
    const acceleration = (totalEngineTorqueNm - clutchTorque) / spec.engineInertia;
    state.rpm = Math.max(spec.idleRpm, (engineOmega + acceleration * dt) * 30 / Math.PI);
  }
  const axleTorqueNm = clutchTorque * ratio * drivetrainEff;

  // Limited-slip differential: transfers torque toward slower-spinning wheel
  const lockPct = clutchTorque >= 0 ? setup.diffOnPower : setup.diffOffPower;
  const lockFactor = clamp(lockPct / 100, 0, 1);
  const split = clamp(spec.frontDriveShare, 0, 1);
  const front = axleTorqueNm * split;
  const rear = axleTorqueNm - front;
  const frontBias = split > 0 ? differentialBias(front, input.frontDiffDeltaOmega ?? 0, lockFactor, spec.wheelInertiaFront, dt) : 0;
  const rearBias = split < 1 ? differentialBias(rear, wheelDiffDeltaOmega, lockFactor, spec.wheelInertiaRear, dt) : 0;
  const braking = state.gear > 0 && drivenWheelAvgOmega > 0;

  return {
    frontLeftDriveTorqueNm: front * 0.5 + frontBias,
    frontRightDriveTorqueNm: front * 0.5 - frontBias,
    frontPowerUnitBrakeTorqueNm: braking ? Math.max(0, -front) : 0,
    leftDriveTorqueNm: rear * 0.5 + rearBias,
    rightDriveTorqueNm: rear * 0.5 - rearBias,
    engineTorqueNm: totalEngineTorqueNm,
    enginePowerKw: totalEnginePowerKw,
    rearPowerUnitBrakeTorqueNm: braking ? Math.max(0, -rear) : 0,
    combustionThrottle: effThrottle,
    ignitionFraction: hasFuel ? limiterCut * shiftCut : 0,
    rpm: state.rpm,
    gear: state.gear,
  };
}
