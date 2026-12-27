import { getCircuitProfile, isStreetArchetype } from './circuitProfiles';
import { ClampToEdgeWrapping, DataTexture, LinearFilter, NoColorSpace, RGBAFormat, UnsignedByteType, Vector2 } from 'three';
import { clamp, lerp } from '../core/math';
import { KERB_WIDTH } from './kerbs';
import type { TrackSpline } from './trackSpline';

// Linear signed distance in metres, saturated beyond the band on either side.
export const SDF_RANGE_M = 16;

export interface LayoutSample {
  distanceM: number;
  feature: number;
  progress: number;
  lateral: number;
}

function bake(track: TrackSpline, size: number, min: Vector2, max: Vector2): Uint8Array<ArrayBuffer> {
  const { samples, totalLength, kerbZones } = track;
  const n = samples.length;
  min.set(Infinity, Infinity);
  max.set(-Infinity, -Infinity);
  for (const { pos, halfWidth } of samples) {
    const pad = halfWidth + SDF_RANGE_M;
    min.x = Math.min(min.x, pos.x - pad);
    min.y = Math.min(min.y, pos.z - pad);
    max.x = Math.max(max.x, pos.x + pad);
    max.y = Math.max(max.y, pos.z + pad);
  }
  const dx = (max.x - min.x) / size, dz = (max.y - min.y) / size;
  const bytes = new Uint8Array(size * size * 4);
  const maxKerb = kerbZones.reduce((width, zone) => Math.max(width, zone.width ?? KERB_WIDTH), 0);

  // At fixed Z each station's squared distance is x² - 2*stationX*x + cost.
  // Sweep in increasing X, retaining only stations that win an interval
  // on this row. The three scratch arrays are reused for the entire bake.
  const order = samples.map((_, i) => i).sort((a, b) => samples[a].pos.x - samples[b].pos.x);
  const winners = new Int32Array(n);
  const costs = new Float64Array(n);
  const starts = new Float64Array(n);
  for (let row = 0, index = 0; row < size; row++) {
    const z = min.y + (row + 0.5) * dz;
    let count = 0;
    for (const i of order) {
      const p = samples[i].pos;
      const cost = p.x * p.x + (z - p.z) ** 2;
      let start = -Infinity;
      while (count) {
        const last = count - 1;
        const span = p.x - samples[winners[last]].pos.x;
        if (span === 0) start = cost < costs[last] ? -Infinity : Infinity;
        else start = (cost - costs[last]) / (2 * span);
        if (start > starts[last]) break;
        count--;
      }
      if (start === Infinity) continue;
      starts[count] = count ? start : -Infinity;
      costs[count] = cost;
      winners[count++] = i;
    }

    for (let col = 0, cell = 0; col < size; col++) {
      const x = min.x + (col + 0.5) * dx;
      while (cell + 1 < count && starts[cell + 1] <= x) cell++;
      // Refine onto both adjoining segments, including the closing segment.
      // At stacked crossings only one XZ layer can be represented.
      const nearest = winners[cell];
      let best = Infinity, segment = 0, fraction = 0;
      for (let k = nearest - 1; k <= nearest; k++) {
        const i = k < 0 ? n - 1 : k;
        const p = samples[i].pos, q = samples[(i + 1) % n].pos;
        const vx = q.x - p.x, vz = q.z - p.z;
        const t = clamp(((x - p.x) * vx + (z - p.z) * vz) / (vx * vx + vz * vz || 1), 0, 1);
        const d2 = (x - p.x - t * vx) ** 2 + (z - p.z - t * vz) ** 2;
        if (d2 < best) {
          best = d2;
          segment = i;
          fraction = t;
        }
      }
      const a = samples[segment], b = samples[(segment + 1) % n];
      const rx = lerp(a.right.x, b.right.x, fraction), rz = lerp(a.right.z, b.right.z, fraction);
      const side = (x - lerp(a.pos.x, b.pos.x, fraction)) * rx + (z - lerp(a.pos.z, b.pos.z, fraction)) * rz;
      const half = lerp(a.halfWidth, b.halfWidth, fraction) * Math.sqrt(rx * rx + rz * rz);
      const offset = Math.sqrt(best);
      const distance = offset - half;
      const s = lerp(a.s, segment === n - 1 ? totalLength : b.s, fraction);
      // Same 22 cm inner paint strip as TrackSpline.queryGround.
      let feature = distance < -0.22 ? Math.round(0.35 * 255) : distance <= 0 ? Math.round(0.70 * 255) : 0;
      if (distance > 0 && distance <= maxKerb) {
        const edge = side < 0 ? 'left' : 'right';
        for (let k = kerbZones.length - 1; k >= 0; k--) {
          const zone = kerbZones[k];
          if (zone.side !== edge || s < zone.startS || s > zone.endS) continue;
          if (distance <= (zone.width ?? KERB_WIDTH)) feature = 255;
          break;
        }
      }
      bytes[index++] = Math.round(255 * clamp(0.5 + distance / (2 * SDF_RANGE_M), 0, 1));
      bytes[index++] = feature;
      bytes[index++] = Math.round(255 * s / totalLength);
      bytes[index++] = Math.round(255 * clamp(0.5 + Math.sign(side) * offset / (2 * half), 0, 1));
    }
  }
  return bytes;
}

// RGBA = signed distance, feature, lap fraction, lateral (left 0, right 1).
// Vector2.y represents world Z. The data stays CPU-side until a material uses it.
export class TrackLayout {
  readonly worldBoundsMin = new Vector2();
  readonly worldBoundsMax = new Vector2();
  readonly dataTexture: DataTexture;
  private readonly bytes: Uint8Array<ArrayBuffer>;
  private disposed = false;

  readonly resolution: 512 | 1024;

  constructor(track: TrackSpline, venueId?: string) {
    const resolution = this.resolution = isStreetArchetype(getCircuitProfile(venueId)) ? 1024 : 512;
    this.bytes = bake(track, resolution, this.worldBoundsMin, this.worldBoundsMax);
    const texture = this.dataTexture = new DataTexture(this.bytes, resolution, resolution, RGBAFormat, UnsignedByteType);
    texture.colorSpace = NoColorSpace;
    texture.flipY = texture.generateMipmaps = false;
    texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
    texture.minFilter = texture.magFilter = LinearFilter;
    texture.needsUpdate = true;
  }

  worldToUV(x: number, z: number, out = new Vector2()): Vector2 {
    const min = this.worldBoundsMin, max = this.worldBoundsMax;
    return out.set((x - min.x) / (max.x - min.x), (z - min.y) / (max.y - min.y));
  }

  private readonly uv = new Vector2();

  // Match GL_LINEAR at texel centres. Supply a reusable output for hot queries.
  sample(x: number, z: number, out: LayoutSample = { distanceM: 0, feature: 0, progress: 0, lateral: 0 }): LayoutSample {
    const uv = this.worldToUV(x, z, this.uv);
    const n = this.resolution;
    const u = clamp(uv.x * n - 0.5, 0, n - 1), v = clamp(uv.y * n - 0.5, 0, n - 1);
    const i = Math.floor(u), j = Math.floor(v);
    const a = (j * n + i) * 4, b = i === n - 1 ? a : a + 4;
    const stride = j === n - 1 ? 0 : n * 4;
    for (let channel = 0; channel < 4; channel++) {
      const p = this.bytes[a + channel];
      let q = this.bytes[b + channel], r = this.bytes[a + stride + channel], s = this.bytes[b + stride + channel];
      // Unwrap lap progress before blending across the finish line.
      if (channel === 2) {
        q -= 255 * Math.round((q - p) / 255);
        r -= 255 * Math.round((r - p) / 255);
        s -= 255 * Math.round((s - p) / 255);
      }
      const value = lerp(lerp(p, q, u - i), lerp(r, s, u - i), v - j) / 255;
      if (channel === 0) out.distanceM = (value - 0.5) * 2 * SDF_RANGE_M;
      else if (channel === 1) out.feature = value;
      else if (channel === 2) out.progress = value - Math.floor(value);
      else out.lateral = value;
    }
    return out;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.dataTexture.dispose();
  }
}
