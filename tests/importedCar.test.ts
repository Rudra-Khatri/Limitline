import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { expect, it, vi } from 'vitest';
import { loadImportedCar } from '../src/graphics/importedCar';
import { GT_ROSTER } from '../src/physics/gtRoster';
import { GT_R_SPEC } from '../src/physics/vehicleConfig';

it('renders GT-R window glass without a transmission pass', async () => {
  const glass = new THREE.MeshPhysicalMaterial({
    name: 'SUMOVehicle_Exterior_mm_windows1', transmission: 1, transparent: true, side: THREE.DoubleSide,
  });
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), glass));
  const loader = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene } as GLTF);
  try {
    const visual = (await loadImportedCar(GT_R_SPEC))();
    let window: THREE.Mesh | undefined;
    visual.mount.traverse(node => { if (node instanceof THREE.Mesh) window = node; });
    expect(window?.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(window?.material).not.toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(window?.material).toMatchObject({ transparent: true, forceSinglePass: true, depthWrite: false });
    expect(window?.castShadow).toBe(false);
  } finally {
    loader.mockRestore();
  }
});

it('preserves the body dimensions when baking a quantized GT model into metres', async () => {
  const [spec, , model] = GT_ROSTER[0];
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const encoded = Int16Array.from(geometry.getAttribute('position').array, value => Math.round(value * 32767));
  geometry.setAttribute('position', new THREE.BufferAttribute(encoded, 3, true));
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial()));
  const loader = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene } as GLTF);
  try {
    const visual = (await loadImportedCar(spec, { ...model, scale: 4 }))();
    const size = new THREE.Box3().setFromObject(visual.mount).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(4);
    expect(size.y).toBeCloseTo(4);
    expect(size.z).toBeCloseTo(4);
  } finally {
    loader.mockRestore();
  }
});

it('attaches one opponent rig at a time and avoids switching back at the same distance', async () => {
  const scene = new THREE.Group();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: 'SUMOVehicle_Exterior_mm_ext1' })));
  const loader = vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockResolvedValue({ scene } as GLTF);
  try {
    const car = (await loadImportedCar(GT_R_SPEC))('opponent');
    const standard = car.mount.children[0];
    car.selectDetail!(8);
    const full = car.mount.children[0];
    expect(full).not.toBe(standard);
    car.selectDetail!(19.5);
    expect(car.mount.children[0]).toBe(full);
    car.selectDetail!(9, false);
    expect(car.mount.children[0]).toBe(standard);
    car.selectDetail!(120);
    expect(car.mount.children).toHaveLength(1);
    expect(car.mount.children[0]).not.toBe(standard);
    car.selectDetail!(8);
    expect(car.mount.children[0]).toBe(full);
  } finally {
    loader.mockRestore();
  }
});
