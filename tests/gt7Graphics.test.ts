import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LIVERY, createVehiclePaint } from '../src/graphics/livery';
import { finishBodywork, paintLighting, setMaterialPaintFinish, setPaintLighting } from '../src/graphics/paint';
import { createNightProbe, createValleySky } from '../src/graphics/valleySky';
import { resolveTurfOptions } from '../src/track/scannedGround';
import { RoadContacts } from '../src/track/trackSurfaceShader';
import { garageWorkshop } from '../src/ui/components/garageWorkshop';
import { ARDEN_GT_SPEC } from '../src/physics/vehicleConfig';

function mockShader(lib: THREE.ShaderLibShader): THREE.WebGLProgramParametersWithUniforms {
  return {
    shaderID: 'standard',
    shaderName: 'MeshStandardMaterial',
    vertexShader: lib.vertexShader,
    fragmentShader: lib.fragmentShader,
    uniforms: THREE.UniformsUtils.clone(lib.uniforms),
    defines: {},
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
}

function balancedBraces(src: string): boolean {
  let depth = 0;
  for (const ch of src) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    if (depth < 0) return false;
  }
  return depth === 0;
}

describe('GT7 paint finishes, clearcoat, and custom livery pipeline', () => {
  it('supports metallic, matte, and chrome paint finishes on GT3 cars', () => {
    const gtPaint = createVehiclePaint(false);
    gtPaint.set(0xd91c24, 0xffffff, 0, null, 'matte');
    expect(gtPaint.material.roughness).toBeCloseTo(0.62);
    expect(gtPaint.material.metalness).toBeCloseTo(0.16);
    gtPaint.set(0xd91c24, 0xffffff, 0, null, 'chrome');
    expect(gtPaint.material.metalness).toBe(1);
    expect(gtPaint.material.envMapIntensity).toBeGreaterThan(2.2);
    gtPaint.set(0xd91c24, 0xffffff, 0, null, 'metallic');
    expect(gtPaint.material.roughness).toBeCloseTo(0.14);
    expect(gtPaint.material.metalness).toBeCloseTo(0.72);

    // Clearcoat lobe shader combines cleanly with custom livery shader (no early return!).
    const gtShader = mockShader(THREE.ShaderLib.standard);
    gtPaint.material.onBeforeCompile(gtShader, {} as THREE.WebGLRenderer);
    expect(balancedBraces(gtShader.vertexShader)).toBe(true);
    expect(balancedBraces(gtShader.fragmentShader)).toBe(true);
    expect(gtShader.fragmentShader).toContain('uCoatStrength');
    expect(gtShader.fragmentShader).toContain('paintPrimary');
    expect(gtShader.fragmentShader).toContain('getIBLRadiance(coatV, coatN, effCoatRough)');
    expect(gtShader.fragmentShader).toContain('coatDecalMask = liveryInkMask');
    expect(gtShader.fragmentShader.indexOf('float coatDecalMask = 0.0;'))
      .toBeLessThan(gtShader.fragmentShader.indexOf('coatDecalMask = liveryInkMask'));
    expect(gtShader.fragmentShader).toContain('flopLuma');
    const inkDecl = gtShader.fragmentShader.indexOf('float liveryInkMask =');
    const inkRough = gtShader.fragmentShader.indexOf('mix(roughnessFactor, 0.22, liveryInkMask)');
    const inkMetal = gtShader.fragmentShader.indexOf('mix(metalnessFactor, 0.04, liveryInkMask)');
    expect(inkDecl).toBeGreaterThan(0);
    expect(inkRough).toBeGreaterThan(inkDecl);
    expect(inkMetal).toBeGreaterThan(inkDecl);

    // Paint shader compiles cleanly with balanced braces on standalone factory car materials.
    const standalone = new THREE.MeshStandardMaterial();
    finishBodywork(standalone);
    const factoryShader = mockShader(THREE.ShaderLib.standard);
    standalone.onBeforeCompile(factoryShader, {} as THREE.WebGLRenderer);
    expect(balancedBraces(factoryShader.vertexShader)).toBe(true);
    expect(balancedBraces(factoryShader.fragmentShader)).toBe(true);
    setMaterialPaintFinish(standalone, 'matte');
    expect(standalone.roughness).toBeCloseTo(0.62);

    setPaintLighting({
      keyDir: new THREE.Vector3(5, 6.5, -5),
      keyColor: 0xfff5ea,
      keyIntensity: 1.05,
      fillDir: new THREE.Vector3(-3.5, 5.5, 6),
      fillColor: 0xe6f0ff,
      fillIntensity: 0.78,
      envGain: 1.08,
      sunGated: false,
    });
    expect(paintLighting.uCoatSunDir.value.length()).toBeCloseTo(1, 5);
    expect(paintLighting.uCoatSunGated.value).toBe(0);
  });

  it('shows the paint finish picker on GT3 cars in the garage workshop', () => {
    const gtHtml = garageWorkshop(ARDEN_GT_SPEC, DEFAULT_LIVERY, 'livery');
    expect(gtHtml).toContain('name="paintFinish"');
    expect(gtHtml).toContain('value="matte"');
    expect(gtHtml).toContain('value="chrome"');
  });
});

describe('Night probe, wet light streaks, and darker grass', () => {
  it('bakes a linear HDR night floodlight probe with bright overhead banks above dark sky', () => {
    const probe = createNightProbe();
    expect(probe.colorSpace).toBe(THREE.LinearSRGBColorSpace);
    expect(probe.type).toBe(THREE.HalfFloatType);
    const data = probe.image.data as unknown as Uint16Array;
    let peak = 0;
    let minSky = Infinity;
    for (let i = 0; i < data.length; i += 4) {
      const luma = THREE.DataUtils.fromHalfFloat(data[i + 1]);
      if (luma > peak) peak = luma;
      if (luma < minSky) minSky = luma;
    }
    expect(peak).toBeGreaterThan(4.0);
    expect(minSky).toBeLessThan(0.05);
    probe.dispose();

    const sky = createValleySky(1600);
    expect(sky.probe('night')).toBeTruthy();
    sky.setTime(42);
    expect(sky.mesh.material.uniforms.cloudDrift.value).toBeGreaterThan(0);
    sky.dispose();
  });

  it('restricts wet light streaks to road materials and darkens grass biomes by 20%', () => {
    const contacts = new RoadContacts();
    const roadMat = new THREE.MeshStandardMaterial();
    const kerbMat = new THREE.MeshStandardMaterial();
    contacts.receive(roadMat, true);
    contacts.receive(kerbMat, false);
    const roadShader = mockShader(THREE.ShaderLib.standard);
    const kerbShader = mockShader(THREE.ShaderLib.standard);
    roadMat.onBeforeCompile(roadShader, {} as THREE.WebGLRenderer);
    kerbMat.onBeforeCompile(kerbShader, {} as THREE.WebGLRenderer);
    expect(roadShader.fragmentShader).toContain('wetLightStreaks');
    expect(kerbShader.fragmentShader).not.toContain('wetLightStreaks');
    expect(kerbShader.fragmentShader).not.toContain('trackWetFilm');

    expect(resolveTurfOptions('albert-park', undefined, true).tint[0]).toBeCloseTo(0.53 * 0.80, 3);
    expect(resolveTurfOptions('red-bull-ring', undefined, true).tint[1]).toBeCloseTo(0.65 * 0.80, 3);
    expect(resolveTurfOptions('buddh', undefined, true).tint[2]).toBeCloseTo(0.61 * 0.80, 3);
  });
});
