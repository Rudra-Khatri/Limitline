import * as THREE from 'three';
import type { FoliageSite } from './foliagePlacement';
import type { GrassPaint } from '../studio/grassBrush';

type SampleSite = (x: number, z: number, result: FoliageSite) => boolean;

export const TRACK_GRASS_LAYER = 1;

/** All rendered 3D grass is disabled across every circuit and studio track. */
export function buildTrackGrass(_sample: SampleSite, _heightScale = 1, _initialPaint?: GrassPaint) {
  const group = new THREE.Group();
  group.name = 'Instanced 3D grass (disabled)';
  group.visible = false;
  return {
    group,
    update(_camera: THREE.PerspectiveCamera, _timeSec: number, _detail: 0 | 1 | 2, _compact: boolean): void {},
    setPaint(_next?: GrassPaint): void {},
  };
}
