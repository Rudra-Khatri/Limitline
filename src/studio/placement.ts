import * as THREE from 'three';
import { clamp } from '../core/math';
import type { TrackSpline } from '../track/trackSpline';

export interface SceneryTransform {
  x: number;
  z: number;
  lift: number;
  yaw: number;
  pitch?: number;
  roll?: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
}

export type StudioTransformMode = 'translate' | 'rotate' | 'scale';
export type StudioHandle = 'x' | 'z' | 'plane' | 'rotate' | 'width' | 'depth' | 'uniform';

export function snapValue(value: number, step: number): number {
  return step > 0 ? Math.round(value / step) * step : value;
}

export function propGroundHeight(track: TrackSpline | undefined, heightAt: (x: number, z: number) => number,
  x: number, z: number): number {
  if (!track) return heightAt(x, z);
  const ground = track.queryVisualGround(x, z);
  const sample = track.getInterpolatedAtS(ground.trackS);
  const verge = ground.trackOffset < 0 ? -sample.sample.leftBarrier : sample.sample.rightBarrier;
  return ground.surface === 'pitlane' || Math.hypot(sample.pos.x - x, sample.pos.z - z) <= verge
    ? ground.groundY : heightAt(x, z);
}

export function editScale(value: number, step: number): number {
  return clamp(snapValue(value, step), 0.05, 12);
}

export function applySceneryTransform(object: THREE.Object3D, prop: SceneryTransform, y: number, size = 1): void {
  object.position.set(prop.x, y + prop.lift, prop.z);
  object.rotation.set(THREE.MathUtils.degToRad(prop.pitch ?? 0), THREE.MathUtils.degToRad(prop.yaw),
    THREE.MathUtils.degToRad(prop.roll ?? 0), 'YXZ');
  object.scale.set(size * (prop.scaleX ?? 1), size * (prop.scaleY ?? 1), size * (prop.scaleZ ?? 1));
}
