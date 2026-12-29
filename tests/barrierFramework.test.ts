import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BufferGeometry, InstancedMesh, Mesh, Texture } from 'three';
import { planCircuitBarriers } from '../src/track/barrierPlanner';
import { buildCircuitEnvironment } from '../src/track/circuitEnvironment';
import { CIRCUIT_PROFILES, getCircuitProfile } from '../src/track/circuitProfiles';
import { DISTRICT_CIRCUITS, MAPPED_CIRCUITS } from '../src/track/mappedCircuits';
import { buildTrackBarriers } from '../src/track/trackBarriers';

function loadTerrainHeightFn(id: string, bounds: readonly number[]): (x: number, z: number) => number {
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

const ALL_CIRCUITS = [...MAPPED_CIRCUITS, ...DISTRICT_CIRCUITS];

describe('Circuit barrier and realism framework', () => {
  it('defines a tailored visual profile for all 29 circuits', () => {
    expect(ALL_CIRCUITS).toHaveLength(29);
    for (const c of ALL_CIRCUITS) {
      expect(CIRCUIT_PROFILES.has(c.id), c.id).toBe(true);
      const p = getCircuitProfile(c.id);
      expect(p.bannerPalette.length).toBeGreaterThan(0);
      expect(p.kerbs.primary).not.toBe(p.kerbs.secondary);
    }
  });

  it('grounds every barrier retaining skirt below real terrain relief on all 29 circuits', () => {
    for (const c of ALL_CIRCUITS) {
      const track = c.createTrack();
      const terrainHeight = loadTerrainHeightFn(c.id, c.landscape.bounds);
      const plan = planCircuitBarriers(track, {
        venueId: c.id,
        terrainHeight,
        brakingPoints: c.landscape.brakingPoints,
      });

      for (const sidePlan of plan.sides) {
        let nonOpen = 0;
        for (const st of sidePlan.stations) {
          if (st.open) continue;
          nonOpen++;
          if (st.isOverhangViaduct || st.insideOpposingRoad) continue;
          expect(st.skirtBottomY, `${c.id} s=${st.s.toFixed(1)}`).toBeLessThanOrEqual(st.terrainY - 1.0);
          expect(st.skirtBottomY, `${c.id} s=${st.s.toFixed(1)}`).toBeLessThanOrEqual(st.y - 1.4);
        }
        expect(nonOpen).toBeGreaterThan(100);
        expect(sidePlan.runs.length).toBeGreaterThan(0);
      }
    }
  });

  it('uses authentic multi-system guardings and debris catch fencing on Marina Bay street circuit', () => {
    const marina = DISTRICT_CIRCUITS.find(c => c.id === 'district-12')!;
    const track = marina.createTrack();
    const terrainHeight = loadTerrainHeightFn(marina.id, marina.landscape.bounds);
    const plan = planCircuitBarriers(track, {
      venueId: marina.id,
      terrainHeight,
      brakingPoints: marina.landscape.brakingPoints,
    });

    const systems = new Set(plan.sides.flatMap(sp => sp.stations.filter(s => !s.open).map(s => s.system)));
    expect(systems.has('concrete')).toBe(true);
    expect(systems.has('tecpro')).toBe(true);

    const dummy = new Texture();
    const barriers = buildTrackBarriers(track, dummy, dummy, undefined, {
      venueId: marina.id,
      terrainHeight,
      brakingPoints: marina.landscape.brakingPoints,
    });
    const names = new Set<string>();
    barriers.traverse(obj => {
      if (!(obj instanceof Mesh || obj instanceof InstancedMesh)) return;
      names.add(obj.name);
      const pos = (obj.geometry as BufferGeometry).getAttribute('position');
      expect(pos.array.every(Number.isFinite)).toBe(true);
      if (obj instanceof InstancedMesh) {
        expect(obj.boundingSphere, `${obj.name} boundingSphere`).not.toBeNull();
        expect(obj.boundingSphere!.radius, `${obj.name} radius`).toBeGreaterThan(20);
      }
    });
    expect(names.has('Barrier · tecpro')).toBe(true);
    expect(names.has('Debris barrier concrete')).toBe(true);
    expect(names.has('FIA debris catch fencing')).toBe(true);
    expect(names.has('FIA debris catch fencing (windowed)')).toBe(true);
    expect(names.has('Catch fence stanchions')).toBe(true);
    expect(names.has('Catch fence top rail')).toBe(true);
    expect(names.has('Catch fence window frames')).toBe(true);
    expect(names.has('Catch fence turnbuckles')).toBe(true);

    const env = buildCircuitEnvironment(track, marina.landscape, terrainHeight);
    const envNames = new Set<string>();
    env.traverse(obj => {
      if (obj.name) envNames.add(obj.name);
      if (obj instanceof InstancedMesh) {
        expect(obj.boundingSphere, `${obj.name} boundingSphere`).not.toBeNull();
        expect(obj.boundingSphere!.radius, `${obj.name} radius`).toBeGreaterThan(20);
      }
    });
    expect(envNames.has('Overhead sponsor gantries')).toBe(true);
    expect(envNames.has('Bridge supports and decks')).toBe(true);
    expect(envNames.has('Bridge walkway glazing')).toBe(true);
    expect(envNames.has('Streetlamp poles')).toBe(true);
  });

  it('uses tyre walls on permanent Grand Prix circuits and grounds embankments cleanly', () => {
    for (const id of ['red-bull-ring', 'district-05', 'district-07', 'district-09']) {
      const c = ALL_CIRCUITS.find(entry => entry.id === id)!;
      const track = c.createTrack();
      const terrainHeight = loadTerrainHeightFn(c.id, c.landscape.bounds);
      const dummy = new Texture();
      const barriers = buildTrackBarriers(track, dummy, dummy, undefined, {
        venueId: c.id,
        terrainHeight,
        brakingPoints: c.landscape.brakingPoints,
      });
      const names = new Set<string>();
      barriers.traverse(obj => {
        if (obj instanceof Mesh || obj instanceof InstancedMesh) {
          names.add(obj.name);
          const pos = (obj.geometry as BufferGeometry).getAttribute('position');
          expect(pos.array.every(Number.isFinite)).toBe(true);
        }
      });
      expect(names.has('Barrier · armco3'), id).toBe(true);
      expect(names.has('Barrier · tyrewall'), id).toBe(true);
      expect(names.has('Tyre wall rubber crowns'), id).toBe(true);
      expect(names.has('Armco steel posts'), id).toBe(true);
    }
  });
});
