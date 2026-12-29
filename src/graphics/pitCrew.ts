import * as THREE from 'three';
import { smoothstep } from '../core/math';
import type { TyreCompoundId, Vec3 } from '../core/types';
import { GT_R_SPEC, TYRE_COMPOUNDS, type VehiclePhysicalSpec } from '../physics/vehicleConfig';
import { PIT_WHEEL_OFF, PIT_WHEEL_ON } from '../sim/pitStop';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const sphere = new THREE.SphereGeometry(1, 12, 8);
const suit = new THREE.LatheGeometry([
  [0, -1], [0.66, -1], [0.82, -0.87], [0.81, -0.57], [0.92, 0.06],
  [1, 0.41], [0.93, 0.71], [0.69, 0.94], [0.45, 1], [0, 1],
].map(([x, y]) => new THREE.Vector2(x, y)), 14);
const helmet = new THREE.SphereGeometry(1, 18, 11);
const visor = new THREE.SphereGeometry(1.013, 18, 6, Math.PI * 1.04, Math.PI * 0.92, 1.14, 0.49);
const jacketAccent = new THREE.BoxGeometry(1, 1, 1);
const limb = new THREE.CapsuleGeometry(0.5, 0.5, 4, 10);
const box = new THREE.BoxGeometry();
const hose = new THREE.CylinderGeometry(1,1,1,6,1,true);
const trim = new THREE.CylinderGeometry(1,1,1,12);
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 24);
const rubber = new THREE.CylinderGeometry(1, 1, 0.74, 32, 1, true);
const shoulder = new THREE.TorusGeometry(0.92, 0.08, 9, 32);
shoulder.rotateX(Math.PI / 2);
const metal = 0x8a969f;
const black = 0x171b20;
const gloves = 0x353b41;
const blend = THREE.MathUtils.lerp;

class CrewMeshes {
  private readonly batches = new Map<THREE.BufferGeometry, THREE.InstancedMesh>();
  private readonly counts = new Map<THREE.BufferGeometry, number>();
  private readonly pose = new THREE.Object3D();

  constructor(root: THREE.Group) {
    const material = new THREE.MeshStandardMaterial({ roughness: 0.73, metalness: 0.08 });
    for (const [geometry, capacity] of [[sphere, 15 * 15], [suit, 15], [helmet, 15], [visor, 15],
      [jacketAccent, 90], [limb, 15 * 8 + 4], [box, 124], [hose, 48], [trim, 120], [cylinder, 64], [rubber, 8], [shoulder, 32]] as const) {
      const polished = geometry === visor || geometry === cylinder || geometry === helmet;
      const mesh = new THREE.InstancedMesh(geometry, polished ? new THREE.MeshStandardMaterial({
        roughness: geometry === visor ? 0.13 : 0.32, metalness: geometry === helmet ? 0.15 : 0.6
      }) : material, capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.boundingSphere = new THREE.Sphere(V(0, 0.9, 0), 6.3);
      mesh.setColorAt(0, tint);
      this.batches.set(geometry, mesh);
      root.add(mesh);
    }
  }

  public begin(): void { this.counts.clear(); }

  public add(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation, at: THREE.Vector3, size: THREE.Vector3,
    rotation?: THREE.Quaternion): void {
    const mesh = this.batches.get(geometry)!;
    const i = this.counts.get(geometry) ?? 0;
    this.pose.position.copy(at);
    this.pose.scale.copy(size);
    this.pose.quaternion.copy(rotation ?? IDENTITY);
    this.pose.updateMatrix();
    mesh.setMatrixAt(i, this.pose.matrix);
    mesh.setColorAt(i, tint.set(color));
    this.counts.set(geometry, i + 1);
  }

  public end(): void {
    for (const [geometry, mesh] of this.batches) {
      mesh.count = this.counts.get(geometry) ?? 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}

const IDENTITY = new THREE.Quaternion();
const tint = new THREE.Color();

function between(from: THREE.Vector3, to: THREE.Vector3, amount: number): THREE.Vector3 {
  return from.clone().lerp(to, amount);
}

function joint(start: THREE.Vector3, end: THREE.Vector3, a: number, b: number, bend: THREE.Vector3): THREE.Vector3 {
  const ray = end.clone().sub(start);
  const length = Math.min(ray.length(), a + b - 0.002);
  ray.normalize();
  bend = bend.clone().addScaledVector(ray, -bend.dot(ray)).normalize();
  const along = (a * a - b * b + length * length) / Math.max(0.01, 2 * length);
  return start.clone().addScaledVector(ray, along).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
}

export class PitCrew {
  public readonly root = new THREE.Group();
  private readonly meshes = new CrewMeshes(this.root);

  constructor(
    private readonly color: number,
    private readonly accent: number,
    private readonly spec: VehiclePhysicalSpec = GT_R_SPEC,
  ) {
    this.root.visible = false;
    this.root.name = 'Pit service crew';
  }

  private bone(a: THREE.Vector3, b: THREE.Vector3, width: number, color: number): void {
    const delta = b.clone().sub(a);
    this.meshes.add(limb, color, between(a, b, 0.5), V(width, (delta.length() + width * 0.56) / 1.5, width),
      new THREE.Quaternion().setFromUnitVectors(UP, delta.normalize()));
  }

  private mechanic(hips: THREE.Vector3, towards: THREE.Vector3, crouch: number, grip: THREE.Vector3,
    twoHands: boolean, stepping = 0, spread = 0.13): void {
    const forward = V(towards.x - hips.x, 0, towards.z - hips.z).normalize();
    const right = V(-forward.z, 0, forward.x);
    const yaw = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(-forward.x, -forward.z));
    const chest = hips.clone().addScaledVector(UP, 0.41).addScaledVector(forward, 0.055 + crouch * 0.16);
    const head = chest.clone().addScaledVector(UP, 0.206).addScaledVector(forward, 0.026 + crouch * 0.04);
    const torso = new THREE.Quaternion().setFromUnitVectors(UP, chest.clone().sub(hips).normalize());
    this.meshes.add(suit, this.color, between(hips, chest, 0.55), V(0.216, 0.248, 0.117), torso.multiply(yaw));
    this.meshes.add(sphere, this.color, hips, V(0.166, 0.119, 0.118), yaw);
    this.meshes.add(helmet, this.accent, head, V(0.122, 0.145, 0.143), yaw);
    const chin = head.clone().addScaledVector(UP,-0.075).addScaledVector(forward,0.042);
    this.meshes.add(sphere,this.accent,chin,V(.113,.064,.124),yaw);
    this.meshes.add(box,black,chin.clone().addScaledVector(forward,.122),V(.071,.021,.009),yaw);
    this.meshes.add(trim,black,hips.clone().addScaledVector(UP,.04),V(.178,.057,.125),yaw);
    this.meshes.add(jacketAccent,metal,hips.clone().addScaledVector(UP,.04).addScaledVector(forward,.126),
      V(.068,.039,.014),yaw);
    this.meshes.add(visor, 0x1b2a35, head, V(0.124, 0.144, 0.146), yaw);
    this.meshes.add(sphere, black, head.clone().addScaledVector(UP, -0.128).addScaledVector(forward, -0.015),
      V(0.098, 0.03, 0.102), yaw);
    this.meshes.add(jacketAccent, this.accent, chest.clone().addScaledVector(forward, -0.095).addScaledVector(UP, -0.045),
      V(0.193, 0.045, 0.016), torso);
    this.meshes.add(jacketAccent, this.accent, chest.clone().addScaledVector(forward, 0.095).addScaledVector(UP, -0.065),
      V(0.102, 0.033, 0.016), torso);

    for (const side of [-1, 1]) {
      const ear = head.clone().addScaledVector(right,side*.118);
      this.meshes.add(trim,black,ear,V(.042,.022,.042),new THREE.Quaternion().setFromUnitVectors(UP,right));
      this.meshes.add(jacketAccent,this.accent,between(hips,chest,.6).addScaledVector(right,side*.134)
        .addScaledVector(forward,-.077),V(.028,.29,.016),torso);
      const hip = hips.clone().addScaledVector(right, side * 0.107);
      const ankle = hip.clone().addScaledVector(right, side * 0.07)
        .addScaledVector(forward, blend(0.04, 0.23 + side * 0.12, crouch) + side * stepping * 0.23);
      ankle.y = 0.115 + Math.max(0, side * stepping) * 0.13;
      const knee = joint(hip, ankle, 0.43, 0.42, forward);
      this.bone(hip, knee, 0.174, this.color);
      this.bone(knee, ankle, 0.131, this.color);
      this.meshes.add(sphere, black, knee.clone().addScaledVector(forward, 0.04), V(0.069, 0.066, 0.05), yaw);
      this.meshes.add(sphere, black, ankle.clone().addScaledVector(forward, 0.056).setY(ankle.y - 0.055),
        V(0.074, 0.064, 0.147), yaw);

      const shoulder = chest.clone().addScaledVector(right, side * 0.207);
      const wrist = (twoHands || side === 1)
        ? grip.clone().addScaledVector(right, side * spread)
        : shoulder.clone().addScaledVector(UP, -0.52).addScaledVector(forward, Math.max(0.03, stepping * side * 0.24));
      const elbow = joint(shoulder, wrist, 0.318, 0.292, right.clone().multiplyScalar(side).addScaledVector(UP, -0.44));
      this.bone(shoulder, elbow, 0.133, this.color);
      this.bone(elbow, wrist, 0.111, this.color);
      this.meshes.add(sphere,this.color,elbow,V(.064,.065,.064));
      this.meshes.add(sphere,this.color,shoulder,V(.076,.081,.076));
      this.meshes.add(trim,this.accent,between(elbow,wrist,.8),V(.059,.05,.059),
        new THREE.Quaternion().setFromUnitVectors(UP,wrist.clone().sub(elbow).normalize()));
      this.meshes.add(sphere, gloves, wrist, V(0.057, 0.065, 0.058), yaw);
      this.meshes.add(sphere, this.accent, between(shoulder, elbow, 0.38), V(0.062, 0.061, 0.061));
    }
  }

  private wheel(at: THREE.Vector3, width: number, radius: number, compound: TyreCompoundId, lean: number): void {
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, lean * 0.55, Math.PI / 2 + lean));
    const axis = UP.clone().applyQuaternion(turn);
    this.meshes.add(rubber, 0x1b1c20, at, V(radius, width, radius), turn);
    this.meshes.add(cylinder, 0x252930, at, V(radius * 0.945, width * 0.92, radius * 0.945), turn);
    this.meshes.add(cylinder, 0x101318, at, V(radius * 0.58, width * 0.96, radius * 0.58), turn);
    this.meshes.add(cylinder, metal, at, V(radius * 0.11, width * 1.05, radius * 0.11), turn);
    for (let i=0;i<5;i++) {
      const spin = turn.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP,i*Math.PI/5));
      this.meshes.add(box,0x646d76,at,V(radius*1.12,width*.984,.022),spin);
    }
    for (const side of [-1, 1]) {
      this.meshes.add(shoulder, 0x1d1f22, at.clone().addScaledVector(axis, side * width * 0.366),
        V(radius, width * 1.5, radius), turn);
      this.meshes.add(shoulder, TYRE_COMPOUNDS[compound].colorHex, at.clone().addScaledVector(axis, side * width * 0.465),
        V(radius * 0.83, 0.048, radius * 0.83), turn);
    }
  }

  public static lift(progress: number): number {
    return 0.107 * smoothstep(0.05, 0.23, progress) * (1 - smoothstep(0.79, 0.88, progress));
  }

  private lastPose = '';
  public update(ground: Vec3, yaw: number, p: number, incoming: TyreCompoundId, outgoing: TyreCompoundId, pitSide = 1): void {
    this.root.visible = true;
    this.root.position.copy(ground);
    this.root.rotation.y = yaw;
    // The waiting poses are stationary even when several teams queue.
    const pose = p === 0 || p === 1 ? [p,incoming,outgoing,pitSide].join('/') : '';
    if (pose && pose === this.lastPose) return;
    this.lastPose = pose;
    this.meshes.begin();

    const lift = PitCrew.lift(p);
    const standBack = 1-smoothstep(0,.15,p);
    const retreat = smoothstep(0.77, 0.99, p);
    for (let corner = 0; corner < 4; corner++) {
      const side = corner % 2 ? 1 : -1;
      const front = corner < 2;
      const r = front ? this.spec.tyreRadiusFrontM : this.spec.tyreRadiusRearM;
      const w = front ? 0.30 : 0.33;
      const halfTrack = (front ? this.spec.frontTrackM : this.spec.rearTrackM) * 0.5;
      const z = front ? -this.spec.frontAxleFromCgM : this.spec.rearAxleFromCgM;
      const hub = V(side * halfTrack, r + lift, z);
      const nut = hub.clone().add(V(side * w * 0.55, 0, 0));
      const engage = smoothstep(0.03, 0.145, p);
      const off = smoothstep(PIT_WHEEL_OFF, 0.40, p);
      const carryOut = smoothstep(0.35, 0.52, p);
      const carryIn = smoothstep(0.45, 0.565, p);
      const on = smoothstep(0.55, PIT_WHEEL_ON, p);
      const reengage = smoothstep(0.585, 0.70, p);
      const gunWork = (engage * (1 - smoothstep(0.19, 0.30, p)) + reengage) * (1 - retreat);

      const oldWheel = hub.clone().add(V(side * (off * 0.44 + carryOut * 0.33 + retreat * 0.29),
        carryOut * 0.17, carryOut * 0.74));
      const newWheel = hub.clone().add(V(side * (1 - on) * blend(0.90, 0.44, carryIn),
        (1 - carryIn) * 0.20, -(1 - carryIn) * 0.76));
      if (p >= PIT_WHEEL_OFF) this.wheel(oldWheel, w, r, outgoing, carryOut * 0.15);
      if (p < PIT_WHEEL_ON) this.wheel(newWheel, w, r, incoming, (1 - carryIn) * -0.13);

      const impact = (smoothstep(.13,.16,p)*(1-smoothstep(.2,.24,p)) +
        smoothstep(.67,.70,p)*(1-smoothstep(.75,.79,p)))*Math.sin(340*p);
      const aim = nut.clone().add(V(side * (blend(1.04 + retreat * 0.24, 0.20, gunWork)+.009*impact),
        0.35 * (1 - gunWork), -0.12 * (1 - gunWork)));
      this.mechanic(V(side * (2.43 - 0.74 * gunWork + 0.22 * retreat), blend(0.78, 0.48, gunWork) + 0.12 * retreat, z),
        nut, 0.4 + gunWork * 0.49, aim, true, Math.sin(Math.PI*gunWork)*.55,.062);
      const gunOrientation = new THREE.Quaternion().setFromUnitVectors(UP, V(side, 0, 0));
      const tool = (x:number,y=0) => aim.clone().add(V(side*x,y,0));
      this.meshes.add(cylinder,metal,tool(-.143),V(.042,.12,.042),gunOrientation);
      this.meshes.add(trim,black,tool(-.183),V(.055,.04,.055),gunOrientation);
      this.meshes.add(cylinder,this.accent,tool(.015),V(.077,.19,.077),gunOrientation);
      this.meshes.add(trim,black,tool(.118),V(.065,.036,.065),gunOrientation);
      this.meshes.add(box,black,tool(.055,-.091),V(.06,.14,.057));
      this.meshes.add(trim,metal,tool(.055,-.17),V(.018,.038,.018));
      const socket = tool(.055,-.185);
      let prev = socket;
      for(let j=1;j<=10;j++) {
        const t = j/10;
        const next = V(blend(socket.x,side*3.35,t),.017+(socket.y-.017)*(1-t)**5,
          blend(socket.z,z+.34,t)-.27*Math.sin(t*2*Math.PI));
        const d = next.clone().sub(prev);
        this.meshes.add(hose,black,between(prev,next,.5),V(.014,d.length()+.006,.014),
          new THREE.Quaternion().setFromUnitVectors(UP,d.normalize()));
        prev = next;
      }

      const take = smoothstep(0.14, PIT_WHEEL_OFF, p);
      const offGrip = p < PIT_WHEEL_OFF ? between(V(side * (1.51+.44*standBack), 0.69, z + 0.59), hub, take) : oldWheel;
      this.mechanic(V(side * (1.65 + standBack*.44 - take * 0.12 + carryOut * 0.67 + retreat * 0.29),
        0.67 - 0.16 * take + carryOut * 0.25, z + 0.70 + carryOut * 0.28),
        offGrip, 0.56 + 0.27 * take - carryOut * 0.54, offGrip.clone().add(V(side*.13, 0.21, 0)), true,
        -carryOut * (1 - carryOut), 0.20);
      const onGrip = between(newWheel, V(side * 2.25, 0.73, z - 0.89), smoothstep(PIT_WHEEL_ON, 0.89, p));
      this.mechanic(V(side * (1.98 - carryIn * 0.45 + retreat * 0.87), blend(0.72, 0.5, carryIn) + 0.27 * retreat, z - 0.73),
        onGrip, 0.55 + carryIn * 0.2 - retreat * 0.45, onGrip.clone().add(V(side*.13, 0.21, 0)), true,
        carryIn * (1 - carryIn), 0.20);
    }

    // Both quick-release jacks retract before the car can move.
    const insert = smoothstep(0.01, 0.115, p);
    const swing = smoothstep(0.68, 0.86, p);
    const jackClear = smoothstep(0.865, 0.995, p);
    for (const end of [-1, 1]) {
      const longitudinal = end < 0 ? this.spec.frontAxleFromCgM + 0.78 : this.spec.rearAxleFromCgM + 0.78;
      const x = pitSide*((1 - insert) * 1.69 + jackClear * 1.66);
      const foot = V(x, 0.095, end * (longitudinal + 0.28 + jackClear * 0.32));
      const pad = V(x, 0.16 + lift, end * longitudinal);
      const handle = V(x + pitSide*swing * 0.67, 0.88 - lift * 1.2, end * (longitudinal + 0.88 - swing * 0.21));
      this.bone(foot, handle, 0.055, metal);
      this.meshes.add(trim,black,handle,V(.023,.41,.023),JACK_AXLE);
      this.bone(foot,pad,.086,this.accent);
      this.meshes.add(box, 0x343d42, foot, V(0.24, 0.14, 0.54));
      this.meshes.add(box, metal, pad, V(0.16, 0.052, 0.23));
      for (const side of [-1, 1]) {
        this.meshes.add(cylinder, black, foot.clone().add(V(side * 0.14, -0.027, 0.12)),
          V(0.06, 0.043, 0.06), JACK_AXLE);
      }
      this.mechanic(V(x + pitSide*(0.12 + swing * 0.79), 0.88 - lift, end * (longitudinal + 1.25 - swing * 0.27)), pad,
        0.28 + lift, handle, true, (insert * (1 - insert) - swing * (1 - swing)) * 2.9);
    }
    const signal = V(pitSide*2.95, 0.96, -3.05);
    this.mechanic(signal, V(0, 0, -4), 0.08,
      V(pitSide*2.59, 1.18 + .48*smoothstep(.85,.99,p), -3.36), false);
    this.meshes.end();
  }
}

const JACK_AXLE = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.PI / 2);
