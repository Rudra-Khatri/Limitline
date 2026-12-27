import { BufferAttribute, BufferGeometry, Ray, Vector3, type Box3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { TrackSamplePoint } from './trackSpline';

const ray = new Ray(new Vector3(), new Vector3(0, -1, 0));
const a = new Vector3(), b = new Vector3(), c = new Vector3(), hit = new Vector3();

// Recover the spline station on lost contact and stacked decks. Keep analytic
// banking, kerbs, pit transitions and tyre material evaluation in queryGround.
export function wheelSurface(samples: readonly TrackSamplePoint[]) {
  const geometry = new BufferGeometry();
  const positions = new BufferAttribute(new Float32Array(samples.length * 6), 3);
  const indices = new BufferAttribute(new Uint32Array(samples.length * 6), 1);
  for (let i = 0; i < samples.length; i++) {
    const { pos, right, halfWidth, bankingRad } = samples[i];
    const j = i * 2, k = (j + 2) % positions.count;
    for (let side = 0; side < 2; side++) {
      const offset = (side ? 1 : -1) * halfWidth;
      positions.setXYZ(j + side, pos.x + right.x * offset,
        pos.y + Math.sin(bankingRad) * offset, pos.z + right.z * offset);
    }
    // Both triangles start at a vertex of station i even after BVH sorting.
    indices.array.set([j, j + 1, k, j + 1, k + 1, k], 6 * i);
  }
  geometry.setAttribute('position', positions);
  geometry.setIndex(indices);
  const tree = new MeshBVH(geometry);
  let best = -1, distance = Infinity, reference = 0;
  const callbacks = {
    intersectsBounds(box: Box3) {
      const { x, z } = ray.origin;
      return x >= box.min.x && x <= box.max.x && z >= box.min.z && z <= box.max.z &&
        reference + distance >= box.min.y && reference - distance <= box.max.y;
    },
    intersectsRange(start: number, count: number) {
      for (let i = start * 3, end = i + count * 3; i < end; i += 3) {
        a.fromBufferAttribute(positions, indices.getX(i));
        b.fromBufferAttribute(positions, indices.getX(i + 1));
        c.fromBufferAttribute(positions, indices.getX(i + 2));
        if (!ray.intersectTriangle(a, b, c, false, hit)) continue;
        const delta = Math.abs(hit.y - reference);
        if (delta >= distance) continue;
        distance = delta;
        best = indices.getX(i) >> 1;
      }
      return false;
    },
  };
  const top = geometry.boundingBox!.max.y + 1;
  return (x: number, z: number, y: number) => {
    ray.origin.set(x, top, z);
    reference = y;
    best = -1;
    distance = Infinity;
    tree.shapecast(callbacks);
    return best;
  };
}
