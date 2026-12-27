import { Group, type Mesh, Texture } from 'three';
import { describe, expect, it } from 'vitest';
import { createFoliagePlacement, type FoliageSite } from '../src/track/foliagePlacement';
import { buildRacingLine } from '../src/track/racingLine';
import { LapTimingSystem } from '../src/track/lapTiming';
import { createValdoroCircuit } from '../src/track/valdoroCircuit';
import { buildValleyTerrain } from '../src/track/valleyTerrain';
import { VALLEY_LAKE } from '../src/track/valleyLake';

describe('Valdoro Circuit & Lap Timing', () => {
  it('interpolates both timing lines and ignores a reverse recrossing', () => {
    const track = createValdoroCircuit();
    const timing = new LapTimingSystem(track);
    const L = track.totalLength;
    const tick = (time: number, s: number) =>
      timing.update(time, s, 0, false, [s > L / 2 ? s - L : s, 0, 0], [0, 0, 0, 1], 0, 50, 'soft');
    timing.reset(L - 10, 0, true);
    tick(0, L - 10);
    expect(tick(0.4, 10).currentLapTimeMs).toBeCloseTo(200);
    tick(1, L - 8);
    expect(timing.progress.distance).toBeCloseTo(-8);
    expect(tick(2, 8).currentLapTimeMs).toBeCloseTo(1800);
    for (let step = 1; step < 10; step++) tick(step * 10, step * L / 10);
    tick(100, L - 15);
    const result = tick(100.4, 5);
    const lap = result.lastLap!;
    expect(result.currentLap).toBe(2);
    expect(result.currentLapTimeMs).toBeCloseTo(100);
    expect(lap.lapTimeMs).toBeCloseTo(100100);
    expect(lap.sector1Ms + lap.sector2Ms + lap.sector3Ms).toBeCloseTo(lap.lapTimeMs);
    expect(lap.ghost?.[0].pos[0]).toBeCloseTo(0);
    expect(lap.ghost?.at(-1)?.pos[0]).toBeCloseTo(0);
    tick(101, L - 2);
    expect(tick(102, 8).completedLaps).toHaveLength(1);
  });

  it('discards a recovered lap as a best and starts the next attempt cleanly', () => {
    const track = createValdoroCircuit();
    const timing = new LapTimingSystem(track);
    const tick = (i: number) => timing.update(i * 10, i % 10 * track.totalLength / 10,
      0, false, [0, 0, 0], [0, 0, 0, 1], 0, 50, 'soft');
    for (let i = 0; i < 5; i++) tick(i);
    timing.invalidate('Car reset');
    for (let i = 5; i < 10; i++) tick(i);
    const state = tick(10);
    expect(state.lastLap).toMatchObject({ valid: false, ghost: undefined });
    expect(state.bestLap).toBeNull();
    expect(state.lapValid).toBe(true);
    for (let i = 11; i < 20; i++) tick(i);
    expect(tick(20).bestLap?.lapNumber).toBe(2);
  });

  it('builds a closed ~5 km spline with valid elevation, sectors, and ground queries', () => {
    const track = createValdoroCircuit();
    expect(track.totalLength).toBeGreaterThan(4200);
    expect(track.totalLength).toBeLessThan(6200);

    // Closed loop continuity
    const first = track.samples[0];
    const last = track.samples[track.samples.length - 1];
    const gap = Math.hypot(first.pos.x - last.pos.x, first.pos.y - last.pos.y, first.pos.z - last.pos.z);
    expect(gap).toBeLessThan(5.0);

    // Centerline query reports asphalt/rubbered and onTrack = true
    const mid = track.getSampleAtS(track.totalLength * 0.25);
    const q = track.queryGround(mid.pos.x, mid.pos.z, mid.s);
    expect(q.onTrack).toBe(true);
    expect(Math.abs(q.trackOffset)).toBeLessThan(0.5);
    expect(['asphalt', 'rubbered']).toContain(q.surface);

    // Far lateral offset hits barrier penetration
    const edgeX = mid.pos.x + mid.right.x * 60;
    const edgeZ = mid.pos.z + mid.right.z * 60;
    const offQ = track.queryGround(edgeX, edgeZ, mid.s);
    expect(offQ.onTrack).toBe(false);
    expect(offQ.barrierPenetrationM).toBeGreaterThan(0);
  });

  it('joins terrain tiles and keeps the road and lake clear of foliage', () => {
    const track = createValdoroCircuit();
    const terrain = buildValleyTerrain(track, new Texture());
    const vertices = new Map<string, number[]>();
    let sharedVertices = 0;
    let maxHeightError = 0;
    let greenLowlandVertices = 0;
    let mountainVertices = 0;
    let greenMountainVertices = 0;
    let exposedMountainVertices = 0;
    for (const tile of terrain.group.children as Mesh[]) {
      const positions = tile.geometry.getAttribute('position');
      const normals = tile.geometry.getAttribute('normal');
      const groundCover = tile.geometry.getAttribute('groundCover');
      for (let i = 0; i < positions.count; i++) {
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);
        const key = `${x},${z}`;
        const cover = groundCover.getX(i);
        const surface = [y, normals.getX(i), normals.getY(i), normals.getZ(i), cover, groundCover.getY(i)];
        if (y < 60 && cover > 0.65) greenLowlandVertices++;
        if (y > 160) {
          mountainVertices++;
          if (cover > 0.65) greenMountainVertices++;
          if (cover < 0.25 && normals.getY(i) < 0.6) exposedMountainVertices++;
        }
        const neighbor = vertices.get(key);
        if (neighbor) {
          expect(surface).toEqual(neighbor);
          sharedVertices++;
        }
        vertices.set(key, surface);
        maxHeightError = Math.max(maxHeightError, Math.abs(terrain.heightAt(x, z) - y));
      }
    }
    expect(sharedVertices).toBeGreaterThan(0);
    expect(maxHeightError).toBeLessThan(0.001);
    expect(greenLowlandVertices).toBeGreaterThan(1_000);
    expect(greenMountainVertices / mountainVertices).toBeGreaterThan(0.6);
    expect(exposedMountainVertices).toBeGreaterThan(0);

    const sampleFoliage = createFoliagePlacement(track, terrain, new Group());
    const site: FoliageSite = { height: 0, grass: 0, moss: 0, slopeX: 0, slopeZ: 0, verge: false };
    let minimumRoadClearance = Infinity;
    let grassOnRoad = 0;
    let grassyVergeSamples = 0;
    for (const sample of track.samples) {
      grassOnRoad += Number(sampleFoliage(sample.pos.x, sample.pos.z, site));
      const vergeOffset = -sample.halfWidth - 5;
      const vergeX = sample.pos.x + sample.right.x * vergeOffset;
      const vergeZ = sample.pos.z + sample.right.z * vergeOffset;
      if (sampleFoliage(vergeX, vergeZ, site) && site.verge) grassyVergeSamples++;
      for (const side of [-1, 0, 1]) {
        const offset = side * sample.halfWidth;
        const roadY = sample.pos.y + offset * Math.sin(sample.bankingRad) + 0.02;
        const terrainY = terrain.heightAt(sample.pos.x + offset * sample.right.x, sample.pos.z + offset * sample.right.z);
        minimumRoadClearance = Math.min(minimumRoadClearance, roadY - terrainY);
      }
    }
    expect(minimumRoadClearance).toBeGreaterThan(0);
    expect(grassOnRoad).toBe(0);
    expect(grassyVergeSamples).toBeGreaterThan(100);
    expect(sampleFoliage(VALLEY_LAKE.x, VALLEY_LAKE.z, site)).toBe(false);
  });

  it('blends the same corner from red through amber to green as the driver slows', () => {
    const track = createValdoroCircuit();
    const { mesh, update } = buildRacingLine(track);
    const apex = track.getSampleAtS(1160);
    const driverS = apex.s - 12;
    const colors = mesh.geometry.getAttribute('color');
    const vertex = track.samples.indexOf(apex) * 4;
    const colorAtApex = () => [colors.getX(vertex), colors.getY(vertex), colors.getZ(vertex)];

    update(driverS, apex.targetSpeedMs + 20, 0, 0);
    const red = colorAtApex();
    expect(red[0]).toBeGreaterThan(red[1] * 5);

    update(driverS, apex.targetSpeedMs + 2.5, 0, 0);
    const amber = colorAtApex();
    expect(amber[1]).toBeGreaterThan(red[1]);
    expect(amber[0]).toBeGreaterThan(amber[1]);

    update(driverS, apex.targetSpeedMs - 5, 0, 1 / 60);
    const transition = colorAtApex();
    expect(transition[0]).toBeGreaterThan(transition[1]);

    for (let frame = 0; frame < 30; frame++) update(driverS, apex.targetSpeedMs - 5, 0, 1 / 60);
    const green = colorAtApex();
    expect(green[1]).toBeGreaterThan(green[0] * 5);
  });

  it('tracks sectors, invalidates track limits cuts, and records valid completed laps', () => {
    const track = createValdoroCircuit();
    const timing = new LapTimingSystem(track);
    const L = track.totalLength;

    let completedCount = 0;
    timing.onLapCompleted = () => {
      completedCount++;
    };

    // Simulate driving a clean 82-second lap
    const steps = 160;
    let state;
    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const s = (frac * L) % L;
      const t = frac * 82;
      const smp = track.getSampleAtS(s);
      state = timing.update(
        t,
        s,
        0.5,
        false,
        [smp.pos.x, smp.pos.y, smp.pos.z],
        [0, 0, 0, 1],
        0,
        62,
        'soft'
      );
    }

    // Cross S/F line
    const sf = track.getSampleAtS(5);
    state = timing.update(82.1, 5, 0.5, false, [sf.pos.x, sf.pos.y, sf.pos.z], [0, 0, 0, 1], 0, 75, 'soft');

    expect(completedCount).toBe(1);
    expect(state.currentLap).toBe(2);
    expect(state.bestLap).not.toBeNull();
    expect(state.bestLap!.valid).toBe(true);
    expect(state.bestLap!.lapTimeMs).toBeGreaterThan(80000);

    // Exceed track limits in lap 2 -> invalidates lap
    const offState = timing.update(85, 200, 12.0, true, [0, 0, 0], [0, 0, 0, 1], 0, 40, 'soft');
    expect(offState.lapValid).toBe(false);
    expect(offState.invalidationReason).toContain('Track Limits');
  });

  it('does not invalidate an out-lap while driving inside the pit lane past Start/Finish', () => {
    const track = createValdoroCircuit();
    const timing = new LapTimingSystem(track);
    const L = track.totalLength;
    // Complete warmup crossing S/F
    timing.update(1, L - 5, 0, false, [0, 0, 0], [0, 0, 0, 1], 0, 50, 'soft');
    timing.update(1.5, 5, 0, false, [0, 0, 0], [0, 0, 0, 1], 0, 50, 'soft');
    // Pit exit merge continues past S/F with large centerline offset while in pit lane
    const pitOut = timing.update(5, 180, -14.0, false, [0, 0, 0], [0, 0, 0, 1], 0, 22, 'soft', true);
    expect(pitOut.lapValid).toBe(true);
    expect(pitOut.invalidationReason).toBeNull();
  });
});
