import * as THREE from 'three';
import type { Vec3 } from '../core/types';

const PATCH_COUNT = 6;
const PATCH_CORNERS = [-1, -1, -1, 1, 1, -1, 1, 1] as const;
let shadowMaterial: THREE.ShaderMaterial | undefined;

/**
 * Analytical rounded-rectangle SDF under-car & tyre contact shadow.
 * Zero texture fetches, razor-smooth falloff at any zoom level, zero-GC updates.
 */
function getShadowMaterial(): THREE.ShaderMaterial {
  if (!shadowMaterial) {
    shadowMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
      vertexShader: /* glsl */ `
        attribute vec4 color;
        varying vec2 vUv;
        varying float vOpacity;
        void main() {
          vUv = uv;
          vOpacity = color.a;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying float vOpacity;
        void main() {
          // Exact 2D rounded-box SDF (Inigo Quilez) for crisp under-car & contact-patch grounding.
          vec2 p = vUv * 2.0 - 1.0;
          vec2 halfSize = vec2(0.72, 0.80);
          float cornerR = 0.34;
          vec2 q = abs(p) - halfSize + cornerR;
          float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - cornerR;
          float core = 1.0 - smoothstep(-0.34, 0.24, d);
          float penumbra = 1.0 - smoothstep(-0.12, 0.42, d);
          float alpha = (core * 0.72 + penumbra * 0.28) * vOpacity;
          if (alpha <= 0.002) discard;
          gl_FragColor = vec4(0.02, 0.03, 0.05, alpha);
        }
      `,
    });
  }
  return shadowMaterial;
}

function createShadowGeometry(): THREE.BufferGeometry {
  const indices: number[] = [];
  const uvs: number[] = [];
  for (let i = 0; i < PATCH_COUNT; i++) {
    const first = i * 4;
    indices.push(first, first + 1, first + 2, first + 2, first + 1, first + 3);
    uvs.push(0, 0, 0, 1, 1, 0, 1, 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PATCH_COUNT * 12), 3)
    .setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(PATCH_COUNT * 16), 4)
    .setUsage(THREE.DynamicDrawUsage));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4.8);
  return geometry;
}

const normal = new THREE.Vector3();
const back = new THREE.Vector3();
const right = new THREE.Vector3();

export class CarContactShadow extends THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  readonly receiver = new Float32Array(24);
  fitted = false;
  constructor(readonly vehicle = new THREE.Group()) {
    super(createShadowGeometry(), getShadowMaterial());
    this.name = 'Car and tyre contact shadows';
    this.visible = false;
  }

  public setPatch(
    index: number,
    center: THREE.Vector3,
    surfaceNormal: Vec3,
    carBack: THREE.Vector3,
    halfWidth: number,
    halfLength: number,
    opacity: number,
    steerAngle = 0,
  ): void {
    const values = this.receiver;
    if (index === 0) {
      const len = Math.hypot(carBack.x, carBack.z) || 1;
      values[0] = center.x;
      values[1] = center.z;
      values[2] = carBack.x / len;
      values[3] = carBack.z / len;
      values[4] = center.y;
      values[5] = this.vehicle.position.y - center.y;
      values[6] = -surfaceNormal.x / Math.max(0.6, surfaceNormal.y);
      values[7] = -surfaceNormal.z / Math.max(0.6, surfaceNormal.y);
    } else if (index >= 2) {
      const k = index * 4;
      values[k] = center.x;
      values[k+1] = center.z;
      values[k+2] = halfWidth * 0.76;
      values[k+3] = opacity;
    }
    normal.copy(surfaceNormal);
    back.copy(carBack).applyAxisAngle(normal, steerAngle);
    right.crossVectors(normal, back).normalize();
    back.crossVectors(right, normal);
    const positions = this.geometry.getAttribute('position');
    const colors = this.geometry.getAttribute('color');

    for (let j = 0; j < 4; j++) {
      const w = PATCH_CORNERS[j * 2] * halfWidth;
      const l = PATCH_CORNERS[j * 2 + 1] * halfLength;
      const vertex = index * 4 + j;
      positions.setXYZ(vertex,
        center.x + w * right.x + l * back.x,
        center.y + w * right.y + l * back.y + 0.003,
        center.z + w * right.z + l * back.z,
      );
      colors.setXYZW(vertex, 1, 1, 1, opacity);
    }
  }

  public finishUpdate(carPosition: THREE.Vector3): void {
    this.fitted = true;
    this.geometry.boundingSphere!.center.copy(carPosition);
    this.geometry.getAttribute('position').needsUpdate = true;
    this.geometry.getAttribute('color').needsUpdate = true;
  }
}
