import { exportRoadCsv, importRoadCsv } from '../src/studio/survey';
import { expect, it } from 'vitest';
import { Mesh } from 'three';
import { buildStudioTrack, createProject, createVenueProject, trackIssue } from '../src/studio/project';
import { CIRCUIT_CATALOG } from '../src/track/mappedCircuits';
import { buildKerbGravel } from '../src/track/editedKerbMesh';
import { exportTrackJson, importTrackJson } from '../src/studio/trackJson';
import { roadPosition, snapToRoad } from '../src/studio/snapping';
import { defaultPitControls, pitHandle } from '../src/studio/pitRoute';
import { parallelPitDefaults } from '../src/studio/pitLane';
import { buildCustomLines } from '../src/track/trackLines';
import { forestDefaults } from '../src/track/forest';
import { SurfaceEvolution } from '../src/track/surfaceEvolution';
import type { VehicleTelemetry } from '../src/core/types';

it.each(CIRCUIT_CATALOG)('opens $shortName from the racing catalogue with the same scale and pits', venue => {
  const project = createVenueProject(venue.id);
  const track = buildStudioTrack(project);
  const race = venue.createTrack();
  expect(trackIssue(project,track)).toBeUndefined();
  expect(track.totalLength).toBe(race.totalLength);
  expect(track.kerbWidth).toBe(race.kerbWidth);
  expect(track.pitLane.path).toEqual(race.pitLane.path);
  expect(track.samples.map(s=>s.width)).toEqual(race.samples.map(s=>s.width));
  expect(importTrackJson(exportTrackJson(project,track)).source).toBe(venue.id);
});

it('preserves off-grid pit joins anywhere on a lap, manual tangents and ground settings', () => {
  const project = createProject('oval');
  const road = buildStudioTrack(project);
  for (const join of ['entry','exit'] as const) {
    const at = road.totalLength*(join==='entry' ? 0.22 : 0.78)+0.137;
    const point = roadPosition(road,at,1.257);
    const snapped = snapToRoad(road,point,'auto',5,25,join)!.position;
    expect(Math.hypot(point.x-snapped.x,point.z-snapped.z)).toBeLessThan(0.08);
  }
  project.pit = parallelPitDefaults(road);
  project.forest = {...forestDefaults};
  for (const p of project.points) {
    p.pavedLeft = 5;
    p.gravelLeft = true;
    p.runoffLeft = 70;
  }
  const base = buildStudioTrack(project);
  const controls = defaultPitControls(base.pitLane.path!);
  const handle = pitHandle(base.pitLane.path!,controls[1],10);
  controls[1].tangent = handle.tangent({x:handle.tip.x+0.4,z:handle.tip.z});
  project.pit.points = controls;
  const track = buildStudioTrack(project);
  expect(track.pitLane.path).not.toEqual(base.pitLane.path);
  const copy = importTrackJson(exportTrackJson(project,track));
  expect(copy.forest).toEqual(project.forest);
  expect(copy.points[0].runoffLeft).toBe(70);
  expect(copy.points[0].pavedLeft).toBe(5);
  expect(buildStudioTrack(copy).pitLane.path).toEqual(track.pitLane.path);
});

it('puts the 2.5 m gravel strips immediately outside the two Spielberg exit kerbs', () => {
  const track = buildStudioTrack(createVenueProject('red-bull-ring'));
  const strips = track.kerbZones.filter(k=>k.gravelWidth === 2.5);
  expect(strips).toHaveLength(2);
  expect(buildKerbGravel(track)?.geometry.index?.count).toBeGreaterThan(0);
  for (const k of strips) {
    const s = (k.startS+k.endS)/2;
    const surface = (d:number) => {
      const p = roadPosition(track,s,-track.getInterpolatedAtS(s).sample.halfWidth-track.kerbWidth-d);
      return track.queryGround(p.x,p.z,s).surface;
    };
    expect(surface(-0.25)).toBe('kerb');
    expect(surface(0.1)).toBe('gravel');
    expect(surface(2.4)).toBe('gravel');
    expect(surface(2.6)).not.toBe('gravel');
  }
});

it('keeps the physical kerb on the painted side of the edge and varies rib contact along a stripe', () => {
  const p = createProject();
  p.kerbs = [{id:'k',side:'right',width:1.5,offset:-1,profile:'bevel',stripe:2,paint:'red',start:0,span:0.08}];
  const t = buildStudioTrack(p);
  const at = (s:number) => {
    const point = roadPosition(t,s,5.75);
    return t.queryGround(point.x,point.z,s);
  };
  expect(at(10).surface).toBe('kerb');
  expect(at(10.5).kerbBumpM-at(10).kerbBumpM).toBeGreaterThan(0.008);
});

it('closes a double stripe with identical vertices on both sides of a sharp seam', () => {
  const t = buildStudioTrack(createProject());
  const lines = buildCustomLines(t,[{id:'a',color:'white',width:0.18,closed:true,followTrack:false,
    kind:'double',points:[{x:0,z:0},{x:10,z:0},{x:10,z:6},{x:0,z:6}]}]);
  const positions = (lines.children[0] as Mesh).geometry.getAttribute('position');
  const key = (i:number) => [positions.getX(i),positions.getY(i),positions.getZ(i)].join();
  for (const start of [0,positions.count/2]) {
    const first = Array.from({length:6},(_,i)=>key(start+i));
    const last = Array.from({length:6},(_,i)=>key(start+positions.count/2-6+i));
    expect(new Set(first.filter(v=>last.includes(v))).size).toBe(2);
  }
});

it('builds up rubber on driven patches, washes it down and resets it between sessions', () => {
  const surface = new SurfaceEvolution(1200);
  const wheels = Array.from({length:4},()=>({surface:'asphalt',grounded:true})) as VehicleTelemetry['wheels'];
  const car = {wheels,trackS:60,trackOffset:2,speedMs:40};
  for (let i=0;i<160;i++) surface.pass(car,12,1/240,0);
  const dry = surface.grip(60,2.81,12,0);
  expect(dry).toBeGreaterThan(0.2);
  expect(surface.grip(60,-3,12,0)).toBe(0);
  expect(surface.upload(0)).toBe(true);
  expect(surface.pixels.some(Boolean)).toBe(true);
  for (let i=0;i<160;i++) surface.pass(car,12,1/240,1);
  expect(surface.grip(60,2.81,12,0)).toBeLessThan(dry);
  surface.reset();
  expect(surface.grip(60,2.81,12,0)).toBe(0);
});

it('round trips measured road stations without scaling, rounding or dropping material choices', () => {
  const source = createProject('oval');
  Object.assign(source.points[0], {y:0.28, width:13.214, pavedRight:4.56, gravelLeft:false, gravelRight:true});
  const csv = exportRoadCsv(source);
  const imported = importRoadCsv(csv, 'Survey.csv');
  expect(imported.points).toEqual(source.points);
  expect(imported.name).toBe('Survey');
  expect(() => importRoadCsv(csv.replace('13.214','34'), 'wide.csv')).toThrow(/width/);
  expect(() => importRoadCsv(csv.replace('13.214',''), 'blank.csv')).toThrow(/width/);
  expect(() => importRoadCsv(csv.replace('x,y,z','z,y,x'), 'wrong.csv')).toThrow(/x,y,z/);
});
