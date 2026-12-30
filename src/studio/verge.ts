import * as THREE from 'three';
import { clamp } from '../core/math';
import type { TrackSpline } from '../track/trackSpline';

export function buildVergeFill(
  track: TrackSpline,
  heightAt: (x: number, z: number) => number,
  sharedMaterial?: THREE.Material,
  edgeL?: Float32Array,
  edgeR?: Float32Array,
): THREE.Mesh {
  const positions: number[] = [], indices: number[] = [], colors: number[] = [];
  const uvs: number[] = [], groundCover: number[] = [], turfFrame: number[] = [], turfDir: number[] = [];
  // Matches the 20%-darker grass palette so the outer bank behind barriers blends seamlessly into engraved terrain.
  const color = [new THREE.Color(0x3a5029), new THREE.Color(0x354925), new THREE.Color(0x2f4122)];
  const count = track.samples.length;
  for (const side of [-1, 1]) {
    const base = positions.length / 3;
    const edges = side < 0 ? edgeL : edgeR;
    track.samples.forEach((sample, i) => {
      const barrier = side < 0 ? sample.leftBarrier : sample.rightBarrier;
      const apron = edges ? edges[i] : 0.2;
      const span = Math.max(0.5, Math.abs(barrier) - sample.halfWidth - apron);
      const lapFrac = i / count;
      for (const [col, shift] of [-0.08, 2.8, 10.5].entries()) {
        const offset = barrier + side * shift;
        const x = sample.pos.x + sample.right.x * offset;
        const z = sample.pos.z + sample.right.z * offset;
        const lip = sample.pos.y + clamp(offset, -sample.halfWidth - 2, sample.halfWidth + 2) * Math.sin(sample.bankingRad) + 0.10;
        const terrain = heightAt(x, z);
        const y = col === 0 ? lip : col === 1 ? (lip * 0.62 + terrain * 0.38) - 0.04 : terrain - 0.25;
        positions.push(x, y, z);
        color[col].toArray(colors, colors.length);
        uvs.push(x * 0.22, z * 0.22);
        groundCover.push(1, 0);
        // Carry continuous track-relative distance past the barrier so organic meadow
        // & contact AO flow uninterrupted behind rails instead of flat untextured green.
        turfFrame.push(span + shift, lapFrac, col === 0 ? 0.90 : col === 1 ? 0.45 : 0.18, 0);
        turfDir.push(sample.tangent.x, sample.tangent.z);
      }
      const a = base + i * 3, b = base + ((i + 1) % count) * 3;
      const inPit = (idx: number) => {
        const px = positions[idx * 3], pz = positions[idx * 3 + 2];
        const pit = track.getPitLocation(px, pz);
        return Boolean(pit && pit.distance <= track.getPitApronWidth(pit.s) + track.getPitGarageDepth(pit.s) + 2.2)
          || track.isPitRoadOpening(px, pz);
      };
      for (const col of [0, 1]) {
        const c = a + col, d = b + col;
        // Avoid draping a shoulder curtain down across grade-separated overpasses (e.g. Suzuka crossover).
        if (Math.abs(positions[c * 3 + 1] - positions[(a + 2) * 3 + 1]) > 6.5) continue;
        // Reject any quad that touches the pit corridor on ANY corner or midpoint so green turf never pokes through pit tarmac.
        if (inPit(c) || inPit(c + 1) || inPit(d) || inPit(d + 1)) continue;
        const mx = (positions[c * 3] + positions[(d + 1) * 3]) * 0.5;
        const mz = (positions[c * 3 + 2] + positions[(d + 1) * 3 + 2]) * 0.5;
        const midPit = track.getPitLocation(mx, mz);
        if (midPit && midPit.distance <= track.getPitApronWidth(midPit.s) + track.getPitGarageDepth(midPit.s) + 2.2) continue;
        if (track.isPitRoadOpening(mx, mz)) continue;
        if (side > 0) indices.push(c, d + 1, d, c, c + 1, d + 1);
        else indices.push(c, d, d + 1, c, d + 1, c + 1);
      }
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('groundCover', new THREE.Float32BufferAttribute(groundCover, 2));
  geometry.setAttribute('turfFrame', new THREE.Float32BufferAttribute(turfFrame, 4));
  geometry.setAttribute('turfDir', new THREE.Float32BufferAttribute(turfDir, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const fill = new THREE.Mesh(
    geometry,
    sharedMaterial ?? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide }),
  );
  fill.receiveShadow = true;
  fill.name = 'Graded shoulders';
  return fill;
}
