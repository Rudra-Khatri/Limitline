import { clamp, smoothstep } from '../core/math';
import type { VehicleTelemetry, WheelTelemetry } from '../core/types';

// Match the axes of the resultant force ellipse in evaluateTyre.
export const LONG_AXIS = 1.05;
export const LAT_AXIS = 1.03;

export function gripUse(w: WheelTelemetry): number {
  const capacity = w.normalLoadN * w.effectiveMu;
  return w.grounded && capacity > 0 ? Math.hypot(w.longForceN / LONG_AXIS, w.latForceN / LAT_AXIS) / capacity : 0;
}

// Signed lateral support and braking effort in the chassis frame. Use a
// minimum reference load so a single skimming tyre cannot give a full cue.
export function gtContactPressure(car: VehicleTelemetry, out = { lateral: 0, braking: 0, total: 0 }) {
  let right = 0, forward = 0, support = 0;
  for (let i = 0; i < car.wheels.length; i++) {
    const w = car.wheels[i];
    if (!w.grounded || w.normalLoadN <= 0) continue;
    const s = Math.sin(w.steerAngleRad), c = Math.cos(w.steerAngleRad);
    right += w.latForceN * c + w.longForceN * s;
    forward += w.longForceN * c - w.latForceN * s;
    support += w.normalLoadN;
  }
  const scale = smoothstep(1, 8, car.speedMs) / (1.35 * Math.max(12000, support));
  const lateral = clamp(right * scale, -1, 1);
  const braking = car.gear < 0 ? 0 : clamp(-forward * scale, 0, 1) * smoothstep(0, 0.12, car.brake);
  out.lateral = lateral;
  out.braking = braking;
  out.total = Math.min(1, Math.sqrt(lateral * lateral + braking * braking));
  return out;
}
