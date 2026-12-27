import { TEAMS } from '../sim/grid';
import { PIT_BOX_OFFSET, type TrackSpline } from './trackSpline';

type PaintRect = (from: number, to: number, left: number, right: number) => void;

export function paintPitBoxes(track: TrackSpline, paint: PaintRect): void {
  if (!track.pitLane.boxes) return;
  const box = track.pitLane.boxOffset ?? PIT_BOX_OFFSET;
  const halfWidth = track.pitLane.boxHalfWidth ?? 1.55;
  for (const [team] of TEAMS.entries()) {
    const stop = track.getPitBoxDistance(team);
    const left = box - halfWidth;
    const right = box + halfWidth;
    paint(stop + 3.35, stop + 3.55, left, right);
    for (const offset of [left, right - 0.14]) {
      paint(stop - 4.55, stop + 3.35, offset, offset + 0.14);
    }
    paint(stop + 1.68, stop + 1.86, left, box - 0.63);
    paint(stop + 1.68, stop + 1.86, box + 0.63, right);
    paint(stop + 2.55, stop + 3.35, box - 0.08, box + 0.08);
  }
}
