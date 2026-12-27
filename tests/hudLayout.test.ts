import { describe, expect, it } from 'vitest';
import {
  canHideHudItem,
  clampCenterToViewport,
  cloneHudLayout,
  DEFAULT_HUD_PREFERENCES,
  hudLayoutKey,
  normalizedToClampedPx,
  placementToNormalized,
  projectRadarBlip,
  radarProximityAlert,
  resolveHudLayout,
  resolveHudPreferences,
  shortCompoundCode,
  snapCenter,
} from '../src/ui/hudLayout';

describe('hudLayout preferences & storage keys', () => {
  it('separates desktop and phone GT3 storage keys', () => {
    expect(hudLayoutKey('desktop')).toBe('hudLayout:desktop:gt');
    expect(hudLayoutKey('phone')).toBe('hudLayout:phone:gt');
    expect(hudLayoutKey('desktop')).not.toBe(hudLayoutKey('phone'));
  });

  it('merges partial and out-of-range preferences safely', () => {
    expect(resolveHudPreferences(null)).toEqual(DEFAULT_HUD_PREFERENCES);
    const resolved = resolveHudPreferences({
      gtStyle: 'minimal',
      defaultMfd: 'splits',
      hudOpacity: 0.1,
      hudScale: 3.0,
      showRadar: false,
    });
    expect(resolved.gtStyle).toBe('minimal');
    expect(resolved.defaultMfd).toBe('splits');
    expect(resolved.hudOpacity).toBe(0.4);
    expect(resolved.hudScale).toBe(1.25);
    expect(resolved.showRadar).toBe(false);
    expect(resolved.showMap).toBe(true);
  });

  it('sanitizes persisted layouts and clones without mutating originals', () => {
    const resolved = resolveHudLayout({
      snap: false,
      items: {
        mfd: { nx: 1.4, ny: -0.2, scale: 2.2, hidden: true },
        bad: { nx: Number.NaN, ny: 0.5 },
      },
    });
    expect(resolved.snap).toBe(false);
    expect(resolved.items.bad).toBeUndefined();
    expect(resolved.items.mfd).toEqual({ nx: 0.99, ny: 0.01, scale: 1.5, hidden: true });

    const copy = cloneHudLayout(resolved);
    copy.items.mfd.nx = 0.5;
    expect(resolved.items.mfd.nx).toBe(0.99);
  });

  it('guards essential driving controls from being hidden', () => {
    expect(canHideHudItem('touch:throttle')).toBe(false);
    expect(canHideHudItem('touch:brake')).toBe(false);
    expect(canHideHudItem('touch:steerLeft')).toBe(false);
    expect(canHideHudItem('touch:steerRight')).toBe(false);
    expect(canHideHudItem('dash')).toBe(false);
    expect(canHideHudItem('pause')).toBe(false);
    expect(canHideHudItem('standings')).toBe(true);
    expect(canHideHudItem('mfd')).toBe(true);
    expect(canHideHudItem('lapHistory')).toBe(true);
    expect(canHideHudItem('touch:lookBack')).toBe(true);
    expect(canHideHudItem('touch:pitLimiter')).toBe(true);
  });
});

describe('hudLayout clamping & snapping', () => {
  it('keeps dragged items clamped inside the viewport across resizes', () => {
    expect(clampCenterToViewport(-50, 9999, 60, 40, 1280, 720)).toEqual({ x: 64, y: 676 });
    const norm = placementToNormalized(1200, 680, 1280, 720);
    const resized = normalizedToClampedPx({ ...norm, scale: 1.2 }, 80, 50, 844, 390);
    expect(resized.x).toBeLessThanOrEqual(844 - 96 - 4);
    expect(resized.y).toBeLessThanOrEqual(390 - 60 - 4);
  });

  it('snaps to viewport centerlines with guide coordinates when enabled', () => {
    const center = snapCenter(645, 355, 1280, 720, true, 10);
    expect(center).toEqual({ x: 640, y: 360, snappedX: true, snappedY: true, guideX: 640, guideY: 360 });
    const free = snapCenter(645, 355, 1280, 720, false, 10);
    expect(free).toEqual({ x: 645, y: 355, snappedX: false, snappedY: false });
  });
});

describe('proximity radar projection & blind-spot alerts', () => {
  it('projects rivals correctly into player-local coordinates', () => {
    // Player facing north (heading = 0 -> fwd = (0, -1), right = (1, 0)).
    const aheadRight = projectRadarBlip({ x: 0, z: 0 }, 0, { x: 4, z: -12 }, 0);
    expect(aheadRight.dx).toBeCloseTo(4);
    expect(aheadRight.dz).toBeCloseTo(-12);
    expect(aheadRight.relYaw).toBeCloseTo(0);

    // Player facing east (heading = PI/2 -> fwd = (1, 0), right = (0, 1)).
    const eastAhead = projectRadarBlip({ x: 0, z: 0 }, Math.PI / 2, { x: 15, z: 3 }, Math.PI / 2);
    expect(eastAhead.dx).toBeCloseTo(3);
    expect(eastAhead.dz).toBeCloseTo(-15);
  });

  it('triggers left, right, and rear proximity alerts accurately', () => {
    const alert = radarProximityAlert([
      { dx: -3.2, dz: 0.5 },
      { dx: 8.5, dz: -2.0 },
      { dx: 0.8, dz: 7.5 },
    ]);
    expect(alert.left).toBeGreaterThan(0.8);
    expect(alert.right).toBeGreaterThan(0.3);
    expect(alert.rear).toBeGreaterThan(0.4);
    expect(radarProximityAlert([{ dx: 22, dz: -18 }])).toEqual({ left: 0, right: 0, rear: 0 });
  });

  it('formats GT compound badges cleanly', () => {
    expect(shortCompoundCode('soft')).toBe('S4');
    expect(shortCompoundCode('medium')).toBe('M3');
    expect(shortCompoundCode('hard')).toBe('H2');
    expect(shortCompoundCode('inter')).toBe('IM');
    expect(shortCompoundCode('wet')).toBe('WT');
  });
});
