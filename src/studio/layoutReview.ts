import { clamp } from '../core/math';
import type { TrackSpline } from '../track/trackSpline';

export const bendColors = ['#52e39d', '#ffab42', '#ff575f'];
const points = (fraction: number) => Math.round(100 * clamp(fraction, 0, 1));

// Geometry estimates, independent of vehicle, weather and the line chosen by a driver.
export function reviewLayout(track: TrackSpline) {
  const { samples, totalLength } = track;
  const n = samples.length;
  const ds = totalLength / n;
  const bands = samples.map(s => {
    const k = Math.abs(s.cornerCurvature!);
    return k < 1/420 ? -1 : k < 1/140 ? 0 : k < 1/55 ? 1 : 2;
  });
  let room = 0, abrupt = 0, straight = 0, passing = 0, turns = 0;
  const mix = [0,0,0];
  // Begin inside a bend so a straight crossing the timing line counts once.
  const first = Math.max(0, bands.findIndex(b => b >= 0));
  const span = Math.max(1, Math.round(12 / ds));
  for (let j = 1; j <= n; j++) {
    const i = (j + first) % n;
    const s = samples[i];
    const width = clamp((s.width - 6) / 7, 0, 1);
    room += width;
    if (bands[i] < 0) { straight += ds; continue; }
    turns++;
    mix[bands[i]]++;
    const change = Math.abs(s.cornerCurvature! - samples[(i+n-span%n)%n].cornerCurvature!);
    abrupt += clamp((change - 0.007) / 0.023, 0, 1);
    if (straight > 100) {
      const exit = samples[(i + Math.round(45/ds)) % n];
      passing += clamp((straight - 100) / 260, 0, 1) * width * clamp(Math.abs(exit.cornerCurvature!)*100, 0, 1);
    }
    straight = 0;
  }
  const overtaking = points(passing / Math.max(1, totalLength / 1800));
  const variety = turns ? 1.5 * (1 - mix.reduce((v,c) => v + (c/turns)**2, 0)) : 0;
  const cornering = turns ? points(0.55 * (1 - abrupt/turns) + 0.45 * variety) : 0;
  const raceability = points(0.45 * room/n + 0.0035 * overtaking + 0.002 * cornering);
  return { bands, raceability, cornering, overtaking };
}
