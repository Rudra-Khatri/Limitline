import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const vertexShader = /* glsl */ `
  precision highp float;
  attribute vec3 position;
  attribute vec2 uv;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 1.0);
  }
`;

function createTarget(): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

/**
 * 3-level Dual-Kawase mip-pyramid bloom.
 * Shades ~15% fewer pixels than a single wide quarter-res separable blur while
 * producing a tight crisp core plus smooth wide halation around bright lights.
 */
export class HighlightBloom {
  private readonly mip0 = createTarget();
  private readonly mip1 = createTarget();
  private readonly mip2 = createTarget();
  private readonly up1 = createTarget();
  private readonly up0 = createTarget();

  private readonly extract = new THREE.RawShaderMaterial({
    vertexShader, depthTest: false, depthWrite: false,
    uniforms: {
      source: { value: null },
      texel: { value: new THREE.Vector2() },
      exposure: { value: 1 },
      threshold: { value: 1.15 },
    },
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D source;
      uniform vec2 texel;
      uniform float exposure;
      uniform float threshold;
      varying vec2 vUv;

      vec3 fetch(vec2 offset) {
        vec3 c = min(max(texture2D(source, vUv + offset * texel).rgb, vec3(0.0)), vec3(8.0));
        return c;
      }

      float karisWeight(vec3 c) {
        return 1.0 / (1.0 + max(max(c.r, c.g), c.b));
      }

      void main() {
        // Karis-weighted 4-tap extract stops single-pixel glints from flashing.
        vec3 c0 = fetch(vec2(-0.5, -0.5));
        vec3 c1 = fetch(vec2( 0.5, -0.5));
        vec3 c2 = fetch(vec2(-0.5,  0.5));
        vec3 c3 = fetch(vec2( 0.5,  0.5));
        float w0 = karisWeight(c0);
        float w1 = karisWeight(c1);
        float w2 = karisWeight(c2);
        float w3 = karisWeight(c3);
        vec3 color = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3) / max(0.0001, w0 + w1 + w2 + w3);
        float peak = max(max(color.r, color.g), color.b) * exposure;
        // Soft-knee selective HDR extraction keeps blue sky crisp while brake rotors,
        // Rain lights, headlights, and sun glare bloom smoothly.
        float knee = 0.85;
        float soft = clamp(peak - threshold + knee * 0.5, 0.0, knee);
        soft = (soft * soft) / (2.0 * knee);
        float contrib = max(soft, peak - threshold) / max(peak, 0.0001);
        float mask = smoothstep(threshold * 0.88, threshold + 0.95, peak);
        gl_FragColor = vec4(color * max(contrib, mask * smoothstep(threshold, threshold + 1.05, peak)), 1.0);
      }
    `,
  });

  private readonly downsample = new THREE.RawShaderMaterial({
    vertexShader, depthTest: false, depthWrite: false,
    uniforms: { source: { value: null }, halfPixel: { value: new THREE.Vector2() } },
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D source;
      uniform vec2 halfPixel;
      varying vec2 vUv;

      void main() {
        vec3 sum = texture2D(source, vUv).rgb * 4.0;
        sum += texture2D(source, vUv - halfPixel).rgb;
        sum += texture2D(source, vUv + halfPixel).rgb;
        sum += texture2D(source, vUv + vec2(halfPixel.x, -halfPixel.y)).rgb;
        sum += texture2D(source, vUv - vec2(halfPixel.x, -halfPixel.y)).rgb;
        gl_FragColor = vec4(sum * 0.125, 1.0);
      }
    `,
  });

  private readonly upsample = new THREE.RawShaderMaterial({
    vertexShader, depthTest: false, depthWrite: false,
    uniforms: {
      source: { value: null },
      detail: { value: null },
      halfPixel: { value: new THREE.Vector2() },
      detailWeight: { value: 0.45 },
      wideWeight: { value: 0.55 },
    },
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform sampler2D source;
      uniform sampler2D detail;
      uniform vec2 halfPixel;
      uniform float detailWeight;
      uniform float wideWeight;
      varying vec2 vUv;

      void main() {
        vec3 sum = texture2D(source, vUv + vec2(-halfPixel.x * 2.0, 0.0)).rgb;
        sum += texture2D(source, vUv + vec2(-halfPixel.x,  halfPixel.y)).rgb * 2.0;
        sum += texture2D(source, vUv + vec2(0.0,           halfPixel.y * 2.0)).rgb;
        sum += texture2D(source, vUv + vec2( halfPixel.x,  halfPixel.y)).rgb * 2.0;
        sum += texture2D(source, vUv + vec2( halfPixel.x * 2.0, 0.0)).rgb;
        sum += texture2D(source, vUv + vec2( halfPixel.x, -halfPixel.y)).rgb * 2.0;
        sum += texture2D(source, vUv + vec2(0.0,          -halfPixel.y * 2.0)).rgb;
        sum += texture2D(source, vUv + vec2(-halfPixel.x, -halfPixel.y)).rgb * 2.0;
        vec3 wide = sum * (1.0 / 12.0);
        vec3 tight = texture2D(detail, vUv).rgb;
        gl_FragColor = vec4(tight * detailWeight + wide * wideWeight, 1.0);
      }
    `,
  });

  private readonly quad = new FullScreenQuad(this.extract);

  public render(renderer: THREE.WebGLRenderer, source: THREE.WebGLRenderTarget, cinematic: boolean): THREE.Texture {
    const ratio = Math.min(0.25, 512 / Math.max(source.width, source.height));
    const w0 = Math.max(2, Math.round(source.width * ratio));
    const h0 = Math.max(2, Math.round(source.height * ratio));
    const w1 = Math.max(1, Math.round(w0 * 0.5));
    const h1 = Math.max(1, Math.round(h0 * 0.5));
    const w2 = Math.max(1, Math.round(w1 * 0.5));
    const h2 = Math.max(1, Math.round(h1 * 0.5));

    this.mip0.setSize(w0, h0);
    this.up0.setSize(w0, h0);
    this.mip1.setSize(w1, h1);
    this.up1.setSize(w1, h1);
    this.mip2.setSize(w2, h2);

    this.quad.material = this.extract;
    this.extract.uniforms.source.value = source.texture;
    this.extract.uniforms.exposure.value = renderer.toneMappingExposure;
    this.extract.uniforms.threshold.value = cinematic ? 1.24 : 1.06;
    this.extract.uniforms.texel.value.set(1 / source.width, 1 / source.height);
    renderer.setRenderTarget(this.mip0);
    this.quad.render(renderer);

    this.quad.material = this.downsample;
    this.downsample.uniforms.source.value = this.mip0.texture;
    this.downsample.uniforms.halfPixel.value.set(0.5 / w0, 0.5 / h0);
    renderer.setRenderTarget(this.mip1);
    this.quad.render(renderer);

    this.downsample.uniforms.source.value = this.mip1.texture;
    this.downsample.uniforms.halfPixel.value.set(0.5 / w1, 0.5 / h1);
    renderer.setRenderTarget(this.mip2);
    this.quad.render(renderer);

    this.quad.material = this.upsample;
    this.upsample.uniforms.source.value = this.mip2.texture;
    this.upsample.uniforms.detail.value = this.mip1.texture;
    this.upsample.uniforms.halfPixel.value.set(0.5 / w1, 0.5 / h1);
    this.upsample.uniforms.detailWeight.value = 0.50;
    this.upsample.uniforms.wideWeight.value = 0.50;
    renderer.setRenderTarget(this.up1);
    this.quad.render(renderer);

    this.upsample.uniforms.source.value = this.up1.texture;
    this.upsample.uniforms.detail.value = this.mip0.texture;
    this.upsample.uniforms.halfPixel.value.set(0.5 / w0, 0.5 / h0);
    this.upsample.uniforms.detailWeight.value = 0.44;
    this.upsample.uniforms.wideWeight.value = 0.56;
    renderer.setRenderTarget(this.up0);
    this.quad.render(renderer);

    return this.up0.texture;
  }

  public dispose(): void {
    this.quad.dispose();
    this.extract.dispose();
    this.downsample.dispose();
    this.upsample.dispose();
    this.mip0.dispose();
    this.mip1.dispose();
    this.mip2.dispose();
    this.up1.dispose();
    this.up0.dispose();
  }
}
