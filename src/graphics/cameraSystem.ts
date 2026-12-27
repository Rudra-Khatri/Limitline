import { gtContactPressure } from '../physics/contactMetrics';
import { GT_RESPONSE as tune } from '../physics/gtResponse';
import * as THREE from 'three';
import { DEFAULT_GT_FOV } from './graphicsSettings';
import { clamp, smoothstep } from '../core/math';
import type { CameraMode, VehicleTelemetry } from '../core/types';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';
import type { TrackSpline } from '../track/trackSpline';
import { isChaseView, isDrivingView, NEUTRAL, readProfiles, type CameraProfiles, type AdjustableView } from './cameraProfiles';

export const CAMERA_ORDER: CameraMode[] = [
  'chase',
  'chase-far',
  'hood',
  'cockpit',
  'bumper',
];

export const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase Near',
  'chase-far': 'Chase Far',
  hood: 'Hood',
  cockpit: 'Cockpit',
  bumper: 'Bumper',
  tcam: 'T-Cam',
  nose: 'Nose Cam',
  trackside: 'TV Trackside',
  free: 'Free Orbit',
};

interface ChasePreset {
  distance: number;      // m behind car centre of mass
  height: number;        // m above road datum
  lookAhead: number;     // m ahead of car centre of mass
  lookHeight: number;    // m above road datum
  baseFov: number;       // base vertical FOV (deg)
  fovBoost: number;      // max speed FOV scaling (deg)
  viewShift: number;     // vertical optical centre shift (landscape)
  yawBias: number;       // slip-angle orbit bias
  maxOrbitRad: number;   // max yaw lag angle behind heading (rad)
  yawInertiaScale: number;
  yawOmega: number;
  boomOmega: number;
  lateralSway: number;
  surgeAccelM: number;
  surgeBrakeM: number;
}

interface OnboardMount {
  position: [number, number, number]; // relative to car CG
  pitch: number;                      // radians
  baseFov: number;                    // vertical FOV (deg)
  impactScale: number;
  headSwayScale: number;              // 0 = completely rigid
  apexScale: number;                  // 0 = straight ahead along heading
  rigidPitch: boolean;                // true = zero spring lag on pitch
}

type OnboardMode = 'hood' | 'cockpit' | 'bumper';
type GtMounts = Record<OnboardMode, OnboardMount>;

// Vehicle pose uses the centre of gravity, 43 cm above the road on the GT-R.
const CHASE_DATUM = 0.43;

const CHASE_PRESETS: Record<'chase' | 'chase-far', ChasePreset> = {
  chase: {
    distance: 6.0,
    height: 2.05,
    lookAhead: 18.0,
    lookHeight: 1.15,
    baseFov: 48,
    fovBoost: 4,
    viewShift: 0.21,
    yawBias: 0.16,
    maxOrbitRad: 0.028,
    yawInertiaScale: 0.09,
    yawOmega: 34,
    boomOmega: 34,
    lateralSway: 0.024,
    surgeAccelM: 0.10,
    surgeBrakeM: 0.06,
  },
  'chase-far': {
    distance: 7.2,
    height: 2.55,
    lookAhead: 20.0,
    lookHeight: 1.10,
    baseFov: 50,
    fovBoost: 3,
    viewShift: 0.14,
    yawBias: 0.12,
    maxOrbitRad: 0.024,
    yawInertiaScale: 0.07,
    yawOmega: 32,
    boomOmega: 32,
    lateralSway: 0.020,
    surgeAccelM: 0.08,
    surgeBrakeM: 0.05,
  },
};

const GT_R_MOUNTS: GtMounts = {
  hood: {
    position: [0, 1.20 - CHASE_DATUM, -0.35],
    pitch: -0.035,
    baseFov: 45,
    impactScale: 0,
    headSwayScale: 0,
    apexScale: 0,
    rigidPitch: true,
  },
  cockpit: {
    position: [0.37, 0.635, 0.36],
    pitch: -0.055,
    baseFov: 42,
    impactScale: 0.35,
    headSwayScale: 0.85,
    apexScale: 0,
    rigidPitch: false,
  },
  bumper: {
    position: [0, 0.58 - CHASE_DATUM, -2.20],
    pitch: -0.015,
    baseFov: 50,
    impactScale: 0.08,
    headSwayScale: 0,
    apexScale: 0,
    rigidPitch: true,
  },
};

export function getCameraLabel(mode: CameraMode): string {
  return CAMERA_LABELS[mode];
}

export const ONBOARD_NEAR = 0.15;

const GT_TILT_SCALE = 0.2275;
const GT_CHASE_LONG_OMEGA = 24;
const tmpPos = new THREE.Vector3();
const tmpTarget = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpFwd = new THREE.Vector3();
const flatFwd = new THREE.Vector3();
const desiredChaseOffset = new THREE.Vector3();

const WORLD_UP = new THREE.Vector3(0, 1, 0);

// Exact critically damped response to a constant target over one render interval.
export class Spring {
  value = 0;
  private velocity = 0;

  step(target: number, omega: number, dt: number, reset = false, initial = 0): number {
    if (reset) {
      this.velocity = 0;
      this.value = initial;
      return initial;
    }
    if (!(dt > 0) || !Number.isFinite(dt)) return this.value;
    const offset = this.value - target;
    const impulse = this.velocity + omega * offset;
    const decay = Math.exp(-omega * dt);
    this.velocity = (this.velocity - omega * impulse * dt) * decay;
    this.value = target + (offset + impulse * dt) * decay;
    return this.value;
  }
}

export class CameraSystem {
  public profiles: CameraProfiles = {};
  public mode: CameraMode;
  public baseFov: number;
  public customFov = false;
  public shakeScale = 0.85;
  public lookDirection: 'center' | 'left' | 'right' | 'back' = 'center';

  private readonly chaseOffset = new THREE.Vector3();
  private readonly chaseLook = new THREE.Vector3();
  private readonly chaseHeading = new THREE.Vector3();
  private readonly chaseSpringVelocity = new THREE.Vector3();
  private readonly previousAnchor = new THREE.Vector3();
  private readonly anchorStep = new THREE.Vector3();
  private readonly springOffset = new THREE.Vector3();
  private chaseAnchorY = 0;
  private chaseGrade = 0;
  private readonly roll = new Spring();
  private readonly pitch = new Spring();
  private readonly yaw = new Spring();
  private readonly lens = new Spring();
  private readonly pressure = { lateral: 0, braking: 0, total: 0 };
  private projectionDirty = false;
  private pendingHit = 0;
  private trauma = 0;
  private snapNextUpdate = true;

  private readonly impactOffset = new THREE.Vector3();
  private readonly lateral = new Spring();
  private readonly longitudinal = new Spring();
  private readonly heave = new Spring();
  // Angular displacement of the chase arm relative to the current heading.
  private readonly gtOrbit = new Spring();
  private readonly motion = new THREE.Vector3();
  private onboardPitch = 0;
  private lookAngle = 0;

  private readonly mounts: GtMounts;

  public readonly order: CameraMode[] = CAMERA_ORDER;
  public readonly defaultMode: CameraMode = 'chase';

  constructor(
    private readonly vehicle?: VehiclePhysicalSpec['id'],
    cockpitEye?: [number, number, number],
    private readonly bumperFrontZ?: number,
  ) {
    this.baseFov = DEFAULT_GT_FOV;
    const baseCockpit = !vehicle || vehicle === 'gt-r'
      ? GT_R_MOUNTS.cockpit
      : { ...GT_R_MOUNTS.cockpit, position: [-0.34, 0.61, vehicle === 'veloce-gt' ? -0.11 : 0.21] as [number, number, number] };
    const bumperZ = bumperFrontZ !== undefined ? -Math.max(2.20, bumperFrontZ) : GT_R_MOUNTS.bumper.position[2];
    this.mounts = {
      hood: GT_R_MOUNTS.hood,
      cockpit: cockpitEye ? { ...baseCockpit, position: cockpitEye } : baseCockpit,
      bumper: { ...GT_R_MOUNTS.bumper, position: [0, GT_R_MOUNTS.bumper.position[1], bumperZ] },
    };
    this.mode = this.defaultMode;
  }

  // The editor and reset use the same neutral offsets relative to each preset mount.
  public defaultOffsets(_view: AdjustableView) {
    return NEUTRAL;
  }

  // Isolate edits from the live boom springs, temporary looks and saved settings.
  public createPreview(): CameraSystem {
    const preview = new CameraSystem(this.vehicle, this.mounts.cockpit.position, this.bumperFrontZ);
    preview.baseFov = this.baseFov;
    preview.customFov = this.customFov;
    preview.shakeScale = 0;
    preview.profiles = readProfiles(this.profiles, this.order);
    preview.setMode(this.order.includes(this.mode) ? this.mode : this.defaultMode);
    return preview;
  }

  public cycleMode(): CameraMode {
    const idx = this.order.indexOf(this.mode);
    this.setMode(this.order[(idx + 1) % this.order.length]);
    return this.mode;
  }

  public setMode(mode: CameraMode): void {
    this.mode = this.order.includes(mode) ? mode : this.defaultMode;
    this.lookAngle = 0;
    this.snapNextUpdate = true;
    this.pendingHit = 0;
  }

  // Capture even a one-tick compression between rendered frames.
  public sampleRoad(car: VehicleTelemetry): void {
    if (car.speedMs < 1 || !this.shakeScale || !isDrivingView(this.mode)) return;
    let hit = 0;
    for (let i = 0; i < car.wheels.length; i++) {
      const w = car.wheels[i];
      if (!w.grounded) continue;
      const surface = w.surface;
      const rumble = surface === 'grass' || surface === 'dirt' || surface === 'gravel';
      hit = Math.max(hit, rumble ? 0.48 : 0, surface === 'kerb' ? Math.max(0.32, w.kerbImpulse ?? 0) : 0,
        smoothstep(1.2, 3.2, w.suspensionVelocity));
    }
    this.pendingHit = Math.max(this.pendingHit, hit * smoothstep(1, 12, car.speedMs));
  }

  public update(
    camera: THREE.PerspectiveCamera,
    telemetry: VehicleTelemetry,
    track: TrackSpline,
    dt: number
  ): void {
    const activeMode = this.order.includes(this.mode) ? this.mode : this.defaultMode;
    const chasePreset = isChaseView(activeMode) ? CHASE_PRESETS[activeMode] : undefined;
    const near = chasePreset ? 0.32 : ONBOARD_NEAR;
    this.projectionDirty = camera.near !== near;
    camera.near = near;
    // Shift the optical centre up on chase views so the rear bumper clears the bottom HUD
    // while keeping the forward sightline cleanly over the rear wing.
    const shift = chasePreset ? chasePreset.viewShift * smoothstep(0.5, 0.95, camera.aspect) : 0;
    if (shift && (!camera.view?.enabled || camera.view.offsetY !== shift || camera.view.fullWidth !== camera.aspect)) {
      camera.setViewOffset(camera.aspect, 1, 0, shift, camera.aspect, 1);
    } else if (!shift && camera.view?.enabled && camera.view.fullHeight === 1) {
      camera.clearViewOffset();
    }

    tmpQuat.set(
      telemetry.orientation.x,
      telemetry.orientation.y,
      telemetry.orientation.z,
      telemetry.orientation.w
    );
    const carPos = tmpPos.set(telemetry.position.x, telemetry.position.y, telemetry.position.z);
    tmpFwd.set(0, 0, -1).applyQuaternion(tmpQuat);
    const heading = flatFwd.set(tmpFwd.x, 0, tmpFwd.z);
    if (heading.lengthSq() < 0.001) heading.set(0, 0, -1);
    heading.normalize();

    // Smooth look left/right/back
    const targetLookAngle =
      this.lookDirection === 'left'
        ? Math.PI * 0.45
        : this.lookDirection === 'right'
        ? -Math.PI * 0.45
        : this.lookDirection === 'back'
        ? Math.PI
        : 0;
    this.lookAngle += (targetLookAngle - this.lookAngle) * (this.snapNextUpdate ? 1 : 1 - Math.exp(-dt * 16));

    const speedFade = clamp(telemetry.speedMs / 84, 0, 1);
    const delta = this.anchorStep.copy(carPos).sub(this.previousAnchor);
    if (delta.lengthSq() > (12 + telemetry.speedMs * dt * 2) ** 2) this.snapNextUpdate = true;
    this.previousAnchor.copy(carPos);

    if (chasePreset) {
      this.updateMotion(telemetry, heading, chasePreset, dt);
      this.updateChase(camera, telemetry, track, carPos, heading, speedFade, chasePreset, activeMode as 'chase' | 'chase-far', dt);
      return;
    }

    const onboardMode = activeMode as OnboardMode;
    const mount = this.mounts[onboardMode];
    this.updateOnboardMotion(telemetry, mount, dt);

    const trim = this.profiles[onboardMode];
    camera.position.set(mount.position[0], mount.position[1], mount.position[2]);
    if (trim) {
      camera.position.x += trim.side * 0.01;
      camera.position.y += trim.height * 0.01;
      camera.position.z += trim.distance * 0.01;
    }
    if (mount.headSwayScale > 0) {
      camera.position.addScaledVector(this.motion, mount.headSwayScale);
    }
    camera.position.applyQuaternion(tmpQuat).add(carPos);
    if (mount.impactScale > 0) {
      camera.position.addScaledVector(this.impactOffset, mount.impactScale);
    }

    // Horizon-locked roll across all onboard views; Hood and Bumper track pitch rigidly.
    const chassisPitch = Math.asin(clamp(tmpFwd.y, -1, 1));
    if (mount.rigidPitch || this.snapNextUpdate) {
      this.onboardPitch = chassisPitch;
    } else {
      this.onboardPitch += (chassisPitch - this.onboardPitch) * (1 - Math.exp(-dt * 7));
    }
    const yaw = this.lookAngle - THREE.MathUtils.degToRad(trim?.yaw ?? 0);
    const aim = tmpTarget.copy(heading).applyAxisAngle(WORLD_UP, yaw);
    aim.y = Math.tan(clamp(
      Math.atan(mount.pitch) + this.onboardPitch * Math.cos(yaw) + THREE.MathUtils.degToRad(trim?.pitch ?? 0),
      -1.48,
      1.48,
    ));
    camera.up.copy(WORLD_UP);
    camera.lookAt(aim.add(camera.position));
    this.updateDrivingFov(camera, mount.baseFov, 0, speedFade, trim?.fov, dt);
  }

  private updateMotion(car: VehicleTelemetry, heading: THREE.Vector3, preset: ChasePreset, dt: number): void {
    const reset = this.snapNextUpdate || this.shakeScale === 0;
    const forward = heading.x * car.velocity.x + heading.z * car.velocity.z;
    const side = -heading.z * car.velocity.x + heading.x * car.velocity.z;
    const slip = Math.atan2(side, Math.max(1, forward));
    const moving = smoothstep(1, 9, car.speedMs) * this.shakeScale;
    const drift = smoothstep(0.06, 0.24, Math.abs(slip));

    if (reset) {
      this.chaseHeading.copy(heading);
    }
    const turn = Math.atan2(
      heading.x * this.chaseHeading.z - heading.z * this.chaseHeading.x,
      heading.dot(this.chaseHeading),
    );
    this.chaseHeading.copy(heading);
    const strength = this.lookDirection === 'center' ? moving : 0;
    const tracking = smoothstep(2, 12, forward);
    const load = clamp(-Math.sign(turn) * car.latG, 0, 2);
    this.gtOrbit.value -= turn * tune.cameraInertia * (preset.yawInertiaScale + load * 0.03) * strength;
    const slide = clamp(
      -slip * drift * preset.yawBias * strength * tracking,
      -preset.maxOrbitRad,
      preset.maxOrbitRad,
    );
    const orbit = this.gtOrbit.step(slide, preset.yawOmega, dt, reset);
    heading.applyAxisAngle(WORLD_UP, this.lookAngle + clamp(orbit, -preset.maxOrbitRad, preset.maxOrbitRad));

    const pressure = gtContactPressure(car, this.pressure);
    this.lateral.step(clamp(-preset.lateralSway * pressure.lateral * strength, -0.03, 0.03), tune.cameraLateral, dt, reset);
    const surgeGain = car.longG >= 0 ? preset.surgeAccelM : preset.surgeBrakeM;
    this.longitudinal.step((surgeGain * Math.tanh(car.longG * 1.2) - 0.025 * pressure.braking) * strength, GT_CHASE_LONG_OMEGA, dt, reset);

    this.updateTrauma(car, dt, reset);
  }

  private updateOnboardMotion(car: VehicleTelemetry, mount: OnboardMount, dt: number): void {
    const reset = this.snapNextUpdate || this.shakeScale === 0 || mount.headSwayScale === 0;
    const moving = smoothstep(1, 9, car.speedMs) * this.shakeScale;
    if (mount.headSwayScale > 0) {
      // Subtle G-force head sway only (local +X right, +Z aft).
      const x = this.lateral.step(-0.022 * clamp(car.latG, -2, 2) * moving, 19, dt, reset);
      const z = this.longitudinal.step(0.032 * clamp(car.longG, -2, 1.5) * moving, 21, dt, reset);
      const y = this.heave.step(-0.008 * clamp(car.vertG - 1, -1.5, 2) * moving, 32, dt, reset);
      this.motion.set(x, y + Math.min(0, z) * 0.25, z);
    } else {
      this.motion.set(0, 0, 0);
    }
    this.updateTrauma(car, dt, this.snapNextUpdate || this.shakeScale === 0 || mount.impactScale === 0);
  }

  private updateTrauma(car: VehicleTelemetry, dt: number, reset: boolean): void {
    this.trauma = reset ? 0 : Math.max(this.pendingHit, this.trauma * Math.exp(-26 * dt));
    this.pendingHit = 0;
    const amplitude = this.trauma > 0.001 ? this.trauma * this.shakeScale : 0;
    this.impactOffset.set(0, amplitude * (0.012 * Math.sin(107 * car.time) + 0.005 * Math.sin(163 * car.time)), 0);
  }

  private updateChase(
    camera: THREE.PerspectiveCamera,
    telemetry: VehicleTelemetry,
    track: TrackSpline,
    carPos: THREE.Vector3,
    heading: THREE.Vector3,
    speed: number,
    preset: ChasePreset,
    mode: 'chase' | 'chase-far',
    dt: number,
  ): void {
    const anchorStep = this.anchorStep;
    const snap = this.snapNextUpdate;
    const boom = heading;
    const tangent = track.getSampleAtS(telemetry.trackS).tangent;
    const horizontal = Math.sqrt(tangent.x * tangent.x + tangent.z * tangent.z) || 1;
    const targetGrade = clamp(tangent.y * (boom.x * tangent.x + boom.z * tangent.z) / horizontal, -0.32, 0.32);
    const heightBlend = 1 - Math.exp(-dt * tune.cameraVertical);
    this.chaseGrade += (targetGrade - this.chaseGrade) * (snap ? 1 : heightBlend);
    const grade = this.chaseGrade;
    const portrait = clamp((0.85 - camera.aspect) / 0.45, 0, 1);
    const distance = preset.distance + 4.25 * portrait;
    const desired = desiredChaseOffset.set(0, preset.height - CHASE_DATUM + 0.22 * portrait, distance);
    const trim = this.profiles[mode] ?? NEUTRAL;
    desired.z += trim.distance * 0.01;
    desired.x += trim.side * 0.01;
    desired.y += trim.height * 0.01;

    if (snap) {
      this.chaseAnchorY = carPos.y;
      this.chaseOffset.copy(desired);
      this.chaseSpringVelocity.set(0, 0, 0);
    } else {
      // Follow circuit grade immediately and filter short suspension bounce.
      const rise = (anchorStep.x * tangent.x + anchorStep.z * tangent.z) * tangent.y / horizontal ** 2;
      const predictedY = this.chaseAnchorY + rise;
      this.chaseAnchorY = carPos.y + clamp((predictedY - carPos.y) * (1 - heightBlend), -0.35, 0.35);
      const omega = preset.boomOmega;
      const decay = Math.exp(-omega * dt);
      const offset = this.springOffset.copy(this.chaseOffset).sub(desired);
      const impulse = tmpTarget.copy(this.chaseSpringVelocity).addScaledVector(offset, omega);
      this.chaseSpringVelocity.addScaledVector(impulse, -omega * dt).multiplyScalar(decay);
      this.chaseOffset.copy(desired).addScaledVector(offset.addScaledVector(impulse, dt), decay);
    }

    camera.position.set(carPos.x, this.chaseAnchorY, carPos.z).addScaledVector(this.impactOffset, 0.45);
    camera.position.addScaledVector(boom, -this.chaseOffset.z);
    camera.position.x -= boom.z * this.chaseOffset.x;
    camera.position.z += boom.x * this.chaseOffset.x;
    camera.position.y += this.chaseOffset.y - grade * this.chaseOffset.z;

    this.chaseLook.set(carPos.x, this.chaseAnchorY, carPos.z).addScaledVector(boom, preset.lookAhead);
    camera.up.copy(WORLD_UP);
    // Match road slope at both ends of the viewing axis while looking cleanly over the rear wing.
    this.chaseLook.y += preset.lookHeight - CHASE_DATUM + grade * preset.lookAhead;

    const surge = clamp(this.longitudinal.value, -0.09, 0.11) * (1 - 0.32 * portrait);
    const sway = this.lateral.value * (1 - 0.5 * portrait);
    camera.position.x -= boom.z * sway;
    camera.position.z += boom.x * sway;
    this.chaseLook.x -= boom.z * sway;
    this.chaseLook.z += boom.x * sway;
    camera.position.addScaledVector(boom, -surge);
    camera.position.y += surge * (0.32 - grade);
    this.chaseLook.y += surge * 0.42;

    camera.lookAt(this.chaseLook);
    camera.rotateOnWorldAxis(WORLD_UP, -clamp(this.gtOrbit.value, -0.02, 0.02) * 0.65);
    camera.rotateOnWorldAxis(WORLD_UP, -THREE.MathUtils.degToRad(trim.yaw));
    camera.rotateX(THREE.MathUtils.degToRad(trim.pitch));
    this.applyGtTilt(camera, telemetry, targetGrade, dt);
    this.updateDrivingFov(camera, preset.baseFov, preset.fovBoost, speed, trim.fov, dt);
  }

  private applyGtTilt(camera: THREE.PerspectiveCamera, car: VehicleTelemetry,
    roadGrade: number, dt: number): void {
    const rightY = tmpTarget.set(1, 0, 0).applyQuaternion(tmpQuat).y;
    const roll = Math.asin(clamp(rightY, -1, 1));
    const pitch = Math.asin(clamp(tmpFwd.y, -1, 1)) - Math.atan(roadGrade);
    const gain = smoothstep(1, 8, car.speedMs) * this.shakeScale;
    const bodyRoll = clamp(roll, -0.04, 0.04);
    const rollTarget = bodyRoll * Math.min(0.15, 0.55 * gain * GT_TILT_SCALE);
    const pitchTarget = clamp(pitch * 0.32 * gain, -0.014, 0.014) * GT_TILT_SCALE;
    const clear = this.snapNextUpdate || !gain || this.lookDirection !== 'center';
    const lateral = Math.tanh(car.latG / 1.4) * gain;
    camera.rotateY(this.yaw.step(0.002 * lateral, tune.cameraYaw, dt, clear));
    camera.rotateX(this.pitch.step(pitchTarget + 0.005 * Math.tanh(car.longG) * gain, tune.cameraPitch * 2, dt, clear));
    camera.rotateZ(this.roll.step(rollTarget, tune.cameraRoll * 2, dt, clear));
  }

  private updateDrivingFov(
    camera: THREE.PerspectiveCamera,
    baseFov: number,
    fovBoost: number,
    speed: number,
    trim: number | undefined,
    dt: number,
  ): void {
    const userDelta = this.customFov || this.baseFov !== DEFAULT_GT_FOV ? this.baseFov - DEFAULT_GT_FOV : 0;
    const target = clamp(baseFov + userDelta + fovBoost * speed * speed + (trim ?? 0), 30, 96);
    this.updateFov(camera, target, dt);
  }

  private updateFov(camera: THREE.PerspectiveCamera, target: number, dt: number): void {
    const next = this.lens.step(target, 12, dt, this.snapNextUpdate, target);
    if (this.projectionDirty || Math.abs(camera.fov - next) > 0.01) {
      camera.fov = next;
      camera.updateProjectionMatrix();
    }
    this.snapNextUpdate = false;
  }
}
