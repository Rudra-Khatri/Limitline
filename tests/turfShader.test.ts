import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { scans } from '../src/graphics/realSurfaces';
import { createGroundMaterial } from '../src/track/groundMaterial';
import { createPortoCircuit } from '../src/track/gtCircuits';
import { buildCircuitEnvironment } from '../src/track/circuitEnvironment';
import { fitSpielbergStand } from '../src/track/spielbergArchitecture';
import { buildMappedTrackside } from '../src/track/spaTrackside';
import { DISTRICT_CIRCUITS, MAPPED_CIRCUITS } from '../src/track/mappedCircuits';
import { resolveTurfOptions, seamlessCrossStripes, setTurfTime, turfTime } from '../src/track/scannedGround';
import { terrainSurfaceShader } from '../src/track/terrainSurfaceShader';
import { buildSpaScene } from '../src/track/trackBuilder';
import { buildSpaTerrain, type SpaLandscape } from '../src/track/spaTerrain';
import { createMappedCircuit } from '../src/track/mappedCircuits';
import { isPaintedApron } from '../src/track/venueRunoff';
import { getTurfShellTexture } from '../src/track/vergeShellGrass';
import { TyreMarks } from '../src/graphics/tyreMarks';
import { GT_R_SPEC } from '../src/physics/vehicleConfig';
import type { VehicleTelemetry } from '../src/core/types';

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

function makeDummyScan() {
  return {
    map: new THREE.Texture(),
    normalMap: new THREE.Texture(),
    roughnessMap: new THREE.Texture(),
  };
}

function countOccurrences(haystack: string, pattern: RegExp): number {
  return (haystack.match(pattern) ?? []).length;
}

function countBraces(src: string): number {
  let depth = 0;
  for (const ch of src) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    if (depth < 0) return -1;
  }
  return depth;
}

function withFakeScans(run: () => void) {
  const prevGrass = scans.grass;
  const prevGravel = scans.gravel;
  const prevRock = scans.rock;
  scans.grass = makeDummyScan();
  scans.gravel = makeDummyScan();
  scans.rock = makeDummyScan();
  try {
    run();
  } finally {
    scans.grass = prevGrass;
    scans.gravel = prevGravel;
    scans.rock = prevRock;
  }
}

describe('Real-time broadcast turf shader', () => {
  afterEach(() => setTurfTime(0));

  it('compiles balanced, duplicate-free GLSL for verge, valley, and mapped materials', () => {
    withFakeScans(() => {
      const dummy = new THREE.Texture();
      const vergeOpts = resolveTurfOptions('albert-park', undefined, true, 5278);
      const vergeMat = createGroundMaterial(dummy, undefined, false, false, vergeOpts);
      const valleyMat = createGroundMaterial(dummy, undefined, false, true, resolveTurfOptions(undefined, 'coastal'));
      const mappedMat = new THREE.MeshStandardMaterial({ map: dummy });
      terrainSurfaceShader(mappedMat, {
        elevation: new Int16Array(1),
        aerialBlend: new Uint8Array(1),
        groundTone: new Uint8Array(1),
        aerial: dummy,
        trees: new Float32Array(0),
        profile: {
          id: 'red-bull-ring', name: 'Red Bull Ring', accent: '#284170',
          brakingPoints: [], bounds: [-1, -1, 1, 1], lake: [], stands: [],
        },
      } as SpaLandscape, dummy);

      const cases = [
        { name: 'verge', mat: vergeMat, isVerge: true },
        { name: 'valley', mat: valleyMat, isVerge: false },
        { name: 'mapped', mat: mappedMat, isVerge: false },
      ];

      for (const { name, mat, isVerge } of cases) {
        const shader = mockShader(THREE.ShaderLib.standard);
        mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);

        expect(countBraces(shader.vertexShader), `${name} vertex braces`).toBe(0);
        expect(countBraces(shader.fragmentShader), `${name} fragment braces`).toBe(0);
        expect(countOccurrences(shader.fragmentShader, /uniform\s+vec3\s+uSunDir\s*;/g), `${name} uSunDir`).toBe(1);
        expect(countOccurrences(shader.fragmentShader, /uniform\s+float\s+uTurfTime\s*;/g), `${name} uTurfTime`).toBe(1);
        expect(countOccurrences(shader.fragmentShader, /uniform\s+vec3\s+uTurfTint\s*;/g), `${name} uTurfTint`).toBe(1);
        expect(countOccurrences(shader.fragmentShader, /uniform\s+sampler2D\s+turfColor\b/g), `${name} turfColor`).toBe(1);
        expect(shader.fragmentShader).toContain('turfSss');
        expect(shader.fragmentShader).toContain('turfFresnel');
        expect(shader.fragmentShader).toContain('windWave');
        expect(shader.fragmentShader).toContain('tipCover');
        expect(shader.fragmentShader).toContain('macroDistBlend');
        expect(shader.fragmentShader).toContain('if (blendSoil > 0.004)');
        expect(shader.uniforms.uTurfTime).toBe(turfTime);

        if (isVerge) {
          expect(shader.vertexShader).toContain('attribute vec4 turfFrame;');
          expect(shader.vertexShader).toContain('attribute vec2 turfDir;');
          expect(shader.fragmentShader).toContain('uniform vec3 uTurfMow;');
          expect(shader.fragmentShader).toContain('stripeAniso');
          expect(shader.fragmentShader).toContain('soilCrease');
          expect(countOccurrences(shader.fragmentShader, /uniform\s+vec3\s+uTurfMow\s*;/g)).toBe(1);
        } else {
          expect(shader.vertexShader).not.toContain('turfFrame');
          expect(shader.vertexShader).not.toContain('turfDir');
          expect(shader.fragmentShader).not.toContain('uTurfMow');
        }
      }
    });
  });

  it('produces even seamless cross-stripe counts and biome-specific turf tuning', () => {
    for (const length of [2400, 3337, 4318, 5278, 7004]) {
      const k = seamlessCrossStripes(length);
      expect(k % 2).toBe(0);
      expect(k).toBeGreaterThanOrEqual(2);
      expect(Math.sin(0)).toBeCloseTo(Math.sin(k * Math.PI), 6);
      expect(Math.cos(0)).toBeCloseTo(Math.cos(k * Math.PI), 6);
    }

    const desert = resolveTurfOptions('buddh', undefined, true, 5125);
    const alpine = resolveTurfOptions('red-bull-ring', undefined, true, 4318);
    const parkland = resolveTurfOptions('albert-park', undefined, true, 5278);
    const spa = resolveTurfOptions(undefined, undefined, true, 7004);
    expect(desert.dryness).toBeGreaterThan(parkland.dryness);
    expect(desert.tint[0]).toBeGreaterThan(alpine.tint[0]);
    expect(alpine.tint[1]).toBeGreaterThanOrEqual(desert.tint[1]);
    expect(spa.tint).toEqual(alpine.tint);

    setTurfTime(12.5);
    expect(turfTime.value).toBe(12.5);
    setTurfTime(4100);
    expect(turfTime.value).toBeCloseTo(4, 6);
    setTurfTime(Number.NaN);
    expect(turfTime.value).toBe(0);
  });

  it('populates finite turfFrame and unit-length turfDir attributes on GP runoff', () => {
    const origDoc = globalThis.document;
    const fakeCtx = new Proxy({
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: '', globalCompositeOperation: '',
      textAlign: '', textBaseline: '', font: '',
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      measureText: () => ({ width: 0 }),
    }, {
      get(target, prop) {
        if (prop in target) return (target as Record<PropertyKey, unknown>)[prop];
        return () => {};
      },
    });
    (globalThis as unknown as { document?: unknown }).document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => fakeCtx }),
    };
    try {
      const built = buildSpaScene(createPortoCircuit(), new THREE.Texture());
      const runoff = built.root.getObjectByName('GP runoff') as THREE.Mesh | undefined;
      expect(runoff).toBeInstanceOf(THREE.Mesh);
      const pos = runoff!.geometry.getAttribute('position');
      const frame = runoff!.geometry.getAttribute('turfFrame');
      const dir = runoff!.geometry.getAttribute('turfDir');
      expect(frame.itemSize).toBe(4);
      expect(dir.itemSize).toBe(2);
      expect(frame.count).toBe(pos.count);
      expect(dir.count).toBe(pos.count);

      let minLap = Infinity;
      let maxLap = -Infinity;
      let maxBankLift = -Infinity;
      let maxBarrierLift = -Infinity;
      const porto = createPortoCircuit();
      const portoSample = porto.samples;
      for (let i = 0; i < frame.count; i++) {
        expect(Number.isFinite(frame.getX(i))).toBe(true);
        expect(Number.isFinite(frame.getY(i))).toBe(true);
        expect(Number.isFinite(frame.getZ(i))).toBe(true);
        expect(Number.isFinite(frame.getW(i))).toBe(true);
        minLap = Math.min(minLap, frame.getY(i));
        maxLap = Math.max(maxLap, frame.getY(i));
        const len = Math.hypot(dir.getX(i), dir.getY(i));
        expect(len).toBeGreaterThan(0.95);
        expect(len).toBeLessThanOrEqual(1.01);
        const sIdx = Math.round(frame.getY(i) * portoSample.length) % portoSample.length;
        const s = portoSample[sIdx];
        const lat = (pos.getX(i) - s.pos.x) * s.right.x + (pos.getZ(i) - s.pos.z) * s.right.z;
        const bankedY = s.pos.y + Math.max(-s.halfWidth - 2, Math.min(s.halfWidth + 2, lat)) * Math.sin(s.bankingRad);
        const lift = pos.getY(i) - bankedY;
        if (frame.getX(i) > 2.0 && frame.getZ(i) > 0.2 && frame.getZ(i) < 0.7) {
          maxBankLift = Math.max(maxBankLift, lift);
        }
        if (frame.getZ(i) > 0.99 && porto.getPitPavementEdge(pos.getX(i), pos.getZ(i)) > 10) {
          maxBarrierLift = Math.max(maxBarrierLift, lift);
        }
      }
      expect(minLap).toBe(0);
      expect(maxLap).toBe(1);
      expect(maxBankLift).toBeGreaterThan(0.12);
      expect(maxBarrierLift).toBeLessThanOrEqual(0.16);

      // Track-cradle engraving guarantees terrain can never overlap asphalt inside the non-tunnel/non-bridge corridor.
      const rbrProfile = MAPPED_CIRCUITS.find(c => c.id === 'red-bull-ring')!.landscape;
      const rbrTrack = createMappedCircuit('red-bull-ring');
      const highRelief = new Int16Array(461 * 461).fill(200); // +5.0 m everywhere
      const dummyTex = new THREE.Texture();
      const engraved = buildSpaTerrain({
        elevation: highRelief,
        aerialBlend: new Uint8Array(461 * 461),
        groundTone: new Uint8Array(461 * 461),
        aerial: dummyTex,
        trees: new Float32Array(0),
        profile: rbrProfile,
      }, dummyTex, rbrTrack);
      for (let i = 0; i < rbrTrack.samples.length; i += 8) {
        const s = rbrTrack.samples[i];
        if (5.0 - s.pos.y > 15 || s.pos.y - 5.0 > 12) continue;
        expect(engraved.heightAt(s.pos.x, s.pos.z)).toBeLessThanOrEqual(s.pos.y - 0.5);
      }

      built.updateFoliageView(new THREE.PerspectiveCamera(), 7.25, 1, false);
      expect(turfTime.value).toBe(7.25);

      const shellGroup = built.root.getObjectByName('Verge shell grass')!;
      expect(shellGroup).toBeDefined();
      const shells = shellGroup.getObjectByName('Verge grass shells') as THREE.InstancedMesh;
      const lip = shellGroup.getObjectByName('Verge grass lip') as THREE.Mesh;
      expect(shells).toBeInstanceOf(THREE.InstancedMesh);
      expect(lip).toBeInstanceOf(THREE.Mesh);
      expect(shells.count).toBe(4);
      expect(shellGroup.visible).toBe(true);

      const shellShader = mockShader(THREE.ShaderLib.standard);
      (shells.material as THREE.MeshStandardMaterial).onBeforeCompile(shellShader, {} as THREE.WebGLRenderer);
      expect(countBraces(shellShader.vertexShader)).toBe(0);
      expect(countBraces(shellShader.fragmentShader)).toBe(0);
      expect(countOccurrences(shellShader.fragmentShader, /uniform\s+vec3\s+uSunDir\s*;/g)).toBe(1);
      expect(countOccurrences(shellShader.fragmentShader, /uniform\s+sampler2D\s+uShellTex\s*;/g)).toBe(1);

      const lipShader = mockShader(THREE.ShaderLib.standard);
      (lip.material as THREE.MeshStandardMaterial).onBeforeCompile(lipShader, {} as THREE.WebGLRenderer);
      expect(countBraces(lipShader.vertexShader)).toBe(0);
      expect(countBraces(lipShader.fragmentShader)).toBe(0);
      expect(countOccurrences(lipShader.fragmentShader, /uniform\s+vec3\s+uSunDir\s*;/g)).toBe(1);

      built.updateFoliageView(new THREE.PerspectiveCamera(), 8.0, 2, false);
      expect(shells.count).toBe(6);
      built.updateFoliageView(new THREE.PerspectiveCamera(), 8.5, 0, false);
      expect(shellGroup.visible).toBe(false);

      // Verify procedural volumetric blade texture has genuine height variance (real strands, not blank).
      const shellTex = getTurfShellTexture();
      const texData = shellTex.image.data as Uint8Array;
      let minR = 255, maxR = 0;
      for (let p = 0; p < texData.length; p += 4) {
        minR = Math.min(minR, texData[p]);
        maxR = Math.max(maxR, texData[p]);
      }
      expect(shellTex.image.width).toBe(256);
      expect(maxR - minR).toBeGreaterThan(150);

      // Verify BIC (buddh) keeps painted corner escapes while turning straights into raised grass banks.
      expect(isPaintedApron('buddh', 144, -1)).toBe(true);
      expect(isPaintedApron('buddh', 526, -1)).toBe(true);
      expect(isPaintedApron('buddh', 3100, -1)).toBe(true);
      expect(isPaintedApron('buddh', 1200, -1)).toBe(false);
      expect(isPaintedApron('buddh', 1200, 1)).toBe(false);
      const buddhTrack = createMappedCircuit('buddh');
      const buddhBuilt = buildSpaScene(buddhTrack, dummyTex, undefined, {
        name: 'BIC', accent: '#87502e', terrain: 'desert',
        profile: MAPPED_CIRCUITS.find(c => c.id === 'buddh')!.landscape,
      });
      const buddhRunoff = buddhBuilt.root.getObjectByName('GP runoff') as THREE.Mesh;
      const bPos = buddhRunoff.geometry.getAttribute('position');
      const bFrame = buddhRunoff.geometry.getAttribute('turfFrame');
      let buddhRaised = 0;
      for (let i = 0; i < bFrame.count; i++) {
        const sIdx = Math.round(bFrame.getY(i) * buddhTrack.samples.length) % buddhTrack.samples.length;
        const lift = bPos.getY(i) - buddhTrack.samples[sIdx].pos.y;
        if (bFrame.getX(i) > 2.0 && bFrame.getZ(i) > 0.15 && bFrame.getZ(i) < 0.75 && lift > 0.12) {
          buddhRaised++;
        }
      }
      expect(buddhRaised).toBeGreaterThan(500);
      expect(buddhBuilt.root.getObjectByName('Verge shell grass')).toBeDefined();

      // Verify far shell fade uniforms eliminate draw-in ahead of the car (High = 115..230 m, Medium = 95..195 m).
      const buddhShells = buddhBuilt.root.getObjectByName('Verge grass shells') as THREE.InstancedMesh;
      const bShellShader = mockShader(THREE.ShaderLib.standard);
      (buddhShells.material as THREE.MeshStandardMaterial).onBeforeCompile(bShellShader, {} as THREE.WebGLRenderer);
      expect(bShellShader.uniforms.uShellFadeStart.value).toBeGreaterThanOrEqual(115);
      expect(bShellShader.uniforms.uShellFadeEnd.value).toBeGreaterThanOrEqual(230);
      const camera = new THREE.PerspectiveCamera();
      const fringe = buddhBuilt.root.getObjectByName('Verge grass lip') as THREE.Mesh;
      const ribbons = [buddhShells.geometry, fringe.geometry];
      const originals = ribbons.map(g => g.index!.array.slice());
      // Cover camera jumps, a sub-refresh move and changing detail in place.
      for (const [station, detail] of [[1200, 1], [1207, 1], [1207, 2], [3100, 1]] as const) {
        camera.position.copy(buddhTrack.getSampleAtS(station).pos);
        buddhBuilt.updateFoliageView(camera, 9, detail, true);
        expect(buddhShells.count).toBe(detail === 1 ? 4 : 6);
        const radius = bShellShader.uniforms.uShellFadeEnd.value;
        const vertex = new THREE.Vector3();
        ribbons.forEach((geometry, k) => {
          const original = originals[k];
          const count = geometry.drawRange.count;
          expect(count).toBeLessThan(original.length / 2);
          const submitted = geometry.index!.array;
          const positions = geometry.getAttribute('position');
          let cursor = 0;
          for (let i = 0; i < original.length; i += 3) {
            if (cursor < count && original[i] === submitted[cursor] &&
                original[i+1] === submitted[cursor+1] && original[i+2] === submitted[cursor+2]) {
              cursor += 3;
              continue;
            }
            for (let j = i; j < i+3; j++) {
              if (vertex.fromBufferAttribute(positions, original[j]).distanceTo(camera.position) <= radius)
                throw new Error('Culled a potentially visible grass triangle');
            }
          }
          expect(cursor).toBe(count);
        });
      }

      // Verify visual grass tyre marks trigger even on BIC's straight (where physics apronWidth > visual lip).
      const straightSample = buddhTrack.getSampleAtS(1200);
      const grassX = straightSample.pos.x + straightSample.right.x * (straightSample.halfWidth + 1.8);
      const grassZ = straightSample.pos.z + straightSample.right.z * (straightSample.halfWidth + 1.8);
      const markOut = { y: 0, kind: 0 as 0 | 1 | 2 };
      buddhBuilt.sampleMark(grassX, grassZ, 1200, true, markOut);
      expect(markOut.kind).toBe(1);
      expect(markOut.y).toBeGreaterThan(straightSample.pos.y + 0.06);
      const marks = new TyreMarks(GT_R_SPEC);
      const makeCar = (x: number, z: number) => ({
        position: { x, y: straightSample.pos.y + GT_R_SPEC.cgHeightM, z },
        orientation: { x: 0, y: 0, z: 0, w: 1 },
        trackS: 1200,
        speedMs: 25,
        wheels: Array.from({ length: 4 }, () => ({ grounded: true, surface: 'concrete', isLocked: false, slipRatio: 0, slipAngleRad: 0 })),
      } as unknown as VehicleTelemetry);
      const car = makeCar(grassX, grassZ);
      marks.update(car, buddhTrack, 0.2, undefined, buddhBuilt.sampleMark, true);
      car.position.x += straightSample.tangent.x * 0.8;
      car.position.z += straightSample.tangent.z * 0.8;
      marks.update(car, buddhTrack, 0.2, undefined, buddhBuilt.sampleMark, true);
      expect(marks.mesh.geometry.drawRange.count).toBeGreaterThan(0);
      const colAttr = marks.mesh.geometry.getAttribute('color');
      // Muddy brown center rut has higher red than blue and clearly differs from black asphalt rubber.
      expect(colAttr.getX(1)).toBeGreaterThan(colAttr.getZ(1));
      expect(colAttr.getX(1)).toBeGreaterThan(0.02);

      buddhBuilt.dispose();

      let disposals = 0;
      built.layout.dataTexture.addEventListener('dispose', () => disposals++);
      built.dispose();
      built.dispose();
      expect(disposals).toBe(1);

      expect(built.root.getObjectByName('Circuit woodland')).toBeUndefined();
      expect(built.root.getObjectByName('Forest shells')).toBeUndefined();
      expect(built.root.getObjectByName('Forest edge trees')).toBeUndefined();
    } finally {
      (globalThis as unknown as { document?: unknown }).document = origDoc;
    }
  });

  it('omits woodland, generated forest, and Monaco palm trees across built scenes', () => {
    const origDoc = globalThis.document;
    const fakeCtx = new Proxy({
      fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: '', globalCompositeOperation: '',
      textAlign: '', textBaseline: '', font: '',
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      measureText: () => ({ width: 0 }),
    }, {
      get(target, prop) {
        if (prop in target) return (target as Record<PropertyKey, unknown>)[prop];
        return () => {};
      },
    });
    (globalThis as unknown as { document?: unknown }).document = {
      createElement: () => ({ width: 0, height: 0, getContext: () => fakeCtx }),
    };
    try {
      const dummy = new THREE.Texture();
      const built = buildSpaScene(createPortoCircuit(), dummy, undefined, {
        name: 'TEST CLUB',
        accent: '#123456',
        terrain: 'moorland',
        forest: { style: 'mixed', density: 90, depth: 120, setback: 8, seed: 1 },
      }, undefined, dummy, new THREE.Color(1, 1, 1));
      const names: string[] = [];
      built.root.traverse(obj => { if (obj.name) names.push(obj.name); });
      expect(names).not.toContain('Circuit woodland');
      expect(names).not.toContain('Forest shells');
      expect(names).not.toContain('Forest edge trees');

      built.dispose();
      const monaco = DISTRICT_CIRCUITS.find(c => c.id === 'district-04')!;
      const env = buildCircuitEnvironment(monaco.createTrack(), monaco.landscape, () => 0);
      const island = env.getObjectByName('Monaco Fairmont Hairpin island');
      expect(island).toBeDefined();
      let coneCount = 0;
      island!.traverse(obj => {
        if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.ConeGeometry) coneCount++;
      });
      expect(coneCount).toBe(0);

      // Background/hospitality buildings and Spielberg crowd are removed while grandstands/race props remain.
      const monacoBuilt = buildMappedTrackside(monaco.createTrack(), {
        group: new THREE.Group(), sampleSurface: () => false, heightAt: () => 0,
      }, { ...monaco.landscape, buildings: [[20, 20, 12, 12, 24, 0]] });
      expect(monacoBuilt.group.getObjectByName('Textured district facades')).toBeUndefined();
      expect(monacoBuilt.group.getObjectByName('District building roofs')).toBeUndefined();
      expect(monacoBuilt.group.getObjectByName('Mapped building')).toBeUndefined();

      const rbr = MAPPED_CIRCUITS.find(c => c.id === 'red-bull-ring')!;
      const rbrBuilt = buildMappedTrackside(rbr.createTrack(), {
        group: new THREE.Group(), sampleSurface: () => false, heightAt: () => 0,
      }, rbr.landscape);
      const rbrNames: string[] = [];
      rbrBuilt.group.traverse(obj => { if (obj.name) rbrNames.push(obj.name); });
      expect(rbrNames).not.toContain('Spielberg paddock hospitality');
      expect(rbrNames).not.toContain('Team transport compound');
      expect(rbrNames).not.toContain('Turn 1 spectator village');

      const standRow = new THREE.Group();
      const lod = new THREE.LOD();
      lod.addLevel(new THREE.Group(), 0);
      lod.addLevel(new THREE.Group(), 60);
      standRow.add(lod);
      fitSpielbergStand(standRow);
      let headCount = 0;
      standRow.traverse(obj => {
        if (obj instanceof THREE.InstancedMesh && obj.geometry instanceof THREE.OctahedronGeometry) headCount++;
      });
      expect(headCount).toBe(0);
    } finally {
      (globalThis as unknown as { document?: unknown }).document = origDoc;
    }
  });
});
