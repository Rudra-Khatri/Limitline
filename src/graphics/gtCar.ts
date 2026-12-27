import { finishBodywork } from './paint';
import * as THREE from 'three';
import { TessellateModifier } from 'three/addons/modifiers/TessellateModifier.js';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';
import { batchCarMeshes } from './carBatch';
import { buildGtShell, bumperZ, curvedGtPanel, type BodyProfile, type Point } from './gtBody';
import { createCarVisualFactory, createWheelHubs, wheelPivots, type CarVisualFactory } from './importedCar';
import { bakeCarVertexAo } from './vertexAo';

interface BodyDesign {
  body: BodyProfile;
  cabin: { front: number; screenTop: number; roofEnd: number; rear: number; height: number; shoulder: number };
  wing: { z: number; height: number; width: number };
  lamps: 'round' | 'strip';
}

const VELOCE: BodyDesign = {
  body: {
    stations: [[-2.39, 0.92, 0.58], [-2.15, 1.00, 0.67], [-1.45, 1.035, 0.72], [-0.89, 0.975, 0.775],
      [-0.28, 0.945, 0.82], [0.48, 0.965, 0.84], [1.34, 1.062, 0.83], [1.80, 1.025, 0.77], [2.10, 0.956, 0.65]],
    noseSweep: 0.28, tailSweep: 0.22, frontHaunch: 0.15, rearHaunch: 0.115,
  },
  cabin: { front: -0.98, screenTop: -0.42, roofEnd: 0.24, rear: 1.63, height: 1.215, shoulder: 0.72 },
  wing: { z: 1.86, height: 1.19, width: 1.97 },
  lamps: 'round',
};

const ARDEN: BodyDesign = {
  body: {
    stations: [[-2.48, 0.965, 0.53], [-2.13, 1.01, 0.68], [-1.43, 1.055, 0.75], [-0.91, 0.99, 0.81],
      [-0.28, 0.955, 0.87], [0.60, 0.988, 0.88], [1.52, 1.065, 0.86], [2.07, 1.01, 0.79], [2.38, 0.942, 0.70]],
    noseSweep: 0.19, tailSweep: 0.13, frontHaunch: 0.10, rearHaunch: 0.085,
  },
  cabin: { front: -0.64, screenTop: 0.12, roofEnd: 0.89, rear: 1.99, height: 1.28, shoulder: 0.74 },
  wing: { z: 2.08, height: 1.33, width: 1.96 },
  lamps: 'strip',
};

export function createGtCar(spec: VehiclePhysicalSpec): CarVisualFactory {
  const design = spec.id === 'veloce-gt' ? VELOCE : ARDEN;
  return createCarVisualFactory(spec, detail => {
    const detailed = detail === 'player';
    const distant = detail === 'distant';
    const root = new THREE.Group();
    const body = new THREE.Group();
    body.name = 'crumple-shell';
    const steering = new THREE.Group();
    steering.name = 'steering';
    root.add(body, steering);
    const wheels = wheelPivots(spec);
    const hubs = createWheelHubs(root, wheels);
    const cg = spec.cgHeightM;
    const paint = new THREE.MeshStandardMaterial({ name: 'car-paint', color: spec.paintColor, roughness: 0.14, metalness: 0.72 });
    finishBodywork(paint);
    const trim = new THREE.MeshStandardMaterial({ name: 'aero_trim', color: 0x20262c, roughness: 0.86, metalness: 0.05, vertexColors: detailed });
    const grille = new THREE.MeshStandardMaterial({ color: 0x0c0e10, roughness: 0.90, metalness: 0.0 });
    const rubber = new THREE.MeshStandardMaterial({ name: 'tyre_rubber', color: 0x17191a, roughness: 0.88, metalness: 0.0 });
    const glass = detailed
      ? new THREE.MeshStandardMaterial({ color: 0x101c26, metalness: 0.28, roughness: 0.06, envMapIntensity: 1.55 })
      : new THREE.MeshStandardMaterial({ color: 0x14212a, roughness: 0.09, metalness: 0.32, envMapIntensity: 1.35 });
    const alloy = detailed
      ? new THREE.MeshPhysicalMaterial({ color: 0x67737e, metalness: 0.82, roughness: 0.28, clearcoat: 0.45, clearcoatRoughness: 0.18 })
      : new THREE.MeshStandardMaterial({ color: 0x67737e, metalness: 0.76, roughness: 0.37 });
    if (detailed) {
      // Pure native vertex-baked AO on MeshPhysicalMaterial — zero onBeforeCompile hooks.
      paint.vertexColors = true;
      alloy.vertexColors = true;
    }
    const rotorMaterial = new THREE.MeshStandardMaterial({ color: 0x3c4144, roughness: 0.72, metalness: 0.35 });
    const headlight = new THREE.MeshBasicMaterial({
      color: new THREE.Color(design.lamps === 'round' ? 0xf6eecc : 0xcfe7ff).multiplyScalar(detailed ? 1.65 : 1),
    });
    const tail = new THREE.MeshStandardMaterial({ name: 'rear_light', color: 0xa91323, emissive: 0xeb1321, emissiveIntensity: 0.9 });

    const bodyAoBox = new THREE.Box3(
      new THREE.Vector3(-1.08, -cg, design.body.stations[0][0] - 0.08),
      new THREE.Vector3(1.08, design.cabin.height - cg + 0.12, design.body.stations[design.body.stations.length - 1][0] + 0.08),
    );
    const wheelAoOptions = new Map<THREE.Object3D, { side: number; radius: number }>();
    hubs.forEach(({ hub, spin }, index) => {
      const info = { side: index % 2 ? 1 : -1, radius: index < 2 ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM };
      wheelAoOptions.set(hub, info);
      wheelAoOptions.set(spin, info);
    });

    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, parent = body, cast = true) => {
      if (material === paint) geometry.setAttribute('paintSource', geometry.getAttribute('position').clone());
      if (detailed && material.vertexColors) {
        const wheelInfo = wheelAoOptions.get(parent) ?? (parent.parent ? wheelAoOptions.get(parent.parent) : undefined);
        if (wheelInfo) {
          bakeCarVertexAo(geometry, {
            floorY: -cg, wheels, frontRadius: spec.tyreRadiusFrontM, rearRadius: spec.tyreRadiusRearM,
            isWheelLocal: true, wheelSide: wheelInfo.side, wheelRadius: wheelInfo.radius,
          });
        } else {
          bakeCarVertexAo(geometry, {
            floorY: -cg, wheels, frontRadius: spec.tyreRadiusFrontM, rearRadius: spec.tyreRadiusRearM,
            frontWidth: 0.30, rearWidth: 0.31, bodyBox: bodyAoBox,
          });
        }
      }
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = cast;
      mesh.receiveShadow = detailed;
      parent.add(mesh);
    };
    const box = (size: Point, position: Point, material: THREE.Material, pitch = 0, cast = true) => {
      const geometry = new THREE.BoxGeometry(...size).rotateX(pitch).translate(position[0], position[1] - cg, position[2]);
      add(geometry, material, body, cast);
    };
    const panel = (points: [Point, Point, Point, Point], material: THREE.Material, crown: Point = [0, 0, 0]) => {
      const columns = distant ? 2 : 8;
      add(curvedGtPanel(points, cg, crown, columns, distant ? 1 : 3), material, body, material === paint);
    };
    const windowSeal = (from: Point, to: Point, width: number) => {
      const start = new THREE.Vector3(...from), end = new THREE.Vector3(...to);
      const axis = end.clone().sub(start);
      const rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize());
      const center = start.lerp(end, 0.5);
      const bead = new THREE.BoxGeometry(width, axis.length() + width * 0.7, width)
        .applyQuaternion(rotation).translate(center.x, center.y - cg, center.z);
      add(bead, trim, body, false);
    };

    const axle = (index: number, radius: number) => ({ z: wheels[index].z, radius });
    const shell = buildGtShell(design.body, [axle(0, spec.tyreRadiusFrontM), axle(2, spec.tyreRadiusRearM)],
      cg, detailed ? 0.058 : distant ? 0.15 : 0.09);
    add(shell, paint);
    const { front, screenTop, roofEnd, rear, height, shoulder } = design.cabin;
    const veloce = design === VELOCE;
    const frontY = veloce ? 0.773 : 0.823;
    const rearY = veloce ? 0.798 : 0.815;
    const frontLeft: Point = [-shoulder, frontY, front];
    const frontRight: Point = [shoulder, frontY, front];
    const topLeft: Point = [-0.555, height, screenTop];
    const topRight: Point = [0.555, height, screenTop];
    const endLeft: Point = [-0.52, height - (veloce ? 0.075 : 0.042), roofEnd];
    const endRight: Point = [0.52, endLeft[1], roofEnd];
    const rearLeft: Point = [-0.68, rearY, rear];
    const rearRight: Point = [0.68, rearY, rear];
    const roofCrown: Point = [0, 0.035, 0];
    panel([frontLeft, topLeft, topRight, frontRight], glass, roofCrown);
    panel([topLeft, endLeft, endRight, topRight], paint, roofCrown);
    panel([endLeft, rearLeft, rearRight, endRight], glass, roofCrown);
    panel([frontLeft, rearLeft, endLeft, topLeft], glass, [-0.023, 0, 0]);
    panel([frontRight, topRight, endRight, rearRight], glass, [0.024, 0, 0]);
    if (!distant) {
      windowSeal(frontLeft, topLeft, 0.048);
      windowSeal(frontRight, topRight, 0.048);
      windowSeal(topLeft, endLeft, 0.025);
      windowSeal(topRight, endRight, 0.025);
      windowSeal(endLeft, rearLeft, 0.053);
      windowSeal(endRight, rearRight, 0.053);
      for (const side of [-1, 1]) {
        const z = screenTop + (roofEnd - screenTop) * 0.32;
        windowSeal([side * 0.70, frontY + 0.012, z], [side * 0.553, height - 0.018, z], 0.038);
      }
    }
    for (const side of [-1, 1]) {
      box([0.141, 0.038, 0.05], [side * 0.805, 0.875, front + 0.23], trim, 0, false);
      add(new THREE.SphereGeometry(1, distant ? 7 : 12, 6).scale(0.119, 0.050, 0.076)
        .translate(side * 0.913, 0.90 - cg, front + 0.24), paint, body, false);
    }

    const nose = bumperZ(design.body, true, 0);
    const tailZ = bumperZ(design.body, false, 0);
    const fasciaTessellation = new TessellateModifier(distant ? 0.42 : 0.22);
    const lensTessellation = new TessellateModifier(distant ? 0.16 : 0.075);
    const fascia = (frontFace: boolean, points: [number, number][], material: THREE.Material, offset = 0.012) => {
      const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y - cg)));
      const flat = new THREE.ShapeGeometry(shape);
      if (frontFace) {
        const index = flat.index!;
        for (let i = 0; i < index.count; i += 3) {
          const b = index.getX(i + 1);
          index.setX(i + 1, index.getX(i + 2));
          index.setX(i + 2, b);
        }
      }
      const geometry = fasciaTessellation.modify(flat);
      flat.dispose();
      const positions = geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        positions.setZ(i, bumperZ(design.body, frontFace, positions.getX(i)) + (frontFace ? -offset : offset));
      }
      geometry.computeVertexNormals();
      add(geometry, material, body, false);
    };

    // Low splitter, black bumper apertures and contrasting diffuser separate the aero from the bodywork.
    add(new THREE.BoxGeometry(1.76, 0.039, 0.38).translate(0, 0.093 - cg, nose + 0.145), trim);
    fascia(true, [[-0.61, 0.20], [0.61, 0.20], [0.57, 0.37], [0.39, 0.42], [-0.39, 0.42], [-0.57, 0.37]], grille);
    fascia(false, [[-0.75, 0.15], [-0.68, 0.32], [-0.42, 0.37], [0.42, 0.37], [0.68, 0.32], [0.75, 0.15]], grille, 0.018);
    box([1.53, 0.044, 0.48], [0, 0.108, tailZ - 0.215], trim, -0.12);
    for (const x of [-0.56, -0.28, 0.28, 0.56]) {
      box([0.031, 0.093, 0.46], [x, 0.128, tailZ - 0.23], trim, -0.15);
    }
    const { wing } = design;
    const shellRay = new THREE.Raycaster();
    const shellSurface = new THREE.Mesh(shell, paint);
    shellRay.ray.direction.set(0, -1, 0);
    const conformToBonnet = (geometry: THREE.BufferGeometry, offset: number) => {
      const position = geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        shellRay.ray.origin.set(position.getX(i), 1.1, position.getZ(i));
        const hit = shellRay.intersectObject(shellSurface)[0];
        if (hit) position.setY(i, hit.point.y + offset);
      }
      geometry.computeVertexNormals();
      return geometry;
    };
    for (const side of [-1, 1]) {
      const mirrored = (points: [number, number][]) => points.map(([x, y]): [number, number] => [side * x, y]);
      const x = side * 0.53;
      const mount = new THREE.BoxGeometry(0.035, wing.height - 0.68, 0.145).rotateX(veloce ? 0.28 : -0.25)
        .translate(x, (wing.height + 0.68) * 0.5 - cg, wing.z - 0.015);
      add(mount, trim);
      box([0.023, 0.128, 0.33], [side * wing.width * 0.5, wing.height + 0.012, wing.z], trim, -0.12);
      if (veloce) {
        const lampZ = nose + 0.365;
        for (const [scale, material, offset] of [[1, trim, 0.014], [0.82, headlight, 0.022]] as const) {
          const lens = new THREE.CircleGeometry(1, distant ? 10 : 18).rotateX(-Math.PI / 2)
            .scale(0.132 * scale, 1, 0.171 * scale).rotateY(side * 0.26).translate(side * 0.72, 0, lampZ);
          const surface = lensTessellation.modify(lens);
          lens.dispose();
          add(conformToBonnet(surface, offset), material, body, false);
        }
        fascia(false, mirrored([[0.06, 0.552], [0.60, 0.552], [0.77, 0.565], [0.76, 0.584], [0.53, 0.576], [0.06, 0.576]]), tail, 0.020);
      } else {
        fascia(true, mirrored([[0.39, 0.462], [0.79, 0.474], [0.79, 0.521], [0.59, 0.515]]), headlight, 0.022);
        fascia(false, mirrored([[0.23, 0.547], [0.54, 0.528], [0.79, 0.55], [0.80, 0.593], [0.55, 0.574], [0.24, 0.580]]), tail, 0.020);
      }
      box([0.13, 0.045, 1.66], [side * 0.925, 0.107, veloce ? 0.02 : 0.11], trim);
      if (!distant) {
        for (let slot = 0; slot < 3; slot++) {
          const z = (veloce ? -1.55 : -1.65) + slot * 0.078;
          const left = side < 0 ? -0.83 : 0.58;
          const right = side < 0 ? -0.58 : 0.83;
          const vent = curvedGtPanel([[left, cg, z], [left, cg, z + 0.032],
            [right, cg, z + 0.059], [right, cg, z + 0.036]], cg, [0, 0, 0], 5, 1);
          add(conformToBonnet(vent, 0.009), grille, body, false);
        }
        const exhaustX = side * (veloce ? 0.17 : 0.58);
        const exhaustZ = bumperZ(design.body, false, exhaustX);
        add(new THREE.TorusGeometry(0.051, 0.010, 6, 12).translate(exhaustX, 0.249 - cg, exhaustZ + 0.027), alloy, body, false);
        add(new THREE.CircleGeometry(0.047, 12).translate(exhaustX, 0.249 - cg, exhaustZ + 0.026), grille, body, false);
      }
    }
    if (veloce) fascia(false, [[-0.065, 0.552], [0.065, 0.552], [0.065, 0.576], [-0.065, 0.576]], tail, 0.021);
    const wingTop: [Point, Point, Point, Point] = [
      [-wing.width / 2, wing.height + 0.035, wing.z - 0.17], [-wing.width / 2, wing.height - 0.015, wing.z + 0.16],
      [wing.width / 2, wing.height - 0.015, wing.z + 0.16], [wing.width / 2, wing.height + 0.035, wing.z - 0.17],
    ];
    box([wing.width, 0.033, 0.32], [0, wing.height + 0.004, wing.z], trim, 0.15);
    panel(wingTop, trim, [0, -0.012, 0]);

    if (detailed) {
      box([1.46, 0.12, 0.34], [0, 0.75, front + 0.34], trim, 0.10);
      steering.position.set(-0.34, 0.81 - cg, front + 0.61);
      const wheel = new THREE.TorusGeometry(0.14, 0.023, 8, 24).rotateX(-0.12);
      add(wheel, trim, steering, false);
      add(new THREE.BoxGeometry(0.22, 0.042, 0.033), trim, steering, false);
    }

    const rimGroups: THREE.Group[] = [];
    hubs.forEach(({ hub, spin }, index) => {
      const frontWheel = index < 2;
      const side = index % 2 ? 1 : -1;
      const radius = frontWheel ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM;
      const width = frontWheel ? 0.30 : 0.31;
      const segments = detailed ? 32 : distant ? 12 : 20;
      const tyre = new THREE.LatheGeometry([
        new THREE.Vector2(0.21, -width * 0.50), new THREE.Vector2(radius * 0.93, -width * 0.50),
        new THREE.Vector2(radius, -width * 0.35), new THREE.Vector2(radius, width * 0.35),
        new THREE.Vector2(radius * 0.93, width * 0.50), new THREE.Vector2(0.21, width * 0.50),
      ], segments).rotateZ(-Math.PI / 2);
      add(tyre, rubber, spin);
      const face = side * (width * 0.5 - 0.008);
      if (distant) {
        add(new THREE.CylinderGeometry(0.216, 0.216, 0.026, segments).rotateZ(-Math.PI / 2)
          .translate(face - side * 0.014, 0, 0), alloy, spin, false);
        return;
      }
      const rimProfile = [
        new THREE.Vector2(0.188, face - side * 0.028), new THREE.Vector2(0.197, face),
        new THREE.Vector2(0.217, face), new THREE.Vector2(0.224, face - side * 0.018),
      ];
      if (side > 0) rimProfile.reverse();
      const rim = new THREE.LatheGeometry(rimProfile, segments).rotateZ(-Math.PI / 2);
      add(rim, alloy, spin, false);
      add(new THREE.CylinderGeometry(0.174, 0.174, 0.019, segments).rotateZ(-Math.PI / 2)
        .translate(face - side * 0.054, 0, 0), rotorMaterial, hub, false);
      add(new THREE.BoxGeometry(0.031, 0.108, 0.055).rotateX(-0.32)
        .translate(face - side * 0.024, 0.033, frontWheel ? 0.161 : -0.161), trim, hub, false);

      const spokes = new THREE.Group();
      spokes.name = 'rim-spokes';
      spin.add(spokes);
      rimGroups.push(spokes);
      for (let spoke = 0; spoke < 10; spoke++) {
        const angle = spoke * Math.PI / 5 + (spoke % 2 ? 0.10 : -0.10);
        const geometry = new THREE.BoxGeometry(0.024, 0.149, 0.019).translate(0, 0.123, 0)
          .rotateX(angle).translate(face - side * 0.013, 0, 0);
        add(geometry, alloy, spokes, false);
      }
      add(new THREE.CylinderGeometry(0.053, 0.053, 0.033, 10).rotateZ(-Math.PI / 2)
        .translate(face - side * 0.014, 0, 0), alloy, spin, false);

      const blur = new THREE.Mesh(new THREE.RingGeometry(0.054, 0.197, segments).rotateY(side * Math.PI / 2)
        .translate(face - side * 0.014, 0, 0), rotorMaterial);
      blur.name = 'rim-blur';
      blur.visible = false;
      spin.add(blur);
    });
    batchCarMeshes(root, [body, steering, ...hubs.flatMap(({ hub, spin }) => [hub, spin]), ...rimGroups]);
    return root;
  });
}
