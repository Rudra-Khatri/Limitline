import { RainField } from './rain';
import * as THREE from 'three';
import { clamp, smoothstep } from '../core/math';
import type { CollisionScrape, VehicleImpact, VehicleTelemetry } from '../core/types';
import type { GroundQueryFn } from '../physics/vehiclePhysics';
import { VALLEY_SUN_DIRECTION } from './valleySky';
import { GT_R_SPEC } from '../physics/vehicleConfig';
import { TyreSmoke } from './tyreSmoke';
import { useVertexCoverage, wheelOffsets } from './tyreEffects';

type ParticleKind = 'dust' | 'spray' | 'spark' | 'impactSpark' | 'chip' | 'scuff';

interface ParticleSlot {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  size: number;
  heat: number;
  turbulence: number;
  floor: number;
  spin: number;
  opacity: number;
  kind: ParticleKind;
}

function cloudTexture(): THREE.DataTexture {
  const size = 64;
  const pixels = new Uint8Array(size * size * 4);
  const hash = (x: number, y: number) => {
    const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
  };
  const noise = (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const u = smoothstep(0, 1, x - ix), v = smoothstep(0, 1, y - iy);
    const a = THREE.MathUtils.lerp(hash(ix, iy), hash(ix + 1, iy), u);
    const b = THREE.MathUtils.lerp(hash(ix, iy + 1), hash(ix + 1, iy + 1), u);
    return THREE.MathUtils.lerp(a, b, v);
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size, v = (y + 0.5) / size;
      const lumps = noise(u * 6, v * 6) * 0.64 + noise(u * 14, v * 14) * 0.25 + noise(u * 30, v * 30) * 0.11;
      const distance = Math.hypot(u - 0.5, v - 0.5) * 2;
      const alpha = (1 - smoothstep(0.18, 0.96, distance)) * (0.2 + 0.8 * lumps);
      // Cache a soft, directional light scattering profile in the texture.
      const light = smoothstep(0.02, 0.9, 0.57 + (v - u) * 0.61 + (lumps - 0.5) * 0.25);
      const shade = Math.round(179 + 76 * light);
      pixels.set([shade, shade, shade, Math.round(alpha * 255)], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** Soft, pooled billboards for tyre smoke, water spray, runoff dust and floor sparks. */
export class ParticleSystem {
  public readonly mesh: THREE.InstancedMesh;
  readonly smoke = new TyreSmoke();
  private readonly rain = new RainField();
  private readonly capacity = 260;
  private readonly slots: ParticleSlot[] = [];
  private readonly coverage = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity), 1);
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private readonly q = new THREE.Quaternion();
  private readonly point = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly sunlight = new THREE.Vector3();
  private readonly viewRotation = new THREE.Quaternion();
  private readonly sparkVelocity = new THREE.Vector3();
  private readonly corners: THREE.Vector3[];
  private seenImpacts = new WeakSet<VehicleImpact>();
  private cursor = 0;
  private emitAccum = 0;

  constructor(spec = GT_R_SPEC, private readonly ground?: GroundQueryFn) {
    this.corners = wheelOffsets(spec);
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.setAttribute('coverage', this.coverage.setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.MeshBasicMaterial({
      map: cloudTexture(), transparent: true, depthWrite: false, alphaTest: 0.005,
    });
    useVertexCoverage(material);
    this.mesh = new THREE.InstancedMesh(geometry, material, this.capacity);
    this.mesh.add(this.rain.mesh, this.smoke.mesh);
    this.mesh.name = 'Tyre smoke and spray';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Initialize the color buffer before the mesh first compiles.
    this.mesh.setColorAt(0, this.color.setHex(0xffffff));
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    for (let i = 0; i < this.capacity; i++) {
      this.slots.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, maxAge: 0,
        size: 0, heat: 0, turbulence: 0, floor: 0, spin: 0, opacity: 0, kind: 'dust' });
    }
  }

  public reset(): void {
    this.smoke.reset();
    this.rain.mesh.visible = false;
    for (const slot of this.slots) slot.maxAge = 0;
    this.mesh.count = 0;
    this.cursor = 0;
    this.emitAccum = 0;
    this.seenImpacts = new WeakSet();
  }

  private spawn(telemetry: VehicleTelemetry, kind: ParticleKind, intensity: number): void {
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % this.capacity;
    const spark = kind === 'spark';
    const spray = kind === 'spray';
    const speedShare = spark ? 0.42 : spray ? 0.30 : 0.08;
    const wake = !spark ? Math.min(telemetry.speedMs * (spray ? 0.04 : 0.016), 2.0) : 0;
    slot.x = telemetry.position.x + this.point.x + (Math.random() - 0.5) * 0.24;
    const contactHeight = telemetry.position.y + this.point.y;
    slot.floor = spark ? contactHeight - 0.04 :
      this.ground?.(slot.x, telemetry.position.z + this.point.z, telemetry.trackS)?.groundY ?? contactHeight;
    slot.y = Math.max(contactHeight, slot.floor) + 0.11;
    slot.z = telemetry.position.z + this.point.z + (Math.random() - 0.5) * 0.24;
    slot.vx = telemetry.velocity.x * speedShare - this.forward.x * wake + (Math.random() - 0.5) * 1.35;
    slot.vz = telemetry.velocity.z * speedShare - this.forward.z * wake + (Math.random() - 0.5) * 1.35;
    slot.heat = 0;
    slot.turbulence = (Math.random() - 0.5) * 2;
    slot.vy = spark ? 1.3 + Math.random() * 2 : (spray ? 0.9 : 0.23) + Math.random() * 0.52;
    slot.age = 0;
    slot.maxAge = (spark ? 0.27 : spray ? 0.59 : 1.03) * (0.85 + Math.random() * 0.30);
    slot.size = (spark ? 0.24 : 0.85 + intensity * 0.65) * (0.78 + Math.random() * 0.43);
    slot.opacity = spark ? 1 : (0.13 + 0.41 * intensity) * (spray ? 0.64 : 1);
    slot.spin = (Math.random() - 0.5) * Math.PI * 2;
    slot.kind = kind;
  }

  private emit(telemetry: VehicleTelemetry, wetness: number, corners: readonly THREE.Vector3[]): void {
    const orientation = telemetry.orientation;
    this.q.set(orientation.x, orientation.y, orientation.z, orientation.w);
    this.forward.set(0, 0, -1).applyQuaternion(this.q);
    for (let i = 0; i < 4; i++) {
      const wheel = telemetry.wheels[i];
      if (!wheel.grounded) continue;
      const speed = telemetry.speedMs;
      const dust = wheel.surface === 'grass' || wheel.surface === 'gravel' || wheel.surface === 'dirt';
      if (!dust && wetness <= .26) continue;
      const intensity = dust ? smoothstep(3, 27, speed)
        : smoothstep(13, 51, speed) * smoothstep(.25, .90, wetness) * (i < 2 ? .55 : 1);
      if (intensity < 0.17) continue;
      this.point.copy(corners[i]).applyQuaternion(this.q);
      this.spawn(telemetry, dust ? 'dust' : 'spray', intensity);
    }
  }

  private spawnCollision(contact: VehicleImpact | CollisionScrape, kind: 'impactSpark' | 'chip' | 'scuff',
    count: number, tangentSpeed: number, normalSpeed: number, floor: number, normalDrift = 0): void {
    for (let i = 0; i < count; i++) {
      const slot = this.slots[this.cursor];
      this.cursor = (this.cursor + 1) % this.capacity;
      const spark = kind === 'impactSpark';
      const scuff = kind === 'scuff';
      const bodywork = contact.material === 'bodywork';
      const tangentOffset = (Math.random() - 0.5) * (bodywork ? 0.6 : 0.21);
      const outward = normalDrift + normalSpeed * (0.28 + Math.random() * 0.72);
      const along = tangentSpeed * (0.24 + Math.random() * 0.32) + (Math.random() - 0.5) * (bodywork ? 12 : 4.2);
      slot.x = contact.x + contact.nx * 0.03 - contact.nz * tangentOffset;
      slot.y = contact.y + (Math.random() - 0.5) * 0.06;
      slot.z = contact.z + contact.nz * 0.03 + contact.nx * tangentOffset;
      slot.vx = contact.nx * outward - contact.nz * along;
      slot.vz = contact.nz * outward + contact.nx * along;
      slot.vy = scuff ? 0.9 + Math.random() * 1.8 : (Math.random() - 0.25) * (spark ? 5.6 : 4.5);
      slot.age = 0;
      slot.maxAge = spark ? 0.12 + Math.random() * 0.20 : 0.24 + Math.random() * 0.29;
      slot.size = spark ? 0.035 + Math.random() * 0.024
        : scuff ? 0.24 + Math.random() * 0.23 : 0.075 + Math.random() * 0.08;
      slot.opacity = spark ? 1 : scuff ? 0.53 : 0.88;
      slot.heat = 0;
      slot.turbulence = (Math.random() - 0.5) * 2;
      slot.floor = floor;
      slot.spin = (Math.random() - 0.5) * 8;
      slot.kind = kind;
    }
  }

  private emitCollision(car: VehicleTelemetry, quality: 1 | 2, wetness: number, scrapeTick: boolean): void {
    const hit = car.impact;
    if (hit && car.time - hit.time < 0.13 && !this.seenImpacts.has(hit)) {
      this.seenImpacts.add(hit);
      const energy = 0.5 * hit.normalImpulseNs * hit.closingSpeedMs;
      const sparks = hit.material === 'guardrail' || (hit.material === 'concrete' && hit.slidingSpeedMs > 6);
      const severity = smoothstep(900, 40000, energy);
      const gtPanel = hit.material === 'bodywork' || hit.material === 'concrete';
      const count = sparks
        ? Math.round((3 + 11 * severity) * smoothstep(150, 2200, energy) * (1 - wetness * 0.55))
        : Math.round(6 * smoothstep(7000, 46000, energy));
      const scuffCount = gtPanel ? Math.round((3 + severity * 5) * smoothstep(1300, 4500, energy) *
        (1 - wetness * 0.6)) : 0;
      if (count > 0 || scuffCount > 0) {
        const along = clamp(car.velocity.z * hit.nx - car.velocity.x * hit.nz, -36, 36);
        const normalDrift = hit.barrier ? 0 : 0.65 * (car.velocity.x * hit.nx + car.velocity.z * hit.nz);
        const floor = this.ground?.(hit.x, hit.z, car.trackS, undefined, hit.y)?.groundY ?? hit.y - 0.3;
        const detail = quality === 2 ? 1 : 0.5;
        if (!sparks) {
          this.spawnCollision(hit, 'chip', Math.ceil(count * detail),
            along, clamp(hit.closingSpeedMs * 0.41, 1.3, 10), floor, normalDrift);
        }
        this.spawnCollision(hit, 'scuff', Math.ceil(scuffCount * detail), along, 0.75, floor, normalDrift);
        if (sparks && quality === 2 && severity > 0.65) {
          this.spawnCollision(hit, 'chip', Math.ceil(severity * 4), clamp(along, -25, 25), 4, floor);
        }
      }
    }
    const scrape = car.collisionScrape;
    if (!scrapeTick || !scrape || car.time - scrape.time > 0.05 || scrape.material !== 'bodywork') return;
    const intensity = scrape.intensity * smoothstep(3, 17, Math.abs(scrape.speedMs)) * (1 - 0.7 * wetness);
    if (intensity < 0.12) return;
    const along = car.velocity.z * scrape.nx - car.velocity.x * scrape.nz;
    this.spawnCollision(scrape, 'scuff', Math.ceil(intensity * (quality === 2 ? 5 : 2)),
      clamp(along, -40, 40), 0.7, scrape.y - 0.25);
  }

  public update(telemetry: VehicleTelemetry, dt: number, quality: 0 | 1 | 2,
    camera: THREE.Camera, wetness: number,
    opponents?: Iterable<{ physics: { telemetry: VehicleTelemetry }; wheelOffsets?: readonly THREE.Vector3[]; poseFresh?: boolean }>,
    smokeEnabled = quality > 0, rainEnabled = quality > 0, limit = quality === 2 ? 200 : 140, sun = VALLEY_SUN_DIRECTION): void {
    const showSmoke = smokeEnabled && quality > 0;
    const showRain = rainEnabled && quality > 0;
    if (!showSmoke && !showRain) {
      if (this.mesh.visible) this.reset();
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    this.rain.update(camera, dt, wetness, showRain ? Math.max(1, quality) : 0);
    if (!showSmoke) {
      this.smoke.reset();
      if (this.mesh.count > 0) {
        for (const slot of this.slots) slot.maxAge = 0;
        this.mesh.count = 0;
      }
      return;
    }
    this.smoke.begin(dt, limit, sun, camera);
    this.smoke.emit(telemetry, this.corners, dt, wetness);
    const interval = quality === 2 ? 0.027 : 0.052;
    this.emitAccum += dt;
    this.viewRotation.copy(camera.quaternion).invert();
    this.sunlight.copy(VALLEY_SUN_DIRECTION).applyQuaternion(this.viewRotation);
    const lightingAngle = Math.atan2(this.sunlight.y, this.sunlight.x) - Math.PI * 0.75;

    const emitTick = this.emitAccum >= interval;
    if (emitTick) {
      this.emitAccum %= interval;
      this.emit(telemetry, wetness, this.corners);
    }
    const fx: 1 | 2 = quality === 2 ? 2 : 1;
    this.emitCollision(telemetry, fx, wetness, emitTick);
    // Share the player pool and keep opponent effects local in crowded rooms.
    let nearby = 0;
    let colliding = 0;
    for (const { physics, wheelOffsets, poseFresh } of opponents ?? []) {
      if (poseFresh === false) continue;
      const other = physics.telemetry;
      if ((other.position.x - camera.position.x) ** 2 + (other.position.z - camera.position.z) ** 2 > 40 ** 2) continue;
      if (nearby < 2) {
        this.smoke.emit(other, wheelOffsets ?? this.corners, dt, wetness, nearby + 1);
        if (emitTick && fx === 2) this.emit(other, wetness, wheelOffsets ?? this.corners);
        nearby++;
      }
      if (colliding < 2 && ((other.impact && other.time - other.impact.time < 0.13 && !this.seenImpacts.has(other.impact)) ||
        (emitTick && other.collisionScrape && other.time - other.collisionScrape.time < 0.05))) {
        this.emitCollision(other, fx, wetness, emitTick);
        colliding++;
      }
      if (colliding >= 2 && nearby >= 2) break;
    }

    this.smoke.finish();
    let active = 0;
    for (const slot of this.slots) {
      if (slot.age >= slot.maxAge) continue;
      slot.age += dt;
      if (slot.age >= slot.maxAge) continue;
      const life = slot.age / slot.maxAge;
      const impactSpark = slot.kind === 'impactSpark';
      const spark = impactSpark || slot.kind === 'spark';
      const chip = slot.kind === 'chip';
      const scuff = slot.kind === 'scuff';
      const spray = slot.kind === 'spray';
      const dust = slot.kind === 'dust';
      const drag = Math.min(1, dt * (spray ? 2.75 : 1.85));
      if (spark || chip) {
        slot.vy -= 9.8 * dt;
      } else {
        const mixing = slot.turbulence * life * (1 - life);
        slot.vx += (0.55 + 2.0 * mixing - slot.vx) * drag;
        slot.vz += (0.28 - 2.6 * mixing - slot.vz) * drag;
        const buoyancy = slot.heat * (1 - life) - (spray ? 2.7 : dust || scuff ? 0.84 : 0.13);
        slot.vy += (buoyancy - 0.77 * slot.vy) * dt;
      }
      slot.x += slot.vx * dt;
      slot.y += slot.vy * dt;
      slot.z += slot.vz * dt;
      if ((impactSpark || chip) && slot.y < slot.floor) {
        slot.y = slot.floor;
        slot.vy = Math.abs(slot.vy) * 0.28;
        slot.vx *= 0.40;
        slot.vz *= 0.40;
      } else if (!spark && !chip && slot.y < slot.floor + 0.09) {
        slot.y = slot.floor + 0.09;
        slot.vy = Math.max(0, slot.vy);
      }

      const scale = slot.size * (spark || chip ? 1 - life * 0.5 : 0.38 + (2.10 - life * 0.34) * life);
      this.dummy.position.set(slot.x, slot.y, slot.z);
      this.dummy.quaternion.copy(camera.quaternion);
      if (impactSpark) {
        const v = this.sparkVelocity.set(slot.vx, slot.vy, slot.vz).applyQuaternion(this.viewRotation);
        this.dummy.rotateZ(Math.atan2(v.y, v.x));
        this.dummy.scale.set(scale + Math.min(0.38, Math.hypot(v.x, v.y) * 0.018) * (1 - life), scale, scale);
      } else {
        this.dummy.rotateZ(chip ? slot.spin * slot.age : spark ? slot.spin : lightingAngle + slot.spin * 0.14 + life * slot.turbulence * 0.58);
        this.dummy.scale.set(scale * (spark ? 0.36 : 1.20), scale * (chip || dust ? 0.69 : 1), scale);
      }
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(active, this.dummy.matrix);
      this.color.setHex(impactSpark ? (life < 0.28 ? 0xffe4a5 : 0xff9d3a) :
        spark ? 0xffbc5c : chip ? 0x49433e : scuff ? 0xb6b1a9 : dust ? 0xbfa687 : spray ? 0xd5e0e8 : 0xe4e9ec);
      if (impactSpark) this.color.multiplyScalar(2.4 - life);
      else if (!spark && !chip) this.color.multiplyScalar(1 - 0.22 * wetness + 0.13 * life);
      this.mesh.setColorAt(active, this.color);
      this.coverage.setX(active, clamp(slot.opacity * smoothstep(0, spark ? 0.03 : 0.09, life) *
        (1 - smoothstep(0.25, 1, life)) / (spark || chip ? 1 : 1 + life * 1.9), 0, 1));
      active++;
    }
    this.mesh.count = active;
    if (!active) return;
    this.mesh.instanceMatrix.addUpdateRange(0, active * 16);
    this.mesh.instanceColor!.addUpdateRange(0, active * 3);
    this.coverage.addUpdateRange(0, active);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
    this.coverage.needsUpdate = true;
  }
}
