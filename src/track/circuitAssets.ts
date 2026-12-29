import { setModelTextureSpaces } from '../graphics/textureSpaces';
import { detailPairs, districtModels, districts } from './districtAssets';
import { worldModels } from './worldCircuits';
import { kitV3 } from './kitV3';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { SceneryTransform } from '../studio/placement';
import type { TrackSpline } from './trackSpline';
import { buildingNear, buildingSite, buildingsOverlap, type BuildingSite } from './buildingSites';

export const stands = {
  'red-bull-ring': { name: 'Spielberg', width: 60.9, depth: 28.06, height: 19.899702 },
  'albert-park': { name: 'Melbourne', width: 48.9, depth: 24.275, height: 17.082947 },
  buddh: { name: 'Buddh', width: 72.9, depth: 35.34, height: 26.929367 },
} as const;
export const brands = ['Brisella','Veyr_Air','nuvori','Soliva','Orvellan','ARQON','TORVEX','KAZEN'];
interface CircuitModel { name:string; width:number; depth:number; height:number; category:string; color:string; file:string }
export const circuitCatalog: Record<string,CircuitModel> = Object.fromEntries<CircuitModel>([
  ...Object.values(stands).map(s => [s.name, { ...s, name: s.name + ' grandstand', category: 'Grandstands',
    color: '#97cbd7', file: 'circuit/' + s.name + '.glb' }] as const),
  ...brands.flatMap(brand => [4,8,16].map(width => [brand + '-' + width, {
    name: brand.replace('_',' ') + ' · ' + width + ' m', category: 'Circuit boards', width, depth: 0.52,
    height: 1.075, color: '#edb466', file: 'circuit/' + width + 'm/' + brand + '.glb',
  }] as const)),
]);
Object.assign(circuitCatalog, kitV3, worldModels, districtModels);
export const isBoard = (id:string) => circuitAsset(id)?.category === 'Circuit boards' || id.endsWith('-Wall8');
export const circuitAsset = (id: string) => Object.hasOwn(circuitCatalog, id) ? circuitCatalog[id] : undefined;
export const isStand = (id: string) => id === 'stand' || id === 'open-stand' || circuitAsset(id)?.category === 'Grandstands';

const loaded = new Map<string, THREE.Mesh>();
const loading = new Map<string, Promise<void>>();
export function loadCircuitModel(id: string, distant = false) {
  const key = id + (distant ? '_LOD1' : '');
  let pending = loading.get(key);
  if (!pending) {
    const file = circuitCatalog[id].file.replace('.glb', distant ? '_LOD1.glb' : '.glb');
    pending = new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'assets/' + file).then(async ({ scene }) => {
      setModelTextureSpaces(scene);
      const mesh = scene.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
      const map = mesh.material.map;
      if (map) { map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8; map.needsUpdate = true; }
      mesh.geometry.computeBoundingBox();
      const bounds = mesh.geometry.boundingBox!;
      const center = bounds.getCenter(new THREE.Vector3());
      if (distant && (Object.hasOwn(worldModels,id) || detailPairs.has(id))) {
        await loadCircuitModel(id);
        mesh.geometry.translate(...loaded.get(id)!.userData.origin as [number,number,number]);
      } else {
        mesh.userData.origin = [-center.x, -bounds.min.y, -center.z];
        mesh.geometry.translate(-center.x, -bounds.min.y, -center.z);
      }
      const isGroundDecal = /(?:FinishStripe|StartingSlot|PitBoxLines|Runoff8|Kerb8)$/.test(id);
      mesh.castShadow = !isGroundDecal;
      mesh.receiveShadow = true;
      loaded.set(key, mesh);
    }).catch(error => { loading.delete(key); throw error; });
    loading.set(key, pending);
  }
  return pending;
}
export const sharedMarking = (key:'FinishStripe'|'StartingSlot'|'PitBoxLines') =>
  loaded.get('Shared-'+key) as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial> | undefined;
export const districtMesh = (venue:string, key:string) => loaded.get(districts[venue]?.[key]);
export async function prepareVenueModels(id: string) {
  const name = stands[id as keyof typeof stands]?.name;
  if (!districts[id]) return;
  const {Kerb8,Runoff8,SectorStand} = districts[id];
  const models = [Kerb8,Runoff8,SectorStand,'Shared-FinishStripe','Shared-PitBoxLines'];
  await Promise.all([
    ...(name ? [loadCircuitModel(name),loadCircuitModel(name,true)] : []),
    ...models.filter(asset=>detailPairs.has(asset)).map(asset=>loadCircuitModel(asset,true)),
    ...models.map(asset=>loadCircuitModel(asset))]);
}

export function modelRow(id: string, count: number, scale: number) {
  const source = loaded.get(id);
  if (!source) return;
  const group = new THREE.Group();
  const step = circuitCatalog[id].width * scale + 0.45;
  const isGroundDecal = /(?:FinishStripe|StartingSlot|PitBoxLines|Runoff8|Kerb8)$/.test(id);
  const low = loaded.get(id + '_LOD1');
  if (low) {
    for (let i = 0; i < count; i++) {
      const lod = new THREE.LOD();
      const hiMesh = source.clone();
      hiMesh.castShadow = !isGroundDecal;
      const loMesh = low.clone();
      loMesh.castShadow = !isGroundDecal;
      lod.addLevel(hiMesh, 0);
      lod.addLevel(loMesh, 205, 0.12);
      lod.position.x = (i - (count-1)/2) * step;
      lod.scale.setScalar(scale);
      group.add(lod);
      if (count>1) group.userData.deckStep = step;
    }
  } else {
    const row = new THREE.InstancedMesh(source.geometry, source.material, count);
    for (let i = 0; i < count; i++) row.setMatrixAt(i,
      new THREE.Matrix4().makeScale(scale,scale,scale).setPosition((i-(count-1)/2)*step,0,0));
    row.castShadow = !isGroundDecal;
    row.receiveShadow = true;
    group.add(row);
  }
  return group;
}

// Reserve the complete paved and runoff corridor, including the backs of rails.
// The index belongs to the immutable driving spline, so map drags reuse it.
const corridors = new WeakMap<TrackSpline, Map<number, BuildingSite[]>>();
const boardCorridors = new WeakMap<TrackSpline, Map<number, BuildingSite[]>>();
function cells(site: BuildingSite, visit: (key:number) => boolean) {
  for (let x = Math.floor(site.minX/32); x <= Math.floor(site.maxX/32); x++)
    for (let z = Math.floor(site.minZ/32); z <= Math.floor(site.maxZ/32); z++)
      if (visit(x*65536+z)) return;
}
function corridorIndex(track: TrackSpline, board: boolean) {
  const cache = board ? boardCorridors : corridors;
  let index = cache.get(track);
  if (!index) {
    const grid = new Map<number, BuildingSite[]>();
    const add = (outline: {x:number;z:number}[], name: string) => {
      const strip = buildingSite('corridor', name, outline, {x:0,z:0,yaw:0,lift:0});
      cells(strip, key => {
        const bucket = grid.get(key);
        if (bucket) bucket.push(strip); else grid.set(key,[strip]);
        return false;
      });
    };
    // Only advertising panels may occupy the strip between kerbs and rails.
    // Check continuous polygons, including the rail faces and pit entrances.
    for (const band of board ? [-1,0,1] : [0]) {
    const rows = track.samples.map(s => (band === -1 ? [s.leftBarrier-1.15,s.leftBarrier+0.22] :
      band === 1 ? [s.rightBarrier-0.22,s.rightBarrier+1.15] :
      board ? [-s.halfWidth-2,s.halfWidth+2] : [s.leftBarrier-1.15,s.rightBarrier+1.15]).map(d =>
      ({x:s.pos.x+s.right.x*d,z:s.pos.z+s.right.z*d})));
    rows.forEach((row,i) => add([...row,...rows[(i+1)%rows.length]], 'road, runoff or barrier'));
    }
    let previous: {x:number;z:number}[] = [];
    const steps = Math.ceil(track.pitLength/2);
    for (let i=0; steps && i<=steps; i++) {
      const s = i*track.pitLength/steps;
      const row = [-track.getPitLaneHalfWidth(s)-1,track.getPitApronWidth(s)+track.getPitGarageDepth(s)+1]
        .map(d => track.getPitStation(s,track.pitSide*d)!.position);
      if (i) add([...previous,...row], 'pit lane');
      previous = row;
    }
    cache.set(track, grid);
    index = grid;
  }
  return index;
}

// Check the complete crown against every strip it can touch, including
// neighbouring turns and the pit apron. Reuse the building placement grid.
export function treeCorridorBlocker(track: TrackSpline, x: number, z: number, radius: number) {
  const index = corridorIndex(track,false);
  for (let col = Math.floor((x-radius)/32); col <= Math.floor((x+radius)/32); col++) {
    for (let row = Math.floor((z-radius)/32); row <= Math.floor((z+radius)/32); row++) {
      const bucket = index.get(col*65536+row);
      if (bucket) for (const strip of bucket) if (buildingNear(strip,x,z,radius)) return strip;
    }
  }
}

export function corridorBlocker(track: TrackSpline | undefined, site: BuildingSite, board = false) {
  if (!track) return;
  if (board) {
    const x=(site.minX+site.maxX)/2, z=(site.minZ+site.maxZ)/2;
    const g=track.queryGround(x,z);
    const s=track.getSampleAtS(g.trackS);
    if (g.trackOffset<s.leftBarrier || g.trackOffset>s.rightBarrier)
      return {...site,id:'corridor',name:'outside the guardrail'};
  }
  const index = corridorIndex(track,board);
  let hit: BuildingSite | undefined;
  cells(site, key => {
    hit = index.get(key)?.find(other => buildingsOverlap(site, other));
    return !!hit;
  });
  return hit;
}

export function addBoardCollision(track:TrackSpline, t:SceneryTransform, width:number, depth:number, height:number) {
  const yaw=t.yaw*Math.PI/180;
  const end=(side:number)=>{
    const distance=side*width*(t.scaleX ?? 1)/2;
    const x=t.x+distance*Math.cos(yaw), z=t.z-distance*Math.sin(yaw);
    return {x,z,y:track.queryVisualGround(x,z).groundY};
  };
  track.walls.addBoard(end(-1),end(1),depth*(t.scaleZ ?? 1),height*(t.scaleY ?? 1));
}

export function alongTrack(track: TrackSpline, s: number, side: number, distance: number) {
  const {pos,right} = track.getInterpolatedAtS(s);
  const norm = Math.hypot(right.x,right.z) || 1;
  return { x: pos.x + side*right.x*distance/norm, z: pos.z + side*right.z*distance/norm,
    yaw: Math.atan2(-side*right.x,-side*right.z)*180/Math.PI, lift: 0 };
}

const slabGeometry = new THREE.BoxGeometry();
const slabMaterial = new THREE.MeshStandardMaterial({color:0x858784,roughness:0.94});
export function foundation(wrapper: THREE.Object3D, t: SceneryTransform, width: number, depth: number,
  heightAt: (x:number,z:number)=>number, rise = 0.14) {
  const w = width*(t.scaleX ?? 1), d = depth*(t.scaleZ ?? 1);
  const angle = t.yaw*Math.PI/180, c = Math.cos(angle), s = Math.sin(angle);
  // A long straight may change elevation by several storeys. Step each
  // seating module independently instead of floating one end of a long bank.
  if (wrapper.userData.deckStep) {
    const step = Number(wrapper.userData.deckStep);
    const base = heightAt(t.x,t.z);
    wrapper.position.y = base;
    for (const lod of wrapper.children) {
      const offset = lod.position.x * wrapper.scale.x;
      const anchor = {...t, x:t.x+c*offset,z:t.z-s*offset};
      const top = foundation(lod, {...anchor,scaleX:wrapper.scale.x,scaleZ:wrapper.scale.z},
        step-0.05,depth,heightAt,rise);
      lod.position.y = (top-base)/wrapper.scale.y;
      const slab = lod.children.find(child=>child.name==='Level foundation')!;
      slab.scale.divide(wrapper.scale);
      slab.position.y /= wrapper.scale.y;
    }
    return base;
  }
  let min = Infinity, max = -Infinity;
  const nx = Math.min(320, Math.ceil(w/1.25)), nz = Math.min(120, Math.ceil(d/1.25));
  for (let i=0; i<=nx; i++) for (let j=0; j<=nz; j++) {
    const u = w*(i/nx-0.5), v = d*(j/nz-0.5);
    const h = heightAt(t.x+c*u+s*v, t.z-s*u+c*v);
    min = Math.min(h,min); max = Math.max(h,max);
  }
  const top = max + rise;
  let slab = wrapper.children.find(child => child.name === 'Level foundation');
  if (!slab) {
    slab = new THREE.Mesh(slabGeometry,slabMaterial);
    slab.name = 'Level foundation';
    slab.receiveShadow = true;
    wrapper.add(slab);
  }
  const h = (top-min+0.55)/wrapper.scale.y;
  slab.scale.set(w/wrapper.scale.x,h,d/wrapper.scale.z);
  slab.position.y = -h/2;
  wrapper.position.y = top;
  return top;
}
