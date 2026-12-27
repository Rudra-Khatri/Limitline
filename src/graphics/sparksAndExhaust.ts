import * as THREE from 'three';
import { clamp } from '../core/math';
import type { VehicleTelemetry } from '../core/types';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';

const SPARK_CAPACITY = 40;

interface SparkSlot {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  heat: number;
  floor: number;
}

/**
 * Ultra-light 40-instance velocity-stretched titanium spark streak buffer.
 * Single InstancedMesh draw call (80 triangles total, zero per-frame allocations)
 * replacing heavy billboard spark particles with crisp motion-stretched HDR streaks.
 */
export class SparkStreaks {
  public readonly mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly slots: SparkSlot[] = [];
  private readonly meta = new THREE.InstancedBufferAttribute(new Float32Array(SPARK_CAPACITY * 2), 2)
    .setUsage(THREE.DynamicDrawUsage);
  private readonly matrix = new THREE.Matrix4();
  private readonly basisX = new THREE.Vector3();
  private readonly basisY = new THREE.Vector3();
  private readonly basisZ = new THREE.Vector3();
  private readonly pos = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly local = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private cursor = 0;
  private emitAccum = 0;
  private seenImpactTime = -1;

  constructor() {
    // Unit quad anchored so u=0 is tail and u=1 is white-hot spark head.
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.translate(-0.5, 0, 0);
    geometry.setAttribute('sparkMeta', this.meta);

    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      vertexShader: /* glsl */ `
        attribute vec2 sparkMeta;
        varying vec2 vUv;
        varying vec2 vMeta;
        void main() {
          vUv = uv;
          vMeta = sparkMeta;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying vec2 vMeta;
        void main() {
          float life = vMeta.x;
          float heat = vMeta.y;
          // Tapered ribbon thickness along tail -> head.
          float across = abs(vUv.y - 0.5) * 2.0;
          float profile = (1.0 - smoothstep(0.0, mix(0.28, 0.92, vUv.x), across));
          float along = smoothstep(0.0, 0.25, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x));
          float intensity = profile * along * (1.0 - life * life) * heat;
          if (intensity <= 0.004) discard;
          // Molten orange-gold tail -> incandescent white-hot titanium head (>1.0 triggers quarter-res bloom).
          vec3 tailCol = vec3(2.4, 0.65, 0.08);
          vec3 headCol = vec3(4.8, 3.6, 1.9);
          vec3 col = mix(tailCol, headCol, vUv.x * vUv.x);
          gl_FragColor = vec4(col * intensity, intensity);
        }
      `,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, SPARK_CAPACITY);
    this.mesh.name = 'Velocity-stretched spark streaks';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;

    for (let i = 0; i < SPARK_CAPACITY; i++) {
      this.slots.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, maxAge: 0, heat: 1, floor: 0 });
    }
  }

  public reset(): void {
    for (const s of this.slots) s.maxAge = 0;
    this.mesh.count = 0;
    this.cursor = 0;
    this.emitAccum = 0;
    this.seenImpactTime = -1;
  }

  private spawn(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    floor: number,
    heat = 1,
  ): void {
    const s = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % SPARK_CAPACITY;
    s.x = x; s.y = y; s.z = z;
    s.vx = vx; s.vy = vy; s.vz = vz;
    s.age = 0;
    s.maxAge = 0.14 + Math.random() * 0.22;
    s.heat = heat * (0.75 + Math.random() * 0.55);
    s.floor = floor;
  }

  public update(telemetry: VehicleTelemetry, dt: number, camera: THREE.Camera, quality: 0 | 1 | 2, floorY: number): void {
    if (quality === 0) {
      if (this.mesh.count > 0) this.reset();
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;

    this.q.set(telemetry.orientation.x, telemetry.orientation.y, telemetry.orientation.z, telemetry.orientation.w);
    this.forward.set(0, 0, -1).applyQuaternion(this.q);

    // Emit titanium skid-block sparks when plank bottoms out at high speed.
    this.emitAccum += dt;
    if (telemetry.bottomingOut && telemetry.speedKmh > 165 && this.emitAccum >= 0.018) {
      this.emitAccum = 0;
      const count = quality === 2 ? 4 : 2;
      for (let i = 0; i < count; i++) {
        this.local.set((Math.random() - 0.5) * 0.36, -floorY + 0.03, 0.92).applyQuaternion(this.q);
        const side = (Math.random() - 0.5) * 3.8;
        const back = telemetry.speedMs * (0.18 + Math.random() * 0.22);
        this.spawn(
          telemetry.position.x + this.local.x,
          telemetry.position.y + this.local.y,
          telemetry.position.z + this.local.z,
          telemetry.velocity.x * 0.32 - this.forward.x * back + side,
          0.9 + Math.random() * 2.4,
          telemetry.velocity.z * 0.32 - this.forward.z * back + (Math.random() - 0.5) * 3.2,
          telemetry.position.y - floorY,
          1.2,
        );
      }
    }

    // Emit metallic impact/scrape spark bursts.
    const hit = telemetry.impact;
    if (hit && hit.time !== this.seenImpactTime && telemetry.time - hit.time < 0.12 &&
        (hit.material === 'guardrail' || (hit.material === 'concrete' && hit.slidingSpeedMs > 5))) {
      this.seenImpactTime = hit.time;
      const burst = quality === 2 ? 10 : 6;
      for (let i = 0; i < burst; i++) {
        this.spawn(
          hit.x + hit.nx * 0.04,
          hit.y + (Math.random() - 0.5) * 0.08,
          hit.z + hit.nz * 0.04,
          hit.nx * (2.5 + Math.random() * 5.0) - hit.nz * (Math.random() - 0.5) * 10,
          0.8 + Math.random() * 4.2,
          hit.nz * (2.5 + Math.random() * 5.0) + hit.nx * (Math.random() - 0.5) * 10,
          hit.y - 0.28,
          1.35,
        );
      }
    }
    const scrape = telemetry.collisionScrape;
    if (scrape && telemetry.time - scrape.time < 0.05 && scrape.material !== 'tyre' && scrape.material !== 'bodywork' &&
        scrape.intensity > 0.14 && this.emitAccum >= 0.025) {
      this.emitAccum = 0;
      for (let i = 0; i < (quality === 2 ? 3 : 2); i++) {
        this.spawn(
          scrape.x + scrape.nx * 0.03,
          scrape.y + (Math.random() - 0.5) * 0.06,
          scrape.z + scrape.nz * 0.03,
          scrape.nx * (1.8 + Math.random() * 3.0) + (Math.random() - 0.5) * 4,
          0.6 + Math.random() * 2.8,
          scrape.nz * (1.8 + Math.random() * 3.0) + (Math.random() - 0.5) * 4,
          scrape.y - 0.24,
          1.15,
        );
      }
    }

    let active = 0;
    const camPos = camera.position;
    for (let i = 0; i < SPARK_CAPACITY; i++) {
      const s = this.slots[i];
      if (s.age >= s.maxAge) continue;
      s.age += dt;
      if (s.age >= s.maxAge) continue;
      s.vy -= 9.81 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      if (s.y < s.floor) {
        s.y = s.floor;
        s.vy = Math.abs(s.vy) * 0.34;
        s.vx *= 0.62;
        s.vz *= 0.62;
      }

      const speed = Math.hypot(s.vx, s.vy, s.vz);
      if (speed < 0.25) continue;
      // Align X along velocity vector, Z toward camera, Y perpendicular for billboarded ribbon streak.
      this.basisX.set(s.vx / speed, s.vy / speed, s.vz / speed);
      this.pos.set(s.x, s.y, s.z);
      this.basisZ.subVectors(camPos, this.pos).normalize();
      this.basisY.crossVectors(this.basisZ, this.basisX);
      if (this.basisY.lengthSq() < 1e-4) this.basisY.set(0, 1, 0);
      else this.basisY.normalize();
      this.basisZ.crossVectors(this.basisX, this.basisY).normalize();

      const length = clamp(speed * 0.042, 0.14, 1.35);
      const width = 0.018 + (1 - s.age / s.maxAge) * 0.014;
      this.matrix.makeBasis(
        this.basisX.multiplyScalar(length),
        this.basisY.multiplyScalar(width),
        this.basisZ,
      );
      this.matrix.setPosition(s.x, s.y, s.z);
      this.mesh.setMatrixAt(active, this.matrix);
      this.meta.setXY(active, s.age / s.maxAge, s.heat);
      active++;
    }

    this.mesh.count = active;
    if (active === 0) return;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.meta.clearUpdateRanges();
    this.mesh.instanceMatrix.addUpdateRange(0, active * 16);
    this.meta.addUpdateRange(0, active * 2);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.meta.needsUpdate = true;
  }

  public dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/**
 * Additive UV-scrolling exhaust backfire cone triggered on gearshifts and overrun pops.
 * Mounted inside the player car's root (0 draw calls when idle).
 */
export class ExhaustBackfireCone {
  public readonly group = new THREE.Group();
  private readonly material: THREE.ShaderMaterial;
  private readonly cones: THREE.Mesh[] = [];
  private prevGear = 0;
  private prevThrottle = 0;
  private flashTimer = 0;
  private flashDuration = 0.16;
  private flashStrength = 0;

  constructor(spec: VehiclePhysicalSpec) {
    this.group.name = 'Exhaust backfire cones';
    this.group.visible = false;

    // Open cone expanding rearward (+Z local).
    const geo = new THREE.CylinderGeometry(0.09, 0.024, 0.64, 10, 1, true);
    geo.rotateX(Math.PI / 2);
    geo.translate(0, 0, 0.32);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mv.xyz;
          vNormalView = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          // Scroll plasma waves rapidly along the exhaust cone length.
          float along = vUv.y; // 0 = base at pipe, 1 = open tip
          float scroll = along * 3.8 - uTime * 28.0;
          float wave = 0.55 + 0.45 * sin(scroll + sin(vUv.x * 18.85 + uTime * 19.0) * 1.3);
          float softEdge = pow(abs(dot(normalize(vNormalView), normalize(vViewPos))), 0.65);
          float fade = smoothstep(0.0, 0.14, along) * (1.0 - smoothstep(0.32, 1.0, along));
          float alpha = wave * softEdge * fade * uIntensity;
          if (alpha <= 0.005) discard;
          // Electric blue-white core near pipe exit -> fiery amber-orange tip.
          vec3 core = vec3(2.8, 3.8, 5.2);
          vec3 mid = vec3(4.6, 2.2, 0.55);
          vec3 tip = vec3(2.4, 0.55, 0.05);
          vec3 col = mix(core, mid, smoothstep(0.04, 0.36, along));
          col = mix(col, tip, smoothstep(0.38, 0.88, along));
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `,
    });

    const rearZ = spec.rearAxleFromCgM + 0.88;
    const y = -spec.cgHeightM + 0.25;
    for (const x of [-0.19, 0.19]) {
      const cone = new THREE.Mesh(geo, this.material);
      cone.position.set(x, y, rearZ);
      this.cones.push(cone);
      this.group.add(cone);
    }
  }

  public trigger(duration: number, intensity: number): void {
    this.flashDuration = duration;
    this.flashTimer = duration;
    this.flashStrength = intensity;
  }

  public update(telemetry: VehicleTelemetry, dt: number, limiterRpm: number): void {
    const gear = telemetry.gear;
    const throttle = telemetry.throttle;
    if (this.prevGear > 0 && gear > 0 && gear !== this.prevGear) {
      if (gear < this.prevGear) {
        // Downshift blip backfire pop.
        this.trigger(0.22, 1.25);
      } else if (telemetry.rpm > limiterRpm * 0.62) {
        // Crisp high-RPM upshift ignition-cut flash.
        this.trigger(0.14, 1.10);
      }
    } else if (this.prevThrottle > 0.65 && throttle < 0.18 && telemetry.rpm > limiterRpm * 0.72) {
      // Sudden throttle lift overrun crackle flash.
      this.trigger(0.11, 0.85);
    }
    this.prevGear = gear;
    this.prevThrottle = throttle;

    if (this.flashTimer <= 0) {
      this.group.visible = false;
      return;
    }
    this.flashTimer = Math.max(0, this.flashTimer - dt);
    const norm = this.flashTimer / Math.max(0.001, this.flashDuration);
    const pulse = norm * norm * this.flashStrength;
    this.group.visible = pulse > 0.015;
    if (!this.group.visible) return;
    this.material.uniforms.uTime.value = telemetry.time;
    this.material.uniforms.uIntensity.value = pulse;
    const scaleZ = 0.65 + pulse * 0.65;
    for (const cone of this.cones) cone.scale.set(0.85 + pulse * 0.25, 0.85 + pulse * 0.25, scaleZ);
  }

  public dispose(): void {
    this.cones[0]?.geometry.dispose();
    this.material.dispose();
  }
}
