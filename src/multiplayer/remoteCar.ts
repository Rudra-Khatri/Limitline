import { clamp, lerp, vec3Copy } from '../core/math';
import { wheelOffsets } from '../graphics/tyreEffects';
import { DetailedVehicleVisual } from '../graphics/carConceptVisual';
import type { ImportedVehicleVisual } from '../graphics/importedCar';
import type { RaceEvent } from '../sim/raceEvents';
import type { TrackSpline } from '../track/trackSpline';
import { getSteeringLockRad, VehiclePhysics } from '../physics/vehiclePhysics';
import type { RoomDriver } from './client';
import { RemotePoseBuffer } from './remotePoseBuffer';

export class RemoteCar {
  public readonly physics: VehiclePhysics;
  public readonly wheelOffsets: ReturnType<typeof wheelOffsets>;
  public readonly visual: DetailedVehicleVisual;
  public driver: RoomDriver;
  private readonly buffer = new RemotePoseBuffer();
  private compound?: NonNullable<RoomDriver['pose']>['tyre'];

  public get poseFresh(): boolean { return Boolean(this.driver.pose) && this.buffer.poseFresh; }

  constructor(driver: RoomDriver, event: RaceEvent, color: number, accent: number, importedCar: ImportedVehicleVisual) {
    this.driver = driver;
    this.physics = new VehiclePhysics(event.defaultSetup, undefined, event.car);
    this.wheelOffsets = wheelOffsets(event.car);
    this.visual = new DetailedVehicleVisual({ isAi: true, importedCar, tyreWidths: [0.30, 0.31] });
    if (!event.model) this.visual.setLivery(null, { color, accent });
    this.compound = event.defaultSetup.tyreCompound;
    this.visual.setCompoundColor(this.compound);
  }

  public update(driver: RoomDriver, serverNow: number, receivedAt: number, now: number, track: TrackSpline, liveServerTime?: number): void {
    this.driver = driver;
    const pose = driver.pose;
    if (!pose || driver.updatedAt === undefined) return;
    this.buffer.push(pose, driver.updatedAt, serverNow, receivedAt, driver.sequence);
    if (!this.buffer.sample(now, liveServerTime)) return;
    const { from, to, blend, position, orientation } = this.buffer;

    const physics = this.physics;
    vec3Copy(physics.position, position);
    physics.velocity.x = lerp(from.velocity[0], to.velocity[0], blend);
    physics.velocity.y = lerp(from.velocity[1], to.velocity[1], blend);
    physics.velocity.z = lerp(from.velocity[2], to.velocity[2], blend);
    physics.angularVelocity.y = lerp(from.yaw, to.yaw, blend);
    physics.orientation.x = orientation.x;
    physics.orientation.y = orientation.y;
    physics.orientation.z = orientation.z;
    physics.orientation.w = orientation.w;
    const crush = (blend >= .5 ? to : from).crush;
    for (let i = 0; i < 6; i++) physics.damage.panels[i] = (crush?.[i] ?? 0) / 32;
    for (let i = 0; i < 4; i++) physics.damage.suspension[i] = (crush?.[6 + i] ?? 0) / 32;
    physics.syncCollisionTelemetry();
    const telemetry = physics.telemetry;
    Object.assign(telemetry.orientation, physics.orientation);
    const span = ((to.trackS - from.trackS + 1.5 * track.totalLength) % track.totalLength) - track.totalLength / 2;
    telemetry.trackS = (from.trackS + span * blend + track.totalLength) % track.totalLength;
    telemetry.trackOffset = lerp(from.offset, to.offset, blend);
    telemetry.steerInput = lerp(from.steer, to.steer, blend);
    const estimatedSteer = telemetry.steerInput * getSteeringLockRad(telemetry.speedMs, physics.spec);
    telemetry.steerAngleRad = lerp(from.steerAngle ?? estimatedSteer, to.steerAngle ?? estimatedSteer, blend);
    const snap = blend >= 0.5 ? to : from;
    telemetry.rpm = lerp(from.rpm, to.rpm, blend);
    telemetry.gear = snap.gear;
    telemetry.throttle = lerp(from.throttle, to.throttle, blend);
    telemetry.brake = lerp(from.brake, to.brake, blend);
    const engine = from.engine;
    const next = to.engine ?? engine;
    telemetry.combustionThrottle = engine && next ? lerp(engine[0], next[0], blend) : undefined;
    telemetry.ignitionFraction = snap.engine?.[1];
    telemetry.engineTorqueNm = engine && next ? lerp(engine[2], next[2], blend) : 0;
    telemetry.clutch = engine && next ? lerp(engine[3], next[3], blend) : Number(telemetry.gear !== 0);
    telemetry.pitLimiterActive = Boolean(snap.limiter);
    telemetry.bottomingOut = Boolean(snap.bottoming);
    if (snap.tyre && snap.tyre !== this.compound) {
      this.compound = snap.tyre;
      physics.setup.tyreCompound = snap.tyre;
      this.visual.setCompoundColor(snap.tyre);
    }
    const surface = track.queryVisualGround(position.x, position.z, telemetry.trackS).surface;
    for (let i = 0; i < 4; i++) {
      const wheel = telemetry.wheels[i];
      wheel.angularVelocity = clamp(lerp(from.wheels[i], to.wheels[i], blend), -550, 550);
      wheel.wheelSpeedMs = wheel.angularVelocity * (i < 2 ? physics.spec.tyreRadiusFrontM : physics.spec.tyreRadiusRearM);
      wheel.suspensionCompression = lerp(from.travel?.[i] ?? 0.026, to.travel?.[i] ?? 0.026, blend);
      wheel.steerAngleRad = i < 2 ? telemetry.steerAngleRad : 0;
      wheel.slipRatio = lerp(from.slip?.[i] ?? 0, to.slip?.[i] ?? 0, blend);
      wheel.slipPowerW = lerp(from.slipWork?.[i] ?? 0, to.slipWork?.[i] ?? 0, blend);
      wheel.grounded = Boolean((snap.contacts ?? 15) & (1 << i));
      wheel.normalLoadN = wheel.grounded ? physics.spec.dryMassKg * 9.81 * 0.25 : 0;
      wheel.brakeTempC = lerp(from.brakeTemps?.[i] ?? 35, to.brakeTemps?.[i] ?? from.brakeTemps?.[i] ?? 35, blend);
      const brakeShare = i < 2 ? 0.30 : 0.20;
      wheel.brakePowerW = telemetry.brake * brakeShare * physics.spec.maxBrakeTorqueNm * Math.abs(wheel.angularVelocity);
      wheel.isLocked = wheel.grounded && telemetry.brake > 0.15 && telemetry.speedMs > 6 &&
        Math.abs(wheel.wheelSpeedMs) < telemetry.speedMs * 0.25;
      wheel.surface = surface;
    }
  }
}
