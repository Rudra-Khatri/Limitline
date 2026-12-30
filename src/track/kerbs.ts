import { clamp, smoothstep } from '../core/math';

export function kerbRamp(zone: KerbZone, s: number) {
  if (zone.profile === 'flat') return 1;
  const length = Math.min(1.35, (zone.endS - zone.startS) * 0.24);
  return smoothstep(0, length, s-zone.startS) * smoothstep(0, length, zone.endS-s);
}

export type KerbSide = 'left' | 'right';
export type KerbProfile = 'flat' | 'bevel' | 'raised';
export type KerbPaint = 'red' | 'blue' | 'yellow' | 'white';
export type KerbShape = 'uniform' | 'taper' | 'arch';

export interface KerbZone {
  startS: number;
  endS: number;
  side: KerbSide;
  width?: number;
  /** Optional start/end widths (m) for tapered or apex-arched kerbs. */
  gravelWidth?: number;
  startWidth?: number;
  endWidth?: number;
  /** Optional lateral shift from track edge (m; + outward into verge, - inward over tarmac). */
  offset?: number;
  /** Optional vertical multiplier (0.2..2.5) for shaping bevel/sausage kerb relief. */
  heightScale?: number;
  shape?: KerbShape;
  profile?: KerbProfile;
  paint?: KerbPaint;
  stripe?: number;
}

export interface StudioKerb {
  id: string;
  start: number;
  span: number;
  side: KerbSide;
  width: number;
  gravelWidth?: number;
  startWidth?: number;
  endWidth?: number;
  offset?: number;
  heightScale?: number;
  shape?: KerbShape;
  profile: KerbProfile;
  paint: KerbPaint;
  stripe: number;
}

export const KERB_PAINT = { red: 0xe32428, blue: 0x0c72d8, yellow: 0xf4c41e, white: 0xf3f3ee };
export const KERB_WIDTH = 1.25;
export const lapFraction = (value: number) => ((value % 1) + 1) % 1;

/** Returns the effective kerb width at normalized longitudinal progress [0..1]. */
export function kerbWidthAt(
  zone: Pick<KerbZone, 'width' | 'startWidth' | 'endWidth' | 'shape'>,
  progress: number,
): number {
  const t = clamp(progress, 0, 1);
  const peak = zone.width ?? KERB_WIDTH;
  const shape = zone.shape ?? 'uniform';
  if (shape === 'taper') {
    const a = zone.startWidth ?? peak;
    const b = zone.endWidth ?? Math.max(0.25, peak * 0.35);
    return a + (b - a) * smoothstep(0, 1, t);
  }
  if (shape === 'arch') {
    const a = zone.startWidth ?? Math.max(0.35, peak * 0.45);
    const b = zone.endWidth ?? Math.max(0.35, peak * 0.45);
    const base = a + (b - a) * t;
    const swell = Math.sin(t * Math.PI);
    return Math.max(0.25, base + (peak - base) * swell * swell);
  }
  return peak;
}

export function splitKerb(kerb: StudioKerb, length: number): KerbZone[] {
  const start = lapFraction(kerb.start);
  const end = start + clamp(kerb.span, 0, 0.95);
  const zone = {
    side: kerb.side,
    width: kerb.width,
    gravelWidth: kerb.gravelWidth,
    startWidth: kerb.startWidth,
    endWidth: kerb.endWidth,
    offset: kerb.offset,
    heightScale: kerb.heightScale,
    shape: kerb.shape,
    profile: kerb.profile,
    paint: kerb.paint,
    stripe: kerb.stripe,
  };
  return end > 1 ? [{ ...zone, startS: start * length, endS: length }, { ...zone, startS: 0, endS: (end - 1) * length }] :
    [{ ...zone, startS: start * length, endS: end * length }];
}

export function authoredKerbZones(kerbs: readonly StudioKerb[], length: number): KerbZone[] {
  let result: KerbZone[] = [];
  for (const kerb of kerbs) for (const section of splitKerb(kerb, length)) {
    result = result.flatMap(existing => {
      if (existing.side !== section.side || existing.endS <= section.startS || existing.startS >= section.endS) return [existing];
      const remaining: KerbZone[] = [];
      if (existing.startS < section.startS) remaining.push({ ...existing, endS: section.startS });
      if (existing.endS > section.endS) remaining.push({ ...existing, startS: section.endS });
      return remaining;
    });
    result.push(section);
  }
  return result;
}

// Heights relative to the driving plane. The render-only asphalt offset
// belongs on the mesh, never in the wheel or floor collision height.
export function kerbLift(profile: KerbProfile, across: number): number {
  const edge = smoothstep(0, .2, across) * (1 - smoothstep(.78, 1, across));
  if (profile === 'flat') return .005 * edge;
  // Authentic FIA GT3 apex kerb (~4.9 cm macro crown) so cars ride kerbs hard without launching.
  if (profile === 'raised') return (.008 + .046 * smoothstep(.1, .78, across)) * edge;
  return (.006 + .016 * across) * edge;
}

export function kerbSpacing(zone: KerbZone) {
  return clamp((zone.stripe ?? 2.2) * .5, .75, 1.45);
}

// Rounded individual teeth with a short low section between each pair.
export function kerbRib(zone: KerbZone, s: number, across: number) {
  if (zone.profile === 'flat') return 0;
  const phase = (s - zone.startS) / kerbSpacing(zone);
  const tooth = 1 - Math.abs(2 * (phase - Math.floor(phase)) - 1);
  const edge = smoothstep(0, .26, across) * (1 - smoothstep(.7, 1, across));
  return edge * (zone.profile === 'raised' ? .020 : .022) * smoothstep(.12, .95, tooth);
}
