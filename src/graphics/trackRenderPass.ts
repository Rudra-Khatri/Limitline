import * as THREE from 'three';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OLED_GRADE_GLSL } from './broadcastLut';
import { HighlightBloom } from './highlightBloom';
import type { PhotoSample } from './photoSampling';
import type { PhotoSettings } from './photoSettings';

export interface PhotoEffects {
  settings: PhotoSettings;
  distance: number;
  strength: number;
  carDistance: number;
  velocity: THREE.Vector3;
}

export interface PostEffects {
  blur: number;
  cinematic: boolean;
  sunGlare?: THREE.Vector3;
}

/**
 * Resolve native multisampling, bloom, peripheral motion blur, and ACES tone mapping
 * in a single pass straight from linear HDR — eliminating the full-res copyFramebufferToTexture round-trip.
 */
export class TrackRenderPass {
  public allocations = 0;
  private readonly size = new THREE.Vector2();
  private readonly output = new OutputPass();
  private readonly bloomMap = { value: null as THREE.Texture | null };
  private readonly bloomGain = { value: 0 };
  private readonly sceneDepth = { value: null as THREE.DepthTexture | null };
  private readonly focusLens = { value: new THREE.Vector4() };
  private readonly lensAspect = { value: 1 };
  private readonly photoGrade = { value: new THREE.Vector4() };
  private readonly photoTone = { value: new THREE.Vector3() };
  private readonly photoMotion = { value: new THREE.Vector4() };
  private readonly bokehSides = { value: 0 };
  private readonly sampleWeight = { value: 1 };
  private readonly sourceTexel = { value: new THREE.Vector2() };
  private readonly postBlur = { value: 0 };
  private readonly postCinematic = { value: false };
  private readonly sunGlare = { value: new THREE.Vector3() };
  private target?: THREE.WebGLRenderTarget;
  private bloom?: HighlightBloom;
  private hdrSupported = false;
  private samples = 0;
  private highSamples = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.output.renderToScreen = true;
    Object.assign(this.output.uniforms, {
      bloomMap: this.bloomMap, bloomGain: this.bloomGain, sceneDepth: this.sceneDepth,
      focusLens: this.focusLens, lensAspect: this.lensAspect,
      photoGrade: this.photoGrade, photoTone: this.photoTone, photoMotion: this.photoMotion,
      bokehSides: this.bokehSides, sampleWeight: this.sampleWeight,
      sourceTexel: this.sourceTexel,
      postBlur: this.postBlur,
      postCinematic: this.postCinematic,
      uSunGlare: this.sunGlare,
    });
    this.output.material.depthTest = this.output.material.depthWrite = false;
    this.output.material.fragmentShader = this.output.material.fragmentShader
      .replace('void main() {', /* glsl */ `
        uniform sampler2D bloomMap;
        uniform float bloomGain;
        uniform sampler2D sceneDepth;
        uniform vec4 focusLens;
        uniform float lensAspect;
        uniform vec4 photoGrade;
        uniform vec3 photoTone;
        uniform vec4 photoMotion;
        uniform float bokehSides;
        uniform float sampleWeight;
        uniform vec2 sourceTexel;
        uniform float postBlur;
        uniform bool postCinematic;
        uniform vec3 uSunGlare;

        float sceneDistance(vec2 uv) {
          float depth = texture2D(sceneDepth, uv).r;
          return focusLens.x * focusLens.y / mix(focusLens.y, focusLens.x, depth);
        }

        ${OLED_GRADE_GLSL}

        vec3 resolveRacingColor(vec2 uv, vec3 center) {
          vec2 fromFocus = uv - vec2(0.5, 0.46);
          float rim = postBlur > 0.0 ? smoothstep(0.17, 0.48, length(fromFocus)) : 0.0;
          vec3 outColor = center;
          if (postBlur * rim > 0.0015) {
            vec2 streak = fromFocus * (postBlur * rim);
            vec3 blurred = outColor * 0.34;
            blurred += 0.23 * texture2D(tDiffuse, uv + streak * 0.45).rgb;
            blurred += 0.23 * texture2D(tDiffuse, uv - streak * 0.45).rgb;
            blurred += 0.10 * texture2D(tDiffuse, uv + streak).rgb;
            blurred += 0.10 * texture2D(tDiffuse, uv - streak).rgb;
            outColor = blurred;
          }
          return outColor;
        }

        vec3 focusAt(vec2 uv, vec3 center) {
          float distance = sceneDistance(uv);
          float separation = abs(distance - focusLens.z) / max(distance, focusLens.z);
          float radius = smoothstep(0.28, 0.93, separation) * focusLens.w * 0.016;
          if (radius < 0.0005) return center;
          vec3 color = center;
          float total = 1.0;
          for (int i = 0; i < 8; i++) {
            float theta = float(i) * 2.399963;
            float boundary = 1.0;
            if (bokehSides > 0.0) {
              float sector = 6.283185 / bokehSides;
              boundary = cos(0.5 * sector) / cos(mod(theta + 0.5 * sector, sector) - 0.5 * sector);
            }
            vec2 offset = vec2(cos(theta) / lensAspect, sin(theta)) * sqrt((float(i) + 0.5) / 8.0) * boundary;
            vec2 sampleUv = uv + offset * radius;
            float sampleDepth = sceneDistance(sampleUv);
            // Keep sharply focused foreground geometry out of the background blur.
            float weight = smoothstep(distance * 0.64, distance * 0.95, sampleDepth);
            color += texture2D(tDiffuse, sampleUv).rgb * weight;
            total += weight;
          }
          return color / total;
        }

        vec3 shutterAt(vec2 uv, vec3 center) {
          float distance = sceneDistance(uv);
          float backdrop = smoothstep(photoMotion.w * 1.22, photoMotion.w * 2.5, distance);
          vec2 shift = (photoMotion.xy + (uv - 0.5) * photoMotion.z) * backdrop / max(distance, 1.0);
          shift = clamp(shift, vec2(-0.045), vec2(0.045));
          if (dot(shift, shift) < 0.00000004) return center;
          vec3 sum = center;
          float total = 1.0;
          for (int i = 1; i <= 6; i++) {
            vec2 pos = uv + shift * (float(i) / 6.0 - 0.58);
            float weight = smoothstep(photoMotion.w * 1.2, photoMotion.w * 1.65, sceneDistance(pos));
            sum += texture2D(tDiffuse, pos).rgb * weight;
            total += weight;
          }
          return sum / total;
        }

        void main() {`)
      .replace('gl_FragColor = texture2D( tDiffuse, vUv );', `
        gl_FragColor = texture2D( tDiffuse, vUv );
        if (photoMotion.w > 0.0) gl_FragColor.rgb = shutterAt(vUv, gl_FragColor.rgb);
        if (focusLens.w > 0.0) gl_FragColor.rgb = focusAt(vUv, gl_FragColor.rgb);
        if (photoMotion.w <= 0.0 && focusLens.w <= 0.0 && postBlur > 0.0015) {
          gl_FragColor.rgb = resolveRacingColor(vUv, gl_FragColor.rgb);
        }
        if (bloomGain > 0.0) gl_FragColor.rgb += texture2D(bloomMap, vUv).rgb * bloomGain;`)
      .replace('// tone mapping', `
        if (photoTone.z > 0.0) {
          vec3 rgb = max(gl_FragColor.rgb, 0.0);
          float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
          rgb = mix(vec3(luma), rgb, 1.0 + photoGrade.y);
          rgb *= vec3(1.0 + 0.35 * photoTone.x, 1.0, 1.0 - 0.45 * photoTone.x);
          rgb = (rgb - 0.18) * (1.0 + photoGrade.x * 0.70) + 0.18 + photoGrade.z * 0.12;
          rgb = mix(rgb, luma * vec3(1.22, 1.03, 0.71), photoGrade.w);
          vec2 lens = (vUv - 0.5) * vec2(photoTone.z, 1.0);
          rgb *= 1.0 - photoTone.y * smoothstep(0.19, 0.61, length(lens)) * 0.72;
          gl_FragColor.rgb = max(rgb, 0.0);
        }
        // tone mapping`)
      .replace(/}\s*$/, `
        if (postCinematic) gl_FragColor.rgb = applyDisplayGrade(gl_FragColor.rgb, vUv, uSunGlare);
        gl_FragColor = vec4(clamp(gl_FragColor.rgb, 0.0, 1.0) * sampleWeight, 1.0);
      }`);
    this.detectSupport();
  }

  public detectSupport(): void {
    this.release();
    this.samples = 0;
    this.highSamples = 0;
    const gl = this.renderer.getContext();
    // Accept either float or half-float color buffer extension so integrated GPUs stay on 16-bit HDR.
    this.hdrSupported = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    if (!this.hdrSupported || !('getInternalformatParameter' in gl)) return;
    const counts = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array | null;
    // Some mobile GPUs offer four samples as their smallest supported count.
    this.samples = counts?.find(count => count === 2) ?? counts?.find(count => count === 4) ?? 0;
    this.highSamples = counts?.find(count => count === 4) ?? this.samples;
  }

  public render(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    multisample: boolean,
    bloomGain: number,
    cinematic: boolean,
    photo?: PhotoEffects,
    highQuality = false,
    sample?: PhotoSample,
    post?: PostEffects,
    preferHdr = false,
  ): boolean {
    const focus = Boolean(photo);
    const samples = multisample && !focus ? (highQuality ? this.highSamples : this.samples) : 0;
    // Stay on the native canvas when a four-sample HDR buffer is unavailable.
    if (!focus && bloomGain > 0 && samples !== 4) return false;
    const wantsPost = Boolean(post && (post.blur > 0.0015 || post.cinematic));
    if ((!this.hdrSupported && !photo) || (!samples && bloomGain <= 0 && !focus && !wantsPost && !preferHdr)) return false;
    const { x: width, y: height } = this.renderer.getDrawingBufferSize(this.size);
    if (this.target && (this.target.samples !== samples || Boolean(this.target.depthTexture) !== Boolean(focus))) this.release();
    const resized = this.target?.width !== width || this.target.height !== height;
    if (resized) this.allocations++;
    this.target ??= new THREE.WebGLRenderTarget(width, height, {
      type: this.hdrSupported ? THREE.HalfFloatType : THREE.UnsignedByteType,
      colorSpace: THREE.LinearSRGBColorSpace,
      samples,
      resolveDepthBuffer: false,
      ...(focus ? { depthTexture: new THREE.DepthTexture(width, height, THREE.UnsignedIntType) } : {}),
    });
    this.target.setSize(width, height);
    this.renderer.setRenderTarget(this.target);
    const gl = this.renderer.getContext();
    if (resized && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      this.renderer.setRenderTarget(null);
      this.release();
      if (sample) return false;
      if (samples) {
        if (highQuality) {
          this.highSamples = this.samples === samples ? 0 : this.samples;
          return this.render(scene, camera, true, bloomGain, cinematic, photo, true, undefined, post, preferHdr);
        }
        this.samples = this.highSamples = 0;
        return this.render(scene, camera, false, bloomGain, cinematic, photo, false, undefined, post, preferHdr);
      }
      if (photo && this.hdrSupported && !sample) {
        this.hdrSupported = false;
        return this.render(scene, camera, false, bloomGain, cinematic, photo);
      }
      this.hdrSupported = false;
      return false;
    }
    try {
      this.renderer.render(scene, camera);
    } finally {
      this.renderer.setRenderTarget(null);
    }
    this.present(this.target, camera, this.hdrSupported ? bloomGain : 0, cinematic, photo, sample, post);
    return true;
  }

  public present(
    source: THREE.WebGLRenderTarget,
    camera: THREE.PerspectiveCamera,
    bloomGain: number,
    cinematic: boolean,
    photo?: PhotoEffects,
    sample?: PhotoSample,
    post?: PostEffects,
  ): void {
    try {
      if (bloomGain > 0) {
        this.bloom ??= new HighlightBloom();
        this.bloomMap.value = this.bloom.render(this.renderer, source, cinematic);
      }
    } finally {
      this.renderer.setRenderTarget(null);
    }
    this.bloomGain.value = bloomGain;
    this.sceneDepth.value = source.depthTexture;
    this.sourceTexel.value.set(1 / Math.max(1, source.width), 1 / Math.max(1, source.height));
    const applyPost = Boolean(post && !sample && !photo);
    this.postBlur.value = applyPost ? (post?.blur ?? 0) : 0;
    this.postCinematic.value = applyPost && Boolean(post?.cinematic);
    if (applyPost && post?.sunGlare) this.sunGlare.value.copy(post.sunGlare);
    else this.sunGlare.value.set(0, 0, 0);
    this.focusLens.value.set(camera.near, camera.far, photo?.distance ?? 1, photo?.strength ?? 0);
    this.lensAspect.value = camera.aspect;
    const settings = photo?.settings;
    if (photo && settings) {
      this.photoGrade.value.set(settings.contrast / 100, settings.color / 100, settings.brightness / 100, settings.sepia / 100);
      this.photoTone.value.set(settings.temperature / 100, settings.vignette / 100, settings.vignetteStyle === 'wide' ? 0.52 : 1);
      this.bokehSides.value = settings.bokeh === 'round' ? 0 : settings.bokeh === 'pentagon' ? 5 : 6;
      const shutter = Math.max(0, 1 / settings.shutter - 1 / 500);
      const spread = shutter * camera.zoom / Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
      const { x, y, z } = photo.velocity;
      this.photoMotion.value.set(x * spread * 0.5 / camera.aspect, y * spread * 0.5, z * spread,
        shutter && photo.velocity.lengthSq() > 16 ? photo.carDistance : 0);
    } else {
      this.photoTone.value.z = 0;
      this.photoMotion.value.w = 0;
    }
    this.sampleWeight.value = sample?.weight ?? 1;
    const autoClear = this.renderer.autoClear;
    this.output.renderToScreen = !sample;
    this.output.material.blending = sample ? THREE.CustomBlending : THREE.NoBlending;
    this.output.material.blendSrc = THREE.OneFactor;
    this.output.material.blendDst = THREE.OneFactor;
    this.output.material.blendSrcAlpha = THREE.ZeroFactor;
    this.output.material.blendDstAlpha = THREE.OneFactor;
    try {
      if (sample) this.renderer.autoClear = false;
      this.output.render(this.renderer, sample?.target ?? source, source, 0, false);
    } finally {
      this.output.material.blending = THREE.NoBlending;
      this.renderer.autoClear = autoClear;
    }
  }

  public get supportsFourSamples(): boolean { return this.hdrSupported && this.highSamples === 4; }
  public get supportsHdr(): boolean { return this.hdrSupported; }

  public get multisampled(): boolean { return (this.target?.samples ?? 0) > 0; }

  public release(): void {
    this.target?.dispose();
    this.target = undefined;
    this.sceneDepth.value = null;
  }

  public dispose(): void {
    this.release();
    this.output.dispose();
    this.bloom?.dispose();
  }
}
