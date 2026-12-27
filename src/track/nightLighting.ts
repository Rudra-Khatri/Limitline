import { garageFrontage } from './buildingSites';
import * as THREE from 'three';
import type { TrackSpline } from './trackSpline';

// Use a fixed light budget. The full circuit keeps its fixture geometry and baked
// road lighting, even when a lamp is outside the local pool of dynamic lights.
export function circuitLighting(track: TrackSpline, road: THREE.BufferAttribute, height: (x:number,z:number)=>number) {
  const group = new THREE.Group();
  group.name = 'Circuit floodlighting';
  group.visible = false;
  const count = Math.max(4, Math.round(track.totalLength / 42));
  const spacing = track.totalLength / count;
  const sources: THREE.Vector3[] = [];
  const bases: number[] = [];
  const headings: number[] = [];
  const day = road.array.slice();
  const night = day.slice();
  for (let i = 0; i < count; i++) {
    const s = i * spacing;
    const { pos, right, sample } = track.getInterpolatedAtS(s);
    for (const side of i % 2 ? [1,-1] : [-1,1]) {
      const d = (side < 0 ? sample.leftBarrier : sample.rightBarrier) + side * 0.55;
      const x = pos.x + right.x * d, z = pos.z + right.z * d;
      if (track.getPitPavementEdge(x,z) < 2) continue;
      const base = Math.min(pos.y, height(x,z)) - 1;
      const y = Math.max(pos.y + 16, height(x,z) + 13);
      sources.push(new THREE.Vector3(x,y,z));
      bases.push(base);
      headings.push(Math.atan2(-side * right.x, -side * right.z));
      break;
    }
  }
  if (track.pitLane.boxes && track.pitLength && track.pitLane.garageStyle !== 'open') {
    for (let team=0;team<10;team+=2) {
      const s = track.getPitBoxDistance(team);
      const bay = track.getPitStation(s, garageFrontage(track,s)+0.7);
      if (!bay) continue;
      const p = bay.position;
      const base = p.y + (track.pitLane.garageStyle === 'club' ? 4 : 8);
      sources.push(new THREE.Vector3(p.x,base+5.5,p.z));
      bases.push(base);
      headings.push(bay.yaw-Math.PI/2);
    }
  }
  // Five vertices across each ribbon row. Feather the edge of each light pool.
  for (let i = 0; i < road.count; i++) {
    const phase = Math.floor(i / 5) / track.samples.length * count;
    const falloff = Math.cos(Math.PI * phase) ** 2;
    const strength = 1.65 + 1.55 * falloff;
    for (let k = 0; k < 3; k++) night[i*3+k] *= strength;
  }
  const metal = new THREE.MeshStandardMaterial({color: 0x66717a, roughness: 0.65});
  const bulb = new THREE.MeshBasicMaterial({color: new THREE.Color(5,6,7)});
  const block = new THREE.BoxGeometry();
  const poles = new THREE.InstancedMesh(block, metal, sources.length);
  const housings = new THREE.InstancedMesh(block, metal, sources.length);
  const panels = new THREE.InstancedMesh(block, bulb, sources.length * 6);
  const frame = new THREE.Object3D(), part = new THREE.Object3D();
  sources.forEach((p,i) => {
    const h = p.y - bases[i];
    frame.rotation.set(0,headings[i],0);
    frame.position.set(p.x,p.y-h/2,p.z);
    frame.scale.set(0.21,h,0.21);
    frame.updateMatrix();
    poles.setMatrixAt(i,frame.matrix);
    frame.position.copy(p);
    frame.rotation.set(0.58,headings[i],0,'YXZ');
    frame.scale.setScalar(1);
    frame.updateMatrix();
    part.scale.set(4.5,1.65,0.28);
    part.position.set(0,0,0);
    part.updateMatrix();
    housings.setMatrixAt(i,part.matrix.premultiply(frame.matrix));
    for (let j=0;j<6;j++) {
      part.scale.set(1.34,0.67,0.08);
      part.position.set((j%3-1)*1.46,j<3?-0.38:0.38,0.17);
      part.updateMatrix();
      panels.setMatrixAt(i*6+j,part.matrix.premultiply(frame.matrix));
    }
  });
  const haloGeometry = new THREE.BufferGeometry().setFromPoints(sources);
  const halos = new THREE.Points(haloGeometry, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      varying float fade;
      void main(){
        vec4 eye = modelViewMatrix * vec4(position,1.);
        gl_Position = projectionMatrix * eye;
        gl_PointSize = clamp(4900.0 / max(1.0,-eye.z), 6.0, 190.0);
        fade = 1.0 - smoothstep(180.,580.,-eye.z);
        gl_Position.z -= 0.00015 * gl_Position.w;
      }`,
    fragmentShader: `
      varying float fade;
      void main(){
        vec2 p = gl_PointCoord - .5;
        float glow = pow(max(0.,1.-length(p)*2.),3.);
        gl_FragColor = vec4(.54,.76,1.,fade*glow*.54);
      }`,
  }));
  const pool = Array.from({length: 4}, () => new THREE.PointLight(0xe4f2ff,0,60,2));
  const beam = new THREE.SpotLight(0xfff5dc, 2900, 92, 0.35, 0.84, 1.65);
  group.add(poles,housings,panels,halos,...pool,beam,beam.target);
  // Track one extra candidate so the last light fades before a swap in the pits.
  const nearest = new Int32Array(pool.length+1);
  const distances = new Float32Array(nearest.length);
  return {
    group,
    setNight(active: boolean, gt: boolean) {
      group.visible = active;
      beam.visible = active && gt;
      road.array.set(active ? night : day);
      road.needsUpdate = true;
    },
    update(position: THREE.Vector3, orientation: THREE.Quaternion) {
      if (!group.visible) return;
      distances.fill(Infinity);
      nearest.fill(-1);
      for (let i=0; i<sources.length; i++) {
        const d = sources[i].distanceToSquared(position);
        if (d >= distances[nearest.length-1]) continue;
        let j = nearest.length-1;
        while (j>0 && d < distances[j-1]) {
          distances[j] = distances[j-1];
          nearest[j] = nearest[j-1];
          j--;
        }
        distances[j] = d;
        nearest[j] = i;
      }
      for (let j=0; j<pool.length; j++) {
        if (nearest[j]>=0) pool[j].position.copy(sources[nearest[j]]);
        const distance = Math.sqrt(distances[j]);
        const separation = Math.sqrt(distances[pool.length]) - distance;
        const fade = Number.isFinite(distance) ? THREE.MathUtils.smoothstep(separation,0,12) : 0;
        pool[j].intensity = 1900 * fade * (1-THREE.MathUtils.smoothstep(distance,42,83));
      }
      if (beam.visible) {
        beam.position.set(0,0.24,-2.55).applyQuaternion(orientation).add(position);
        beam.target.position.set(0,-0.6,-37).applyQuaternion(orientation).add(position);
      }
    },
  };
}
