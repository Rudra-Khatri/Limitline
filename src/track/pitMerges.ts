import * as THREE from 'three';
import { TRACK_SURFACE_LIFTS, type TrackSpline } from './trackSpline';
import type { Vec3 } from '../core/types';

export interface MergeSection { left: Vec3; right: Vec3; station: number }
const mergeCache = new WeakMap<TrackSpline, MergeSection[][]>();

// Pave the narrow wedge between the two ribbons at the divergence and convergence.
export function pitMergeSections(track: TrackSpline): MergeSection[][] {
  if (!track.pitLane.joinStyle) return [];
  const cached = mergeCache.get(track);
  if (cached) return cached;
  const runs: MergeSection[][] = [];
  let run: MergeSection[] = [];
  const count = Math.ceil(track.pitLength / 1.4);
  for (let i = 0; i <= count; i++) {
    const station = i * track.pitLength / count;
    if (!track.isPitJoinZone(station)) { run = []; continue; }
    const pit = track.getPitStation(station, -track.getPitLaneHalfWidth(station))!.position;
    const ground = track.queryGround(pit.x, pit.z, undefined, 0);
    const gap = ground.trackOffset - ground.trackHalfWidth;
    if (gap < -0.2 || gap > 4.2) { run = []; continue; }
    const { pos, right } = track.getInterpolatedAtS(ground.trackS);
    const width = ground.trackHalfWidth - 0.025;
    const edge = { x: pos.x + width * right.x, y: pos.y + width * right.y, z: pos.z + width * right.z };
    if (!run.length) runs.push(run);
    run.push({ left: edge, right: { ...pit, y: ground.groundY }, station });
  }
  const result = runs.filter(run => run.length >= 3);
  mergeCache.set(track, result);
  return result;
}

export function buildPitMergePaint(track: TrackSpline, preview = false): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Paved pit merge tapers';
  const surface: number[] = [], paint: number[] = [], white: number[] = [];
  const at = (row: MergeSection, t: number, lift: number) => {
    const { left: a, right: b } = row;
    return [THREE.MathUtils.lerp(a.x, b.x, t), THREE.MathUtils.lerp(a.y, b.y, t) + lift, THREE.MathUtils.lerp(a.z, b.z, t)];
  };
  const quad = (out: number[], a: number[], b: number[], c: number[], d: number[]) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
  const lift = TRACK_SURFACE_LIFTS.asphalt + (preview ? 0.015 : 0.004);
  for (const run of pitMergeSections(track)) {
    for (let i = 1; i < run.length; i++) {
      const a = run[i - 1], b = run[i];
      quad(surface, at(a, 0, lift), at(a, 1, lift), at(b, 1, lift), at(b, 0, lift));
      for (const side of [0, 1]) {
        const t = side ? 0.89 : 0;
        quad(white, at(a, t, lift + 0.016), at(a, t + 0.11, lift + 0.016),
          at(b, t + 0.11, lift + 0.016), at(b, t, lift + 0.016));
      }
    }
    if (track.pitLane.joinStyle !== 'chevrons') continue;
    for (let i = 1; i + 3 < run.length; i += 4) {
      const [a, b, c, d] = run.slice(i, i + 4);
      const h = lift + 0.02;
      for (const side of [0.10, 0.90]) {
        const reverse = a.station > track.pitLength / 2;
        quad(paint, at(reverse ? c : a, side, h), at(reverse ? a : c, 0.5, h),
          at(reverse ? b : d, 0.5, h), at(reverse ? d : b, side, h));
      }
    }
  }
  const add = (values: number[], color: number, markings = false) => {
    if (!values.length) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(values, 3));
    geometry.computeVertexNormals();
    const material = markings ? new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }) :
      new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = !markings;
    group.add(mesh);
  };
  add(surface, track.pitLane.joinStyle === 'chevrons' ? 0xa03229 : preview ? 0x4c5357 : 0x444747);
  add(paint, 0xe7e4d9, true);
  add(white, 0xe2dfd3, true);
  return group;
}
