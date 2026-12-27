import { GRAVITY } from '../core/math';
import type { GroundSample } from './vehiclePhysics';

// The racing line speed includes acceleration limits from the preceding
// bend. Use the road geometry ahead so that limit cannot hold the exit back.
export function gtCornerOverspeed(sample: NonNullable<GroundSample['sampleAtS']>, station: number,
  speed: number, wetness: number, level: number): number {
  if (level <= 0) return 0;
  const high = level === 2;
  const grip = (high ? 1.35 : 1.57) * GRAVITY * (1 - 0.45 * wetness);
  const decel = (high ? 13 : 15.5) * (1 - 0.36 * wetness);
  const margin = speed * 0.22 + 1;
  const horizon = Math.min(350, speed ** 2 / (2 * decel) + margin);
  let excess = 0;
  for (let ahead = 0; ahead <= horizon; ahead += 3) {
    const road = sample(station + ahead);
    const curve = Math.abs(road.cornerCurvature ?? road.curvature);
    const demand = curve - 0.0012 * (1 - 0.4 * wetness);
    if (demand <= 0) continue;
    const apexSq = Math.max(15 ** 2, grip * (road.cornerFactor ?? 1) / demand);
    const allowedSq = apexSq + 2 * decel * Math.max(0, ahead - margin);
    if (allowedSq >= speed ** 2) continue;
    // An opening exit needs no continuing correction for the old apex.
    // Still evaluate every later bend independently, including chicanes.
    if (ahead <= 12) {
      const next = sample(station + ahead + 10);
      if (Math.abs(next.cornerCurvature ?? next.curvature) < curve * 0.85) continue;
    }
    excess = Math.max(excess, speed - Math.sqrt(allowedSq));
  }
  return excess;
}
