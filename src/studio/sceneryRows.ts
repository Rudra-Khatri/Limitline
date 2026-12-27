import { alongTrack, corridorBlocker } from '../track/circuitAssets';
import { buildingSite, buildingsOverlap, rectangleOutline, type BuildingSite } from '../track/buildingSites';
import type { TrackSpline } from '../track/trackSpline';
import type { SceneryTransform } from './placement';

export interface RowSettings { count: number; gap: number; setback: number; follow: boolean }
export type RowPreview = { transform: SceneryTransform; width:number; depth:number; blocked?: string };

// The same plan drives the map ghosts, 3D snap label and committed batch.
// Test each complete rectangle against both existing and newly accepted sites.
export function planSceneryRow(track: TrackSpline | undefined, point: {x:number;z:number},
  width: number, depth: number, yaw: number, settings: RowSettings, occupied: readonly BuildingSite[], board = false) {
  const result: RowPreview[] = [];
  const ground = settings.follow && track?.queryGround(point.x,point.z);
  const sites = [...occupied];
  const side = ground && ground.trackOffset < 0 ? -1 : 1;
  const angle = yaw*Math.PI/180;
  const outline = rectangleOutline(width+0.35,depth+0.35);
  const stride = width + Math.max(0.45,settings.gap);
  let advance = 0;
  for (let i=0; i<settings.count; i++) {
    let candidate: RowPreview | undefined;
    for (let attempt=0; attempt<(ground ? 10 : 1); attempt++) {
      let transform: SceneryTransform;
      if (ground && track) {
        const station = ground.trackS + i*stride + advance;
        const sample = track.getSampleAtS(station);
        const rail = side < 0 ? -sample.leftBarrier : sample.rightBarrier;
        transform = alongTrack(track,station,side,board ? rail-depth/2-0.52-attempt*0.16 : rail+depth/2+settings.setback+attempt*2);
      } else {
        transform = { x:point.x+i*stride*Math.cos(angle), z:point.z-i*stride*Math.sin(angle), yaw,lift:0 };
      }
      const site = buildingSite('row-'+i,'another module',outline,transform);
      const blocker = corridorBlocker(track,site,board) ?? sites.find(other=>buildingsOverlap(site,other));
      candidate = {transform,width,depth,blocked:blocker?.name};
      if (!blocker) { sites.push(site); break; }
      if (ground && blocker.id.startsWith('row-')) advance += Math.max(0.5,width*0.08);
    }
    result.push(candidate!);
  }
  return result;
}
