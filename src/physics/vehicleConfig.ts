import { gtPowertrain } from './gtPerformance';
import type { TyreCompoundId, VehicleSetup } from '../core/types';

export interface TyreCompoundSpec {
  id: TyreCompoundId;
  name: string;
  colorHex: string;
  peakMu: number;            // base friction coefficient at reference load
  optimalTempC: number;      // peak grip temperature
  tempWindowC: number;       // half-width of grip window
  stiffnessScale: number;    // cornering stiffness multiplier
  wearRate: number;          // wear per MJ of slip energy
  heatRate: number;          // thermal sensitivity
  wetGripFactor: number;     // grip retention in damp conditions
}

export const TYRE_COMPOUNDS: Record<TyreCompoundId, TyreCompoundSpec> = {
  soft: {
    id: 'soft',
    name: 'Soft (C4)',
    colorHex: '#e10600',
    peakMu: 1.88,
    optimalTempC: 94,
    tempWindowC: 25,
    stiffnessScale: 1.08,
    wearRate: 0.0044,
    heatRate: 1.15,
    wetGripFactor: 0.42,
  },
  medium: {
    id: 'medium',
    name: 'Medium (C3)',
    colorHex: '#f5c400',
    peakMu: 1.78,
    optimalTempC: 96,
    tempWindowC: 28,
    stiffnessScale: 1.02,
    wearRate: 0.0030,
    heatRate: 1.0,
    wetGripFactor: 0.45,
  },
  hard: {
    id: 'hard',
    name: 'Hard (C2)',
    colorHex: '#f2f4f8',
    peakMu: 1.68,
    optimalTempC: 100,
    tempWindowC: 32,
    stiffnessScale: 0.96,
    wearRate: 0.0019,
    heatRate: 0.86,
    wetGripFactor: 0.46,
  },
  inter: {
    id: 'inter',
    name: 'Intermediate',
    colorHex: '#18b85a',
    peakMu: 1.42,
    optimalTempC: 72,
    tempWindowC: 28,
    stiffnessScale: 0.88,
    wearRate: 0.0022,
    heatRate: 1.05,
    wetGripFactor: 0.82,
  },
  wet: {
    id: 'wet',
    name: 'Full Wet',
    colorHex: '#0090ff',
    peakMu: 1.31,
    optimalTempC: 60,
    tempWindowC: 26,
    stiffnessScale: 0.82,
    wearRate: 0.0020,
    heatRate: 0.95,
    wetGripFactor: 0.96,
  },
};

export type EngineFamily = 'gt-r' | 'veloce-gt' | 'arden-gt';
export type RosterCarId = 'mercedes-amg-gt3' | 'bmw-m4-gt3-evo' | 'lamborghini-huracan-gt3'
  | 'mclaren-720s-gt3' | 'porsche-992-gt3-r' | 'porsche-911-gt3-rs'
  | 'bmw-z4-gt3' | 'lexus-rc-f-gt3' | 'audi-r8-lms-evo'
  | 'bentley-continental-gt3' | 'corvette-c8r-gt3' | 'ferrari-296-gt3'
  | 'ferrari-488-gt3' | 'ferrari-812-superfast' | 'ford-mustang-gt3'
  | 'subaru-brz-gt300';

export type VehiclePhysicalSpec = (
  { id: EngineFamily; engineFamily?: never } | { id: RosterCarId; engineFamily: EngineFamily }
) & {
  iceTorqueCurve?: readonly (readonly [number, number])[];
  aeroDragScale?: number;
  aeroDownforceScale?: number;
  gtBody?: readonly [front: number, rear: number, halfWidth: number, height: number];
  /** Fraction of centre differential torque at the front axle. 0 RWD, 1 FWD. */
  frontDriveShare: number;
  rearContactPatchScale: number; // relative to the front contact patch
  name: string;
  displayName: string;
  engineLabel: string;
  paintColor?: number;
  dryMassKg: number;
  unsprungMassFrontKg: number;
  unsprungMassRearKg: number;
  wheelbaseM: number;
  frontAxleFromCgM: number; // positive forward (-Z)
  rearAxleFromCgM: number;  // positive rearward (+Z)
  frontTrackM: number;
  rearTrackM: number;
  cgHeightM: number;
  inertiaRoll: number;      // about local Z
  inertiaPitch: number;     // about local X
  inertiaYaw: number;       // about local Y
  tyreRadiusFrontM: number;
  tyreRadiusRearM: number;
  wheelInertiaFront: number;
  wheelInertiaRear: number;
  maxSteerAngleRad: number;
  maxBrakeTorqueNm: number;
  suspensionMaxTravelM: number;
  bumpStopStiffness: number;
  gearRatios: number[];
  reverseRatio: number;
  baseFinalDrive: number;
  idleRpm: number;
  limiterRpm: number;
  shiftUpRpm: number;
  shiftDownRpm: number;
  engineInertia: number;
  shiftTimeSec: number;
  frontalAreaM2: number;
  fuelBurnKgPerKwH: number;
};

export const GT_R_SPEC: VehiclePhysicalSpec = {
  id: 'gt-r',
  rearContactPatchScale: 1.16,
  frontDriveShare: 0,
  name: 'GT-R GT',
  displayName: 'GT-R GT',
  engineLabel: '3.8 L twin-turbo V6',
  dryMassKg: 1280,
  unsprungMassFrontKg: 37,
  unsprungMassRearKg: 39,
  wheelbaseM: 2.794,
  frontAxleFromCgM: 1.36,
  rearAxleFromCgM: 1.434,
  frontTrackM: 1.724,
  rearTrackM: 1.724,
  cgHeightM: 0.43,
  inertiaRoll: 475,
  inertiaPitch: 2190,
  inertiaYaw: 2450,
  tyreRadiusFrontM: 0.352,
  tyreRadiusRearM: 0.352,
  wheelInertiaFront: 1.75,
  wheelInertiaRear: 1.96,
  maxSteerAngleRad: 0.56,
  maxBrakeTorqueNm: 14000,
  suspensionMaxTravelM: 0.082,
  bumpStopStiffness: 530000,
  gearRatios: [2.78, 2.15, 1.75, 1.45, 1.23, 1.04],
  reverseRatio: -2.15,
  engineInertia: 0.25,
  shiftTimeSec: 0.075,
  frontalAreaM2: 2.10,
  fuelBurnKgPerKwH: 0.27,
  ...gtPowertrain('gt-r', .352, 1.04),
};

export const DEFAULT_GT_R_SETUP: VehicleSetup = {
  name: 'GT-R Baseline',
  frontWingAngle: 16,
  rearWingAngle: 22,
  frontRideHeight: 48,
  rearRideHeight: 58,
  frontSpringRate: 126,
  rearSpringRate: 136,
  frontBumpDamper: 4520,
  frontReboundDamper: 5900,
  rearBumpDamper: 4260,
  rearReboundDamper: 5520,
  frontAntiRollBar: 39,
  rearAntiRollBar: 35,
  frontCamber: -3.0,
  rearCamber: -2.1,
  frontToe: -0.10,
  rearToe: 0.20,
  frontTyrePressure: 26,
  rearTyrePressure: 25,
  brakeBias: 57.5,
  diffOnPower: 65,
  diffOffPower: 45,
  finalDriveScale: 1.0,
  fuelLoadKg: 35,
  tyreCompound: 'soft',
};

export const VELOCE_GT_SPEC: VehiclePhysicalSpec = {
  ...GT_R_SPEC,
  id: 'veloce-gt',
  iceTorqueCurve: undefined,
  aeroDragScale: undefined,
  aeroDownforceScale: undefined,
  name: 'Veloce GT3',
  displayName: 'Veloce GT3',
  engineLabel: '4.0 L naturally aspirated flat-six',
  paintColor: 0xe7a526,
  dryMassKg: 1245,
  wheelbaseM: 2.64,
  frontAxleFromCgM: 1.30,
  rearAxleFromCgM: 1.34,
  frontTrackM: 1.68,
  rearTrackM: 1.73,
  cgHeightM: 0.405,
  inertiaRoll: 440,
  inertiaPitch: 1775,
  inertiaYaw: 1980,
  tyreRadiusFrontM: 0.34,
  tyreRadiusRearM: 0.35,
  frontalAreaM2: 1.97,
  idleRpm: 1550,
  limiterRpm: 9250,
  shiftUpRpm: 8950,
  shiftDownRpm: 6200,
  baseFinalDrive: 4.38,
  gearRatios: [2.86, 2.20, 1.76, 1.45, 1.24, 1.07],
};

export const ARDEN_GT_SPEC: VehiclePhysicalSpec = {
  ...GT_R_SPEC,
  id: 'arden-gt',
  iceTorqueCurve: undefined,
  aeroDragScale: undefined,
  aeroDownforceScale: undefined,
  name: 'Arden GT3',
  displayName: 'Arden GT3',
  engineLabel: '5.2 L naturally aspirated V8',
  paintColor: 0x239982,
  dryMassKg: 1320,
  wheelbaseM: 2.86,
  frontAxleFromCgM: 1.34,
  rearAxleFromCgM: 1.52,
  frontTrackM: 1.74,
  rearTrackM: 1.71,
  cgHeightM: 0.435,
  inertiaRoll: 510,
  inertiaPitch: 2120,
  inertiaYaw: 2360,
  frontalAreaM2: 2.14,
  baseFinalDrive: 3.48,
  gearRatios: [2.72, 2.08, 1.68, 1.42, 1.20, 1.02],
  idleRpm: 1150,
  limiterRpm: 7950,
  shiftUpRpm: 7500,
  shiftDownRpm: 4850,
  engineInertia: 0.29,
};

export const DEFAULT_VELOCE_GT_SETUP: VehicleSetup = {
  ...DEFAULT_GT_R_SETUP,
  name: 'Veloce GT3 Baseline',
  frontSpringRate: 117,
  rearSpringRate: 145,
  rearWingAngle: 25,
  rearAntiRollBar: 27,
  rearToe: 0.30,
  brakeBias: 57.5,
  diffOffPower: 55,
};

export const DEFAULT_ARDEN_GT_SETUP: VehicleSetup = {
  ...DEFAULT_GT_R_SETUP,
  name: 'Arden GT3 Baseline',
  frontSpringRate: 139,
  rearSpringRate: 136,
  frontAntiRollBar: 42,
  rearWingAngle: 20,
  brakeBias: 57.5,
  diffOnPower: 70,
};

/** Update stock suspension values in existing active setups and keep driver adjustments. */
export function updateGtBaselineSuspension(setup: VehicleSetup, baseline: VehicleSetup, spec: VehiclePhysicalSpec): VehicleSetup {
  const springAndBarKeys = ['frontSpringRate', 'rearSpringRate', 'frontAntiRollBar', 'rearAntiRollBar'] as const;
  const family = spec.engineFamily ?? spec.id;
  const previousTuning = family === 'veloce-gt' ? [125, 155, 49, 34]
    : family === 'arden-gt' ? [150, 145, 52, 43] : [135, 145, 49, 43];
  const damperKeys = ['frontBumpDamper', 'frontReboundDamper', 'rearBumpDamper', 'rearReboundDamper'] as const;
  const updated = { ...setup };
  if (springAndBarKeys.every((key, index) => setup[key] === previousTuning[index])) {
    for (const key of springAndBarKeys) updated[key] = baseline[key];
  }
  const previousDampers = [5800, 7400, 5200, 6800];
  if (damperKeys.every((key, index) => setup[key] === previousDampers[index])) {
    for (const key of damperKeys) updated[key] = baseline[key];
  }
  return updated;
}

export interface SetupParameterInfo {
  key: keyof VehicleSetup;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  category: 'Aero' | 'Suspension' | 'Geometry' | 'Brakes & Diff' | 'Powertrain';
  description: string;
}

export const SETUP_PARAMETER_INFO: SetupParameterInfo[] = [
  {
    key: 'frontWingAngle',
    label: 'Front Wing Angle',
    unit: 'deg',
    min: 12,
    max: 38,
    step: 1,
    category: 'Aero',
    description: 'Increases front downforce and cornering bite at high speed, at the cost of drag and potential oversteer.',
  },
  {
    key: 'rearWingAngle',
    label: 'Rear Wing Angle',
    unit: 'deg',
    min: 14,
    max: 42,
    step: 1,
    category: 'Aero',
    description: 'Boosts rear stability and traction in fast corners, reducing straight-line top speed due to drag.',
  },
  {
    key: 'frontRideHeight',
    label: 'Front Ride Height',
    unit: 'mm',
    min: 35,
    max: 78,
    step: 1,
    category: 'Aero',
    description: 'Lower ride height strengthens front splitter downforce, but risks bottoming out over kerbs and bumps.',
  },
  {
    key: 'rearRideHeight',
    label: 'Rear Ride Height',
    unit: 'mm',
    min: 35,
    max: 78,
    step: 1,
    category: 'Aero',
    description: 'Adjusts aerodynamic rake. Higher rake shifts aero balance forward and increases underbody suction.',
  },
  {
    key: 'frontSpringRate',
    label: 'Front Spring Stiffness',
    unit: 'N/mm',
    min: 110,
    max: 260,
    step: 5,
    category: 'Suspension',
    description: 'Stiffer springs improve platform control and steering crispness but reduce kerb absorption.',
  },
  {
    key: 'rearSpringRate',
    label: 'Rear Spring Stiffness',
    unit: 'N/mm',
    min: 100,
    max: 240,
    step: 5,
    category: 'Suspension',
    description: 'Softer rear springs improve traction out of slow corners; stiffer springs stabilize high-speed aero.',
  },
  {
    key: 'frontAntiRollBar',
    label: 'Front Anti-Roll Bar',
    unit: 'N/mm',
    min: 20,
    max: 120,
    step: 5,
    category: 'Suspension',
    description: 'Resists chassis roll at the front axle. Stiffening increases mid-corner understeer.',
  },
  {
    key: 'rearAntiRollBar',
    label: 'Rear Anti-Roll Bar',
    unit: 'N/mm',
    min: 15,
    max: 100,
    step: 5,
    category: 'Suspension',
    description: 'Resists rear roll. Stiffening sharpens turn-in and promotes oversteer.',
  },
  {
    key: 'frontCamber',
    label: 'Front Camber',
    unit: 'deg',
    min: -4.0,
    max: -1.5,
    step: 0.1,
    category: 'Geometry',
    description: 'More negative camber widens the loaded outer tyre contact patch in corners, slightly reducing straight-line braking.',
  },
  {
    key: 'rearCamber',
    label: 'Rear Camber',
    unit: 'deg',
    min: -2.8,
    max: -0.8,
    step: 0.1,
    category: 'Geometry',
    description: 'Balances rear lateral cornering grip against longitudinal acceleration traction.',
  },
  {
    key: 'frontToe',
    label: 'Front Toe',
    unit: 'deg',
    min: -0.35,
    max: 0.15,
    step: 0.05,
    category: 'Geometry',
    description: 'Toe-out (negative) sharpens turn-in response; toe-in improves straight-line stability.',
  },
  {
    key: 'rearToe',
    label: 'Rear Toe',
    unit: 'deg',
    min: 0.0,
    max: 0.45,
    step: 0.05,
    category: 'Geometry',
    description: 'Toe-in stabilizes the rear under braking and throttle application at the cost of slight tyre heat/drag.',
  },
  {
    key: 'frontTyrePressure',
    label: 'Front Tyre Pressure',
    unit: 'psi',
    min: 21,
    max: 30,
    step: 0.5,
    category: 'Geometry',
    description: 'Higher pressure increases carcass stiffness and steering precision; lower pressure expands contact patch grip.',
  },
  {
    key: 'rearTyrePressure',
    label: 'Rear Tyre Pressure',
    unit: 'psi',
    min: 21,
    max: 30,
    step: 0.5,
    category: 'Geometry',
    description: 'Tunes rear contact patch compliance, thermal build-up, and traction.',
  },
  {
    key: 'brakeBias',
    label: 'Brake Bias (Front)',
    unit: '%',
    min: 50,
    max: 64,
    step: 0.5,
    category: 'Brakes & Diff',
    description: 'Forward bias prevents rear locking under heavy braking; rearward bias helps rotate the car on trail braking.',
  },
  {
    key: 'diffOnPower',
    label: 'Differential On-Power',
    unit: '%',
    min: 30,
    max: 90,
    step: 5,
    category: 'Brakes & Diff',
    description: 'Higher lock drives both rear wheels together for straight exit traction, risking power oversteer or exit understeer.',
  },
  {
    key: 'diffOffPower',
    label: 'Differential Off-Power',
    unit: '%',
    min: 20,
    max: 80,
    step: 5,
    category: 'Brakes & Diff',
    description: 'Lower off-power lock lets the car rotate freely off throttle into apexes; higher lock stabilizes braking.',
  },
  {
    key: 'finalDriveScale',
    label: 'Final Drive Ratio',
    unit: 'x',
    min: 0.90,
    max: 1.12,
    step: 0.01,
    category: 'Powertrain',
    description: 'Higher ratio improves acceleration out of corners; lower ratio raises top speed at the end of long straights.',
  },
  {
    key: 'fuelLoadKg',
    label: 'Fuel Load',
    unit: 'kg',
    min: 5,
    max: 110,
    step: 1,
    category: 'Powertrain',
    description: 'Adds vehicle mass (1 kg ≈ 0.03 s/lap). Lower fuel boosts acceleration, braking, and tyre life.',
  },
];

