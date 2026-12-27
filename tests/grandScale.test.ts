import { expect, it, vi } from 'vitest';
import { ConeGeometry, InstancedMesh, Mesh } from 'three';
import { MAPPED_CIRCUITS, DISTRICT_CIRCUITS } from '../src/track/mappedCircuits';
import { buildCircuitEnvironment } from '../src/track/circuitEnvironment';
import { buildBrakingBoards, venueSceneryItems } from '../src/track/spaTrackside';

it('fits larger stands, paved edges, marker sets and batched scenery at Spielberg', () => {
  const venue = MAPPED_CIRCUITS[0];
  const track = venue.createTrack();
  const items = venueSceneryItems(track, venue.landscape);
  const stands = items.filter(i => i.id.startsWith('terrace-'));
  expect(stands.length).toBe(3);
  expect(stands.every(i => i.covered && i.width >= 80)).toBe(true);
  expect(items.some(i => i.modules?.asset === 'RaceControl')).toBe(true);
  for (const distance of [150, 100, 50]) {
    expect(items.filter(i => i.modules?.asset === 'Brake_' + distance).length).toBeGreaterThanOrEqual(5);
  }
  expect(track.samples.every(s => s.width > 13.5)).toBe(true);
  const turn = track.getSampleAtS(292);
  expect(-turn.leftBarrier - turn.halfWidth).toBeGreaterThan(18);
  expect(track.kerbWidth).toBe(2);
  const env = buildCircuitEnvironment(track, venue.landscape, () => 0);
  expect(env.getObjectByName('Perimeter groves')).toBeUndefined();
  let coneTrees = 0;
  env.traverse(obj => {
    if (obj instanceof Mesh && obj.geometry instanceof ConeGeometry) coneTrees++;
  });
  expect(coneTrees).toBe(0);
  const hills = env.getObjectByName('Rolling foothills') as Mesh;
  expect(hills.geometry.index?.count).toBe(256 * 3 * 6);
  const steel = env.getObjectByName('Bridge supports and decks') as InstancedMesh;
  expect(steel.count / 9).toBeGreaterThanOrEqual(2);
  expect(steel.count / 9).toBeLessThanOrEqual(3);
});

it('fills missing street distance markers without duplicating the freestanding boards', () => {
  const venue = DISTRICT_CIRCUITS.find(c => c.id === 'district-04')!;
  const track = venue.createTrack();
  const items = venueSceneryItems(track, venue.landscape);
  const present = new Set(items.map(item => item.id));
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ({ fillRect() {}, fillText() {} }),
  }) });
  try {
    const group = buildBrakingBoards(track, { heightAt: () => 0 }, venue.landscape, present);
    expect(group.children.length).toBeLessThanOrEqual(4);
    for (const distance of [150, 100, 50]) {
      const free = items.filter(i => i.modules?.asset === 'Brake_' + distance).length;
      const mounted = group.getObjectByName(distance + ' m braking boards') as InstancedMesh;
      expect(mounted.count + free).toBe(venue.landscape.brakingPoints.length);
      expect(mounted.instanceMatrix.array.every(Number.isFinite)).toBe(true);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
