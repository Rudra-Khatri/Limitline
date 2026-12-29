import { worldVenues } from '../src/track/worldCircuits';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Box3, Group, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { addBoardCollision, circuitCatalog, corridorBlocker, foundation, stands } from '../src/track/circuitAssets';
import { MAPPED_CIRCUITS } from '../src/track/mappedCircuits';
import { venueSceneryItems } from '../src/track/spaTrackside';
import { buildingSite, buildingsOverlap, rectangleOutline } from '../src/track/buildingSites';
import { venueBuildingSite } from '../src/studio/sceneryLayout';
import { planSceneryRow } from '../src/studio/sceneryRows';
import { buildStudioTrack, createProject } from '../src/studio/project';

describe('Circuit architecture',()=>{
  it.each(MAPPED_CIRCUITS)('fits $shortName with the matching supplied seating modules and boards',({id,landscape,createTrack})=>{
    const track=createTrack();
    const modules=venueSceneryItems(track,landscape).filter(i=>i.modules);
    const seating=modules.filter(i=>!i.modules?.board && !i.id.startsWith('kit-'));
    expect(seating.length).toBeGreaterThan(0);
    for (const item of seating) expect(item.modules?.asset).toBe(stands[id].name);
    expect(modules.some(i=>i.id==='kit-landmark')).toBe(true);
    if (id !== 'buddh') expect(modules.some(i=>i.modules?.asset === worldVenues[id])).toBe(true);
    expect(modules.filter(i=>i.id.startsWith('kit-')).length).toBeGreaterThan(35);
    for (const item of modules) {
      if (item.modules?.board) {
        for (const p of venueBuildingSite(item)!.outline) {
          const g=track.queryGround(p.x,p.z);
          expect(g.barrierPenetrationM).toBeLessThanOrEqual(0.85);
          expect(Math.abs(g.trackOffset)).toBeGreaterThan(g.trackHalfWidth+1.8);
        }
      }
      expect(corridorBlocker(track,venueBuildingSite(item)!,item.modules?.board)).toBeUndefined();
      if (item.id.startsWith("kit-")) continue;
      const s=track.queryGround(item.x,item.z).trackS;
      const {pos}=track.getInterpolatedAtS(s);
      expect((pos.x-item.x)*Math.sin(item.yaw)+(pos.z-item.z)*Math.cos(item.yaw)).toBeGreaterThan(0);
    }
  });
  it('snaps a board inside the rail and stops a car at its face',()=>{
    const track=buildStudioTrack(createProject());
    const settings={count:1,gap:1,setback:3,follow:true};
    const [row]=planSceneryRow(track,track.samples[0].pos,4,0.52,0,settings,[],true);
    expect(row.blocked).toBeUndefined();
    const t=row.transform;
    const ground=track.queryGround(t.x,t.z);
    expect(Math.abs(ground.trackOffset)).toBeLessThan(track.samples[0].rightBarrier);
    addBoardCollision(track,t,4,0.52,1.075);
    const yaw=t.yaw*Math.PI/180;
    const forward={x:Math.sin(yaw),y:0,z:Math.cos(yaw)};
    const pos={x:t.x+forward.x*0.32,y:ground.groundY+0.4,z:t.z+forward.z*0.32};
    const shape=[{region:'floor' as const,x:0,y:0,z:0,halfX:0.1,halfY:0.2,halfZ:0.15}];
    expect(track.walls.findContact(pos,forward,pos.x,pos.z,shape)?.depth).toBeGreaterThan(0);
  });
  it('checks all board footprints and texture payloads',()=>{
    const boards=Object.values(circuitCatalog).filter(m=>m.category==='Circuit boards');
    expect(boards).toHaveLength(24);
    for (const board of boards) {
      const b=readFileSync('public/assets/'+board.file);
      const gltf=JSON.parse(b.toString('utf8',20,20+b.readUInt32LE(12)));
      const box=gltf.accessors[gltf.meshes[0].primitives[0].attributes.POSITION];
      expect(box.max[0]-box.min[0]).toBeCloseTo(board.width);
      expect(box.max[2]-box.min[2]).toBeCloseTo(board.depth);
      expect(gltf.images[0].bufferView).toBeDefined();
    }
  });
  it.each(Object.values(stands))('loads both $name meshes with vertex colours and measured bounds',async stand=>{
    for(const suffix of ['','_LOD1']){
      const b=readFileSync('public/assets/circuit/'+stand.name+suffix+'.glb');
      const {scene}=await new GLTFLoader().parseAsync(Uint8Array.from(b).buffer,'');
      const size=new Box3().setFromObject(scene).getSize(new Vector3());
      expect(size.x).toBeCloseTo(stand.width);
      expect(size.z).toBeCloseTo(stand.depth);
      expect((scene.children[0] as import('three').Mesh).geometry.getAttribute('color')).toBeDefined();
    }
  });
  it('keeps the base above interior high points and supports the low side',()=>{
    const g=new Group();
    const top=foundation(g,{x:0,z:0,yaw:45,lift:0},20,10,(x,z)=>Math.max(0,4-Math.hypot(x,z)));
    expect(top).toBeGreaterThan(4);
    const bounds=new Box3().setFromObject(g);
    expect(bounds.min.y).toBeLessThan(0);
    expect(bounds.max.y).toBeCloseTo(top);
  });
  it('rejects road crossings and lays out separate modules on a bending verge',()=>{
    const track=buildStudioTrack(createProject());
    const point=track.samples[0].pos;
    const settings={count:8,gap:1,setback:3,follow:true};
    expect(planSceneryRow(track,point,45,20,0,{...settings,follow:false},[])[0].blocked).toBeDefined();
    const result=planSceneryRow(track,point,16,1,0,settings,[]).filter(item=>!item.blocked);
    expect(result.length).toBeGreaterThan(4);
    const sites=result.map(({transform})=>buildingSite('module','board',rectangleOutline(16,1),transform));
    for(const [i,site] of sites.entries()){
      expect(corridorBlocker(track,site)).toBeUndefined();
      expect(sites.slice(i+1).some(other=>buildingsOverlap(site,other))).toBe(false);
    }
  });
});

it('reserves only spectator seating when generating race scenery',()=>{
  const {createTrack, landscape} = MAPPED_CIRCUITS[0];
  const items = venueSceneryItems(createTrack(), landscape, true);
  expect(items.length).toBeGreaterThan(0);
  for(const item of items) {
    expect(item.facility?.kind === 'grandstand' || /^(mapped-stand-|straight-stand-|terrace-|kit-(stand|main)-)/.test(item.id)).toBe(true);
  }
});
