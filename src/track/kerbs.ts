import { clamp, smoothstep } from '../core/math';

export type KerbSide = 'left' | 'right';
export type KerbProfile = 'flat' | 'bevel' | 'raised';
export type KerbPaint = 'red' | 'blue' | 'yellow' | 'white';

export interface KerbZone {
  startS: number;
  endS: number;
  side: KerbSide;
  width?: number;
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
  profile: KerbProfile;
  paint: KerbPaint;
  stripe: number;
}

export const KERB_PAINT = { red: 0xd5423e, blue: 0x3a71c6, yellow: 0xe2bc39, white: 0xe6e7d9 };
export const KERB_WIDTH = 1.25;
export const lapFraction = (value: number) => ((value % 1) + 1) % 1;

export function splitKerb(kerb: StudioKerb, length: number): KerbZone[] {
  const start = lapFraction(kerb.start);
  const end = start + clamp(kerb.span, 0, 0.95);
  const zone = { side: kerb.side, width: kerb.width, profile: kerb.profile, paint: kerb.paint, stripe: kerb.stripe };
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

export function kerbLift(profile: KerbProfile, across: number): number {
  if (profile === 'flat') return 0.027;
  if (profile === 'raised') return 0.029 + 0.118 * smoothstep(0.03, 0.88, across);
  return 0.036 + 0.039 * across;
}
