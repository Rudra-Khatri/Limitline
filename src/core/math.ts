import type { Quat, Vec3 } from './types';

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;
export const GRAVITY = 9.80665;

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function vec3Copy(out: Vec3, src: Vec3): Vec3 {
  out.x = src.x;
  out.y = src.y;
  out.z = src.z;
  return out;
}

export function vec3Set(out: Vec3, x: number, y: number, z: number): Vec3 {
  out.x = x;
  out.y = y;
  out.z = z;
  return out;
}

export function vec3AddScaled(out: Vec3, a: Vec3, b: Vec3, scale: number): Vec3 {
  out.x = a.x + b.x * scale;
  out.y = a.y + b.y * scale;
  out.z = a.z + b.z * scale;
  return out;
}

export function vec3Sub(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

export function vec3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vec3Cross(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ax = a.x, ay = a.y, az = a.z;
  const bx = b.x, by = b.y, bz = b.z;
  out.x = ay * bz - az * by;
  out.y = az * bx - ax * bz;
  out.z = ax * by - ay * bx;
  return out;
}

export function vec3Len(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function vec3Normalize(out: Vec3, v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z);
  if (l > 1e-9) {
    const inv = 1 / l;
    out.x = v.x * inv;
    out.y = v.y * inv;
    out.z = v.z * inv;
  } else {
    out.x = 0;
    out.y = 0;
    out.z = 0;
  }
  return out;
}

export function quatIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q.x, q.y, q.z, q.w);
  if (l > 1e-9) {
    const inv = 1 / l;
    q.x *= inv;
    q.y *= inv;
    q.z *= inv;
    q.w *= inv;
  } else {
    q.x = 0;
    q.y = 0;
    q.z = 0;
    q.w = 1;
  }
  return q;
}

/**
 * Rotate vector v by quaternion q: v' = q * v * q^-1
 */
export function quatRotateVec3(out: Vec3, q: Quat, v: Vec3): Vec3 {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const vx = v.x, vy = v.y, vz = v.z;

  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;

  out.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  out.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  out.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
  return out;
}

/**
 * Rotate vector v by inverse of unit quaternion q (conjugate).
 */
export function quatInvRotateVec3(out: Vec3, q: Quat, v: Vec3): Vec3 {
  const qx = -q.x, qy = -q.y, qz = -q.z, qw = q.w;
  const vx = v.x, vy = v.y, vz = v.z;

  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;

  out.x = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  out.y = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  out.z = iz * qw + iw * -qz + ix * -qy - iy * -qx;
  return out;
}

/**
 * Integrate orientation quaternion given world-space angular velocity omega over dt.
 */
export function quatIntegrateWorld(q: Quat, omegaWorld: Vec3, dt: number): void {
  const ox = omegaWorld.x, oy = omegaWorld.y, oz = omegaWorld.z;
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const halfDt = 0.5 * dt;

  // dq/dt = 0.5 * omega_quat * q
  q.x += halfDt * (ox * qw + oy * qz - oz * qy);
  q.y += halfDt * (oy * qw + oz * qx - ox * qz);
  q.z += halfDt * (oz * qw + ox * qy - oy * qx);
  q.w += halfDt * (-ox * qx - oy * qy - oz * qz);
  quatNormalize(q);
}

export function quatFromYawPitchRoll(yaw: number, pitch: number, roll: number): Quat {
  const cy = Math.cos(yaw * 0.5);
  const sy = Math.sin(yaw * 0.5);
  const cp = Math.cos(pitch * 0.5);
  const sp = Math.sin(pitch * 0.5);
  const cr = Math.cos(roll * 0.5);
  const sr = Math.sin(roll * 0.5);

  // Chassis axes are yaw about +Y, pitch about local +X, and roll about local +Z.
  return {
    w: cy * cp * cr + sy * sp * sr,
    x: cy * sp * cr + sy * cp * sr,
    y: sy * cp * cr - cy * sp * sr,
    z: cy * cp * sr - sy * sp * cr,
  };
}

export function formatLapTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '--:--.---';
  const totalMs = Math.round(ms);
  const minutes = Math.floor(totalMs / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const millis = totalMs % 1000;
  return `${minutes}:${seconds.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

export function formatDelta(ms: number): string {
  if (!Number.isFinite(ms)) return '+0.000';
  const sign = ms >= 0 ? '+' : '-';
  const abs = Math.abs(ms) / 1000;
  return `${sign}${abs.toFixed(3)}`;
}
