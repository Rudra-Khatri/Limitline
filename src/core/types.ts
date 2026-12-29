export type TyreCompoundId = 'soft' | 'medium' | 'hard' | 'inter' | 'wet';

export type SurfaceType =
  | 'asphalt'
  | 'rubbered'
  | 'kerb'
  | 'painted'
  | 'grass'
  | 'gravel'
  | 'dirt'
  | 'concrete'
  | 'pitlane';

export type CameraMode =
  | 'chase'
  | 'chase-far'
  | 'hood'
  | 'cockpit'
  | 'bumper'
  | 'tcam'
  | 'nose'
  | 'trackside'
  | 'free';

export type GameMode = 'menu' | 'practice' | 'timetrial' | 'qualifying' | 'race' | 'multiplayer';

export type GraphicsPreset = 'low' | 'medium' | 'high' | 'custom';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface VehicleSetup {
  name: string;
  frontWingAngle: number;      // degrees: 12..38
  rearWingAngle: number;       // degrees: 14..42
  frontRideHeight: number;     // mm: 18..42
  rearRideHeight: number;      // mm: 35..68
  frontSpringRate: number;     // N/mm: 110..260
  rearSpringRate: number;      // N/mm: 100..240
  frontBumpDamper: number;     // N*s/m: 3500..9000
  frontReboundDamper: number;  // N*s/m: 4500..11000
  rearBumpDamper: number;      // N*s/m: 3200..8500
  rearReboundDamper: number;   // N*s/m: 4200..10500
  frontAntiRollBar: number;    // N/mm eq: 20..120
  rearAntiRollBar: number;     // N/mm eq: 15..100
  frontCamber: number;         // deg (negative): -4.0..-1.5
  rearCamber: number;          // deg (negative): -2.8..-0.8
  frontToe: number;            // deg (negative = toe out): -0.35..0.15
  rearToe: number;             // deg (positive = toe in): 0.0..0.45
  frontTyrePressure: number;   // psi: 19.5..24.5
  rearTyrePressure: number;    // psi: 18.0..23.0
  brakeBias: number;           // % front: 50..64
  diffOnPower: number;         // % lock: 30..90
  diffOffPower: number;        // % lock: 20..80
  finalDriveScale: number;     // multiplier: 0.90..1.12
  fuelLoadKg: number;          // kg: 5..110
  tyreCompound: TyreCompoundId;
}

export interface DriverAssists {
  carDamage?: boolean;
  autoGears: boolean;
  abs: boolean;
  trafficBraking?: boolean;
  tractionControl: number;     // 0 = off, 1 = low, 2 = medium, 3 = high
  steeringAssist: number;      // 0..1
  brakeAssist: boolean | number; // 0/false = off, 1 = low, 2/true = high
  racingLine: boolean;
  pitLimiterAssist: boolean;
}

export interface ControlSettings {
  gtKeyboardSteering?: 'classic' | 'progressive';
  promptMode?: 'auto' | 'keyboard' | 'controller';
  touchPedals?: 'classic' | 'progressive';
  touchSteering?: 'buttons' | 'tilt';
  tiltRangeDeg?: number;
  steerSensitivity: number;    // 0.4..2.0
  customSteerSensitivity?: boolean;
  steerLinearity: number;      // 1.0..2.5
  deadZone: number;            // 0.0..0.25
  inputSmoothing: number;      // 0.0..0.9
  mouseSteering: boolean;
  vibration: boolean;
  ffbStrength: number;         // 0.0..1.0
  bindings: {
    throttle: string;
    brake: string;
    clutch?: string;
    steerLeft: string;
    steerRight: string;
    shiftUp: string;
    shiftDown: string;
    pitLimiter: string;
    lookLeft: string;
    lookRight: string;
    lookBack: string;
    cameraCycle: string;
    resetCar: string;
    hudToggle: string;
    devTelemetry: string;
  };
}

export interface GraphicsSettings {
  basePreset?: Exclude<GraphicsPreset,'custom'>; // Preserve the sampling path when lighting is customised.
  preset: GraphicsPreset;
  resolutionScale: number;     // 0.65..1.0
  dynamicResolution: boolean;
  shadowQuality: 0 | 1 | 2 | 3 | 4; // 0=contact only, 1=512, 2=1024 crisp, 3=1024 soft, 4=2048 soft
  reflectionQuality: 0 | 1 | 2; // 0=low, 1=med, 2=high
  antialiasing: boolean;
  motionBlur?: number;         // 0..1
  customMotionBlur?: boolean;  // Keep explicit choices even when presets change default blur.
  cinematicLighting?: boolean;
  compactPost?: boolean; // Prefer a single HDR resolve with native 4x MSAA on High.
  exposure?: number;           // Exposure compensation in stops.
  bloom?: number;              // 0..1
  tracksideDetail: 0 | 1 | 2;  // 0=off, 1=med, 2=high
  effectsQuality: 0 | 1 | 2;   // 0=off, 1=med, 2=high
  grassQuality?: 0 | 1 | 2;    // 3D verge grass shells: 0=off, 1=med (4 layers), 2=high (6 layers)
  treesEnabled?: boolean;      // Woodland shells & instanced edge trees
  venueDetailsEnabled?: boolean; // Grandstands, buildings & trackside scenery
  tyreMarksEnabled?: boolean;  // Persistent tyre skid & off-track marks
  smokeEnabled?: boolean;      // Tyre smoke, lockup puffs, dust & spray billboards
  rainEnabled?: boolean;       // Rain streak volume in wet sessions
  sparksEnabled?: boolean;     // Titanium floor sparks & exhaust backfire flames
  wetReflections?: boolean;    // Reflective asphalt treatment in wet conditions
  bloomEnabled?: boolean;      // Explicit HDR bloom toggle
  sunGlareEnabled?: boolean;   // Low-sun glare / flare overlay
  anisotropy?: 0 | 1 | 2 | 4 | 8 | 16; // 0=auto by preset
  fov: number;                 // 40..85 deg
  customFov?: boolean;         // Keep explicit choices even when they match an old preset.
  cameraShake: number;         // 0..1.5
  fpsLimit: number;            // 0 = uncapped, 30, 60, 120, 144
  showPerfOverlay: boolean;
}

export interface AudioSettings {
  masterVolume: number;        // 0..1
  engineVolume: number;        // 0..1
  tyresVolume: number;         // 0..1
  ambienceVolume: number;      // 0..1
  muted: boolean;
}

export interface WheelTelemetry {
  id: 'FL' | 'FR' | 'RL' | 'RR';
  normalLoadN: number;
  effectiveMu: number;
  waterDepthMm: number;
  aligningTorqueNm?: number;
  longForceN: number;
  latForceN: number;
  slipRatio: number;
  slipAngleRad: number;
  contactSlipRad?: number; // instantaneous kinematic angle before relaxation
  contactLongMs?: number;
  contactLatMs?: number;
  kerbSpacingM?: number;
  kerbImpulse?: number; // normalized contact envelope
  steerAngleRad: number;
  angularVelocity: number;     // rad/s
  wheelSpeedMs: number;
  slipPowerW?: number;
  brakePowerW?: number;
  suspensionCompression: number; // m
  suspensionVelocity: number;  // m/s
  rideHeightM: number;
  surfaceTempC: number;
  coreTempC: number;
  pressurePsi: number;
  wear: number;                // 0 (fresh) .. 1 (worn out)
  flatSpot: number;            // 0..1
  brakeTempC: number;
  surface: SurfaceType;
  isLocked: boolean;
  grounded: boolean;
}

export type CollisionMaterial = 'bodywork' | 'tyre' | 'guardrail' | 'concrete';

export interface VehicleImpact {
  time: number;
  normalImpulseNs: number;
  tangentialImpulseNs: number;
  closingSpeedMs: number;
  slidingSpeedMs: number;
  barrier: boolean;
  material: CollisionMaterial;
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
}

export interface CollisionScrape {
  time: number;
  intensity: number;
  speedMs: number;
  material: CollisionMaterial;
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
}

export interface VehicleTelemetry {
  time: number;
  position: Vec3;
  velocity: Vec3;
  angularVelocity: Vec3;
  orientation: Quat;
  speedMs: number;
  speedKmh: number;
  rpm: number;
  gear: number;                // -1 = R, 0 = N, 1..8
  throttle: number;            // 0..1
  brake: number;               // 0..1
  requestedSteerRad?: number;
  assistSteerRad?: number;
  brakeAssistAdded?: number;
  steerInput: number;          // -1..1
  steerAngleRad: number;
  clutch: number;              // 0..1 (1 = engaged)
  longG: number;
  latG: number;
  vertG: number;
  downforceFrontN: number;
  downforceRearN: number;
  dragN: number;
  rideHeightFrontMm: number;
  rideHeightRearMm: number;
  bottomingOut: boolean;
  fuelKg: number;
  totalMassKg: number;
  engineTorqueNm: number;
  enginePowerKw: number;
  combustionThrottle?: number;
  ignitionFraction?: number;
  tractionControlCut?: number; // fraction of positive engine torque removed by GT traction control
  absRelease?: number;        // greatest fraction of hydraulic brake torque released by GT ABS
  impact?: VehicleImpact;
  collisionScrape?: CollisionScrape;
  slipstreamGain: number;
  pitLimiterActive: boolean;
  wheels: [WheelTelemetry, WheelTelemetry, WheelTelemetry, WheelTelemetry];
  damage: {
    // Left and right crush at the nose, sills and tail.
    panels: number[];
    frontWing: number;         // 0..1
    rearWing: number;          // 0..1
    floor: number;             // 0..1
    suspension: [number, number, number, number];
  };
  trackS: number;              // distance along centerline (m)
  trackOffset: number;         // signed lateral offset (m, + right)
  onTrack: boolean;
}

export interface TelemetrySample {
  lapTime: number;
  trackS: number;
  speedKmh: number;
  rpm: number;
  gear: number;
  throttle: number;
  brake: number;
  steer: number;
  longG: number;
  latG: number;
  downforceN: number;
  rideHeightFrontMm: number;
  rideHeightRearMm: number;
  flTempC: number;
  frTempC: number;
  rlTempC: number;
  rrTempC: number;
  flSlipDeg: number;
  frSlipDeg: number;
  rlSlipDeg: number;
  rrSlipDeg: number;
  flLoadN: number;
  frLoadN: number;
  rlLoadN: number;
  rrLoadN: number;
  flBrakeTempC: number;
  frBrakeTempC: number;
  fuelKg: number;
}

export interface GhostFrame {
  t: number;
  s: number;
  pos: [number, number, number];
  quat: [number, number, number, number];
  steer: number;
  speedMs: number;
}

export interface LapRecord {
  id: string;
  trackId?: string;
  vehicleId?: string;
  lapNumber: number;
  lapTimeMs: number;
  sector1Ms: number;
  sector2Ms: number;
  sector3Ms: number;
  valid: boolean;
  compound: TyreCompoundId;
  timestamp: number;
  samples?: TelemetrySample[];
  ghost?: GhostFrame[];
}

export interface PerformanceMetrics {
  fps: number;
  frameTimeMs: number;
  onePercentLowFps: number;
  physicsTimeMs: number;
  gpuTimeMs?: number;
  renderWidth?: number;
  renderHeight?: number;
  renderPath?: 'Native' | 'Compact HDR' | 'Full HDR';
  drawCalls: number;
  triangles: number;
  memoryMb: number | null;
  resolutionScale: number;
}

export type LoadingStep = (message: string) => Promise<void>;

export interface RadarBlip {
  dx: number;      // local lateral meters (+ right) relative to player heading
  dz: number;      // local longitudinal meters (- ahead, + behind) relative to player heading
  relYaw: number;  // relative heading angle rad (0 = same direction as player)
  color: string;
  isOnline?: boolean;
}

export type GtHudStyle = 'broadcast' | 'minimal' | 'classic';
export type MfdPage = 'radar' | 'tyres' | 'splits' | 'pace';

export interface HudPreferences {
  gtStyle: GtHudStyle;
  defaultMfd: MfdPage;
  showRadar: boolean;
  showMap: boolean;
  showStandings: boolean;
  showLapHistory: boolean;
  showDelta: boolean;
  showAssistIcons: boolean;
  showPedalBars: boolean;
  hudOpacity: number; // 0.4..1.0
  hudScale: number;   // 0.75..1.25
}

export interface HudItemPlacement {
  nx: number;       // element center X as fraction of viewport width [0..1]
  ny: number;       // element center Y as fraction of viewport height [0..1]
  scale?: number;   // 0.6..1.5
  hidden?: boolean;
}

export interface HudLayoutData {
  version: 1;
  snap: boolean;
  items: Record<string, HudItemPlacement>;
}

