import { afterAll, expect, it } from 'vitest';
import * as THREE from 'three';
import { TrackSpline } from '../src/track/trackSpline';
import { SDF_RANGE_M, TrackLayout } from '../src/track/trackLayout';
import { DISTRICT_CIRCUITS, createMappedCircuit } from '../src/track/mappedCircuits';

// The first straight runs down -Z with a 12 m road and a right-hand kerb.
const circuit = new TrackSpline(
  [[0, 0], [0, -25], [0, -50], [20, -70], [40, -50], [40, 0], [40, 50], [20, 70], [0, 50], [0, 25]]
    .map(([x, z]) => ({ x, y: 0, z, width: 12, bankingDeg: 0, runoffLeft: 5, runoffRight: 5 })),
  [{ startS: 5, endS: 20, side: 'right', width: 1.8 }],
  { entryS: Infinity, exitS: -Infinity, speedLimitMs: 20, lateralOffset: 15 },
);
const layout = new TrackLayout(circuit);
afterAll(() => layout.dispose());

it('uses one linear RGBA8 texture in world XZ order with clamp addressing', () => {
  const t = layout.dataTexture;
  expect(t.image.data).toBeInstanceOf(Uint8Array);
  expect(t.image.data.byteLength).toBe(1048576);
  expect(t.image.width).toBe(512);
  expect(t.image.height).toBe(512);
  expect(t.format).toBe(THREE.RGBAFormat);
  expect(t.type).toBe(THREE.UnsignedByteType);
  expect(t.colorSpace).toBe(THREE.NoColorSpace);
  expect(t.flipY || t.generateMipmaps).toBe(false);
  expect(t.version).toBe(1);
  expect(t.wrapS).toBe(THREE.ClampToEdgeWrapping);
  expect(t.wrapT).toBe(THREE.ClampToEdgeWrapping);
  expect(t.minFilter).toBe(THREE.LinearFilter);
  expect(t.magFilter).toBe(THREE.LinearFilter);
  const min = layout.worldBoundsMin, max = layout.worldBoundsMax;
  expect(layout.worldToUV(min.x, min.y).toArray()).toEqual([0, 0]);
  expect(layout.worldToUV(max.x, max.y).toArray()).toEqual([1, 1]);
  expect(layout.sample(-1e6, -1e6)).toEqual(layout.sample(min.x, min.y));
});

it('encodes signed metres, side, progress, paint, kerb width and off-track ground', () => {
  for (const x of [-12, -6, -3, 0, 3, 6, 6.8, 7.5, 9]) {
    const p = layout.sample(x, -12);
    expect(Math.abs(p.distanceM - (Math.abs(x) - 6))).toBeLessThan(0.12);
    expect(p.lateral).toBeCloseTo(THREE.MathUtils.clamp(0.5 + x / 12, 0, 1), 2);
    expect(p.progress).toBeCloseTo(12 / circuit.totalLength, 2);
  }
  expect(layout.sample(0, -12).feature).toBeCloseTo(0.35, 2);
  expect(layout.sample(7.5, -12).feature).toBe(1);
  expect(layout.sample(-7.5, -12).feature).toBe(0);
  expect(layout.sample(8, -12).feature).toBe(0);
  expect(layout.sample(7, -2).feature).toBe(0);
  const dx = (layout.worldBoundsMax.x - layout.worldBoundsMin.x) / 512;
  const line = layout.worldBoundsMin.x + (Math.floor(layout.worldToUV(5.89, -12).x * 512) + 0.5) * dx;
  expect(layout.sample(line, -12).feature).toBeCloseTo(0.70, 2);
  const finish = layout.sample(0, 0).progress;
  expect(Math.min(finish, 1 - finish)).toBeLessThan(0.005);
});

it('samples the four source texels directly and unwraps the lap seam', () => {
  const bytes = layout.dataTexture.image.data;
  const min = layout.worldBoundsMin, max = layout.worldBoundsMax;
  const indices = [0, 4, 2048, 2052];
  const original = indices.map(i => bytes.slice(i, i + 4));
  const out = layout.sample(0, 0);
  try {
    indices.forEach((i, k) => bytes.set([k * 80, k * 40, k < 2 ? 254 : 1, k * 60], i));
    expect(layout.sample(min.x + (max.x - min.x) / 512, min.y + (max.y - min.y) / 512, out)).toBe(out);
    expect(out.distanceM).toBeCloseTo((120 / 255 - 0.5) * 2 * SDF_RANGE_M, 6);
    expect(out.feature).toBeCloseTo(60 / 255, 6);
    expect(out.lateral).toBeCloseTo(90 / 255, 6);
    expect(Math.min(out.progress, 1 - out.progress)).toBeLessThan(1e-6);
  } finally {
    indices.forEach((i, k) => bytes.set(original[k], i));
  }
});

it.each(['red-bull-ring', 'district-04'] as const)('covers the full %s racing ribbon', id => {
  const track = id === 'red-bull-ring' ? createMappedCircuit(id) : DISTRICT_CIRCUITS.find(c => c.id === id)!.createTrack();
  const map = new TrackLayout(track, id);
  try {
    expect(map.resolution).toBe(id === 'district-04' ? 1024 : 512);
    expect(map.dataTexture.image.data.byteLength).toBe(map.resolution ** 2 * 4);
    for (let i = 0; i < track.samples.length; i += 31) {
      const { pos, right, halfWidth } = track.samples[i];
      expect(map.sample(pos.x, pos.z).distanceM).toBeLessThan(0);
      for (const side of [-1, 1]) {
        const edge = map.sample(pos.x + side * right.x * halfWidth, pos.z + side * right.z * halfWidth);
        expect(Math.abs(edge.distanceM)).toBeLessThan(0.6);
      }
    }
  } finally {
    let disposals = 0;
    map.dataTexture.addEventListener('dispose', () => disposals++);
    map.dispose();
    map.dispose();
    expect(disposals).toBe(1);
  }
});
