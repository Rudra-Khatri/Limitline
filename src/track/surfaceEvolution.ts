import { clamp } from '../core/math';
import type { VehicleTelemetry } from '../core/types';

// The same lap-space cells drive tyre grip and the diffuse/roughness mask.
// 32 columns across the road, one row per two metres along the lane.
export class SurfaceEvolution {
  readonly columns = 32;
  readonly rows: number;
  readonly rubber: Float32Array;
  readonly pixels: Uint8Array<ArrayBuffer>;
  private dirty = false;
  private nextUpload = 0;
  private base = 0.68;

  constructor(readonly length: number) {
    this.rows = Math.min(4096, Math.max(1,Math.round(length / 2)));
    this.rubber = new Float32Array(this.rows * this.columns);
    this.pixels = new Uint8Array(this.rubber.length);
  }

  reset(finish?: string) {
    this.base = finish === 'fresh' ? 0.12 : finish === 'weathered' ? 0.43 : 0.68;
    this.rubber.fill(0);
    this.dirty = true;
    this.nextUpload = 0;
  }

  private row(s: number) {
    return (Math.floor(s / this.length * this.rows) % this.rows + this.rows) % this.rows;
  }

  private column(offset: number, width: number) {
    return clamp(Math.floor((0.5 + offset / width) * this.columns), 0, this.columns-1);
  }

  pass(car: Pick<VehicleTelemetry,'speedMs'|'trackOffset'|'trackS'|'wheels'>, width: number, dt: number, wetness: number) {
    if (car.speedMs < 2) return;
    const row = this.row(car.trackS) * this.columns;
    const travel = Math.min(1, car.speedMs * dt * this.rows / this.length);
    for (let i=0; i<car.wheels.length; i++) {
      const wheel = car.wheels[i];
      if (!wheel.grounded || (wheel.surface !== 'asphalt' && wheel.surface !== 'rubbered')) continue;
      const center = this.column(car.trackOffset + (i%2 ? 0.81 : -0.81),width);
      const deposit = travel * (0.012 + 0.025 * clamp((wheel.slipPowerW ?? 0)/12000,0,1));
      for (let j=Math.max(0,center-1); j<=Math.min(this.columns-1,center+1); j++) {
        const value = this.rubber[row+j];
        const change = deposit * ((1-wetness)*(1-value) - wetness*value*1.8);
        this.rubber[row+j] = clamp(value + change * (j===center ? 1 : 0.45),0,1);
      }
      this.dirty = true;
    }
  }

  grip(s: number, offset: number, width: number, line: number) {
    const column = this.column(offset,width);
    const cell = this.rubber[this.row(s)*this.columns+column];
    const initial = this.base * line;
    return initial + (1-initial)*cell;
  }

  upload(time: number) {
    if (!this.dirty || (time < this.nextUpload && time >= this.nextUpload-0.4)) return false;
    for (let i=0; i<this.pixels.length; i++) this.pixels[i] = Math.round(255*this.rubber[i]);
    this.nextUpload = time + 0.4;
    this.dirty = false;
    return true;
  }
}
