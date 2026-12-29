import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import { ResolutionControl } from '../src/graphics/resolutionControl';
import { RainField } from '../src/graphics/rain';
import { inferBrakingZones } from '../src/track/roadWear';
import { createPortoCircuit } from '../src/track/gtCircuits';

describe('dynamic resolution', () => {
  it('ignores a loading stall, sheds sustained load, then waits before restoring pixels', () => {
    const control = new ResolutionControl();
    let scale = 1;
    const frame = (ms: number) => scale = control.sample(ms, scale, 1, 0.8, 60, false);
    frame(240);
    for (let i = 0; i < 55; i++) frame(1000 / 60);
    expect(scale).toBe(1);
    for (let i = 0; i < 65; i++) frame(34);
    expect(scale).toBe(0.8);
    control.reset();
    for (let i = 0; i < 120; i++) frame(1000 / 60);
    expect(scale).toBe(0.8);
    for (let i = 0; i < 50; i++) frame(1000 / 60);
    expect(scale).toBeCloseTo(0.84);
    for (let i = 0; i < 1000; i++) frame(1000 / 60);
    expect(scale).toBe(1);
  });

  it('respects 30 fps caps and uneven refresh cadence', () => {
    for (const fps of [30,60]) {
      const control = new ResolutionControl();
      let scale = 1;
      for (let i = 1; i <= 360; i++) {
        const ticks = Math.ceil(i * 144 / fps) - Math.ceil((i - 1) * 144 / fps);
        scale = control.sample(ticks * 1000 / 144, scale, 1, 0.7, fps, true);
      }
      expect(scale).toBe(1);
    }
  });
});

it('keeps rain GPU data static and bounds streaks after camera cuts', () => {
  const field = new RainField();
  const camera = new PerspectiveCamera();
  const geometry = field.mesh.geometry;
  const seeds = geometry.getAttribute('position');
  field.update(camera, 1/60, 1, 1);
  expect(geometry.drawRange.count).toBe(4096);
  camera.position.z += 100;
  field.update(camera, 1/60, 1, 2);
  expect(geometry.getAttribute('position')).toBe(seeds);
  expect(geometry.drawRange.count).toBe(seeds.count);
  expect(field.mesh.material.uniforms.trail.value.length()).toBeLessThan(0.13);
  field.update(camera, 1/60, 0, 2);
  expect(field.mesh.visible).toBe(false);
  field.update(camera, 1/60, 1, 0);
  expect(field.mesh.visible).toBe(false);
});

it('separates procedural braking marks around the lap seam', () => {
  const track = createPortoCircuit();
  const zones = inferBrakingZones(track);
  expect(zones.length).toBeGreaterThan(3);
  for (const s of zones) for (const t of zones) {
    if (s !== t) {
      const d = Math.abs(s-t);
      expect(Math.min(d, track.totalLength-d)).toBeGreaterThan(170);
    }
  }
});

it('sheds High supersampling on sustained phone overload and recovers within the High scale range', () => {
  const control = new ResolutionControl();
  const floor = 1.5 * 0.65;
  let scale = 1.5;
  const frame = (ms: number) => scale = control.sample(ms, scale, 1.5, floor, 60, true);
  frame(150);
  for (let i = 0; i < 30; i++) frame(1000 / 60);
  expect(scale).toBe(1.5);
  for (let i = 0; i < 75; i++) frame(80);
  expect(scale).toBeCloseTo(floor);
  for (let i = 0; i < 2600; i++) frame(16);
  expect(scale).toBe(1.5);
});

it('keeps compact phone effects on High custom overrides and honours explicit Full and fixed scale', async () => {
  const { graphicsPreset, useCompactPost, usesDynamicResolution, getInitialGraphicsSettings } =
    await import('../src/graphics/graphicsSettings');
  const high = graphicsPreset('high');
  expect(useCompactPost(high, true)).toBe(true);
  expect(useCompactPost(high, false)).toBe(false);
  expect(useCompactPost(graphicsPreset('medium'), true)).toBe(false);
  const custom = { ...high, preset: 'custom', basePreset: 'high', shadowQuality: 1, reflectionQuality: 0 } as const;
  expect(useCompactPost(custom, true)).toBe(true);
  const fixed = getInitialGraphicsSettings({ ...custom, dynamicResolution: false, compactPost: false }, true);
  expect(useCompactPost(fixed, true)).toBe(false);
  expect(usesDynamicResolution(fixed, true)).toBe(false);
});
