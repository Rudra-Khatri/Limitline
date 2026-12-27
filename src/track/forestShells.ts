import * as THREE from 'three';
import { foliageRandom } from './foliagePlacement';
import type { TrackSpline } from './trackSpline';

export const shellOffsets = [14, 28, 48] as const;
type Point = { x: number; y: number; z: number; height: number; u: number };
export type TreeSite = { x: number; y: number; z: number; height: number };

// One indexed mesh for all runs. A break at a road, lake or building starts
// another run without bridging the clearing or creating another material group.
export function forestShells(track: TrackSpline, trees: Float32Array, heightAt: (x:number,z:number)=>number,
  blocked: (x:number,z:number,radius:number)=>boolean, regional: boolean, authored?: (s:number, side:number)=>boolean) {
  const position: number[] = [], uv: number[] = [], colors: number[] = [], indices: number[] = [];
  const edge: number[] = [];
  const heroes: TreeSite[] = [];
  const random = foliageRandom(38179);
  const cells = new Map<number, number[]>();
  const key = (x:number,z:number) => Math.floor(x/32)*65536 + Math.floor(z/32);
  for (let i=0; i<trees.length; i+=5) {
    const k = key(trees[i], trees[i+2]);
    const list = cells.get(k);
    if (list) list.push(i);
    else cells.set(k, [i]);
  }
  function wooded(x:number,z:number) {
    let density = 0;
    for (let dx=-32; dx<=32; dx+=32) for (let dz=-32; dz<=32; dz+=32) {
      const cell = cells.get(key(x+dx,z+dz));
      if (!cell) continue;
      for (const i of cell) {
        if ((trees[i]-x)**2 + (trees[i+2]-z)**2 > 32**2) continue;
        density += regional && trees[i+4] >= 4 ? 4 : 1;
        if (density >= (regional ? 4 : 9)) return true;
      }
    }
    return false;
  }
  const tint = [new THREE.Color(1.03,1.04,0.92), new THREE.Color(0.91,0.98,1.03), new THREE.Color(0.84,0.92,1.14)];
  function column(p:Point, layer:number, join:boolean, interior = 1, skirt = 1.8) {
    const base = position.length / 3;
    edge.push(interior,interior);
    position.push(p.x,p.y-skirt,p.z, p.x,p.y+p.height,p.z);
    uv.push(p.u,0,p.u,1);
    const c = tint[layer];
    colors.push(c.r*0.35,c.g*0.39,c.b*0.42,c.r*1.34,c.g*1.32,c.b*1.22);
    if (join) indices.push(base-2,base,base+1,base-2,base+1,base-1);
  }
  function clear(x:number,z:number,radius:number) {
    if (blocked(x,z,radius) || track.getPitPavementEdge(x,z) < radius + 2) return false;
    const g = track.queryVisualGround(x,z);
    const s = track.getSampleAtS(g.trackS);
    return g.trackOffset < s.leftBarrier-radius || g.trackOffset > s.rightBarrier+radius;
  }
  const steps = Math.ceil(track.totalLength / 6);
  for (const side of [-1,1]) {
    // Keep each run contiguous so the previous column belongs to this layer.
    const runs: Point[][] = shellOffsets.map(() => []);
    function flush(layer:number) {
      const run = runs[layer];
      if (run.length > 1) {
        for (let j=0;j<run.length;j++) {
          const end = j === 0 || j === run.length-1;
          column(run[j],layer,j>0,end && run.length > 2 ? 0 : 1);
        }
      }
      run.length = 0;
    }
    let lastHero = -20;
    for (let i=0; i<=steps; i++) {
      const s = i * track.totalLength / steps;
      const {pos,right,sample} = track.getInterpolatedAtS(s);
      const rail = side < 0 ? sample.leftBarrier : sample.rightBarrier;
      const bx = pos.x + rail*right.x, bz = pos.z + rail*right.z;
      const nx = side*right.x, nz = side*right.z;
      if (!authored?.(s,side) && !wooded(bx+nx*32,bz+nz*32)) {
        runs.forEach((_,layer)=>flush(layer));
        continue;
      }
      for (const [layer,offset] of shellOffsets.entries()) {
        const d = offset + 1.45*Math.sin(s*0.067+layer*2);
        const x = bx + d*nx, z = bz + d*nz;
        if (!clear(x,z,3.5)) {
          flush(layer);
          continue;
        }
        const y = heightAt(x,z);
        const prev = runs[layer].at(-1);
        const length = prev ? Math.hypot(x-prev.x,z-prev.z) : 0;
        const join = !!prev && length < 12 && Math.abs(y-prev.y)<6 &&
          (x-prev.x)*right.z - (z-prev.z)*right.x > 0 &&
          clear((prev.x+x)/2,(prev.z+z)/2,3.5);
        const height = 12 + 5*layer + 1.2*Math.sin(s/18+layer) + random()*1.4;
        const u = join ? prev.u + length/(28+layer*4) : random()+layer*0.31;
        const p = {x,y,z,height,u};
        if (!join) flush(layer);
        runs[layer].push(p);
      }
      if (s-lastHero < 13 || random()>0.52 || !runs[0].length) continue;
      const d = 5 + random()*8;
      const x = bx+d*nx, z = bz+d*nz;
      if (clear(x,z,4)) {
        heroes.push({x,y:heightAt(x,z),z,height:7.5+random()*6});
        lastHero = s;
      }
    }
    runs.forEach((_,layer)=>flush(layer));
  }

  // Preserve mapped hills and isolated trees outside the ribbon corridors.
  // Ridge clusters are fixed shallow arcs, oriented across the view from the circuit.
  for (let i=0; i<trees.length; i+=5) {
    const x=trees[i], z=trees[i+2], height=trees[i+3], width=trees[i+4];
    if (regional && width >= 4) {
      if (blocked(x,z,width/2)) continue;
      if (authored && Math.hypot(x,z) < 1800) {
        const g = track.queryVisualGround(x,z);
        if (Math.abs(g.trackOffset) < 145 && authored(g.trackS,Math.sign(g.trackOffset))) continue;
      }
      const angle = Math.atan2(-x,-z) + (random()-0.5)*0.65;
      const u = random();
      for (let j=-1;j<=1;j++) {
        const along = j*width*0.5, bend = Math.abs(j)*width*0.08;
        const px=x+along*Math.cos(angle)+bend*Math.sin(angle);
        const pz=z-along*Math.sin(angle)+bend*Math.cos(angle);
        column({x:px,y:Math.min(trees[i+1],heightAt(px,pz)),z:pz,height:height*(1-0.32*Math.abs(j)),u:u+along/34},2,j>-1,1-Math.abs(j),7);
      }
    } else if (!blocked(x,z,height*0.32)) {
      heroes.push({x,y:regional ? trees[i+1] : heightAt(x,z),z,height});
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setAttribute('groveEdge',new THREE.Float32BufferAttribute(edge,1));
  geometry.setIndex(indices);
  return {geometry,heroes};
}
