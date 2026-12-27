import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function batchCarMeshes(root: THREE.Group, pivots: THREE.Object3D[]): void {
  const batches = new Map<THREE.Object3D, Map<string, THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]>>();
  const anchors = new Set<THREE.Object3D>([root, ...pivots]);
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)
        || object.material.transparent || !object.visible) return;
    const mesh = object as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    let anchor = mesh.parent!;
    while (!anchors.has(anchor)) anchor = anchor.parent!;
    let byMaterial = batches.get(anchor);
    if (!byMaterial) batches.set(anchor, byMaterial = new Map());
    const key = [mesh.material.id, mesh.castShadow, mesh.receiveShadow, mesh.renderOrder,
      Object.keys(mesh.geometry.attributes).sort().join(',')].join(':');
    let meshes = byMaterial.get(key);
    if (!meshes) byMaterial.set(key, meshes = []);
    meshes.push(mesh);
  });

  const inverse = new THREE.Matrix4();
  const transform = new THREE.Matrix4();
  for (const [anchor, byMaterial] of batches) {
    inverse.copy(anchor.matrixWorld).invert();
    for (const meshes of byMaterial.values()) {
      if (meshes.length < 2) continue;
      const geometries = meshes.map((mesh) => {
        transform.multiplyMatrices(inverse, mesh.matrixWorld);
        const geometry = mesh.geometry.clone().applyMatrix4(transform);
        if (!geometry.index) {
          const count = geometry.getAttribute('position').count;
          geometry.setIndex(new THREE.Uint32BufferAttribute(Uint32Array.from({ length: count }, (_, i) => i), 1));
        }
        const index = geometry.index!;
        // Mirrored parts now inherit the same transform as the rest of the batch.
        if (transform.determinant() < 0) {
          for (let i = 0; i < index.count; i += 3) {
            const b = index.getX(i + 1);
            index.setX(i + 1, index.getX(i + 2));
            index.setX(i + 2, b);
          }
        }
        return geometry;
      });
      const merged = mergeGeometries(geometries);
      if (!merged) continue;
      merged.computeBoundingSphere();

      const source = meshes[0];
      const batch = new THREE.Mesh(merged, source.material);
      batch.castShadow = source.castShadow;
      batch.receiveShadow = source.receiveShadow;
      batch.renderOrder = source.renderOrder;
      anchor.add(batch);
      for (const mesh of meshes) mesh.removeFromParent();
    }
  }

  // Empty assembly groups can no longer affect the rendered model.
  const empty: THREE.Object3D[] = [];
  root.traverse((object) => {
    if (!anchors.has(object) && !(object instanceof THREE.Mesh)) empty.push(object);
  });
  for (let i = empty.length - 1; i >= 0; i--) {
    if (empty[i].children.length === 0) empty[i].removeFromParent();
  }
}
