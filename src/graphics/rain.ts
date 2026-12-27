import * as THREE from 'three';
import { foliageRandom } from '../track/foliagePlacement';

// Wrap a world-space volume around the eye. Both endpoints share a seed
// so no line ever stretches across the volume when a drop wraps.
export class RainField {
  private readonly uniforms = {
    offset: { value: new THREE.Vector3() },
    trail: { value: new THREE.Vector3() },
    opacity: { value: 0 },
  };
  private readonly lastEye = new THREE.Vector3();
  private readonly fall = new THREE.Vector3(1.6, -9.8, 0.7);
  readonly mesh: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor() {
    const random = foliageRandom(715);
    const seeds = new Float32Array(4096 * 6);
    for (let i = 0; i < seeds.length; i += 6) {
      for (let j = 0; j < 3; j++) seeds[i+j] = seeds[i+j+3] = random() * 36;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(seeds, 3));
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      vertexShader: `
        uniform vec3 offset, trail;
        uniform float opacity;
        varying float coverage;
        void main() {
          vec3 p = mod(position + offset - cameraPosition + 18.0, 36.0) - 18.0;
          float d = length(p);
          float end = float(gl_VertexID % 2);
          coverage = opacity * smoothstep(2.0, 5.0, d) * (1.0 - smoothstep(10.0, 18.0, d))
            * mix(1.0, 0.12, end);
          gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + p - trail * end, 1.0);
        }`,
      fragmentShader: `
        varying float coverage;
        void main() {
          gl_FragColor = vec4(0.64, 0.76, 0.88, coverage);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.LineSegments(geometry, material);
    this.mesh.name = 'Rain';
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.renderOrder = 4;
  }

  update(camera: THREE.Camera, dt: number, wetness: number, quality: number) {
    const active = this.mesh.visible;
    const amount = THREE.MathUtils.smoothstep(wetness, 0.08, 0.95);
    this.mesh.visible = quality > 0 && amount > 0;
    if (!this.mesh.visible) return;
    const { offset, trail, opacity } = this.uniforms;
    offset.value.addScaledVector(this.fall, dt);
    offset.value.set(offset.value.x % 36, offset.value.y % 36, offset.value.z % 36);
    trail.value.copy(this.fall);
    if (active && dt > 0 && camera.position.distanceToSquared(this.lastEye) < (120 * dt) ** 2) {
      trail.value.addScaledVector(this.lastEye, 1 / dt).addScaledVector(camera.position, -1 / dt);
    }
    this.lastEye.copy(camera.position);
    trail.value.multiplyScalar(0.012).clampLength(0, 0.85);
    opacity.value = 0.10 + 0.20 * amount;
    this.mesh.geometry.setDrawRange(0, 2 * Math.ceil((quality === 2 ? 4096 : 2048) * amount));
  }
}
