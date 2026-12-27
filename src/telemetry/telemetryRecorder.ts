import { RAD_TO_DEG } from '../core/math';
import type { TelemetrySample, VehicleTelemetry } from '../core/types';

export class TelemetryRecorder {
  private samples: TelemetrySample[] = [];
  private lastSampleTimeMs = -100;
  private readonly sampleIntervalMs = 50; // 20 Hz clean lap telemetry

  public reset(): void {
    this.samples = [];
    this.lastSampleTimeMs = -100;
  }

  public record(lapTimeMs: number, t: VehicleTelemetry, raceStation = t.trackS): void {
    if (lapTimeMs - this.lastSampleTimeMs < this.sampleIntervalMs) return;
    this.lastSampleTimeMs = lapTimeMs;

    this.samples.push({
      lapTime: Number((lapTimeMs / 1000).toFixed(3)),
      trackS: Number(raceStation.toFixed(1)),
      speedKmh: Number(t.speedKmh.toFixed(1)),
      rpm: Math.round(t.rpm),
      gear: t.gear,
      throttle: Number(t.throttle.toFixed(3)),
      brake: Number(t.brake.toFixed(3)),
      steer: Number(t.steerInput.toFixed(3)),
      longG: Number(t.longG.toFixed(2)),
      latG: Number(t.latG.toFixed(2)),
      downforceN: Math.round(t.downforceFrontN + t.downforceRearN),
      rideHeightFrontMm: Number(t.rideHeightFrontMm.toFixed(1)),
      rideHeightRearMm: Number(t.rideHeightRearMm.toFixed(1)),
      flTempC: Number(t.wheels[0].surfaceTempC.toFixed(1)),
      frTempC: Number(t.wheels[1].surfaceTempC.toFixed(1)),
      rlTempC: Number(t.wheels[2].surfaceTempC.toFixed(1)),
      rrTempC: Number(t.wheels[3].surfaceTempC.toFixed(1)),
      flSlipDeg: Number((t.wheels[0].slipAngleRad * RAD_TO_DEG).toFixed(2)),
      frSlipDeg: Number((t.wheels[1].slipAngleRad * RAD_TO_DEG).toFixed(2)),
      rlSlipDeg: Number((t.wheels[2].slipAngleRad * RAD_TO_DEG).toFixed(2)),
      rrSlipDeg: Number((t.wheels[3].slipAngleRad * RAD_TO_DEG).toFixed(2)),
      flLoadN: Math.round(t.wheels[0].normalLoadN),
      frLoadN: Math.round(t.wheels[1].normalLoadN),
      rlLoadN: Math.round(t.wheels[2].normalLoadN),
      rrLoadN: Math.round(t.wheels[3].normalLoadN),
      flBrakeTempC: Math.round(t.wheels[0].brakeTempC),
      frBrakeTempC: Math.round(t.wheels[1].brakeTempC),
      fuelKg: Number(t.fuelKg.toFixed(2)),
    });
  }

  public snapshot(): TelemetrySample[] {
    return [...this.samples];
  }

  private static readonly CSV_HEADER =
    'lapTime,trackS,speedKmh,rpm,gear,throttle,brake,steer,longG,latG,downforceN,rideHeightFrontMm,rideHeightRearMm,flTempC,frTempC,rlTempC,rrTempC,flSlipDeg,frSlipDeg,rlSlipDeg,rrSlipDeg,flLoadN,frLoadN,rlLoadN,rrLoadN,flBrakeTempC,frBrakeTempC,fuelKg';

  public static exportCsv(samples: TelemetrySample[]): string {
    if (samples.length === 0) return TelemetryRecorder.CSV_HEADER;
    const keys = Object.keys(samples[0]) as (keyof TelemetrySample)[];
    const lines = [keys.join(',')];
    for (const row of samples) {
      lines.push(keys.map((k) => row[k]).join(','));
    }
    return lines.join('\n');
  }
}
