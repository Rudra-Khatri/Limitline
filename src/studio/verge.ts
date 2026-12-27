import * as THREE from 'three';
import { clamp } from '../core/math';
import type { TrackSpline } from '../track/trackSpline';

export function buildVergeFill(track: TrackSpline, heightAt: (x: number, z: number) => number): THREE.Mesh {
  const positions: number[] = [], indices: number[] = [], colors: number[] = [];
  // Matches the 20%-darker grass palette so the outer bank behind barriers blends seamlessly into engraved terrain.
  const color = [new THREE.Color(0x3a5029), new THREE.Color(0x354925), new THREE.Color(0x2f4122)];
  const count = track.samples.length;
  for (const side of [-1, 1]) {
    const base = positions.length / 3;
    track.samples.forEach((sample, i) => {
      const barrier = side < 0 ? sample.leftBarrier : sample.rightBarrier;
      for (const [col, shift] of [-0.08, 2.8, 10.5].entries()) {
        const offset = barrier + side * shift;
        const x = sample.pos.x + sample.right.x * offset;
        const z = sample.pos.z + sample.right.z * offset;
        const lip = sample.pos.y + clamp(offset, -sample.halfWidth - 2, sample.halfWidth + 2) * Math.sin(sample.bankingRad) + 0.10;
        const terrain = heightAt(x, z);
        const y = col === 0 ? lip : col === 1 ? (lip * 0.62 + terrain * 0.38) - 0.04 : terrain - 0.25;
        positions.push(x, y, z);
        color[col].toArray(colors, colors.length);
      }
      const a = base + i * 3, b = base + ((i + 1) % count) * 3;
      for (const col of [0, 1]) {
        const c = a + col, d = b + col;
        const x = positions[c * 3], z = positions[c * 3 + 2];
        // Avoid draping a shoulder curtain down across grade-separated overpasses (e.g. Suzuka crossover).
        if (Math.abs(positions[c * 3 + 1] - positions[(a + 2) * 3 + 1]) > 6.5) continue;
        const pit = track.getPitLocation(x, z);
        if (pit && pit.distance <= track.getPitApronWidth(pit.s) + track.getPitGarageDepth(pit.s) + 1) continue;
        if (side > 0) indices.push(c, d + 1, d, c, c + 1, d + 1);
        else indices.push(c, d, d + 1, c, d + 1, c + 1);
      }
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const fill = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide }));
  fill.receiveShadow = true;
  fill.name = 'Graded shoulders';
  return fill;
}
