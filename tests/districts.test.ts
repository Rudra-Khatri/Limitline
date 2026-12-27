import { readFileSync } from 'node:fs';
import { expect,it } from 'vitest';
import { DISTRICT_CIRCUITS, MAPPED_CIRCUITS } from '../src/track/mappedCircuits';
import { districtModels,districts,detailPairs } from '../src/track/districtAssets';
import { venueSceneryItems } from '../src/track/spaTrackside';
import { buildingNear } from '../src/track/buildingSites';
import { sceneryLayout, venueBuildingSite } from '../src/studio/sceneryLayout';
import catalog from '../scripts/roomCatalog.json';

it('ships all 425 district meshes including matching distance variants',()=>{
  expect(Object.keys(districtModels).length+detailPairs.size).toBe(425);
  for(const [id,model] of Object.entries(districtModels)) {
    for(const suffix of detailPairs.has(id)?['','_LOD1']:['']) {
      const file=readFileSync('public/assets/'+model.file.replace('.glb',suffix+'.glb'));
      expect(file.toString('ascii',0,4)).toBe('glTF');
      expect(file.readUInt32LE(8)).toBe(file.length);
      const gltf=JSON.parse(file.toString('utf8',20,20+file.readUInt32LE(12)));
      expect(gltf.meshes.length).toBe(1);
      expect(gltf.meshes[0].primitives[0].attributes.COLOR_0).toBeDefined();
    }
  }
});

it.each([...DISTRICT_CIRCUITS,...MAPPED_CIRCUITS])('checks $name scenery and timing',circuit=>{
  const track=circuit.createTrack();
  const profile=circuit.landscape;
  const kit=districts[circuit.id];
  const items=venueSceneryItems(track,profile);
  const layout=sceneryLayout(track,items,undefined,[],new Map(),id=>id);
  const assets=items.filter(item=>!layout.blocked.has('venue:'+item.id)).map(item=>item.modules?.asset);
  for(const key of ['Landmark','SectorStand','CornerPost','SectorBeacon','ServiceIsland'])
    expect(assets,key).toContain(kit[key]);
  const timing=catalog.timing[circuit.id];
  expect(Math.abs(track.totalLength-timing.lengthM)).toBeLessThan(10);
  expect(track.sectorSplits).toEqual([timing.s1,timing.s2]);
  for(let team=0;team<10;team++) {
    const p=track.getPitStation(track.getPitBoxDistance(team),track.pitLane.boxOffset)!.position;
    const ground=track.queryGround(p.x,p.z);
    expect(ground.surface).toBe('pitlane');
    expect(ground.barrierPenetrationM).toBe(0);
  }
});

const refs:Record<string,number[][]>=JSON.parse(readFileSync('public/assets/circuits/centreline-reference.json','utf8'));
function normalized(points:number[][]) {
  const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]);
  const minX=Math.min(...xs),minZ=Math.min(...zs);
  const width=Math.max(...xs)-minX,height=Math.max(...zs)-minZ;
  const scale=1/Math.max(width,height);
  return points.map(([x,z])=>[(x-minX-width/2)*scale,(z-minZ-height/2)*scale]);
}

it.each(DISTRICT_CIRCUITS)('keeps $shortName aligned with the geographic reference',circuit=>{
  const track=circuit.createTrack();
  const reference=normalized(refs[circuit.id]);
  const route=normalized(track.samples.map(({pos})=>[pos.x,pos.z]));
  // Compare the source vertices to the spline after one uniform scale
  // and translation. Mirroring, rotation and axis stretching are forbidden.
  let worst=0;
  for(const [x,z] of reference) {
    let best=Infinity;
    for(const [u,v] of route) best=Math.min(best,(x-u)**2+(z-v)**2);
    worst=Math.max(worst,Math.sqrt(best));
  }
  expect(worst).toBeLessThan(0.014);
  const area=(path:number[][])=>path.reduce((sum,[x,z],i)=>{
    const [u,v]=path[(i+1)%path.length];
    return sum+x*v-z*u;
  },0);
  expect(Math.sign(area(route))).toBe(Math.sign(area(reference))*(circuit.id==='district-12'?-1:1));
});

it('keeps the Suzuka underpass and overpass separate in physics',()=>{
  const track=DISTRICT_CIRCUITS.find(c=>c.id==='district-05')!.createTrack();
  const lower=track.getInterpolatedAtS(2322).pos;
  const upper=track.getInterpolatedAtS(4695).pos;
  expect(Math.hypot(lower.x-upper.x,lower.z-upper.z)).toBeLessThan(5);
  expect(upper.y-lower.y).toBeGreaterThan(8);
  for(const p of [lower,upper]) {
    const ground=track.queryGround(p.x,p.z,undefined,0,p.y);
    expect(Math.abs(ground.groundY-p.y)).toBeLessThan(0.2);
  }
});

it('keeps Monaco trackside structures clear of the wall above the harbour chicane', () => {
  const circuit = DISTRICT_CIRCUITS.find(c => c.id === 'district-04')!;
  const track = circuit.createTrack();
  const sites = venueSceneryItems(track, circuit.landscape)
    .filter(item => item.modules && !item.modules.board)
    .map(item => venueBuildingSite(item)!);
  expect(sites.length).toBeGreaterThan(0);
  for (const { s, pos, right, rightBarrier } of track.samples) {
    if (s < 450 || s > 700) continue;
    for (const offset of [2.85, 4, 5.25, 10, 16]) {
      const x = pos.x + right.x * (rightBarrier + offset);
      const z = pos.z + right.z * (rightBarrier + offset);
      expect(sites.find(site => buildingNear(site, x, z, 0))).toBeUndefined();
    }
  }
});
