import * as THREE from 'three';

const wheelTransform = new THREE.Matrix4();

// Split GLB wheel primitives have different UV seams and index counts. Use
// multi-draw per material, preserving independent steering, spin and travel.
export function batchWheelParts(mount: THREE.Group, spins: THREE.Object3D[]) {
  const sets = new Map<THREE.Material, THREE.Mesh[]>();
  const links = spins.map(() => [] as { batch: THREE.BatchedMesh; id: number }[]);
  for (const spin of spins) {
    for (const part of spin.children) {
      if (!(part instanceof THREE.Mesh) || Array.isArray(part.material) ||
          part.material.transparent || !part.geometry.index || part.name || !part.visible) continue;
      if (!sets.has(part.material)) sets.set(part.material, []);
      sets.get(part.material)!.push(part);
    }
  }
  for (const [material, parts] of sets) {
    if (parts.length < 2) continue;
    const vertices = parts.reduce((sum, p) => sum + p.geometry.attributes.position.count, 0);
    const indices = parts.reduce((sum, p) => sum + p.geometry.index!.count, 0);
    const batch = new THREE.BatchedMesh(parts.length, vertices, indices, material);
    batch.name = 'Wheel batch ' + material.name;
    batch.castShadow = parts[0].castShadow;
    batch.receiveShadow = parts[0].receiveShadow;
    batch.sortObjects = false;
    batch.frustumCulled = false;
    for (const part of parts) {
      const id = batch.addInstance(batch.addGeometry(part.geometry));
      links[spins.indexOf(part.parent!)].push({batch, id});
      part.removeFromParent();
    }
    mount.add(batch);
  }
  function sync(i: number) {
    const spin = spins[i], wheel = spin.parent!;
    wheel.updateMatrix();
    spin.updateMatrix();
    wheelTransform.multiplyMatrices(wheel.matrix, spin.matrix);
    for (const {batch, id} of links[i]) {
      batch.setMatrixAt(id, wheelTransform);
      batch.setVisibleAt(id, spin.visible);
    }
  }
  for (let i = 0; i < links.length; i++) sync(i);
  return sync;
}
