import { expect, it } from 'vitest';
import { gtCycles, gtMix, referenceRpm } from '../src/audio/gtEngine';
import { GT_ROSTER } from '../src/physics/gtRoster';
import { ARDEN_GT_SPEC, GT_R_SPEC, VELOCE_GT_SPEC } from '../src/physics/vehicleConfig';

it('gives every GT a distinct crank cycle with matched duration and no DC offset', () => {
  const cars = [ARDEN_GT_SPEC, GT_R_SPEC, VELOCE_GT_SPEC, ...GT_ROSTER.map(([car]) => car)];
  const signatures = new Set<string>();
  for (const car of cars) {
    const layers = gtCycles(car, 48000);
    signatures.add(layers[0].slice(0, 96).join(','));
    for (const pcm of layers) {
      expect(pcm.length / 48000 * referenceRpm / 120).toBeCloseTo(24);
      expect(Math.abs(pcm.reduce((a, b) => a + b, 0) / pcm.length)).toBeLessThan(1e-6);
      expect(pcm.reduce((a, b) => Math.max(a, Math.abs(b)), 0)).toBeLessThan(1);
    }
  }
  expect(signatures.size).toBe(cars.length);
});

it('brings out induction in the cockpit and swaps it for overrun on lift', () => {
  const chase = gtMix(1, .9, false);
  const inside = gtMix(1, .9, true);
  const coast = gtMix(0, .9, true);
  expect(inside[0]).toBeLessThan(chase[0]);
  expect(inside[1]).toBeGreaterThan(chase[1]);
  expect(inside[2]).toBe(0);
  expect(coast[1]).toBe(0);
  expect(coast[2]).toBeGreaterThan(gtMix(0, .1, true)[2]);
});
