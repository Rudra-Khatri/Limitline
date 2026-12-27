import * as THREE from 'three';
import type { FacadeStyle } from './circuitProfiles';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext('2d')!];
}

let barrierAnisotropy = 8;

function finalizeTexture(canvas: HTMLCanvasElement, colorSpace: THREE.ColorSpace, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = colorSpace;
  tex.anisotropy = barrierAnisotropy;
  tex.userData.anisotropic = true;
  return tex;
}

function finalizeColorTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  return finalizeTexture(canvas, THREE.SRGBColorSpace, repeatX, repeatY);
}

export function setBarrierTextureAnisotropy(anisotropy: number): void {
  barrierAnisotropy = Math.max(1, anisotropy);
  if (cachedBarrierTextures) {
    for (const tex of Object.values(cachedBarrierTextures) as THREE.Texture[]) {
      if (tex.anisotropy !== barrierAnisotropy) {
        tex.anisotropy = barrierAnisotropy;
        tex.needsUpdate = true;
      }
    }
  }
  for (const tex of cachedFacades.values()) {
    if (tex.anisotropy !== barrierAnisotropy) {
      tex.anisotropy = barrierAnisotropy;
      tex.needsUpdate = true;
    }
  }
}

export interface BarrierTextureSet {
  armcoMap: THREE.CanvasTexture;
  concreteMap: THREE.CanvasTexture;
  tecproMap: THREE.CanvasTexture;
  tyreBeltMap: THREE.CanvasTexture;
  catchFenceAlpha: THREE.CanvasTexture;
  terracottaMap: THREE.CanvasTexture;
  masonryMap: THREE.CanvasTexture;
  stonePaveMap: THREE.CanvasTexture;
}

let cachedBarrierTextures: BarrierTextureSet | null = null;
const cachedFacades = new Map<FacadeStyle, THREE.CanvasTexture>();

export function getBarrierTextures(): BarrierTextureSet {
  if (cachedBarrierTextures) return cachedBarrierTextures;
  const rand = mulberry32(48151623);

  // 1. Galvanized 3-tier W-beam Armco guardrail (512x256, tiles every 4 m horizontally)
  const aw = 512, ah = 256;
  const [ac, actx] = makeCanvas(aw, ah);
  const aImg = actx.createImageData(aw, ah);
  for (let y = 0; y < ah; y++) {
    const v = y / ah; // 0 = top, 1 = bottom
    const tierPhase = (v * 3) % 1;
    const wWave = Math.cos(tierPhase * Math.PI * 4) * 0.55 - 0.15;
    const gap = Math.min(tierPhase, 1 - tierPhase) < 0.08 ? 1 : 0;
    const splash = Math.pow(v, 3.4) * 32;
    for (let x = 0; x < aw; x++) {
      const u = x / aw;
      const noise = (rand() - 0.5) * 10;
      const streak = Math.sin(u * Math.PI * 16 + Math.sin(u * Math.PI * 6) * 2) * 5;
      const zincSpangle = Math.sin(x * 0.71) * Math.cos(y * 0.53) * 4;
      const distSeam = Math.min(x, aw - x, Math.abs(x - aw / 2));
      const seam = distSeam < 3 ? 1 - distSeam / 3 : 0;
      const boltX = Math.abs(x - 10) < 4 || Math.abs(x - aw / 2 - 10) < 4 || Math.abs(x - aw / 2 + 10) < 4;
      const boltY = Math.abs(tierPhase - 0.5) < 0.11;
      const bolt = boltX && boltY ? 1 : 0;
      const base = gap ? 58 : 196 + wWave * 38 + zincSpangle + streak + noise - splash - seam * 54 - (bolt ? 48 : 0);
      const i = (y * aw + x) * 4;
      aImg.data[i] = Math.max(0, Math.min(255, base - 2));
      aImg.data[i + 1] = Math.max(0, Math.min(255, base + 1));
      aImg.data[i + 2] = Math.max(0, Math.min(255, base + 5));
      aImg.data[i + 3] = 255;
    }
  }
  actx.putImageData(aImg, 0, 0);

  // 2. Concrete Jersey / FIA barrier wall (512x256, tiles every 4 m horizontally)
  const [cc, cctx] = makeCanvas(aw, ah);
  const cImg = cctx.createImageData(aw, ah);
  for (let y = 0; y < ah; y++) {
    const v = y / ah;
    const baseGrime = Math.pow(v, 3.0) * 34;
    const topRain = Math.pow(1 - v, 4.0) * 14;
    const waistScrub = Math.exp(-Math.pow((v - 0.56) / 0.12, 2)) * 14;
    for (let x = 0; x < aw; x++) {
      const jointDist = Math.min(x, aw - x, Math.abs(x - aw / 2));
      const joint = jointDist < 2.8 ? 1 - jointDist / 2.8 : 0;
      const formLine = (Math.floor(x / 64) % 2 === 0 ? 3 : -2);
      const speck = (rand() - 0.5) * 14;
      const drip = Math.max(0, Math.sin(x * 0.27 + Math.sin(x * 0.05) * 4)) * (1 - v) * 10;
      const tireMark = Math.max(0, Math.sin(x * 0.043 + 1.1)) * waistScrub;
      const shade = 208 + formLine + speck - baseGrime - topRain - drip - tireMark - joint * 68;
      const i = (y * aw + x) * 4;
      cImg.data[i] = Math.max(0, Math.min(255, shade + 2));
      cImg.data[i + 1] = Math.max(0, Math.min(255, shade));
      cImg.data[i + 2] = Math.max(0, Math.min(255, shade - 5));
      cImg.data[i + 3] = 255;
    }
  }
  cctx.putImageData(cImg, 0, 0);

  // 3. TecPro interlocking modular polymer blocks (256x256, tiles every 2 m horizontally)
  const tw = 256, th = 256;
  const [tc, tctx] = makeCanvas(tw, th);
  const tImg = tctx.createImageData(tw, th);
  for (let y = 0; y < th; y++) {
    const v = y / th;
    const strap = Math.abs(v - 0.24) < 0.055 || Math.abs(v - 0.72) < 0.055 ? 1 : 0;
    const lowerLip = v > 0.88 ? 1 : 0;
    for (let x = 0; x < tw; x++) {
      const modX = (x % 128) / 128;
      const seam = Math.min(modX, 1 - modX) < 0.032 ? 1 : 0;
      const rib = Math.sin(modX * Math.PI * 6) * 0.14;
      const grain = (rand() - 0.5) * 6;
      const shade = (strap ? 132 : 228) + rib * 28 + grain - seam * 96 - lowerLip * 42 - Math.pow(v, 3.2) * 18;
      const i = (y * tw + x) * 4;
      tImg.data[i] = tImg.data[i + 1] = tImg.data[i + 2] = Math.max(0, Math.min(255, shade));
      tImg.data[i + 3] = 255;
    }
  }
  tctx.putImageData(tImg, 0, 0);

  // 4. Stacked tyre wall + conveyor belt fascia (256x256)
  const [yc, yctx] = makeCanvas(tw, th);
  const yImg = yctx.createImageData(tw, th);
  for (let y = 0; y < th; y++) {
    const v = y / th;
    const row = Math.sin(v * Math.PI * 10);
    const topBand = v < 0.20 ? 1 : 0;
    for (let x = 0; x < tw; x++) {
      const col = Math.cos((x / tw) * Math.PI * 6);
      const tread = topBand ? (0.4 + 0.5 * col * Math.sin(v * Math.PI * 24)) : (0.5 + row * 0.18);
      const clampSeam = Math.min(x % 128, 128 - (x % 128)) < 3 ? 1 : 0;
      const noise = (rand() - 0.5) * 9;
      const shade = topBand
        ? 44 + tread * 26 + noise
        : 205 + row * 12 + noise - clampSeam * 48 - Math.pow(v, 2.8) * 28;
      const i = (y * tw + x) * 4;
      yImg.data[i] = Math.max(0, Math.min(255, shade));
      yImg.data[i + 1] = Math.max(0, Math.min(255, shade));
      yImg.data[i + 2] = Math.max(0, Math.min(255, shade + (topBand ? 2 : 0)));
      yImg.data[i + 3] = 255;
    }
  }
  yctx.putImageData(yImg, 0, 0);

  // 5. Crisp FIA catch-fence alpha map (steel wire diamond + 5 horizontal tension cables)
  const fw = 256, fh = 256;
  const [fc, fctx] = makeCanvas(fw, fh);
  fctx.fillStyle = '#000';
  fctx.fillRect(0, 0, fw, fh);
  fctx.strokeStyle = 'rgba(255,255,255,0.88)';
  fctx.lineWidth = 3.4;
  fctx.beginPath();
  for (let i = -fw; i <= fw * 2; i += 24) {
    fctx.moveTo(i, 0);
    fctx.lineTo(i + fh, fh);
    fctx.moveTo(i, 0);
    fctx.lineTo(i - fh, fh);
  }
  fctx.stroke();
  fctx.fillStyle = '#fff';
  for (const frac of [0.05, 0.27, 0.50, 0.73, 0.95]) {
    fctx.fillRect(0, Math.round(frac * fh) - 2, fw, 5);
  }

  // 6. Terracotta Mediterranean sidewalk pavers (256x256, Monaco promenade)
  const [rc, rctx] = makeCanvas(tw, th);
  const rImg = rctx.createImageData(tw, th);
  for (let y = 0; y < th; y++) {
    const row = Math.floor(y / 32);
    const py = y % 32;
    const offset = (row % 2) * 32;
    for (let x = 0; x < tw; x++) {
      const px = (x + offset) % 64;
      const col = Math.floor((x + offset) / 64);
      const tileSeed = ((row * 31 + col * 17) & 255) / 255;
      const mortar = px < 2 || py < 2 ? 1 : 0;
      const grain = (rand() - 0.5) * 14;
      const r = mortar ? 142 : 186 + (tileSeed - 0.5) * 32 + grain;
      const g = mortar ? 131 : 108 + (tileSeed - 0.5) * 20 + grain * 0.7;
      const b = mortar ? 118 : 88 + (tileSeed - 0.5) * 16 + grain * 0.6;
      const i = (y * tw + x) * 4;
      rImg.data[i] = Math.max(0, Math.min(255, r));
      rImg.data[i + 1] = Math.max(0, Math.min(255, g));
      rImg.data[i + 2] = Math.max(0, Math.min(255, b));
      rImg.data[i + 3] = 255;
    }
  }
  rctx.putImageData(rImg, 0, 0);

  // 7. Coursed limestone ashlar retaining wall (512x256, Monaco warm limestone)
  const [mc, mctx] = makeCanvas(aw, ah);
  const mImg = mctx.createImageData(aw, ah);
  for (let y = 0; y < ah; y++) {
    const row = Math.floor(y / 32);
    const py = y % 32;
    const shift = (row * 41) % 96;
    for (let x = 0; x < aw; x++) {
      const px = (x + shift) % 96;
      const block = Math.floor((x + shift) / 96);
      const bSeed = (((row * 73 + block * 29) ^ 0x5a) & 255) / 255;
      const mortar = px < 3 || py < 3 ? 1 : 0;
      const grain = (rand() - 0.5) * 18;
      const weather = Math.sin(x * 0.03 + y * 0.015) * 9;
      const shade = mortar ? 154 : 196 + (bSeed - 0.5) * 34 + weather + grain;
      const i = (y * aw + x) * 4;
      mImg.data[i] = Math.max(0, Math.min(255, shade + 8));
      mImg.data[i + 1] = Math.max(0, Math.min(255, shade + 2));
      mImg.data[i + 2] = Math.max(0, Math.min(255, shade - 10));
      mImg.data[i + 3] = 255;
    }
  }
  mctx.putImageData(mImg, 0, 0);

  // 8. Neutral stone paving (street sidewalks outside Monaco)
  const [sc, sctx] = makeCanvas(tw, th);
  const sImg = sctx.createImageData(tw, th);
  for (let y = 0; y < th; y++) {
    const row = Math.floor(y / 64);
    const py = y % 64;
    const shift = (row % 2) * 32;
    for (let x = 0; x < tw; x++) {
      const px = (x + shift) % 64;
      const col = Math.floor((x + shift) / 64);
      const tSeed = ((row * 19 + col * 37) & 255) / 255;
      const mortar = px < 2 || py < 2 ? 1 : 0;
      const grain = (rand() - 0.5) * 12;
      const shade = mortar ? 112 : 168 + (tSeed - 0.5) * 28 + grain;
      const i = (y * tw + x) * 4;
      sImg.data[i] = Math.max(0, Math.min(255, shade + 2));
      sImg.data[i + 1] = Math.max(0, Math.min(255, shade));
      sImg.data[i + 2] = Math.max(0, Math.min(255, shade - 4));
      sImg.data[i + 3] = 255;
    }
  }
  sctx.putImageData(sImg, 0, 0);

  cachedBarrierTextures = {
    armcoMap: finalizeColorTexture(ac),
    concreteMap: finalizeColorTexture(cc),
    tecproMap: finalizeColorTexture(tc),
    tyreBeltMap: finalizeColorTexture(yc),
    catchFenceAlpha: finalizeTexture(fc, THREE.NoColorSpace),
    terracottaMap: finalizeColorTexture(rc),
    masonryMap: finalizeColorTexture(mc),
    stonePaveMap: finalizeColorTexture(sc),
  };
  return cachedBarrierTextures;
}

/** Procedural multi-storey facade tile (~16 m × 16 m world scale). */
export function getFacadeTexture(style: FacadeStyle): THREE.CanvasTexture {
  const existing = cachedFacades.get(style);
  if (existing) return existing;

  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const rand = mulberry32(style.length * 7919 + style.charCodeAt(0) * 131);

  if (style === 'monaco-riviera') {
    // Warm cream/stucco plaster base (multiplied per building tint for palette variety!)
    ctx.fillStyle = '#ece6da';
    ctx.fillRect(0, 0, size, size);
    // Subtle plaster variation
    for (let i = 0; i < 650; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,252,244,0.16)' : 'rgba(165,148,125,0.10)';
      ctx.fillRect(rand() * size, rand() * size, 8 + rand() * 34, 4 + rand() * 20);
    }
    const floors = 4;
    const cols = 4;
    const fh = size / floors;
    const cw = size / cols;
    const awningColors = ['#d8d4c8', '#b83c3c', '#f0ece4', '#2e5873', '#d9cbb3'];
    for (let r = 0; r < floors; r++) {
      const y = r * fh;
      // Floor slab ledge & subtle underside shadow
      ctx.fillStyle = '#cfc6b4';
      ctx.fillRect(0, y + fh - 16, size, 12);
      ctx.fillStyle = 'rgba(55,48,40,0.22)';
      ctx.fillRect(0, y + fh - 4, size, 4);
      // Continuous balcony balustrade rail
      ctx.fillStyle = 'rgba(224,218,204,0.92)';
      ctx.fillRect(0, y + fh - 38, size, 22);
      ctx.fillStyle = 'rgba(42,46,52,0.58)';
      for (let bx = 0; bx < size; bx += 8) ctx.fillRect(bx, y + fh - 38, 2, 22);
      ctx.fillStyle = '#403f3d';
      ctx.fillRect(0, y + fh - 40, size, 3);
      for (let c = 0; c < cols; c++) {
        const x = c * cw;
        const wx = x + 22;
        const wy = y + 20;
        const ww = cw - 44;
        const wh = fh - 56;
        // Recessed balcony opening / French doors
        ctx.fillStyle = '#25323d';
        ctx.fillRect(wx, wy, ww, wh);
        // Subtle sky reflection inside upper panes
        const grad = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
        grad.addColorStop(0, 'rgba(130,168,195,0.42)');
        grad.addColorStop(0.55, 'rgba(42,58,72,0.18)');
        grad.addColorStop(1, 'rgba(218,196,158,0.12)');
        ctx.fillStyle = grad;
        ctx.fillRect(wx + 4, wy + 4, ww - 8, wh - 8);
        // White window mullions
        ctx.fillStyle = '#eae5da';
        ctx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
        ctx.fillRect(wx, wy + wh * 0.36, ww, 3);
        ctx.fillRect(wx, wy + wh * 0.68, ww, 3);
        // Shutters / stone surround
        ctx.fillStyle = rand() > 0.3 ? '#6d776a' : '#856e57';
        ctx.fillRect(wx - 9, wy, 8, wh);
        ctx.fillRect(wx + ww + 1, wy, 8, wh);
        // Classic Riviera striped canvas awning on ~55% of balconies
        if (rand() < 0.55) {
          const awColor = awningColors[Math.floor(rand() * awningColors.length)];
          ctx.fillStyle = awColor;
          ctx.fillRect(x + 12, y + 6, cw - 24, 18);
          ctx.fillStyle = 'rgba(255,255,255,0.45)';
          for (let sx = x + 16; sx < x + cw - 16; sx += 12) ctx.fillRect(sx, y + 6, 4, 18);
          ctx.fillStyle = 'rgba(30,24,20,0.3)';
          ctx.fillRect(x + 12, y + 24, cw - 24, 6);
        }
      }
    }
  } else if (style === 'glass-skyline') {
    ctx.fillStyle = '#405363';
    ctx.fillRect(0, 0, size, size);
    const floors = 8;
    const cols = 8;
    const fh = size / floors;
    const cw = size / cols;
    for (let r = 0; r < floors; r++) {
      const y = r * fh;
      ctx.fillStyle = '#2d3b46';
      ctx.fillRect(0, y, size, 12);
      for (let c = 0; c < cols; c++) {
        const x = c * cw;
        const lit = rand();
        const paneGrad = ctx.createLinearGradient(x, y + 12, x + cw, y + fh);
        if (lit > 0.78) {
          paneGrad.addColorStop(0, '#c2d8e8');
          paneGrad.addColorStop(1, '#7999b0');
        } else if (lit > 0.35) {
          paneGrad.addColorStop(0, '#6a8ca6');
          paneGrad.addColorStop(1, '#3d586e');
        } else {
          paneGrad.addColorStop(0, '#4d6578');
          paneGrad.addColorStop(1, '#2a3a47');
        }
        ctx.fillStyle = paneGrad;
        ctx.fillRect(x + 3, y + 14, cw - 6, fh - 17);
        if (lit > 0.85) {
          ctx.fillStyle = 'rgba(245,222,175,0.28)';
          ctx.fillRect(x + 5, y + fh * 0.52, cw - 10, fh * 0.4);
        }
      }
    }
  } else if (style === 'baku-limestone') {
    ctx.fillStyle = '#e5dbc6';
    ctx.fillRect(0, 0, size, size);
    const floors = 4;
    const cols = 4;
    const fh = size / floors;
    const cw = size / cols;
    for (let r = 0; r < floors; r++) {
      const y = r * fh;
      ctx.fillStyle = '#cec1a6';
      ctx.fillRect(0, y, size, 14);
      ctx.fillRect(0, y + fh - 10, size, 10);
      for (let c = 0; c < cols; c++) {
        const x = c * cw;
        // Arched neoclassical windows
        const wx = x + 32, wy = y + 26, ww = cw - 64, wh = fh - 48;
        ctx.fillStyle = '#2d3740';
        ctx.fillRect(wx, wy + ww * 0.32, ww, wh - ww * 0.32);
        ctx.beginPath();
        ctx.arc(wx + ww / 2, wy + ww * 0.32, ww / 2, Math.PI, 0);
        ctx.fill();
        ctx.strokeStyle = '#d8ccb4';
        ctx.lineWidth = 4;
        ctx.strokeRect(wx - 4, wy + ww * 0.32, ww + 8, wh - ww * 0.32);
        ctx.fillStyle = '#bdb098';
        ctx.fillRect(x + 4, y + 14, 10, fh - 24);
      }
    }
  } else {
    // urban-mixed / desert-modern
    const desert = style === 'desert-modern';
    ctx.fillStyle = desert ? '#dfd5c3' : '#cfd2d1';
    ctx.fillRect(0, 0, size, size);
    const floors = desert ? 5 : 6;
    const cols = 6;
    const fh = size / floors;
    const cw = size / cols;
    for (let r = 0; r < floors; r++) {
      const y = r * fh;
      ctx.fillStyle = desert ? '#c9bca5' : '#aeb3b6';
      ctx.fillRect(0, y + fh - 14, size, 14);
      for (let c = 0; c < cols; c++) {
        const x = c * cw;
        ctx.fillStyle = desert
          ? (rand() > 0.4 ? '#3c5463' : '#587180')
          : (rand() > 0.45 ? '#354856' : '#556e7f');
        ctx.fillRect(x + 10, y + 14, cw - 20, fh - 36);
        ctx.fillStyle = 'rgba(205,224,238,0.22)';
        ctx.fillRect(x + 13, y + 17, (cw - 26) * 0.45, fh - 42);
      }
    }
  }

  const tex = finalizeColorTexture(canvas);
  cachedFacades.set(style, tex);
  return tex;
}
