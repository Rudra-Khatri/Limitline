import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  applyBakedWorldLighting,
  bakeCircuitLighting,
  bakedLightingUniforms,
} from '../src/track/bakedLighting';
import { createMappedCircuit } from '../src/track/mappedCircuits';
import { VALLEY_SUN_DIRECTION } from '../src/graphics/valleySky';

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

describe('Baked static circuit light & shadow maps', () => {
  it('bakes finite non-uniform terrain, tree, grandstand, and pit-wall shadows and AO', () => {
    const track = createMappedCircuit('red-bull-ring');
    const s = track.getSampleAtS(100);
    // Place a tall tree beside the road casting shadow along -sunDir.
    const tx = s.pos.x + VALLEY_SUN_DIRECTION.x * 10;
    const tz = s.pos.z + VALLEY_SUN_DIRECTION.z * 10;
    const trees = new Float32Array([tx, 0, tz, 18, 0]);

    // Place a tall grandstand box near s=250.
    const gs = track.getSampleAtS(250);
    const stand = new THREE.Mesh(
      new THREE.BoxGeometry(22, 16, 10),
      new THREE.MeshStandardMaterial(),
    );
    stand.name = 'Main Grandstand';
    stand.position.set(
      gs.pos.x + VALLEY_SUN_DIRECTION.x * 16,
      gs.pos.y + 8,
      gs.pos.z + VALLEY_SUN_DIRECTION.z * 16,
    );

    const baked = bakeCircuitLighting(
      track,
      (x, z) => Math.sin(x * 0.01) * 14 + Math.cos(z * 0.01) * 14,
      trees,
      [stand],
      VALLEY_SUN_DIRECTION,
    );

    expect(bakedLightingUniforms.uBakeActive.value).toBe(1);
    expect(baked.worldMap.image.width).toBe(512);
    expect(baked.worldMap.image.height).toBe(512);
    expect(baked.trackMap.image.width).toBe(128);
    expect(baked.trackMap.image.height).toBe(2048);

    const wData = baked.worldMap.image.data as Uint8Array;
    const tData = baked.trackMap.image.data as Uint8Array;
    let wMinSun = 255, wMaxSun = 0, wMinAo = 255;
    for (let i = 0; i < wData.length; i += 4) {
      if (wData[i] < wMinSun) wMinSun = wData[i];
      if (wData[i] > wMaxSun) wMaxSun = wData[i];
      if (wData[i + 1] < wMinAo) wMinAo = wData[i + 1];
    }
    let tMinSun = 255, tMaxSun = 0, tMinAo = 255;
    for (let i = 0; i < tData.length; i += 4) {
      if (tData[i] < tMinSun) tMinSun = tData[i];
      if (tData[i] > tMaxSun) tMaxSun = tData[i];
      if (tData[i + 1] < tMinAo) tMinAo = tData[i + 1];
    }

    // Genuine shadow contrast from hills, tree, pit wall, and grandstand!
    expect(wMaxSun - wMinSun).toBeGreaterThan(100);
    expect(wMinAo).toBeLessThan(180);
    expect(tMaxSun - tMinSun).toBeGreaterThan(100);
    expect(tMinAo).toBeLessThan(190);

    // Rebaking for golden hour shifts shadows smoothly without breaking active bindings.
    const before = wData.slice();
    baked.rebake(new THREE.Vector3(-0.9, 0.25, -0.35).normalize());
    let changed = 0;
    for (let i = 0; i < wData.length; i += 4) {
      if (wData[i] !== before[i]) changed++;
    }
    expect(changed).toBeGreaterThan(200);

    baked.dispose();
    expect(bakedLightingUniforms.uBakeActive.value).toBe(0);
    stand.geometry.dispose();
    (stand.material as THREE.Material).dispose();
  });

  it('injects balanced GLSL for both world and road lighting modes', () => {
    for (const mode of ['world', 'road'] as const) {
      const shader = mockShader(THREE.ShaderLib.standard);
      applyBakedWorldLighting(shader, mode);
      expect(balancedBraces(shader.vertexShader), `${mode} vertex`).toBe(true);
      expect(balancedBraces(shader.fragmentShader), `${mode} fragment`).toBe(true);
      expect(shader.fragmentShader).toContain('uBakeWorldMap');
      expect(shader.fragmentShader).toContain('uBakeActive');
      if (mode === 'road') expect(shader.fragmentShader).toContain('uBakeTrackMap');
      else expect(shader.fragmentShader).not.toContain('uBakeTrackMap');
    }
  });
});
