import { Group, InstancedMesh, LOD, Matrix4, Mesh, Object3D } from 'three';

const inverse = new Matrix4(), transform = new Matrix4(), instance = new Matrix4();

// Run once after placement. Keep independent culling for distant parts of the circuit.
export function batchTrackside(root: Group) {
  root.updateWorldMatrix(true, true);
  inverse.copy(root.matrixWorld).invert();
  const batches = new Map<string, Mesh[]>();
  function collect(node: Object3D) {
    if (!node.visible) return;
    if (node instanceof LOD) {
      for (const child of node.children) if (child.name === 'Level foundation') collect(child);
      return;
    }
    if (node instanceof Mesh && !node.children.length && node.type !== "SkinnedMesh" &&
        !node.morphTargetInfluences && !Array.isArray(node.material) && !node.material.transparent &&
        !node.customDepthMaterial && !node.customDistanceMaterial &&
        node.onBeforeRender === Object3D.prototype.onBeforeRender &&
        (!(node instanceof InstancedMesh) || (node.count === 1 && !node.instanceColor))) {
      const m = node.matrixWorld.elements;
      const size = node.name === 'Level foundation' ? 600 : 96;
      const key = [node.geometry.id, node.material.id, node.castShadow, node.receiveShadow,
        node.layers.mask, node.renderOrder, Math.floor(m[12]/size), Math.floor(m[14]/size)].join('/');
      const list = batches.get(key);
      if (list) list.push(node);
      else batches.set(key, [node]);
    }
    for (const child of node.children) collect(child);
  }
  collect(root);
  for (const list of batches.values()) {
    if (list.length < 2) continue;
    const first = list[0];
    const batch = new InstancedMesh(first.geometry, first.material, list.length);
    batch.name = first.name;
    batch.castShadow = first.castShadow;
    batch.receiveShadow = first.receiveShadow;
    batch.layers.mask = first.layers.mask;
    batch.renderOrder = first.renderOrder;
    list.forEach((mesh, i) => {
      transform.multiplyMatrices(inverse, mesh.matrixWorld);
      if (mesh instanceof InstancedMesh) {
        mesh.getMatrixAt(0, instance);
        transform.multiply(instance);
        mesh.dispose();
      }
      batch.setMatrixAt(i, transform);
      mesh.removeFromParent();
    });
    root.add(batch);
  }
}
