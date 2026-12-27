import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';

// Reduce the real chassis and wings once in car coordinates. Discard seams,
// paint attributes and cockpit hardware which cannot affect the silhouette.
function chassisGeometry(mount:THREE.Group) {
  const vertices:number[] = [], indices:number[] = [];
  const p = new THREE.Vector3();
  mount.updateMatrixWorld(true);
  const inverse = mount.matrixWorld.clone().invert();
  const transform = new THREE.Matrix4();
  for (const part of mount.children) {
    if (part.name.startsWith('wheel-') || part.name === 'steering') continue;
    part.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh) || mesh.material.transparent || /cockpit|lcd/i.test(mesh.material.name)) return;
      const {index,attributes:{position}} = mesh.geometry;
      const base = vertices.length/3;
      transform.multiplyMatrices(inverse,mesh.matrixWorld);
      for (let i=0;i<position.count;i++) {
        p.fromBufferAttribute(position,i).applyMatrix4(transform);
        vertices.push(p.x,p.y,p.z);
      }
      for (let i=0;i<(index?.count ?? position.count);i++) indices.push(base+(index ? index.getX(i) : i));
    });
  }
  const packed = new Float32Array(vertices);
  const raw = new Uint32Array(indices);
  const reduced = raw.length>10800 ? MeshoptSimplifier.simplifySloppy(raw,packed,3,null,10800,1)[0] : raw;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(packed,3));
  geometry.setIndex(new THREE.BufferAttribute(reduced,1));
  return geometry;
}

export function playerShadow(mount:THREE.Group, spec:VehiclePhysicalSpec) {
  // Three traverses the same visible meshes for camera and shadow passes.
  // These two depth proxies leave the canvas colour and depth untouched.
  const material = new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false,side:THREE.DoubleSide});
  const body = new THREE.Mesh(chassisGeometry(mount),material);
  const wheels = new THREE.InstancedMesh(new THREE.CylinderGeometry(1,1,1,20).rotateZ(Math.PI/2),material,4);
  body.name = 'Player chassis and wing shadow';
  wheels.name = 'Player wheel shadows';
  const hubs = mount.children.filter(o=>o.name.startsWith('wheel-'));
  const m = new THREE.Matrix4(), scale = new THREE.Vector3();
  const group = new THREE.Group();
  group.add(body,wheels);
  group.visible = false;
  body.castShadow = wheels.castShadow = true;
  wheels.frustumCulled = false;
  mount.add(group);
  return {
    group,
    update() {
      wheels.count = 0;
      for (let i=0;i<hubs.length;i++) {
        const hub = hubs[i];
        if (!hub.visible || !hub.children[0].visible) continue;
        const radius = i<2 ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM;
        const width = 0.30;
        m.compose(hub.position,hub.quaternion,scale.set(width,radius,radius));
        wheels.setMatrixAt(wheels.count++,m);
      }
      wheels.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      group.removeFromParent();
      wheels.dispose();
      wheels.geometry.dispose();
      body.geometry.dispose();
      material.dispose();
    },
  };
}
