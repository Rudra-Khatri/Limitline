import { criticalDamage } from '../ai/strategy';
import { clamp, quatRotateVec3, smoothstep, vec3 } from '../core/math';
import type { TyreCompoundId } from '../core/types';
import { getSteeringLockRad, type ControlInputs, type VehiclePhysics } from '../physics/vehiclePhysics';
import { PIT_BOX_OFFSET, type TrackSpline } from '../track/trackSpline';
import { forwardDistance } from './raceControl';

const SERVICE_SECONDS = 2.65;
export const PIT_WHEEL_OFF = 0.27;
export const PIT_WHEEL_ON = 0.60;
export const PIT_BLEND_LINE_OFFSET = -2.1;
export const PIT_BLEND_LINE_HALF_WIDTH = 0.09;
const FORWARD = vec3(0, 0, -1);
const HOLD: ControlInputs = {
  throttle: 0, brake: 1, steer: 0, shiftUp: false, shiftDown: false, pitLimiterToggle: false,
};

export type PitPhase = 'idle' | 'requested' | 'approach' | 'service' | 'exit';
export type PitWait = 'box' | 'traffic' | 'merge' | 'release';

export class PitStop {
  public phase: PitPhase = 'idle';
  public stops = 0;
  public serviceProgress = 0;
  public servedSeconds = 0;
  public compound: TyreCompoundId = 'medium';
  public removedCompound: TyreCompoundId = 'medium';
  public wait?: PitWait;
  public station?: number;
  public boxOffsetError = 0;
  private elapsed = 0;
  private docking = 0;

  // Ease the last metre onto the actual painted mark. Constrain only planar
  // motion so suspension, tyre state, damage and fuel survive the stop.
  private settle(car: VehiclePhysics, track: TrackSpline, fraction: number) {
    const mark = track.getPitBoxPose(this.team);
    const p = car.position, q = car.orientation;
    p.x += (mark.position.x-p.x)*fraction;
    p.z += (mark.position.z-p.z)*fraction;
    const yaw = Math.atan2(2*(q.w*q.y+q.x*q.z),1-2*(q.y*q.y+q.x*q.x));
    const delta = mark.yaw-yaw;
    const half = Math.atan2(Math.sin(delta), Math.cos(delta))*fraction*0.5;
    const c = Math.cos(half), s = Math.sin(half);
    const {x,y,z,w} = q;
    q.x = c*x+s*z; q.y = c*y+s*w; q.z = c*z-s*x; q.w = c*w-s*y;
    car.velocity.x = car.velocity.z = car.angularVelocity.y = 0;
  }
  private penaltyAtStop = 0;
  public repairSeconds = 0;
  private stalledFor = 0;
  private trafficTimer = 0;
  private trafficSpeed = Infinity;
  private mergeBlocked = false;
  private missedEntry = false;
  private exitLineCut = false;
  private reportedExitLine = false;
  private readonly forward = vec3();
  private readonly wheelProbe = vec3();

  constructor(public readonly team: number) {}

  public request(compound: TyreCompoundId): void {
    if (this.phase !== 'idle' && this.phase !== 'requested') return;
    this.compound = compound;
    this.phase = 'requested';
  }

  public raceStation(track: TrackSpline, fallback: number): number {
    return this.station === undefined ? fallback : track.getPitRaceStation(this.station, fallback);
  }

  public takeExitLineCut(): boolean {
    const cut = this.exitLineCut;
    this.exitLineCut = false;
    return cut;
  }

  private crossedExitLine(car: VehiclePhysics, track: TrackSpline, from: number, to: number): boolean {
    const { spec, telemetry: t } = car;
    for (const front of [true, false]) {
      const halfTrack = (front ? spec.frontTrackM : spec.rearTrackM) / 2;
      const halfTyre = front ? 0.14 : 0.1875;
      const axle = front ? -spec.frontAxleFromCgM : spec.rearAxleFromCgM;
      quatRotateVec3(this.wheelProbe, t.orientation, vec3(-halfTrack - halfTyre, 0, axle));
      const wheel = track.getPitLocation(t.position.x + this.wheelProbe.x, t.position.z + this.wheelProbe.z);
      if (wheel && wheel.s >= from && wheel.s < to &&
          track.pitSide * wheel.offset < PIT_BLEND_LINE_OFFSET - PIT_BLEND_LINE_HALF_WIDTH) return true;
    }
    return false;
  }

  private safeToRelease(car: VehiclePhysics, track: TrackSpline, traffic: readonly VehiclePhysics[]): boolean {
    const box = track.getPitBoxDistance(this.team);
    const boxOffset = track.pitLane.boxOffset ?? PIT_BOX_OFFSET;
    return !traffic.some(other => {
      if (other === car) return false;
      const t = other.telemetry;
      if (!t.wheels.some(wheel => wheel.surface === 'pitlane')) return false;
      const loc = track.getPitLocation(t.position.x, t.position.z);
      if (!loc) return false;
      const gap = loc.s - box;
      return track.pitSide * loc.offset < boxOffset - 1.7 && gap < 19 && gap > -(9 + t.speedMs * 1.35);
    });
  }

  private scanTraffic(car: VehiclePhysics, track: TrackSpline, cars: readonly VehiclePhysics[], station: number,
    offset: number, mergeS: number, merging: boolean): void {
    this.trafficSpeed = Infinity;
    this.mergeBlocked = false;
    const checkMerge = merging && station > mergeS - 52 && station < mergeS - 7;
    const merge = checkMerge ? track.getPitStation(mergeS)!.position : undefined;
    const mergeTrackS = merge && track.queryGround(merge.x, merge.z).trackS;
    for (const other of cars) {
      if (other === car) continue;
      const t = other.telemetry;
      const inLane = t.wheels.some(wheel => wheel.surface === 'pitlane');
      if (inLane) {
        const loc = track.getPitLocation(t.position.x, t.position.z);
        if (!loc || loc.s <= station || loc.s > station + 65 || Math.abs(loc.offset - offset) > 2.65) continue;
        const gap = loc.s - station - 7.5;
        const followSpeed = gap <= 0 ? 0 : Math.sqrt(t.speedMs ** 2 + 2 * 4.0 * gap);
        this.trafficSpeed = Math.min(this.trafficSpeed, followSpeed);
      } else if (mergeTrackS !== undefined) {
        const gap = forwardDistance(t.trackS, mergeTrackS, track.totalLength);
        const ahead = forwardDistance(mergeTrackS, t.trackS, track.totalLength);
        if (gap < 8 + 2.1 * t.speedMs || ahead < 10) this.mergeBlocked = true;
      }
    }
  }

  public update(car: VehiclePhysics, track: TrackSpline, dt: number, ai: boolean, penalty: number,
    boxOccupied = false, traffic: readonly VehiclePhysics[] = [], wetness = 0): ControlInputs | undefined {
    if ((ai && this.phase === 'idle') || !track.pitLane.boxes) return;
    const t = car.telemetry;
    const [speedStart, speedEnd] = track.pitLane.speedControl ?? [40, track.pitLength - 45];
    const mergeS = track.pitLane.mergeS ?? track.pitLength - 20;
    const boxS = track.getPitBoxDistance(this.team);
    const loc = track.getPitLocation(t.position.x, t.position.z);
    quatRotateVec3(this.forward, t.orientation, FORWARD);
    if (!ai) {
      const priorStation = this.station;
      const onLane = loc && track.queryGround(t.position.x, t.position.z, t.trackS, undefined,
        t.position.y - car.restCgHeight).surface === 'pitlane';
      this.station = onLane ? loc.s : undefined;
      if (loc && (onLane || priorStation !== undefined) && loc.s >= speedEnd - 3 && loc.s < mergeS + 3 &&
          track.pitSide * loc.offset < 0 && !this.reportedExitLine && this.crossedExitLine(car, track, speedEnd, mergeS)) {
        this.exitLineCut = this.reportedExitLine = true;
      }
      if (!onLane && (!loc || loc.s < speedEnd - 20 || loc.s > mergeS + 15)) this.reportedExitLine = false;
    }
    if (this.phase === 'idle') return;
    if (this.phase === 'requested') {
      if (this.missedEntry) {
        if (track.inPitSpan(t.trackS, 60)) return;
        this.missedEntry = false;
      }
      const station = loc && loc.s >= 12 && loc.s <= speedStart + 8 && loc.s < boxS - 42
        ? track.getPitStation(loc.s) : undefined;
      const heading = station && -Math.sin(station.yaw) * this.forward.x - Math.cos(station.yaw) * this.forward.z;
      const foundLane = loc && heading !== undefined && heading > 0.5 && t.gear >= 0 &&
        Math.abs(loc.offset) < (track.pitLane.halfWidth ?? 3.6) &&
        track.queryGround(t.position.x, t.position.z, t.trackS).surface === 'pitlane';
      const pastEntry = forwardDistance(track.pitLane.entryS, t.trackS, track.totalLength);
      const entry = ai && pastEntry >= 6 && pastEntry < 30
        ? track.getSampleAtS(t.trackS) : undefined;
      const aiEntry = entry && t.wheels.some(wheel => wheel.grounded) &&
        entry.tangent.x * this.forward.x + entry.tangent.z * this.forward.z > 0.55;
      if (!foundLane && !aiEntry) return;
      this.docking = 0;
      this.phase = 'approach';
      this.stalledFor = this.trafficTimer = 0;
      if (ai) car.releasePitLimiter();
    }

    this.wait = undefined;
    if (this.phase === 'service') {
      if (ai) this.settle(car,track,1);
      if (this.serviceProgress < 1) {
        this.elapsed += dt;
        this.serviceProgress = clamp((this.elapsed - this.penaltyAtStop) / (SERVICE_SECONDS + this.repairSeconds), 0, 1);
        if (this.serviceProgress < 1) return HOLD;
        car.fitTyres(this.compound);
        if (this.repairSeconds > 0 || criticalDamage(car)) car.repairDamage();
        this.stops++;
        this.servedSeconds = this.penaltyAtStop;
      }
      if (!this.safeToRelease(car, track, traffic)) {
        this.wait = 'release';
        return HOLD;
      }
      this.phase = 'exit';
    }

    const approaching = this.phase === 'approach';
    const lostModelExit = ai && track.usesModelSurface && !approaching && !loc && this.station !== undefined;
    if (lostModelExit) {
      const road = track.getSampleAtS(t.trackS);
      const nearMerge = this.station! >= mergeS - 80 &&
        Math.abs(t.trackOffset) <= road.halfWidth + 1;
      if (nearMerge) {
        this.phase = 'idle';
        this.station = undefined;
        return;
      }
    }
    const s = loc?.s ?? (lostModelExit ? this.station! : 0);
    if (ai) this.station = s > 0.5 ? s : undefined;
    if (!ai && !approaching && (!loc || s >= mergeS + 12)) {
      this.phase = 'idle';
      return;
    }
    if (!approaching && s >= track.pitLength - 2) {
      this.phase = 'idle';
      this.station = undefined;
      return;
    }
    if ((!ai && approaching && this.station === undefined) ||
        (!loc && !track.inPitSpan(t.trackS, 10)) ||
        (approaching && s > boxS + 6)) {
      this.phase = approaching ? 'requested' : 'idle';
      this.missedEntry = approaching;
      this.station = undefined;
      return;
    }

    const boxOffset = track.pitSide * (track.pitLane.boxOffset ?? PIT_BOX_OFFSET);
    this.boxOffsetError = (loc?.offset ?? 0) - boxOffset;
    const stopS = boxOccupied && approaching ? boxS - 9 : boxS;
    const remaining = stopS - s;
    const boxYaw = track.getPitStation(boxS)!.yaw;
    const aligned = -Math.sin(boxYaw) * this.forward.x - Math.cos(boxYaw) * this.forward.z > 0.98;
    let docked = false;
    if (ai && approaching && !boxOccupied && loc &&
        (this.docking > 0 || (Math.abs(remaining) < 1.6 && Math.abs(this.boxOffsetError) < 0.9 && t.speedMs < 1.65))) {
      const prior = this.docking;
      this.docking = Math.min(1,prior+dt/1.12);
      this.settle(car,track,1-((1-this.docking)/(1-prior))**2);
      if (this.docking < 1) return HOLD;
      this.docking = 0;
      docked = true;
      this.station = boxS;
      this.boxOffsetError = 0;
    } else if (ai) this.docking = 0;
    if (docked || (!ai && !boxOccupied && approaching && loc && Math.abs(remaining) < 0.95 &&
        Math.abs(this.boxOffsetError) < 0.64 && t.speedMs < 0.38 && aligned && t.gear >= 0 &&
        t.wheels.every(wheel => wheel.grounded))) {
      this.phase = 'service';
      this.elapsed = this.serviceProgress = 0;
      this.penaltyAtStop = penalty;
      this.repairSeconds = Math.min(30, 6 * car.damage.panels.reduce((a, b) => a + b, 0)
        + 9 * car.damage.suspension.reduce((a, b) => a + b, 0) + 5 * car.damage.floor);
      this.removedCompound = car.setup.tyreCompound;
      return HOLD;
    }
    if (!ai) {
      if (boxOccupied && approaching && remaining < 18) this.wait = 'box';
      if (!approaching && s < boxS + 2 && t.speedMs < 0.38 && !this.safeToRelease(car, track, traffic)) {
        this.wait = 'release';
        return HOLD;
      }
      return;
    }

    const preview = 4.4 + t.speedMs * 0.34;
    const targetS = approaching ? Math.min(s + preview, Math.max(stopS, s + 1.8)) : s + preview;
    const laneOffset = approaching
      ? boxOffset * smoothstep(stopS - 40, stopS - 8, targetS)
      : boxOffset * (1 - smoothstep(boxS + 5, boxS + 36, targetS));
    const target = track.getPitStation(targetS, laneOffset)!;
    const dx = target.position.x - t.position.x;
    const dz = target.position.z - t.position.z;
    const heading = Math.atan2(this.forward.x * dz - this.forward.z * dx, this.forward.x * dx + this.forward.z * dz);
    const steerAngle = Math.atan(car.spec.wheelbaseM * 2 * Math.sin(clamp(heading, -Math.PI / 2, Math.PI / 2)) /
      Math.max(1.5, Math.hypot(dx, dz)));
    const steer = clamp(steerAngle / getSteeringLockRad(t.speedMs, car.spec), -1, 1);
    const limit = track.pitLane.speedLimitMs - 0.45;
    const grip = 1 - 0.28 * wetness;
    let speed = limit;
    if (s < speedStart) {
      speed = Math.min(34, Math.sqrt(limit ** 2 + 2 * 6 * grip * Math.max(0, speedStart - s - 4)));
    } else if (s > speedEnd) {
      speed = 29 + 4 * smoothstep(mergeS, track.pitLength, s);
    }
    if (track.usesModelSurface || s < speedStart || s > speedEnd - 25) {
      // Preview the tighter bends on the entry and exit using the mapped lane's tangent.
      let prior = track.getPitStation(s)!;
      const sampleStep = track.usesModelSurface ? 6 : 10;
      const cornerGrip = track.usesModelSurface ? 6.4 : 10.5;
      for (let ahead = sampleStep; ahead <= 30; ahead += sampleStep) {
        const next = track.getPitStation(s + ahead)!;
        const turn = next.yaw - prior.yaw;
        const curvature = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) / sampleStep;
        const cornerSpeed = Math.sqrt(cornerGrip * grip / Math.max(0.006, curvature));
        speed = Math.min(speed, Math.sqrt(cornerSpeed ** 2 + 2 * 5 * grip * (ahead - sampleStep)));
        prior = next;
      }
    }
    if (approaching) speed = Math.min(speed, Math.sqrt(Math.max(0, remaining - 0.65) * 5.6 * grip));
    if (lostModelExit) speed = Math.min(speed, 4);

    this.trafficTimer -= dt;
    if (this.trafficTimer <= 0) {
      this.scanTraffic(car, track, traffic, s, laneOffset, mergeS, !approaching);
      this.trafficTimer = 0.08;
    }
    if (this.trafficSpeed < speed) {
      speed = this.trafficSpeed;
      if (speed < 2) this.wait = 'traffic';
    }
    if (boxOccupied && approaching && remaining < 12) this.wait = 'box';
    if (!approaching && this.mergeBlocked && s < mergeS - 7) {
      speed = Math.min(speed, Math.sqrt(Math.max(0, mergeS - 10.4 - s) * 2 * 3.2 * grip));
      this.wait = 'merge';
    }

    speed *= 1 - 0.55 * smoothstep(0.17, 0.82, Math.abs(heading));
    this.stalledFor = t.speedMs < 0.65 && !this.wait ? this.stalledFor + dt : 0;
    if (this.stalledFor > 4) {
      this.phase = approaching ? 'requested' : 'idle';
      this.missedEntry = approaching;
      this.station = undefined;
      return;
    }

    const error = speed - t.speedMs;
    return {
      ...HOLD,
      steer,
      throttle: speed > 0.25 && error > -0.15 ? clamp(error * 0.30 + (speed > 4 ? 0.12 : 0.04), 0, 0.7) : 0,
      brake: speed < 0.25 ? 0.8 : clamp(-error * 0.32, 0, 1),
    };
  }
}
