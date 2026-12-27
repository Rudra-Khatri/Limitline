import * as THREE from 'three';
import type { VehicleTelemetry } from '../core/types';
import { PHYSICS_HZ } from '../physics/vehiclePhysics';

const RATE = PHYSICS_HZ / 2;
const CAPACITY = 30 * RATE + 1;
const fields = ['time', 'trackS', 'steerAngleRad', 'speedMs', 'speedKmh', 'rpm', 'brake', 'throttle',
  'gear', 'fuelKg'] as const;
const wheelFields = ['suspensionCompression', 'steerAngleRad', 'angularVelocity'] as const;
const stride = 13 + 10 + fields.length + 1 + 4 * (wheelFields.length + 1);

type Driver = { physics: { telemetry: VehicleTelemetry } };

function writeCar(data: Float32Array, offset: number, car: VehicleTelemetry, previous: number) {
  const { position, orientation, velocity } = car;
  let i = offset;
  data[i++] = position.x;
  data[i++] = position.y;
  data[i++] = position.z;
  data[i++] = orientation.x;
  data[i++] = orientation.y;
  data[i++] = orientation.z;
  data[i++] = orientation.w;
  data[i++] = velocity.x;
  data[i++] = velocity.y;
  data[i++] = velocity.z;
  for (const key of fields) data[i++] = car[key];
  data[i++] = Number(car.pitLimiterActive);
  for (const value of car.damage.panels) data[i++] = value;
  for (const value of car.damage.suspension) data[i++] = value;
  data[i++] = car.damage.frontWing;
  data[i++] = car.damage.rearWing;
  data[i++] = car.damage.floor;
  for (const wheel of car.wheels) {
    for (const key of wheelFields) data[i++] = wheel[key];
    // Integrate unwrapped angles so seeking backwards gives the same wheel pose.
    data[i] = previous < 0 ? 0 : data[previous + i - offset] + wheel.angularVelocity / RATE;
    i++;
  }
}

export function replayCar(car: VehicleTelemetry) {
  return {
    ...car, position: new THREE.Vector3(), orientation: new THREE.Quaternion(), velocity: new THREE.Vector3(),
    wheels: car.wheels.map(w => ({ ...w })) as VehicleTelemetry['wheels'],
    damage: { ...car.damage, panels: car.damage.panels.slice(),
      suspension: [...car.damage.suspension] as VehicleTelemetry['damage']['suspension'] },
    spin: [0, 0, 0, 0],
  };
}

export class Replay {
  private data = new Float32Array(0);
  private width = 0;
  private count = 0;
  private tick = 0;
  get duration() { return Math.max(0, Math.min(this.count, CAPACITY) - 1) / RATE; }

  reset() {
    this.count = this.tick = 0;
  }

  record(player: VehicleTelemetry, rivals: Driver[]) {
    if (this.tick++ % (PHYSICS_HZ / RATE)) return;
    const width = stride * (1 + rivals.length);
    if (this.width !== width) {
      this.width = width;
      this.data = new Float32Array(width * CAPACITY);
      this.count = 0;
    }
    const start = this.count % CAPACITY * width;
    const previous = this.count ? (this.count - 1) % CAPACITY * width : -1;
    writeCar(this.data, start, player, previous);
    for (let i = 0; i < rivals.length; i++) {
      const offset = (i + 1) * stride;
      writeCar(this.data, start + offset, rivals[i].physics.telemetry, previous + offset);
    }
    this.count++;
  }

  sample(seconds: number, index: number, car: ReturnType<typeof replayCar>) {
    if (!this.count || index * stride >= this.width) return;
    const frame = Math.max(0, this.count - CAPACITY) + THREE.MathUtils.clamp(seconds, 0, this.duration) * RATE;
    const first = Math.min(this.count - 1, Math.floor(frame));
    const alpha = frame - first;
    let a = first % CAPACITY * this.width + index * stride;
    let b = Math.min(first + 1, this.count - 1) % CAPACITY * this.width + index * stride;
    const data = this.data;
    const next = () => THREE.MathUtils.lerp(data[a++], data[b++], alpha);
    car.position.set(next(), next(), next());
    car.orientation.fromArray(data, a).normalize().slerp(this.rotation.fromArray(data, b).normalize(), alpha);
    a += 4;
    b += 4;
    car.velocity.set(next(), next(), next());
    for (const key of fields) car[key] = next();
    car.gear = Math.round(car.gear);
    car.pitLimiterActive = next() >= 0.5;
    for (let i = 0; i < 6; i++) car.damage.panels[i] = next();
    for (let i = 0; i < 4; i++) car.damage.suspension[i] = next();
    car.damage.frontWing = next();
    car.damage.rearWing = next();
    car.damage.floor = next();
    for (let i = 0; i < 4; i++) {
      for (const key of wheelFields) car.wheels[i][key] = next();
      car.spin[i] = next();
    }
  }

  private rotation = new THREE.Quaternion();
}
