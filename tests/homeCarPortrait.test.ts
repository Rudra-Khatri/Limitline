import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { DEFAULT_LIVERY, hasWorkshopModifications, type Livery } from '../src/graphics/livery';
import { getPaintLighting, setPaintLighting } from '../src/graphics/paint';
import { carPortraitCacheKey } from '../src/ui/mainMenu';

const factoryLivery: Livery = {
  ...DEFAULT_LIVERY,
  factoryPaint: true,
  finish: 'metallic',
  parts: { wheel: 'oem', finish: 0 },
};

describe('home car portrait modifications', () => {
  it('treats unmodified factory builds as base portraits', () => {
    expect(hasWorkshopModifications(null)).toBe(false);
    expect(hasWorkshopModifications(undefined)).toBe(false);
    expect(hasWorkshopModifications(factoryLivery)).toBe(false);
    expect(hasWorkshopModifications({ ...factoryLivery, finish: undefined, parts: undefined })).toBe(false);
    expect(hasWorkshopModifications({ ...factoryLivery, parts: { wheel: 'oem', finish: 4 } })).toBe(false);
  });

  it('detects paint, finish, and wheel workshop modifications', () => {
    expect(hasWorkshopModifications({ ...factoryLivery, factoryPaint: false })).toBe(true);
    expect(hasWorkshopModifications({ ...factoryLivery, finish: 'matte' })).toBe(true);
    expect(hasWorkshopModifications({ ...factoryLivery, finish: 'chrome' })).toBe(true);
    expect(hasWorkshopModifications({ ...factoryLivery, parts: { wheel: 'apex-5', finish: 0 } })).toBe(true);
    expect(hasWorkshopModifications({ ...factoryLivery, parts: { wheel: 'alloy-rim', finish: 2 } })).toBe(true);
  });

  it('produces stable and distinct cache keys for livery and artwork changes', () => {
    expect(carPortraitCacheKey('gt-r', null)).toBe('gt-r:factory');
    expect(carPortraitCacheKey('gt-r', factoryLivery)).toBe('gt-r:factory');

    const matte = carPortraitCacheKey('gt-r', { ...factoryLivery, finish: 'matte' });
    const chrome = carPortraitCacheKey('gt-r', { ...factoryLivery, finish: 'chrome' });
    const wheel = carPortraitCacheKey('gt-r', { ...factoryLivery, parts: { wheel: 'apex-5', finish: 0 } });
    const wheelFinish = carPortraitCacheKey('gt-r', { ...factoryLivery, parts: { wheel: 'apex-5', finish: 3 } });
    expect(new Set([matte, chrome, wheel, wheelFinish]).size).toBe(4);
    expect(carPortraitCacheKey('audi-r8-lms-evo', { ...factoryLivery, finish: 'matte' })).not.toBe(matte);

    const blobA = new Blob(['a'], { type: 'image/png' });
    const blobB = new Blob(['b'], { type: 'image/png' });
    const artBase = { ...factoryLivery, factoryPaint: false, artwork: {
      image: blobA, width: 512, height: 512, zoom: 100, x: 0, y: 0, opacity: 100, badge: false, hideDecals: true,
    } };
    const artKeyA = carPortraitCacheKey('gt-r', artBase);
    const artKeyARepeated = carPortraitCacheKey('gt-r', { ...artBase, artwork: { ...artBase.artwork } });
    const artKeyB = carPortraitCacheKey('gt-r', { ...artBase, artwork: { ...artBase.artwork, image: blobB } });
    const artKeyZoom = carPortraitCacheKey('gt-r', { ...artBase, artwork: { ...artBase.artwork, zoom: 140 } });
    expect(artKeyA).toBe(artKeyARepeated);
    expect(artKeyB).not.toBe(artKeyA);
    expect(artKeyZoom).not.toBe(artKeyA);
  });

  it('snapshots and restores paint lighting without mutating the snapshot', () => {
    const initial = getPaintLighting();
    try {
      setPaintLighting({
        keyDir: new Vector3(1, 2, 3),
        keyColor: 0x112233,
        keyIntensity: 1.5,
        fillDir: new Vector3(-2, 4, 1),
        fillColor: 0x445566,
        fillIntensity: 0.6,
        envGain: 1.25,
        sunGated: false,
      });
      const saved = getPaintLighting();
      setPaintLighting({
        keyDir: new Vector3(0, 1, 0),
        keyColor: 0xffffff,
        keyIntensity: 0.5,
        fillDir: new Vector3(1, 0, 0),
        fillColor: 0x000000,
        fillIntensity: 0.2,
        envGain: 0.8,
        sunGated: true,
      });
      setPaintLighting(saved);
      const restored = getPaintLighting();
      expect(restored.keyIntensity).toBe(1.5);
      expect(restored.fillIntensity).toBe(0.6);
      expect(restored.envGain).toBe(1.25);
      expect(restored.sunGated).toBe(false);
      expect(restored.keyDir.distanceTo(saved.keyDir)).toBeCloseTo(0, 6);
    } finally {
      setPaintLighting(initial);
    }
  });
});
