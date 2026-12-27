import * as THREE from 'three';
import { clamp, smoothstep } from '../core/math';
import type { GraphicsPreset, VehicleTelemetry } from '../core/types';

export function smokeLimit(preset: GraphicsPreset, quality: number) {
  return preset === 'low' ? 90 : preset === 'high' || (preset === 'custom' && quality === 2) ? 200 : 140;
}

function cloud() {
  const data = new Uint8Array(128 * 128);
  const grid = new Float32Array(65 * 65);
  const mix = (a: number, b: number, f: number) => a + (b - a) * f * f * (3 - 2 * f);
  let seed = 13;
  for (let i = 0; i < grid.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    grid[i] = seed / 4294967296;
  }
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    let density = 0;
    for (let span = 32, gain = .57; span >= 2; span /= 2, gain *= .56) {
      const i = Math.floor(x / span) + 65 * Math.floor(y / span);
      const u = (x % span) / span;
      density += gain * mix(mix(grid[i], grid[i+1], u), mix(grid[i+65], grid[i+66], u), (y % span) / span);
    }
    const r = Math.hypot(x - 63.5, y - 63.5) / 63.5;
    data[y * 128 + x] = 255 * clamp((density - .15) * 1.55, 0, 1) * (1 - smoothstep(.28, 1, r));
  }
  const texture = new THREE.DataTexture(data, 128, 128, THREE.RedFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const vertexShader = `
attribute vec3 center;
attribute vec4 puff;
varying vec2 coord;
varying vec2 normalXY;
varying float alpha;
void main() {
  vec4 eye = viewMatrix * vec4(center,1.);
  float c = cos(puff.y), s = sin(puff.y);
  coord = uv;
  normalXY = mat2(c,s,-s,c) * (uv * 2. - 1.);
  eye.xy += normalXY * (.5 * puff.x);
  alpha = puff.w * (1. - smoothstep(.28,1.,puff.z)) * smoothstep(.35,1.6,-eye.z);
  gl_Position = projectionMatrix * eye;
}`;
const fragmentShader = `
uniform sampler2D noiseMap;
uniform vec3 sun;
varying vec2 coord;
varying vec2 normalXY;
varying float alpha;
void main() {
  float r2 = dot(normalXY,normalXY);
  float a = alpha * texture2D(noiseMap,coord).r * (1. - smoothstep(.55,1.,r2));
  if (a < .015) discard;
  vec3 n = vec3(normalXY,sqrt(max(0.,1.-r2)));
  float light = clamp(.52 + .39 * dot(n,sun) + .15 * n.y,0.,1.);
  gl_FragColor = vec4(mix(vec3(.17,.19,.23),vec3(.97,.96,.93),light),a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const MAX = 200;
export class TyreSmoke {
  private readonly map = cloud();
  private readonly sun = new THREE.Vector3();
  private readonly centers = new Float32Array(MAX * 3);
  // diameter, rotation, normalized age, opacity
  private readonly puffs = new Float32Array(MAX * 4);
  // velocity xyz, inverse lifetime, angular speed, energy
  private readonly motion = new Float32Array(MAX * 6);
  private readonly center = new THREE.InstancedBufferAttribute(this.centers, 3).setUsage(THREE.DynamicDrawUsage);
  private readonly puff = new THREE.InstancedBufferAttribute(this.puffs, 4).setUsage(THREE.DynamicDrawUsage);
  private readonly point = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly orientation = new THREE.Quaternion();
  private readonly credit = new Float32Array(12);
  private readonly seeds = new Float32Array(1024);
  private randomIndex = 0;
  private cursor = 0;
  private count = 0;
  private cap = MAX;
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

  constructor() {
    for (let i = 0; i < this.seeds.length; i++) this.seeds[i] = Math.random();
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex([0,1,2,0,2,3]);
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0,0,1,0,1,1,0,1],2));
    g.setAttribute('center', this.center);
    g.setAttribute('puff', this.puff);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false,
      uniforms: { sun: { value: this.sun }, noiseMap: { value: this.map } },
    }));
    this.mesh.name = 'GT tyre smoke';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.reset();
  }

  dispose() {
    this.map.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.removeFromParent();
  }

  reset() {
    this.credit.fill(0);
    this.count = this.cursor = this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  private random() { return this.seeds[this.randomIndex++ & 1023]; }

  begin(dt: number, limit: number, sun: THREE.Vector3, camera: THREE.Camera) {
    this.sun.copy(sun).applyQuaternion(this.orientation.copy(camera.quaternion).invert()).normalize();
    this.cap = Math.min(MAX, limit);
    this.count = Math.min(this.cap, this.count);
    const drag = Math.exp(-2.8 * dt);
    const p = this.centers, f = this.puffs, m = this.motion;
    for (let i = this.count - 1; i >= 0; i--) {
      const j = 3*i, k = 4*i, l = 6*i;
      const age = f[k+2] += dt * m[l+3];
      if (age >= 1) {
        const end = --this.count;
        if (end !== i) {
          p.copyWithin(j,3*end,3*end+3);
          f.copyWithin(k,4*end,4*end+4);
          m.copyWithin(l,6*end,6*end+6);
        }
        continue;
      }
      m[l] *= drag;
      m[l+2] *= drag;
      m[l+1] += dt * (1.55 * m[l+5] * (1-age) - .7 * m[l+1]);
      p[j] += dt * (m[l] + .34 * Math.sin(f[k+1]));
      p[j+1] += dt * m[l+1];
      p[j+2] += dt * (m[l+2] + .26 * Math.cos(f[k+1]));
      f[k] = .4 + (.95 + 2.15 * m[l+5]) * age * (2-age);
      f[k+1] += dt * m[l+4];
    }
  }

  emit(car: VehicleTelemetry, corners: readonly THREE.Vector3[], dt: number, wet: number, bank = 0) {
    this.orientation.copy(car.orientation);
    this.direction.set(0,0,-1).applyQuaternion(this.orientation);
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i], slot = bank*4+i;
      const slip = Math.max(Math.abs(w.slipRatio), Math.abs(w.slipAngleRad), w.isLocked ? 1 : 0);
      const power = w.slipPowerW ?? 0;
      if (!w.grounded || slip <= .13 || power <= 4000 || wet >= .55 ||
          w.surface === 'gravel' || w.surface === 'grass' || w.surface === 'dirt') {
        this.credit[slot] = 0;
        continue;
      }
      const heat = smoothstep(4000,45000,power) * smoothstep(.13,.3,slip) * (1-smoothstep(.06,.55,wet));
      const amount = this.credit[slot] + Math.min(dt,.1) * heat * (bank ? 18 : 48);
      this.credit[slot] = amount % 1;
      if (amount < 1) continue;
      this.point.copy(corners[i]).applyQuaternion(this.orientation);
      const kick = clamp((w.wheelSpeedMs - (w.contactLongMs ?? car.speedMs)) * .17, -5, 9);
      for (let n = 1; n <= amount; n++) {
        const index = this.count < this.cap ? this.count++ : this.cursor++ % this.cap;
        const j = 3*index, k = 4*index, l = 6*index;
        const spread = (this.random() - .5) * 2.6;
        const lag = (amount-n) / amount * dt;
        this.centers[j] = car.position.x + this.point.x - lag * car.velocity.x;
        this.centers[j+1] = car.position.y + this.point.y + .18;
        this.centers[j+2] = car.position.z + this.point.z - lag * car.velocity.z;
        this.puffs[k] = .4;
        this.puffs[k+1] = this.random() * 6.28;
        this.puffs[k+2] = 0;
        this.puffs[k+3] = (.25 + .65 * heat) * (.78 + .22 * this.random());
        this.motion[l] = .18 * car.velocity.x - this.direction.x * kick - this.direction.z * spread;
        this.motion[l+1] = .46 + .44 * heat;
        this.motion[l+2] = .18 * car.velocity.z - this.direction.z * kick + this.direction.x * spread;
        this.motion[l+3] = 1 / (1.25 + .65 * heat + .35 * this.random());
        this.motion[l+4] = (this.random()-.5) * 1.6;
        this.motion[l+5] = heat;
      }
    }
  }

  finish() {
    this.mesh.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count) this.center.needsUpdate = this.puff.needsUpdate = true;
  }
}
