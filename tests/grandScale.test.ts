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
  expect(track.samples.every(s => s.width >= 13.0 && s.width <= 18.0)).toBe(true);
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
  expect(steel.count).toBeGreaterThan(100);
  expect(steel.castShadow).toBe(true);
  expect(env.getObjectByName('Bridge walkway glazing')).toBeDefined();
});

it('fills missing street distance markers without duplicating the freestanding boards', () => {
  const venue = DISTRICT_CIRCUITS.find(c => c.id === 'district-12')!;
  const track = venue.createTrack();
  const items = venueSceneryItems(track, venue.landscape);
  const present = new Set(items.map(item => item.id));
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ({ fillRect() {}, fillText() {} }),
  }) });
  try {
    const group = buildBrakingBoards(track, { heightAt: () => 0 }, venue.landscape, present);
    // Four possible face batches and one batch for all mounting posts.
    expect(group.children.length).toBeLessThanOrEqual(5);
    const longBoards = group.getObjectByName('200 m braking boards') as InstancedMesh;
    const freeLong = items.filter(i => i.modules?.asset === 'Brake_200').length;
    const zones = venue.landscape.brakingPoints;
    const longApproaches = zones.filter(at => Math.abs(track.getSampleAtS(at - 200).curvature) <= 0.003 &&
      !zones.some(other => other !== at && (at - other + track.totalLength) % track.totalLength < 260));
    expect(longApproaches.length).toBeGreaterThan(0);
    expect(longBoards.count + freeLong).toBe(longApproaches.length);
    expect(longBoards.instanceMatrix.array.every(Number.isFinite)).toBe(true);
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
