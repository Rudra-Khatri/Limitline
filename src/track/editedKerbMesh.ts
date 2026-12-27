import * as THREE from 'three';
import { KERB_PAINT, KERB_WIDTH, kerbLift } from './kerbs';
import type { TrackSpline } from './trackSpline';

export function appendEditedKerbs(track: TrackSpline, positions: number[], indices: number[], colors: number[]): void {
  const paint = new THREE.Color();
  for (const zone of track.kerbZones) {
    const side = zone.side === 'left' ? -1 : 1;
    const width = zone.width ?? KERB_WIDTH;
    const stripe = zone.stripe ?? 2.2;
    for (let s = zone.startS, stripeIndex = 0; s < zone.endS - 0.0001; s += stripe, stripeIndex++) {
      paint.setHex(stripeIndex % 2 ? 0xe7e4da : KERB_PAINT[zone.paint ?? 'red']);
      const end = Math.min(zone.endS, s + stripe);
      const count = Math.max(1, Math.ceil((end - s) / 1.1));
      let wasOpen = true;
      for (let i = 0; i <= count; i++) {
        const sample = track.getInterpolatedAtS(s + (end - s) * i / count);
        const halfWidth = sample.sample.halfWidth;
        const edgeOffset = side * halfWidth;
        const open = track.isPitRoadOpening(sample.pos.x + sample.right.x * edgeOffset, sample.pos.z + sample.right.z * edgeOffset);
        const start = positions.length / 3;
        for (const across of side > 0 ? [0, 0.55, 1] : [1, 0.55, 0]) {
          const offset = side * (halfWidth + 0.012 + (width - 0.012) * across);
          const bank = THREE.MathUtils.clamp(offset, -halfWidth - 2, halfWidth + 2) * Math.sin(sample.sample.bankingRad);
          positions.push(sample.pos.x + sample.right.x * offset, sample.pos.y + bank + kerbLift(zone.profile ?? 'bevel', across),
            sample.pos.z + sample.right.z * offset);
          paint.toArray(colors, colors.length);
        }
        const bridge = open || wasOpen;
        wasOpen = open;
        if (!i || bridge) continue;
        for (const col of [0, 1]) {
          const a = start - 3 + col, b = start + col;
          indices.push(a, b + 1, b, a, a + 1, b + 1);
        }
      }
    }
  }
}

export function editedKerbGeometry(track: TrackSpline): THREE.BufferGeometry {
  const positions: number[] = [], indices: number[] = [], colors: number[] = [];
  appendEditedKerbs(track, positions, indices, colors);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
