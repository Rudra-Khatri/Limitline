import * as THREE from 'three';
import { clamp, quatInvRotateVec3, vec3 } from '../core/math';
import type { GroundQueryFn, VehiclePhysics } from '../physics/vehiclePhysics';

const CAPACITY = 72;
const paints = [0x383a40, 0xc6ced5, 0x191a1e, 0xa62c19, 0x707782];
const local = vec3();

function fragment() {
  return {
    position: new THREE.Vector3(), velocity: new THREE.Vector3(),
    rotation: new THREE.Euler(), spin: new THREE.Vector3(),
    size: new THREE.Vector3(), color: new THREE.Color(),
    owner: undefined as VehiclePhysics | undefined,
    age: 0, floor: 0, station: 0, sampleIn: 0, hazardous: false,
  };
}
type Piece = ReturnType<typeof fragment>;

// Trim and composite shards have their own thickness and closed faces.
// No cuts or missing faces are needed in the low-poly car shell.
function shardGeometry() {
  const outline = [[-.54, -.41], [.08, -.5], [.5, -.18], [.35, .12],
    [.47, .26], [-.15, .48], [-.46, .17]];
  const vertices: number[] = [], triangles: number[] = [];
  const n = outline.length;
  for (const y of [-.5, .5]) {
    for (const [x, z] of outline) vertices.push(x, y + x * z * 2, z);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    triangles.push(i, i + n, j, j, i + n, j + n);
    if (i > 0 && j > 0) triangles.push(0, i, j, n, j + n, i + n);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  return geometry;
}

export class CarDebris {
  readonly root = new THREE.InstancedMesh(shardGeometry(),
    new THREE.MeshStandardMaterial({ roughness: .48, metalness: .28, flatShading: true }), CAPACITY);
  private readonly pieces = Array.from({ length: CAPACITY }, fragment);
  private readonly pose = new THREE.Object3D();
  private readonly seen = new WeakSet<object>();
  private cursor = 0;

  constructor() {
    this.root.count = 0;
    this.root.frustumCulled = false;
    this.root.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }

  private emit(car: VehiclePhysics) {
    const hit = car.telemetry.impact;
    if (!hit || this.seen.has(hit)) return;
    this.seen.add(hit);
    if (car.assists.carDamage === false || hit.closingSpeedMs <= 3.5) return;
    // Each side of a car-to-car hit absorbs half the collision work.
    const work = hit.normalImpulseNs * hit.closingSpeedMs * (hit.barrier ? .5 : .25);
    if (work < 5500) return;
    const strength = clamp(Math.sqrt(work / 140000), .15, 1);
    const count = Math.round(3 + 11 * strength);
    const side = (car.position.x - hit.x) * hit.nx + (car.position.z - hit.z) * hit.nz < 0 ? -1 : 1;
    const nx = hit.nx * side, nz = hit.nz * side;
    for (let i = 0; i < count; i++) {
      const f = this.pieces[this.cursor++ % CAPACITY];
      const angle = i * 2.4 + hit.time;
      const across = Math.cos(angle) * (4 + strength * 8);
      const away = 1 + strength * (2 + Math.sin(angle));
      f.owner = car;
      f.age = f.sampleIn = 0;
      f.station = car.telemetry.trackS;
      f.floor = hit.y - .28;
      f.position.set(hit.x + nx * .14, hit.y + .1, hit.z + nz * .14);
      f.velocity.set(.42 * car.velocity.x + nx * away - nz * across,
        2 + strength * (3 + 2 * Math.cos(angle * 2)),
        .42 * car.velocity.z + nz * away + nx * across);
      f.rotation.set(angle, angle * .7, 0);
      f.spin.set(7 + i, across, 12 - 2 * i);
      const length = i % 4 === 0 ? .16 + .37 * strength : .08 + .1 * strength;
      f.size.set(length, .018 + .04 * length, length * (.32 + .07 * (i % 3)));
      f.color.setHex(paints[i % paints.length]);
      f.hazardous = length >= .32;
    }
  }

  private strikeFloor(f: Piece, car: VehiclePhysics) {
    if (car.assists.carDamage === false || (car === f.owner && f.age < 1)) return;
    const p = car.position;
    const dx = f.position.x - p.x, dz = f.position.z - p.z;
    if (dx * dx + dz * dz > 6.25) return;
    local.x = dx;
    local.y = f.position.y - p.y;
    local.z = dz;
    quatInvRotateVec3(local, car.orientation, local);
    if (Math.abs(local.x) > .86 || Math.abs(local.z) > 1.85 ||
        Math.abs(local.y + car.restCgHeight - .06) > .10) return;
    const speed = Math.hypot(car.velocity.x - f.velocity.x, car.velocity.z - f.velocity.z);
    if (speed < 10) return;
    // A large fragment can scrape the floor once. No steering impulse.
    const loss = clamp(.5 * f.size.x * speed ** 2 / 3300, .01, .12);
    car.damage.floor += (1 - car.damage.floor) * loss;
    car.telemetry.damage.floor = car.damage.floor;
    f.hazardous = false;
    f.velocity.set(car.velocity.x * .25, 2, car.velocity.z * .25);
    f.spin.set(7, 4, -6);
    f.sampleIn = 0;
  }

  step(cars: readonly VehiclePhysics[], dt: number, ground: GroundQueryFn) {
    for (const car of cars) this.emit(car);
    if (!this.cursor) return;
    for (const f of this.pieces) {
      if (!f.owner) continue;
      f.age += dt;
      if (f.age >= 12) { f.owner = undefined; continue; }
      const { position: p, velocity: v, rotation, spin } = f;
      if (v.lengthSq() > 0) {
        v.y -= 9.81 * dt;
        v.multiplyScalar(1 / (1 + .045 * v.length() * dt));
        p.addScaledVector(v, dt);
        rotation.x += spin.x * dt;
        rotation.y += spin.y * dt;
        rotation.z += spin.z * dt;
        f.sampleIn -= dt;
        if (f.sampleIn <= 0) {
          const road = ground(p.x, p.z, f.station, undefined, f.floor);
          f.station = road.trackS;
          f.floor = road.groundY + .026;
          f.sampleIn = 1 / 30;
        }
        if (p.y <= f.floor && v.y < 0) {
          p.y = f.floor;
          v.y *= -.35;
          const friction = Math.max(0, 1 - 2 * v.y / Math.max(.01, Math.hypot(v.x, v.z)));
          v.x *= friction;
          v.z *= friction;
          spin.multiplyScalar(.6);
          if (v.lengthSq() < .16) {
            v.setScalar(0);
            rotation.set(0, rotation.y, 0);
          }
        }
      }
      if (f.hazardous && f.age < 11 && p.y < f.floor + .08) {
        for (const car of cars) {
          this.strikeFloor(f, car);
          if (!f.hazardous) break;
        }
      }
    }
  }

  render() {
    if (!this.cursor) return;
    let count = 0;
    for (const f of this.pieces) {
      if (!f.owner) continue;
      this.pose.position.copy(f.position);
      this.pose.rotation.copy(f.rotation);
      this.pose.scale.copy(f.size).multiplyScalar(Math.min(1, 12 - f.age));
      this.pose.updateMatrix();
      this.root.setMatrixAt(count, this.pose.matrix);
      this.root.setColorAt(count++, f.color);
    }
    this.root.count = count;
    if (count) {
      this.root.instanceMatrix.needsUpdate = true;
      this.root.instanceColor!.needsUpdate = true;
    }
  }

  reset() {
    for (const f of this.pieces) f.owner = undefined;
    this.cursor = this.root.count = 0;
  }

  dispose() {
    this.reset();
    this.root.geometry.dispose();
    this.root.material.dispose();
    this.root.dispose();
  }
}
