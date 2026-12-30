import type { TimeOfDay } from '../core/timeOfDay';
import { GpuTimer } from '../telemetry/driveReport';
import { ResolutionControl } from './resolutionControl';
import { playerShadow } from './playerShadow';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';
import { loadDaySky } from './daySky';
import { surfaceAnisotropy, syncLoadedSurfaceAnisotropy } from './realSurfaces';
import * as THREE from 'three';
import {
  createValleySky, GOLDEN_HAZE, GOLDEN_SUN_COLOR, GOLDEN_SUN_DIRECTION,
  VALLEY_HAZE, VALLEY_SUN_COLOR, VALLEY_SUN_DIRECTION,
} from './valleySky';
import { clamp, smoothstep } from '../core/math';
import { filterCarSpecular } from './specularAntialiasing';
import type { GraphicsSettings, PerformanceMetrics } from '../core/types';
import { aerialPerspective } from './atmosphere';
import { bakedLightingUniforms } from '../track/bakedLighting';
import { getPaintLighting, setPaintLighting } from './paint';
import { configureCarKtx2 } from './ktx2';
import { getProceduralTextures, setProceduralTextureAnisotropy, setTextureAnisotropyLimit } from './textureGenerator';
import { setBarrierTextureAnisotropy } from '../track/barrierTextures';
import { setDebrisBarrierAnisotropy } from '../track/debrisBarrier';
import { bloomStrength, GRAPHICS_PRESETS, samplingFloor, samplingPreset, resolveSunGlareEnabled, useCompactPost, usesDynamicResolution } from './graphicsSettings';
import { renderPhotoSamples } from './photoSampling';
import type { PhotoSettings } from './photoSettings';
import { TrackRenderPass, type PhotoEffects, type PostEffects } from './trackRenderPass';
import { HighComposer, highPixelRatio } from './highComposer';
import { isPhoneViewport } from '../ui/viewport';

const eyeCamDir = new THREE.Vector3();
const shadowLook = new THREE.Vector3();

const SUN_DISTANCE = 220;
const SHOWROOM_EXPOSURE = 1.0;
const TRACK_EXPOSURE = 1.08;
const SKY_BOUNCE = 0xbad7ff;
const ASPHALT_BOUNCE = 0x5c5b58;
const SUN_AXES = [VALLEY_SUN_DIRECTION, GOLDEN_SUN_DIRECTION].map(direction => {
  const right = new THREE.Vector3(0, 1, 0).cross(direction).normalize();
  return { direction, right, up: new THREE.Vector3().crossVectors(direction, right) };
});
const SHOWROOM_FOV = 39;
const SHOWROOM_COLOR = 0x2e4147;
const PORTRAIT_ANGLE = 2.17;
const PORTRAIT_PITCH = 0.32;
const PORTRAIT_FOV = 19;
const PORTRAIT_FILL = 0.97;
const WORKSHOP_PAINT_LIGHTING = {
  keyDir: new THREE.Vector3(5, 6.5, -5),
  keyColor: 0xfff5ea,
  keyIntensity: 1.05,
  fillDir: new THREE.Vector3(-3.5, 5.5, 6),
  fillColor: 0xe6f0ff,
  fillIntensity: 0.78,
  envGain: 1.08,
  sunGated: false,
};
const OVERCAST_SUN = new THREE.Color(0xd9e5f5);
const OVERCAST_SKY = new THREE.Color(0xa9bed5);
const WET_HAZE = new THREE.Color(0xbac5cb);
const DRY_HAZE_DENSITY = 0.00038;
// Cull distant scenery past the area covered by the circuit landscape.
const TRACK_VIEW_DISTANCE = 1650;
// Include the northern ridgeline beyond the first wooded slopes at Spielberg.
const SPIELBERG_VIEW_DISTANCE = 3600;
const PHONE_PIXEL_BUDGET = 1_650_000;

export class SimRenderer {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private timeOfDay: TimeOfDay = 'daylight';
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly showroomGroup = new THREE.Group();
  private readonly workshopStage = new THREE.Group();
  private readonly trackRootGroup = new THREE.Group();
  private playerDepth?: ReturnType<typeof playerShadow>;
  private readonly disabledCasters = new WeakSet<THREE.Object3D>();
  private playerOnly = false;
  private bakedStaticOnly = false;
  private readonly shadowFocus = new THREE.Vector3();

  public get usesBakedStaticShadows(): boolean {
    return !this.showroomActive && (this.currentSettings.preset === 'low' || this.bakedStaticOnly);
  }

  public bindShadowCar(mount:THREE.Group, spec:VehiclePhysicalSpec) {
    this.playerDepth = playerShadow(mount,spec);
  }

  private readonly restrictCaster = (node:THREE.Object3D) => {
    if (!(node instanceof THREE.Mesh) || node.parent === this.playerDepth?.group) return;
    let inTrackRoot = false;
    if (this.bakedStaticOnly && !this.showroomActive) {
      let cur: THREE.Object3D | null = node;
      while (cur) {
        if (cur === this.trackRootGroup) { inTrackRoot = true; break; }
        cur = cur.parent;
      }
    }
    const disable = this.playerOnly || inTrackRoot;
    if (disable && node.castShadow) {
      this.disabledCasters.add(node);
      node.castShadow = false;
    } else if (!disable && this.disabledCasters.delete(node)) node.castShadow = true;
  };

  private daySky?: Awaited<ReturnType<typeof loadDaySky>>;
  private sky?: ReturnType<typeof createValleySky>;
  private showroomEnvironment: THREE.WebGLRenderTarget;
  private readonly trackEnvironments = new Map<'day' | 'golden' | 'night', THREE.WebGLRenderTarget>();
  private frameMultisampled = false;
  private readonly canvasMSAA: boolean;
  private eyeAdaptation = 1.0;
  private baseToneExposure = SHOWROOM_EXPOSURE;
  private cloudCover = 0;

  public get targetAllocations(): number {
    return this.trackRenderPass?.allocations ?? 0;
  }

  public get resolutionScale(): number { return this.effectiveResScale; }

  public get frameAA(): string {
    return this.frameMultisampled ? 'msaa' : 'off';
  }
  private trackRenderPass?: TrackRenderPass;
  private highComposer?: HighComposer;
  private lastAnisotropy = 0;
  private lastAnisotropyKey = '';
  private gpuTimer?: GpuTimer;
  private gpuFrame = 0;
  private readonly onContextRestored = () => {
    this.gpuTimer = undefined;
    this.trackRenderPass?.detectSupport();
    this.highComposer?.dispose();
    this.highComposer = undefined;
    this.showroomEnvironment.dispose();
    this.showroomEnvironment = this.buildShowroomEnvironment();
    this.disposeTrackEnvironments();
    if (this.showroomActive) this.scene.environment = this.showroomEnvironment.texture;
    else this.setTrackWetness(this.wetness);
    this.renderer.shadowMap.needsUpdate = true;
    this.workshopDirty = true;
    this.photoPreviewDirty = true;
  };

  public readonly foliageLight = new THREE.Color();

  private currentSettings: GraphicsSettings;
  private wetness = 0;
  private photoExposure = 0;
  private photoLighting?: PhotoSettings['lighting'];
  private photoEffects?: PhotoEffects;
  private photoPreview = false;
  private photoPreviewDirty = false;
  private readonly trackHaze = new THREE.Color();
  private sunAxes = SUN_AXES[0];
  private effectiveResScale = 1.0;
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private showroomTime = 0;
  private showroomFrame: Pick<DOMRectReadOnly, 'x' | 'y' | 'width' | 'height'> | null = null;
  private showroomActive = true;

  // Frame time / 1% low tracking
  private readonly frameTimes = new Float64Array(120);
  private readonly sortedTimes = new Float64Array(120);
  private frameIndex = 0;
  private frameCount = 0;
  private lastPerfUpdate = 0;
  private readonly resolutionControl = new ResolutionControl();
  private cachedPerf: PerformanceMetrics = {
    fps: 60,
    frameTimeMs: 16.6,
    onePercentLowFps: 60,
    physicsTimeMs: 0,
    drawCalls: 0,
    triangles: 0,
    memoryMb: null,
    resolutionScale: 1,
  };

  constructor(canvas: HTMLCanvasElement, initialSettings: GraphicsSettings, private readonly spielberg = false) {
    this.currentSettings = { ...initialSettings };
    this.effectiveResScale = samplingPreset(initialSettings) === 'high'
      ? highPixelRatio() * initialSettings.resolutionScale
      : clamp(initialSettings.resolutionScale, samplingFloor(initialSettings), 1);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
      logarithmicDepthBuffer: false,
    });
    this.canvasMSAA = this.renderer.getContext().getContextAttributes()?.antialias ?? false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = SHOWROOM_EXPOSURE;
    this.renderer.info.autoReset = false;
    this.renderer.shadowMap.enabled = initialSettings.shadowQuality > 0;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    setTextureAnisotropyLimit(this.renderer.capabilities.getMaxAnisotropy());
    setBarrierTextureAnisotropy(this.renderer.capabilities.getMaxAnisotropy());
    setDebrisBarrierAnisotropy(this.renderer.capabilities.getMaxAnisotropy());
    configureCarKtx2(this.renderer);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0d12);
    this.scene.fog = new THREE.FogExp2(VALLEY_HAZE, DRY_HAZE_DENSITY);

    this.camera = new THREE.PerspectiveCamera(
      initialSettings.fov,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.15,
      spielberg ? SPIELBERG_VIEW_DISTANCE : TRACK_VIEW_DISTANCE,
    );

    this.showroomEnvironment = this.buildShowroomEnvironment();
    this.scene.environment = this.showroomEnvironment.texture;

    // Studio and night fill only. Daytime indirect light comes from the sky.
    this.hemiLight = new THREE.HemisphereLight(SKY_BOUNCE, ASPHALT_BOUNCE, 0.06);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(VALLEY_SUN_COLOR, 4.4);
    this.sunLight.position.copy(VALLEY_SUN_DIRECTION).multiplyScalar(SUN_DISTANCE);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.camera.near = 35;
    this.sunLight.shadow.camera.far = 160;
    this.sunLight.shadow.bias = -0.00045;
    this.sunLight.shadow.normalBias = 0.02;
    this.sunLight.shadow.radius = 0.95;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.scene.add(this.trackRootGroup);
    this.trackRootGroup.addEventListener('childadded', e => e.child.traverse(this.restrictCaster));
    this.scene.add(this.showroomGroup);

    this.buildShowroomStage();
    this.buildWorkshopStage();
    this.workshopStage.visible = false;
    this.scene.add(this.workshopStage);
    this.applyGraphicsSettings(initialSettings);
    this.resize();
  }

  private buildShowroomEnvironment(): THREE.WebGLRenderTarget {
    // High-contrast HDR automotive studio cyclorama with crisp overhead light-tunnel strips,
    // dark negative-fill walls, and a clean horizon ribbon so curved bodywork reads razor sharp.
    const width = 1024, height = 512;
    const pixels = new Uint16Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const lat = Math.PI * ((y + 0.5) / height - 0.5);
      const up = Math.sin(lat);
      const horiz = Math.cos(lat);
      // Dark obsidian negative-fill dome & floor with subtle studio wall tone.
      let baseR = 0.032, baseG = 0.044, baseB = 0.062;
      if (up >= 0) {
        const wall = 1 - smoothstep(0.0, 0.55, up);
        baseR = THREE.MathUtils.lerp(0.018, 0.095, wall);
        baseG = THREE.MathUtils.lerp(0.026, 0.115, wall);
        baseB = THREE.MathUtils.lerp(0.042, 0.148, wall);
      } else {
        const floorFade = smoothstep(0.0, 0.34, -up);
        baseR = THREE.MathUtils.lerp(0.085, 0.012, floorFade);
        baseG = THREE.MathUtils.lerp(0.098, 0.016, floorFade);
        baseB = THREE.MathUtils.lerp(0.118, 0.024, floorFade);
      }
      // Crisp studio cyclorama horizon bounce line wrapping around vertical doors & arches.
      const horizonLine = Math.exp(-Math.pow((up - 0.015) / 0.036, 2)) * 1.15;
      const lowerEdge = Math.exp(-Math.pow((up + 0.045) / 0.022, 2)) * 0.22;

      for (let x = 0; x < width; x++) {
        const lon = ((x + 0.5) / width - 0.5) * Math.PI * 2;
        const dx = Math.cos(lon) * horiz;
        const dz = Math.sin(lon) * horiz;
        let r = baseR + horizonLine * 0.92 + lowerEdge * 0.65;
        let g = baseG + horizonLine * 0.98 + lowerEdge * 0.72;
        let b = baseB + horizonLine * 1.08 + lowerEdge * 0.85;

        // Main overhead architectural LED softbox strip curving across hood, roof, and glass.
        if (up > 0.32) {
          const sx = dx / up;
          const sz = dz / up;
          const mainBar = (1 - smoothstep(0.24, 0.34, Math.abs(sx + 0.12)))
            * (1 - smoothstep(1.25, 1.55, Math.abs(sz)));
          const sideBarL = (1 - smoothstep(0.16, 0.24, Math.abs(sx - 1.12)))
            * (1 - smoothstep(1.10, 1.38, Math.abs(sz + 0.12)));
          const sideBarR = (1 - smoothstep(0.16, 0.24, Math.abs(sx + 1.18)))
            * (1 - smoothstep(1.05, 1.32, Math.abs(sz - 0.08)));
          const overhead = mainBar * 10.5 + sideBarL * 7.8 + sideBarR * 6.8;
          r += overhead * (1.0 + 0.04 * sideBarR);
          g += overhead * 0.99;
          b += overhead * (0.98 + 0.06 * sideBarL);
        }

        // Opposing warm key kicker and cool fill kicker carve out fender haunches & door creases.
        const keyPanel = smoothstep(0.66, 0.82, dx * 0.62 + up * 0.36 - dz * 0.69)
          * (1 - smoothstep(0.08, 0.28, Math.abs(up - 0.22)));
        const fillPanel = smoothstep(0.68, 0.86, -dx * 0.72 + up * 0.28 + dz * 0.64)
          * (1 - smoothstep(0.06, 0.24, Math.abs(up - 0.16)));
        r += keyPanel * 5.8 + fillPanel * 2.1;
        g += keyPanel * 5.5 + fillPanel * 2.7;
        b += keyPanel * 5.0 + fillPanel * 3.5;

        const offset = (y * width + x) * 4;
        pixels[offset] = THREE.DataUtils.toHalfFloat(r);
        pixels[offset + 1] = THREE.DataUtils.toHalfFloat(g);
        pixels[offset + 2] = THREE.DataUtils.toHalfFloat(b);
        pixels[offset + 3] = THREE.DataUtils.toHalfFloat(1);
      }
    }
    const source = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
    source.colorSpace = THREE.LinearSRGBColorSpace;
    source.mapping = THREE.EquirectangularReflectionMapping;
    source.wrapS = THREE.RepeatWrapping;
    source.minFilter = source.magFilter = THREE.LinearFilter;
    source.needsUpdate = true;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const target = pmrem.fromEquirectangular(source);
    pmrem.dispose();
    source.dispose();
    return target;
  }

  private buildShowroomStage(): void {
    const textures = getProceduralTextures();
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(42, 48),
      new THREE.MeshStandardMaterial({
        map: textures.showroomFloorMap,
        color: 0x96a8a1,
        roughness: 0.69,
        metalness: 0.16,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.12;
    floor.receiveShadow = true;
    this.showroomGroup.add(floor);

    const floorGrid = new THREE.GridHelper(56, 28, 0x425b4b, 0x314a40);
    floorGrid.position.y = -0.116;
    this.showroomGroup.add(floorGrid);

    const podium = new THREE.Mesh(
      new THREE.CylinderGeometry(3.42, 3.52, 0.12, 64),
      new THREE.MeshStandardMaterial({ color: 0x25352d, roughness: 0.53, metalness: 0.28 })
    );
    podium.position.y = -0.062;
    podium.receiveShadow = true;
    this.showroomGroup.add(podium);

    const edge = new THREE.Mesh(
      new THREE.RingGeometry(3.36, 3.39, 64),
      new THREE.MeshBasicMaterial({ color: 0x9bc95d })
    );
    edge.rotation.x = -Math.PI / 2;
    edge.position.y = 0.004;
    this.showroomGroup.add(edge);

    // These fixtures stay shadow-free for the menu's live preview.
    const keyLight = new THREE.SpotLight(0xe6fff2, 124, 28, Math.PI / 4, 0.65, 1.5);
    keyLight.position.set(4, 5.2, -4.5);
    this.showroomGroup.add(keyLight);

    const rimLight = new THREE.SpotLight(0xb6d894, 105, 24, Math.PI / 3, 0.75, 1.5);
    rimLight.position.set(-4.2, 3.6, 4.8);
    this.showroomGroup.add(rimLight);
  }

  private buildWorkshopStage(): void {
    const studio = new THREE.Mesh(new THREE.SphereGeometry(32, 40, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { sky: { value: new THREE.Color(0x5a7186) }, floor: { value: new THREE.Color(0x1b2938) } },
      vertexShader: `
        varying vec3 direction;
        void main() {
          direction = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 direction;
        uniform vec3 sky, floor;
        void main() {
          vec3 ray = normalize(direction);
          float grad = smoothstep(-0.57, 0.65, ray.y);
          float pool = pow(max(0.0, dot(ray, normalize(vec3(-0.35, 0.45, 0.7)))), 3.0);
          gl_FragColor = vec4(mix(floor, sky, grad) + vec3(0.11, 0.14, 0.18) * pool, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    }));
    const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 96), new THREE.ShaderMaterial({
      uniforms: { color: { value: new THREE.Color(0x607992) } },
      vertexShader: `
        varying vec2 spot;
        void main() {
          spot = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 spot;
        uniform vec3 color;
        void main() {
          float ring = length(spot);
          float pool = exp(-dot(spot * vec2(0.12, 0.09), spot * vec2(0.12, 0.09)));
          float edge = smoothstep(15.0, 30.0, ring);
          vec2 footprint = spot * vec2(1.02, 0.43);
          float contact = exp(-pow(dot(footprint, footprint), 1.45) * 1.19);
          vec2 shifted = (spot - vec2(0.67, -0.24)) * vec2(0.62, 0.37);
          float softShadow = exp(-dot(shifted, shifted) * 1.8);
          gl_FragColor = vec4(color * (0.52 + 0.75 * pool) * (1.0 - 0.72 * contact) * (1.0 - 0.32 * softShadow), 1.0 - edge);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
      transparent: true, depthWrite: false,
    }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.007;
    ground.renderOrder = -1;
    this.workshopStage.add(studio, ground);
    // Sculpted 3-point automotive key / negative-fill / rear-rim lighting for clear form contrast.
    for (const [color, intensity, x, y, z] of [
      [0xfff5ea, 2.45, 5, 6.5, -5], [0xc8dcff, 0.58, -6, 2.5, -3], [0xeef5ff, 1.45, -3.5, 5.5, 6],
    ]) {
      const light = new THREE.DirectionalLight(color, intensity);
      light.position.set(x, y, z);
      this.workshopStage.add(light);
    }
  }

  public get sunDirection() { return this.sunAxes.direction; }

  public getTrackRoot(): THREE.Group {
    return this.trackRootGroup;
  }

  private trackEnvironment(mode: 'day' | 'golden' | 'night'): THREE.Texture | null {
    if (!this.sky) return null;
    let target = this.trackEnvironments.get(mode);
    if (!target) {
      const source = mode === 'day' && this.daySky
        ? this.daySky.texture
        : this.sky.probe(mode === 'night' ? 'night' : mode === 'golden');
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      target = pmrem.fromEquirectangular(source);
      pmrem.dispose();
      this.trackEnvironments.set(mode, target);
    }
    return target.texture;
  }

  private disposeTrackEnvironments(): void {
    for (const target of this.trackEnvironments.values()) target.dispose();
    this.trackEnvironments.clear();
  }

  public async prepareTrackAtmosphere(): Promise<void> {
    if (this.sky) return;
    // The sky owns the HDR panorama shared by the dome and the cached PMREM.
    this.daySky = await loadDaySky();
    this.sky = createValleySky(this.camera.far - 20);
    this.sky.mesh.visible = !this.showroomActive;
    this.scene.add(this.sky.mesh);
    this.setTrackWetness(this.wetness);
  }

  public setShowroomMode(active: boolean): void {
    this.showroomActive = active;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.eyeAdaptation = 1.0;
    this.baseToneExposure = active ? SHOWROOM_EXPOSURE : TRACK_EXPOSURE;
    this.renderer.toneMappingExposure = this.baseToneExposure;
    this.resolutionControl.reset();
    this.showroomGroup.visible = active && !this.workshopActive;
    this.trackRootGroup.visible = !active;
    if (this.sky) this.sky.mesh.visible = !active;
    this.camera.fov = active ? SHOWROOM_FOV : this.currentSettings.fov;
    this.camera.near = 0.15;

    if (active) {
      this.trackRenderPass?.release();
      this.disposeHighComposer();
      this.updateShowroomProjection();
      this.scene.environment = this.showroomEnvironment.texture;
      this.scene.environmentIntensity = this.reflectionIntensity() * 1.15;
      this.scene.background = new THREE.Color(SHOWROOM_COLOR);
      this.scene.fog = new THREE.FogExp2(SHOWROOM_COLOR, 0.043);
      bakedLightingUniforms.uBakeShadowStrength.value = 0;
      bakedLightingUniforms.uBakeAoStrength.value = 0;
      this.sunLight.color.setHex(0xf0fff5);
      this.sunLight.intensity = 2.8;
      this.sunLight.target.position.set(0, 0, 0);
      this.sunLight.position.set(53, 64, 39);
      this.hemiLight.visible = true;
      this.hemiLight.intensity = 0.08;
      this.hemiLight.color.setHex(0xe1efe7);
      this.hemiLight.groundColor.setHex(0x283630);
      setPaintLighting({
        keyDir: this.sunLight.position,
        keyColor: 0xf4fff8,
        keyIntensity: 0.92,
        fillDir: new THREE.Vector3(-4.2, 3.6, 4.8),
        fillColor: 0xc2d8aa,
        fillIntensity: 0.55,
        envGain: 1.0,
        sunGated: false,
      });
    } else {
      this.camera.clearViewOffset();
      this.scene.background = new THREE.Color(VALLEY_HAZE);
      this.scene.fog = new THREE.FogExp2(VALLEY_HAZE, DRY_HAZE_DENSITY);
      this.setTrackWetness(this.wetness);
      this.syncTrackAnisotropy();
      this.updateSunShadowTarget({ x: 0, y: 0, z: 0 });
    }
    this.renderer.shadowMap.autoUpdate = !active;
    if (this.currentSettings.preset === 'medium') this.applyGraphicsSettings(this.currentSettings,false);
    this.updateShadowFrustum();
  }

  public setTrackWetness(value: number, time: TimeOfDay = this.timeOfDay): void {
    this.timeOfDay = time;
    this.wetness = value;
    if (this.showroomActive) return;
    const photoLighting = this.photoLighting;
    const night = time === 'night';
    const golden = !night && (photoLighting && photoLighting !== 'session' ? photoLighting : time) === 'golden-hour';
    const cloud = smoothstep(0.15, 0.85, value) * (golden ? 0.58 : 1);
    const day = !golden && !night ? this.daySky : undefined;
    if (this.sky) this.sky.mesh.visible = !day;
    this.scene.background = day?.texture ?? null;
    this.scene.backgroundIntensity = 1 - cloud * 0.45;
    this.sunAxes = day?.axes ?? SUN_AXES[Number(golden)];
    const stops = this.photoExposure + (this.currentSettings.exposure ?? 0);
    this.cloudCover = cloud;
    this.baseToneExposure = TRACK_EXPOSURE * 2 ** stops;
    this.renderer.toneMappingExposure = this.baseToneExposure * this.eyeAdaptation;
    if (night) {
      this.sunLight.color.setHex(0xb2cafa);
      this.sunLight.intensity = 0.90;
      this.hemiLight.color.setHex(0xa3bce7);
      this.hemiLight.groundColor.setHex(0x2e2a36);
      this.hemiLight.visible = true;
      this.hemiLight.intensity = 0.05;
      this.foliageLight.setRGB(0.092, 0.13, 0.20);
      this.scene.environment = this.trackEnvironment('night') ?? this.showroomEnvironment.texture;
      this.scene.environmentIntensity = this.reflectionIntensity() * 0.65;
      this.trackHaze.setHex(0x253254).lerp(new THREE.Color(0x454f60), cloud);
      if (this.scene.fog instanceof THREE.FogExp2) {
        this.scene.fog.color.copy(this.trackHaze);
        this.scene.fog.density = THREE.MathUtils.lerp(0.00108, 0.0026, cloud);
      }
      aerialPerspective.uSunDir.value.copy(this.sunAxes.direction);
      aerialPerspective.uScatterStrength.value = 0;
      aerialPerspective.uAerialStrength.value = 0;
      bakedLightingUniforms.uBakeShadowStrength.value = 0;
      bakedLightingUniforms.uBakeAoStrength.value = 0.85;
      setPaintLighting({
        keyDir: this.sunAxes.direction,
        keyColor: 0xb2cafa,
        keyIntensity: 0.45,
        fillDir: new THREE.Vector3(0, 1, 0),
        fillColor: 0xdceaff,
        fillIntensity: 0.30,
        envGain: 0.78,
        sunGated: false,
      });
      this.sky?.setWeather(this.trackHaze, this.sunAxes.direction, this.sunLight.color, false, cloud, true);
      return;
    }
    this.hemiLight.visible = false;
    this.hemiLight.intensity = 0;
    this.sunLight.color.setHex(golden ? GOLDEN_SUN_COLOR : VALLEY_SUN_COLOR).lerp(OVERCAST_SUN, cloud);
    this.sunLight.intensity = THREE.MathUtils.lerp(golden ? 5.05 : 4.50, 1.55, cloud);
    this.foliageLight.setRGB(golden ? 1.26 : 1.12, golden ? 0.99 : 1.18, golden ? 0.66 : 0.84)
      .lerp(OVERCAST_SKY, cloud * 0.52);
    this.scene.environment = this.trackEnvironment(golden ? 'golden' : 'day');
    this.scene.environmentIntensity = golden
      ? this.reflectionIntensity() * THREE.MathUtils.lerp(1.04, 0.86, cloud)
      : THREE.MathUtils.lerp([0.88, 0.92, 0.95][this.currentSettings.reflectionQuality], 0.68, cloud);
    aerialPerspective.uSunDir.value.copy(this.sunAxes.direction);
    setPaintLighting({
      keyDir: this.sunAxes.direction,
      keyColor: this.sunLight.color,
      keyIntensity: THREE.MathUtils.lerp(golden ? 1.08 : 1.0, 0.25, cloud),
      fillDir: new THREE.Vector3(0, 1, 0),
      fillColor: golden ? 0xffdfc0 : 0xcce0ff,
      fillIntensity: THREE.MathUtils.lerp(0.18, 0.10, cloud),
      envGain: THREE.MathUtils.lerp(golden ? 1.05 : 1.0, 0.72, cloud),
      sunGated: true,
    });
    aerialPerspective.uSunScatter.value.setHex(golden ? 0xffae66 : 0xffe7c6);
    aerialPerspective.uScatterStrength.value = (golden ? 0.96 : 0.34) * (1 - cloud * 0.85);
    aerialPerspective.uAerialTint.value.setHex(golden ? 0xd6a6b8 : 0x6ca8eb);
    aerialPerspective.uAerialStrength.value = (golden ? 0.24 : 0.30) * (1 - cloud * 0.85);
    bakedLightingUniforms.uBakeShadowStrength.value = THREE.MathUtils.lerp(0.92, 0.14, cloud);
    bakedLightingUniforms.uBakeAoStrength.value = 0.95;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.trackHaze.setHex(golden ? GOLDEN_HAZE : VALLEY_HAZE).lerp(WET_HAZE, cloud);
      this.scene.fog.color.copy(this.trackHaze);
      if (day) {
        this.scene.fog.color.copy(day.horizon).lerp(new THREE.Color(VALLEY_HAZE), 0.28).lerp(WET_HAZE, cloud);
      }
      const dryHaze = day ? 0.00030 : this.spielberg ? (golden ? 0.00042 : 0.00032) : (golden ? 0.00084 : DRY_HAZE_DENSITY);
      this.scene.fog.density = THREE.MathUtils.lerp(dryHaze, 0.00214, cloud);
      this.sky?.setWeather(this.trackHaze, this.sunAxes.direction, this.sunLight.color, golden, cloud);
    }
  }

  public setPhotoPreview(active: boolean): void {
    this.photoPreview = active;
    this.resize();
  }

  public setPhotoEffects(effects?: PhotoEffects): void {
    const stops = effects?.settings.exposure ?? 0;
    const lighting = effects?.settings.lighting;
    const unchanged = this.photoExposure === stops && this.photoLighting === lighting;
    if (this.photoEffects?.settings !== effects?.settings) this.photoPreviewDirty = true;
    this.photoEffects = effects;
    if (unchanged) return;
    this.photoExposure = stops;
    this.photoLighting = lighting;
    this.setTrackWetness(this.wetness);
  }

  public refreshShowroomShadow(): void {
    this.workshopDirty = true;
    if (this.showroomActive && !this.workshopActive) this.renderer.shadowMap.needsUpdate = true;
  }

  private setShadowSize(size: number) {
    const shadow = this.sunLight.shadow;
    if (size && shadow.mapSize.width === size) return;
    if (size) shadow.mapSize.set(size, size);
    shadow.map?.dispose();
    shadow.map = null;
    this.renderer.shadowMap.needsUpdate = true;
  }

  private updateShadowFrustum(): void {
    // Wide shadow frustums ensure grandstands, pit buildings, gantries, overhead bridges,
    // and FIA catch fences cast complete, unclipped shadows across the tarmac & kerbs.
    const isHigh = this.currentSettings.preset === 'high';
    const isMedium = this.currentSettings.preset === 'medium';
    const extent = this.showroomActive ? 5.6 : this.playerOnly ? 7 : isHigh ? 62 : isMedium ? 48 : [18, 30, 38, 48, 62][this.currentSettings.shadowQuality];
    const camera = this.sunLight.shadow.camera;
    camera.left = camera.bottom = -extent;
    camera.right = camera.top = extent;
    camera.near = this.showroomActive ? 65 : 25;
    camera.far = this.showroomActive ? 160 : SUN_DISTANCE + extent + 120;
    camera.updateProjectionMatrix();
    this.renderer.shadowMap.needsUpdate = true;
  }

  public setShowroomFrame(frame: Pick<DOMRectReadOnly, 'x' | 'y' | 'width' | 'height'>): void {
    this.showroomFrame = frame;
    this.workshopDirty = true;
    if (this.showroomActive) this.updateShowroomProjection();
  }

  private updateShowroomProjection(): void {
    const frame = this.showroomFrame;
    if (!frame) {
      this.camera.updateProjectionMatrix();
      return;
    }
    const width = window.innerWidth;
    const height = Math.max(1, window.innerHeight);
    // Shift the full drawing viewport so the optical axis meets the menu's preview area.
    this.camera.setViewOffset(
      width, height,
      (width - frame.width) / 2 - frame.x,
      (height - frame.height) / 2 - frame.y,
      width, height,
    );
  }

  private workshopActive = false;
  private workshopDirty = true;
  private workshopMoving = false;
  private workshopMotionUntil = 0;
  private showroomAngle = 2.28;
  private showroomPitch = 0.22;
  private showroomZoom = 1;

  public get isWorkshopActive(): boolean {
    return this.workshopActive;
  }

  public setWorkshopActive(active: boolean): void {
    if (this.workshopActive === active) return;
    this.workshopActive = active;
    this.workshopMoving = false;
    this.workshopMotionUntil = 0;
    this.workshopStage.visible = active;
    this.showroomGroup.visible = this.showroomActive && !active;
    if (!active) {
      this.showroomFrame = null;
      this.camera.clearViewOffset();
    }
    this.scene.fog = active ? null : new THREE.FogExp2(SHOWROOM_COLOR, 0.043);
    this.eyeAdaptation = 1.0;
    this.baseToneExposure = active ? 1.0 : SHOWROOM_EXPOSURE;
    this.renderer.toneMappingExposure = this.baseToneExposure;
    this.scene.environmentIntensity = active ? 0.78 : this.reflectionIntensity() * 1.15;
    this.hemiLight.color.setHex(active ? 0xffffff : 0xe1efe7);
    this.hemiLight.groundColor.setHex(active ? 0x3b4958 : 0x283630);
    this.hemiLight.intensity = 0.08;
    this.sunLight.intensity = active ? 0 : 2.8;
    this.sunLight.castShadow = !active && this.renderer.shadowMap.enabled;
    if (active) {
      setPaintLighting(WORKSHOP_PAINT_LIGHTING);
    } else if (this.showroomActive) {
      setPaintLighting({
        keyDir: new THREE.Vector3(53, 64, 39),
        keyColor: 0xf4fff8,
        keyIntensity: 0.92,
        fillDir: new THREE.Vector3(-4.2, 3.6, 4.8),
        fillColor: 0xc2d8aa,
        fillIntensity: 0.55,
        envGain: 1.0,
        sunGated: false,
      });
    }
    this.trackRenderPass?.release();
    this.disposeHighComposer();
    this.resetShowroomView();
    this.resize();
  }

  public orbitShowroom(dx: number, dy: number): void {
    if (!dx && !dy) return;
    this.showroomAngle = (this.showroomAngle + dx) % (Math.PI * 2);
    this.showroomPitch = clamp(this.showroomPitch + dy, 0.04, 1.27);
    this.markWorkshopMotion();
  }

  public zoomShowroom(amount: number): void {
    const zoom = clamp(this.showroomZoom * Math.exp(amount), 0.53, 1.6);
    if (zoom === this.showroomZoom) return;
    this.showroomZoom = zoom;
    this.markWorkshopMotion();
  }

  private markWorkshopMotion(): void {
    this.workshopMotionUntil = performance.now() + 160;
    this.workshopDirty = true;
  }

  public resetShowroomView(): void {
    this.showroomAngle = 2.28;
    this.showroomPitch = 0.22;
    this.showroomZoom = 1;
    this.workshopDirty = true;
  }

  public async captureCarPortrait(target: THREE.Object3D): Promise<Blob | null> {
    const gl = this.renderer.getContext();
    if (gl.isContextLost() || !gl.getContextAttributes()?.alpha) return null;

    target.updateWorldMatrix(true, true);
    const corners: THREE.Vector3[] = [];
    const bounds = new THREE.Box3();
    const collectCorners = (node: THREE.Object3D) => {
      if (!node.visible) return;
      if (node instanceof THREE.Mesh && node.geometry?.getAttribute('position')) {
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const box = node.geometry.boundingBox;
        if (box && !box.isEmpty()) {
          const { min, max } = box;
          for (let mask = 0; mask < 8; mask++) {
            const corner = new THREE.Vector3(
              mask & 1 ? max.x : min.x,
              mask & 2 ? max.y : min.y,
              mask & 4 ? max.z : min.z,
            ).applyMatrix4(node.matrixWorld);
            corners.push(corner);
            bounds.expandByPoint(corner);
          }
        }
      }
      for (const child of node.children) collectCorners(child);
    };
    collectCorners(target);
    if (!corners.length || bounds.isEmpty()) return null;

    const [maxWidth, maxHeight] = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    const maxSize = Math.min(this.renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    const baseWidth = isPhoneViewport() ? 960 : 1200;
    const width = Math.max(2, Math.min(baseWidth, maxWidth, maxSize));
    const height = Math.max(1, Math.min(Math.round(width / 2), maxHeight, maxSize));
    const portraitCanvas = document.createElement('canvas');
    portraitCanvas.width = width;
    portraitCanvas.height = height;
    const ctx = portraitCanvas.getContext('2d');
    if (!ctx) return null;

    const dir = new THREE.Vector3(
      Math.sin(PORTRAIT_ANGLE) * Math.cos(PORTRAIT_PITCH),
      Math.sin(PORTRAIT_PITCH),
      Math.cos(PORTRAIT_ANGLE) * Math.cos(PORTRAIT_PITCH),
    );
    const forward = dir.clone().negate();
    const right = new THREE.Vector3().crossVectors(forward, THREE.Object3D.DEFAULT_UP).normalize();
    const camUp = new THREE.Vector3().crossVectors(right, forward).normalize();
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(PORTRAIT_FOV / 2));
    const aspect = width / height;
    const aim = bounds.getCenter(new THREE.Vector3());
    const offset = new THREE.Vector3();
    let distance = 6;
    for (let pass = 0; pass < 3; pass++) {
      distance = 2;
      for (const corner of corners) {
        offset.subVectors(corner, aim);
        const rx = Math.abs(offset.dot(right));
        const ry = Math.abs(offset.dot(camUp));
        const rz = offset.dot(forward);
        distance = Math.max(
          distance,
          rx / (PORTRAIT_FILL * tanHalfFov * aspect) - rz,
          ry / (PORTRAIT_FILL * tanHalfFov) - rz,
        );
      }
      let minSx = Infinity, maxSx = -Infinity, minSy = Infinity, maxSy = -Infinity;
      for (const corner of corners) {
        offset.subVectors(corner, aim);
        const z = distance + offset.dot(forward);
        const sx = offset.dot(right) / (z * tanHalfFov * aspect);
        const sy = offset.dot(camUp) / (z * tanHalfFov);
        if (sx < minSx) minSx = sx;
        if (sx > maxSx) maxSx = sx;
        if (sy < minSy) minSy = sy;
        if (sy > maxSy) maxSy = sy;
      }
      aim.addScaledVector(right, 0.5 * (minSx + maxSx) * distance * tanHalfFov * aspect);
      aim.addScaledVector(camUp, 0.5 * (minSy + maxSy) * distance * tanHalfFov);
    }

    const prevShowroomVisible = this.showroomGroup.visible;
    const prevTrackVisible = this.trackRootGroup.visible;
    const prevWorkshopVisible = this.workshopStage.visible;
    const prevWorkshopMeshes = this.workshopStage.children
      .filter((child): child is THREE.Mesh => child instanceof THREE.Mesh)
      .map(mesh => ({ mesh, visible: mesh.visible }));
    const prevSkyVisible = this.sky?.mesh.visible;
    const prevTargetVisible = target.visible;
    const prevBackground = this.scene.background;
    const prevFog = this.scene.fog;
    const prevEnvironment = this.scene.environment;
    const prevEnvIntensity = this.scene.environmentIntensity;
    const prevExposure = this.renderer.toneMappingExposure;
    const prevToneMapping = this.renderer.toneMapping;
    const prevClearColor = this.renderer.getClearColor(new THREE.Color());
    const prevClearAlpha = this.renderer.getClearAlpha();
    const prevShadowEnabled = this.renderer.shadowMap.enabled;
    const prevSunIntensity = this.sunLight.intensity;
    const prevSunCastShadow = this.sunLight.castShadow;
    const prevHemiVisible = this.hemiLight.visible;
    const prevHemiColor = this.hemiLight.color.clone();
    const prevHemiGround = this.hemiLight.groundColor.clone();
    const prevHemiIntensity = this.hemiLight.intensity;
    const prevPaintLighting = getPaintLighting();
    const prevCamPos = this.camera.position.clone();
    const prevCamQuat = this.camera.quaternion.clone();
    const prevCamUp = this.camera.up.clone();
    const prevCamFov = this.camera.fov;
    const prevCamAspect = this.camera.aspect;
    const prevCamNear = this.camera.near;
    const prevCamFar = this.camera.far;
    const prevCamView = this.camera.view ? { ...this.camera.view } : null;
    const prevAutoClear = this.renderer.autoClear;
    const prevPixelRatio = this.renderer.getPixelRatio();
    const prevScissorTest = this.renderer.getScissorTest();

    let rendered = false;
    try {
      this.showroomGroup.visible = false;
      this.trackRootGroup.visible = false;
      if (this.sky) this.sky.mesh.visible = false;
      this.workshopStage.visible = true;
      for (const { mesh } of prevWorkshopMeshes) mesh.visible = false;
      target.visible = true;
      this.scene.background = null;
      this.scene.fog = null;
      this.scene.environment = this.showroomEnvironment.texture;
      this.scene.environmentIntensity = 0.78;
      this.hemiLight.visible = true;
      this.hemiLight.color.setHex(0xffffff);
      this.hemiLight.groundColor.setHex(0x3b4958);
      this.hemiLight.intensity = 0.08;
      this.sunLight.intensity = 0;
      this.sunLight.castShadow = false;
      this.renderer.shadowMap.enabled = false;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 0.78;
      this.renderer.autoClear = true;
      this.renderer.setScissorTest(false);
      this.renderer.setClearColor(0x000000, 0);
      setPaintLighting(WORKSHOP_PAINT_LIGHTING);

      this.camera.clearViewOffset();
      this.camera.fov = PORTRAIT_FOV;
      this.camera.aspect = aspect;
      this.camera.near = 0.2;
      this.camera.far = Math.max(40, distance * 4);
      this.camera.up.set(0, 1, 0);
      this.camera.position.copy(aim).addScaledVector(dir, distance);
      this.camera.lookAt(aim);
      this.camera.updateMatrixWorld();
      this.camera.updateProjectionMatrix();

      this.renderer.setDrawingBufferSize(width, height, 1);
      this.renderer.setViewport(0, 0, width, height);
      this.renderer.render(this.scene, this.camera);
      if (!gl.isContextLost()) {
        ctx.drawImage(this.renderer.domElement, 0, 0, width, height);
        rendered = true;
      }
    } finally {
      this.showroomGroup.visible = prevShowroomVisible;
      this.trackRootGroup.visible = prevTrackVisible;
      this.workshopStage.visible = prevWorkshopVisible;
      for (const { mesh, visible } of prevWorkshopMeshes) mesh.visible = visible;
      if (this.sky && prevSkyVisible !== undefined) this.sky.mesh.visible = prevSkyVisible;
      target.visible = prevTargetVisible;
      this.scene.background = prevBackground;
      this.scene.fog = prevFog;
      this.scene.environment = prevEnvironment;
      this.scene.environmentIntensity = prevEnvIntensity;
      this.renderer.toneMappingExposure = prevExposure;
      this.renderer.toneMapping = prevToneMapping;
      this.renderer.setClearColor(prevClearColor, prevClearAlpha);
      this.renderer.shadowMap.enabled = prevShadowEnabled;
      this.sunLight.intensity = prevSunIntensity;
      this.sunLight.castShadow = prevSunCastShadow;
      this.hemiLight.visible = prevHemiVisible;
      this.hemiLight.color.copy(prevHemiColor);
      this.hemiLight.groundColor.copy(prevHemiGround);
      this.hemiLight.intensity = prevHemiIntensity;
      setPaintLighting(prevPaintLighting);
      this.camera.position.copy(prevCamPos);
      this.camera.quaternion.copy(prevCamQuat);
      this.camera.up.copy(prevCamUp);
      this.camera.fov = prevCamFov;
      this.camera.aspect = prevCamAspect;
      this.camera.near = prevCamNear;
      this.camera.far = prevCamFar;
      this.camera.view = prevCamView;
      this.renderer.autoClear = prevAutoClear;
      this.renderer.setScissorTest(prevScissorTest);
      this.renderer.setPixelRatio(prevPixelRatio);
      this.resize();
      this.camera.updateProjectionMatrix();
    }

    if (!rendered) return null;
    return new Promise(resolve => portraitCanvas.toBlob(blob => resolve(blob), 'image/png'));
  }

  public updateShowroomCamera(dt: number, carOrigin: THREE.Vector3): void {
    if (this.workshopActive && !this.workshopDirty) return;
    if (!this.workshopActive && !this.reducedMotion.matches) this.showroomTime += dt;
    const sway = this.workshopActive || this.reducedMotion.matches ? 0 : Math.sin(this.showroomTime * 0.24) * 0.24;
    const angle = this.showroomAngle + sway;
    const frame = this.showroomFrame;
    const focalPixels = window.innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(SHOWROOM_FOV / 2)));
    const pitch = this.workshopActive ? this.showroomPitch : 0.23;
    const framed = frame
      ? focalPixels * Math.max(5.15 / (frame.width * 0.86), (1.85 + 2.15 * Math.sin(pitch)) / (frame.height * 0.90))
      : 7.5;
    const radius = Math.max(3.8, framed) * this.showroomZoom;
    this.camera.position.set(
      carOrigin.x + Math.sin(angle) * Math.cos(pitch) * radius,
      carOrigin.y + 0.38 + Math.sin(pitch) * radius,
      carOrigin.z + Math.cos(angle) * Math.cos(pitch) * radius
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(carOrigin.x, carOrigin.y + 0.38, carOrigin.z);
  }

  public updateSunShadowTarget(targetPos: { x: number; y: number; z: number }): void {
    if (this.showroomActive) return;
    this.shadowFocus.set(targetPos.x, targetPos.y, targetPos.z);
    if (!this.playerOnly) this.positionSun();
  }

  private positionSun() {
    const target = this.sunLight.target.position.copy(this.shadowFocus);
    const shadow = this.sunLight.shadow;
    const { direction, right, up } = this.sunAxes;
    if (this.sunLight.castShadow) {
      if (!this.playerOnly) {
        const isHigh = this.currentSettings.preset === 'high';
        const isMedium = this.currentSettings.preset === 'medium';
        const lookAhead = isHigh ? 30 : isMedium ? 24 : [0, 10, 16, 22, 28][this.currentSettings.shadowQuality];
        this.camera.getWorldDirection(shadowLook);
        shadowLook.y = 0;
        if (shadowLook.lengthSq() > 1e-4) shadowLook.normalize();
        target.addScaledVector(shadowLook, lookAhead);
      }
      const texel = (shadow.camera.right - shadow.camera.left) / shadow.mapSize.width;
      const x = target.dot(right);
      const y = target.dot(up);
      target.addScaledVector(right, Math.round(x / texel) * texel - x);
      target.addScaledVector(up, Math.round(y / texel) * texel - y);
    }
    this.sunLight.position.copy(target).addScaledVector(direction, SUN_DISTANCE);
  }

  private reflectionIntensity(): number {
    return [0.74, 0.96, 1.14][this.currentSettings.reflectionQuality];
  }

  private disposeHighComposer(): void {
    this.highComposer?.dispose();
    this.highComposer = undefined;
  }

  private syncHighBuffers(w: number, h: number): void {
    const dpr = this.effectiveResScale;
    // Resize canvas and HDR targets together. Allocate the large desktop chain
    // only if a race frame actually needs it, never alongside the compact path.
    this.renderer.setDrawingBufferSize(w, h, dpr);
    this.highComposer?.setSize(w, h, dpr);
  }

  public applyGraphicsSettings(settings: GraphicsSettings, resizeBuffer = true): void {
    const previous = this.currentSettings;
    this.currentSettings = { ...settings };
    if (!settings.showPerfOverlay) {
      this.gpuTimer?.dispose();
      this.gpuTimer = undefined;
      this.cachedPerf.gpuTimeMs = undefined;
    }
    if (resizeBuffer && samplingPreset(settings) !== 'high') {
      this.trackRenderPass?.release();
      this.disposeHighComposer();
    } else if (resizeBuffer) {
      this.trackRenderPass?.release();
    }
    // Changing scenery, shadows or telemetry must not reset an adaptive
    // drawing buffer to maximum resolution on an already overloaded phone.
    const keepScale = resizeBuffer && settings.dynamicResolution &&
      previous.dynamicResolution && previous.resolutionScale === settings.resolutionScale &&
      samplingPreset(previous) === samplingPreset(settings);
    if (!keepScale) {
      this.effectiveResScale = samplingPreset(settings) === 'high'
        ? highPixelRatio() * settings.resolutionScale
        : clamp(settings.resolutionScale, samplingFloor(settings), 1);
    }
    this.resolutionControl.reset();

    this.camera.fov = this.showroomActive ? SHOWROOM_FOV : settings.fov;

    // Shadows: Low uses 100% baked static shadows (0 shadow-map cost); Medium uses baked static + live car shadows;
    // High blends live near-field shadows seamlessly into baked horizon shadows + universal AO.
    const shadowSizes = [0, 512, 1024, 1024, 2048] as const;
    this.playerOnly = false;
    const isHighShadow = !this.showroomActive && settings.preset === 'high';
    const isMediumShadow = !this.showroomActive && settings.preset === 'medium';
    this.bakedStaticOnly = isMediumShadow;
    bakedLightingUniforms.uBakeDynRadius.value = isHighShadow ? 50 : 0;
    if (this.playerDepth) this.playerDepth.group.visible = false;
    this.scene.traverse(this.restrictCaster);
    // PCFSoft uses a fixed texel kernel in Three. Tune bias/normalBias for wide 96–124 m frustums with tall buildings.
    this.sunLight.shadow.radius = isHighShadow ? 1.6 : isMediumShadow ? 1.4 : 1.1;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = isHighShadow || isMediumShadow ? 0.045 : 0.03;
    const sSize = settings.preset === 'low' ? 0
      : isMediumShadow ? Math.min(1024, this.renderer.capabilities.maxTextureSize)
      : Math.min(shadowSizes[settings.shadowQuality], this.renderer.capabilities.maxTextureSize);
    this.renderer.shadowMap.enabled = sSize > 0;
    this.sunLight.castShadow = sSize > 0 && !this.workshopActive;
    const filter = isMediumShadow || settings.shadowQuality >= 3 ? THREE.PCFSoftShadowMap
      : settings.shadowQuality === 2 ? THREE.PCFShadowMap : THREE.BasicShadowMap;
    if (this.renderer.shadowMap.type !== filter) {
      this.renderer.shadowMap.type = filter;
      this.scene.traverse(node => {
        if (!(node instanceof THREE.Mesh) || !node.receiveShadow) return;
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) material.needsUpdate = true;
      });
    }
    this.setShadowSize(sSize);
    this.updateShadowFrustum();

    // Reflection intensity
    this.scene.environmentIntensity = this.reflectionIntensity();
    const textures = getProceduralTextures();
    // Preset-specific anisotropy unless explicitly overridden in graphics settings.
    const gpuMax = this.renderer.capabilities.getMaxAnisotropy();
    const isLow = samplingPreset(settings) === 'low';
    const isMid = samplingPreset(settings) === 'medium';
    const requestedAniso = settings.anisotropy ?? 0;
    const anisotropy = requestedAniso > 0 ? Math.min(requestedAniso, gpuMax) : isLow ? Math.min(4, gpuMax) : gpuMax;
    const terrainAnisotropy = requestedAniso > 0 ? Math.min(requestedAniso, gpuMax) : isLow ? Math.min(4, gpuMax) : Math.min(8, gpuMax);
    const capAllTerrain = requestedAniso > 0 || isLow || isMid;
    setTextureAnisotropyLimit(anisotropy, terrainAnisotropy, capAllTerrain);
    syncLoadedSurfaceAnisotropy();
    setProceduralTextureAnisotropy(textures, anisotropy);
    setBarrierTextureAnisotropy(anisotropy);
    setDebrisBarrierAnisotropy(anisotropy);
    const anisotropyKey = `${anisotropy}:${terrainAnisotropy}:${capAllTerrain ? 1 : 0}`;
    if (this.lastAnisotropyKey !== anisotropyKey) {
      this.lastAnisotropyKey = anisotropyKey;
      this.lastAnisotropy = anisotropy;
      this.syncTrackAnisotropy();
    }
    this.setTrackWetness(this.wetness);
    if (resizeBuffer) this.resize();
  }

  private syncTrackAnisotropy(): void {
    const anisotropy = this.lastAnisotropy;
    if (!anisotropy) return;
    this.scene.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (material instanceof THREE.MeshStandardMaterial) filterCarSpecular(material);
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'alphaMap', 'emissiveMap', 'aoMap', 'clearcoatNormalMap', 'clearcoatMap', 'clearcoatRoughnessMap', 'lightMap', 'displacementMap', 'specularColorMap', 'specularIntensityMap'] as const) {
          const tex = (material as unknown as Record<string, THREE.Texture | undefined>)[key];
          if (tex && tex.anisotropy !== surfaceAnisotropy(tex,anisotropy)) {
            tex.anisotropy = surfaceAnisotropy(tex,anisotropy);
            tex.needsUpdate = true;
          }
        }
      }
    });
  }

  private videoSize?: [number, number];
  private exporting = false;
  private videoTime?: number;

  public setVideoPreview(width?: number, height?: number) {
    this.videoSize = width && height ? [width, height] : undefined;
    this.videoTime = undefined;
    this.resize();
  }

  public setVideoTime(time: number) {
    this.videoTime = time;
    this.photoPreviewDirty = true;
  }

  public async exportVideo(width: number, height: number, samples: number,
    encode: (canvas: HTMLCanvasElement, render: () => void) => Promise<Blob>) {
    const settings = this.currentSettings;
    const scale = this.effectiveResScale;
    const gl = this.renderer.getContext();
    this.exporting = true;
    try {
      this.applyGraphicsSettings({ ...GRAPHICS_PRESETS.high, dynamicResolution: false }, false);
      this.renderer.setDrawingBufferSize(width, height, 1);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) {
        throw new Error('Try a smaller video size on this device.');
      }
      return await encode(this.renderer.domElement, () => {
        if (samples === 1) this.drawFrame(0, false);
        else {
          const effects = this.photoEffects!;
          this.trackRenderPass ??= new TrackRenderPass(this.renderer);
          this.sky?.mesh.position.copy(this.camera.position);
          this.sky?.setTime(this.videoTime ?? 0);
          const rendered = renderPhotoSamples(this.renderer, this.camera, width, height, samples, sample => {
            if (!this.trackRenderPass!.render(this.scene, this.camera, false, effects.settings.bloom / 100, true, effects, true, sample)) {
              throw new Error('Try a smaller video size or single sampling.');
            }
          });
          if (!rendered) throw new Error('This device needs single sampling.');
        }
        if (gl.isContextLost()) throw new Error('Graphics memory exhausted. Try a smaller size.');
      });
    } finally {
      this.exporting = false;
      this.trackRenderPass?.release();
      this.applyGraphicsSettings(settings, false);
      this.effectiveResScale = scale;
      this.resize();
    }
  }

  public resize(): void {
    if (this.exporting) return;
    if (this.videoSize) {
      const [width, height] = this.videoSize;
      const ratio = Math.min(window.innerWidth / width, window.innerHeight / height);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.renderer.setDrawingBufferSize(width, height, Math.min(ratio, 900 / Math.max(width, height)));
      this.photoPreviewDirty = true;
      return;
    }
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    if (this.showroomActive) this.updateShowroomProjection();
    else this.camera.updateProjectionMatrix();

    if (this.workshopActive) {
      this.resizeWorkshopBuffer();
      return;
    }

    const phone = isPhoneViewport();
    if (this.photoPreview) {
      const ratio = clamp(Math.sqrt(PHONE_PIXEL_BUDGET / (w * h)), 0.65, 1);
      this.renderer.setDrawingBufferSize(w, h, ratio);
      this.photoPreviewDirty = true;
      return;
    }
    if (samplingPreset(this.currentSettings) === 'high') {
      const ratio = highPixelRatio();
      this.effectiveResScale = clamp(this.effectiveResScale, ratio * samplingFloor(this.currentSettings),
        ratio * this.currentSettings.resolutionScale);
      this.syncHighBuffers(w, h);
      return;
    }
    const ceiling = phone ? Math.sqrt(PHONE_PIXEL_BUDGET / (w * h)) : 1;
    this.effectiveResScale = clamp(Math.min(this.effectiveResScale, ceiling), samplingFloor(this.currentSettings), 1);
    this.renderer.setDrawingBufferSize(w, h, this.effectiveResScale);
  }

  private resizeWorkshopBuffer(): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const phone = isPhoneViewport();
    const budget = this.workshopMoving ? (phone ? 640_000 : 920_000) : (phone ? 2_400_000 : 3_600_000);
    const ratio = this.workshopMoving ? (phone ? 1.3 : 1) : clamp(window.devicePixelRatio, phone ? 2 : 1.55, 2.5);
    this.renderer.setDrawingBufferSize(w, h, clamp(Math.min(ratio, Math.sqrt(budget / (w * h))), 0.65, 1));
    this.workshopDirty = true;
  }

  public async capturePhoto(photoSettings: PhotoSettings, prepareFrame: () => void): Promise<Blob> {
    const gl = this.renderer.getContext();
    if (gl.isContextLost()) throw new Error('The graphics context is unavailable.');
    const [maxWidth, maxHeight] = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    const maxSize = Math.min(this.renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    const aspect = this.camera.aspect;
    const longEdge = clamp(photoSettings.resolution, 1920, 3840);
    const width = Math.max(1, aspect >= 1 ? longEdge : Math.round(longEdge * aspect));
    const height = Math.max(1, aspect >= 1 ? Math.round(longEdge / aspect) : longEdge);
    const limit = Math.min(maxSize / width, maxSize / height, maxWidth / width, maxHeight / height,
      Math.sqrt(8_294_400 / (width * height)));
    const photo = document.createElement('canvas');
    photo.width = Math.max(1, Math.floor(width * Math.min(1, limit)));
    photo.height = Math.max(1, Math.floor(height * Math.min(1, limit)));
    const context = photo.getContext('2d', { alpha: false });
    if (!context) throw new Error('Could not create the photo canvas.');

    const settings = this.currentSettings;
    const scale = this.effectiveResScale;
    const fov = this.camera.fov;
    try {
      this.applyGraphicsSettings({ ...GRAPHICS_PRESETS.high,
        exposure: settings.exposure, bloom: settings.bloom, cinematicLighting: settings.cinematicLighting,
        antialiasing: true }, false);
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
      this.renderer.setDrawingBufferSize(photo.width, photo.height, 1);
      prepareFrame();
      const effects = this.photoEffects!;
      this.trackRenderPass ??= new TrackRenderPass(this.renderer);
      this.trackRenderPass.release();
      this.sky?.mesh.position.copy(this.camera.position);
      const sampleCount = photoSettings.sampling === 'quality' ? 16 : 4;
      const sampled = renderPhotoSamples(this.renderer, this.camera, photo.width, photo.height, sampleCount, sample => {
        if (!this.trackRenderPass!.render(this.scene, this.camera, false, photoSettings.bloom / 100, true, effects, false, sample)) {
          throw new Error('Could not allocate the photo render targets. Try 1440p or 1080p.');
        }
      });
      if (!sampled) {
        const scale = Math.min(1.25, limit / Math.min(1, limit));
        this.renderer.setDrawingBufferSize(photo.width, photo.height, scale);
        this.drawFrame(0, false);
      }
      if (gl.isContextLost()) throw new Error('The graphics device could not render the photo. Try a smaller size.');
      context.imageSmoothingQuality = 'high';
      context.drawImage(this.renderer.domElement, 0, 0, photo.width, photo.height);
    } finally {
      this.trackRenderPass?.release();
      this.applyGraphicsSettings(settings, false);
      this.effectiveResScale = scale;
      this.camera.fov = fov;
      this.resize();
    }
    return new Promise((resolve, reject) => photo.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode the PNG.'));
    }, 'image/png'));
  }

  /**
   * Smoothly adapts exposure when moving between sunlit and shaded track sectors
   * (tunnels, overpasses, low-sun glare) with zero GPU readback stalls.
   */
  public updateEyeAdaptation(dt: number, shadeAmount: number): void {
    if (this.showroomActive || this.photoEffects) {
      this.eyeAdaptation = 1.0;
      return;
    }
    this.camera.getWorldDirection(eyeCamDir);
    const sunDot = Math.max(0, eyeCamDir.dot(this.sunAxes.direction));
    const glareStopDown = smoothstep(0.60, 0.98, sunDot) * (1 - this.cloudCover) * 0.14;
    const nightBoost = this.timeOfDay === 'night' ? 0.12 : 0;
    const target = this.timeOfDay === 'night'
      ? clamp(1.0 + shadeAmount * 0.28 + nightBoost - glareStopDown, 0.84, 1.32)
      : clamp(1.0 + shadeAmount * 0.08 - glareStopDown, 0.95, 1.05);
    const tau = target < this.eyeAdaptation ? 0.55 : 1.15;
    const alpha = dt > 0 ? 1 - Math.exp(-dt / tau) : 1;
    this.eyeAdaptation += (target - this.eyeAdaptation) * alpha;
    this.renderer.toneMappingExposure = this.baseToneExposure * this.eyeAdaptation;
  }

  public drawCameraPreview(): void {
    this.drawFrame();
  }

  private readonly post: PostEffects = { blur: 0, cinematic: false, sunGlare: new THREE.Vector3() };
  private readonly sunProj = new THREE.Vector3();

  private updateSunGlare(): THREE.Vector3 {
    const out = this.post.sunGlare!;
    if (this.showroomActive || this.timeOfDay === 'night' || this.cloudCover > 0.82 || !resolveSunGlareEnabled(this.currentSettings)) {
      return out.set(0, 0, 0);
    }
    this.camera.getWorldDirection(eyeCamDir);
    const dot = eyeCamDir.dot(this.sunAxes.direction);
    if (dot <= 0.35) return out.set(0, 0, 0);
    this.sunProj.copy(this.camera.position).addScaledVector(this.sunAxes.direction, 500).project(this.camera);
    const sx = this.sunProj.x * 0.5 + 0.5;
    const sy = this.sunProj.y * 0.5 + 0.5;
    const inView = Math.max(0, 1 - Math.max(Math.abs(this.sunProj.x) - 0.85, Math.abs(this.sunProj.y) - 0.85, 0) * 1.6);
    const golden = this.timeOfDay === 'golden-hour' ? 1.0 : 0.55;
    const strength = smoothstep(0.35, 0.96, dot) * inView * (1 - this.cloudCover) * golden;
    return out.set(sx, sy, strength);
  }

  private drawFrame(speedMs = 0, allowMultisampling = true): void {
    this.renderer.info.reset();
    if (this.playerOnly) {
      this.playerDepth?.update();
      // Resolution may have changed after the simulation updated the light.
      this.setShadowSize(this.resolutionControl.playerShadowSize);
      this.positionSun();
    }
    if (!this.showroomActive && this.sky) {
      this.sky.mesh.position.copy(this.camera.position);
      this.sky.setTime(this.videoTime ?? performance.now() * 0.001);
    }
    const sunGlare = this.updateSunGlare();
    const photo = this.photoEffects;
    const preset = samplingPreset(this.currentSettings);
    this.cachedPerf.renderPath = 'Native';
    const motionBlur = this.showroomActive || photo || this.reducedMotion.matches ? 0 :
      0.078 * (this.currentSettings.motionBlur ?? 0) * smoothstep(12, 92, speedMs);
    if (!photo && !this.workshopActive && (preset === 'medium' || preset === 'low') &&
      bloomStrength(this.currentSettings) <= 0 && !this.currentSettings.cinematicLighting) {
      this.renderer.render(this.scene, this.camera);
      this.frameMultisampled = this.canvasMSAA;
      return;
    }
    if (!photo && !this.workshopActive && !this.showroomActive && preset === 'high') {
      const settings = this.currentSettings;
      const bloom = bloomStrength(settings);
      const cinematic = settings.cinematicLighting ?? true;
      if (useCompactPost(settings, isPhoneViewport())) {
        this.trackRenderPass ??= new TrackRenderPass(this.renderer);
        const pass = this.trackRenderPass;
        if (pass.supportsFourSamples) {
          if (this.highComposer) this.disposeHighComposer();
          this.post.cinematic = cinematic;
          this.post.blur = motionBlur;
          if (pass.render(this.scene, this.camera, true, bloom, cinematic, undefined, true, undefined, this.post, true)) {
            this.frameMultisampled = pass.multisampled;
            this.cachedPerf.renderPath = 'Compact HDR';
            return;
          }
        }
        if (!pass.supportsHdr) {
          this.renderer.render(this.scene, this.camera);
          this.frameMultisampled = this.canvasMSAA;
          return;
        }
      }
      this.trackRenderPass?.release();
      this.highComposer ??= new HighComposer(this.renderer, this.scene, this.camera,
        window.innerWidth, window.innerHeight, this.effectiveResScale);
      this.highComposer.render(bloom, motionBlur, sunGlare, cinematic);
      this.frameMultisampled = this.highComposer.samples > 0;
      this.cachedPerf.renderPath = 'Full HDR';
      return;
    }
    const bloom = this.showroomActive ? 0 : photo ? photo.settings.bloom / 100 : bloomStrength(this.currentSettings);
    const studioStill = this.workshopActive && !this.workshopMoving;
    const nativeAA = !photo && allowMultisampling && (studioStill || !this.showroomActive);
    const cinematic = !this.showroomActive && !photo && Boolean(this.currentSettings.cinematicLighting);
    let multisampled = false;
    const post = this.post;
    post.cinematic = cinematic;
    post.blur = motionBlur;
    const wantsPost = post.blur > 0.0015 || cinematic;
    let composited = false;
    if (nativeAA || wantsPost || photo || bloom > 0) {
      this.trackRenderPass ??= new TrackRenderPass(this.renderer);
      composited = this.trackRenderPass.render(
        this.scene, this.camera, nativeAA, bloom, cinematic || Boolean(photo), photo, nativeAA, undefined, post, wantsPost,
      );
      multisampled = composited && this.trackRenderPass.multisampled;
    }
    if (this.exporting && !composited) throw new Error("Could not render video effects. Try a smaller resolution.");
    if (!composited) {
      // Retain the still target across a drag so the next sharp frame can reuse it.
      if (!this.workshopMoving) this.trackRenderPass?.release();
      this.renderer.render(this.scene, this.camera);
    }

    if (composited) this.cachedPerf.renderPath = 'Compact HDR';
    this.frameMultisampled = composited ? multisampled : this.canvasMSAA;
  }

  public async prepareShaders(): Promise<void> {
    this.syncTrackAnisotropy();
    await this.renderer.compileAsync(this.scene, this.camera);
  }

  public async drawLoadingFrame(): Promise<void> {
    this.drawFrame();
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) {
      if (gl.isContextLost()) throw new Error('The graphics context was lost. Try loading again.');
      gl.finish();
      return;
    }
    gl.flush();
    try {
      let status = gl.clientWaitSync(fence, 0, 0);
      while (status === gl.TIMEOUT_EXPIRED) {
        await new Promise(resolve => setTimeout(resolve, 12));
        status = gl.clientWaitSync(fence, 0, 0);
      }
      if (status === gl.WAIT_FAILED) throw new Error('The graphics device could not finish loading the scene.');
    } finally {
      gl.deleteSync(fence);
    }
  }

  public render(frameDtSec: number, physicsTimeMs: number, speedMs = 0): PerformanceMetrics {
    if (this.photoPreview) {
      if (this.photoPreviewDirty) this.drawFrame(0);
      this.photoPreviewDirty = false;
      return this.cachedPerf;
    }
    const now = performance.now();
    if (this.workshopActive) {
      const moving = now < this.workshopMotionUntil;
      if (moving !== this.workshopMoving) {
        this.workshopMoving = moving;
        this.resizeWorkshopBuffer();
      }
      if (!this.workshopDirty) return this.cachedPerf;
      this.workshopDirty = false;
      this.drawFrame();
      return this.cachedPerf;
    }
    this.workshopDirty = false;
    const frameMs = clamp(frameDtSec * 1000, 1, 250);
    this.frameTimes[this.frameIndex] = frameMs;
    this.frameIndex = (this.frameIndex + 1) % this.frameTimes.length;
    this.frameCount = Math.min(this.frameCount + 1, this.frameTimes.length);

    const phone = isPhoneViewport();
    if (!this.videoSize && usesDynamicResolution(this.currentSettings, phone)) {
      this.updateResolution(frameMs, phone);
    }
    const perf = this.cachedPerf;
    if (this.currentSettings.showPerfOverlay && !this.gpuTimer) {
      const gl = this.renderer.getContext();
      if ('beginQuery' in gl) this.gpuTimer = new GpuTimer(gl);
    }
    if (this.gpuTimer) {
      const index = this.gpuFrame++;
      this.gpuTimer.begin(index);
      try {
        this.drawFrame(speedMs);
      } finally {
        this.gpuTimer.end(index);
      }
      perf.gpuTimeMs = this.gpuTimer.lastMs;
    } else this.drawFrame(speedMs);

    perf.physicsTimeMs = Math.round(physicsTimeMs * 100) / 100;
    if (now - this.lastPerfUpdate >= 250) {
      this.lastPerfUpdate = now;
      const sorted = this.sortedTimes;
      sorted.set(this.frameTimes);
      sorted.fill(Infinity, this.frameCount);
      sorted.sort();
      let total = 0;
      for (let i = 0; i < this.frameCount; i++) total += sorted[i];
      const avgMs = total / this.frameCount;
      const p99Ms = sorted[Math.floor(this.frameCount * 0.99)];
      const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      perf.fps = Math.round(1000 / Math.max(1, avgMs));
      perf.frameTimeMs = Math.round(avgMs * 10) / 10;
      perf.onePercentLowFps = Math.round(1000 / Math.max(1, p99Ms));
      perf.drawCalls = this.renderer.info.render.calls;
      perf.triangles = this.renderer.info.render.triangles;
      perf.memoryMb = memory ? Math.round(memory.usedJSHeapSize / 1048576) : null;
      perf.renderWidth = this.renderer.domElement.width;
      perf.renderHeight = this.renderer.domElement.height;
      perf.resolutionScale = Math.round(this.renderer.getPixelRatio() * 100) / 100;
    }

    return this.cachedPerf;
  }

  private updateResolution(frameMs: number, phone: boolean): void {
    const { fpsLimit, resolutionScale } = this.currentSettings;
    const high = samplingPreset(this.currentSettings) === 'high';
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const ceiling = phone ? Math.sqrt(PHONE_PIXEL_BUDGET / (w * h)) : 1;
    // High's scale slider is relative to its supersampled pixel ratio.
    // Feed the controller actual drawing pixels per CSS pixel on every path.
    const ratio = high ? highPixelRatio() : 1;
    const min = samplingFloor(this.currentSettings) * ratio;
    const max = high ? resolutionScale * ratio : clamp(Math.min(resolutionScale, ceiling), min, 1);
    const next = this.resolutionControl.sample(frameMs, this.effectiveResScale, max, min, fpsLimit, phone, this.playerOnly);
    if (next !== this.effectiveResScale) {
      this.effectiveResScale = next;
      if (high) this.syncHighBuffers(w, h);
      else this.renderer.setPixelRatio(next);
    }
  }

  public dispose(): void {
    this.gpuTimer?.dispose();
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.trackRenderPass?.dispose();
    this.disposeHighComposer();
    const disposeGroup = (group: THREE.Group) => {
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
          if (obj instanceof THREE.BatchedMesh) obj.dispose();
          else {
            if (obj instanceof THREE.InstancedMesh) obj.dispose();
            obj.geometry?.dispose();
          }
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (!mat) continue;
            for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'alphaMap', 'emissiveMap'] as const) {
              const tex = (mat as unknown as Record<string, THREE.Texture | undefined>)[key];
              tex?.dispose();
            }
            mat.dispose();
          }
        }
      });
    };
    disposeGroup(this.trackRootGroup);
    disposeGroup(this.showroomGroup);
    disposeGroup(this.workshopStage);
    this.playerDepth?.dispose();
    this.sunLight.shadow.dispose();
    this.daySky?.texture.dispose();
    this.sky?.dispose();
    this.showroomEnvironment.dispose();
    this.disposeTrackEnvironments();
    this.renderer.dispose();
  }
}
