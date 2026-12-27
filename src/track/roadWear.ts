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
  applyRoadWear(dry, wear, film, nightGlow, floodCount, false, false);
  applyRoadWear(reflective, wear, film, nightGlow, floodCount, Boolean(asphaltNormalMap), true);
  const contacts = new RoadContacts();
  contacts.receive(dry, true);
  contacts.receive(reflective, true);
  return {
    dry, contacts,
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
      wear.dispose();
      dry.dispose();
      reflective.dispose();
    },
  };
}

/** A track-space mask keeps the braking marks tied to each corner and independent of the aggregate texture. */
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

  for (const apex of brakingPoints) {
    for (let mark = 0; mark < 19; mark++) {
      const start = apex - 39 - random() * 96;
      const end = start + 16 + random() ** 0.62 * 71;
      const drift = (random() - 0.50) * 1.0;
      const lateral = (random() - 0.5) * 2.3;
      const gauge = 0.68 + random() * 0.11;
      const opacity = 0.10 + random() * 0.37;
      const tireWidth = 0.09 + random() * 0.24;
      for (const wrap of [-lap, 0, lap]) {
        if (end + wrap < 0 || start + wrap > lap) continue;
        const yStart = (start + wrap) / lap * height;
        const yEnd = (end + wrap) / lap * height;
        const fade = ctx.createLinearGradient(0, yStart, 0, yEnd);
        fade.addColorStop(0, 'rgba(255,0,0,0)');
        fade.addColorStop(0.17, `rgba(255,0,0,${opacity})`);
        fade.addColorStop(0.71, `rgba(255,0,0,${opacity * 0.73})`);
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

  // Paired launch streaks start at the staggered grid slots.
  for (let slot=0; slot<20; slot++) {
    const start = lap - 14 - slot*8;
    if (start < 0) break;
    const w = track.getSampleAtS(start).width;
    for (const side of [-1,1]) {
      const x = width*(0.5+((slot%2 ? 3 : -3)+side*0.81)/w);
      const y = start/lap*height;
      const reach = (5+random()*7)*height/lap;
      const gradient = ctx.createLinearGradient(0,y,0,y+reach);
      gradient.addColorStop(0,'rgba(255,0,0,0.75)');
      gradient.addColorStop(1,'rgba(255,0,0,0)');
      ctx.strokeStyle = gradient;
      ctx.lineWidth = width*0.28/w;
      ctx.beginPath();
      ctx.moveTo(x,y);
      ctx.quadraticCurveTo(x,y+reach*0.6,x+Math.sin(slot)*5,y+reach);
      ctx.stroke();
    }
  }

  // Pack broad drainage variation into green. Blend a periodic coarse
  // field and a finer field without a second texture fetch at race speed.
  ctx.globalCompositeOperation = 'lighter';
  const field = document.createElement('canvas');
  const noise = field.getContext('2d')!;
  for (const columns of [6, 21]) {
    field.width = columns;
    const rows = Math.ceil(lap * columns / 44);
    field.height = rows + 2;
    const image = noise.createImageData(columns, rows + 2);
    for (let i = 0; i < rows * columns; i++) {
      image.data[4 * (columns + i) + 1] = Math.floor(random() * (columns === 6 ? 170 : 85));
      image.data[4 * (columns + i) + 3] = 255;
    }
    const stride = columns * 4;
    image.data.copyWithin(0, rows * stride, (rows + 1) * stride);
    image.data.copyWithin((rows + 1) * stride, stride, 2 * stride);
    noise.putImageData(image, 0, 0);
    ctx.drawImage(field, 0, -height / rows, width, height * (rows + 2) / rows);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = activeMaxAnisotropy;
  texture.userData.anisotropic = true;
  return texture;
}

