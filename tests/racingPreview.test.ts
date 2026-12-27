import { Color } from 'three';
import { expect, it } from 'vitest';
import { VehiclePhysics } from '../src/physics/vehiclePhysics';
import { createMappedCircuit } from '../src/track/mappedCircuits';
import { buildRacingLine } from '../src/track/racingLine';
import { drawGuidance } from '../src/ui/raceMap';

it('draws the same colours as the arrow vertices across the seam and in reverse', () => {
  const track = createMappedCircuit('red-bull-ring');
  const guide = buildRacingLine(track);
  const { preview } = guide;
  const player = new VehiclePhysics().telemetry;
  const n = track.samples.length, step = track.totalLength / n;
  const colors = guide.mesh.geometry.getAttribute('color');
  const color = new Color();
  for (const direction of [1, -1]) {
    const start = direction === 1 ? n - 2.5 : 2.5;
    const { tangent } = track.samples[Math.floor(start)];
    player.velocity.x = tangent.x * 40 * direction;
    player.velocity.z = tangent.z * 40 * direction;
    guide.update(start * step, 40, 0, 0, player);
    expect(preview.direction).toBe(direction);
    expect(preview.station).toBeCloseTo(start);
    const strokes: string[] = [];
    const points: number[][] = [];
    const ctx = {
      strokeStyle: '', beginPath() {}, stroke() { strokes.push(this.strokeStyle); },
      moveTo() {}, lineTo(x: number, z: number) { points.push([x, z]); },
    };
    drawGuidance(ctx as unknown as CanvasRenderingContext2D, preview, 5);
    expect(points.length).toBeGreaterThan(10);
    for (let i = 0; i < points.length; i++) {
      const index = (Math.floor(start) + direction * i + n) % n;
      const vertex = index * 4 + (direction === 1 ? 0 : 2);
      color.fromBufferAttribute(colors, vertex);
      expect(preview.points[index].css).toBe('#' + color.getHexString());
      expect(strokes).toContain(preview.points[index].css);
      if (i === points.length - 1) continue;
      const next = track.samples[(index + (direction === 1 ? 1 : 0)) % n];
      expect(points[i][0]).toBeCloseTo(next.pos.x + next.right.x * next.racingOffset);
      expect(points[i][1]).toBeCloseTo(next.pos.z + next.right.z * next.racingOffset);
    }
  }
  guide.mesh.visible = false;
  guide.update(100, 60, 0, 1 / 60, player);
  expect(preview.length).toBe(0);
});

it('predicts a higher arrival speed on a descent than on a climb at the same corner', () => {
  const track = createMappedCircuit('red-bull-ring');
  const index = Math.round(80 * track.samples.length / track.totalLength);
  const { preview, update } = buildRacingLine(track);
  const colourAtGrade = (grade: number) => {
    for (const sample of track.samples) {
      sample.pos.y = grade * sample.s;
      sample.targetSpeedMs = 35;
    }
    update(0, 37, 0, 0);
    return preview.points[index].rgb;
  };
  const downhill = colourAtGrade(-0.1), uphill = colourAtGrade(0.1);
  expect(downhill >> 16).toBeGreaterThan(uphill >> 16);
  expect((downhill >> 8) & 255).toBeLessThan((uphill >> 8) & 255);
});
