import { LAT_AXIS, LONG_AXIS } from './contactMetrics';
import { GT_RESPONSE } from './gtResponse';
import { clamp, lerp, smoothstep } from '../core/math';
import type { SurfaceType, TyreCompoundId } from '../core/types';
import { TYRE_COMPOUNDS, type TyreCompoundSpec } from './vehicleConfig';

export interface TyreState {
  surfaceTempC: number;
  coreTempC: number;
  pressurePsi: number;
  wear: number;          // 0..1
  flatSpot: number;      // 0..1
  longitudinalSlip: number;
  effectiveMu: number;
  relaxedSlipAngle: number;
}

export interface TyreInput {
  normalLoadN: number;
  wheelLinearVelLong: number;   // wheel contact point velocity along wheel forward (m/s)
  wheelLinearVelLat: number;    // wheel contact point velocity along wheel right (m/s)
  wheelAngularVel: number;      // rad/s (positive = rolling forward)
  tyreRadiusM: number;
  contactPatchScale?: number;
  brakeDelta?: number; // available angular speed reduction from brake torque, rad/s
  wheelInertia?: number; // kg m², enables timestep-aware contact for integrated wheels
  camberRad: number;            // negative = top tilted inward
  isLeftWheel: boolean;
  compound: TyreCompoundId;
  surface: SurfaceType;
  wetness: number;              // 0..1
  trackRubbering: number;
  waterDepthMm?: number;
  airTempC?: number;
  roadTempC?: number;
  brakeTempC?: number;       // 0..1
  targetColdPressurePsi: number;
  dt: number;
}

export interface TyreOutput {
  longForceN: number;           // along wheel forward
  latForceN: number;            // along wheel right
  aligningTorqueNm: number;
  slipRatio: number;
  slipAngleRad: number;
  effectiveMu: number;
  rollingResistanceN: number;
  slipPowerW: number;
}

export function createInitialTyreState(coldPressurePsi: number): TyreState {
  return {
    surfaceTempC: 80, // Pre-warm slicks in tyre blankets before leaving pits/grid
    coreTempC: 76,
    pressurePsi: coldPressurePsi,
    wear: 0,
    flatSpot: 0,
    longitudinalSlip: 0,
    effectiveMu: 1.5,
    relaxedSlipAngle: 0,
  };
}

function stepTyreTemperature(state: TyreState, spec: TyreCompoundSpec, input: TyreInput, frictionPowerW: number): void {
  const ambientC = input.airTempC ?? 24 - input.wetness * 6;
  const roadC = input.roadTempC ?? ambientC + 12 * (1 - input.wetness);
  const roadSpeed = Math.hypot(input.wheelLinearVelLong, input.wheelLinearVelLat);
  // Rubber flex warms a rolling tyre. The road absorbs part of the slip work,
  // and at high slip more energy goes into the rubber shed by the tread.
  const flexHeatW = Math.max(0, input.normalLoadN) * roadSpeed * 0.009;
  const treadFrictionW = 0.60 * frictionPowerW / (1 + frictionPowerW / 12500);
  const treadCapacity = 2400;
  const heatInput = (flexHeatW + treadFrictionW) * spec.heatRate / (treadCapacity * (1 + input.wetness * 0.8));
  const excessHeat = smoothstep(spec.optimalTempC + 12, spec.optimalTempC + 42, state.surfaceTempC);
  const airCooling = (state.surfaceTempC - ambientC) * (0.008 + 0.00052 * roadSpeed + 0.03 * input.wetness + 0.035 * excessHeat);
  const toCore = (state.surfaceTempC - state.coreTempC) * 0.12;
  // Contact conduction and heat soaking through the rim continue after a braking zone.
  const roadCooling = (state.surfaceTempC - roadC) * clamp(input.normalLoadN / 3500, 0, 1)
    * (0.003 + 0.009 * (input.waterDepthMm ?? 0));
  const rimHeating = Math.max(0, (input.brakeTempC ?? 0) - state.coreTempC) * 0.00038;
  const coreCooling = (state.coreTempC - ambientC) * (0.006 + 0.00005 * roadSpeed);

  state.surfaceTempC = clamp(state.surfaceTempC + (heatInput - airCooling - roadCooling - toCore) * input.dt, ambientC, 165);
  state.coreTempC = clamp(state.coreTempC + (toCore * 0.30 + rimHeating - coreCooling) * input.dt, ambientC, 145);
}

// Shared contact materials. Dry friction, loss on damp ground, rolling drag
// and speed-dependent resistance are distinct from standing water lift.
const SURFACES: Record<SurfaceType, { mu: number; wetLoss: number; rolling: number; drag: number }> = {
  rubbered: { mu: 1.03, wetLoss: 0.35, rolling: 1, drag: 0 },
  asphalt: { mu: 0.98, wetLoss: 0.32, rolling: 1, drag: 0 },
  pitlane: { mu: 0.92, wetLoss: 0.30, rolling: 1, drag: 0 },
  concrete: { mu: 0.88, wetLoss: 0.35, rolling: 1.05, drag: 0 },
  painted: { mu: 0.85, wetLoss: 0.45, rolling: 1, drag: 0 },
  kerb: { mu: 0.82, wetLoss: 0.45, rolling: 1.15, drag: 0 },
  grass: { mu: 0.43, wetLoss: 0.25, rolling: 3.4, drag: 0.00011 },
  gravel: { mu: 0.48, wetLoss: 0, rolling: 7.4, drag: 0.00017 },
  dirt: { mu: 0.57, wetLoss: 0.36, rolling: 2.8, drag: 0.00008 },
};

function magicFormula(x: number, shape: number, curvature: number): number {
  return Math.sin(shape * Math.atan(x - curvature * (x - Math.atan(x))));
}

function applyBrake(speed: number, capacity: number): number {
  return Math.sign(speed) * Math.max(0, Math.abs(speed) - capacity);
}

export function evaluateTyre(state: TyreState, input: TyreInput): TyreOutput {
  const {
    normalLoadN,
    wheelLinearVelLong,
    wheelLinearVelLat,
    wheelAngularVel,
    tyreRadiusM,
    camberRad,
    isLeftWheel,
    compound,
    surface,
    wetness,
    trackRubbering,
    targetColdPressurePsi,
    dt,
  } = input;

  const spec = TYRE_COMPOUNDS[compound];
  if (normalLoadN <= 1) {
    state.longitudinalSlip = 0;
    state.effectiveMu = 0;
    state.relaxedSlipAngle *= Math.exp(-dt * 48);
    stepTyreTemperature(state, spec, input, 0);
    return {
      longForceN: 0,
      latForceN: 0,
      aligningTorqueNm: 0,
      slipRatio: 0,
      slipAngleRad: 0,
      effectiveMu: 0,
      rollingResistanceN: 0,
      slipPowerW: 0,
    };
  }

  const material = SURFACES[surface];
  const rubber = surface === 'rubbered' ? trackRubbering : 0;
  const surfaceGrip = (material.mu + 0.04 * rubber) * (1 - (material.wetLoss + 0.14 * rubber) * wetness);

  // Wheel circumferential velocity (m/s)
  const vWheel = wheelAngularVel * tyreRadiusM;
  const vForwardAbs = Math.abs(wheelLinearVelLong);

  const vRef = Math.hypot(wheelLinearVelLong, .5);
  const rawSlipAngle = -Math.atan2(wheelLinearVelLat, vRef);

  // Lateral force builds over a finite distance as the contact patch deforms.
  const contactPatchScale = input.contactPatchScale ?? 1;
  const fzRef = 4500 * contactPatchScale;
  const loadRatio = normalLoadN / fzRef;
  // The loaded GT slick builds side force over a longer distance than an
  // unloaded inside tyre. Release still follows the separate recovery below.
  const relaxLength = GT_RESPONSE.relaxationM + GT_RESPONSE.loadRelaxationM * Math.min(1.45, loadRatio);
  const buildRate = clamp((Math.hypot(wheelLinearVelLong, wheelLinearVelLat) + 3.0) / relaxLength, 8, 95);
  // A sliding contact patch sheds its deformation as the wheel straightens or countersteers.
  // Retain the slower carcass response while building up a new turn.
  const previousAngle = state.relaxedSlipAngle;
  const unwinding = Math.sign(previousAngle) * (previousAngle - rawSlipAngle);
  const recovery = smoothstep(0.06, 0.24, Math.abs(previousAngle)) * smoothstep(0, 0.13, unwinding);
  const relaxRate = buildRate * (1 + 2.4 * recovery);
  const relaxAlpha = 1 - Math.exp(-relaxRate * dt);
  state.relaxedSlipAngle += (rawSlipAngle - state.relaxedSlipAngle) * relaxAlpha;

  const alpha = state.relaxedSlipAngle;

  // Load sensitivity: GT3 tyres are designed for ~4500 N nominal corner loads
  const loadSensitivity = Math.pow(loadRatio, -0.12);

  // Bulk tyre temperature changes grip more than a short tread temperature spike.
  const effectiveTemp = lerp(state.coreTempC, state.surfaceTempC, 0.32);
  const tempDiff = effectiveTemp - spec.optimalTempC;
  const workingWindow = spec.tempWindowC * 1.25;
  const coldGripLoss = 0.14 * smoothstep(0, workingWindow * 1.7, -tempDiff);
  const hotGripLoss = 0.12 * smoothstep(4, workingWindow * 1.7, tempDiff);
  const tempGripFactor = 1 - coldGripLoss - hotGripLoss;

  // Pressure effect: GT3 runs ~27.5 psi hot
  const hotPressure = targetColdPressurePsi + 0.045 * (state.coreTempC - 25);
  state.pressurePsi = hotPressure;
  const pressureOpt = 27.5;
  const pressureDelta = (hotPressure - pressureOpt) / 5.0;
  const pressureGrip = clamp(1.0 - 0.04 * (pressureDelta * pressureDelta), 0.94, 1);

  // Wear & flat spot degradation
  const wearGrip = clamp(1 - 0.24 * state.wear ** 1.35, 0.70, 1) * clamp(1 - 0.10 * state.flatSpot, 0.85, 1);
  const slick = compound === 'soft' || compound === 'medium' || compound === 'hard';
  const wetCompFactor = slick
    ? 1 - smoothstep(0, 0.72, wetness) * (1 - spec.wetGripFactor)
    : compound === 'inter'
      ? 1 - 0.46 * smoothstep(0.40, 1, wetness)
      : 1 - 0.06 * wetness;

  // Water lifts the patch at speed. Tread channels raise the onset speed and
  // reduce the flooded fraction. The damp surface itself is handled above.
  const water = input.waterDepthMm ?? 0;
  const drainage = slick ? 0 : compound === 'inter' ? 0.5 : 1;
  const liftSpeed = (20 + 13 * drainage) * Math.sqrt(hotPressure / pressureOpt);
  const flooded = smoothstep(0.25, 2.5, water) * smoothstep(liftSpeed, liftSpeed + 34, vForwardAbs);
  const waterContact = 1 - flooded * (0.55 - 0.36 * drainage);
  const effectiveMu =
    spec.peakMu * loadSensitivity *
    surfaceGrip *
    tempGripFactor *
    pressureGrip *
    wearGrip *
    wetCompFactor * waterContact;
  state.effectiveMu = effectiveMu;

  // A loaded tyre gains peak force faster than it gains cornering stiffness,
  // so it needs more slip angle to reach that peak. Keep the nominal curve at fzRef.
  const B_lat = GT_RESPONSE.lateralStiffness * contactPatchScale * spec.stiffnessScale *
    clamp(1 + 0.02 * (hotPressure - pressureOpt), 0.9, 1.1) * loadRatio ** -0.10;
  // Keep the initial slope near 18/rad and round the GT shoulder at 6–8°.
  // Wider patches distribute shear over more tread and retain a broader
  // shoulder. Preserve initial stiffness when varying post-peak curvature.
  const nominalShape = 1.52;
  const C_lat = nominalShape - clamp(contactPatchScale - 1, 0, 0.2) * 0.95;
  const E_lat = -0.48;

  // Camber thrust: negative camber tilts top inward, generating lateral force into the corner
  // For left wheel (isLeft = true), negative camber pushes right (+X) -> camberSign = -1
  const camberSign = isLeftWheel ? -1 : 1;
  const camberEff = camberRad * camberSign;
  const alphaWithCamber = alpha + camberEff * .14 * vForwardAbs / vRef;

  const xLat = B_lat * alphaWithCamber * nominalShape / C_lat;

  // Retain sliding friction when a tyre locks.
  const B_long = 15 * spec.stiffnessScale;
  const C_long = 1.43;
  const E_long = -0.20;
  const peakX = LONG_AXIS * effectiveMu * normalLoadN;
  const peakY = LAT_AXIS * effectiveMu * normalLoadN;
  // Combined-slip weighting functions Gx(alpha), Gy(kappa) before ellipse projection.
  const lateralDemand = magicFormula(xLat, C_lat, E_lat);
  // cos(atan(x)) = 1 / sqrt(1 + x²). Fold the nested weights into
  // squared ratios so the contact solver only needs square roots.
  const angleSq = alphaWithCamber * alphaWithCamber;
  const lateralSlopeSq = 8.5 ** 2 / (1 + 16 * angleSq);
  const brakeSpeed = (input.brakeDelta ?? 0) * tyreRadiusM;
  const reactionSpeed = input.wheelInertia ? dt * tyreRadiusM ** 2 / input.wheelInertia : 0;
  const freeSlip = (applyBrake(vWheel, brakeSpeed) - wheelLinearVelLong) / vRef;

  // Solve the stiff contact reaction together with wheel inertia and the
  // unilateral brake constraint. A bracketed secant iteration avoids chatter
  // near zero speed, without reducing actual slip or available axle torque.
  let lower = Math.min(0, freeSlip);
  let upper = Math.max(0, freeSlip);
  let lowerError = -freeSlip;
  let upperError = -freeSlip;
  let kappa = freeSlip;
  let previousError = 0;
  let longForceN = 0;
  let latForceN = 0;
  let lockedSlide = 0;
  for (let iteration = 0; iteration < 16; iteration++) {
    const slipSq = kappa * kappa;
    const fx = magicFormula(B_long * kappa, C_long, E_long) / Math.sqrt(1 + 36 * angleSq / (1 + 64 * slipSq));
    const fy = lateralDemand / Math.sqrt(1 + lateralSlopeSq * slipSq);
    const normSq = fx * fx + fy * fy;
    const scale = normSq > 1 ? 1 / Math.sqrt(normSq) : 1;
    longForceN = peakX * fx * scale;
    latForceN = peakY * fy * scale;

    // With a stationary tread the kinetic force opposes the road-relative
    // velocity vector. The ellipse bounds both the rolling and sliding limits.
    const brakeSlip = -kappa * Math.sign(wheelLinearVelLong);
    lockedSlide = smoothstep(.25, .95, brakeSlip) * smoothstep(.5, 3, vForwardAbs);
    if (lockedSlide > 0) {
      const slipSpeed = kappa * vRef;
      const kinetic = .81 * effectiveMu * normalLoadN / Math.hypot(slipSpeed, wheelLinearVelLat);
      longForceN = lerp(longForceN, kinetic * slipSpeed, lockedSlide);
      latForceN = lerp(latForceN, -kinetic * wheelLinearVelLat, lockedSlide);
    }
    if (!reactionSpeed) break;
    const roadSpeed = applyBrake(vWheel - reactionSpeed * longForceN, brakeSpeed);
    const error = kappa - (roadSpeed - wheelLinearVelLong) / vRef;
    if (Math.abs(error) < 1e-13 || iteration === 15) break;
    if (error > 0) {
      upper = kappa;
      upperError = error;
      if (previousError > 0) lowerError *= .5;
    } else {
      lower = kappa;
      lowerError = error;
      if (previousError < 0) upperError *= .5;
    }
    previousError = error;
    kappa = lower - lowerError * (upper - lower) / (upperError - lowerError);
  }
  state.longitudinalSlip = kappa;
  const slipSpeed = kappa * vRef;
  const pneumaticTrail = 0.038 * Math.exp(-Math.abs(alpha) * 6.0);
  const aligningTorqueNm = -latForceN * pneumaticTrail * (1 - lockedSlide);

  // Rolling resistance + off-track drag (gravel/grass resistance)
  const speedSign = wheelLinearVelLong >= 0 ? 1 : -1;
  const speedScale = clamp(vForwardAbs / 1.5, 0, 1);
  const crr = 0.0155 * material.rolling;
  // The lateral force already opposes lateral contact velocity and dissipates energy in a turn.
  const offtrackTurfDragN = material.drag * vForwardAbs * vForwardAbs * normalLoadN;
  const rollingResistanceN = -speedSign * speedScale * (crr * normalLoadN + offtrackTurfDragN);

  const frictionPowerW = Math.max(0, longForceN * slipSpeed) + Math.max(0, -latForceN * wheelLinearVelLat);
  const slipPowerW = frictionPowerW + 0.0006 * normalLoadN * vForwardAbs;
  stepTyreTemperature(state, spec, input, frictionPowerW);

  // Wear & flat-spotting when wheel locks at high speed
  const slipEnergyMJ = (slipPowerW * dt) / 1_000_000;
  const overheating = smoothstep(spec.optimalTempC + 10, spec.optimalTempC + 35, effectiveTemp);
  const dryRainTyre = slick ? 0 : (1 - smoothstep(0, 0.35, wetness)) * (compound === 'wet' ? 2.1 : 1.25);
  state.wear = clamp(state.wear + slipEnergyMJ * spec.wearRate * (1 + overheating * 1.4 + dryRainTyre), 0, 1);

  if (Math.abs(wheelAngularVel) < 2.0 && vForwardAbs > 18 && Math.abs(longForceN) > 2500) {
    state.flatSpot = clamp(state.flatSpot + dt * 0.14, 0, 1);
  }

  return {
    longForceN,
    latForceN,
    aligningTorqueNm,
    slipRatio: kappa,
    slipAngleRad: alpha,
    effectiveMu,
    rollingResistanceN,
    slipPowerW,
  };
}
