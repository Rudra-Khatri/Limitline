import * as THREE from 'three';
import type { TrackSpline } from './trackSpline';
import type { CircuitProfile } from './circuitProfiles';

// Surround the road's convex envelope, including long asymmetric circuits.
// One continuous ridge mesh, independent of lap length.
export function circuitHorizon(track: TrackSpline, profile: CircuitProfile,
  terrain: (x: number, z: number) => number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Circuit horizon';
  const dry = profile.archetype.startsWith('desert');
  const bounds = new THREE.Box3();
  const pointOnTrack = new THREE.Vector3();
  for (const sample of track.samples) bounds.expandByPoint(pointOnTrack.copy(sample.pos));
  const center = bounds.getCenter(new THREE.Vector3());
  const planes = Array.from({ length: 48 }, (_, i) => {
    const angle = i * Math.PI / 24;
    const x = Math.cos(angle), z = Math.sin(angle);
    let support = -Infinity;
    for (const { pos } of track.samples) {
      support = Math.max(support, (pos.x - center.x) * x + (pos.z - center.z) * z);
    }
    return { x, z, support };
  });
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const segments = 256;
  const tint = new THREE.Color();
  for (let i = 0; i < segments; i++) {
    const a = i * 2 * Math.PI / segments;
    const x = Math.cos(a), z = Math.sin(a);
    let radius = Infinity;
    for (const p of planes) {
      const dot = x * p.x + z * p.z;
      if (dot > 0) radius = Math.min(radius, (p.support + 175) / dot);
    }
    const px = center.x + radius * x, pz = center.z + radius * z;
    const y = terrain(px, pz);
    const wave = 0.45 * Math.sin(5*a) + 0.3 * Math.sin(11*a + 1) + 0.17 * Math.cos(21*a) + 0.08 * Math.sin(43*a);
    const crest = Math.max(center.y, y) + (dry ? 41 : 79) + 39 * wave;
    const point = (distance: number, height: number, color: number) => {
      positions.push(px + distance*x, height, pz + distance*z);
      tint.setHex(color).multiplyScalar(.91 + wave * .13);
      colors.push(tint.r, tint.g, tint.b);
    };
    point(0, y - 35, dry ? 0x958070 : 0x394a38);
    point(120, y + 18 + 11 * wave, dry ? 0xb79b7e : 0x4d644a);
    point(390, crest, dry ? 0xc1a68e : 0x617665);
    point(650, crest + 30 - 37 * Math.sin(7*a), dry ? 0xb9a49a : 0x788b86);
    for (let j = 0; j < 3; j++) {
      const l = 4*i + j, r = 4*((i+1)%segments) + j;
      indices.push(l, r, l+1, r, r+1, l+1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const hills = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  hills.name = 'Rolling foothills';
  group.add(hills);
  return group;
}
