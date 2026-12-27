import { expect, it } from 'vitest';
import { bleedLeaves, treeGeometry } from '../src/track/circuitWoodland';
import { forestShells } from '../src/track/forestShells';
import type { TrackSpline } from '../src/track/trackSpline';

it('bleeds leaf RGB through transparent texels without changing alpha', () => {
  const bytes = Uint8Array.from([0,0,0,0, 42,88,29,255, 255,255,255,9, 0,0,0,0]);
  bleedLeaves(bytes, 4);
  expect([...bytes]).toEqual([42,88,29,0, 42,88,29,255, 42,88,29,9, 42,88,29,0]);
});

it('keeps three fixed crossed canopies, dark lower vertices and radial normals', () => {
  const geometry = treeGeometry();
  const {position,normal,color} = geometry.attributes;
  expect(geometry.index!.count).toBe(36);
  for (let i=0;i<24;i+=8) {
    expect(color.getX(i)).toBeLessThan(color.getX(i+2));
    expect(normal.getY(i)).toBeLessThan(0);
    expect(normal.getY(i+2)).toBeGreaterThan(0);
    expect(normal.getX(i)*position.getX(i)+normal.getZ(i)*position.getZ(i)).toBeGreaterThan(0);
  }
});

it('follows the grade at three depths without connecting across blocked land', () => {
  const sample = {leftBarrier:-8,rightBarrier:8};
  const track = {
    totalLength: 180,
    getInterpolatedAtS: (s:number) => ({pos:{x:0,z:-s},right:{x:1,z:0},sample}),
    getSampleAtS: () => sample,
    getPitPavementEdge: () => Infinity,
    queryVisualGround: (x:number) => ({trackOffset:x,trackS:0}),
  } as unknown as TrackSpline;
  const trees:number[] = [];
  for (let z=0;z>=-180;z-=4) trees.push(40,0,z,12,0);
  const {geometry,heroes} = forestShells(track,new Float32Array(trees),(_,z)=>-z/10,
    (_,z)=>z < -74 && z > -106,true);
  const p = geometry.attributes.position;
  const layers = new Set<number>();
  for (let i=0;i<p.count;i+=2) {
    const offset = p.getX(i)-8;
    const layer = [14,28,48].findIndex(d=>Math.abs(offset-d)<1.5);
    expect(layer).toBeGreaterThanOrEqual(0);
    layers.add(layer);
    expect(p.getY(i)).toBeCloseTo(-p.getZ(i)/10-1.8);
    expect(p.getY(i+1)-p.getY(i)).toBeGreaterThan(12+layer*5);
  }
  expect(layers.size).toBe(3);
  expect(heroes.some(h => h.x>8 && h.x<23)).toBe(true);
  const idx = geometry.index!.array;
  for (let i=0;i<idx.length;i+=3) {
    const xs = [p.getX(idx[i]),p.getX(idx[i+1]),p.getX(idx[i+2])];
    expect(Math.max(...xs)-Math.min(...xs)).toBeLessThan(3);
    const zs = [p.getZ(idx[i]),p.getZ(idx[i+1]),p.getZ(idx[i+2])];
    expect(Math.max(...zs)-Math.min(...zs)).toBeLessThan(10);
  }
});
