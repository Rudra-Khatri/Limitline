import * as THREE from 'three';
import { clamp, GRAVITY, smoothstep } from '../core/math';
import type { VehicleTelemetry } from '../core/types';
import type { TrackSpline } from './trackSpline';

const green = new THREE.Color(0x36df72);
const amber = new THREE.Color(0xffb52b);
const red = new THREE.Color(0xf33b39);
const lineRows = [[0.12, 0.43], [0.82, 0.29]] as const;

// Cached centre points on the same racing ribbon. Each live segment takes
// its opaque sRGB colour from the leading pair of vertices in the GPU buffer.
export interface RacingPreview {
  points: { x: number; z: number; css: string; rgb: number }[];
  direction: 1 | -1;
  station: number; // fractional segment index
  length: number;  // in segments
}

export function buildRacingLine(track: TrackSpline): {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  preview: RacingPreview;
  update: (trackS: number, speedMs: number, longG: number, dt: number, player?: VehicleTelemetry) => void;
} {
  // Segmented guide uses the same braking profile as the AI. One opaque mesh
  // keeps the colors legible over asphalt and avoids blended overdraw.
  const samples = track.samples;
  const n = samples.length;
  const rlPos: number[] = [];
  const rlColors: number[] = [];
  const rlIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const next = samples[(i + 1) % n];
    const ahead = samples[(i + 7) % n];
    const color = next.targetSpeedMs < s.targetSpeedMs - 0.24 ? red
      : ahead.targetSpeedMs < s.targetSpeedMs - 0.65 || (Math.abs(s.curvature) > 0.003 && s.targetSpeedMs < 76) ? amber
      : green;
    const a = rlPos.length / 3;
    let surfaceVisible = true;
    for (const [fraction, width] of lineRows) {
      const lineOff = s.racingOffset + (next.racingOffset - s.racingOffset) * fraction;
      for (const side of [-1, 1]) {
        const off = lineOff + side * width;
        const x0 = s.pos.x + s.right.x * off;
        const x1 = next.pos.x + next.right.x * off;
        const y0 = s.pos.y + Math.sin(s.bankingRad) * off;
        const y1 = next.pos.y + Math.sin(next.bankingRad) * off;
        const z0 = s.pos.z + s.right.z * off;
        const z1 = next.pos.z + next.right.z * off;
        const x = x0 + (x1 - x0) * fraction;
        const z = z0 + (z1 - z0) * fraction;
        const level = y0 + (y1 - y0) * fraction;
        const floor = track.modelSurface?.sample(x, z, level);
        if (track.modelSurface && (!floor || floor.interpolated || floor.surface === 'grass' || Math.abs(floor.height - level) > 1)) {
          surfaceVisible = false;
        }
        rlPos.push(x, (floor?.height ?? level) + 0.035, z);
        rlColors.push(color.r, color.g, color.b);
      }
    }
    if (surfaceVisible) rlIdx.push(a, a + 3, a + 2, a, a + 1, a + 3);
  }
  const rlGeom = new THREE.BufferGeometry();
  rlGeom.setAttribute('position', new THREE.Float32BufferAttribute(rlPos, 3));
  const colors = new THREE.Float32BufferAttribute(rlColors, 3);
  colors.setUsage(THREE.DynamicDrawUsage);
  rlGeom.setAttribute('color', colors);
  rlGeom.setIndex(rlIdx);
  const racingLineMesh = new THREE.Mesh(rlGeom, new THREE.MeshBasicMaterial({
    vertexColors: true,
    toneMapped: false,
  }));

  const baseline = colors.array.slice();
  const stepM = track.totalLength / n;
  const lookBehindM = 20;
  const lookAheadM = 180;
  const preview: RacingPreview = {
    points: samples.map(s => ({
      x: s.pos.x + s.right.x * s.racingOffset,
      z: s.pos.z + s.right.z * s.racingOffset,
      css: '', rgb: -1,
    })),
    direction: 1, station: 0, length: 0,
  };
  const colorStride = 12; // four RGB vertices per segment
  const color = new THREE.Color();
  const baselineColor = new THREE.Color();
  let previousFirst = 0;
  let previousLast = 0;
  let driverSpeed = 0;
  let deceleration = 0;
  let initialized = false;

  function uploadRange(first: number, last: number): void {
    if (last <= first) return;
    const start = (first + n) % n;
    const length = last - first;
    const beforeSeam = Math.min(n - start, length);
    colors.addUpdateRange(start * colorStride, beforeSeam * colorStride);
    if (beforeSeam < length) colors.addUpdateRange(0, (length - beforeSeam) * colorStride);
  }

  function update(trackS: number, speedMs: number, longG: number, dt: number, player?: VehicleTelemetry): void {
    if (!racingLineMesh.visible) {
      initialized = false;
      preview.length = 0;
      return;
    }
    const station = trackS / stepM;
    const index = Math.floor(station);
    const here = samples[(index + n) % n];
    const nextPoint = samples[(index + 1 + n) % n];
    const height = here.pos.y + (nextPoint.pos.y - here.pos.y) * (station - index);
    let direction: 1 | -1 = 1;
    if (player) {
      const { velocity: v, orientation: q } = player;
      const tangent = here.tangent;
      const travel = v.x * tangent.x + v.y * tangent.y + v.z * tangent.z;
      // At walking speed use the nose. Hold the last direction in a sideways slide.
      const nose = -2 * (q.x * q.z + q.w * q.y) * tangent.x + (2 * (q.x ** 2 + q.y ** 2) - 1) * tangent.z;
      direction = speedMs < 0.5 ? (nose < 0 ? -1 : 1)
        : Math.abs(travel) > 0.1 * speedMs ? (travel < 0 ? -1 : 1) : preview.direction;
      if (nose * direction < 0) longG = -longG;
    }
    const alpha = initialized && direction === preview.direction && dt > 0 ? 1 - Math.exp(-dt * 13) : 1;
    driverSpeed += (speedMs - driverSpeed) * alpha;
    deceleration += (clamp(-longG * GRAVITY, 0, 38) - deceleration) * alpha;
    initialized = true;
    preview.station = station;
    preview.direction = direction;
    preview.length = Math.min(n, lookAheadM / stepM);
    const first = Math.floor(station - (direction > 0 ? lookBehindM : lookAheadM) / stepM);
    const last = Math.ceil(station + (direction > 0 ? lookAheadM : lookBehindM) / stepM);

    // Restore only segments that moved out of the preview window.
    for (let i = previousFirst; i < previousLast; i++) {
      if (i >= first && i < last) continue;
      const base = ((i + n) % n) * colorStride;
      for (let k = base; k < base + colorStride; k++) colors.array[k] = baseline[k];
    }
    colors.clearUpdateRanges();
    uploadRange(previousFirst, previousLast);
    uploadRange(first, last);

    for (let i = first; i < last; i++) {
      const index = (i + n) % n;
      const s = samples[index];
      const next = samples[(index + 1) % n];
      const base = index * colorStride;
      baselineColor.fromArray(baseline, base);

      for (let row = 0; row < lineRows.length; row++) {
        const fraction = lineRows[row][0];
        const distance = ((i + fraction) * stepM - trackS) * direction;
        const target = THREE.MathUtils.lerp(s.targetSpeedMs, next.targetSpeedMs, fraction);
        const previewDistance = clamp(distance, 0, 60);
        // longG measures tyre/aero deceleration. Include the change in
        // potential energy to the actual arrow, even beyond a blind crest.
        const rise = (s.pos.y + (next.pos.y - s.pos.y) * fraction - height) * smoothstep(0, 32, distance);
        const predictedSpeed = Math.sqrt(Math.max(0, driverSpeed ** 2 - 2 * (deceleration * previewDistance + GRAVITY * rise)));
        const excessSpeed = predictedSpeed - target;
        color.lerpColors(green, amber, smoothstep(-1.2, 2.6, excessSpeed));
        color.lerp(red, smoothstep(2, 6.8, excessSpeed));
        const live = smoothstep(-lookBehindM, -3, distance) * (1 - smoothstep(140, lookAheadM, distance));
        color.lerp(baselineColor, 1 - live);

        if (row === (direction > 0 ? 0 : 1)) {
          const point = preview.points[index];
          const rgb = color.getHex();
          if (point.rgb !== rgb) {
            point.rgb = rgb;
            point.css = '#' + rgb.toString(16).padStart(6, '0');
          }
        }
        const vertex = index * 4 + row * 2;
        colors.setXYZ(vertex, color.r, color.g, color.b);
        colors.setXYZ(vertex + 1, color.r, color.g, color.b);
      }
    }
    previousFirst = first;
    previousLast = last;
    colors.needsUpdate = true;
  }

  return { mesh: racingLineMesh, preview, update };
}
