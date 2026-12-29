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

// Use the actual road rows and smoothed apron widths. Every colour boundary
// shares its endpoints with the next strip, even across the timing line.
export function buildVenueRunoffPaint(track: TrackSpline, venue: string, left?: Float32Array, right?: Float32Array,
  accent = '#117c72'): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined {
  const positions: number[] = [], colors: number[] = [], uv: number[] = [];
  const n = track.samples.length;
  const white = new THREE.Color(0xebe9da);
  const base = new THREE.Color(accent);
  for (const side of [-1, 1] as const) {
    const edges = side < 0 ? left : right;
    const row = (i: number) => {
      const s = track.samples[i];
      const span = Math.min(edges?.[i] ?? Infinity, track.apronWidth(s,side));
      const zone = APRONS[venue]?.find(([apex,edge,length]) =>
        side === edge && Math.abs(s.s-apex-length*0.14) < length*0.94);
      const start = Math.max(2, track.kerbWidth+0.32);
      const width = span-start-0.32;
      if (width < (zone ? 0.45 : 1.12) || track.inPitSpan(s.s, 2) && side === track.pitSide) return;
      const strength = THREE.MathUtils.smoothstep(width, zone ? 0.45 : 1.12, 3.1);
      const point = (d: number) => {
        const offset = side*(s.halfWidth+d);
        const x = s.pos.x + s.right.x*offset, z = s.pos.z + s.right.z*offset;
        // The road mesh banks for two metres beyond the white line.
        const y = s.pos.y + side*(s.halfWidth+2)*Math.sin(s.bankingRad);
        return {x,y,z,d};
      };
      const end = start + width*strength;
      const rim = Math.min(0.18, width*0.10)*strength;
      const pts = [start, start+rim, start + 0.32*(end-start), end-rim, end].map(point);
      if (pts.some(p => track.getPitPavementEdge(p.x,p.z) < 1.2 ||
          track.queryVisualGround(p.x,p.z,s.s).surface !== 'concrete')) return;
      return {pts, zone, station:s.s};
    };
    let a = row(0);
    for (let i=1; i<=n; i++) {
      const b = row(i%n);
      if (a && b) {
        const main = a.zone ? new THREE.Color(a.zone[3]) : base;
        const alternate = venue === 'buddh' ? new THREE.Color(0x197247) : main.clone().multiplyScalar(0.48);
        const stripe = Math.floor(a.station/6)%4 === 0;
        const palette = [white, main, stripe ? main : alternate, white];
        for (let j=0;j<4;j++) {
          const [l,r] = [a.pts[j],a.pts[j+1]], [u,v] = [b.pts[j],b.pts[j+1]];
          for (const p of side > 0 ? [l,r,v,l,v,u] : [l,v,r,l,u,v]) {
            positions.push(p.x,p.y+0.004,p.z);
            uv.push(p.x*0.68,p.z*0.68);
            colors.push(...palette[j].toArray());
          }
        }
      }
      a = b;
    }
  }
  if (!positions.length) return;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({vertexColors:true, roughness:0.88, side:THREE.DoubleSide,
    polygonOffset:true, polygonOffsetFactor:-1, polygonOffsetUnits:-1});
  const mesh = new THREE.Mesh(geometry,material);
  mesh.name = 'Venue runoff paint';
  mesh.receiveShadow = true;
  return mesh;
}
