import { activeMaxAnisotropy } from '../graphics/textureGenerator';
import { applyRoadWear, RoadContacts } from './trackSurfaceShader';
import * as THREE from 'three';

import { foliageRandom } from './foliagePlacement';
import type { TrackSpline } from './trackSpline';



// For circuits without authored braking zones, select the strongest
// curvature peaks, respecting the short distance across the finish line.
export function inferBrakingZones(track: TrackSpline): number[] {
  const zones: number[] = [];
  const candidates = track.samples.filter(s => Math.abs(s.curvature) > 0.009)
    .sort((a,b) => Math.abs(b.curvature) - Math.abs(a.curvature));
  for (const sample of candidates) {
    if (zones.every(s => {
      const distance = Math.abs(s - sample.s);
      return Math.min(distance, track.totalLength - distance) > 170;
    })) zones.push(sample.s);
    if (zones.length === 10) break;
  }
  return zones;
}

export function createTrackAsphalt(
  asphaltMap: THREE.Texture,
  track: TrackSpline,
  brakingPoints?: readonly number[],
  asphaltNormalMap?: THREE.Texture,
  roughnessMap?: THREE.Texture,
) {
  const dry = new THREE.MeshStandardMaterial({
    map: asphaltMap, roughnessMap: roughnessMap ?? null,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.0,
    bumpScale: 0,
  });
  dry.color.setScalar(1);
  const reflective = new THREE.MeshStandardMaterial({
    map: asphaltMap, roughnessMap: roughnessMap ?? null,
    vertexColors: true,
    roughness: 0.78,
    ...(asphaltNormalMap
      ? { normalMap: asphaltNormalMap, normalScale: new THREE.Vector2(0.42, 0.42) }
      : { bumpMap: asphaltMap, bumpScale: 0.003 }),
  });
  const film = { value: 0 };
  const nightGlow = { value: 0 };
  const floodCount = Math.max(4, Math.round(track.totalLength / 42));
  const wear = createRoadWear(track, brakingPoints ?? inferBrakingZones(track));
  const evolution = track.evolution;
  const deposits = new THREE.DataTexture(evolution.pixels,evolution.columns,evolution.rows,THREE.RedFormat);
  deposits.magFilter = deposits.minFilter = THREE.LinearFilter;
  deposits.wrapT = THREE.RepeatWrapping;
  deposits.needsUpdate = true;
  applyRoadWear(dry, wear, film, nightGlow, floodCount, false, false, deposits);
  applyRoadWear(reflective, wear, film, nightGlow, floodCount, Boolean(asphaltNormalMap), true, deposits);
  const contacts = new RoadContacts();
  contacts.receive(dry, true);
  contacts.receive(reflective, true);
  return {
    dry, contacts,
    update(time: number) {
      if (evolution.upload(time)) deposits.needsUpdate = true;
    },
    setNight(active: boolean) {
      nightGlow.value = active ? 1 : 0;
    },
    setWetness(wetness: number, reflectiveDry = false) {
      film.value = THREE.MathUtils.smoothstep(wetness, 0.10, 0.95);
      reflective.color.setScalar(1.04 - 0.22 * film.value);
      reflective.roughness = 0.80 - 0.05 * film.value;
      if (asphaltNormalMap) {
        const strength = 0.42 - 0.22 * film.value;
        reflective.normalScale.set(strength, strength);
      } else {
        reflective.bumpScale = 0.003 - 0.002 * film.value;
      }
      return { film: film.value, material: film.value > 0 || reflectiveDry ? reflective : dry };
    },
    dispose() {
      deposits.dispose();
      wear.dispose();
      dry.dispose();
      reflective.dispose();
    },
  };
}

/** A track-space mask keeps rubber tracks, drainage variation, crack seals, and oil marks tied to each corner. */
export function createRoadWear(track: TrackSpline, brakingPoints: readonly number[]): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const width = canvas.width = 256;
  const height = canvas.height = 4096;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const random = foliageRandom(839213);
  const lap = track.totalLength;

  // R: continuous multi-streak sweeping racing-line rubber buildup around the entire lap.
  const lineSteps = Math.min(720, Math.max(240, Math.round(lap / 7)));
  for (let pass = 0; pass < 10; pass++) {
    const laneOffset = (random() - 0.5) * 1.9;
    const gauge = 0.70 + random() * 0.14;
    const baseOpacity = 0.055 + random() * 0.095;
    const tireWidth = 0.18 + random() * 0.24;
    const weaveAmp = 0.12 + random() * 0.28;
    const weaveFreq = 2 + Math.floor(random() * 5);
    const weavePhase = random() * Math.PI * 2;
    for (const side of [-1, 1]) {
      ctx.strokeStyle = `rgba(255,0,0,${baseOpacity})`;
      ctx.lineWidth = Math.max(1.2, width * tireWidth / 13.5);
      ctx.beginPath();
      for (let i = 0; i <= lineSteps; i++) {
        const t = i / lineSteps;
        const s = t * lap;
        const sample = track.getSampleAtS(s);
        const cornerLoad = Math.min(1, Math.abs(sample.curvature) * 125);
        const spread = 1 + 0.35 * cornerLoad;
        const weave = Math.sin(t * Math.PI * 2 * weaveFreq + weavePhase) * weaveAmp;
        const x = width * (0.5 + (sample.racingOffset + laneOffset * spread + weave + side * gauge) / (2 * sample.halfWidth));
        const y = t * height;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  // Extra rubber darkening through corner apexes and acceleration exits (additive in R).
  ctx.globalCompositeOperation = 'lighter';
  const cornerPasses = 4;
  for (let pass = 0; pass < cornerPasses; pass++) {
    const latShift = (random() - 0.5) * 1.5;
    const gauge = 0.74 + random() * 0.08;
    for (let i = 0; i < lineSteps; i++) {
      const t0 = i / lineSteps;
      const t1 = (i + 1) / lineSteps;
      const s0 = track.getSampleAtS(t0 * lap);
      const s1 = track.getSampleAtS(t1 * lap);
      const load = Math.min(1, Math.max(Math.abs(s0.curvature), Math.abs(s1.curvature)) * 130);
      if (load < 0.22) continue;
      ctx.strokeStyle = `rgba(255,0,0,${0.06 * load})`;
      ctx.lineWidth = width * 0.34 / Math.max(8, s0.width);
      for (const side of [-1, 1]) {
        const x0 = width * (0.5 + (s0.racingOffset + latShift + side * gauge) / (2 * s0.halfWidth));
        const x1 = width * (0.5 + (s1.racingOffset + latShift + side * gauge) / (2 * s1.halfWidth));
        ctx.beginPath();
        ctx.moveTo(x0, t0 * height);
        ctx.lineTo(x1, t1 * height);
        ctx.stroke();
      }
    }
  }
  ctx.globalCompositeOperation = 'source-over';

  for (const apex of brakingPoints) {
    for (let mark = 0; mark < 22; mark++) {
      const start = apex - 45 - random() * 98;
      const end = start + 18 + random() ** 0.62 * 76;
      const drift = (random() - 0.50) * 1.15;
      const lateral = (random() - 0.5) * 2.6;
      const gauge = 0.68 + random() * 0.12;
      const opacity = 0.11 + random() * 0.38;
      const tireWidth = 0.11 + random() * 0.25;
      for (const wrap of [-lap, 0, lap]) {
        if (end + wrap < 0 || start + wrap > lap) continue;
        const yStart = (start + wrap) / lap * height;
        const yEnd = (end + wrap) / lap * height;
        const fade = ctx.createLinearGradient(0, yStart, 0, yEnd);
        fade.addColorStop(0, 'rgba(255,0,0,0)');
        fade.addColorStop(0.17, `rgba(255,0,0,${opacity})`);
        fade.addColorStop(0.71, `rgba(255,0,0,${opacity * 0.74})`);
        fade.addColorStop(1, 'rgba(255,0,0,0)');
        ctx.strokeStyle = fade;
        for (const side of [-1, 1]) {
          ctx.beginPath();
          const count = Math.ceil((end - start) / 3);
          for (let i = 0; i <= count; i++) {
            const t = i / count;
            const s = THREE.MathUtils.lerp(start, end, t);
            const sample = track.getSampleAtS(s);
            const halfWidth = sample.halfWidth;
            const x = width * (0.5 + (sample.racingOffset + lateral + t * t * drift + side * gauge) / (2 * halfWidth));
            const y = (s + wrap) / lap * height;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.lineWidth = width * tireWidth / track.getSampleAtS(start).width;
          ctx.stroke();
        }
      }
    }
  }

  // Sparse criss-crossing off-line drift & recovery streaks like well-used real circuits.
  for (let m = 0; m < 40; m++) {
    const start = random() * lap;
    const len = 14 + random() * 52;
    const lat0 = (random() - 0.5) * 6.5;
    const drift = (random() - 0.5) * 3.8;
    const opacity = 0.05 + random() * 0.14;
    const gauge = 0.72 + random() * 0.09;
    const tireW = 0.10 + random() * 0.16;
    for (const wrap of [-lap, 0, lap]) {
      if (start + len + wrap < 0 || start + wrap > lap) continue;
      ctx.strokeStyle = `rgba(255,0,0,${opacity})`;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        const steps = Math.max(4, Math.ceil(len / 4));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const s = start + len * t;
          const sample = track.getSampleAtS(s);
          const x = width * (0.5 + (lat0 + drift * t * t + side * gauge) / (2 * sample.halfWidth));
          const y = (s + wrap) / lap * height;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineWidth = width * tireW / track.getSampleAtS(start).width;
        ctx.stroke();
      }
    }
  }

  // Paired launch streaks start at the staggered grid slots.
  for (let slot = 0; slot < 20; slot++) {
    const start = lap - 14 - slot * 8;
    if (start < 0) break;
    const w = track.getSampleAtS(start).width;
    for (const side of [-1, 1]) {
      const x = width * (0.5 + ((slot % 2 ? 3 : -3) + side * 0.81) / w);
      const y = start / lap * height;
      const reach = (6 + random() * 8) * height / lap;
      const gradient = ctx.createLinearGradient(0, y, 0, y + reach);
      gradient.addColorStop(0, 'rgba(255,0,0,0.82)');
      gradient.addColorStop(1, 'rgba(255,0,0,0)');
      ctx.strokeStyle = gradient;
      ctx.lineWidth = width * 0.30 / w;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x, y + reach * 0.6, x + Math.sin(slot) * 5, y + reach);
      ctx.stroke();
    }
  }

  // Pack multi-scale paving/drainage variation into green (additive, zero extra texture fetches).
  ctx.globalCompositeOperation = 'lighter';
  const field = document.createElement('canvas');
  const noise = field.getContext('2d')!;
  for (const [columns, gain] of [[4, 118], [13, 82], [32, 55]] as const) {
    field.width = columns;
    const rows = Math.ceil(lap * columns / 44);
    field.height = rows + 2;
    const image = noise.createImageData(columns, rows + 2);
    for (let i = 0; i < rows * columns; i++) {
      image.data[4 * (columns + i) + 1] = Math.floor(random() * gain);
      image.data[4 * (columns + i) + 3] = 255;
    }
    const stride = columns * 4;
    image.data.copyWithin(0, rows * stride, (rows + 1) * stride);
    image.data.copyWithin((rows + 1) * stride, stride, 2 * stride);
    noise.putImageData(image, 0, 0);
    ctx.drawImage(field, 0, -height / rows, width, height * (rows + 2) / rows);
  }

  // Subtle longitudinal asphalt paver-lane seams in green.
  for (const seam of [0.25, 0.50, 0.75]) {
    ctx.fillStyle = `rgba(0,255,0,${0.06 + random() * 0.06})`;
    ctx.fillRect(Math.round(width * seam) - 1, 0, 3 + Math.floor(random() * 5), height);
  }

  // Pack meandering tar/bitumen crack seals & grid oil/exhaust spots into the FREE blue channel.
  for (let c = 0; c < 38; c++) {
    let x = random() * width * 0.35;
    const endX = width * (0.55 + random() * 0.45);
    let y = random() * height;
    ctx.strokeStyle = `rgba(0,0,255,${0.55 + random() * 0.42})`;
    ctx.lineWidth = 1.0 + random() * 1.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    while (x < endX) {
      x += 6 + random() * 14;
      y += (random() - 0.5) * 18;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  for (let c = 0; c < 24; c++) {
    let x = width * (0.14 + random() * 0.72);
    let y = random() * height;
    const endY = y + (40 + random() * 160) * height / lap;
    ctx.strokeStyle = `rgba(0,0,255,${0.38 + random() * 0.44})`;
    ctx.lineWidth = 1.0 + random() * 0.9;
    ctx.beginPath();
    ctx.moveTo(x, y);
    while (y < endY) {
      y += 8 + random() * 16;
      x += (random() - 0.5) * 5;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  // Clustered dark oil/exhaust/rubber blotches right around the start/finish & grid slots.
  for (let spot = 0; spot < 95; spot++) {
    const slot = Math.floor(random() * 20);
    const s = (lap - 10 - slot * 8 + (random() - 0.5) * 14 + lap) % lap;
    const y = s / lap * height;
    const x = width * (0.16 + random() * 0.68);
    const sz = 2 + random() * 5;
    ctx.fillStyle = `rgba(0,0,255,${0.25 + random() * 0.45})`;
    ctx.fillRect(x, y, sz, sz * (1.2 + random() * 2.2));
  }
  ctx.globalCompositeOperation = 'source-over';

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = activeMaxAnisotropy;
  texture.userData.anisotropic = true;
  return texture;
}

