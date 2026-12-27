import type { GhostFrame, LapRecord, TyreCompoundId, WheelTelemetry } from '../core/types';
import { LapProgress } from './lapProgress';
import type { TrackSpline } from './trackSpline';

export function allWheelsBeyondTrack(wheels: readonly Pick<WheelTelemetry, 'surface'>[]): boolean {
  // Each wheel still reports the surface below it when airborne over a crest or kerb.
  return wheels.every(wheel => wheel.surface === 'grass' || wheel.surface === 'gravel' || wheel.surface === 'dirt');
}

export interface LapTimingState {
  currentLap: number;
  lapStarted: boolean;
  currentLapTimeMs: number;
  sector1Ms: number | null;
  sector2Ms: number | null;
  sector3Ms: number | null;
  currentSector: 1 | 2 | 3;
  lapValid: boolean;
  invalidationReason: string | null;
  bestLap: LapRecord | null;
  lastLap: LapRecord | null;
  liveDeltaMs: number;
  completedLaps: LapRecord[];
  offTrackWarningTimer: number;
}

export class LapTimingSystem {
  private readonly track: TrackSpline;
  public readonly progress: LapProgress;
  private previousPos?: GhostFrame['pos'];
  private previousQuat?: GhostFrame['quat'];
  private lapStartTimeMs = 0;
  private sectorStartTimeMs = 0;
  private s1Ms: number | null = null;
  private s2Ms: number | null = null;
  private lapValid = true;
  private invalidationReason: string | null = null;
  private bestLap: LapRecord | null = null;
  private lastLap: LapRecord | null = null;
  private completedLaps: LapRecord[] = [];

  // Reference distance-time table from personal best for real-time delta
  private bestLapDistTime: { s: number; tMs: number }[] = [];

  // Ghost recording buffer for current lap
  private currentGhost: GhostFrame[] = [];
  private lastGhostRecordMs = -100;

  public onLapCompleted?: (lap: LapRecord) => void;
  public enforceTrackLimits = true;

  constructor(track: TrackSpline, existingBest?: LapRecord | null) {
    this.track = track;
    this.progress = new LapProgress(track);
    this.setBestLap(existingBest ?? null);
  }

  public reset(startS = 0, simTimeSec = 0, waitForStart = false): void {
    this.progress.reset(startS, simTimeSec * 1000, waitForStart);
    this.previousPos = this.previousQuat = undefined;
    this.lapStartTimeMs = simTimeSec * 1000;
    this.sectorStartTimeMs = this.lapStartTimeMs;
    this.s1Ms = null;
    this.s2Ms = null;
    this.lapValid = true;
    this.invalidationReason = null;
    this.lastLap = null;
    this.completedLaps = [];
    this.currentGhost = [];
    this.lastGhostRecordMs = -100;
  }

  public setBestLap(lap: LapRecord | null): void {
    this.bestLap = lap;
    this.bestLapDistTime = [];
    let furthestS = -1;
    for (const frame of lap?.ghost ?? []) {
      // Keep the first time at each distance. Older ghosts may cross the seam
      // while reversing or include a wrapped finish frame at the end.
      if (frame.s <= furthestS || frame.s - furthestS > this.track.totalLength / 2) continue;
      this.bestLapDistTime.push({ s: frame.s, tMs: frame.t });
      furthestS = frame.s;
    }
  }

  public invalidate(reason: string): void {
    if (!this.lapValid) return;
    this.lapValid = false;
    this.currentGhost = [];
    this.invalidationReason = reason;
  }

  public update(
    simTimeSec: number,
    trackS: number,
    trackOffset: number,
    allWheelsOffTrack: boolean,
    pos: [number, number, number],
    quat: [number, number, number, number],
    steer: number,
    speedMs: number,
    compound: TyreCompoundId,
    inPitLane = false
  ): LapTimingState {
    const nowMs = simTimeSec * 1000;
    const L = this.track.totalLength;
    const sample = this.track.getSampleAtS(trackS);

    // Track limits check: exempt pit lane; allow two wheels on track/kerb before triggering strict boundary.
    const strictLimit = sample.halfWidth + 2.05;
    let offTrack = false;
    if (!inPitLane && (allWheelsOffTrack || Math.abs(trackOffset) > strictLimit)) {
      offTrack = true;
      if (this.enforceTrackLimits) this.invalidate('Track Limits Exceeded');
    }

    const crossing = this.progress.update(trackS, nowMs);
    const splitMs = this.progress.crossingMs;
    if (crossing === 's1' || crossing === 's2') {
      const duration = splitMs - this.sectorStartTimeMs;
      if (crossing === 's1') this.s1Ms = duration;
      else this.s2Ms = duration;
      this.sectorStartTimeMs = splitMs;
    } else if (crossing === 'start' || crossing === 'lap') {
      // Share the same position and orientation at the end and start of adjacent ghosts.
      const line = this.linePose(pos, quat, steer, speedMs);
      const totalLapMs = splitMs - this.lapStartTimeMs;
      if (crossing === 'lap' && this.s1Ms !== null && this.s2Ms !== null) {
        const lapNumber = this.progress.lap - 1;
        // Keep the short-lap safeguard proportional on small Track Editor circuits.
        const valid = this.lapValid && this.progress.plausibleDuration(totalLapMs);
        const record: LapRecord = {
          id: `lap-${Date.now()}-${lapNumber}`,
          lapNumber,
          lapTimeMs: totalLapMs,
          sector1Ms: this.s1Ms,
          sector2Ms: this.s2Ms,
          sector3Ms: splitMs - this.sectorStartTimeMs,
          valid,
          compound,
          timestamp: Date.now(),
          ghost: valid ? [...this.currentGhost, { ...line, t: totalLapMs, s: L }] : undefined,
        };

        this.lastLap = record;
        this.completedLaps.push(record);

        if (record.valid && (!this.bestLap || record.lapTimeMs < this.bestLap.lapTimeMs)) {
          this.setBestLap(record);
        }

        this.onLapCompleted?.(record);
      }

      this.lapStartTimeMs = this.sectorStartTimeMs = splitMs;
      this.s1Ms = this.s2Ms = null;
      this.lapValid = true;
      this.invalidationReason = null;
      this.currentGhost = [line];
      this.lastGhostRecordMs = 0;
      if (offTrack && this.enforceTrackLimits) this.invalidate('Track Limits Exceeded');
    }

    this.previousPos = pos;
    this.previousQuat = quat;
    const currentLapTimeMs = this.progress.started ? Math.max(0, nowMs - this.lapStartTimeMs) : 0;
    if (this.progress.started && this.lapValid && currentLapTimeMs - this.lastGhostRecordMs >= 50) {
      this.currentGhost.push({ t: currentLapTimeMs, s: trackS, pos, quat, steer, speedMs });
      this.lastGhostRecordMs = currentLapTimeMs;
    }

    // Live delta vs best lap
    let liveDeltaMs = 0;
    if (this.progress.started && this.lapValid && this.bestLapDistTime.length > 2) {
      const refTime = this.lookupRefTimeAtS(this.progress.distance - (this.progress.lap - 1) * L);
      if (refTime !== null) {
        liveDeltaMs = currentLapTimeMs - refTime;
      }
    }

    return {
      currentLap: this.progress.lap,
      lapStarted: this.progress.started,
      currentLapTimeMs,
      sector1Ms: this.s1Ms,
      sector2Ms: this.s2Ms,
      sector3Ms: this.s1Ms === null ? (this.lastLap?.sector3Ms ?? null) : null,
      currentSector: this.progress.sector,
      lapValid: this.lapValid,
      invalidationReason: this.invalidationReason,
      bestLap: this.bestLap,
      lastLap: this.lastLap,
      liveDeltaMs,
      completedLaps: this.completedLaps,
      offTrackWarningTimer: offTrack ? 1 : 0,
    };
  }

  private linePose(pos: GhostFrame['pos'], quat: GhostFrame['quat'], steer: number, speedMs: number): GhostFrame {
    const a = this.previousPos ?? pos;
    const q = this.previousQuat ?? quat;
    const f = this.progress.fraction;
    const sign = q[0] * quat[0] + q[1] * quat[1] + q[2] * quat[2] + q[3] * quat[3] < 0 ? -1 : 1;
    const rotation = q.map((v, i) => v * (1 - f) + sign * quat[i] * f);
    const norm = Math.hypot(...rotation) || 1;
    return {
      t: 0, s: 0, steer, speedMs,
      pos: a.map((v, i) => v + (pos[i] - v) * f) as GhostFrame['pos'],
      quat: rotation.map(v => v / norm) as GhostFrame['quat'],
    };
  }

  private lookupRefTimeAtS(s: number): number | null {
    const arr = this.bestLapDistTime;
    if (arr.length < 2) return null;
    // Binary search on monotonically increasing s
    let lo = 0;
    let hi = arr.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].s <= s) lo = mid;
      else hi = mid;
    }
    const a = arr[lo];
    const b = arr[hi];
    if (b.s <= a.s) return a.tMs;
    const t = Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s)));
    return a.tMs + (b.tMs - a.tMs) * t;
  }
}
