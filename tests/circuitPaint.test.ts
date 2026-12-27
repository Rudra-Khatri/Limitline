import { afterEach, expect, it, vi } from 'vitest';
import { buildCircuitPaint, kerbStripeMap } from '../src/track/circuitPaint';
import { districtApron } from '../src/track/districtDetails';
import { createMappedCircuit } from '../src/track/mappedCircuits';
import { DRIVERS, getGridOffset } from '../src/sim/grid';

afterEach(() => vi.unstubAllGlobals());

it('uses grid spawn offsets, driver numbers and the actual pit speed limit', () => {
  const track = createMappedCircuit('buddh');
  const fillText = vi.fn();
  const noop = () => {};
  const ctx = { fillText, fillRect: noop, beginPath: noop, arc: noop, fill: noop, stroke: noop };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  const mesh = buildCircuitPaint(track, 'buddh');
  const pos = mesh.geometry.getAttribute('position');
  expect(Array.from(pos.array).every(Number.isFinite)).toBe(true);
  expect(fillText.mock.calls.map(args => args[0])).toEqual([
    ...DRIVERS.map((_, i) => String(i + 1)), String(Math.round(track.pitLane.speedLimitMs * 3.6)),
  ]);
  const frame = track.getInterpolatedAtS(-14 + 2.15);
  expect((pos.getX(0) + pos.getX(1)) / 2).toBeCloseTo(frame.pos.x + frame.right.x * getGridOffset(0), 3);
  expect((pos.getZ(0) + pos.getZ(1)) / 2).toBeCloseTo(frame.pos.z + frame.right.z * getGridOffset(0), 3);
  expect(mesh.geometry.getAttribute('color').count).toBe(pos.count);
  expect(mesh.geometry.getAttribute('uv').count).toBe(pos.count);
  expect(mesh.geometry.index!.array.every(i => i < pos.count)).toBe(true);
});

it('keeps painted shoulders out of the turf and respects the available pavement', () => {
  const track = createMappedCircuit('red-bull-ring');
  const edges = new Float32Array(track.samples.length).fill(1.3);
  expect(districtApron(track, 'red-bull-ring', edges, edges).faces).toHaveLength(0);
  edges.fill(2.7);
  const { faces, apron, uv } = districtApron(track, 'red-bull-ring', edges, edges);
  expect(faces.length).toBeGreaterThan(0);
  expect(uv.length * 3).toBe(apron.length * 2);
  expect(apron.every(Number.isFinite)).toBe(true);
  for (let i = 0; i < apron.length; i += 6) {
    expect(Math.hypot(apron[i] - apron[i+3], apron[i+2] - apron[i+5])).toBeLessThanOrEqual(1.341);
  }
});

it('keeps the two kerb colours distinct up close and filters distant stripes', () => {
  const texture = kerbStripeMap(0xc62328, 0xe8c431);
  expect(Array.from(texture.image.data.slice(127 * 4, 129 * 4))).toEqual([198, 35, 40, 255, 232, 196, 49, 255]);
  expect(texture.generateMipmaps).toBe(true);
});
