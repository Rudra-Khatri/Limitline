import { finishBodywork, setMaterialPaintFinish, type PaintFinish } from './paint';
import { telemetryDisplay } from './telemetryDisplay';
import { setModelTextureSpaces } from './textureSpaces';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import type { VehicleTelemetry } from '../core/types';
import type { GtModel } from '../physics/gtRoster';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';
import { bodyDamage } from './bodyDamage';
import { batchCarMeshes } from './carBatch';
import { createDecalTexture, createVehiclePaint, type Livery } from './livery';
import { filterCarSpecular } from './specularAntialiasing';
import { bakeCarVertexAo, ensureVertexColorAttribute } from './vertexAo';
import { mountGarageParts } from './garageParts';
import { createBrakeGlow, isBrakeDisc } from './brakeGlow';
import { getCarKtx2Loader } from './ktx2';

type Detail = 'player' | 'opponent' | 'ghost';
type RigDetail = 'player' | 'opponent' | 'distant';
type Surface = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
type CarMesh = THREE.Mesh<THREE.BufferGeometry, Surface>;
export type CarVisualFactory = (detail?: Detail) => ImportedVehicleVisual;

export interface ImportedVehicleVisual {
  mount: THREE.Group;
  selectDetail?: (distance: number, allowFull?: boolean) => void;
  wheelContacts: readonly THREE.Vector3[];
  update: (telemetry: VehicleTelemetry, dt: number, spin?: number[]) => void;
  adjustWheelTravel: (wheel: number, adjustmentM: number) => void;
  restoreBody?: () => void;
  setGhostVisibility?: (amount: number) => void;
  setWheelsVisible: (visible: boolean) => void;
  setCompoundColor: (color: number) => void;
  setLivery: (livery: Livery | null, team?: { color: number; accent: number }, onFitted?: () => void) => void;
  waitForLivery?: () => Promise<void>;
}

const WHEEL_NAMES = ['wheel-front-left', 'wheel-front-right', 'wheel-rear-left', 'wheel-rear-right'];
const spinAxis = new THREE.Vector3(1, 0, 0);
const steeringAxis = new THREE.Vector3(0, 0.12, -1).normalize();

export function wheelPivots(spec: VehiclePhysicalSpec) {
  return WHEEL_NAMES.map((_, index) => {
    const front = index < 2;
    const side = index % 2 ? 1 : -1;
    const track = front ? spec.frontTrackM : spec.rearTrackM;
    const radius = front ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM;
    return new THREE.Vector3(side * track * 0.5, radius - spec.cgHeightM,
      front ? -spec.frontAxleFromCgM : spec.rearAxleFromCgM);
  });
}

export function createWheelHubs(root: THREE.Group, wheels: THREE.Vector3[]) {
  return wheels.map((position, index) => {
    const hub = new THREE.Group();
    hub.name = WHEEL_NAMES[index];
    hub.position.copy(position);
    const spin = new THREE.Group();
    spin.name = 'spin';
    hub.add(spin);
    root.add(hub);
    return { hub, spin };
  });
}

function fitSource(spec: VehiclePhysicalSpec) {
  const sourceFrontZ = -1.382191;
  const sourceWheelbase = 2.794078;
  const sourceTreadHeight = 0.03035;
  const units = 100;
  const scaleZ = spec.wheelbaseM / sourceWheelbase;
  const fit = new THREE.Matrix4().makeRotationY(Math.PI);
  fit.premultiply(new THREE.Matrix4().makeScale(units, units, units * scaleZ));
  fit.setPosition(0, -spec.cgHeightM - sourceTreadHeight, -spec.frontAxleFromCgM - sourceFrontZ * scaleZ);
  return fit;
}

function geometrySubset(
  source: THREE.BufferGeometry,
  indices: Uint32Array,
  ratio: number,
  error: number,
  flexibleSeams = false,
  clusterSmallParts = false,
): THREE.BufferGeometry {
  const positions = source.getAttribute('position');
  if (MeshoptSimplifier.supported && ratio < 1 && indices.length > 72) {
    const target = Math.max(72, Math.floor(indices.length * ratio / 3) * 3);
    let packed = positions.array;
    if (!(positions instanceof THREE.BufferAttribute) || !(packed instanceof Float32Array)) {
      packed = new Float32Array(positions.count * 3);
      for (let i = 0; i < positions.count; i++) {
        packed[i * 3] = positions.getX(i);
        packed[i * 3 + 1] = positions.getY(i);
        packed[i * 3 + 2] = positions.getZ(i);
      }
    }
    let [simplified] = MeshoptSimplifier.simplify(indices, packed, 3, target, error,
      flexibleSeams ? ['Permissive', 'RegularizeLight'] : undefined);
    if (clusterSmallParts && simplified.length > target * 1.4) {
      // Distant, solid-color trim contains rivets, seams and tyre grooves too small
      // for a pixel. Cap the clustering error in world units around the silhouette.
      const maxError = 0.018 / Math.max(0.1, MeshoptSimplifier.getScale(packed, 3));
      const [clustered] = MeshoptSimplifier.simplifySloppy(simplified, packed, 3, null, target, maxError);
      if (clustered.length >= Math.min(target, 36)) simplified = clustered;
    }
    if (simplified.length >= 3) indices = simplified;
  }
  const map = new Map<number, number>();
  const used: number[] = [];
  let next = 0;
  const remapped = indices.map(index => {
    const existing = map.get(index);
    if (existing !== undefined) return existing;
    map.set(index, next);
    used.push(index);
    return next++;
  });
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) {
    const data = new Float32Array(used.length * attribute.itemSize);
    for (let i = 0; i < used.length; i++) {
      for (let j = 0; j < attribute.itemSize; j++) {
        data[i * attribute.itemSize + j] = attribute.getComponent(used[i], j);
      }
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(data, attribute.itemSize));
  }
  geometry.setIndex(used.length <= 65536
    ? new THREE.Uint16BufferAttribute(remapped, 1)
    : new THREE.Uint32BufferAttribute(remapped, 1));
  return geometry;
}

function splitTriangles(index: Uint32Array, bucketFor: (a: number, b: number, c: number) => number, count: number) {
  const buckets: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2];
    buckets[bucketFor(a, b, c)].push(a, b, c);
  }
  return buckets.map(bucket => Uint32Array.from(bucket));
}

function getGtWheel(mesh: CarMesh) {
  const ancestors = ['group4', 'group3', 'group1', 'group2'];
  for (let parent = mesh.parent; parent; parent = parent.parent) {
    const index = ancestors.indexOf(parent.name);
    if (index !== -1) return index;
  }
  return -1;
}

function finishPaint(material: THREE.MeshStandardMaterial): void {
  finishBodywork(material);
  material.roughnessMap = material.metalnessMap = null;
  material.vertexColors = true;
}

function cockpitFinish(source: Surface) {
  const mat = source instanceof THREE.MeshStandardMaterial
    ? new THREE.MeshStandardMaterial().copy(source)
    : new THREE.MeshStandardMaterial({ map: source.map, color: source.color });
  mat.name = 'Matte cockpit ' + source.name;
  mat.roughnessMap = mat.metalnessMap = null;
  mat.roughness = 0.88;
  mat.metalness = 0.02;
  mat.vertexColors = true;
  return mat;
}

function buildRig(source: THREE.Group, spec: VehiclePhysicalSpec, detail: RigDetail) {
  const detailed = detail === 'player';
  const distant = detail === 'distant';
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.name = 'crumple-shell';
  root.add(body);

  const fit = fitSource(spec);
  const wheels = wheelPivots(spec);
  const hubs = createWheelHubs(root, wheels);
  const sourceSteering = new THREE.Vector3(-0.003676, 0.008615, 0.00118);
  const steering = new THREE.Group();
  steering.name = 'steering';
  steering.position.copy(sourceSteering.applyMatrix4(fit));
  root.add(steering);

  const materials = new Map<Surface, Surface>();
  const gtTrim = new THREE.MeshStandardMaterial({ color: 0x24292f, roughness: 0.82, metalness: 0.05, side: THREE.DoubleSide });
  const materialFor = (original: Surface) => {
    let material = materials.get(original);
    if (material) return material;
    material = original instanceof THREE.MeshPhysicalMaterial
      ? new THREE.MeshStandardMaterial().copy(original)
      : original.clone();
    if (material.name === 'SUMOVehicle_Exterior_mm_ext1' && material instanceof THREE.MeshStandardMaterial) finishPaint(material);
    if (material.transparent) {
      material.forceSinglePass = true;
      if (original instanceof THREE.MeshPhysicalMaterial && original.transmission > 0) {
        // Transmission rerenders the opaque scene before drawing the glass.
        material.color.setHex(0x253341);
        material.opacity = 0.42;
        material.depthWrite = false;
        if (material instanceof THREE.MeshStandardMaterial) material.roughness = 0.19;
      }
    }
    if (detailed && !material.transparent && material instanceof THREE.MeshStandardMaterial &&
        material.name !== 'rear_light' &&
        material.name !== 'SUMOVehicle_Exterior_mm_ext1') {
      material.vertexColors = true;
    }
    if (distant && /window|glass_surr/i.test(original.name)) {
      material = new THREE.MeshStandardMaterial({name:'window',color:0x192734});
    } else if (!detailed && /misc|carbon|chassis|cab|window|^glass_surr/i.test(original.name)) {
      material = gtTrim;
    } else if (!detailed && original.name !== 'SUMOVehicle_Exterior_mm_ext1') {
      material = new THREE.MeshStandardMaterial({
        name: material.name, color: material.color, map: material.map, roughness: 0.72, metalness: 0.1,
        emissive: material.emissive, emissiveMap: material.emissiveMap, side: material.side,
        transparent: material.transparent, opacity: material.opacity, alphaTest: material.alphaTest,
        depthWrite: material.depthWrite, forceSinglePass: material.forceSinglePass,
      });
    }
    materials.set(original, material);
    return material;
  };
  const temp = new THREE.Matrix4();
  const rigBodyBox = new THREE.Box3(
    new THREE.Vector3(-spec.rearTrackM * 0.62, -spec.cgHeightM, -spec.frontAxleFromCgM - 0.95),
    new THREE.Vector3(spec.rearTrackM * 0.62, 1.28 - spec.cgHeightM, spec.rearAxleFromCgM + 0.98),
  );
  source.updateMatrixWorld(true);

  source.traverse(object => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    const mesh = object as CarMesh;
    if (!detailed && /_INT_|_BADGES_|_ROTOR_|_BRAKE_CALIPER_/i.test(mesh.name)) return;
    const gtWheel = getGtWheel(mesh);
    const cockpit = /_INT_|dashboard/i.test(mesh.name);
    const material = detailed && cockpit ? cockpitFinish(mesh.material) : materialFor(mesh.material);
    const geometry = mesh.geometry.clone();
    temp.multiplyMatrices(fit, mesh.matrixWorld);
    geometry.applyMatrix4(temp);
    const positions = geometry.getAttribute('position');
    const indices = geometry.index
      ? Uint32Array.from(geometry.index.array)
      : Uint32Array.from({ length: positions.count }, (_, index) => index);
    if (temp.determinant() < 0) {
      for (let i = 0; i < indices.length; i += 3) {
        const b = indices[i + 1];
        indices[i + 1] = indices[i + 2];
        indices[i + 2] = b;
      }
    }

    const makePart = (partIndices: Uint32Array, parent: THREE.Group, center?: THREE.Vector3) => {
      if (!partIndices.length) return;
      const ratio = detailed ? 1 : distant ? 0.035 : 0.085;
      const partGeometry = geometrySubset(geometry, partIndices, ratio, detailed ? 0.015 : distant ? 0.085 : 0.048);
      if (material.name === 'SUMOVehicle_Exterior_mm_ext1') {
        partGeometry.setAttribute('paintSource', partGeometry.getAttribute('position').clone());
      }
      const isWheelPivot = center ? hubs.findIndex(h => h.hub === parent || h.spin === parent) : -1;
      if (detailed && !material.transparent && material.vertexColors && isWheelPivot === -1) {
        bakeCarVertexAo(partGeometry, {
          floorY: -spec.cgHeightM,
          wheels,
          frontRadius: spec.tyreRadiusFrontM,
          rearRadius: spec.tyreRadiusRearM,
          frontWidth: 0.30,
          rearWidth: 0.32,
          bodyBox: rigBodyBox,
        });
      }
      if (center) partGeometry.translate(-center.x, -center.y, -center.z);
      if (detailed && !material.transparent && material.vertexColors && isWheelPivot !== -1) {
        bakeCarVertexAo(partGeometry, {
          floorY: -spec.cgHeightM,
          wheels,
          frontRadius: spec.tyreRadiusFrontM,
          rearRadius: spec.tyreRadiusRearM,
          isWheelLocal: true,
          wheelSide: isWheelPivot % 2 ? 1 : -1,
          wheelRadius: isWheelPivot < 2 ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM,
        });
      }
      const part = new THREE.Mesh(partGeometry, material);
      part.castShadow = !material.transparent && parent !== steering;
      part.receiveShadow = detailed && !material.transparent;
      parent.add(part);
      return part;
    };

    if (gtWheel !== -1) {
      const caliper = mesh.name.includes('BRAKE_CALIPER');
      makePart(indices, caliper ? hubs[gtWheel].hub : hubs[gtWheel].spin, wheels[gtWheel]);
    } else if (mesh.name.includes('_INT_STEERING_WHEEL_')) {
      makePart(indices, steering, steering.position);
    } else {
      makePart(indices, body);
    }
    geometry.dispose();
  });
  batchCarMeshes(root, [body, steering, ...hubs.flatMap(({ hub, spin }) => [hub, spin])]);
  return root;
}

function createVisual(template: THREE.Group, spec: VehiclePhysicalSpec, detail: Detail, brakeDetail = true): ImportedVehicleVisual {
  const mount = template.clone();
  mount.name = spec.name;
  const ghost = detail === 'ghost' ? new THREE.MeshBasicMaterial({
    color: 0x81dcff, transparent: true, opacity: 0.28, depthWrite: false,
  }) : null;
  const damage = ghost ? undefined : bodyDamage(mount.getObjectByName('crumple-shell')!);
  const wheels = WHEEL_NAMES.map(name => mount.getObjectByName(name)!);
  const spins = wheels.map(wheel => wheel.getObjectByName('spin')!);
  const fitGarageParts = detail === 'player' ? mountGarageParts(spins, spec) : undefined;
  const brakeGlow = brakeDetail && !ghost ? spins.map((spin, i) =>
    createBrakeGlow(spin, i < 2 ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM, i % 2 ? 1 : -1)) : [];
  const rims = spins.map(spin => ({ spokes: spin.getObjectByName('rim-spokes'), blur: spin.getObjectByName('rim-blur') }));
  const rest = wheels.map(wheel => wheel.position.clone());
  const wheelContacts = rest.map(position => position.clone());
  const steering = mount.getObjectByName('steering')!;
  const axle = mount.getObjectByName('distant-wheels');
  const lcd = steering.children.find(o => o instanceof THREE.Mesh && o.material.name === 'Matte cockpit generic_lcd');
  const updateDisplay = detail === 'player' && lcd instanceof THREE.Mesh && typeof document !== 'undefined'
    ? telemetryDisplay(lcd, spec.limiterRpm) : undefined;
  const paint = createVehiclePaint(detail === 'opponent');
  const surfaces: { mesh: CarMesh; factory: Surface }[] = [];
  const lights = new Map<Surface, Surface>();
  let decals: THREE.Texture | undefined;
  let paintKey: string | undefined;
  let pendingLivery: Promise<void> = Promise.resolve();

  mount.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    if (ghost) {
      node.material = ghost;
      node.castShadow = node.receiveShadow = false;
      return;
    }
    const mesh = node as CarMesh;
    const original = mesh.material;
    if (original.name === 'SUMOVehicle_Exterior_mm_ext1' || original.name === 'car-paint') {
      ensureVertexColorAttribute(mesh.geometry);
      surfaces.push({ mesh, factory: original });
    }
    const hasEmissive = 'emissive' in original && Boolean(original.emissive && original.emissive.getHex() !== 0);
    const isBrakeLampMat = original.name === 'rear_light'
      || hasEmissive || /brake|tail|rear.?light/i.test(`${mesh.name} ${original.name}`);
    if (isBrakeLampMat) {
      if (!lights.has(original)) lights.set(original, original.clone());
      mesh.material = lights.get(original)!;
    }
  });

  if (!ghost) {
    mount.traverse(object => {
      if (!(object instanceof THREE.Mesh) || !(object.material instanceof THREE.MeshStandardMaterial)) return;
      if (object.material instanceof THREE.MeshPhysicalMaterial) return;
      const material = object.material;
      if (material.normalMap || material.bumpMap) filterCarSpecular(material);
    });
  }

  return {
    mount,
    wheelContacts,
    restoreBody: damage?.restore,
    setGhostVisibility(amount) { if (ghost) ghost.opacity = 0.28 * amount; },
    setWheelsVisible(visible) { for (const spin of spins) spin.visible = visible; if (axle) axle.visible = visible; },
    setCompoundColor() {},
    adjustWheelTravel(index, adjustmentM) { wheels[index].position.y += adjustmentM; },
    setLivery(livery, team, onFitted) {
      if (ghost) return;
      const partsReady = fitGarageParts?.(livery?.parts).then(() => onFitted?.()) ?? Promise.resolve();
      const requestedFinish: PaintFinish = livery?.finish ?? 'metallic';
      if (livery?.factoryPaint) livery = null;
      const artReady = paint.artwork(livery?.artwork, onFitted);
      pendingLivery = Promise.all([partsReady, artReady]).then(() => undefined);
      const key = JSON.stringify([livery?.primary, livery?.accent, livery?.lettering, livery?.pattern, requestedFinish, livery?.number,
        livery?.leftSticker, livery?.rightSticker, livery?.artwork?.hideDecals, team?.color, team?.accent]);
      if (key === paintKey) return;
      paintKey = key;
      decals?.dispose();
      decals = livery && !livery.artwork?.hideDecals ? createDecalTexture(livery) : undefined;
      for (const { mesh, factory } of surfaces) {
        if (livery || team) {
          mesh.material = paint.material;
        } else {
          if (factory instanceof THREE.MeshStandardMaterial) setMaterialPaintFinish(factory, requestedFinish);
          mesh.material = factory;
        }
      }
      paint.set(livery?.primary ?? team?.color ?? 0xa9b2ba, livery?.accent ?? team?.accent ?? 0x293743,
        livery?.pattern ?? (team ? 0 : 4), decals ?? null, requestedFinish);
    },
    waitForLivery() {
      return pendingLivery;
    },
    update(telemetry, dt, spin) {
      damage?.update(telemetry.damage.panels);
      updateDisplay?.(telemetry);
      const handwheelAngle = THREE.MathUtils.clamp(telemetry.steerAngleRad * 13, -Math.PI * 1.5, Math.PI * 1.5);
      steering.quaternion.setFromAxisAngle(steeringAxis, handwheelAngle);
      const rearGlow = telemetry.brake > 0.05 ? 3.8 : 0.8;
      for (const lamp of lights.values()) lamp.emissiveIntensity = rearGlow;
      for (let i = 0; i < wheels.length; i++) {
        const front = i < 2;
        const radius = front ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM;
        const wheel = wheels[i];
        const status = telemetry.wheels[i];
        wheel.position.y = rest[i].y + status.suspensionCompression - 0.026;
        wheel.rotation.y = -status.steerAngleRad;
        wheel.rotation.z = (i % 2 ? .12 : -.12) * telemetry.damage.suspension[i] ** 2;
        if (spin) spins[i].quaternion.setFromAxisAngle(spinAxis, -spin[i]);
        else spins[i].rotateOnAxis(spinAxis, -status.angularVelocity * dt);
        brakeGlow[i]?.(status, dt);
        wheelContacts[i].copy(wheel.position).y -= radius;
        const { spokes, blur } = rims[i];
        if (spokes && blur) {
          blur.visible = Math.abs(status.angularVelocity) > (blur.visible ? 29 : 42) && !status.isLocked;
          spokes.visible = !blur.visible;
        }
      }
    },
  };
}

// Beyond the braking zone, batch the four wheel assemblies together and
// bake small trim colours into vertices. Keep paint, glazing and brake lights
// separate so rivals retain their identity and braking cues.
function packDistantRig(root: THREE.Group) {
  const shell = root.getObjectByName('crumple-shell')!;
  const axle = new THREE.Group();
  axle.name = 'distant-wheels';
  root.add(axle);
  const trim = new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide});
  const glass = new THREE.MeshStandardMaterial({color:0x192734,roughness:.16,metalness:.25});
  const lamp = new THREE.MeshStandardMaterial({name:'rear_light',color:0x6b1016,emissive:0xc71c28});
  const anchors: THREE.Object3D[] = [shell,axle,root.getObjectByName('steering')!];
  root.updateMatrixWorld(true);
  for (const name of WHEEL_NAMES) {
    const hub = root.getObjectByName(name)!;
    anchors.push(hub,hub.getObjectByName('spin')!);
    const parts: THREE.Mesh[] = [];
    hub.traverse(node => { if (node instanceof THREE.Mesh) parts.push(node); });
    for (const part of parts) axle.attach(part);
  }
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    node.castShadow = false;
    const original = node.material as Surface;
    if (original.name === GT_PAINT || original.name === 'SUMOVehicle_Exterior_mm_ext1') return;
    const geometry = node.geometry as THREE.BufferGeometry;
    if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
    const count = geometry.attributes.position.count;
    const colors = geometry.getAttribute('color');
    for (const key of Object.keys(geometry.attributes)) {
      if (key !== 'normal' && key !== 'position') geometry.deleteAttribute(key);
    }
    if (/rear_light|brake.?light|tail.?light/i.test(original.name)) node.material = lamp;
    else if (/glass|glazing|window/i.test(original.name)) node.material = glass;
    else {
      const data = new Float32Array(count*3);
      for (let i=0;i<count;i++) {
        data[i*3] = original.color.r*(colors?.getX(i) ?? 1);
        data[i*3+1] = original.color.g*(colors?.getY(i) ?? 1);
        data[i*3+2] = original.color.b*(colors?.getZ(i) ?? 1);
      }
      geometry.setAttribute('color',new THREE.BufferAttribute(data,3));
      node.material = trim;
    }
  });
  batchCarMeshes(root,anchors);
  for (const node of axle.children) { node.updateMatrix(); node.matrixAutoUpdate = false; }
  return root;
}

// Only attach the active rig. Three otherwise updates the world matrices of
// invisible LOD children too. Switch before suspension and wheel fitting.
function opponentLod(levels: ImportedVehicleVisual[]): ImportedVehicleVisual {
  const mount = new THREE.Group();
  const thresholds = [19, 40, 90];
  let current = 1;
  mount.add(levels[current].mount);
  const angles = [0,0,0,0];
  return {
    mount,
    get wheelContacts() { return levels[current].wheelContacts; },
    selectDetail(distance,allowFull=true) {
      let next = current;
      while (next < thresholds.length && distance > thresholds[next]*1.08) next++;
      while (next > 0 && distance < thresholds[next-1]*0.92) next--;
      if (!allowFull && next === 0) next = 1;
      if (next === current) return;
      mount.remove(levels[current].mount);
      current = next;
      mount.add(levels[current].mount);
    },
    restoreBody() { for (const level of levels) level.restoreBody?.(); },
    update(telemetry,dt,spin) {
      for (let i=0;i<4;i++) angles[i] = spin ? spin[i] : (angles[i]+telemetry.wheels[i].angularVelocity*dt)%(2*Math.PI);
      levels[current].update(telemetry,dt,angles);
    },
    adjustWheelTravel(index,amount) { levels[current].adjustWheelTravel(index,amount); },
    setWheelsVisible(visible) { for (const level of levels) level.setWheelsVisible(visible); },
    setCompoundColor(color) { for (const level of levels) level.setCompoundColor(color); },
    setLivery(livery,team) { for (const level of levels) level.setLivery(livery,team); },
  };
}

const GT_PAINT = 'car-paint';

function buildRosterGtRig(source: THREE.Group, spec: VehiclePhysicalSpec, model: GtModel, detail: RigDetail): THREE.Group {
  const root = new THREE.Group();
  const shell = new THREE.Group();
  shell.name = 'crumple-shell';
  const steering = new THREE.Group();
  steering.name = 'steering';
  root.add(shell, steering);
  source.updateMatrixWorld(true);

  const fit = new THREE.Matrix4().makeRotationY(model.yaw);
  fit.scale(new THREE.Vector3().setScalar(model.scale));
  const sourcePivots = model.wheelCenters.map(center => new THREE.Vector3(...center).applyMatrix4(fit));
  const front = sourcePivots[0].clone().add(sourcePivots[1]).multiplyScalar(0.5);
  const offset = new THREE.Vector3(-front.x, spec.tyreRadiusFrontM - spec.cgHeightM - front.y,
    -spec.frontAxleFromCgM - front.z);
  fit.setPosition(offset);
  sourcePivots.forEach(pivot => pivot.add(offset));
  const hubs = createWheelHubs(root, wheelPivots(spec));
  if (model.steeringCenter) steering.position.fromArray(model.steeringCenter).applyMatrix4(fit);

  const player = detail === 'player';
  const distant = detail === 'distant';
  const palette = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.1 });
  const darkGlass = new THREE.MeshStandardMaterial({ color: 0x16222e, roughness: 0.08, metalness: 0.36, envMapIntensity: 1.45 });
  const materials = new Map<Surface, Surface>();
  const materialFor = (original: Surface): Surface => {
    const existing = materials.get(original);
    if (existing) return existing;
    const painted = original.name === GT_PAINT;
    let material: Surface;
    if (player) {
      const transmissive = original instanceof THREE.MeshPhysicalMaterial && original.transmission > 0;
      const glass = transmissive || (original.transparent && /window|glazing|clear.?glass|glass_out/i.test(original.name)
        && !/int_|emissive|light/i.test(original.name));
      material = painted ? new THREE.MeshStandardMaterial().copy(original as THREE.MeshStandardMaterial) : glass || original.name === 'rear_light'
        ? original.clone() : original;
      if (painted && material instanceof THREE.MeshStandardMaterial) finishPaint(material);
      if (glass && material instanceof THREE.MeshStandardMaterial) {
        // One smooth dielectric reflection for glazing. A second coat would
        // reflect the same environment again on top of the window.
        if (material instanceof THREE.MeshPhysicalMaterial) {
          material.transmission = 0;
          material.clearcoat = 0;
          material.specularIntensity = 1;
        }
        if (transmissive) {
          material.transparent = true;
          material.opacity = 0.46;
          material.depthWrite = false;
        }
        material.roughness = 0.06;
        material.metalness = 0.14;
        material.envMapIntensity = 1.6;
        if (!material.map) material.color.setHex(0x1f3040);
      }
      if (original.name === 'rear_light') {
        material.name = 'rear_light';
        material.emissive.setHex(0xc71c28);
      }
      if (!painted && !glass && !material.transparent && original.name !== 'rear_light' &&
          material instanceof THREE.MeshStandardMaterial) {
        material.vertexColors = true;
      }
    } else if (/glass|glazing|window/i.test(original.name)) {
      material = darkGlass;
    } else if (original.name === 'rear_light' || (!distant && original.emissive?.getHex() > 0)) {
      material = new THREE.MeshStandardMaterial({
        name: 'rear_light',
        color: original.color,
        roughness: 0.45,
        metalness: 0.0,
        emissive: original.name === 'rear_light' || !('emissive' in original) || !original.emissive ? 0xc71c28 : original.emissive,
      });
    } else if (painted || (!distant && isBrakeDisc(original.name)) || /stripe|^race_|^paint_|decal|number panels/i.test(original.name)) {
      material = new THREE.MeshStandardMaterial({
        name: original.name, color: original.color, map: original.map, roughness: 0.55, metalness: 0.1, side: original.side,
        alphaTest: original.alphaTest, transparent: original.transparent, depthWrite: original.depthWrite,
      });
    } else {
      material = palette;
    }
    if (painted) {
      material.name = GT_PAINT;
      if (material instanceof THREE.MeshStandardMaterial) finishPaint(material);
    }
    materials.set(original, material);
    return material;
  };

  const transform = new THREE.Matrix4();
  const rosterWheels = wheelPivots(spec);
  const rosterBodyBox = new THREE.Box3(
    new THREE.Vector3(-spec.rearTrackM * 0.62, -spec.cgHeightM, -spec.frontAxleFromCgM - 0.95),
    new THREE.Vector3(spec.rearTrackM * 0.62, 1.28 - spec.cgHeightM, spec.rearAxleFromCgM + 0.98),
  );
  source.traverse(object => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    const mesh = object as CarMesh;
    const sourceMaterial = mesh.material;
    const partName = String(mesh.userData.limitlinePart ?? '');
    const fixedWheelPart = partName.includes('-fixed');
    const isSteering = partName === 'steering';
    if (partName === 'omit' || (!player && (fixedWheelPart || partName === 'interior' || isSteering))) return;
    const material = player && (isSteering || partName === 'interior') && !sourceMaterial.transparent
      ? cockpitFinish(sourceMaterial) : materialFor(sourceMaterial);
    transform.multiplyMatrices(fit, mesh.matrixWorld);
    const geometry = mesh.geometry.clone().applyMatrix4(transform);
    const positions = geometry.getAttribute('position');
    const indices = geometry.index
      ? Uint32Array.from(geometry.index.array)
      : Uint32Array.from({ length: positions.count }, (_, index) => index);
    if (transform.determinant() < 0) {
      for (let i = 0; i < indices.length; i += 3) {
        const b = indices[i + 1];
        indices[i + 1] = indices[i + 2];
        indices[i + 2] = b;
      }
    }

    const add = (partIndices: Uint32Array, parent: THREE.Group, center?: THREE.Vector3) => {
      if (!partIndices.length) return;
      const ratio = player ? (partIndices.length > 15000 ? 0.72 : 1) : distant ? 0.065 : 0.17;
      const part = geometrySubset(geometry, partIndices, ratio, player ? 0.002 : distant ? 0.036 : 0.014,
        material === palette, distant && material === palette);
      const position = part.getAttribute('position');
      if (material.name === GT_PAINT) part.setAttribute('paintSource', position.clone());
      if (material === palette || material === darkGlass) {
        for (const attribute of Object.keys(part.attributes)) {
          if (attribute !== 'position' && attribute !== 'normal') part.deleteAttribute(attribute);
        }
      }
      if (material === palette) {
        const colors = new Float32Array(position.count * 3);
        const color = sourceMaterial.color.clone().lerp(sourceMaterial.emissive, /led|lamp/i.test(sourceMaterial.name) ? 0.35 : 0);
        for (let i = 0; i < position.count; i++) color.toArray(colors, i * 3);
        part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      }
      if (!part.getAttribute('normal')) part.computeVertexNormals();
      const isWheelPivot = center ? hubs.findIndex(h => h.hub === parent || h.spin === parent) : -1;
      if (player && !material.transparent && material.vertexColors && isWheelPivot === -1) {
        bakeCarVertexAo(part, {
          floorY: -spec.cgHeightM,
          wheels: rosterWheels,
          frontRadius: spec.tyreRadiusFrontM,
          rearRadius: spec.tyreRadiusRearM,
          frontWidth: 0.30,
          rearWidth: 0.32,
          bodyBox: rosterBodyBox,
        });
      }
      if (center) part.translate(-center.x, -center.y, -center.z);
      if (player && !material.transparent && material.vertexColors && isWheelPivot !== -1) {
        bakeCarVertexAo(part, {
          floorY: -spec.cgHeightM,
          wheels: rosterWheels,
          frontRadius: spec.tyreRadiusFrontM,
          rearRadius: spec.tyreRadiusRearM,
          isWheelLocal: true,
          wheelSide: isWheelPivot % 2 ? 1 : -1,
          wheelRadius: isWheelPivot < 2 ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM,
        });
      }
      const mounted = new THREE.Mesh(part, material);
      mounted.castShadow = !material.transparent && parent !== steering;
      mounted.receiveShadow = player && !material.transparent;
      if (material.transparent) material.forceSinglePass = true;
      parent.add(mounted);
    };

    const addWheel = (wheel: number, parts: Uint32Array) =>
      add(parts, fixedWheelPart ? hubs[wheel].hub : hubs[wheel].spin, sourcePivots[wheel]);
    if (partName.startsWith('wheel-split')) {
      const splitZ = (sourcePivots[0].z + sourcePivots[2].z) * 0.5;
      splitTriangles(indices, (a, b, c) => {
        const x = positions.getX(a) + positions.getX(b) + positions.getX(c);
        const z = positions.getZ(a) + positions.getZ(b) + positions.getZ(c);
        return (x > 0 ? 1 : 0) + (z > splitZ * 3 ? 2 : 0);
      }, 4).forEach((parts, wheel) => addWheel(wheel, parts));
    } else if (partName.startsWith('wheel-')) {
      addWheel(Number(partName.at(-1)), indices);
    } else if (isSteering) {
      add(indices, steering, steering.position);
    } else {
      add(indices, shell);
    }
    geometry.dispose();
  });

  batchCarMeshes(root, [shell, steering, ...hubs.flatMap(({ hub, spin }) => [hub, spin])]);
  return root;
}

export async function loadImportedCar(spec: VehiclePhysicalSpec, model?: GtModel): Promise<CarVisualFactory> {
  const file = model?.file ?? 'gt-r.glb';
  const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const ktx2 = getCarKtx2Loader();
  if (ktx2) gltfLoader.setKTX2Loader(ktx2);
  const [{ scene }] = await Promise.all([
    gltfLoader.loadAsync(`${import.meta.env.BASE_URL}assets/cars/${file}`),
    MeshoptSimplifier.ready,
  ]);
  setModelTextureSpaces(scene);
  scene.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    // The rig bakes node transforms into metre-space geometry. Integer
    // attributes cannot represent the resulting positions and directions.
    for (const name of ['position', 'normal', 'tangent']) {
      const attribute = node.geometry.getAttribute(name);
      if (!attribute || attribute.array instanceof Float32Array) continue;
      const float = new Float32Array(attribute.count * attribute.itemSize);
      for (let vertex = 0; vertex < attribute.count; vertex++) {
        for (let component = 0; component < attribute.itemSize; component++) {
          float[vertex * attribute.itemSize + component] = attribute.getComponent(vertex, component);
        }
      }
      node.geometry.setAttribute(name, new THREE.BufferAttribute(float, attribute.itemSize));
    }
  });
  return createCarVisualFactory(spec, detail => model ? buildRosterGtRig(scene, spec, model, detail) : buildRig(scene, spec, detail));
}

export function createCarVisualFactory(spec: VehiclePhysicalSpec, makeRig: (detail: RigDetail) => THREE.Group): CarVisualFactory {
  let player: THREE.Group | undefined;
  let opponent: THREE.Group | undefined;
  let distant: THREE.Group | undefined;
  let packed: THREE.Group | undefined;
  let far: THREE.Group | undefined;
  return (detail = 'player') => {
    if (detail === 'player') {
      player ??= makeRig('player');
      return createVisual(player, spec, detail);
    }
    distant ??= makeRig('distant');
    if (detail === 'opponent') {
      opponent ??= makeRig('opponent');
      if (!far) {
        // Clone the shared geometry before baking. Ghost cars use the original.
        packed = distant.clone();
        packed.traverse(node => { if (node instanceof THREE.Mesh) node.geometry = node.geometry.clone(); });
        packDistantRig(packed);
        packed.traverse(part => {
          if (!(part instanceof THREE.Mesh) || !part.geometry.index || part.geometry.index.count < 300) return;
          part.geometry = geometrySubset(part.geometry, Uint32Array.from(part.geometry.index.array), 0.48, 0.032, true, true);
        });
        far = packed.clone();
        far.traverse(part => {
          if (!(part instanceof THREE.Mesh) || !part.geometry.index) return;
          part.geometry = geometrySubset(part.geometry, Uint32Array.from(part.geometry.index.array), 0.25, 0.12, true, true);
          part.castShadow = false;
        });
      }
      player ??= makeRig('player');
      const full = createVisual(player,spec,detail);
      // Main shell only for shadow maps. Wheels already have contact patches.
      full.mount.traverse(node => {
        if (node instanceof THREE.Mesh && !['car-paint','SUMOVehicle_Exterior_mm_ext1'].includes(node.material.name)) node.castShadow = false;
      });
      return opponentLod([full,createVisual(opponent,spec,detail),createVisual(packed!,spec,detail,false),
        createVisual(far,spec,detail,false)]);
    }
    return createVisual(distant, spec, detail);
  };
}
