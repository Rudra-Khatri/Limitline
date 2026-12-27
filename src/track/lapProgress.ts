import type { TrackSpline } from './trackSpline';

type Crossing = 'start' | 's1' | 's2' | 'lap';

/** Keep the signed number of trips across the seam separate from scored laps.
 * Reversing across the line must cost distance, even after taking the flag. */
export class LapProgress {
  private station = 0;
  private turns = 0;
  private previousMs = 0;
  public started = true;
  public lap = 1;
  public sector: 1 | 2 | 3 = 1;
  public crossingMs = 0;
  public fraction = 0;

  constructor(private readonly track: Pick<TrackSpline, 'sectorSplits' | 'totalLength'>) {}

  public reset(station: number, timeMs: number, waitForStart: boolean): void {
    this.station = station;
    this.turns = waitForStart ? -1 : 0;
    this.previousMs = this.crossingMs = timeMs;
    this.started = !waitForStart;
    this.lap = this.sector = 1;
    this.fraction = 0;
  }

  public get distance(): number {
    return this.turns * this.track.totalLength + this.station;
  }

  public plausibleDuration(timeMs: number): boolean {
    // Scale the old 15-second minimum for short Studio circuits using 150 m/s.
    return timeMs >= Math.min(15000, this.track.totalLength * 1000 / 150);
  }

  public update(station: number, timeMs: number): Crossing | undefined {
    const length = this.track.totalLength;
    const before = this.distance;
    const startMs = this.previousMs;
    const step = station - this.station;
    if (step < -length / 2) this.turns++;
    else if (step > length / 2) this.turns--;
    this.station = station;
    this.previousMs = timeMs;

    const gate = !this.started ? 0 : (this.lap - 1) * length +
      (this.sector === 3 ? length : this.track.sectorSplits[this.sector - 1]);
    const after = this.distance;
    if (before >= gate || after < gate) return;
    this.fraction = (gate - before) / (after - before);
    this.crossingMs = startMs + (timeMs - startMs) * this.fraction;
    if (!this.started) {
      this.started = true;
      return 'start';
    }
    if (this.sector === 3) {
      this.lap++;
      this.sector = 1;
      return 'lap';
    }
    if (this.sector === 1) {
      this.sector = 2;
      return 's1';
    }
    this.sector = 3;
    return 's2';
  }
}
