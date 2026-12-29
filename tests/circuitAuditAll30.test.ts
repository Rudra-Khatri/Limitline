import { kerbLift, kerbRib, kerbSpacing } from '../src/track/kerbs';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConeGeometry, Group, Mesh, Texture } from 'three';
import { auditCircuitScene } from '../src/track/circuitAuditor';
import { buildCircuitEnvironment } from '../src/track/circuitEnvironment';
import { buildGradeStructures } from '../src/track/districtDetails';
import { DISTRICT_CIRCUITS, MAPPED_CIRCUITS } from '../src/track/mappedCircuits';
import { buildTrackBarriers } from '../src/track/trackBarriers';

const ALL_CIRCUITS = [...MAPPED_CIRCUITS, ...DISTRICT_CIRCUITS];

function loadTerrainHeight(id: string, bounds: readonly number[]): (x: number, z: number) => number {
  const bytes = readFileSync(`public/assets/circuits/${id}-relief.bin`);
  const grid = 461;
  const step = 12;
  const elev = new Int16Array(bytes.buffer, bytes.byteOffset, grid * grid);
  const [minX, minZ] = bounds;
  return (x: number, z: number) => {
    const fx = (x - minX) / step;
    const fz = (z - minZ) / step;
    if (fx < 0 || fz < 0 || fx > grid - 1 || fz > grid - 1) return -2;
    const ix = Math.min(grid - 2, Math.floor(fx));
    const iz = Math.min(grid - 2, Math.floor(fz));
    const u = fx - ix;
    const v = fz - iz;
    const a = elev[iz * grid + ix] * 0.025;
    const b = elev[iz * grid + ix + 1] * 0.025;
    const c = elev[(iz + 1) * grid + ix] * 0.025;
    const d = elev[(iz + 1) * grid + ix + 1] * 0.025;
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  };
}

describe('Automated 3D geometry audit across all 29 circuits', () => {
  const dummy = new Texture();

  it.each(ALL_CIRCUITS)('$id ($shortName) has zero road intrusions, mirrored banners, stale bounds, or NaN geometry', c => {
    const track = c.createTrack();
    const terrainHeight = loadTerrainHeight(c.id, c.landscape.bounds);
    const root = new Group();
    root.add(buildTrackBarriers(track, dummy, dummy, undefined, {
      venueId: c.id,
      terrainHeight,
      brakingPoints: c.landscape.brakingPoints,
    }));
    root.add(buildCircuitEnvironment(track, c.landscape, terrainHeight));
    const grade = buildGradeStructures(track, c.id, terrainHeight);
    if (grade) root.add(grade);

    let coneMeshes = 0;
    root.traverse(obj => {
      if (obj instanceof Mesh && obj.geometry instanceof ConeGeometry) coneMeshes++;
    });
    expect(coneMeshes).toBe(0);
    expect(root.getObjectByName('Perimeter groves')).toBeUndefined();

    const result = auditCircuitScene(c.id, track, root, 5);
    expect(result.counts, JSON.stringify(result.issues, null, 2)).toEqual({
      'road-intrusion': 0,
      'floating-skirt': 0,
      'mirrored-text': 0,
      'bad-bounds': 0,
      'non-finite': 0,
      'low-clearance': 0,
      'building-on-road': 0,
    });
  });
});

it.each(ALL_CIRCUITS)('$id has separated, rideable kerb teeth on both sides', c => {
  const track = c.createTrack();
  const ends = {left: -Infinity, right: -Infinity};
  for (const zone of track.kerbZones) {
    expect(zone.startS).toBeGreaterThanOrEqual(ends[zone.side]);
    ends[zone.side] = zone.endS;
    const pitch = kerbSpacing(zone);
    const height = (s: number, across: number) =>
      (kerbLift(zone.profile ?? 'bevel', across) + kerbRib(zone, zone.startS + s*pitch, across));
    expect(height(2.5, 0)).toBe(0);
    expect(height(2.5, 1)).toBe(0);
    expect(height(2.5, .5)).toBeLessThan(.04);
    expect(height(2.5, .5)-height(2, .5)).toBeGreaterThan(.018);
    expect(height(2.5, .5)).toBeCloseTo(height(3.5, .5), 5);
  }
});
