import { clamp, smoothstep } from '../core/math';
import type { TyreCompoundId } from '../core/types';
import type { VehiclePhysics } from '../physics/vehiclePhysics';
import type { TrackSpline } from '../track/trackSpline';

export function forwardDistance(from: number, to: number, lapLength: number): number {
  return ((to - from) % lapLength + lapLength) % lapLength;
}

// Estimate how much of the bumper gap will close in the next second.
// Use track coordinates through bends, with a world-space check for bridges.
export function trafficBrakeRisk(car: VehiclePhysics, cars: readonly VehiclePhysics[], lapLength: number): number {
  const t = car.telemetry;
  if (t.speedMs < 8 || t.wheels.some(w => w.surface === 'pitlane')) return 0;
  let risk = 0;
  for (const lead of cars) {
    if (lead === car) continue;
    const ahead = lead.telemetry;
    const gap = forwardDistance(t.trackS, ahead.trackS, lapLength);
    if (gap < 3 || gap > 55 || Math.abs(ahead.position.y - t.position.y) > 3 ||
        ahead.wheels.some(w => w.surface === 'pitlane')) continue;
    const overlap = 1 - smoothstep(0.65, 1.9, Math.abs(ahead.trackOffset - t.trackOffset));
    const closing = t.speedMs - ahead.speedMs;
    if (!overlap || closing <= 0) continue;
    const clearance = gap - (car.spec.gtBody?.[0] ?? 2.5) - (lead.spec.gtBody?.[1] ?? 2.4);
    const approach = closing + 0.5 * Math.min(ahead.speedMs, clamp(-ahead.longG * 9.81, 0, 18));
    risk = Math.max(risk, overlap * smoothstep(0, 3, closing) *
      (1 - smoothstep(0.65, 1.75, clearance / approach)));
  }
  return risk;
}

export function slipstreamFactor(car: VehiclePhysics, cars: readonly VehiclePhysics[], track: TrackSpline): number {
  const t = car.telemetry;
  const speedFactor = smoothstep(20, 55, t.speedMs);
  if (speedFactor === 0 || t.wheels.some(w => w.surface === 'pitlane')) return 0;
  const { tangent } = track.getSampleAtS(t.trackS);
  let wake = 0;
  for (const lead of cars) {
    if (lead === car) continue;
    const ahead = lead.telemetry;
    const gap = forwardDistance(t.trackS, ahead.trackS, track.totalLength);
    if (gap < 3 || gap > 60 || ahead.speedMs < 15 || ahead.wheels.some(w => w.surface === 'pitlane')) continue;
    const dx = ahead.position.x - t.position.x, dz = ahead.position.z - t.position.z;
    const along = dx * tangent.x + dz * tangent.z;
    if (along <= 1 || ahead.velocity.x * tangent.x + ahead.velocity.z * tangent.z <= 0) continue;
    const cross = Math.abs(dx * tangent.z - dz * tangent.x);
    wake = Math.max(wake, (1 - smoothstep(8, 60, gap)) * (1 - smoothstep(0.6, 2 + gap * 0.035, cross)));
  }
  return clamp(wake * speedFactor, 0, 1);
}

export class RaceSteward {
  public timePenalty = 0;
  public violations = 0;
  public reprimands = 0;
  private leftTrack = false;
  private clearTrackTime = 0;
  private pitSpeeding = false;
  private speedingTime = 0;
  private reversing = false;
  private readonly compounds = new Set<TyreCompoundId>();

  public update(
    dt: number,
    offTrack: boolean,
    limited: boolean,
    speed: number,
    limit: number,
    gear: number,
    trackLimitsExempt = false,
  ): string | undefined {
    this.clearTrackTime = offTrack ? 0 : this.clearTrackTime + dt;
    if (this.clearTrackTime > 0.25) this.leftTrack = false;
    this.speedingTime = limited && speed > limit + 0.56 ? this.speedingTime + dt : 0;
    if (!limited) this.pitSpeeding = this.reversing = false;
    if (!this.pitSpeeding && this.speedingTime >= 0.18) {
      this.pitSpeeding = true;
      this.timePenalty += 5;
      return 'Five-second penalty for speeding in the pit lane.';
    }
    if (limited && !this.reversing && gear < 0 && speed > 1) {
      this.reversing = true;
      this.reprimands++;
      return 'Driving reprimand. Reversing under power in the pit lane.';
    }
    if (offTrack && !this.leftTrack && !trackLimitsExempt) {
      this.leftTrack = true;
      this.violations++;
      if (this.violations >= 4) {
        const seconds = this.violations === 4 ? 5 : 10;
        this.timePenalty += seconds;
        return `${seconds}-second penalty for repeated track limits.`;
      }
      return this.violations === 3
        ? 'Black and white flag. One more track-limits breach and we get a time penalty.'
        : 'Track limits. Keep a wheel inside the white line.';
    }
  }

  public recordCompound(compound: TyreCompoundId): void { this.compounds.add(compound); }

  public get tyreRuleMet(): boolean {
    return this.compounds.has('wet') || this.compounds.has('inter') ||
      this.compounds.size >= 2 && (this.compounds.has('medium') || this.compounds.has('hard'));
  }

  public serve(seconds: number): void { this.timePenalty = Math.max(0, this.timePenalty - seconds); }
}

export interface FlagCarSample {
  trackS: number;
  speedMs: number;
  onTrack: boolean;
  inPit: boolean;
  progress: number;
}

export function computeRaceFlags(
  player: FlagCarSample,
  rivals: readonly FlagCarSample[],
  trackLength: number,
  racing: boolean,
): { yellowFlag: boolean; blueFlag: boolean } {
  let yellowFlag = false;
  let blueFlag = false;
  for (const rival of rivals) {
    if (rival.inPit) continue;
    const aheadDist = (rival.trackS - player.trackS + trackLength) % trackLength;
    if (aheadDist > 3 && aheadDist < 320 && (rival.speedMs < 8 || (!rival.onTrack && rival.speedMs < 20))) {
      yellowFlag = true;
    }
    if (racing && !player.inPit) {
      const behindDist = (player.trackS - rival.trackS + trackLength) % trackLength;
      if (behindDist > 1 && behindDist < 65 && rival.progress - player.progress > trackLength * 0.85) {
        blueFlag = true;
      }
    }
  }
  return { yellowFlag, blueFlag };
}
