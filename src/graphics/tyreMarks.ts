import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../core/math';
import type { VehicleTelemetry } from '../core/types';
import { tyreSlip, wheelOffsets } from './tyreEffects';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';
import type { TrackSpline } from '../track/trackSpline';

// WebGL reserves index 65535 for primitive restart.
const MAX_STRIPS = 8191;
const STRIP_VERTICES = 8;
type MarkKind = 0 | 1 | 2; // 0 = asphalt rubber, 1 = grass/dirt mud rut, 2 = gravel trench
export type MarkSample = { y: number; kind: MarkKind };
export type MarkSampler = (x: number, z: number, hintS: number, shellActive: boolean, out: MarkSample) => void;
type Trail = {
  x: number; y: number; z: number; opacity: number; active: boolean;
  kind: MarkKind; r: number; g: number; b: number; er: number; eg: number; eb: number;
};

// Linear RGB palettes (sRGB #141313 asphalt, rich damp earth/bruised turf on grass, warm disturbed ochre on gravel).
const ASPHALT_RGB: readonly number[] = [0.007, 0.0065, 0.0065] as const;
const GRASS_DRY_CORE = [0.072, 0.044, 0.016] as const;
const GRASS_WET_CORE = [0.024, 0.014, 0.005] as const;
const GRASS_EDGE_BRUISE = [0.032, 0.052, 0.010] as const;
const GRAVEL_TRENCH = [0.165, 0.115, 0.062] as const;
const GRAVEL_EDGE = [0.240, 0.180, 0.105] as const;

export class TyreMarks {
  public readonly mesh: THREE.Mesh;
  private readonly positions = new THREE.BufferAttribute(new Float32Array(MAX_STRIPS * STRIP_VERTICES * 3), 3);
  private readonly coverages = new THREE.BufferAttribute(new Float32Array(MAX_STRIPS * STRIP_VERTICES), 1);
  private readonly colors = new THREE.BufferAttribute(new Float32Array(MAX_STRIPS * STRIP_VERTICES * 3), 3);
  private readonly trails = new Map<VehicleTelemetry, Trail[]>();
  private readonly offsets: THREE.Vector3[];
  private readonly q = new THREE.Quaternion();
  private readonly contact = new THREE.Vector3();
  private readonly sample: MarkSample = { y: 0, kind: 0 };
  private cursor = 0;
  private count = 0;

  constructor(spec: VehiclePhysicalSpec) {
    this.offsets = wheelOffsets(spec);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.positions.setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('coverage', this.coverages.setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', this.colors.setUsage(THREE.DynamicDrawUsage));
    const indices = new Uint16Array(MAX_STRIPS * 18);
    for (let i = 0; i < MAX_STRIPS; i++) {
      for (let row = 0; row < 3; row++) {
        const v = i * STRIP_VERTICES + row;
        indices.set([v, v + 4, v + 1, v + 1, v + 4, v + 5], i * 18 + row * 6);
      }
    }
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.setDrawRange(0, 0);
    // Dedicated ShaderMaterial guarantees zero onBeforeCompile / program-cache collisions
    // with ParticleSystem and pulls marks cleanly ahead of asphalt at all camera angles.
    const material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]),
      vertexShader: /* glsl */ `
        attribute float coverage;
        attribute vec3 color;
        varying float vCoverage;
        varying vec3 vMarkColor;
        #include <fog_pars_vertex>
        void main() {
          vCoverage = coverage;
          vMarkColor = color;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vCoverage;
        varying vec3 vMarkColor;
        #include <fog_pars_fragment>
        void main() {
          if (vCoverage < 0.005) discard;
          gl_FragColor = vec4(vMarkColor, vCoverage);
          #include <fog_fragment>
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'Tyre rubber deposits';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
  }

  public breakTrails(): void {
    this.trails.clear();
  }

  public reset(): void {
    this.breakTrails();
    this.cursor = 0;
    this.count = 0;
    this.mesh.geometry.setDrawRange(0, 0);
  }

  public forget(car: VehicleTelemetry): void { this.trails.delete(car); }

  public update(
    car: VehicleTelemetry,
    track: TrackSpline,
    wetness: number,
    offsets = this.offsets,
    sampleMark?: MarkSampler,
    shellActive = true,
  ): void {
    const o = car.orientation;
    this.q.set(o.x, o.y, o.z, o.w);
    let trails = this.trails.get(car);
    if (!trails) {
      trails = offsets.map(() => ({
        x: 0, y: 0, z: 0, opacity: 0, active: false, kind: 0,
        r: ASPHALT_RGB[0], g: ASPHALT_RGB[1], b: ASPHALT_RGB[2],
        er: ASPHALT_RGB[0], eg: ASPHALT_RGB[1], eb: ASPHALT_RGB[2],
      }));
      this.trails.set(car, trails);
    }
    const station = track.getSampleAtS(car.trackS);
    const bankSlope = Math.sin(station.bankingRad);
    for (let i = 0; i < offsets.length; i++) {
      const wheel = car.wheels[i];
      const trail = trails[i];
      if (!wheel.grounded || wheel.surface === 'kerb') {
        trail.active = false;
        continue;
      }
      this.contact.copy(offsets[i]).applyQuaternion(this.q).add(car.position);
      const { x, z } = this.contact;
      const surface = wheel.surface;
      const slip = tyreSlip(wheel);
      const rubber = slip * 0.78 * (1 - smoothstep(0.15, 0.75, wetness));
      // Concrete physics aprons can contain visible turf. Only skip unambiguous paved contacts.
      const paved = surface === 'asphalt' || surface === 'rubbered' || surface === 'painted' || surface === 'pitlane';
      if (car.speedMs < 1.2 || (paved && (rubber < 0.04 || car.speedMs < 1.8))) {
        trail.active = false;
        continue;
      }
      const dx = x - trail.x;
      const dz = z - trail.z;
      const distance = Math.hypot(dx, dz);
      if (trail.active && distance < 0.20 && !paved && trail.kind !== 0) continue;
      if (sampleMark) {
        sampleMark(x, z, car.trackS, shellActive, this.sample);
      } else {
        this.sample.kind = surface === 'grass' || surface === 'dirt' ? 1 : surface === 'gravel' ? 2 : 0;
        this.sample.y = track.queryVisualGround(x, z, car.trackS).groundY + 0.021;
      }
      const { kind, y } = this.sample;
      const isGrass = kind === 1;
      const isGravel = kind === 2;

      let opacity = 0;
      let r = ASPHALT_RGB[0], g = ASPHALT_RGB[1], b = ASPHALT_RGB[2];
      let er = r, eg = g, eb = b;
      let widthScale = 1.0;

      if (isGrass) {
        // Real tyres always flatten and churn grass even when rolling without wheelspin;
        // slip, lockup, and rain carve darker, wider muddy earth ruts.
        const tear = clamp(slip * 0.72 + wetness * 0.52 + (surface === 'dirt' ? 0.35 : 0), 0, 1);
        opacity = clamp(0.62 + tear * 0.30, 0, 0.92);
        r = lerp(GRASS_DRY_CORE[0], GRASS_WET_CORE[0], tear);
        g = lerp(GRASS_DRY_CORE[1], GRASS_WET_CORE[1], tear);
        b = lerp(GRASS_DRY_CORE[2], GRASS_WET_CORE[2], tear);
        er = lerp(GRASS_EDGE_BRUISE[0], r * 0.85, tear * 0.45);
        eg = lerp(GRASS_EDGE_BRUISE[1], g * 0.85, tear * 0.45);
        eb = lerp(GRASS_EDGE_BRUISE[2], b * 0.85, tear * 0.45);
        widthScale = 1.32 + tear * 0.22;
      } else if (isGravel) {
        const dig = clamp(0.35 + slip * 0.65, 0, 1);
        opacity = 0.56 + dig * 0.30;
        r = GRAVEL_TRENCH[0] * (1 - dig * 0.28);
        g = GRAVEL_TRENCH[1] * (1 - dig * 0.28);
        b = GRAVEL_TRENCH[2] * (1 - dig * 0.28);
        er = GRAVEL_EDGE[0]; eg = GRAVEL_EDGE[1]; eb = GRAVEL_EDGE[2];
        widthScale = 1.38 + dig * 0.16;
      } else {
        opacity = rubber;
      }

      if (opacity < 0.04 || car.speedMs < (kind === 0 ? 1.8 : 1.2)) {
        trail.active = false;
        continue;
      }
      // Break trail across asphalt/grass/gravel transitions so mud ruts never bridge the white line.
      if (trail.active && trail.kind !== kind) trail.active = false;
      const minStep = kind === 0 ? 0.25 : 0.20;
      if (trail.active && distance < minStep) continue;
      if (trail.active && distance < 5) {
        const baseWidth = i < 2 ? 0.15 : 0.165;
        const width = baseWidth * widthScale;
        const rx = -dz * width / distance;
        const rz = dx * width / distance;
        const base = this.cursor * STRIP_VERTICES;
        for (let end = 0; end < 2; end++) {
          const px = end === 0 ? trail.x : x;
          const pz = end === 0 ? trail.z : z;
          const py = end === 0 ? trail.y : y;
          const rise = bankSlope * (rx * station.right.x + rz * station.right.z);
          const cr = end === 0 ? trail.r : r;
          const cg = end === 0 ? trail.g : g;
          const cb = end === 0 ? trail.b : b;
          const cer = end === 0 ? trail.er : er;
          const ceg = end === 0 ? trail.eg : eg;
          const ceb = end === 0 ? trail.eb : eb;
          for (let row = 0; row < 4; row++) {
            const across = (row * 2 - 3) / 3;
            const v = base + end * 4 + row;
            this.positions.setXYZ(v, px + rx * across, py + rise * across, pz + rz * across);
            const outer = row === 0 || row === 3;
            this.coverages.setX(v, outer ? 0 : end === 0 ? trail.opacity : opacity);
            this.colors.setXYZ(v, outer ? cer : cr, outer ? ceg : cg, outer ? ceb : cb);
          }
        }
        this.positions.addUpdateRange(base * 3, STRIP_VERTICES * 3);
        this.coverages.addUpdateRange(base, STRIP_VERTICES);
        this.colors.addUpdateRange(base * 3, STRIP_VERTICES * 3);
        this.positions.needsUpdate = true;
        this.coverages.needsUpdate = true;
        this.colors.needsUpdate = true;
        this.cursor = (this.cursor + 1) % MAX_STRIPS;
        this.count = Math.min(this.count + 1, MAX_STRIPS);
        this.mesh.geometry.setDrawRange(0, this.count * 18);
      }
      trail.x = x;
      trail.y = y;
      trail.z = z;
      trail.opacity = trail.active && distance < 5 ? opacity : 0;
      trail.kind = kind;
      trail.r = r; trail.g = g; trail.b = b;
      trail.er = er; trail.eg = eg; trail.eb = eb;
      trail.active = true;
    }
  }
}
