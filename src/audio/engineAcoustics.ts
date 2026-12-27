import { clamp, lerp, smoothstep } from '../core/math';
import type { Vec3, VehicleTelemetry } from '../core/types';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';

export function createCombustion() {
  return {
    rpm: 0, throttle: 0, ignition: 0,
  };
}

export function combustionState(car: VehicleTelemetry, spec: VehiclePhysicalSpec, out = createCombustion()) {
  const rpm = clamp(car.rpm, spec.idleRpm, spec.limiterRpm + 300);
  out.rpm = clamp((rpm - spec.idleRpm) / (spec.limiterRpm - spec.idleRpm), 0, 1);
  out.throttle = clamp(car.combustionThrottle ?? car.throttle, 0, 1);
  out.ignition = clamp(car.ignitionFraction ?? (1 - (rpm - spec.limiterRpm) / 220), 0, 1);
  return out;
}

export interface AcousticListener {
  position: Vec3;
  right: Vec3;
  velocity: Vec3;
}

export function createPropagation() {
  return {
    pan: 0, level: 0, pitch: 0, lowpass: 0, exhaust: 0,
    groundDelay: 0, groundLevel: 0,
  };
}

export function enginePropagation(car: VehicleTelemetry, listener: AcousticListener, spec: VehiclePhysicalSpec, wetness: number, out = createPropagation()) {
  const q = car.orientation;
  const rearX = 2 * (q.x * q.z + q.w * q.y);
  const rearY = 2 * (q.y * q.z - q.w * q.x);
  const rearZ = 1 - 2 * (q.x * q.x + q.y * q.y);
  const offset = spec.rearAxleFromCgM + 0.32;
  const x = car.position.x + rearX * offset - listener.position.x;
  const y = car.position.y + rearY * offset + 0.12 - listener.position.y;
  const z = car.position.z + rearZ * offset - listener.position.z;
  const distance = Math.max(0.6, Math.hypot(x, y, z));
  const source = (car.velocity.x * x + car.velocity.y * y + car.velocity.z * z) / distance;
  const receiver = (listener.velocity.x * x + listener.velocity.y * y + listener.velocity.z * z) / distance;
  const rearAim = clamp(-(rearX * x + rearY * y + rearZ * z) / distance, -1, 1);
  const sourceHeight = spec.cgHeightM + 0.12;
  const listenerHeight = Math.max(0.16, sourceHeight - y);
  const reflected = Math.hypot(x, z, sourceHeight + listenerHeight);
  out.pan = clamp((x * listener.right.x + y * listener.right.y + z * listener.right.z) / distance, -1, 1);
  out.level = 1 / Math.hypot(1, distance / 7);
  out.pitch = (343 + clamp(receiver, -105, 105)) / (343 + clamp(source, -105, 105));
  out.lowpass = clamp((12500 - 3900 * (1 - rearAim) * 0.5) * Math.exp(-distance / 105), 420, 14000);
  out.exhaust = lerp(0.57, 1, smoothstep(-1, 0.9, rearAim));
  out.groundDelay = clamp((reflected - distance) / 343, 0.0007, 0.035);
  out.groundLevel = (0.14 + wetness * 0.12) * distance / Math.max(distance, reflected);
  return out;
}
