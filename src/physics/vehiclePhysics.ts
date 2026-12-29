import { gtCornerOverspeed } from './gtBrakeAssist';
import { GT_RESPONSE } from './gtResponse';
import { gtCounterLock, gtRoadWheelRequest, gtRackRate, limitFrontSlip } from '../input/gtSteering';
import {
  clamp,
  DEG_TO_RAD,
  GRAVITY,
  smoothstep,
  quatFromYawPitchRoll,
  quatIdentity,
  quatIntegrateWorld,
  quatInvRotateVec3,
  quatRotateVec3,
  vec3,
  vec3Copy,
  vec3Cross,
  vec3Dot,
  vec3Len,
  vec3Set,
} from '../core/math';
import type {
  DriverAssists,
  SurfaceType,
  Vec3,
  VehicleSetup,
  VehicleTelemetry,
  WheelTelemetry,
} from '../core/types';
import { getGtCollisionShape, resolveContact, type CollisionContact, type CollisionPart } from './carCollision';
import { evaluateAerodynamics } from './aerodynamics';
import {
  createInitialPowertrainState,
  getGearRatio,
  PowertrainState,
  requestGearShift,
  stepPowertrain,
} from './powertrain';
import { evaluateSuspension } from './suspension';
import { createInitialTyreState, evaluateTyre, TyreState } from './tyreModel';
import { DEFAULT_GT_R_SETUP, GT_R_SPEC, type VehiclePhysicalSpec } from './vehicleConfig';

export interface GroundSample {
  groundY: number;
  normal: Vec3;
  surface: SurfaceType;
  pitLimited?: boolean;
  pitEntry?: boolean;
  kerbBumpM: number;
  kerbSpacingM?: number;
  pavementM?: number; // small-scale relief above the macroscopic road plane
  trackS: number;
  trackOffset: number;
  onTrack: boolean;
  trackRubbering: number;
  barrierPenetrationM: number;
  barrierNormalX: number;
  barrierNormalZ: number;
  trackRightX?: number;
  trackRightZ?: number;
  findBarrierContact?: (position: Vec3, forward: Vec3, previousX: number, previousZ: number, shape?: readonly CollisionPart[], orientation?: VehicleTelemetry['orientation']) => CollisionContact | null;
  sampleAtS?: (s: number) => {
    pos: Vec3;
    right: Vec3;
    racingOffset: number;
    targetSpeedMs: number;
    halfWidth: number;
    curvature: number;
    cornerCurvature?: number;
    cornerFactor?: number;
  };
}

export type GroundQueryFn = (x: number, z: number, hintS?: number, barrierClearanceM?: number, referenceY?: number) => GroundSample;

export interface ControlInputs {
  throttle: number;       // 0..1
  brake: number;          // 0..1
  keyboardSteering?: boolean;
  steer: number;          // -1 (left) .. +1 (right)
  autoReverse?: boolean; // Player brake pedal selects reverse when held at a stop with auto gears
  shiftUp: boolean;
  shiftDown: boolean;
  pitLimiterToggle: boolean;
  gridHold?: boolean;
  clutch?: boolean;
  raceLaunch?: boolean;
}

export interface EnvironmentState {
  pitDriving?: boolean;
  pitRequested?: boolean;
  airTempC?: number;
  roadTempC?: number;
  wetness: number;        // 0..1
  slipstreamFactor: number; // 0..1
  pitSpeedLimitMs?: number;
  ownerBoost?: boolean;
  trafficRisk?: number;
}

// Steady-state film, evaluated separately at each contact. The downhill
// component of gravity drains a bank or gradient faster than a flat patch.
export function waterFilmMm(ground: GroundSample, wetness: number): number {
  if (wetness <= 0 || ground.surface === 'grass' || ground.surface === 'gravel' || ground.surface === 'dirt') return 0;
  const slope = Math.hypot(ground.normal.x, ground.normal.z);
  const retention = ground.surface === 'painted' ? 1.2 : ground.surface === 'kerb' ? 0.65
    : ground.surface === 'rubbered' ? 1 + 0.18 * ground.trackRubbering : 1;
  return 2.3 * wetness * wetness * retention / (1 + 16 * slope);
}

export const PHYSICS_HZ = 240;
export const PHYSICS_DT = 1 / PHYSICS_HZ;

export function getSteeringLockRad(speedMs: number, spec: VehiclePhysicalSpec = GT_R_SPEC): number {
  const speedSq = speedMs ** 2;
  // Full input leaves room for slip, with low/medium-speed hairpin bite for GT3 cars.
  const lateralAcceleration = 1.56 * GRAVITY + 0.0018 * speedSq;
  const hairpinAllowance = 0.034 * smoothstep(5, 13, speedMs) * (1 - smoothstep(32, 48, speedMs));
  const gripLock = Math.atan2(spec.wheelbaseM * lateralAcceleration, speedSq) + 0.019 + hairpinAllowance;
  const mechanicalLock = 0.081 + (spec.maxSteerAngleRad - 0.081) / (1 + speedSq / (22 ** 2));
  // Reserve enough travel to catch a slide even in top gear.
  const reserve = 3 * DEG_TO_RAD;
  return Math.min(Math.max(gripLock, reserve), mechanicalLock);
}

const WHEEL_IDS: ['FL', 'FR', 'RL', 'RR'] = ['FL', 'FR', 'RL', 'RR'];

export class VehiclePhysics {
  public setup: VehicleSetup;
  public assists: DriverAssists;

  // Rigid-body state (world space)
  public position: Vec3 = vec3(0, 0.295, 0);
  public velocity: Vec3 = vec3(0, 0, 0);
  public orientation = quatIdentity();
  public angularVelocity: Vec3 = vec3(0, 0, 0); // world rad/s

  // Wheel & tyre states
  public wheelOmega: [number, number, number, number] = [0, 0, 0, 0];
  public brakeTempC: [number, number, number, number] = [280, 280, 260, 260];
  public tyreStates: [TyreState, TyreState, TyreState, TyreState];
  public powertrain: PowertrainState;

  // Flags & damage
  public pitLimiterActive = false;
  private manualPitLimiter = false;
  private pitThrottle = 1;
  private pitBrake = 0;
  public damage = {
    panels: [0, 0, 0, 0, 0, 0],
    frontWing: 0,
    rearWing: 0,
    floor: 0,
    suspension: [0, 0, 0, 0] as [number, number, number, number],
  };

  // Filtered telemetry acceleration & state
  private simTime = 0;
  private lastAccelLocal: Vec3 = vec3(0, 0, 0);
  private lastShiftUp = false;
  private lastShiftDown = false;
  private lastPitToggle = false;
  private trackS = 0;
  private trackOffset = 0;
  private onTrack = true;
  private autoShiftCooldown = 0;
  private prevSteerAngleRad = 0;
  private remainder = 0;
  private reverseHoldSec = 0;
  private gtTractionCut = 0;
  private gtOverspeed = 0;
  private previousDriveSlip = 0;
  private deliveredThrottle = 0;

  public telemetry: VehicleTelemetry;
  public collisionShape: readonly CollisionPart[];

  // Scratch vectors to avoid per-step heap allocations
  private readonly tmpForceWorld = vec3();
  private readonly tmpTorqueWorld = vec3();
  private readonly tmpForceLocal = vec3();
  private readonly tmpTorqueLocal = vec3();
  private readonly tmpVecA = vec3();
  private readonly tmpVecB = vec3();
  private readonly tmpVecC = vec3();
  private readonly tmpVelLocal = vec3();
  private readonly previousRelief = new Float64Array(4).fill(NaN);
  private readonly reliefSpeed = new Float64Array(4);
  private readonly groundSamples: GroundSample[] = [];
  private readonly compressions: [number, number, number, number] = [0, 0, 0, 0];
  private readonly compressionSpeeds: [number, number, number, number] = [0, 0, 0, 0];
  private readonly staticLoadsN: [number, number, number, number] = [0, 0, 0, 0];
  // Swap after integration so assists and frame interpolation can read the previous tick.
  private spareWheels: VehicleTelemetry['wheels'];
  private readonly contactOffsets = [vec3(), vec3(), vec3(), vec3()];
  private readonly chassisUp = vec3();

  constructor(setup?: VehicleSetup, assists?: DriverAssists, public readonly spec = GT_R_SPEC) {
    this.collisionShape = getGtCollisionShape(spec);
    this.setup = { ...(setup ?? DEFAULT_GT_R_SETUP) };
    this.assists = {
      carDamage: assists?.carDamage ?? true,
      autoGears: assists?.autoGears ?? true,
      abs: assists?.abs ?? false,
      trafficBraking: assists?.trafficBraking ?? true,
      tractionControl: assists?.tractionControl ?? 1,
      steeringAssist: assists?.steeringAssist ?? 0,
      brakeAssist: assists?.brakeAssist ?? false,
      racingLine: assists?.racingLine ?? true,
      pitLimiterAssist: assists?.pitLimiterAssist ?? false,
    };

    this.tyreStates = [
      createInitialTyreState(this.setup.frontTyrePressure),
      createInitialTyreState(this.setup.frontTyrePressure),
      createInitialTyreState(this.setup.rearTyrePressure),
      createInitialTyreState(this.setup.rearTyrePressure),
    ];
    this.powertrain = createInitialPowertrainState(this.setup.fuelLoadKg, this.spec);
    this.position.y = this.restCgHeight;
    this.telemetry = this.createEmptyTelemetry();
    this.spareWheels = this.createEmptyTelemetry().wheels;
  }

  public applySetup(newSetup: VehicleSetup, resetConsumables = false): void {
    this.setup = { ...newSetup };
    if (resetConsumables) {
      this.gtOverspeed = 0;
      this.gtTractionCut = this.previousDriveSlip = this.deliveredThrottle = 0;
      this.telemetry.tractionControlCut = 0;
      this.telemetry.absRelease = 0;
      this.powertrain = createInitialPowertrainState(this.setup.fuelLoadKg, this.spec);
      this.tyreStates = [
        createInitialTyreState(this.setup.frontTyrePressure),
        createInitialTyreState(this.setup.frontTyrePressure),
        createInitialTyreState(this.setup.rearTyrePressure),
        createInitialTyreState(this.setup.rearTyrePressure),
      ];
      this.damage = {
        panels: [0, 0, 0, 0, 0, 0],
        frontWing: 0,
        rearWing: 0,
        floor: 0,
        suspension: [0, 0, 0, 0],
      };
    }
  }

  public fitTyres(compound: VehicleSetup['tyreCompound']): void {
    this.setup.tyreCompound = compound;
    const temperature = compound === 'wet' ? 24 : 70;
    this.tyreStates = this.tyreStates.map((_, index) => {
      const tyre = createInitialTyreState(index < 2 ? this.setup.frontTyrePressure : this.setup.rearTyrePressure);
      tyre.surfaceTempC = tyre.coreTempC = temperature;
      return tyre;
    }) as typeof this.tyreStates;
  }

  public setDamageEnabled(enabled: boolean): void {
    this.assists.carDamage = enabled;
    if (!enabled) this.repairDamage();
  }

  public repairDamage(): void {
    this.damage = {
      panels: [0, 0, 0, 0, 0, 0],
      frontWing: 0,
      rearWing: 0,
      floor: 0,
      suspension: [0, 0, 0, 0],
    };
    this.syncCollisionTelemetry();
  }

  /** Re-applies track barrier contact resolution after multi-car collisions. */
  public enforceBarrierBounds(queryGround: GroundQueryFn): void {
    const centerGround = queryGround(this.position.x, this.position.z, this.telemetry.trackS);
    quatRotateVec3(this.tmpVecA, this.orientation, vec3Set(this.tmpVecB, 0, 0, -1));
    const contact = centerGround.findBarrierContact
      ? centerGround.findBarrierContact(this.position, this.tmpVecA, this.position.x, this.position.z, this.collisionShape, this.orientation)
      : centerGround.barrierPenetrationM > 0 ? {
        depth: centerGround.barrierPenetrationM,
        nx: centerGround.barrierNormalX,
        nz: centerGround.barrierNormalZ,
        x: this.position.x,
        y: this.position.y,
        z: this.position.z,
        regionA: 'frontWing' as const,
      } : null;
    if (!contact) return;
    resolveContact(this, contact);
    this.syncCollisionTelemetry();
  }

  public get restCgHeight(): number {
    const avgRhM = 0.5 * (this.setup.frontRideHeight + this.setup.rearRideHeight) * 0.001;
    return this.spec.cgHeightM - 0.035 + avgRhM;
  }

  public reset(position: Vec3, yawRad: number, trackS = 0, groundNormal?: Vec3, keepConsumables = false): void {
    vec3Set(this.position, position.x, position.y + this.restCgHeight, position.z);
    vec3Set(this.velocity, 0, 0, 0);
    vec3Set(this.angularVelocity, 0, 0, 0);
    let pitchRad = 0;
    let rollRad = 0;
    if (groundNormal) {
      const cosYaw = Math.cos(yawRad);
      const sinYaw = Math.sin(yawRad);
      const normalX = cosYaw * groundNormal.x - sinYaw * groundNormal.z;
      const normalZ = sinYaw * groundNormal.x + cosYaw * groundNormal.z;
      pitchRad = Math.atan2(normalZ, groundNormal.y);
      rollRad = -Math.asin(clamp(normalX, -1, 1));
    }
    this.orientation = quatFromYawPitchRoll(yawRad, pitchRad, rollRad);
    this.wheelOmega = [0, 0, 0, 0];
    if (!keepConsumables) {
      this.brakeTempC = [280, 280, 260, 260];
      this.applySetup(this.setup, true);
    }
    else {
      this.powertrain.gear = this.powertrain.pendingGear = 1;
      this.powertrain.rpm = this.spec.idleRpm;
      this.powertrain.shiftTimerSec = 0;
      for (const tyre of this.tyreStates) {
        tyre.longitudinalSlip = 0;
        tyre.relaxedSlipAngle = 0;
      }
    }
    this.pitThrottle = 1;
    this.pitBrake = 0;
    this.pitLimiterActive = false;
    this.manualPitLimiter = false;
    this.trackS = trackS;
    this.trackOffset = 0;
    this.onTrack = true;
    this.prevSteerAngleRad = 0;
    this.gtOverspeed = 0;
    this.previousRelief.fill(NaN);
    this.reliefSpeed.fill(0);
    this.autoShiftCooldown = 0;
    this.reverseHoldSec = 0;
    this.remainder = 0;
    this.gtTractionCut = this.previousDriveSlip = this.deliveredThrottle = 0;
    vec3Set(this.lastAccelLocal, 0, 0, 0);

    // Sync telemetry immediately so visual representations (e.g., showroom) match reset pose
    vec3Copy(this.telemetry.position, this.position);
    this.telemetry.orientation = { ...this.orientation };
    vec3Copy(this.telemetry.velocity, this.velocity);
    vec3Copy(this.telemetry.angularVelocity, this.angularVelocity);
    this.syncDamage();
    this.telemetry.speedMs = 0;
    this.telemetry.speedKmh = 0;
    this.telemetry.longG = 0;
    this.telemetry.latG = 0;
    this.telemetry.vertG = 1;
    this.telemetry.rpm = this.powertrain.rpm;
    this.telemetry.gear = this.powertrain.gear;
    this.telemetry.combustionThrottle = 0;
    this.telemetry.ignitionFraction = 1;
    this.telemetry.tractionControlCut = 0;
    this.telemetry.absRelease = 0;
    this.telemetry.impact = undefined;
    this.telemetry.collisionScrape = undefined;
    this.telemetry.trackS = trackS;
    this.telemetry.trackOffset = 0;
    this.telemetry.onTrack = true;
    this.telemetry.throttle = this.telemetry.brake = this.telemetry.steerInput = this.telemetry.steerAngleRad = 0;
    this.telemetry.brakeAssistAdded = this.telemetry.tractionControlCut = this.telemetry.absRelease = 0;
    this.telemetry.requestedSteerRad = this.telemetry.assistSteerRad = 0;
    for (const [i, w] of this.telemetry.wheels.entries()) {
      w.suspensionCompression = 0.026;
      w.angularVelocity = 0;
      w.steerAngleRad = 0;
      w.slipPowerW = 0;
      w.kerbImpulse = w.contactSlipRad = w.contactLongMs = w.contactLatMs = 0;
      w.slipAngleRad = w.slipRatio = w.latForceN = w.longForceN = 0;
      w.brakePowerW = 0;
      w.brakeTempC = this.brakeTempC[i];
      w.isLocked = false;
    }
  }

  private getCornerMountLocal(index: number): { x: number; y: number; z: number; isFront: boolean; isLeft: boolean } {
    const isFront = index < 2;
    const isLeft = index % 2 === 0;
    const halfTrack = (isFront ? this.spec.frontTrackM : this.spec.rearTrackM) * 0.5;
    const x = isLeft ? -halfTrack : halfTrack;
    const z = isFront ? -this.spec.frontAxleFromCgM : this.spec.rearAxleFromCgM;
    const radius = isFront ? this.spec.tyreRadiusFrontM : this.spec.tyreRadiusRearM;
    // At rest the wheel hub is one tyre radius above the ground.
    const yHubStatic = radius - this.restCgHeight;
    const nominalComp = 0.026;
    const y = yHubStatic + nominalComp;
    return { x, y, z, isFront, isLeft };
  }

  private chassisContacts(): void {
    for (let i = 0; i < 4; i++) {
      const mount = this.getCornerMountLocal(i);
      const ground = this.groundSamples[i];
      const clearance = (mount.isFront ? this.setup.frontRideHeight : this.setup.rearRideHeight) * .001;
      const height = this.chassisUp.y >= 0 ? clearance : 1.2;
      vec3Set(this.tmpVecA, mount.x, height - this.restCgHeight, mount.z);
      quatRotateVec3(this.tmpVecB, this.orientation, this.tmpVecA);
      const n = ground.normal;
      const corner = this.contactOffsets[i];
      const depth = (corner.x - this.tmpVecB.x) * n.x + (corner.y - this.tmpVecB.y) * n.y +
        (corner.z - this.tmpVecB.z) * n.z;
      if (depth <= 0) continue;
      vec3Cross(this.tmpVecC, this.angularVelocity, this.tmpVecB);
      const speed = vec3Dot(this.velocity, n) + vec3Dot(this.tmpVecC, n);
      const reaction = Math.max(0, this.spec.bumpStopStiffness * depth - 12000 * speed);
      vec3Set(this.tmpVecA, n.x * reaction, n.y * reaction, n.z * reaction);
      if (this.chassisUp.y < 0) {
        // Sliding friction at the actual roof contact, including rotational velocity.
        const x = this.velocity.x + this.tmpVecC.x - speed*n.x;
        const y = this.velocity.y + this.tmpVecC.y - speed*n.y;
        const z = this.velocity.z + this.tmpVecC.z - speed*n.z;
        const friction = 0.48 * reaction / Math.max(1, Math.hypot(x,y,z));
        this.tmpVecA.x -= friction*x;
        this.tmpVecA.y -= friction*y;
        this.tmpVecA.z -= friction*z;
      }
      vec3Cross(this.tmpVecC, this.tmpVecB, this.tmpVecA);
      this.tmpForceWorld.x += this.tmpVecA.x;
      this.tmpForceWorld.y += this.tmpVecA.y;
      this.tmpForceWorld.z += this.tmpVecA.z;
      this.tmpTorqueWorld.x += this.tmpVecC.x;
      this.tmpTorqueWorld.y += this.tmpVecC.y;
      this.tmpTorqueWorld.z += this.tmpVecC.z;
    }
  }

  public releasePitLimiter(): void {
    this.manualPitLimiter = false;
  }

  // Spinning a lightly loaded wheel can put the engine at redline long
  // before the car is ready for the next ratio. Check rolling RPM as well.
  private gtAtShiftSpeed(forward: number): boolean {
    const share = this.spec.frontDriveShare;
    const rollingOmega = forward * (share / this.spec.tyreRadiusFrontM + (1 - share) / this.spec.tyreRadiusRearM);
    const ratio = getGearRatio(this.powertrain.gear, this.setup.finalDriveScale, this.spec);
    return rollingOmega * ratio * 60 / (2 * Math.PI) >= this.spec.shiftUpRpm * (1 - GT_RESPONSE.upshiftWheelspinMargin);
  }

  public step(
    inputs: ControlInputs,
    groundQuery: GroundQueryFn,
    env: EnvironmentState,
    dt = PHYSICS_DT
  ): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    if (dt === PHYSICS_DT) {
      this.integrate(inputs, groundQuery, env);
      return;
    }
    this.remainder += Math.min(dt, .1);
    while (this.remainder >= PHYSICS_DT - 1e-12) {
      this.remainder -= PHYSICS_DT;
      this.integrate(inputs, groundQuery, env);
    }
  }

  private integrate(inputs: ControlInputs, groundQuery: GroundQueryFn, env: EnvironmentState): void {
    const dt = PHYSICS_DT;
    this.simTime += dt;
    this.telemetry.time = this.simTime;
    const speedMs = vec3Len(this.velocity);
    const clutch = Boolean(inputs.clutch && !env.pitDriving);
    const stopped = Math.hypot(this.velocity.x, this.velocity.z) < 0.55;

    // Edge-triggered toggles
    if (inputs.pitLimiterToggle && !this.lastPitToggle) {
      this.manualPitLimiter = !this.manualPitLimiter;
    }
    this.lastPitToggle = inputs.pitLimiterToggle;

    if (inputs.shiftUp && !this.lastShiftUp) {
      requestGearShift(this.powertrain, this.powertrain.gear + 1, this.spec);
    }
    if (inputs.shiftDown && !this.lastShiftDown && (this.powertrain.gear > 0 || stopped)) {
      requestGearShift(this.powertrain, this.powertrain.gear - 1, this.spec);
    }
    this.lastShiftUp = inputs.shiftUp;
    this.lastShiftDown = inputs.shiftDown;

    // Current local velocity
    quatInvRotateVec3(this.tmpVelLocal, this.orientation, this.velocity);
    const speedForward = -this.tmpVelLocal.z;

    // Automatic transmission assist
    if (this.autoShiftCooldown > 0) this.autoShiftCooldown -= dt;
    const autoReverse = this.assists.autoGears && inputs.autoReverse;
    const wantsReverse = autoReverse && !clutch && !inputs.gridHold && this.powertrain.gear >= 0 && this.powertrain.gear <= 1
      && stopped && inputs.brake > 0.65 && inputs.throttle < 0.05;
    this.reverseHoldSec = wantsReverse ? this.reverseHoldSec + dt : 0;
    if (this.assists.autoGears && !clutch && this.autoShiftCooldown <= 0 && this.powertrain.shiftTimerSec <= 0) {
      if (this.reverseHoldSec >= 0.45) {
        requestGearShift(this.powertrain, -1, this.spec);
      } else if (autoReverse && this.powertrain.gear === -1 && stopped && inputs.throttle > 0.3 && inputs.brake < 0.1) {
        requestGearShift(this.powertrain, 1, this.spec);
      } else if (this.powertrain.gear === 0 && inputs.throttle > 0.1 && stopped && !inputs.shiftDown) {
        requestGearShift(this.powertrain, 1, this.spec);
        this.autoShiftCooldown = 0.18;
      } else if (this.powertrain.gear >= 1) {
        if (
          this.powertrain.clutchEngagement > 0 &&
          this.powertrain.rpm >= this.spec.shiftUpRpm &&
          this.powertrain.gear < this.spec.gearRatios.length &&
          this.gtAtShiftSpeed(speedForward) &&
          inputs.throttle > 0.35
        ) {
          requestGearShift(this.powertrain, this.powertrain.gear + 1, this.spec);
          this.autoShiftCooldown = 0.18;
        } else if (
          this.powertrain.rpm <= this.spec.shiftDownRpm + (inputs.throttle < 0.15 ? 900 : 0) &&
          this.powertrain.gear > 1
        ) {
          requestGearShift(this.powertrain, this.powertrain.gear - 1, this.spec);
          this.autoShiftCooldown = 0.20;
        }
      }
    }

    // Center ground sample early so track-aware assists (magnetic steering / braking) have line & curvature context
    const centerGround = groundQuery(this.position.x, this.position.z, this.trackS, undefined, this.position.y - this.restCgHeight);
    const pitDriving = env.pitDriving || centerGround.surface === 'pitlane' ||
      (env.pitRequested && centerGround.pitEntry && inputs.steer > 0.10);
    this.trackS = centerGround.trackS;
    this.trackOffset = centerGround.trackOffset;
    this.pitLimiterActive = this.manualPitLimiter || ((env.pitDriving || this.assists.pitLimiterAssist) &&
      (centerGround.pitLimited ?? centerGround.surface === 'pitlane'));

    const steerNorm = clamp(inputs.steer, -1, 1);
    const maxLock = getSteeringLockRad(speedMs, this.spec);
    // Pit lane digital steering retains the tapered lock schedule.
    const keyboardLockScale = inputs.keyboardSteering && pitDriving
      ? 1 - 0.11 * smoothstep(9, 16, speedMs) * (1 - smoothstep(27, 45, speedMs))
          - 0.265 * smoothstep(38, 49, speedMs)
      : 1;
    let targetSteerAngle = steerNorm * maxLock * keyboardLockScale;
    const rawSteerAssist = pitDriving ? 0 : clamp(this.assists.steeringAssist, 0, 1);
    const manualGt = !pitDriving && inputs.keyboardSteering !== undefined;
    if (manualGt) targetSteerAngle = gtRoadWheelRequest(steerNorm, maxLock, speedMs, speedForward, !!inputs.keyboardSteering, this.telemetry.wheels, inputs.brake);

    const requestedSteerRad = targetSteerAngle;
    // A manual rack deflects under the front tyres' self-aligning moments.
    // Power assistance tapers with road speed and rises under heavy rack load.
    const frontWheels = this.telemetry.wheels;
    const trailTorque = (frontWheels[0].aligningTorqueNm ?? 0) + (frontWheels[1].aligningTorqueNm ?? 0);
    const rackStiffnessNmPerRad = 31000 * Math.hypot(1, trailTorque / 245);
    const rackDeflection = manualGt ? smoothstep(32, 48, speedMs) * trailTorque / rackStiffnessNmPerRad : 0;
    targetSteerAngle += rackDeflection;
    let slideRecovery = 0;
    if (!pitDriving && speedForward > 4 && inputs.keyboardSteering !== undefined) {
      quatInvRotateVec3(this.tmpVecA, this.orientation, this.angularVelocity);
      const rearLateralSpeed = this.tmpVelLocal.x + this.tmpVecA.y * this.spec.rearAxleFromCgM;
      const rearSlip = Math.atan2(rearLateralSpeed, speedForward);
      const counter = steerNorm * Math.sign(rearSlip);

      // Normal high-speed lock assumes a rolling car. During oversteer the
      // front contact is already moving sideways. Let the driver steer past
      // that velocity vector to generate a real opposing moment at the axle.
      if (counter > 0 && steerNorm * this.tmpVecA.y > 0) {
        const frontSlip = Math.atan2(this.tmpVelLocal.x - this.tmpVecA.y * this.spec.frontAxleFromCgM, speedForward);
        const slide = smoothstep(0.06, 0.15, Math.abs(rearSlip)) * smoothstep(0, 0.065, Math.abs(frontSlip))
          * smoothstep(0, 0.18, Math.abs(this.tmpVecA.y));
        slideRecovery = slide;
        const request = gtCounterLock(steerNorm, frontSlip, this.spec.maxSteerAngleRad);
        if (Math.abs(request) > Math.abs(targetSteerAngle)) targetSteerAngle += slide * (request - targetSteerAngle);
      }
    }
    const turningIn = targetSteerAngle * this.prevSteerAngleRad >= 0 &&
      Math.abs(targetSteerAngle) > Math.abs(this.prevSteerAngleRad);
    let steerRate = inputs.keyboardSteering ? 22 : (20.5 + 1.5 * (1 - rawSteerAssist));
    if (manualGt) {
      targetSteerAngle = limitFrontSlip(targetSteerAngle, speedForward, this.telemetry.wheels, rawSteerAssist);
      steerRate = gtRackRate(targetSteerAngle, this.prevSteerAngleRad, speedForward, !!inputs.keyboardSteering, this.telemetry.wheels);
    }
    if (manualGt && turningIn) {
      steerRate *= 1 + 0.45 * smoothstep(0.1, 0.8, inputs.brake) * smoothstep(12, 35, speedForward);
    }
    let rackStep = (targetSteerAngle - this.prevSteerAngleRad) * (1 - Math.exp(-dt * steerRate));
    if (manualGt && speedForward > 5 && dt > 0) {
      // Bound road-wheel speed smoothly on fast reversals. Keep the full
      // requested angle and free the rack when catching an actual slide.
      const reversing = targetSteerAngle * this.prevSteerAngleRad < 0;
      const trail = smoothstep(0.15, 0.65, inputs.brake) * smoothstep(0.32, 0.85, Math.abs(steerNorm));
      const maxRate = reversing ? 1.55 : turningIn ? 0.85 + 0.15 * trail : 1.35;
      const stepLimit = dt * (maxRate + 1.25 * (1 - smoothstep(5, 30, speedForward)));
      const blend = smoothstep(5, 15, speedForward) * (1 - slideRecovery);
      rackStep += blend * (stepLimit * Math.tanh(rackStep / stepLimit) - rackStep);
    }
    const steerAngleRad = this.prevSteerAngleRad + rackStep;
    this.prevSteerAngleRad = steerAngleRad;

    const totalMass = this.spec.dryMassKg + this.powertrain.fuelKg;
    const staticWeightN = totalMass * GRAVITY;
    const wheelbase = this.spec.frontAxleFromCgM + this.spec.rearAxleFromCgM;
    const frontAxleShare = this.spec.rearAxleFromCgM / wheelbase;
    const rearAxleShare = 1 - frontAxleShare;
    const { staticLoadsN, groundSamples, compressions, compressionSpeeds } = this;
    staticLoadsN[0] = staticLoadsN[1] = staticWeightN * frontAxleShare * 0.5;
    staticLoadsN[2] = staticLoadsN[3] = staticWeightN * rearAxleShare * 0.5;

    // The tyre filters sharp joints before their motion reaches the damper.
    const reliefBlend = 1 - Math.exp(-GT_RESPONSE.reliefRateHz * dt);
    // Query the local road plane at each wheel before evaluating either axle.
    quatRotateVec3(this.chassisUp, this.orientation, vec3Set(this.tmpVecA, 0, 1, 0));

    for (let i = 0; i < 4; i++) {
      const mount = this.getCornerMountLocal(i);
      vec3Set(this.tmpVecA, mount.x, mount.y, mount.z);
      const cornerOffset = this.contactOffsets[i];
      quatRotateVec3(cornerOffset, this.orientation, this.tmpVecA);
      const mountWorldX = this.position.x + cornerOffset.x;
      const mountWorldY = this.position.y + cornerOffset.y;
      const mountWorldZ = this.position.z + cornerOffset.z;

      const radius = mount.isFront ? this.spec.tyreRadiusFrontM : this.spec.tyreRadiusRearM;
      const sample = groundQuery(mountWorldX, mountWorldZ, this.trackS, undefined, mountWorldY - radius - 0.026);
      groundSamples[i] = sample;
      const relief = sample.kerbBumpM + (sample.pavementM ?? 0);
      // Finite tread footprint over short relief only. Leave slope and
      // banking intact. Use the same displacement for load and contact arm.
      const lastRelief = this.previousRelief[i];
      const patch = GT_RESPONSE.footprintM;
      const tread = Number.isFinite(lastRelief)
        ? relief + (lastRelief - relief) * Math.exp(-Math.max(6, speedMs) * dt / patch)
        : relief;
      const effectiveGroundY = sample.groundY + tread;
      const distAboveGround = mountWorldY - effectiveGroundY;
      // At static equilibrium: mountWorldY = radius + 0.026 -> exactComp = 0.026
      // When distAboveGround = radius + 0.052 -> exactComp = 0.0 (full droop)
      const exactComp = (radius + 0.052) - distAboveGround;
      // The suspension can support the car only from the tread side of the wheel.
      const support = smoothstep(0.06, 0.52, vec3Dot(this.chassisUp, sample.normal));
      compressions[i] = clamp(exactComp, 0, this.spec.suspensionMaxTravelM + 0.045) * support;

      vec3Cross(this.tmpVecC, this.angularVelocity, cornerOffset);
      this.tmpVecC.x += this.velocity.x;
      this.tmpVecC.y += this.velocity.y;
      this.tmpVecC.z += this.velocity.z;
      // Damping follows contact velocity in the plane of the road. Small jumps
      // in the nearest track segment should not spike the damper force.
      const planeSpeed = -vec3Dot(this.tmpVecC, sample.normal) / Math.max(0.65, sample.normal.y);
      // Differentiate just the fine relief. The road normal already accounts
      // for hills and banking. Bound transients at kerb and surface seams.
      const last = this.previousRelief[i];
      const rate = Number.isFinite(last) && dt > 0 ? clamp((tread - last) / dt, -GT_RESPONSE.reliefLimitMs, GT_RESPONSE.reliefLimitMs) : 0;
      this.previousRelief[i] = tread;
      this.reliefSpeed[i] += (rate - this.reliefSpeed[i]) * reliefBlend;
      compressionSpeeds[i] = (planeSpeed + this.reliefSpeed[i]) * support;

      // The tyre force acts at the sampled road contact. Its lever arm changes
      // as the suspension compresses or the wheel goes over a bump.
      cornerOffset.y = effectiveGroundY - this.position.y;
    }

    this.onTrack =
      groundSamples.some((g) => g.onTrack) || centerGround.onTrack;

    // Suspension forces
    const susp = evaluateSuspension(
      compressions,
      compressionSpeeds,
      staticLoadsN,
      this.setup,
      this.damage.suspension,
      this.spec,
    );

    const frontRhM = 0.5 * (susp[0].rideHeightM + susp[1].rideHeightM);
    const rearRhM = 0.5 * (susp[2].rideHeightM + susp[3].rideHeightM);
    const anyBottoming = susp.some((s) => s.bottomingOut);

    // Aerodynamics
    const aero = evaluateAerodynamics({
      speedForwardMs: speedForward,
      speedLateralMs: this.tmpVelLocal.x,
      frontRideHeightM: frontRhM,
      rearRideHeightM: rearRhM,
      setup: this.setup,
      slipstreamFactor: env.slipstreamFactor,
      frontWingDamage: this.damage.frontWing,
      rearWingDamage: this.damage.rearWing,
      floorDamage: this.damage.floor,
    }, this.spec);

    // Brake assist uses the road ahead and releases as the corner opens.
    let throttleCmd = clamp(inputs.throttle, 0, 1);
    let brakeCmd = inputs.gridHold ? 1 : clamp(inputs.brake, 0, 1);
    const frontShare = clamp(this.spec.frontDriveShare, 0, 1);
    const brakeAssistLevel = pitDriving ? 0 : typeof this.assists.brakeAssist === 'number'
      ? clamp(Math.round(this.assists.brakeAssist), 0, 2)
      : this.assists.brakeAssist ? 2 : 0;

    const canAssist = brakeAssistLevel > 0 && speedForward > 10 && this.powertrain.gear > 0 && !inputs.gridHold;
    const excess = canAssist && centerGround.onTrack && centerGround.sampleAtS
      ? gtCornerOverspeed(centerGround.sampleAtS, this.trackS, speedForward, env.wetness, brakeAssistLevel) : 0;
    // Smooth changes between sampled stations. No residual intervention
    // once the road opens or the driver is below the approach speed.
    this.gtOverspeed = excess > 0
      ? this.gtOverspeed + (Math.min(8, excess) - this.gtOverspeed) * (1 - Math.exp(-dt * 28)) : 0;
    const high = brakeAssistLevel === 2;
    const pressure = (high ? 0.82 : 0.65) * smoothstep(high ? 2.4 : 2.8, high ? 6 : 8, this.gtOverspeed);
    // High can ease off the gas before touching the brake. Low only
    // intervenes on a clear overshoot. Driver braking always wins.
    const lift = high ? smoothstep(0.5, 1.8, this.gtOverspeed) : smoothstep(0, 0.24, pressure);
    throttleCmd *= 1 - lift;
    brakeCmd = Math.max(brakeCmd, pressure);
    if (autoReverse && this.powertrain.gear === -1) {
      const reverseThrottle = brakeCmd;
      brakeCmd = throttleCmd;
      throttleCmd = reverseThrottle;
    }
    // Smooth the governor on both sides of the timing loop. Keep the
    // driver's brake and reverse independent of the forward speed target.
    const governing = this.pitLimiterActive && this.powertrain.gear > 0 && !env.pitDriving;
    const excessPit = speedMs - (env.pitSpeedLimitMs ?? 80/3.6);
    const launchCap = 0.36 + 0.54*smoothstep(2,16,speedMs);
    const cap = governing ? launchCap * (1-smoothstep(-1.3,-0.04,excessPit)) : 1;
    const brakeTarget = governing ? 0.32*smoothstep(0.1,4,excessPit) : 0;
    this.pitBrake += (brakeTarget-this.pitBrake)*(1-Math.exp(-dt*9));
    if (governing || this.pitThrottle < 1) {
      const target = governing ? Math.min(cap, throttleCmd) : 1;
      this.pitThrottle = Math.min(cap, this.pitThrottle + clamp(target-this.pitThrottle,-dt*5,dt*1.25));
      if (this.powertrain.gear > 0) throttleCmd = Math.min(throttleCmd,this.pitThrottle);
    }
    if (this.powertrain.gear > 0 && this.pitBrake > 0.001) brakeCmd = Math.max(brakeCmd,this.pitBrake);
    // Record Auto Brake contribution before Traffic Braking so traffic brake
    // amplification does not trigger the AUTO BRAKE HUD badge.
    this.telemetry.brakeAssistAdded = inputs.gridHold || this.powertrain.gear < 0 ? 0 : Math.max(0, brakeCmd - inputs.brake);
    // Amplify only a driver's squeeze. The ordinary torque, ABS and tyre
    // limits still apply, even with zero clearance to the car in front.
    if (env.trafficRisk && this.assists.abs && this.assists.trafficBraking !== false && !pitDriving && speedForward > 6 && this.powertrain.gear > 0) {
      const squeeze = smoothstep(0.20, 0.60, inputs.brake) * (1 - smoothstep(0.05, 0.3, inputs.throttle));
      brakeCmd = Math.max(brakeCmd, inputs.brake + (1 - inputs.brake) * squeeze * 0.85 * env.trafficRisk);
    }

    // The GT ECU reacts to driven-wheel slip by reducing engine torque ahead of the differential.
    const tcLevel = this.assists.tractionControl;
    const gtTractionControl = tcLevel > 0 && this.powertrain.gear > 0 &&
      !clutch && !inputs.gridHold && throttleCmd > 0.08;
    if (gtTractionControl) {
      // Avoid chopping power to the whole axle when only the unloaded
      // inside wheel spins. Keep a peak component to catch split-grip exits.
      let slip = 0, drivenAngle = 0, loadedAngle = 0;
      for (let axle = 0; axle <= 2; axle += 2) {
        const share = axle === 0 ? frontShare : 1 - frontShare;
        if (!share) continue;
        const left = this.tyreStates[axle], right = this.tyreStates[axle + 1];
        const l = susp[axle].normalForceN, r = susp[axle + 1].normalForceN;
        const mean = (l * left.longitudinalSlip + r * right.longitudinalSlip) / Math.max(1, l + r);
        const peak = Math.max(left.longitudinalSlip, right.longitudinalSlip);
        const axleAngle = (l * Math.abs(left.relaxedSlipAngle) + r * Math.abs(right.relaxedSlipAngle)) / Math.max(1, l + r);
        loadedAngle = Math.max(loadedAngle, axleAngle * Math.min(1, share * 2));
        slip = Math.max(slip, (0.55 * mean + 0.45 * peak) * Math.min(1, share * 2));
        drivenAngle = Math.max(drivenAngle, Math.abs(left.relaxedSlipAngle), Math.abs(right.relaxedSlipAngle));
      }
      // Blend Medium TC (level 2) from dry-asphalt exit tuning to full wet stability.
      const dryMedium = tcLevel === 2 ? 1 - smoothstep(0, 0.35, env.wetness) : 0;
      const latTargetDrop = 0.30 - 0.12 * dryMedium;
      const targetSlip = (tcLevel === 1 ? 0.125 : tcLevel === 2 ? 0.080 + 0.020 * dryMedium : 0.045)
        * (1 - latTargetDrop * smoothstep(0.03, 0.18, drivenAngle)) * (1 - 0.32 * env.wetness);
      // Reduce power progressively when a sliding driven axle is also
      // spinning. A lightly loaded inside tyre alone cannot trigger this cut.
      const lateral = smoothstep(0.055, 0.104, loadedAngle);
      const combinedCap = tcLevel === 1 ? 0.46 : tcLevel === 2 ? 0.75 - 0.25 * dryMedium : 0.88;
      const combined = lateral * smoothstep(0.018, 0.060, slip) * combinedCap;
      // Lead the torque response when wheelspin is rising. Limit the
      // prediction so unloading a tyre over a kerb cannot cut all drive.
      // Preserve straight-line launch slip while the tyres are unloaded laterally.
      const loaded = smoothstep(0.015, 0.060, loadedAngle) * smoothstep(7, 16, speedForward);
      const rising = loaded * clamp((slip - this.previousDriveSlip) * 0.018 / Math.max(dt, 1e-6), 0, 0.045);
      this.previousDriveSlip = slip;
      const slipGain = 10 + 4 * dryMedium;
      const cut = Math.max(combined, clamp((slip + rising - targetSlip) * slipGain, 0, 0.65));
      const releaseRate = tcLevel === 2 ? 9 + 11 * dryMedium : 9;
      const rate = cut > this.gtTractionCut ? 55 : releaseRate;
      this.gtTractionCut += (cut - this.gtTractionCut) * (1 - Math.exp(-rate * dt));
      // Meter torque back in as the outside tyre releases lateral load.
      // Lifts and TC cuts are immediate. Keep the driver's pedal unchanged.
      const rise = (tcLevel === 1 ? 12 : tcLevel === 2 ? 7 : 5) * (1 - 0.4 * env.wetness);
      const demand = throttleCmd * (1 - this.gtTractionCut);
      this.deliveredThrottle = loaded > 0
        ? Math.min(demand, Math.max(0.12, this.deliveredThrottle) + rise * dt / loaded) : demand;
    } else {
      this.gtTractionCut = this.previousDriveSlip = 0;
      this.deliveredThrottle = throttleCmd;
    }
    const torqueCut = gtTractionControl ? 1 - this.deliveredThrottle / throttleCmd : 0;

    // Differential input speed is power-conjugate to the axle torque split.
    const ptOut = stepPowertrain(this.powertrain, {
      // A crushed radiator inlet triggers protective engine derating.
      throttle: throttleCmd * (1 - .38 * smoothstep(.45, 1, this.damage.frontWing)),
      brake: brakeCmd,
      drivenWheelAvgOmega: 0.5 * ((1 - frontShare) * (this.wheelOmega[2] + this.wheelOmega[3])
        + frontShare * (this.wheelOmega[0] + this.wheelOmega[1])),
      frontDiffDeltaOmega: this.wheelOmega[1] - this.wheelOmega[0],
      wheelDiffDeltaOmega: this.wheelOmega[3] - this.wheelOmega[2],
      setup: this.setup,
      pitLimiterActive: this.pitLimiterActive,
      speedMs,
      dt,
      pitSpeedLimitMs: env.pitSpeedLimitMs,
      gridHold: inputs.gridHold,
      raceLaunch: inputs.raceLaunch,
      clutch,
      tractionControlCut: torqueCut,
    }, this.spec);

    // Accumulate rigid-body forces and torques in world space
    vec3Set(this.tmpForceWorld, 0, -totalMass * GRAVITY, 0);
    vec3Set(this.tmpTorqueWorld, 0, 0, 0);

    // Apply aerodynamic forces at front/rear axle positions in local frame, rotated to world
    // Front downforce at (0, 0, -frontAxleFromCgM), Rear downforce at (0, 0, +rearAxleFromCgM)
    vec3Set(this.tmpForceLocal, 0, -aero.downforceFrontN, 0);
    quatRotateVec3(this.tmpVecA, this.orientation, this.tmpForceLocal);
    this.tmpForceWorld.x += this.tmpVecA.x;
    this.tmpForceWorld.y += this.tmpVecA.y;
    this.tmpForceWorld.z += this.tmpVecA.z;
    vec3Set(this.tmpVecB, 0, 0, -this.spec.frontAxleFromCgM);
    quatRotateVec3(this.tmpVecC, this.orientation, this.tmpVecB);
    vec3Cross(this.tmpVecB, this.tmpVecC, this.tmpVecA);
    this.tmpTorqueWorld.x += this.tmpVecB.x;
    this.tmpTorqueWorld.y += this.tmpVecB.y;
    this.tmpTorqueWorld.z += this.tmpVecB.z;

    const airSpeed = Math.hypot(speedForward, this.tmpVelLocal.x);
    const dragPerSpeed = aero.dragN / Math.max(airSpeed, 0.01);
    vec3Set(this.tmpForceLocal, -this.tmpVelLocal.x * dragPerSpeed, -aero.downforceRearN, speedForward * dragPerSpeed);
    quatRotateVec3(this.tmpVecA, this.orientation, this.tmpForceLocal);
    this.tmpForceWorld.x += this.tmpVecA.x;
    this.tmpForceWorld.y += this.tmpVecA.y;
    this.tmpForceWorld.z += this.tmpVecA.z;
    vec3Set(this.tmpVecB, 0, 0.15, this.spec.rearAxleFromCgM);
    quatRotateVec3(this.tmpVecC, this.orientation, this.tmpVecB);
    vec3Cross(this.tmpVecB, this.tmpVecC, this.tmpVecA);
    this.tmpTorqueWorld.x += this.tmpVecB.x;
    this.tmpTorqueWorld.y += this.tmpVecB.y;
    this.tmpTorqueWorld.z += this.tmpVecB.z;

    // The floor and roof can bear load independently of the tyres during
    // bottoming or rollover. Normal reactions act only at penetrating corners.
    if (this.position.y - centerGround.groundY < this.restCgHeight - .025 || this.chassisUp.y < .98) {
      this.chassisContacts();
    }

    // Evaluate 4 wheels & tyres
    const frontBias = this.setup.brakeBias / 100;
    const brakeTorqueNm = brakeCmd * this.spec.maxBrakeTorqueNm;
    const wheelTelems = this.spareWheels;
    let absRelease = 0;
    const steerTangent = Math.tan(steerAngleRad);
    const ackermann = 0.75;

    for (let i = 0; i < 4; i++) {
      const mount = this.getCornerMountLocal(i);
      const radius = mount.isFront ? this.spec.tyreRadiusFrontM : this.spec.tyreRadiusRearM;
      const inertia = mount.isFront ? this.spec.wheelInertiaFront : this.spec.wheelInertiaRear;
      const normalForceN = susp[i].normalForceN;
      const sample = groundSamples[i];

      // Contact velocity in world space: v_point = v_cg + omega x r
      const contactOffset = this.contactOffsets[i];
      vec3Cross(this.tmpVecB, this.angularVelocity, contactOffset);
      const vWorldX = this.velocity.x + this.tmpVecB.x;
      const vWorldY = this.velocity.y + this.tmpVecB.y;
      const vWorldZ = this.velocity.z + this.tmpVecB.z;

      // Wheelbase and track width determine how much more the inside wheel turns.
      let wheelSteer = 0;
      if (mount.isFront) {
        const toeRad = this.setup.frontToe * DEG_TO_RAD * (mount.isLeft ? 1 : -1);
        wheelSteer = Math.atan2(steerTangent, 1 - ackermann * mount.x * steerTangent / wheelbase) + toeRad;
      } else {
        // Rear toe-in: left points slightly right (+), right points slightly left (-)
        wheelSteer = this.setup.rearToe * DEG_TO_RAD * (mount.isLeft ? 1 : -1);
      }
      // A bent link changes the wheel's alignment. Pit repairs restore it.
      wheelSteer += this.damage.suspension[i] ** 2 * 0.095 * (mount.isLeft ? -1 : 1);

      // Wheel local basis: forward = (sin(steer), 0, -cos(steer)), right = (cos(steer), 0, sin(steer))
      const sinS = Math.sin(wheelSteer);
      const cosS = Math.cos(wheelSteer);

      // Transform chassis-local wheel basis to world space and project onto ground surface plane
      vec3Set(this.tmpVecA, sinS, 0, -cosS);
      quatRotateVec3(this.tmpVecB, this.orientation, this.tmpVecA); // wheelFwdWorld
      const gNormal = sample.normal;

      // Project wheelFwdWorld onto surface normal plane
      const fwdDotN = vec3Dot(this.tmpVecB, gNormal);
      const wfX = this.tmpVecB.x - gNormal.x * fwdDotN;
      const wfY = this.tmpVecB.y - gNormal.y * fwdDotN;
      const wfZ = this.tmpVecB.z - gNormal.z * fwdDotN;
      const wfLen = Math.hypot(wfX, wfY, wfZ) || 1;
      const fwdX = wfX / wfLen, fwdY = wfY / wfLen, fwdZ = wfZ / wfLen;

      // wheelRightWorld = wheelFwdWorld x gNormal (check: (0,0,-1) x (0,1,0) = (1,0,0) -> +X right!)
      const wrX = fwdY * gNormal.z - fwdZ * gNormal.y;
      const wrY = fwdZ * gNormal.x - fwdX * gNormal.z;
      const wrZ = fwdX * gNormal.y - fwdY * gNormal.x;

      const vWheelLong = vWorldX * fwdX + vWorldY * fwdY + vWorldZ * fwdZ;
      const vWheelLat = vWorldX * wrX + vWorldY * wrY + vWorldZ * wrZ;

      // Body roll and road banking change the tread inclination relative to the road.
      const roadCamber = Math.asin(clamp(this.chassisUp.x * wrX + this.chassisUp.y * wrY + this.chassisUp.z * wrZ, -1, 1));
      const camberRad = (mount.isFront ? this.setup.frontCamber : this.setup.rearCamber) * DEG_TO_RAD
        - .12 * this.damage.suspension[i] ** 2
        + roadCamber * (mount.isLeft ? -1 : 1);
      const coldPsi = mount.isFront ? this.setup.frontTyrePressure : this.setup.rearTyrePressure;

      const tyre = this.tyreStates[i];
      let driveTorque = mount.isFront
        ? (mount.isLeft ? ptOut.frontLeftDriveTorqueNm : ptOut.frontRightDriveTorqueNm)
        : (mount.isLeft ? ptOut.leftDriveTorqueNm : ptOut.rightDriveTorqueNm);
      const driveDirection = ptOut.gear < 0 ? -1 : 1;
      if (ptOut.gear < 0 && tcLevel > 0 && driveTorque * driveDirection > 0) {
        const peakGripN = Math.max(1, tyre.effectiveMu * normalForceN);
        const lateralUse = clamp(Math.abs(this.telemetry.wheels[i].latForceN) / peakGripN, 0, 0.90);
        const longitudinalCapacity = peakGripN * Math.sqrt(1 - lateralUse ** 2);
        const level = tcLevel;
        const slipTarget = (level === 1 ? 0.085 : level === 2 ? 0.065 : 0.045) * (1 - 0.35 * env.wetness);
        const drivenSlip = tyre.longitudinalSlip * driveDirection;
        const spin = smoothstep(slipTarget, slipTarget + 0.095, drivenSlip);
        const axleSlip = Math.abs(vWheelLat) / Math.max(4, Math.abs(vWheelLong));
        const corneringReserve = 1 - (level === 3 ? 0.65 : 0.51)
          * smoothstep(level === 3 ? 0.06 : 0.085, 0.23, axleSlip)
          * smoothstep(slipTarget * 0.45, slipTarget + 0.07, drivenSlip);
        const allowance = (level === 3 ? 1.02 : 1.24 - 0.08 * level) * (1 - 0.62 * spin) * corneringReserve;
        driveTorque = driveDirection * Math.min(Math.abs(driveTorque), radius * longitudinalCapacity * allowance);
      }
      const tempFade = clamp(1 - Math.max(0, this.brakeTempC[i] - 900) / 700, 0.55, 1.0);
      const brakeShare = mount.isFront ? frontBias : 1 - frontBias;
      const wheelBrakeDemand = brakeTorqueNm * brakeShare * 0.5;
      const requestedBrakeTorque = wheelBrakeDemand * tempFade;
      let wheelBrakeTorque = requestedBrakeTorque;
      const brakeAbs = (this.assists.abs || brakeAssistLevel >= 2) && brakeCmd > 0 && Math.abs(vWheelLong) > 3;
      if (brakeAbs) {
        const peakGripN = Math.max(1, tyre.effectiveMu * normalForceN);
        const lateralUse = clamp(Math.abs(this.telemetry.wheels[i].latForceN) / peakGripN, 0, 0.90);
        // During trail braking, start releasing front ABS pressure as the
        // driver turns in, before the measured lateral force catches up.
        const turnDemand = manualGt && mount.isFront
          ? smoothstep(0.25, 0.8, Math.abs(steerNorm)) * smoothstep(10, 24, speedForward)
          : 0;
        const reserve = Math.min(0.94, lateralUse + turnDemand * 0.18 * (1 - smoothstep(0.25, 0.72, lateralUse)));
        const peakBrakeTorqueNm = radius * peakGripN * Math.sqrt(1 - reserve * reserve);
        const brakingSlip = -tyre.longitudinalSlip * Math.sign(vWheelLong);
        const slipTarget = 0.092 - 0.034 * lateralUse;
        const repelScale = clamp(1 - Math.max(0, brakingSlip - slipTarget) * 5.2, 0.22, 1);
        const totalBrakeLimit = peakBrakeTorqueNm * 1.05 * repelScale;
        const engineDrag = speedForward > 0 && ptOut.gear > 0 ? Math.max(0, -driveTorque) : 0;
        if (wheelBrakeTorque + engineDrag > totalBrakeLimit) {
          const allowedDrag = Math.min(engineDrag, totalBrakeLimit);
          wheelBrakeTorque = Math.min(wheelBrakeTorque, totalBrakeLimit - allowedDrag);
          if (requestedBrakeTorque > 40) {
            absRelease = Math.max(absRelease, 1 - wheelBrakeTorque / requestedBrakeTorque);
          }
        }
      }

      // Dry brake friction opposes the predicted rotation and can hold zero.
      const freeOmega = this.wheelOmega[i] + driveTorque * dt / inertia;
      const brakeDelta = wheelBrakeTorque * dt / inertia;

      const waterDepthMm = waterFilmMm(sample, env.wetness);
      const tyreOut = evaluateTyre(tyre, {
        normalLoadN: normalForceN,
        wheelLinearVelLong: vWheelLong,
        wheelLinearVelLat: vWheelLat,
        wheelAngularVel: freeOmega,
        brakeDelta,
        wheelInertia: inertia,
        contactPatchScale: mount.isFront ? 1 : this.spec.rearContactPatchScale,
        tyreRadiusM: radius,
        camberRad,
        isLeftWheel: mount.isLeft,
        compound: this.setup.tyreCompound,
        surface: sample.surface,
        wetness: env.wetness,
        waterDepthMm,
        airTempC: env.airTempC,
        roadTempC: env.roadTempC,
        brakeTempC: this.brakeTempC[i],
        trackRubbering: sample.trackRubbering,
        targetColdPressurePsi: coldPsi,
        dt,
      });

      const brakePowerW = Math.abs(wheelBrakeTorque * this.wheelOmega[i]);
      const brakeHeatRate = brakePowerW * 0.00055;
      const brakeCoolRate = (this.brakeTempC[i] - 35) * (0.04 + 0.004 * speedMs);
      this.brakeTempC[i] = clamp(this.brakeTempC[i] + (brakeHeatRate - brakeCoolRate) * dt, 35, 1250);

      const drivenOmega = freeOmega - tyreOut.longForceN * radius * dt / inertia;
      this.wheelOmega[i] = Math.sign(drivenOmega) * Math.max(0, Math.abs(drivenOmega) - brakeDelta);

      const isLocked =
        brakeCmd > 0.15 &&
        susp[i].grounded &&
        Math.abs(vWheelLong) > 6 &&
        Math.abs(this.wheelOmega[i] * radius) < Math.abs(vWheelLong) * 0.25;

      // Total wheel force applied to chassis in world space:
      // Normal force along surface normal + Longitudinal & Lateral tyre forces + Rolling drag
      const totalLongForce = tyreOut.longForceN + tyreOut.rollingResistanceN;
      const fx = gNormal.x * normalForceN + fwdX * totalLongForce + wrX * tyreOut.latForceN;
      const fy = gNormal.y * normalForceN + fwdY * totalLongForce + wrY * tyreOut.latForceN;
      const fz = gNormal.z * normalForceN + fwdZ * totalLongForce + wrZ * tyreOut.latForceN;

      this.tmpForceWorld.x += fx;
      this.tmpForceWorld.y += fy;
      this.tmpForceWorld.z += fz;

      // Torque tau = rWorld x F_wheel
      vec3Set(this.tmpVecA, fx, fy, fz);
      vec3Cross(this.tmpVecB, contactOffset, this.tmpVecA);
      this.tmpTorqueWorld.x += this.tmpVecB.x;
      this.tmpTorqueWorld.y += this.tmpVecB.y;
      this.tmpTorqueWorld.z += this.tmpVecB.z;

      const outWheel = wheelTelems[i];
      outWheel.id = WHEEL_IDS[i];
      outWheel.normalLoadN = normalForceN;
      outWheel.effectiveMu = tyreOut.effectiveMu;
      outWheel.waterDepthMm = waterDepthMm;
      outWheel.aligningTorqueNm = tyreOut.aligningTorqueNm;
      outWheel.longForceN = tyreOut.longForceN;
      outWheel.latForceN = tyreOut.latForceN;
      outWheel.slipRatio = tyreOut.slipRatio;
      outWheel.slipAngleRad = tyreOut.slipAngleRad;
      outWheel.contactSlipRad = -Math.atan2(vWheelLat, Math.hypot(vWheelLong, .5));
      outWheel.contactLongMs = vWheelLong;
      outWheel.contactLatMs = vWheelLat;
      outWheel.kerbSpacingM = sample.kerbSpacingM;
      outWheel.kerbImpulse = susp[i].grounded ? Math.max(
        (this.telemetry.wheels[i].kerbImpulse ?? 0) * Math.exp(-dt * 25),
        sample.surface === 'kerb' ? Math.min(1, Math.abs(this.reliefSpeed[i]) / GT_RESPONSE.reliefLimitMs) : 0,
      ) : 0;
      outWheel.steerAngleRad = wheelSteer;
      outWheel.angularVelocity = this.wheelOmega[i];
      outWheel.wheelSpeedMs = this.wheelOmega[i] * radius;
      // For sound and rumble use tread motion after the wheel reaction.
      // Heat/wear retain the calibrated predictor in evaluateTyre.
      outWheel.slipPowerW = Math.max(0, tyreOut.longForceN * (this.wheelOmega[i] * radius - vWheelLong))
        + Math.max(0, -tyreOut.latForceN * vWheelLat);
      outWheel.brakePowerW = brakePowerW;
      outWheel.suspensionCompression = susp[i].compressionM;
      outWheel.suspensionVelocity = susp[i].compressionVelMs;
      outWheel.rideHeightM = susp[i].rideHeightM;
      outWheel.surfaceTempC = this.tyreStates[i].surfaceTempC;
      outWheel.coreTempC = this.tyreStates[i].coreTempC;
      outWheel.pressurePsi = this.tyreStates[i].pressurePsi;
      outWheel.wear = this.tyreStates[i].wear;
      outWheel.flatSpot = this.tyreStates[i].flatSpot;
      outWheel.brakeTempC = this.brakeTempC[i];
      outWheel.surface = sample.surface;
      outWheel.isLocked = isLocked;
      outWheel.grounded = susp[i].grounded;
    }

    // Rigid-body linear integration (semi-implicit Euler)
    const invMass = 1 / totalMass;
    const axWorld = this.tmpForceWorld.x * invMass;
    const ayWorld = this.tmpForceWorld.y * invMass;
    const azWorld = this.tmpForceWorld.z * invMass;

    this.velocity.x += axWorld * dt;
    this.velocity.y += ayWorld * dt;
    this.velocity.z += azWorld * dt;

    const previousX = this.position.x;
    const previousZ = this.position.z;
    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    this.position.z += this.velocity.z * dt;

    quatRotateVec3(this.tmpVecA, this.orientation, vec3Set(this.tmpVecB, 0, 0, -1));
    const contact = centerGround.findBarrierContact
      ? centerGround.findBarrierContact(this.position, this.tmpVecA, previousX, previousZ, this.collisionShape, this.orientation)
      : centerGround.barrierPenetrationM > 0 ? {
        depth: centerGround.barrierPenetrationM,
        nx: centerGround.barrierNormalX,
        nz: centerGround.barrierNormalZ,
        x: this.position.x,
        y: this.position.y,
        z: this.position.z,
        regionA: 'frontWing' as const,
      } : null;
    if (contact) resolveContact(this, contact);

    // Rigid-body rotational integration in chassis local inertia frame
    quatInvRotateVec3(this.tmpTorqueLocal, this.orientation, this.tmpTorqueWorld);
    quatInvRotateVec3(this.tmpVecA, this.orientation, this.angularVelocity); // omegaLocal

    // Euler's rigid-body equations couple pitch, yaw and roll whenever the
    // car rotates about more than one principal axis, such as over a kerb.
    // Chassis coordinates are +X right, +Y up, -Z forward.
    const { inertiaPitch, inertiaYaw, inertiaRoll } = this.spec;
    const { x: pitchRate, y: yawRate, z: rollRate } = this.tmpVecA;
    const alphaLocalX = (this.tmpTorqueLocal.x + (inertiaYaw - inertiaRoll) * yawRate * rollRate) / inertiaPitch;
    const alphaLocalY = (this.tmpTorqueLocal.y + (inertiaRoll - inertiaPitch) * rollRate * pitchRate) / inertiaYaw;
    const alphaLocalZ = (this.tmpTorqueLocal.z + (inertiaPitch - inertiaYaw) * pitchRate * yawRate) / inertiaRoll;

    this.tmpVecA.x += alphaLocalX * dt;
    this.tmpVecA.y += alphaLocalY * dt;
    this.tmpVecA.z += alphaLocalZ * dt;

    quatRotateVec3(this.angularVelocity, this.orientation, this.tmpVecA);
    quatIntegrateWorld(this.orientation, this.angularVelocity, dt);

    // Compute local G-forces (proper acceleration excluding gravity, or kinematic local accel)
    vec3Set(this.tmpVecA, axWorld, ayWorld + GRAVITY, azWorld);
    quatInvRotateVec3(this.tmpVecB, this.orientation, this.tmpVecA);
    const gFilter = clamp(dt * 28, 0, 1);
    this.lastAccelLocal.x += (this.tmpVecB.x - this.lastAccelLocal.x) * gFilter;
    this.lastAccelLocal.y += (this.tmpVecB.y - this.lastAccelLocal.y) * gFilter;
    this.lastAccelLocal.z += (this.tmpVecB.z - this.lastAccelLocal.z) * gFilter;

    // Populate telemetry from real simulation state
    const t = this.telemetry;
    if (t.impact && this.simTime - t.impact.time > 0.25) t.impact = undefined;
    vec3Copy(t.position, this.position);
    vec3Copy(t.velocity, this.velocity);
    vec3Copy(t.angularVelocity, this.angularVelocity);
    Object.assign(t.orientation, this.orientation);
    t.speedMs = vec3Len(this.velocity);
    t.speedKmh = t.speedMs * 3.6;
    t.rpm = ptOut.rpm;
    t.gear = ptOut.gear;
    t.throttle = throttleCmd;
    t.brake = brakeCmd;
    t.steerInput = steerNorm;
    t.steerAngleRad = steerAngleRad;
    t.requestedSteerRad = requestedSteerRad;
    t.assistSteerRad = manualGt ? targetSteerAngle - (requestedSteerRad + rackDeflection) : 0;
    t.clutch = this.powertrain.clutchEngagement;
    // Long G: positive under acceleration (-Z forward -> -accelLocal.z / g), negative under braking
    t.longG = -this.lastAccelLocal.z / GRAVITY;
    // Lat G: positive when accelerating right (+X) or cornering left
    t.latG = this.lastAccelLocal.x / GRAVITY;
    t.vertG = this.lastAccelLocal.y / GRAVITY;
    t.downforceFrontN = aero.downforceFrontN;
    t.downforceRearN = aero.downforceRearN;
    t.dragN = aero.dragN;
    t.rideHeightFrontMm = frontRhM * 1000;
    t.rideHeightRearMm = rearRhM * 1000;
    t.bottomingOut = anyBottoming;
    t.fuelKg = this.powertrain.fuelKg;
    t.totalMassKg = totalMass;
    t.engineTorqueNm = ptOut.engineTorqueNm;
    t.enginePowerKw = ptOut.enginePowerKw;
    t.combustionThrottle = ptOut.combustionThrottle;
    t.ignitionFraction = ptOut.ignitionFraction;
    t.tractionControlCut = torqueCut;
    t.absRelease = absRelease;
    t.slipstreamGain = env.slipstreamFactor;
    t.pitLimiterActive = this.pitLimiterActive;
    this.spareWheels = t.wheels;
    t.wheels = wheelTelems;
    this.syncDamage();
    t.trackS = this.trackS;
    t.trackOffset = this.trackOffset;
    t.onTrack = this.onTrack;
  }

  public syncCollisionTelemetry(): void {
    const t = this.telemetry;
    vec3Copy(t.position, this.position);
    vec3Copy(t.velocity, this.velocity);
    vec3Copy(t.angularVelocity, this.angularVelocity);
    t.speedMs = vec3Len(this.velocity);
    t.speedKmh = t.speedMs * 3.6;
    this.syncDamage();
  }

  private syncDamage(): void {
    const t = this.telemetry;
    t.damage.frontWing = this.damage.frontWing;
    t.damage.rearWing = this.damage.rearWing;
    for (let i = 0; i < 6; i++) t.damage.panels[i] = this.damage.panels[i];
    t.damage.floor = this.damage.floor;
    for (let i = 0; i < 4; i++) t.damage.suspension[i] = this.damage.suspension[i];
  }

  private createEmptyTelemetry(): VehicleTelemetry {
    const emptyWheel = (id: 'FL' | 'FR' | 'RL' | 'RR'): WheelTelemetry => ({
      id,
      normalLoadN: 0,
      effectiveMu: 0,
      waterDepthMm: 0,
      longForceN: 0,
      latForceN: 0,
      slipRatio: 0,
      slipAngleRad: 0,
      steerAngleRad: 0,
      angularVelocity: 0,
      wheelSpeedMs: 0,
      suspensionCompression: 0.026,
      suspensionVelocity: 0,
      rideHeightM: 0.03,
      surfaceTempC: 68,
      coreTempC: 65,
      pressurePsi: 22,
      wear: 0,
      flatSpot: 0,
      brakeTempC: 280,
      surface: 'asphalt',
      isLocked: false,
      grounded: true,
    });
    return {
      time: 0,
      position: vec3(),
      velocity: vec3(),
      angularVelocity: vec3(),
      orientation: quatIdentity(),
      speedMs: 0,
      speedKmh: 0,
      rpm: this.spec.idleRpm,
      gear: 1,
      throttle: 0,
      brake: 0,
      steerInput: 0,
      steerAngleRad: 0,
      clutch: 1,
      longG: 0,
      latG: 0,
      vertG: 1,
      downforceFrontN: 0,
      downforceRearN: 0,
      dragN: 0,
      rideHeightFrontMm: this.setup.frontRideHeight,
      rideHeightRearMm: this.setup.rearRideHeight,
      bottomingOut: false,
      fuelKg: this.setup.fuelLoadKg,
      totalMassKg: this.spec.dryMassKg + this.setup.fuelLoadKg,
      engineTorqueNm: 0,
      enginePowerKw: 0,
      slipstreamGain: 0,
      pitLimiterActive: false,
      wheels: [emptyWheel('FL'), emptyWheel('FR'), emptyWheel('RL'), emptyWheel('RR')],
      damage: {
        panels: [0, 0, 0, 0, 0, 0],
        frontWing: 0,
        rearWing: 0,
        floor: 0,
        suspension: [0, 0, 0, 0],
      },
      trackS: 0,
      trackOffset: 0,
      onTrack: true,
    };
  }
}
