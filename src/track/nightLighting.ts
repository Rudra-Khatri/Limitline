import { garageFrontage } from './buildingSites';
import * as THREE from 'three';
import type { TrackSpline } from './trackSpline';

// Keep the baked road lighting and local light pool without visible lamp props.
export function circuitLighting(track: TrackSpline, road: THREE.BufferAttribute, height: (x:number,z:number)=>number) {
  const group = new THREE.Group();
  group.name = 'Circuit floodlighting';
  group.visible = false;
  const count = Math.max(4, Math.round(track.totalLength / 42));
  const spacing = track.totalLength / count;
  const sources: THREE.Vector3[] = [];
  const day = road.array.slice();
  const night = day.slice();
  for (let i = 0; i < count; i++) {
    const s = i * spacing;
    const { pos, right, sample } = track.getInterpolatedAtS(s);
    for (const side of i % 2 ? [1,-1] : [-1,1]) {
      const d = (side < 0 ? sample.leftBarrier : sample.rightBarrier) + side * 0.55;
      const x = pos.x + right.x * d, z = pos.z + right.z * d;
      if (track.getPitPavementEdge(x,z) < 2) continue;
      const y = Math.max(pos.y + 16, height(x,z) + 13);
      sources.push(new THREE.Vector3(x,y,z));
      break;
    }
  }
  if (track.pitLane.boxes && track.pitLength && track.pitLane.garageStyle !== 'open') {
    for (let team=0;team<10;team+=2) {
      const s = track.getPitBoxDistance(team);
      const bay = track.getPitStation(s, track.pitSide*(garageFrontage(track,s)+0.7));
      if (!bay) continue;
      const p = bay.position;
      const base = p.y + (track.pitLane.garageStyle === 'club' ? 4 : 8);
      sources.push(new THREE.Vector3(p.x,base+5.5,p.z));
    }
  }
  // Five vertices across each ribbon row. Feather the edge of each light pool.
  for (let i = 0; i < road.count; i++) {
    const phase = Math.floor(i / 5) / track.samples.length * count;
    const falloff = Math.cos(Math.PI * phase) ** 2;
    const strength = 1.65 + 1.55 * falloff;
    for (let k = 0; k < 3; k++) night[i*3+k] *= strength;
  }
  const pool = Array.from({length: 4}, () => new THREE.PointLight(0xe4f2ff,0,60,2));
  const beam = new THREE.SpotLight(0xfff5dc, 2900, 92, 0.35, 0.84, 1.65);
  group.add(...pool,beam,beam.target);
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
