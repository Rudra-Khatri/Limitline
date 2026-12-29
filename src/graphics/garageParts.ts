import { setModelTextureSpaces } from './textureSpaces';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';

type WheelModel = 'alloy-wheel-rim' | 'car-wheel-and-tire';
interface WheelDesign {
  id: string;
  name: string;
  spokes: number;
  sweep: number;
  width: number;
  split?: boolean;
  model?: WheelModel;
}

export const GARAGE_WHEELS: readonly WheelDesign[] = [
  { id: 'oem', name: 'Factory wheels', spokes: 0, sweep: 0, width: 0 },
  { id: 'apex-5', name: 'Apex 5', spokes: 5, sweep: 0, width: .18 },
  { id: 'forge-6', name: 'Forge 6', spokes: 6, sweep: 0, width: .14 },
  { id: 'vector-7', name: 'Vector 7', spokes: 7, sweep: .28, width: .11 },
  { id: 'sprint-8', name: 'Sprint 8', spokes: 8, sweep: -.14, width: .11 },
  { id: 'enduro-9', name: 'Enduro 9', spokes: 9, sweep: .16, width: .09 },
  { id: 'grid-10', name: 'Grid 10', spokes: 10, sweep: 0, width: .065 },
  { id: 'touring-12', name: 'Touring 12', spokes: 12, sweep: 0, width: .055 },
  { id: 'velocity-15', name: 'Velocity 15', spokes: 15, sweep: .12, width: .042 },
  { id: 'split-5', name: 'Split 5', spokes: 5, sweep: 0, width: .11, split: true },
  { id: 'track-y6', name: 'Track Y6', spokes: 6, sweep: -.12, width: .082, split: true },
  { id: 'mesh-y8', name: 'Mesh Y8', spokes: 8, sweep: .14, width: .059, split: true },
  { id: 'classic-4', name: 'Classic 4', spokes: 4, sweep: 0, width: .23 },
  { id: 'alloy-rim', name: 'Machined Split', spokes: 5, sweep: 0, width: .11, split: true, model: 'alloy-wheel-rim' },
  { id: 'twin-wheel', name: 'Twin-Spoke Assembly', spokes: 7, sweep: 0, width: .09, split: true, model: 'car-wheel-and-tire' },
];

export const WHEEL_FINISHES = [
  ['Graphite', 0x424957], ['Satin Black', 0x21252a], ['Brushed Silver', 0xb0b8bd],
  ['Championship Gold', 0xbc8945], ['Dark Bronze', 0x806048], ['Pearl White', 0xdce4e7],
] as const;

export interface GarageParts {
  wheel: string;
  finish: number;
}

export function resolveGarageParts(parts?: GarageParts): GarageParts {
  return {
    wheel: GARAGE_WHEELS.some(wheel => wheel.id === parts?.wheel) ? parts!.wheel : 'oem',
    finish: WHEEL_FINISHES[parts?.finish ?? -1] ? parts!.finish : 0,
  };
}

const models = new Map<WheelModel, Promise<THREE.Group>>();
function wheelModel(id: WheelModel): Promise<THREE.Group> {
  let promise = models.get(id);
  if (!promise) {
    promise = new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}assets/parts/${id}.glb`).then(({ scene }) => {
      setModelTextureSpaces(scene);
      if (id === 'alloy-wheel-rim') scene.rotateY(Math.PI / 2);
      scene.updateMatrixWorld(true);
      return scene;
    }).catch(error => { models.delete(id); throw error; });
    models.set(id, promise);
  }
  return promise;
}

function spindle(radius: number, width: number, x: number, inner: number, outer: number) {
  const profile = [
    [inner, x - width * .5], [outer * .99, x - width * .5], [outer, x - width * .35],
    [outer, x + width * .35], [outer * .99, x + width * .5], [inner, x + width * .5], [inner, x - width * .5],
  ].map(([r, y]) => new THREE.Vector2(radius * r, y));
  return new THREE.LatheGeometry(profile, 48).rotateZ(-Math.PI / 2);
}

function makeRim(radius: number, width: number, design: WheelDesign) {
  const outer = width * .5;
  const rim = spindle(radius, width * .85, 0, .66, .737);
  const lip = spindle(radius, width * .13, outer * .91, .70, .758);
  const hub = new THREE.CylinderGeometry(radius * .265, radius * .309, width * .21, 32)
    .rotateZ(-Math.PI / 2).translate(outer * .77, 0, 0);
  const count = design.split ? design.spokes * 2 : design.spokes;
  const spokes = Array.from({ length: count }, (_, index) => {
    const direction = design.split ? (index % 2 ? -.24 : .24) : 0;
    const angle = 2 * Math.PI * (design.split ? Math.floor(index / 2) : index) / design.spokes;
    const s = new THREE.Shape();
    s.moveTo(.18, -design.width * .42);
    s.lineTo(.37, direction * .43 - design.width * .48);
    s.lineTo(.717, direction + design.sweep * .38 - design.width * .30);
    s.lineTo(.716, direction + design.sweep * .38 + design.width * .30);
    s.lineTo(.35, direction * .43 + design.width * .48);
    s.lineTo(.18, design.width * .42);
    s.closePath();
    return new THREE.ExtrudeGeometry(s, { depth: .065, bevelSize: .012, bevelThickness: .018, bevelSegments: 1 })
      .scale(radius, radius, radius).rotateY(Math.PI / 2).rotateX(angle).translate(outer * .74, 0, 0);
  });
  const segments = [rim, lip, hub].map(geometry => {
    const segment = geometry.toNonIndexed();
    geometry.dispose();
    return segment;
  }).concat(spokes);
  const merged = mergeGeometries(segments)!;
  segments.forEach(segment => segment.dispose());
  return merged;
}

function fitting(spin: THREE.Object3D, radius: number, fallbackWidth: number) {
  spin.updateWorldMatrix(true, true);
  const inverse = spin.matrixWorld.clone().invert();
  const bounds = new THREE.Box3();
  const m = new THREE.Matrix4();
  spin.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !object.geometry.getAttribute('position')) return;
    object.geometry.computeBoundingBox();
    bounds.union(object.geometry.boundingBox.clone().applyMatrix4(m.multiplyMatrices(inverse, object.matrixWorld)));
  });
  const width = bounds.max.x - bounds.min.x;
  return {
    width: Number.isFinite(width) && width > .09 ? THREE.MathUtils.clamp(width, .18, .48) : fallbackWidth,
    center: Number.isFinite(width) && width > .09 ? THREE.MathUtils.clamp((bounds.min.x + bounds.max.x) * .5, -.08, .08) : 0,
    radius,
  };
}

function importedWheel(template: THREE.Group, size: ReturnType<typeof fitting>, full: boolean, finish: number) {
  const model = template.clone(true);
  const box = new THREE.Box3().setFromObject(model);
  const extent = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const container = new THREE.Group();
  model.position.sub(center);
  const diameter = size.radius * (full ? 2 : 1.49);
  container.scale.set(full ? size.width / extent.x : size.width * .46 / extent.x, diameter / extent.y, diameter / extent.z);
  container.add(model);
  if (!full) container.position.x = size.width * .28;
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = object.receiveShadow = true;
    if (!full && object.material instanceof THREE.MeshStandardMaterial) {
      object.material = object.material.clone();
      object.material.color.setHex(finish).lerp(new THREE.Color(0xffffff), .22);
      object.userData.ownedGarageMaterial = true;
    }
  });
  return container;
}

export function mountGarageParts(
  spins: THREE.Object3D[], spec: VehiclePhysicalSpec,
) {
  const factorySpins = spins.map(spin => spin.children.slice());
  const sizes = spins.map((spin, i) => fitting(spin, i < 2 ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM, i < 2 ? .30 : .31));
  const mounted = spins.map(() => new THREE.Group());
  let last = '';
  let revision = 0;
  let active: Promise<void> = Promise.resolve();
  spins.forEach((spin, index) => {
    mounted[index].name = 'workshop-wheel';
    spin.add(mounted[index]);
  });

  return (selection?: GarageParts): Promise<void> => {
    const parts = resolveGarageParts(selection);
    const key = `${parts.wheel}:${parts.finish}`;
    if (last === key) return active;
    last = key;
    const request = ++revision;
    active = (async () => {
      const design = GARAGE_WHEELS.find(wheel => wheel.id === parts.wheel)!;
      const full = design.model === 'car-wheel-and-tire';
      const source = design.model ? await wheelModel(design.model).catch(() => null) : null;
      if (request !== revision) return;
      if (design.model && !source) last = '';
      const finish = WHEEL_FINISHES[parts.finish][1];
      for (let i = 0; i < sizes.length; i++) {
        const side = i % 2 ? 1 : -1;
        const size = sizes[i];
        const mount = mounted[i];
        mount.traverse(object => {
          if (!(object instanceof THREE.Mesh)) return;
          if (object.userData.ownedGarageGeometry) object.geometry.dispose();
          if (object.userData.ownedGarageMaterial) object.material.dispose();
        });
        mount.clear();
        const custom = design.id !== 'oem';
        factorySpins[i].forEach(object => object.visible = !custom);
        mount.position.x = size.center;
        mount.rotation.y = side === 1 ? 0 : Math.PI;
        if (custom) {
          const fitted = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
            const mesh = new THREE.Mesh(geometry, material);
            mesh.castShadow = mesh.receiveShadow = true;
            mesh.userData.ownedGarageMaterial = mesh.userData.ownedGarageGeometry = true;
            mount.add(mesh);
          };
          if (!source || !full) {
            const tyre = spindle(size.radius, size.width, 0, .72, 1);
            fitted(tyre, new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: .91 }));
          }
          if (source) mount.add(importedWheel(source, size, full, finish));
          else fitted(makeRim(size.radius, size.width, design), new THREE.MeshStandardMaterial({ color: finish, metalness: .78, roughness: .26 }));
          if (!full || !source) {
            const disc = new THREE.CylinderGeometry(size.radius * .56, size.radius * .56, .014, 40)
              .rotateZ(-Math.PI / 2).translate(size.width * .19, 0, 0);
            fitted(disc, new THREE.MeshStandardMaterial({ color: 0x66666a, metalness: .73, roughness: .42 }));
          }
        }
      }
    })();
    return active;
  };
}
