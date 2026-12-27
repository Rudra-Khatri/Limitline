import * as THREE from 'three';
import type { TrackSpline } from './trackSpline';

type PaintedApron = readonly [apex: number, side: -1 | 1, length: number, paint: number, stripe?: number];

const APRONS: Record<string, readonly PaintedApron[]> = {
  'red-bull-ring': [[292, -1, 82, 0xb33d43], [1238, -1, 78, 0xb63846], [2036, -1, 63, 0xb84247],
    [2510, 1, 74, 0xa82e3c], [2866, 1, 83, 0xb33942], [3611, -1, 107, 0xaa303c], [3836, -1, 97, 0xb53843]],
  'albert-park': [[334, -1, 54, 0x3e7667], [1068, -1, 46, 0x42786b],
    [3310, 1, 60, 0x487e73], [4098, -1, 58, 0x477a70], [4619, 1, 49, 0x3e7667]],
  buddh: [[144, -1, 64, 0xca7136, 0xded1b5], [526, -1, 72, 0xbf6735, 0xe0d5bf],
    [1820, -1, 71, 0xc77340, 0xe3d7c1], [2498, 1, 54, 0xba6631, 0xe3d7c1],
    [3100, -1, 137, 0xca7136, 0xe3d7c1], [3844, -1, 60, 0xba6631, 0xded1b5],
    [4542, 1, 68, 0xc8733c, 0xe3d7c1]],
};

// True only inside the authored painted braking-zone escape aprons so non-painted straights
// and corners bring lush sculpted grass embankments right up to the white edge line / kerb.
export function isPaintedApron(venue: string | undefined, station: number, side: -1 | 1): boolean {
  if (!venue) return false;
  const aprons = APRONS[venue];
  if (!aprons) return false;
  for (const [apex, edge, length] of aprons) {
    if (edge !== side) continue;
    const from = apex - length * 0.37;
    if (station >= from - 10 && station <= from + length + 12) return true;
  }
  return false;
}

// Progressively open the outside escape area through braking and corner exit.
export function escapeWidth(venue:string, station:number, side:number, base:number) {
  const peak = venue === 'albert-park' ? 21 : venue === 'buddh' ? 44 : 39;
  let width = base;
  for (const [apex,edge,length] of APRONS[venue] ?? []) {
    if (side !== edge) continue;
    const delta = station-apex-length*0.18;
    const reach = length + (venue==='albert-park'?65:112);
    if (Math.abs(delta)<reach) width=Math.max(width,base+(peak-base)*(1+Math.cos(Math.PI*delta/reach))/2);
  }
  return width;
}

export function buildVenueRunoffPaint(track: TrackSpline, venue: string): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined {
  const aprons = APRONS[venue];
  if (!aprons) return;
  const positions: number[] = [];
  const colors: number[] = [];
  const uv: number[] = [];
  const color = new THREE.Color();
  const spielberg = venue === 'red-bull-ring';
  const point = (s: number, lateral: number, side: number) => {
    const { pos, right, sample } = track.getInterpolatedAtS(s);
    const distance = (sample.halfWidth + lateral) * side;
    const x = pos.x + right.x * distance;
    const z = pos.z + right.z * distance;
    const patch = track.queryVisualGround(x, z, sample.s);
    if (patch.surface !== 'concrete' || track.getPitPavementEdge(x, z) < 1.15) return;
    return [x, patch.groundY + 0.016, z];
  };

  for (const [apex, side, length, paint, stripe] of aprons) {
    const from = apex - length * 0.37;
    const sections = Math.ceil(length / 3.8);
    for (let i = 0; i < sections; i++) {
      const s = from + length * i / sections;
      const next = from + length * (i + 1) / sections;
      const bevel = THREE.MathUtils.lerp(0.42, 0, Math.sin(Math.PI * i / sections));
      const nextBevel = THREE.MathUtils.lerp(0.42, 0, Math.sin(Math.PI * (i + 1) / sections));
      const skew = stripe ? 1.05 : 0;
      const a = point(s, track.kerbWidth + .24 + bevel, side), b = point(s + skew, 3.04 - bevel, side);
      const c = point(next, track.kerbWidth + .24 + nextBevel, side), d = point(next + skew, 3.04 - nextBevel, side);
      if (!a || !b || !c || !d || !point((s + next + skew) / 2, 2.28, side)) continue;
      const addQuad = (vertices: number[][], shade: number) => {
        color.setHex(shade).multiplyScalar(0.94 + 0.05 * Math.sin(i * 1.6));
        for (const vertex of vertices) {
          positions.push(...vertex);
          uv.push(vertex[0] * 0.68, vertex[2] * 0.68);
          colors.push(color.r, color.g, color.b);
        }
      };
      addQuad([a, b, c, c, b, d], stripe && i % 3 === 2 ? stripe : paint);
      // Follow the local paved edge with diagonal blocks and an outer line.
      const edge = (at:number) => track.apronWidth(track.getSampleAtS(at),side)-0.35;
      const band = (at:number, fraction:number) => {
        const offset = at + fraction * 3;
        const width = edge(offset);
        if (width < 4) return;
        return point(offset,3.22+(width-3.22)*fraction,side);
      };
      const shades = spielberg ? (apex === 292 || apex === 1238
        ? [0x162c53,0x152a51,0x21b488] : [0xd52c3b,i%6===0?0xf3eee2:0xbf2133,0xf5f1e8]) :
        venue==='buddh' ? [0xee792c,0xf5eedc,0x19835b] : [0x05776a,0x104c50,0xf4c649];
      const cuts = [0,0.39,venue==='buddh'?0.66:0.93,1];
      for (let k=0;k<3;k++) {
        const p=band(s,cuts[k]),q=band(s,cuts[k+1]),r=band(next,cuts[k]),t=band(next,cuts[k+1]);
        if (p&&q&&r&&t) addQuad([p,q,r,r,q,t],shades[k]);
      }
      if (spielberg) {
        const band0 = point(s, 3.16 - bevel, side), band1 = point(next, 3.16 - nextBevel, side);
        if (band0 && band1) addQuad([b, band0, d, d, band0, band1], 0xc9cac2);
      }
    }
  }
  if (!positions.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Venue runoff paint';
  mesh.receiveShadow = true;
  return mesh;
}
