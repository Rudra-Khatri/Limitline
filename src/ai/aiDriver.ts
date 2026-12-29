import { clamp, GRAVITY, lerp, quatRotateVec3, smoothstep, vec3 } from '../core/math';
import { getSteeringLockRad, type ControlInputs, type VehiclePhysics } from '../physics/vehiclePhysics';
import { getGridOffset } from '../sim/grid';
import type { TrackSamplePoint, TrackSpline } from '../track/trackSpline';

import { AI_CONFIG, driverProfile, type AiProfile } from './config';
export type { AiProfile } from './config';

const TRAFFIC_INTERVAL = 0.05;
const CAR_LENGTH = 5.65;

interface TrafficCar {
  distance: number;
  offset: number;
  lateralSpeed: number;
  forwardSpeed: number;
  brake: number;
}

/** Uses the same tyres, aero, brakes and steering controls as the player. */
export class AiDriver {
  public readonly profile: ReturnType<typeof driverProfile>;
  private lane?: number;
  private requestedLane = 0;
  private trafficTimer = 0;
  private holdUntil = 0;
  private committedLane = 0;
  private left = -Infinity;
  private right = Infinity;
  private readonly attackPace: number;
  private dryLimits?: Float64Array;
  private limitTrack?: TrackSpline;
  private lapPace = 1;
  private lastS = 0;
  private lap = 0;
  private stalledTime = 0;
  private retreatTime = 0;
  private readonly traffic: TrafficCar[] = [];
  private readonly trafficPool: TrafficCar[] = [];
  private passing = false;
  private readonly forward = vec3();
  private readonly localForward = vec3(0, 0, -1);
  private readonly gridOffset: number | undefined;
  private readonly reactionSeconds: number;
  private firstCornerExit?: number;
  private heldInputs?: ControlInputs;
  private decisionDt = 0;
  private decisionPhase: number;

  constructor(profile: AiProfile, gridSlot?: number) {
    this.decisionPhase = (gridSlot ?? 0) % 4;
    this.attackPace = smoothstep(0.94, 1.08, profile.skill);
    this.profile = driverProfile(profile, gridSlot);
    this.lapPace = this.profile.basePace;
    this.gridOffset = gridSlot === undefined ? undefined : getGridOffset(gridSlot);
    const reactionVariation = (((gridSlot ?? 0) * 11 + 3) % 17) / 16;
    this.reactionSeconds = lerp(0.28, 0.13, smoothstep(0.7, 1.08, profile.skill)) + reactionVariation * 0.085;
  }

  public resetAfterRecovery(): void {
    this.passing = false;
    this.heldInputs = undefined;
    this.decisionDt = 0;
    this.lane = undefined;
    this.holdUntil = this.trafficTimer = this.retreatTime = this.stalledTime = 0;
  }

  private gridLaneWeight(track: TrackSpline, trackS: number, launchTime?: number): number {
    if (launchTime === undefined || this.gridOffset === undefined) return 0;
    if (this.firstCornerExit === undefined) {
      const inCorner = (s: number) => Math.abs(track.getSampleAtS(s).curvature) > 0.012;
      this.firstCornerExit = 0;
      for (let s = 20; s < 800; s += 5) {
        if (!inCorner(s) || !inCorner(s + 10)) continue;
        while (s < 900 && (inCorner(s) || inCorner(s + 8) || inCorner(s + 16))) s += 5;
        this.firstCornerExit = s;
        break;
      }
    }
    const distance = trackS > track.totalLength / 2 ? trackS - track.totalLength : trackS;
    const exit = this.firstCornerExit;
    const laneHold = exit > 0 ? 1 - smoothstep(exit + 35, exit + 145, distance)
      : 1 - smoothstep(5.5, 13, launchTime);
    return laneHold * (1 - smoothstep(23, 30, launchTime));
  }

  private planTraffic(car: VehiclePhysics, track: TrackSpline, cars: VehiclePhysics[], gridWeight: number, wetness: number, yieldForPit = false): void {
    const t = car.telemetry;
    const cfg = AI_CONFIG.gt3;
    const preview = Math.max(10, t.speedMs * 0.4);
    const next = track.getSampleAtS(t.trackS + preview);
    const turn = track.getSampleAtS(t.trackS + preview * 3);
    const inside = Math.sign(turn.cornerCurvature ?? turn.curvature);
    const laneLimit = Math.max(0, Math.min(next.halfWidth, turn.halfWidth, track.getSampleAtS(t.trackS).halfWidth) - 1.5);
    const style = this.profile.preferredLineOffset;
    const line = track.getSampleAtS(t.trackS + preview + style * 9);
    const nominalLane = lerp(line.racingOffset * (this.profile.basePace + style * 0.25) * (1 - wetness)
      + style * 1.55, this.gridOffset ?? 0, gridWeight);
    this.traffic.length = 0;
    for (const other of cars) {
      if (other === car) continue;
      const opponent = other.telemetry;
      if (opponent.wheels[0].surface === 'pitlane' && opponent.wheels[1].surface === 'pitlane') continue;
      let distance = opponent.trackS - t.trackS;
      if (distance > track.totalLength / 2) distance -= track.totalLength;
      if (distance < -track.totalLength / 2) distance += track.totalLength;
      if (distance < -22 || distance > 125 || Math.abs(other.position.y - car.position.y) > 2.5) continue;
      const station = track.getSampleAtS(opponent.trackS);
      const item = this.trafficPool[this.traffic.length] ??= {
        distance: 0, offset: 0, lateralSpeed: 0, forwardSpeed: 0, brake: 0,
      };
      item.distance = distance;
      item.offset = opponent.trackOffset;
      item.lateralSpeed = other.velocity.x * station.right.x + other.velocity.z * station.right.z;
      item.forwardSpeed = other.velocity.x * station.tangent.x + other.velocity.z * station.tangent.z;
      item.brake = opponent.brake;
      this.traffic.push(item);
    }

    // Reserve both sides simultaneously, including cars that will overlap during a lane change.
    this.left = -laneLimit;
    this.right = laneLimit;
    let leader: TrafficCar | undefined;
    let challenged = false;
    const attack = this.profile.aggression;
    for (const other of this.traffic) {
      const separation = other.offset - t.trackOffset;
      const closing = t.speedMs - other.forwardSpeed;
      if (Math.abs(other.distance) < CAR_LENGTH + 2 ||
          Math.abs(other.distance - closing * 0.45) < CAR_LENGTH + 1) {
        const clearance = cfg.gap + 0.35 * smoothstep(0.4, 2.4, Math.abs(other.lateralSpeed));
        if (separation < -1) this.left = Math.max(this.left, other.offset + clearance);
        if (separation > 1) this.right = Math.min(this.right, other.offset - clearance);
      }
      if (Math.abs(separation) < cfg.gap && other.distance < -5 && closing < -1) challenged = true;
      const inPath = Math.abs(separation) < cfg.gap || Math.abs(other.offset - nominalLane) < cfg.gap;
      // Look further ahead for a stationary obstacle than for a drafting partner.
      const reach = Math.max(22, t.speedMs * (0.58 + attack * 0.52), CAR_LENGTH + closing * (1.65 + attack * 0.65));
      if (inPath && other.distance > CAR_LENGTH && other.distance < reach &&
          (!leader || other.distance < leader.distance)) leader = other;
    }
    if (this.left > this.right) {
      this.left = this.right = clamp((this.left + this.right) / 2, -laneLimit, laneLimit);
    }
    if (yieldForPit || t.time >= this.holdUntil) this.passing = false;
    if (yieldForPit) this.holdUntil = 0;
    const closing = leader ? t.speedMs - leader.forwardSpeed : 0;
    // Keep the two launch files intact unless one actually stalls.
    if (!yieldForPit && (gridWeight < 0.5 || (closing > 9 && leader && leader.forwardSpeed < 8))) {
      if (this.passing && (this.committedLane < this.left || this.committedLane > this.right ||
          !this.laneClear(this.committedLane, 14, t.speedMs))) {
        this.holdUntil = 0;
        this.passing = false;
      }
      if (leader && !this.passing && closing + leader.brake * attack * 3 > 2.3 - attack * 2) {
        const side = inside || Math.sign(style) || 1;
        let best = -Infinity;
        let choice = 0;
        const intercept = clamp((leader.distance - CAR_LENGTH) / Math.max(1, closing), 0, 1.1);
        const predicted = leader.offset + clamp(leader.lateralSpeed * intercept, -1, 1);
        for (let direction = -1; direction <= 1; direction += 2) {
          const lane = clamp(predicted + direction * (cfg.gap + 0.65), this.left, this.right);
          if ((lane - predicted) * direction < cfg.gap || (lane - leader.offset) * direction < cfg.gap ||
              !this.laneClear(lane, leader.distance + 8, t.speedMs)) continue;
          const score = (side === direction ? 0.8 : 0) - Math.abs(lane - t.trackOffset)
            + 0.3 * (laneLimit - Math.abs(lane));
          if (score > best) { best = score; choice = lane; }
        }
        if (best > -Infinity) {
          this.committedLane = choice;
          this.holdUntil = t.time + clamp(leader.distance / Math.max(1, closing) + 0.7, 1.5, 4.5);
          this.passing = true;
        }
      } else if (t.time >= this.holdUntil && !leader && challenged && attack > 0.55 && Math.abs(turn.curvature) > 0.004) {
        const lane = inside * laneLimit * 0.65;
        if (this.laneClear(lane, 20, t.speedMs)) {
          this.committedLane = lane;
          this.holdUntil = t.time + 1.5;
        }
      }
    }
    this.requestedLane = clamp(t.time < this.holdUntil ? this.committedLane : nominalLane, this.left, this.right);
  }

  private laneClear(lane: number, reach: number, speed: number): boolean {
    if (lane < this.left || lane > this.right) return false;
    for (const o of this.traffic) {
      const future = o.distance + (o.forwardSpeed - speed) * 0.85;
      if (Math.max(o.distance, future) < -10 || Math.min(o.distance, future) > reach) continue;
      const offset = o.offset + clamp(o.lateralSpeed * 0.55, -1, 1);
      if (Math.abs(o.offset - lane) < AI_CONFIG.gt3.gap || Math.abs(offset - lane) < AI_CONFIG.gt3.gap) return false;
    }
    return true;
  }

  private cornerSpeedSq(sample: TrackSamplePoint, cfg: typeof AI_CONFIG.gt3, wetness: number): number {
    const curvature = Math.abs(sample.cornerCurvature ?? sample.curvature);
    const push = this.attackPace;
    const demand = curvature - (cfg.aero + 0.0011 * push) * (1 - wetness * 0.4);
    if (demand <= 0) return Infinity;
    const factor = lerp(sample.cornerFactor ?? 1, 1, push * 0.82);
    return Math.max(225, (cfg.gripG + 0.38 * push) * GRAVITY / demand)
      * (factor * (1 - cfg.rain * wetness)) ** 2;
  }

  // Stagger planning across four 240 Hz steps. Keep launch reactions and pit
  // approach at physics rate, and pass all elapsed time to the steering planner.
  public computeRaceInputs(
    car: VehiclePhysics, track: TrackSpline, otherCars: VehiclePhysics[], dt: number,
    wetness = 0, secondsSinceLightsOut?: number, pitRequested = false,
  ): ControlInputs {
    this.decisionDt += dt;
    this.decisionPhase = (this.decisionPhase + 1) % 4;
    if (!this.heldInputs || !this.decisionPhase || pitRequested || (secondsSinceLightsOut ?? Infinity) < 0.4) {
      this.heldInputs = this.computeInputs(car, track, otherCars, this.decisionDt, wetness, secondsSinceLightsOut, pitRequested);
      this.decisionDt = 0;
    }
    return this.heldInputs;
  }

  public computeInputs(
    car: VehiclePhysics,
    track: TrackSpline,
    otherCars: VehiclePhysics[],
    dt: number,
    wetness = 0,
    secondsSinceLightsOut?: number,
    pitRequested = false,
  ): ControlInputs {
    const t = car.telemetry;
    if (secondsSinceLightsOut !== undefined && secondsSinceLightsOut < this.reactionSeconds) {
      return {
        throttle: clamp(0.82 + (this.profile.skill - 0.7) * 0.24 - wetness * 0.13, 0.65, 0.95),
        brake: 1, steer: 0, gridHold: true,
        shiftUp: false, shiftDown: false, pitLimiterToggle: false,
      };
    }
    const gridWeight = this.gridLaneWeight(track, t.trackS, secondsSinceLightsOut);
    const station = track.getSampleAtS(t.trackS);
    quatRotateVec3(this.forward, car.orientation, this.localForward);
    const forwardAlongRoad = this.forward.x * station.tangent.x + this.forward.z * station.tangent.z;
    const offRoad = Math.abs(t.trackOffset) > station.halfWidth - 0.7 || forwardAlongRoad < 0.46;

    const distToPitEntry = pitRequested
      ? (track.pitLane.entryS - t.trackS + track.totalLength) % track.totalLength
      : Infinity;
    const alignForPit = pitRequested && (distToPitEntry < 180 || distToPitEntry > track.totalLength - 28);

    this.trafficTimer -= dt;
    if (this.trafficTimer <= 1e-9) {
      this.trafficTimer = TRAFFIC_INTERVAL;
      this.planTraffic(car, track, otherCars, gridWeight, wetness, alignForPit);
    }
    const cfg = AI_CONFIG.gt3;
    const laneRate = this.passing ? 4.6 + 1.7 * this.profile.aggression : cfg.laneRate + this.attackPace;
    const step = laneRate * dt;
    this.lane ??= t.trackOffset;
    this.lane += clamp(this.requestedLane - this.lane, -step, step);
    if (this.lastS > track.totalLength * 0.8 && t.trackS < track.totalLength * 0.2) {
      this.lap++;
      this.lapPace = this.profile.basePace * (1 - (1 - this.profile.consistency)
        * (0.5 + 0.5 * Math.sin(this.profile.lapPhase + this.lap * 2.4)));
    }
    this.lastS = t.trackS;

    // A shorter steering target keeps the car from overshooting tight turns.
    const upcomingCurve = Math.max(Math.abs(station.curvature),
      Math.abs(track.getSampleAtS(t.trackS + 7).curvature),
      Math.abs(track.getSampleAtS(t.trackS + 14).curvature));
    const corner = smoothstep(0.003, 0.028, upcomingCurve);
    const preview = offRoad ? 8 : clamp(6.5 + t.speedMs * (0.37 - corner * 0.20) + wetness * 6, 7.5, 38);
    // Only planar steering coordinates are needed. Avoid constructing four
    // interpolated vectors and a station object for every rival every tick.
    const stations = track.samples;
    const wrappedS = t.trackS < 0 ? t.trackS + track.totalLength : t.trackS;
    const stationIndex = (wrappedS + preview) * stations.length / track.totalLength;
    const base = Math.floor(stationIndex);
    const blend = stationIndex - base;
    const from = stations[base % stations.length];
    const to = stations[(base + 1) % stations.length];
    const limit = Math.max(0, lerp(from.halfWidth, to.halfWidth, blend) - 1.5);
    let targetOffset = offRoad ? 0 : clamp(clamp(this.lane, this.left, this.right), -limit, limit);
    if (alignForPit && !offRoad) {
      const pitRef = track.getSampleAtS(track.pitLane.entryS + 14);
      const pitSt = track.getPitStation(14);
      if (pitSt) {
        const pitSide = Math.sign((pitSt.position.x - pitRef.pos.x) * pitRef.right.x + (pitSt.position.z - pitRef.pos.z) * pitRef.right.z);
        if (pitSide !== 0) {
          const blend = smoothstep(180, 35, Math.min(distToPitEntry, distToPitEntry > track.totalLength - 28 ? 0 : distToPitEntry));
          targetOffset = clamp(lerp(targetOffset, pitSide * limit, blend), this.left, this.right);
        }
      }
    }
    const dx = lerp(from.pos.x, to.pos.x, blend) + lerp(from.right.x, to.right.x, blend) * targetOffset - car.position.x;
    const dz = lerp(from.pos.z, to.pos.z, blend) + lerp(from.right.z, to.right.z, blend) * targetOffset - car.position.z;
    const distance = Math.max(1, Math.hypot(dx, dz));
    const heading = Math.atan2(this.forward.x * dz - this.forward.z * dx, this.forward.x * dx + this.forward.z * dz);
    const steerAngle = Math.atan(car.spec.wheelbaseM * (2 * Math.sin(clamp(heading, -Math.PI / 2, Math.PI / 2))) / distance);
    const steer = clamp(steerAngle / getSteeringLockRad(t.speedMs, car.spec), -1, 1);

    // A parallel file has less corner radius and no room to run wide.
    const inPack = this.left > -2.5 || this.right < 2.5;
    const room = 1 - Math.max(gridWeight, inPack ? 0.65 : 0);
    const plannedBrakingG = (cfg.brakeG + cfg.aeroBrake * t.speedMs + 0.17 * this.attackPace * room) * this.profile.brakingSkill;
    const decel = plannedBrakingG * GRAVITY * (1 - cfg.rain * wetness);
    const margin = 3 + t.speedMs * (0.07 + 0.24 * (1 - this.profile.brakingSkill)) + gridWeight * 5;
    const horizonM = Math.max(35, margin + t.speedMs ** 2 / (2 * decel) + 30);
    // A station's dry lateral limit is independent of lap pace, fuel and
    // traffic. Reuse it across overlapping horizons, keeping rain dynamic.
    const samples = track.samples;
    if (this.limitTrack !== track) {
      this.limitTrack = track;
      this.dryLimits = new Float64Array(samples.length);
    }
    const limits = this.dryLimits!;
    const paceSq = this.lapPace * this.lapPace;
    const perMeter = samples.length / track.totalLength;
    let desiredSq = Infinity;
    for (let ahead = 0; ahead <= horizonM; ahead += ahead < 60 ? 6 : 10) {
      const index = Math.floor((wrappedS + ahead) * perMeter) % samples.length;
      const limitSq = wetness ? this.cornerSpeedSq(samples[index], cfg, wetness)
        : (limits[index] ||= this.cornerSpeedSq(samples[index], cfg, 0));
      desiredSq = Math.min(desiredSq, limitSq * paceSq + 2 * decel * Math.max(0, ahead - margin));
    }
    let desiredSpeed = Math.sqrt(desiredSq) * (1 - corner * gridWeight * 0.12 - (1 - room) * this.attackPace * 0.12);
    if (offRoad) desiredSpeed = Math.min(desiredSpeed, forwardAlongRoad < 0.46 ? 9 : 15);

    // Clamp pace by time to contact, including a car moving across our lane while braking.
    let emergencyBrake = 0;
    for (const other of this.traffic) {
      if (other.distance <= 0 || other.distance > 100) continue;
      if (other.distance < CAR_LENGTH + 3 && Math.abs(other.offset - t.trackOffset) >= cfg.gap - 0.35) continue;
      const closing = Math.max(0, t.speedMs - other.forwardSpeed);
      const gap = Math.max(0, other.distance - CAR_LENGTH);
      const horizon = clamp(gap / Math.max(5, closing), 0.12, 1.25);
      const otherLane = other.offset + clamp(other.lateralSpeed * horizon, -3, 3);
      const goal = this.passing ? this.requestedLane : targetOffset;
      const move = this.passing ? Math.max(0, horizon - 0.25) * 4.3 : 3.5 * horizon;
      const ourLane = t.trackOffset + clamp(goal - t.trackOffset, -move, move);
      const separated = Math.abs(other.offset - t.trackOffset) >= cfg.gap;
      // Keep a braking escape until the pass has real lateral clearance.
      const safeToCommit = this.passing && horizon > 1.05 && gap > 12 && !other.brake;
      if (Math.abs(otherLane - ourLane) > cfg.gap && (separated || safeToCommit)) continue;
      const buffer = lerp(0.55, 1.5, smoothstep(2, 14, t.speedMs)) +
        t.speedMs * (cfg.headway - 0.035 * this.attackPace + 0.055 * gridWeight + (1 - this.profile.aggression) * 0.09 + corner * 0.08);
      const stoppedOnGrid = gridWeight > 0.9 && t.speedMs < 7 && other.forwardSpeed < 4;
      const approachBrake = stoppedOnGrid ? 0 : other.brake;
      const predictedSpeed = Math.max(0, other.forwardSpeed - approachBrake * 8 * Math.min(horizon, 0.7)
        - Math.max(0, 3 - gap) * 1.25);
      const followSpeed = gap < buffer ? Math.max(0, predictedSpeed - (buffer - gap) * 0.55)
        : Math.sqrt(predictedSpeed ** 2 + 2 * decel * (gap - buffer));
      desiredSpeed = Math.min(desiredSpeed, followSpeed);
      if (closing > 1 && gap < closing * 0.42 + 1.25) {
        emergencyBrake = Math.max(emergencyBrake, clamp((closing * 0.54 + 1.25 - gap) / 7, 0, 1));
      }
    }

    const trafficBehind = (t.speedMs < 1.25 || this.retreatTime > 0) && this.traffic.some((other) => other.distance < 0 && other.distance > -12
      && Math.abs(other.offset - t.trackOffset) < cfg.gap);
    const pinned = t.speedMs < 1.25 && (offRoad || (desiredSpeed > 5 && Math.abs(heading) > 0.65));
    this.stalledTime = pinned ? this.stalledTime + dt : 0;
    if (this.stalledTime > 2.1 && !trafficBehind && this.retreatTime === 0 && t.gear >= 0) {
      this.retreatTime = 0.001;
    }

    const speedError = desiredSpeed - t.speedMs;
    let brake = Math.max(emergencyBrake, clamp((-speedError - 0.8) / (3.6 + t.speedMs * 0.035), 0, 1));
    const bodySlip = Math.atan2(this.forward.x * car.velocity.z - this.forward.z * car.velocity.x,
      this.forward.x * car.velocity.x + this.forward.z * car.velocity.z);
    const unsettled = smoothstep(0.06, 0.24, Math.abs(bodySlip)) * smoothstep(8, 20, t.speedMs);
    const confidence = this.profile.cornerExitConfidence;
    const drivenSlip = Math.max(t.wheels[2].slipRatio, t.wheels[3].slipRatio);
    const traction = smoothstep(0.10, 0.28, drivenSlip) * corner * smoothstep(8, 18, t.speedMs);
    const pedal = clamp(0.28 + confidence * 0.15 + this.attackPace * 0.13 + speedError * (0.15 + confidence * 0.15), 0, 1);
    let throttle = brake > 0.02 ? 0 : pedal * (1 - 0.8 * unsettled) * (1 - traction * (0.72 - confidence * 0.3));
    const slipCorrection = clamp(bodySlip * 4.4, -0.8, 0.8) * wetness;
    let direction = clamp(steer + slipCorrection, -1, 1);
    const recovering = this.retreatTime > 0;
    if (recovering) {
      this.retreatTime += dt;
      if (t.gear < 0 && (this.retreatTime > 1.8 || trafficBehind)) {
        throttle = 1;
        brake = 0;
      } else if (t.gear > 0 && this.retreatTime > 1.8) {
        this.retreatTime = 0;
        this.stalledTime = 0;
      } else {
        throttle = 0;
        brake = t.gear < 0 ? 0.58 : 1;
        direction = -steer;
      }
    }
    return {
      throttle,
      brake,
      steer: direction,
      autoReverse: recovering,
      raceLaunch: secondsSinceLightsOut !== undefined && secondsSinceLightsOut < 4 && !recovering,
      shiftUp: false,
      shiftDown: false,
      pitLimiterToggle: false,
    };
  }
}
