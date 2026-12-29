import { setModelTextureSpaces } from '../src/graphics/textureSpaces';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  bakeCarVertexAo,
  ensureVertexColorAttribute,
} from '../src/graphics/vertexAo';
import { createValleySky, VALLEY_HAZE, VALLEY_SUN_COLOR, VALLEY_SUN_DIRECTION } from '../src/graphics/valleySky';
import { bloomStrength, GRAPHICS_PRESETS } from '../src/graphics/graphicsSettings';
import { filterCarSpecular } from '../src/graphics/specularAntialiasing';
import { createGroundMaterial } from '../src/track/groundMaterial';
import { createTrackAsphalt } from '../src/track/roadWear';
import { createPortoCircuit } from '../src/track/gtCircuits';
import { buildTrackGrass } from '../src/track/trackGrass';
import { getBroadcastLut } from '../src/graphics/broadcastLut';
import { ExhaustBackfireCone, SparkStreaks } from '../src/graphics/sparksAndExhaust';
import { GT_R_SPEC, DEFAULT_GT_R_SETUP } from '../src/physics/vehicleConfig';
import { VehiclePhysics } from '../src/physics/vehiclePhysics';

function mockShader(lib: THREE.ShaderLibShader): THREE.WebGLProgramParametersWithUniforms {
  return {
    shaderID: 'physical',
    shaderName: 'MeshPhysicalMaterial',
    vertexShader: lib.vertexShader,
    fragmentShader: lib.fragmentShader,
    uniforms: THREE.UniformsUtils.clone(lib.uniforms),
    defines: {},
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
}

describe('Geometric specular AA', () => {
  it('filters even unmapped physical paint with a single compile hook', () => {
    const mat = new THREE.MeshPhysicalMaterial({roughness: 0.01});
    filterCarSpecular(mat);
    const key = mat.customProgramCacheKey();
    filterCarSpecular(mat);
    expect(mat.customProgramCacheKey()).toBe(key);
    expect(mat.roughness).toBe(0.14);
    const shader = mockShader(THREE.ShaderLib.physical);
    mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.fragmentShader.match(/dFdx\(normal\)/g)).toHaveLength(1);
    expect(shader.fragmentShader).toContain('roughnessFactor * roughnessFactor + variance');
  });
});

describe('Analytic SDF Vertex-Baked AO', () => {
  it('darkens underbody, wheel arches, and inner wheel barrels relative to open top panels', () => {
    const wheels = [
      new THREE.Vector3(-0.85, -0.1, -1.35),
      new THREE.Vector3(0.85, -0.1, -1.35),
      new THREE.Vector3(-0.85, -0.1, 1.35),
      new THREE.Vector3(0.85, -0.1, 1.35),
    ];
    const geo = new THREE.BufferGeometry();
    // 0: roof top (open sky), 1: underbody floor (ground contact), 2: wheel arch lip, 3: diffuser pocket
    geo.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0.9, 0,
      0, -0.35, 0,
      -0.82, -0.05, -1.35,
      0, -0.30, 2.0,
    ], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([
      0, 1, 0,
      0, -1, 0,
      -1, -0.2, 0,
      0, -0.4, 1,
    ], 3));
    bakeCarVertexAo(geo, {
      floorY: -0.42,
      wheels,
      frontRadius: 0.34,
      rearRadius: 0.34,
      bodyBox: new THREE.Box3(new THREE.Vector3(-1, -0.42, -2.1), new THREE.Vector3(1, 0.92, 2.1)),
    });
    const col = geo.getAttribute('color');
    const roofAo = col.getX(0);
    const floorAo = col.getX(1);
    const archAo = col.getX(2);
    const diffAo = col.getX(3);
    expect(roofAo).toBeGreaterThan(floorAo + 0.25);
    expect(roofAo).toBeGreaterThan(archAo + 0.25);
    expect(roofAo).toBeGreaterThan(diffAo + 0.25);
    expect(floorAo).toBeGreaterThanOrEqual(Math.fround(0.24));

    // Wheel-local barrel AO: inner face (-X for right wheel) darker than outer face (+X).
    const rimGeo = new THREE.BufferGeometry();
    rimGeo.setAttribute('position', new THREE.Float32BufferAttribute([0.14, 0.20, 0, -0.14, 0.04, 0], 3));
    rimGeo.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0, 0, -1, 0, 0], 3));
    bakeCarVertexAo(rimGeo, {
      floorY: -0.42, wheels, frontRadius: 0.34, rearRadius: 0.34,
      isWheelLocal: true, wheelSide: 1, wheelRadius: 0.34,
    });
    const rimCol = rimGeo.getAttribute('color');
    expect(rimCol.getX(0)).toBeGreaterThan(rimCol.getX(1) + 0.3);

    // ensureVertexColorAttribute fills white when absent without overwriting existing AO.
    ensureVertexColorAttribute(rimGeo);
    expect(rimGeo.getAttribute('color').getX(1)).toBe(rimCol.getX(1));
  });
});

describe('Offline daylight sky and environment', () => {
  it('shares the linear HDR panorama, aligns the sun and keeps the dome fog-free', () => {
    const sky = createValleySky(1600);
    const probe = sky.probe(false);
    const mat = sky.mesh.material;
    expect(mat.uniforms.panorama.value).toBe(probe);
    expect(probe.colorSpace).toBe(THREE.LinearSRGBColorSpace);
    expect(probe.type).toBe(THREE.HalfFloatType);
    expect(mat.fog).toBe(false);
    expect(mat.uniforms.horizon.value).toEqual(new THREE.Color(VALLEY_HAZE));
    expect(sky.mesh.geometry.index!.count / 3).toBeLessThanOrEqual(600);
    const { width, height, data } = probe.image;
    const { x, y, z } = VALLEY_SUN_DIRECTION;
    const u = Math.floor((0.5 + Math.atan2(z, x) / (2 * Math.PI)) * width);
    const v = Math.floor((0.5 + Math.asin(y) / Math.PI) * height);
    expect(THREE.DataUtils.fromHalfFloat(data[4 * (v * width + u)])).toBeGreaterThan(10);
    expect(THREE.MathUtils.radToDeg(Math.asin(y))).toBeCloseTo(40);

    const stars = sky.mesh.children.find(c => c.name === 'Night stars')!;
    expect(stars.visible).toBe(false);
    sky.setWeather(new THREE.Color(VALLEY_HAZE), VALLEY_SUN_DIRECTION, new THREE.Color(VALLEY_SUN_COLOR), false, 0, true);
    expect(stars.visible).toBe(true);
    sky.setWeather(new THREE.Color(VALLEY_HAZE), VALLEY_SUN_DIRECTION, new THREE.Color(VALLEY_SUN_COLOR), false, 0, false);
    expect(stars.visible).toBe(false);
    sky.dispose();
  });
});

describe('Quarter-res selective HDR bloom presets', () => {
  it('reserves bloom for High', () => {
    expect(bloomStrength(GRAPHICS_PRESETS.low)).toBe(0);
    expect(bloomStrength(GRAPHICS_PRESETS.medium)).toBe(0);
    expect(bloomStrength(GRAPHICS_PRESETS.high)).toBeGreaterThan(bloomStrength(GRAPHICS_PRESETS.medium));
  });

  it('honors customizable graphics toggles and preserves them on reload', async () => {
    const gs = await import('../src/graphics/graphicsSettings');
    const custom = {
      ...GRAPHICS_PRESETS.high,
      grassQuality: 0 as const,
      treesEnabled: false,
      venueDetailsEnabled: false,
      tyreMarksEnabled: false,
      smokeEnabled: false,
      rainEnabled: false,
      sparksEnabled: false,
      wetReflections: false,
      bloomEnabled: false,
      sunGlareEnabled: false,
      anisotropy: 2 as const,
    };
    const loaded = gs.getInitialGraphicsSettings(custom, false);
    expect(gs.resolveGrassQuality(loaded)).toBe(0);
    expect(gs.resolveTreesEnabled(loaded)).toBe(false);
    expect(gs.resolveVenueDetailsEnabled(loaded)).toBe(false);
    expect(gs.resolveTyreMarksEnabled(loaded)).toBe(false);
    expect(gs.resolveSmokeEnabled(loaded)).toBe(false);
    expect(gs.resolveRainEnabled(loaded)).toBe(false);
    expect(gs.resolveSparksEnabled(loaded)).toBe(false);
    expect(gs.resolveWetReflectionsEnabled(loaded)).toBe(false);
    expect(gs.resolveSunGlareEnabled(loaded)).toBe(false);
    expect(gs.resolveBloomEnabled(loaded)).toBe(false);
    expect(gs.bloomStrength(loaded)).toBe(0);
    expect(loaded.anisotropy).toBe(2);

    // Explicit bloom enable works even on Medium / Custom presets.
    expect(gs.bloomStrength({ ...GRAPHICS_PRESETS.medium, bloomEnabled: true, bloom: 0.35 })).toBe(0.35);
    expect(gs.resolveGrassQuality(GRAPHICS_PRESETS.high)).toBe(2);
    expect(gs.resolveTreesEnabled(GRAPHICS_PRESETS.low)).toBe(true);
  });

  it('renders impact tags and floating tooltip triggers in settingsModal', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/ui/settingsModal.ts', 'utf8');
    expect(src).toContain('setting-tip');
    expect(src).toContain('role="tooltip"');
    expect(src).toContain('data-setting-tip');
    expect(src).toContain("'g-grass'");
    expect(src).toContain("'g-trees'");
    expect(src).toContain("'g-venue'");
    expect(src).toContain("'g-smoke'");
    expect(src).toContain("'g-rain'");
    expect(src).toContain("'g-tyremarks'");
    expect(src).toContain("'g-sparks'");
    expect(src).toContain("'g-wet-refl'");
    expect(src).toContain("'g-bloom-on'");
    expect(src).toContain("'g-sunglare'");
    expect(src).toContain("'g-aniso'");
  });
});

describe('High EffectComposer pipeline', () => {
  it('builds HalfFloat MSAA4 EffectComposer with RenderPass -> UnrealBloomPass -> SMAAPass -> OutputPass and caps DPR at 1.5', async () => {
    const { RenderPass } = await import('three/addons/postprocessing/RenderPass.js');
    const { UnrealBloomPass } = await import('three/addons/postprocessing/UnrealBloomPass.js');
    const { SMAAPass } = await import('three/addons/postprocessing/SMAAPass.js');
    const { OutputPass } = await import('three/addons/postprocessing/OutputPass.js');
    const { createHighPassChain, HIGH_BLOOM_THRESHOLD, highPixelRatio } = await import('../src/graphics/highComposer');
    const { readFileSync } = await import('node:fs');

    expect(highPixelRatio(1)).toBe(1);
    expect(highPixelRatio(1.5)).toBe(1.5);
    expect(highPixelRatio(3)).toBe(1.5);

    const prevImage = globalThis.Image;
    globalThis.Image = class { src = ''; onload: (() => void) | null = null; } as unknown as typeof Image;
    try {
      const mockRenderer = { getPixelRatio: () => 1.5 } as unknown as THREE.WebGLRenderer;
      const chain = createHighPassChain(mockRenderer, new THREE.Scene(), new THREE.PerspectiveCamera(), 1280, 720, 1.5, 4);

      expect(chain.renderTarget.texture.type).toBe(THREE.HalfFloatType);
      expect(chain.renderTarget.samples).toBe(4);
      expect(chain.renderTarget.texture.colorSpace).toBe(THREE.LinearSRGBColorSpace);
      expect(chain.composer.renderTarget2.texture.type).toBe(THREE.HalfFloatType);
      expect(chain.composer.renderTarget2.samples).toBe(4);

      expect(chain.composer.passes).toHaveLength(4);
      expect(chain.composer.passes[0]).toBeInstanceOf(RenderPass);
      expect(chain.composer.passes[1]).toBeInstanceOf(UnrealBloomPass);
      expect(chain.composer.passes[2]).toBeInstanceOf(SMAAPass);
      expect(chain.composer.passes[3]).toBeInstanceOf(OutputPass);

      expect(chain.bloomPass.threshold).toBe(HIGH_BLOOM_THRESHOLD);
      expect(chain.bloomPass.threshold).toBeGreaterThanOrEqual(1.05);

      expect(chain.smaaPass.clear).toBe(true);
      expect(chain.smaaPass.materialBlend.depthTest).toBe(false);
      expect(chain.smaaPass.materialBlend.depthWrite).toBe(false);
      expect(chain.smaaPass.materialBlend.fragmentShader).not.toContain('pow(');
      expect(chain.smaaPass.materialBlend.fragmentShader).toContain('mix(max(C, vec4(0.0)), max(Cop, vec4(0.0)), s)');

      chain.composer.setPixelRatio(1.5);
      chain.composer.setSize(1000, 600);
      expect(chain.composer.renderTarget1.width).toBe(1500);
      expect(chain.composer.renderTarget1.height).toBe(900);
      expect(chain.composer.renderTarget2.width).toBe(1500);
      expect(chain.composer.renderTarget2.height).toBe(900);

      chain.bloomPass.dispose();
      chain.smaaPass.dispose();
      chain.outputPass.dispose();
      chain.composer.dispose();
    } finally {
      globalThis.Image = prevImage;
    }

    const rendererSrc = readFileSync('src/graphics/renderer.ts', 'utf8');
    expect(rendererSrc).toContain('logarithmicDepthBuffer: false');
    expect(rendererSrc).not.toContain('postSharpen');
    const passSrc = readFileSync('src/graphics/trackRenderPass.ts', 'utf8');
    expect(passSrc).not.toContain('postSharpen');
  });
});

describe('Color space, distance shimmer fade, and ACES pipeline', () => {
  it('fades asphalt, ground, and car detail noise smoothly with camera distance', () => {
    const carMat = new THREE.MeshStandardMaterial({ normalMap: new THREE.Texture() });
    filterCarSpecular(carMat);
    const carShader = mockShader(THREE.ShaderLib.standard);
    carMat.onBeforeCompile(carShader, {} as THREE.WebGLRenderer);
    expect(carShader.fragmentShader).toContain('carDetailNear');
    expect(carShader.fragmentShader).toContain('smoothstep(25.0, 35.0');

    const groundMat = createGroundMaterial(new THREE.Texture());
    expect(groundMat).toBeInstanceOf(THREE.MeshStandardMaterial);
    const groundShader = mockShader(THREE.ShaderLib.standard);
    groundMat.onBeforeCompile(groundShader, {} as THREE.WebGLRenderer);
    expect(groundShader.vertexShader).toContain('vGroundDist = -mvPosition.z;');
    expect(groundShader.fragmentShader).toContain('smoothstep(32.0, 175.0, vGroundDist)');

    // Stub minimal canvas 2D context for createRoadWear in Node test environment.
    const origDoc = globalThis.document;
    const fakeCtx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: '', globalCompositeOperation: '',
      fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, stroke() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      putImageData() {}, drawImage() {},
    };
    (globalThis as unknown as { document?: unknown }).document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => fakeCtx }),
    };
    try {
      const asphalt = createTrackAsphalt(new THREE.Texture(), createPortoCircuit(), [], new THREE.Texture());
      expect(asphalt.dry).toBeInstanceOf(THREE.MeshStandardMaterial);
      const dryShader = mockShader(THREE.ShaderLib.standard);
      asphalt.dry.onBeforeCompile(dryShader, {} as THREE.WebGLRenderer);
      expect(dryShader.vertexShader).toContain('vRoadCamDist = length(mvPosition.xyz);');
      expect(dryShader.fragmentShader).toContain('roadNearDetail = 1.0 - smoothstep(45.0, 95.0, vRoadCamDist)');

      const wet = asphalt.setWetness(0.5);
      const wetShader = mockShader(THREE.ShaderLib.standard);
      wet.material.onBeforeCompile(wetShader, {} as THREE.WebGLRenderer);
      expect(wetShader.fragmentShader).toContain('float flatMask = (1.0 - 0.94 * puddleMask) * roadNearDetail;');
      expect(wetShader.fragmentShader).not.toContain('microUv');
      expect(wetShader.fragmentShader).toContain('mix(0.90, 0.52, groove)');
      expect(wetShader.fragmentShader).toContain('tarSeal');
      expect(wetShader.fragmentShader).toContain('roadF5');
      expect(wetShader.fragmentShader).toContain('dFdx(normal)');
      asphalt.dispose();
    } finally {
      (globalThis as unknown as { document?: unknown }).document = origDoc;
    }

    // 3D grass is disabled across all tracks.
    const grass = buildTrackGrass(() => true);
    expect(grass.group.visible).toBe(false);
    expect(grass.group.children).toHaveLength(0);
  });
});

describe('Broadcast LUT, driving effects and graphics presets', () => {
  it('generates a monotonic 256x16 ACES broadcast strip LUT in NoColorSpace', () => {
    const lut = getBroadcastLut();
    expect(lut.image.width).toBe(256);
    expect(lut.image.height).toBe(16);
    expect(lut.colorSpace).toBe(THREE.NoColorSpace);
    const data = lut.image.data as Uint8Array;
    // Neutral greyscale diagonal samples (r = g = b = i) should increase monotonically.
    let prev = -1;
    for (let i = 0; i < 16; i++) {
      const idx = (i * 256 + i * 16 + i) * 4;
      const luma = data[idx] + data[idx + 1] + data[idx + 2];
      expect(luma).toBeGreaterThanOrEqual(prev);
      prev = luma;
    }
    expect(data[0]).toBeLessThan(8);
    const hiIdx = (15 * 256 + 15 * 16 + 15) * 4;
    expect(data[hiIdx]).toBeGreaterThan(240);
  });

  it('keeps temporal reprojection disabled across presets', () => {
    for (const preset of Object.values(GRAPHICS_PRESETS)) expect(preset).not.toHaveProperty('temporalScale');
  });

  it('drives 40-instance velocity-stretched sparks and gearshift exhaust backfire cones', () => {
    const { telemetry } = new VehiclePhysics(DEFAULT_GT_R_SETUP, undefined, GT_R_SPEC);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 1.5, 6);

    const sparks = new SparkStreaks();
    expect(sparks.mesh.count).toBe(0);
    telemetry.bottomingOut = true;
    telemetry.speedKmh = 290;
    telemetry.speedMs = 80;
    sparks.update(telemetry, 0.025, camera, 2, GT_R_SPEC.cgHeightM);
    expect(sparks.mesh.count).toBeGreaterThan(0);
    expect(sparks.mesh.count).toBeLessThanOrEqual(40);
    sparks.dispose();

    const cone = new ExhaustBackfireCone(GT_R_SPEC);
    expect(cone.group.visible).toBe(false);
    telemetry.gear = 4;
    telemetry.rpm = 7200;
    cone.update(telemetry, 1 / 60, GT_R_SPEC.limiterRpm);
    expect(cone.group.visible).toBe(false);
    telemetry.gear = 3;
    cone.update(telemetry, 1 / 60, GT_R_SPEC.limiterRpm);
    expect(cone.group.visible).toBe(true);
    for (let i = 0; i < 20; i++) cone.update(telemetry, 1 / 60, GT_R_SPEC.limiterRpm);
    expect(cone.group.visible).toBe(false);
    cone.dispose();
  });
});

it('separates shared colour and data maps without duplicating the source image', () => {
  const packed = new THREE.Texture();
  packed.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardMaterial({
    map: packed, emissiveMap: new THREE.Texture(), roughnessMap: packed,
    normalMap: packed, metalnessMap: packed, aoMap: packed,
  });
  const model = new THREE.Mesh(new THREE.BoxGeometry(), mat);
  setModelTextureSpaces(model);
  expect(mat.map!.colorSpace).toBe(THREE.SRGBColorSpace);
  expect(mat.emissiveMap!.colorSpace).toBe(THREE.SRGBColorSpace);
  for (const data of [mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.aoMap]) {
    expect(data!.colorSpace).toBe(THREE.NoColorSpace);
    expect(data).toBe(mat.roughnessMap);
    expect(data!.source).toBe(packed.source);
  }
});

it('bounds road shading by the eight retained cars after replacing a more distant car', async () => {
  const { RoadContacts } = await import('../src/track/trackSurfaceShader');
  const { CarContactShadow } = await import('../src/graphics/carContactShadow');
  const root = new THREE.Group();
  const contacts = new RoadContacts();
  const material = new THREE.MeshStandardMaterial();
  contacts.receive(material, true);
  const shader = mockShader(THREE.ShaderLib.standard);
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  for (const x of [90, 7, 6, 5, 4, 3, 2, 1, -2]) {
    const patch = new CarContactShadow();
    patch.vehicle.position.set(x, 0, -x * 0.5);
    patch.receiver[0] = x;
    patch.receiver[1] = -x * 0.5;
    patch.fitted = true;
    root.add(patch);
  }
  contacts.update(root, new THREE.Vector3(), true);
  expect(contacts.count.value).toBe(8);
  expect(shader.uniforms.contactBounds.value.toArray()).toEqual([-2, -3.5, 7, 1]);
  contacts.update(root, new THREE.Vector3(), false);
  expect(contacts.count.value).toBe(0);
});
