import * as THREE from 'three';

export const VALLEY_LAKE = { x: 415, z: -245, radius: 115, waterY: 0.3 };

function shoreShape(angle: number): number {
  return 1 + 0.11 * Math.sin(angle * 3 + 0.5) + 0.07 * Math.cos(angle * 5 - 0.8);
}

export function lakeDistance(x: number, z: number): number {
  const dx = (x - VALLEY_LAKE.x) / VALLEY_LAKE.radius;
  const dz = (z - VALLEY_LAKE.z) / (VALLEY_LAKE.radius * 0.70);
  const distanceSq = dx * dx + dz * dz;
  return distanceSq > 4 ? 2 : Math.sqrt(distanceSq) / shoreShape(Math.atan2(dz, dx));
}

export function buildValleyLake(): THREE.Mesh {
  const { x, z, radius, waterY } = VALLEY_LAKE;
  // The terrain rises through this disk, giving the shoreline the shape of the actual basin.
  const geometry = new THREE.CircleGeometry(radius * 1.11, 64).rotateX(-Math.PI / 2);
  const positions = geometry.getAttribute('position');
  for (let i = 1; i < positions.count; i++) {
    const localX = positions.getX(i);
    const localZ = positions.getZ(i);
    const shape = shoreShape(Math.atan2(localZ, localX));
    positions.setXYZ(i, localX * shape, 0, localZ * shape * 0.70);
  }
  const water = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    color: 0x355d68,
    roughness: 0.28,
    metalness: 0.20,
    envMapIntensity: 0.85,
  }));
  water.name = 'Valdoro infield lake';
  water.position.set(x, waterY, z);
  return water;
}
