import { describe, expect, it } from 'vitest';
import { ConeGeometry, Group, InstancedMesh, Mesh, MeshStandardMaterial, Texture } from 'three';
import { buildParametricPit, parallelPitDefaults } from '../src/studio/pitLane';
import { buildStudioTrack, createProject, createVenueProject, trackIssue } from '../src/studio/project';
import { exportBuiltTrackJson, exportTrackJson, exportTrackPackage, importTrackJson } from '../src/studio/trackJson';
import { editedKerbGeometry } from '../src/track/editedKerbMesh';
import { kerbWidthAt } from '../src/track/kerbs';
import { buildCustomLines, resolveLinePoints, type StudioLine } from '../src/track/trackLines';
import { DISTRICT_CIRCUITS, MAPPED_CIRCUITS } from '../src/track/mappedCircuits';
import { buildPitMergePaint, pitMergeSections } from '../src/track/pitMerges';
import { buildTrackBarriers } from '../src/track/trackBarriers';
import { TRACK_SURFACE_LIFTS, TrackSpline, type TrackControlPoint } from '../src/track/trackSpline';
import { getBarrierPosition, isBarrierOpening } from '../src/track/trackWalls';
import { createValdoroCircuit } from '../src/track/valdoroCircuit';

function assertAllFinite(root: Group, label: string): void {
  const problems: string[] = [];
  root.traverse(obj => {
    if (!(obj instanceof Mesh || obj instanceof InstancedMesh)) return;
    const pos = obj.geometry.getAttribute('position');
    if (pos) {
      const arr = pos.array as Float32Array;
      for (let i = 0; i < arr.length; i++) {
        if (!Number.isFinite(arr[i])) {
          problems.push(`${label} ${obj.name} pos[${i}]=${arr[i]}`);
          break;
        }
      }
    }
    const norm = obj.geometry.getAttribute('normal');
    if (norm) {
      const arr = norm.array as Float32Array;
      for (let i = 0; i < arr.length; i++) {
        if (!Number.isFinite(arr[i])) {
          problems.push(`${label} ${obj.name} norm[${i}]=${arr[i]}`);
          break;
        }
      }
    }
    if (obj.geometry instanceof ConeGeometry) {
      problems.push(`${label} ${obj.name} must not use ConeGeometry`);
    }
  });
  expect(problems).toEqual([]);
}

function countBarrierPitIntersections(track: TrackSpline): number {
  let hits = 0;
  const { samples } = track;
  for (let i = 0; i < samples.length; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % samples.length];
    for (const side of [-1, 1]) {
      const pA = getBarrierPosition(a, side);
      const pB = getBarrierPosition(b, side);
      if (isBarrierOpening(track, side, pA, a.s) || isBarrierOpening(track, side, pB, b.s)) continue;
      for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
        const x = pA.x + (pB.x - pA.x) * frac;
        const y = pA.y + (pB.y - pA.y) * frac;
        const z = pA.z + (pB.z - pA.z) * frac;
        const pit = track.getPitLocation(x, z);
        if (!pit || Math.abs(y - pit.y) > 2.8) continue;
        const laneHalf = track.getPitLaneHalfWidth(pit.s);
        if (pit.distance < laneHalf - 0.05) {
          hits++;
          break;
        }
      }
    }
  }
  return hits;
}

describe('FIA-grade track geometry generator upgrades', () => {
  it('builds seamless parametric pit lanes from (entryT, exitT, lateralOffset, pitWidth) on both sides', () => {
    const project = createProject('oval');
    const road = buildStudioTrack(project);

    // Right-side pit straddling start/finish
    const rightPit = buildParametricPit(road, {
      entryT: 0.84,
      exitT: 0.16,
      lateralOffset: 18.5,
      pitWidth: 9.0,
      speedKmh: 70,
      garageStyle: 'grand-prix',
    });
    expect(rightPit.path?.length).toBeGreaterThan(80);
    expect(rightPit.entryT).toBeCloseTo(0.84, 4);
    expect(rightPit.exitT).toBeCloseTo(0.16, 4);
    expect(rightPit.pitWidth).toBe(9.0);
    expect(rightPit.garageBarrierOffset).toBeGreaterThan(25);
    const rightTrack = new TrackSpline(project.points, [], rightPit, 24, undefined, {}, false, true);
    expect(countBarrierPitIntersections(rightTrack)).toBe(0);
    expect(pitMergeSections(rightTrack).map(r => r[0].zone)).toEqual(['entry', 'exit']);

    // Check smoothstep S-curve transition has zero sudden lateral spikes
    let maxLateralDelta = 0;
    for (let i = 1; i < rightPit.path!.length; i++) {
      const a = rightTrack.queryGround(rightPit.path![i - 1].x, rightPit.path![i - 1].z);
      const b = rightTrack.queryGround(rightPit.path![i].x, rightPit.path![i].z);
      maxLateralDelta = Math.max(maxLateralDelta, Math.abs(b.trackOffset - a.trackOffset));
    }
    expect(maxLateralDelta).toBeLessThan(1.5);

    // Left-side parametric pit lane
    const leftPit = buildParametricPit(road, {
      entryT: 0.84,
      exitT: 0.16,
      lateralOffset: -18.5,
      pitWidth: 8.4,
      speedKmh: 60,
      garageStyle: 'club',
    });
    expect(leftPit.lateralOffset).toBeLessThan(0);
    expect(leftPit.path?.length).toBeGreaterThan(80);
    const leftTrack = new TrackSpline(project.points, [], leftPit, 24, undefined, {}, false, true);
    expect(countBarrierPitIntersections(leftTrack)).toBe(0);
    const leftMerges = pitMergeSections(leftTrack);
    expect(leftMerges.map(r => r[0].zone)).toEqual(['entry', 'exit']);
    expect(leftMerges[0][0].pitSide).toBe(-1);
    const leftGroup = buildPitMergePaint(leftTrack);
    assertAllFinite(leftGroup, 'left-pit-gore');
  });

  it('generates both entry and exit triangle gore islands with beveled kerbs, chevrons, bollard, and attenuator', () => {
    const project = createProject('club');
    project.pit = { ...parallelPitDefaults(buildStudioTrack(project)), width: 9.0, gap: 3.4 };
    const track = buildStudioTrack(project);
    expect(trackIssue(project, track)).toBeUndefined();

    const runs = pitMergeSections(track);
    expect(runs).toHaveLength(2);
    expect(runs[0][0].zone).toBe('entry');
    expect(runs[1][0].zone).toBe('exit');

    const group = buildPitMergePaint(track, false, 'red-bull-ring');
    expect(group.children).toHaveLength(3);
    assertAllFinite(group, 'club-pit-gore');

    const apron = group.getObjectByName('Pit merge asphalt aprons') as Mesh;
    const islands = group.getObjectByName('Pit gore splitter islands') as Group;
    const blend = group.getObjectByName('Pit merge blend lines') as Mesh;
    const pavement = apron.geometry.getAttribute('position');
    expect(pavement.count).toBeGreaterThan(24);
    // Both first and last rows collapse to a single point. The adjoining
    // non-degenerate triangle must still reach that point at each end.
    for (const tip of [runs[0][0].left, runs[1].at(-1)!.left]) {
      let nearest = Infinity;
      for (let i=0; i<pavement.count; i++) {
        nearest = Math.min(nearest, Math.hypot(pavement.getX(i)-tip.x, pavement.getZ(i)-tip.z));
      }
      expect(nearest).toBeLessThan(0.001);
    }
    expect(blend.geometry.getAttribute('position').count).toBeGreaterThan(24);
    expect((blend.material as MeshStandardMaterial).polygonOffset).toBe(true);

    const goreKerbs = islands.getObjectByName('Gore triangle beveled kerbs') as Mesh;
    const chevrons = islands.getObjectByName('Gore triangle chevron markings') as Mesh;
    expect(goreKerbs.geometry.getAttribute('position').count).toBeGreaterThan(60);
    expect(goreKerbs.geometry.getAttribute('color').count).toBe(goreKerbs.geometry.getAttribute('position').count);
    expect((goreKerbs.material as MeshStandardMaterial).side).toBe(2); // THREE.DoubleSide
    expect(chevrons.geometry.getAttribute('position').count).toBeGreaterThan(12);
    expect((chevrons.material as MeshStandardMaterial).polygonOffset).toBe(true);

    const entryBollard = islands.getObjectByName('Pit entry bollard');
    const exitBollard = islands.getObjectByName('Pit exit bollard');
    expect(entryBollard).toBeDefined();
    expect(exitBollard).toBeDefined();
    for (const bollard of [entryBollard!, exitBollard!]) {
      const g = track.queryGround(bollard.position.x, bollard.position.z, undefined, 0);
      expect(Math.abs(g.trackOffset)).toBeGreaterThan(g.trackHalfWidth);
      const pit = track.getPitLocation(bollard.position.x, bollard.position.z);
      if (pit) expect(pit.distance).toBeGreaterThan(track.getPitLaneHalfWidth(pit.s));
    }

    // Switching joinStyle to 'lines' omits interior chevrons while keeping beveled kerbs & blend lines
    project.pit.joinStyle = 'lines';
    const linesTrack = buildStudioTrack(project);
    const linesGroup = buildPitMergePaint(linesTrack);
    expect(linesGroup.getObjectByName('Gore triangle chevron markings')).toBeUndefined();
    expect(linesGroup.getObjectByName('Gore triangle beveled kerbs')).toBeDefined();
    expect(linesGroup.getObjectByName('Pit merge blend lines')).toBeDefined();
  });

  it('builds pre-built circuit gore islands (Valdoro, mapped, and district tracks) with zero NaN vertices', () => {
    const circuits: [string, TrackSpline][] = [
      ['valdoro-gp', createValdoroCircuit()],
      ...MAPPED_CIRCUITS.map(c => [c.id, c.createTrack()] as [string, TrackSpline]),
      ...['district-05', 'district-12', 'district-17', 'district-23'].map(id => {
        const c = DISTRICT_CIRCUITS.find(entry => entry.id === id)!;
        return [id, c.createTrack()] as [string, TrackSpline];
      }),
    ];
    for (const [id, track] of circuits) {
      const runs = pitMergeSections(track);
      expect(runs.length, `${id} merge runs`).toBe(2);
      const group = buildPitMergePaint(track, false, id);
      expect(group.children).toHaveLength(3);
      assertAllFinite(group, id);
      expect(group.getObjectByName('Gore triangle beveled kerbs'), `${id} gore kerbs`).toBeDefined();
      expect(group.getObjectByName('Pit entry bollard'), `${id} entry bollard`).toBeDefined();
      expect(group.getObjectByName('Pit exit bollard'), `${id} exit bollard`).toBeDefined();
    }
  });

  it('builds watertight 3D beveled kerbs flush with the tarmac edge', () => {
    const valdoro = createValdoroCircuit();
    const geom = editedKerbGeometry(valdoro);
    const pos = geom.getAttribute('position');
    const col = geom.getAttribute('color');
    expect(pos.count).toBeGreaterThan(200);
    expect(col.count).toBe(pos.count);
    expect(geom.index!.count).toBeGreaterThan(300);

    // Check cross-section spans below tarmac edge (flush skirt) and above tarmac edge (beveled crown)
    let belowAsphalt = 0;
    let aboveAsphalt = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
      const g = valdoro.queryGround(x, z);
      const dy = y - g.trackSurfaceY;
      if (dy < TRACK_SURFACE_LIFTS.asphalt) belowAsphalt++;
      if (dy > TRACK_SURFACE_LIFTS.asphalt + 0.025) aboveAsphalt++;
    }
    expect(belowAsphalt).toBeGreaterThan(100);
    expect(aboveAsphalt).toBeGreaterThan(100);
  });

  it('keeps runoff-aware barriers pit-safe with zero barrier-to-pit intersections and finite mitered joints', () => {
    const club = createProject('club');
    club.pit = parallelPitDefaults(buildStudioTrack(club));
    const oval = createProject('oval');
    oval.pit = { ...parallelPitDefaults(buildStudioTrack(oval)), width: 9.0, gap: 3.5 };
    const tracks: [string, TrackSpline][] = [
      ['studio-club', buildStudioTrack(club)],
      ['studio-oval', buildStudioTrack(oval)],
      ['valdoro-gp', createValdoroCircuit()],
      ...MAPPED_CIRCUITS.map(c => [c.id, c.createTrack()] as [string, TrackSpline]),
      ...DISTRICT_CIRCUITS.map(c => [c.id, c.createTrack()] as [string, TrackSpline]),
    ];
    const tex = new Texture();
    for (const [id, track] of tracks) {
      expect(countBarrierPitIntersections(track), `${id} barrier-pit hits`).toBe(0);
      const barriers = buildTrackBarriers(track, tex, tex, undefined, { venueId: id });
      assertAllFinite(barriers, `${id}-barriers`);
    }
  });

  it('round-trips community and venue tracks through compact JSON export and import', () => {
    const project = createProject('club');
    project.name = 'Apex Valley GP';
    project.roadWidth = 14;
    project.finish = 'race';
    project.points[2].bankingDeg = 6.5;
    project.points[2].runoffLeft = 18;
    project.points[2].gravelLeft = true;
    project.pit = { ...parallelPitDefaults(buildStudioTrack(project)), width: 9.2, gap: 3.5, speedKmh: 75, garageStyle: 'grand-prix' };
    project.kerbs = [
      { id: 'k1', start: 0.15, span: 0.06, side: 'right', width: 1.8, profile: 'bevel', paint: 'red', stripe: 2.0 },
      { id: 'k2', start: 0.98, span: 0.05, side: 'left', width: 2.2, profile: 'raised', paint: 'blue', stripe: 1.6 },
    ];
    const originalTrack = buildStudioTrack(project);
    const json = exportTrackJson(project, originalTrack);
    expect(json.length).toBeLessThan(3200);

    const pkg = exportTrackPackage(project, originalTrack);
    expect(pkg.format).toBe('limitline-track');
    expect(pkg.version).toBe(2);
    expect(pkg.kerbs).toHaveLength(2);
    expect(pkg.pit?.entryT).toBeGreaterThan(0.5);
    expect(pkg.pit?.exitT).toBeLessThan(0.5);
    expect(pkg.pit?.pitWidth).toBeCloseTo(9.2, 2);

    const imported = importTrackJson(json);
    expect(imported.name).toBe('Apex Valley GP');
    expect(imported.points).toHaveLength(project.points.length);
    expect(imported.points[2].bankingDeg).toBeCloseTo(6.5, 2);
    expect(imported.points[2].runoffLeft).toBeCloseTo(18, 2);
    expect(imported.points[2].gravelLeft).toBe(true);
    expect(imported.kerbs).toHaveLength(2);
    expect(imported.kerbs![1].profile).toBe('raised');
    expect(imported.kerbs![1].paint).toBe('blue');
    expect(imported.pit?.speedKmh).toBe(75);
    expect(imported.pit?.garageStyle).toBe('grand-prix');
    const rebuilt = buildStudioTrack(imported);
    expect(rebuilt.totalLength).toBeCloseTo(originalTrack.totalLength, 1);
    expect(rebuilt.pitLane.entryS).toBeCloseTo(originalTrack.pitLane.entryS, 0);
    expect(rebuilt.pitLane.exitS).toBeCloseTo(originalTrack.pitLane.exitS, 0);
    expect(trackIssue(imported, rebuilt)).toBeUndefined();

    // Venue copy export / import round-trip
    const rbr = createVenueProject('red-bull-ring');
    const rbrTrack = buildStudioTrack(rbr);
    const rbrJson = exportTrackJson(rbr, rbrTrack);
    const rbrImported = importTrackJson(rbrJson);
    expect(rbrImported.source).toBe('red-bull-ring');
    expect(buildStudioTrack(rbrImported).pitLane.path).toEqual(rbrTrack.pitLane.path);

    // Pre-built helper export
    const samplePts: TrackControlPoint[] = project.points;
    expect(JSON.parse(exportBuiltTrackJson('Valdoro Copy', samplePts, originalTrack)).format).toBe('limitline-track');

    // Validation errors for malformed payloads
    expect(() => importTrackJson('{bad')).toThrow(/parse/i);
    expect(() => importTrackJson(JSON.stringify({ format: 'wrong', version: 1, points: [] }))).toThrow(/format/i);
    expect(() => importTrackJson(JSON.stringify({ format: 'limitline-track', version: 1, points: [{ x: 0, z: 0 }] }))).toThrow(/between/i);
    expect(() => importTrackJson(JSON.stringify({
      format: 'limitline-track', version: 1,
      points: [{ x: 0, z: 0 }, { x: 50, z: 0 }, { x: 50, z: 50 }, { x: 0, z: 50 }],
      pit: { entryT: 0.8, exitT: 0.2, lateralOffset: null, pitWidth: 8 },
    }))).toThrow(/pit/i);
  });

  it('snaps gore islands to exact gap=0 apex tips and supports shapeable kerbs and custom paint lines', () => {
    const project = createProject('club');
    project.pit = { ...parallelPitDefaults(buildStudioTrack(project)), width: 9.0, gap: 3.4 };
    project.kerbs = [{
      id: 'arch-1',
      start: 0.12,
      span: 0.08,
      side: 'right',
      width: 2.2,
      startWidth: 0.4,
      endWidth: 0.4,
      offset: 0.15,
      heightScale: 1.3,
      shape: 'arch',
      profile: 'bevel',
      paint: 'red',
      stripe: 2.0,
    }];
    const baseTrack = buildStudioTrack(project);
    const p0 = baseTrack.getInterpolatedAtS(40);
    const p1 = baseTrack.getInterpolatedAtS(110);
    const e0 = { x: p0.pos.x + p0.right.x * p0.sample.halfWidth, z: p0.pos.z + p0.right.z * p0.sample.halfWidth };
    const e1 = { x: p1.pos.x + p1.right.x * p1.sample.halfWidth, z: p1.pos.z + p1.right.z * p1.sample.halfWidth };
    const lines: StudioLine[] = [
      { id: 'l1', kind: 'solid', color: 'white', width: 0.2, points: [e0, e1], followTrack: true },
      { id: 'l2', kind: 'dashed', color: 'yellow', width: 0.18, dash: 3.0, points: [e0, e1], followTrack: true },
      {
        id: 'l3', kind: 'chevron', color: 'white', width: 0.42, dash: 1.5, closed: true,
        points: [
          { x: e0.x, z: e0.z },
          { x: e0.x + 4, z: e0.z - 8 },
          { x: e0.x + 0.5, z: e0.z - 10 },
        ],
      },
    ];
    project.lines = lines;

    // Exact gap=0 apex tips eliminate the grass sliver at both entry and exit
    const merges = pitMergeSections(baseTrack);
    expect(merges).toHaveLength(2);
    expect(merges[0][0].gap).toBe(0);
    expect(merges[1].at(-1)!.gap).toBe(0);

    // Shapeable kerb arch width peaks at midpoint & tapers smoothly at ends
    expect(kerbWidthAt(project.kerbs[0], 0)).toBeCloseTo(0.4, 2);
    expect(kerbWidthAt(project.kerbs[0], 0.5)).toBeCloseTo(2.2, 2);
    expect(kerbWidthAt(project.kerbs[0], 1)).toBeCloseTo(0.4, 2);
    const kerbGeom = editedKerbGeometry(baseTrack);
    expect(kerbGeom.getAttribute('position').count).toBeGreaterThan(100);

    // Spline-assisted line expands cleanly to follow curve & renders finite meshes
    expect(resolveLinePoints(baseTrack, lines[0]).length).toBeGreaterThan(20);
    const customMesh = buildCustomLines(baseTrack, lines, false);
    expect(customMesh.children.length).toBe(2); // white + yellow buckets
    assertAllFinite(customMesh, 'custom-lines');

    // JSON round-trip preserves shapeable kerb fields AND custom paint lines
    const json = exportTrackJson(project, baseTrack);
    const imported = importTrackJson(json);
    expect(imported.kerbs![0].shape).toBe('arch');
    expect(imported.kerbs![0].startWidth).toBeCloseTo(0.4, 2);
    expect(imported.kerbs![0].offset).toBeCloseTo(0.15, 2);
    expect(imported.kerbs![0].heightScale).toBeCloseTo(1.3, 2);
    expect(imported.lines).toHaveLength(3);
    expect(imported.lines![2].kind).toBe('chevron');
  });
});

it('preserves a left pit away from the finish, geometry and scenery in V2', () => {
  const project = createProject('oval');
  project.pit = {...parallelPitDefaults(buildStudioTrack(project)), entryT:0.39, exitT:0.61,
    lateralOffset:-18, pitWidth:8, joinStyle:'chevrons'};
  project.kerbs = [{id:'k1',start:0.123456,span:0.06,side:'right',width:1.9,profile:'raised',paint:'red',stripe:2}];
  project.props = [{id:'tower',assetId:'building',x:12,z:50,lift:0,yaw:0,height:18,detail:100}];
  project.grass = {automatic:false,cells:{'1,-3':5120}};
  project.venueScenery = {stand:null};
  const original = buildStudioTrack(project);
  const copy = importTrackJson(exportTrackJson(project,original));
  const road = buildStudioTrack(copy);
  expect(trackIssue(copy,road)).toBeUndefined();
  expect(copy).toMatchObject({...project,id:copy.id});
  expect(road.samples).toEqual(original.samples);
  expect(road.pitLane).toEqual(original.pitLane);
  expect(road.kerbZones).toEqual(original.kerbZones);
  expect(road.pitSide).toBe(-1);
  expect(road.inPitWall(0)).toBe(false);
  const group = buildPitMergePaint(road);
  group.add(new Mesh(editedKerbGeometry(road)));
  assertAllFinite(group,'left pit');
  const triangles = (group.getObjectByName('Gore triangle beveled kerbs') as Mesh).geometry.getAttribute('position');
  let contacts = 0;
  for (let i=0; i<triangles.count; i+=3) {
    const x = (triangles.getX(i)+triangles.getX(i+1)+triangles.getX(i+2))/3;
    const z = (triangles.getZ(i)+triangles.getZ(i+1)+triangles.getZ(i+2))/3;
    const y = (triangles.getY(i)+triangles.getY(i+1)+triangles.getY(i+2))/3;
    const ground = road.queryGround(x,z);
    if (ground.surface === 'kerb' && Math.abs(ground.groundY-y)<0.001) contacts++;
  }
  expect(contacts).toBeGreaterThan(10);
  const entry = road.getPitStation(20)!.position;
  expect(road.queryGround(entry.x,entry.z).pitEntry).toBe(true);
  const zone = road.kerbZones[0];
  const lift = (s: number) => {
    const {pos,right,sample} = road.getInterpolatedAtS(s);
    const offset = sample.halfWidth + 1.4;
    const contact = road.queryGround(pos.x+right.x*offset,pos.z+right.z*offset,s);
    expect(contact.surface).toBe('kerb');
    return contact.groundY-contact.trackSurfaceY;
  };
  expect(lift(zone.startS+0.12)).toBeLessThan(lift(zone.startS+2)*0.6);
});

it('reads V1 safely and rejects invalid exports and oversized lines', () => {
  const p = createProject('club');
  const line = {id:'bad"id',points:[{x:1,z:2},{x:3,z:4}]};
  const file = {format:'limitline-track',version:1,points:p.points,lines:[line]};
  expect(importTrackJson(JSON.stringify(file)).lines![0].id).not.toContain('"');
  line.points = Array(513).fill({x:0,z:0});
  expect(() => importTrackJson(JSON.stringify(file))).toThrow(/512/);
  expect(() => exportTrackJson(createProject('blank'))).toThrow(/four/);
});
