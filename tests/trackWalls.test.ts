import { expect, it } from 'vitest';
import { vec3 } from '../src/core/math';
import { createMappedCircuit } from '../src/track/mappedCircuits';
import { getBarrierPosition, isBarrierOpening, PIT_WALL_HEIGHT } from '../src/track/trackWalls';
import { pitDividerSpan, pitMergeClearance, pitMergeSections } from '../src/track/pitMerges';
import { planCircuitBarriers } from '../src/track/barrierPlanner';

it('keeps the back of the barrier moving forward even on the inside of hairpins', () => {
  const tracks = [createMappedCircuit('red-bull-ring'),
    createMappedCircuit('albert-park'), createMappedCircuit('buddh')];
  for (const track of tracks) {
    for (const side of [-1, 1]) {
      let minimumProgress = Infinity;
      for (let i = 0; i < track.samples.length; i++) {
        const a = track.samples[i];
        const b = track.samples[(i + 1) % track.samples.length];
        const start = getBarrierPosition(a, side);
        const end = getBarrierPosition(b, side);
        if (isBarrierOpening(track, side, start, a.s) || isBarrierOpening(track, side, end, b.s)) continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const x = end.x - start.x + side * 0.59 * (b.right.x - a.right.x);
        const z = end.z - start.z + side * 0.59 * (b.right.z - a.right.z);
        minimumProgress = Math.min(minimumProgress, (x * dx + z * dz) / (dx * dx + dz * dz));
      }
      expect(minimumProgress).toBeGreaterThan(0.10);
    }
  }
});

it('lets an angled car pass clear of the corner of a finite barrier', () => {
  const { walls } = createMappedCircuit('red-bull-ring');
  walls.addGarageWall(vec3(2000, 0, 2000), vec3(2002, 0, 2000), 1);
  const shape = [{ region: 'floor' as const, x: 0, y: 0, z: 0, halfX: 0.4, halfY: 0.35, halfZ: 2 }];
  const forward = vec3(Math.SQRT1_2, 0, -Math.SQRT1_2);
  const clear = vec3(2002.9, 0.4, 2001.4);
  expect(walls.findContact(clear, forward, clear.x, clear.z, shape)).toBeNull();
  const touch = vec3(2002.4, 0.4, 2000.1);
  expect(walls.findContact(touch, forward, touch.x, touch.z, shape)?.depth).toBeGreaterThan(0);
});

it('catches a fast crossing at the near face of a thin wall', () => {
  const { walls } = createMappedCircuit('red-bull-ring');
  walls.addGarageWall(vec3(2000, 0, 2000), vec3(2003, 0, 2000), 1);
  const shape = [{ region: 'floor' as const, x: 0, y: 0, z: 0, halfX: 0.3, halfY: 0.2, halfZ: 0.1 }];
  const pose = vec3(2001, 0.4, 1999.80);
  const contact = walls.findContact(pose, vec3(0, 0, -1), pose.x, 2000.18, shape);
  expect(contact).toMatchObject({ x: pose.x, nz: 1, barrierMaterial: 'concrete' });
  expect(contact?.y).toBeCloseTo(0.4);
  expect(contact?.z).toBeCloseTo(2000.055);
  expect(contact?.depth).toBeGreaterThan(0.31);
});

it('keeps the opposing barriers separate through Buddh Turn 3', () => {
  const track = createMappedCircuit('buddh');
  const edge = track.samples.filter(sample => sample.s > 430 && sample.s < 650)
    .map(sample => getBarrierPosition(sample, 1));
  const area = (a: typeof edge[number], b: typeof edge[number], c: typeof edge[number]) =>
    (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  const crossings = [];
  for (let i = 0; i < edge.length - 1; i++) {
    const a = edge[i], b = edge[i + 1];
    for (let j = i + 2; j < edge.length - 1; j++) {
      const c = edge[j], d = edge[j + 1];
      if (area(a, b, c) * area(a, b, d) < 0 && area(c, d, a) * area(c, d, b) < 0) crossings.push([i, j]);
    }
  }
  expect(crossings).toEqual([]);
});

it('connects the pit wall and debris fence end-to-end into both entry and exit crash attenuators', () => {
  for (const id of ['red-bull-ring', 'albert-park', 'buddh'] as const) {
    const track = createMappedCircuit(id);
    const span = pitDividerSpan(track);
    expect(span, `${id} divider span`).not.toBeNull();
    const sections = track.walls.pitWallSections;
    expect(sections.length).toBeGreaterThan(20);
    const first = sections[0];
    const last = sections[sections.length - 1];
    const startPt = {
      x: first.center.x - first.tangent.x * first.length * 0.5,
      y: first.center.y - first.tangent.y * first.length * 0.5,
      z: first.center.z - first.tangent.z * first.length * 0.5,
    };
    const endPt = {
      x: last.center.x + last.tangent.x * last.length * 0.5,
      y: last.center.y + last.tangent.y * last.length * 0.5,
      z: last.center.z + last.tangent.z * last.length * 0.5,
    };
    expect(Math.hypot(startPt.x - span!.entry.wallAnchor.x, startPt.z - span!.entry.wallAnchor.z)).toBeLessThan(0.2);
    expect(Math.hypot(endPt.x - span!.exit.wallAnchor.x, endPt.z - span!.exit.wallAnchor.z)).toBeLessThan(0.2);
    expect(Math.abs(startPt.y - (span!.entry.wallAnchor.y + PIT_WALL_HEIGHT / 2))).toBeLessThan(0.15);
    expect(Math.abs(endPt.y - (span!.exit.wallAnchor.y + PIT_WALL_HEIGHT / 2))).toBeLessThan(0.15);

    // Every station forms one smooth continuous curve with zero polygonal kinks or pit-lane intrusion.
    const stations = track.walls.pitWallStations;
    expect(stations.length).toBeGreaterThan(20);
    for (let i = 1; i < stations.length; i++) {
      const a = stations[i - 1].tangent;
      const b = stations[i].tangent;
      const dot = Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
      expect(Math.acos(dot) * 180 / Math.PI, `${id} kink at ${i}`).toBeLessThan(4.5);
      const pit = track.getPitLocation(stations[i].position.x, stations[i].position.z);
      if (pit) {
        expect(pit.distance - track.getPitLaneHalfWidth(pit.s), `${id} pit clearance at ${i}`).toBeGreaterThan(0.3);
      }
    }

    // Outer pit retaining walls run end-to-end (no uncovered entry/exit gaps) and main barriers never enter the pit lane.
    expect(track.walls.pitRetainingRuns.length).toBeGreaterThanOrEqual(2);
    const plan = planCircuitBarriers(track, { venueId: id, terrainHeight: () => 0 });
    for (const side of plan.sides) {
      for (const st of side.stations) {
        if (st.open) continue;
        const pit = track.getPitLocation(st.x, st.z);
        if (!pit || Math.abs(st.y - pit.y) > 2.5) continue;
        const w = track.pitSide * pit.offset > 0
          ? track.getPitApronWidth(pit.s) + track.getPitGarageDepth(pit.s)
          : track.getPitLaneHalfWidth(pit.s);
        expect(pit.distance, `${id} barrier inside pit lane at s=${st.s.toFixed(1)}`).toBeGreaterThanOrEqual(w + 2.5);
      }
    }

    // V-gore clearance helper marks merge interiors negative so GP runoff & shoulders stay out.
    const runs = pitMergeSections(track);
    const wide = runs[0]?.find(r => r.gap > 2.0);
    expect(wide).toBeDefined();
    expect(pitMergeClearance(track, (wide!.left.x + wide!.right.x) * 0.5, (wide!.left.z + wide!.right.z) * 0.5)).toBeLessThan(0);
  }
});
