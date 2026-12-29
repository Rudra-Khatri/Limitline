import * as THREE from 'three';
import { OLED_GRADE_GLSL } from './broadcastLut';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export const HIGH_BLOOM_THRESHOLD = 1.06;
export const HIGH_BLOOM_RADIUS = 0.35;
export const HIGH_MAX_DPR = 1.5;

export function highPixelRatio(devicePixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio : 1): number {
  return Math.min(devicePixelRatio || 1, HIGH_MAX_DPR);
}

function detectMsaaSamples(renderer: THREE.WebGLRenderer): number {
  if (!renderer.capabilities.isWebGL2) return 0;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const hdr = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  if (!hdr) return 0;
  const counts = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array | null;
  if (!counts) return 0;
  if (counts.includes(4)) return 4;
  if (counts.includes(2)) return 2;
  return 0;
}

export function createHighPassChain(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  width: number,
  height: number,
  dpr: number,
  samples = detectMsaaSamples(renderer),
) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const bufW = Math.max(1, Math.round(w * dpr));
  const bufH = Math.max(1, Math.round(h * dpr));
  const renderTarget = new THREE.WebGLRenderTarget(bufW, bufH, {
    type: THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace,
    samples,
    resolveDepthBuffer: false,
  });
  renderTarget.texture.name = 'HighComposer.rt1';

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(dpr);

  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(bufW, bufH), 0.20, HIGH_BLOOM_RADIUS, HIGH_BLOOM_THRESHOLD);
  // Preserve the sky/foliage mask in alpha while adding bloom to RGB.
  Object.assign(bloomPass.blendMaterial, {
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const smaaPass = new SMAAPass(bufW, bufH);
  // SMAAPass runs in linear-sRGB before OutputPass; skip the sRGB pow(2.2) round-trip and avoid pow(<=0) NaNs in HDR.
  smaaPass.materialBlend.fragmentShader = smaaPass.materialBlend.fragmentShader.replace(
    /C\.xyz = pow\(C\.xyz, vec3\(2\.2\)\);\s*Cop\.xyz = pow\(Cop\.xyz, vec3\(2\.2\)\);\s*vec4 mixed = mix\(C, Cop, s\);\s*mixed\.xyz = pow\(mixed\.xyz, vec3\(1\.0 \/ 2\.2\)\);/,
    'vec4 mixed = mix(max(C, vec4(0.0)), max(Cop, vec4(0.0)), s);',
  );
  smaaPass.materialEdges.depthTest = smaaPass.materialEdges.depthWrite = false;
  smaaPass.materialWeights.depthTest = smaaPass.materialWeights.depthWrite = false;
  smaaPass.materialBlend.depthTest = smaaPass.materialBlend.depthWrite = false;
  smaaPass.clear = true;

  const outputPass = new OutputPass();
  outputPass.material.depthTest = outputPass.material.depthWrite = false;
  Object.assign(outputPass.uniforms, {
    postBlur: { value: 0 },
    cinematic: { value: true },
    uSunGlare: { value: new THREE.Vector3() },
    lensAspect: { value: w/h },
  });
  outputPass.material.fragmentShader = outputPass.material.fragmentShader
    .replace('void main() {', /* glsl */ `
      uniform float postBlur;
      uniform bool cinematic;
      uniform vec3 uSunGlare;
      uniform float lensAspect;
      ${OLED_GRADE_GLSL}
      vec3 resolveHighBlur(vec2 uv, vec3 center) {
        vec2 fromFocus = uv - vec2(0.5, 0.46);
        float rim = postBlur > 0.0 ? smoothstep(0.17, 0.48, length(fromFocus)) : 0.0;
        if (postBlur * rim <= 0.0015) return center;
        vec2 streak = fromFocus * (postBlur * rim);
        vec3 blurred = center * 0.34;
        blurred += 0.23 * texture2D(tDiffuse, uv + streak * 0.45).rgb;
        blurred += 0.23 * texture2D(tDiffuse, uv - streak * 0.45).rgb;
        blurred += 0.10 * texture2D(tDiffuse, uv + streak).rgb;
        blurred += 0.10 * texture2D(tDiffuse, uv - streak).rgb;
        return blurred;
      }
      void main() {`)
    .replace('gl_FragColor = texture2D( tDiffuse, vUv );', /* glsl */ `
      gl_FragColor = texture2D( tDiffuse, vUv );
      if (postBlur > 0.0015) gl_FragColor.rgb = resolveHighBlur(vUv, gl_FragColor.rgb);`)
    .replace(/}\s*$/, /* glsl */ `
      if (cinematic) gl_FragColor.rgb = applyDisplayGrade(gl_FragColor.rgb, vUv, uSunGlare);
      gl_FragColor.a = 1.0;
    }`);

  // Exact pass order: RenderPass -> UnrealBloomPass -> SMAAPass -> OutputPass
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(smaaPass);
  composer.addPass(outputPass);
  composer.setSize(w, h);

  return { composer, renderTarget, renderPass, bloomPass, smaaPass, outputPass, samples };
}

export class HighComposer {
  public readonly composer: EffectComposer;
  public readonly renderTarget: THREE.WebGLRenderTarget;
  public readonly renderPass: RenderPass;
  public readonly bloomPass: UnrealBloomPass;
  public readonly smaaPass: SMAAPass;
  public readonly outputPass: OutputPass;
  public readonly samples: number;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
    dpr = highPixelRatio(),
  ) {
    const chain = createHighPassChain(renderer, scene, camera, width, height, dpr);
    this.composer = chain.composer;
    this.renderTarget = chain.renderTarget;
    this.renderPass = chain.renderPass;
    this.bloomPass = chain.bloomPass;
    this.smaaPass = chain.smaaPass;
    this.outputPass = chain.outputPass;
    this.samples = chain.samples;
  }

  public setSize(width: number, height: number, dpr = highPixelRatio()): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.composer.setPixelRatio(dpr);
    (this.outputPass.uniforms as { lensAspect: { value: number } }).lensAspect.value = w/h;
    this.composer.setSize(w, h);
  }

  public render(bloomStrength: number, postBlur = 0, sunGlare?: THREE.Vector3, cinematic = true): void {
    const strength = Math.max(0, bloomStrength);
    this.bloomPass.enabled = strength > 0;
    this.bloomPass.strength = strength;
    this.bloomPass.threshold = HIGH_BLOOM_THRESHOLD;
    const uniforms = this.outputPass.uniforms as { postBlur: { value: number }; uSunGlare: { value: THREE.Vector3 } };
    this.outputPass.material.uniforms.cinematic.value = cinematic;
    uniforms.postBlur.value = postBlur;
    if (sunGlare) uniforms.uSunGlare.value.copy(sunGlare);
    else uniforms.uSunGlare.value.set(0, 0, 0);
    this.composer.render();
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.smaaPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
  }
}
