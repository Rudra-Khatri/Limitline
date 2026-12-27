import * as THREE from 'three';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

// Deterministic pseudo-random for crisp repeatable procedural textures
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

function tileNoise(columns: number, rows: number, random: () => number) {
  const values = Float32Array.from({ length: columns * rows }, () => random() - 0.5);
  return (u: number, v: number): number => {
    const x = u * columns;
    const y = v * rows;
    const left = Math.floor(x);
    const top = Math.floor(y);
    const right = (left + 1) % columns;
    const bottom = (top + 1) % rows;
    const dx = x - left;
    const dy = y - top;
    const blendX = dx * dx * (3 - 2 * dx);
    const blendY = dy * dy * (3 - 2 * dy);
    const near = THREE.MathUtils.lerp(values[top * columns + left], values[top * columns + right], blendX);
    const far = THREE.MathUtils.lerp(values[bottom * columns + left], values[bottom * columns + right], blendX);
    return THREE.MathUtils.lerp(near, far, blendY);
  };
}

/** Build a seamless tangent-space normal map from a periodic heightfield via Sobel filter. */
function heightToNormalTexture(
  heights: Float32Array,
  width: number,
  height: number,
  strength: number,
  anisotropy: number,
): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const ym = (y + height - 1) % height;
    const yp = (y + 1) % height;
    for (let x = 0; x < width; x++) {
      const xm = (x + width - 1) % width;
      const xp = (x + 1) % width;
      const tl = heights[ym * width + xm];
      const t = heights[ym * width + x];
      const tr = heights[ym * width + xp];
      const l = heights[y * width + xm];
      const r = heights[y * width + xp];
      const bl = heights[yp * width + xm];
      const b = heights[yp * width + x];
      const br = heights[yp * width + xp];
      const dx = ((tr + 2 * r + br) - (tl + 2 * l + bl)) * strength;
      const dy = ((bl + 2 * b + br) - (tl + 2 * t + tr)) * strength;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      // Write bottom-to-top so UV V matches CanvasTexture (flipY = true) without relying on UNPACK_FLIP_Y_WEBGL.
      const outY = height - 1 - y;
      const i = (outY * width + x) * 4;
      data[i] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      data[i + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

export interface ProceduralTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltNormalMap: THREE.DataTexture;
  pitConcreteMap: THREE.CanvasTexture;
  pitConcreteNormalMap: THREE.DataTexture;
  kerbMap: THREE.CanvasTexture;
  kerbNormalMap: THREE.DataTexture;
  carbonMap: THREE.CanvasTexture;
  carbonRoughness: THREE.CanvasTexture;
  carbonNormalMap: THREE.DataTexture;
  barrierMap: THREE.CanvasTexture;
  barrierNormalMap: THREE.DataTexture;
  fenceMap: THREE.CanvasTexture;
  showroomFloorMap: THREE.CanvasTexture;
  chequeredMap: THREE.CanvasTexture;
}

let cachedTextures: ProceduralTextureSet | null = null;
let cachedGroundCover: THREE.Texture | null = null;
export let activeMaxAnisotropy = 8;
export let activeTerrainAnisotropy = 4;
export let activeCapAllTerrain = false;

export function setTextureAnisotropyLimit(
  maxAnisotropy: number,
  terrainAnisotropy = Math.min(4, maxAnisotropy),
  capAllTerrain = false,
): void {
  activeMaxAnisotropy = Math.max(1, maxAnisotropy);
  activeTerrainAnisotropy = Math.max(1, Math.min(terrainAnisotropy, activeMaxAnisotropy));
  activeCapAllTerrain = capAllTerrain;
  if (cachedTextures) setProceduralTextureAnisotropy(cachedTextures, activeMaxAnisotropy);
  for (const map of studioMaps.values()) {
    if (map.anisotropy !== activeMaxAnisotropy) {
      map.anisotropy = activeMaxAnisotropy;
      map.needsUpdate = true;
    }
  }
  if (meadow) {
    const target = Math.min(activeTerrainAnisotropy, activeMaxAnisotropy);
    if (meadow.anisotropy !== target) {
      meadow.anisotropy = target;
      meadow.needsUpdate = true;
    }
  }
  if (cachedGroundCover) {
    const target = activeCapAllTerrain ? Math.min(activeTerrainAnisotropy, activeMaxAnisotropy) : activeMaxAnisotropy;
    if (cachedGroundCover.anisotropy !== target) {
      cachedGroundCover.anisotropy = target;
      cachedGroundCover.needsUpdate = true;
    }
  }
}

export function setProceduralTextureAnisotropy(textures: ProceduralTextureSet, anisotropy: number): void {
  const maps: THREE.Texture[] = [
    textures.asphaltMap,
    textures.asphaltNormalMap,
    textures.pitConcreteMap,
    textures.pitConcreteNormalMap,
    textures.kerbMap,
    textures.kerbNormalMap,
    textures.barrierMap,
    textures.barrierNormalMap,
    textures.fenceMap,
    textures.carbonMap,
    textures.carbonRoughness,
    textures.carbonNormalMap,
    textures.showroomFloorMap,
    textures.chequeredMap,
  ];
  for (const texture of maps) {
    if (texture.anisotropy === anisotropy) continue;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
  }
}

export function getProceduralTextures(maxAnisotropy = activeMaxAnisotropy): ProceduralTextureSet {
  if (cachedTextures) return cachedTextures;

  const rand = mulberry32(20261127);

  // 1. Tileable charcoal aggregate with matching relief.
  const asphaltSize = 512;
  const asphaltNormalSize = asphaltSize;
  const [aspC, aspCtx] = makeCanvas(asphaltSize, asphaltSize);
  const asphaltRandom = mulberry32(675439);
  const coarseStone = tileNoise(64, 64, asphaltRandom);
  const midChips = tileNoise(128, 128, asphaltRandom);
  const fineGrit = tileNoise(220, 220, asphaltRandom);
  const patches = tileNoise(10, 12, asphaltRandom);
  const streaks = tileNoise(36, 4, asphaltRandom);
  const asphaltHeight = new Float32Array(asphaltNormalSize * asphaltNormalSize);
  const img = aspCtx.createImageData(asphaltSize, asphaltSize);
  const d = img.data;
  for (let y = 0; y < asphaltSize; y++) {
    const v = y / asphaltSize;

    for (let x = 0; x < asphaltSize; x++) {
      const u = x / asphaltSize;

      const stone = coarseStone(u, v);
      const chip = midChips(u, v);
      const grit = fineGrit(u, v);
      const binder = patches(u, v);
      const roller = streaks(u, v);
      const heightVal = stone * 0.45 + chip * 0.30 + grit * 0.12;
      asphaltHeight[y * asphaltNormalSize + x] = heightVal;
      const shade = THREE.MathUtils.clamp(51 + stone*19 + chip*32 + grit*48 + binder*6 + roller*4, 20, 100);
      const i = (y * asphaltSize + x) * 4;
      d[i] = shade - 4 + binder * 1.5;
      d[i + 1] = shade;
      d[i + 2] = shade + 6 - binder * 1.2;
      d[i + 3] = 255;
    }
  }
  aspCtx.putImageData(img, 0, 0);

  const asphaltMap = new THREE.CanvasTexture(aspC);
  asphaltMap.wrapS = THREE.RepeatWrapping;
  asphaltMap.wrapT = THREE.RepeatWrapping;
  asphaltMap.colorSpace = THREE.SRGBColorSpace;
  asphaltMap.anisotropy = maxAnisotropy;
  const asphaltNormalMap = heightToNormalTexture(
    asphaltHeight, asphaltNormalSize, asphaltNormalSize, 0.52, maxAnisotropy,
  );

  // 2. Crisp 512×512 painted concrete kerbs + matching 512×512 bevel & rumble normal map.
  const kerbSize = 512;
  const [kerbC, kerbCtx] = makeCanvas(kerbSize, kerbSize);
  const kerbRandom = mulberry32(4201);
  const kerbGrit = tileNoise(192, 192, kerbRandom);
  const kerbWear = tileNoise(28, 32, kerbRandom);
  const kerbHeight = new Float32Array(kerbSize * kerbSize);
  const kerbImg = kerbCtx.createImageData(kerbSize, kerbSize);
  const kd = kerbImg.data;
  for (let y = 0; y < kerbSize; y++) {
    const v = y / kerbSize;
    const isRed = y < 256;
    const localY = y % 256;
    const blockDist = Math.min(localY, 256 - localY);
    const slabMod = y % 32;
    const slabDist = Math.min(slabMod, 32 - slabMod);
    const groove = slabDist < 2.5 ? (1 - slabDist / 2.5) : 0;
    const rumble = Math.sin(v * Math.PI * 16) * 0.18;
    for (let x = 0; x < kerbSize; x++) {
      const u = x / kerbSize;
      const edgeDist = Math.min(x, kerbSize - x, blockDist);
      const grit = kerbGrit(u, v);
      const macro = kerbWear(u, v);
      const chipMask = Math.max(0, (1 - edgeDist / 18) * 0.65 + (grit - 0.12) * 0.9 + macro * 0.45);
      const chip = THREE.MathUtils.clamp((chipMask - 0.42) * 2.2, 0, 1);
      // Paint is subtly higher than exposed weathered concrete chips & expansion joints.
      kerbHeight[y * kerbSize + x] = 0.5 + grit * 0.16 + rumble - groove * 0.52 - chip * 0.14;
      let r = isRed ? 204 : 231;
      let g = isRed ? 31 : 229;
      let b = isRed ? 38 : 220;
      const grainShade = grit * 16 + macro * 10;
      r += grainShade;
      g += grainShade;
      b += grainShade * 0.9;
      // Blend chipped concrete edges.
      r = THREE.MathUtils.lerp(r, 98 + grit * 14, chip * 0.72);
      g = THREE.MathUtils.lerp(g, 92 + grit * 14, chip * 0.72);
      b = THREE.MathUtils.lerp(b, 84 + grit * 12, chip * 0.72);
      // Darken joints and add faint edge highlight.
      const seamFactor = 1 - groove * 0.24 + (slabMod === 3 || slabMod === 4 ? 0.05 : 0);
      const i = (y * kerbSize + x) * 4;
      kd[i] = Math.max(0, Math.min(255, r * seamFactor));
      kd[i + 1] = Math.max(0, Math.min(255, g * seamFactor));
      kd[i + 2] = Math.max(0, Math.min(255, b * seamFactor));
      kd[i + 3] = 255;
    }
  }
  kerbCtx.putImageData(kerbImg, 0, 0);
  // Tyre scrub streaks along the kerb racing shoulder.
  for (let i = 0; i < 42; i++) {
    const x = 68 + kerbRandom() * 282;
    const y = kerbRandom() * kerbSize;
    kerbCtx.fillStyle = `rgba(26,23,25,${0.08 + kerbRandom() * 0.12})`;
    kerbCtx.fillRect(x, y, 4 + kerbRandom() * 20, 32 + kerbRandom() * 112);
  }
  const kerbMap = new THREE.CanvasTexture(kerbC);
  kerbMap.wrapS = THREE.RepeatWrapping;
  kerbMap.wrapT = THREE.RepeatWrapping;
  kerbMap.colorSpace = THREE.SRGBColorSpace;
  kerbMap.anisotropy = maxAnisotropy;
  const kerbNormalMap = heightToNormalTexture(kerbHeight, kerbSize, kerbSize, 1.8, maxAnisotropy);

  // 3. Crisp 256×256 2x2 Twill Carbon Fibre Weave with curved tow normal & roughness maps.
  const carbSize = 256;
  const [carbC, carbCtx] = makeCanvas(carbSize, carbSize);
  const [carbRC, carbRCtx] = makeCanvas(carbSize, carbSize);
  const carbImg = carbCtx.createImageData(carbSize, carbSize);
  const carbRImg = carbRCtx.createImageData(carbSize, carbSize);
  const carbHeight = new Float32Array(carbSize * carbSize);
  const cell = 16;
  for (let y = 0; y < carbSize; y++) {
    const iy = Math.floor(y / cell);
    const ty = (y % cell) / cell;
    for (let x = 0; x < carbSize; x++) {
      const ix = Math.floor(x / cell);
      const tx = (x % cell) / cell;
      const diag = (ix + iy) % 4 < 2;
      const along = diag ? tx : ty;
      const across = diag ? ty : tx;
      const arch = Math.sin(along * Math.PI);
      const strand = Math.sin(across * Math.PI);
      const fiberRipple = 0.5 + 0.5 * Math.sin(across * Math.PI * 6);
      const h = (diag ? 0.55 : 0.45) + arch * strand * 0.42 + fiberRipple * 0.04;
      carbHeight[y * carbSize + x] = h;
      const base = diag ? (22 + arch * 18 + fiberRipple * 4) : (13 + arch * 13 + fiberRipple * 3);
      const rough = diag ? (78 + (1 - arch) * 34) : (112 + (1 - arch) * 32);
      const i = (y * carbSize + x) * 4;
      carbImg.data[i] = base;
      carbImg.data[i + 1] = base + 1;
      carbImg.data[i + 2] = base + 4;
      carbImg.data[i + 3] = 255;
      carbRImg.data[i] = carbRImg.data[i + 1] = carbRImg.data[i + 2] = rough;
      carbRImg.data[i + 3] = 255;
    }
  }
  carbCtx.putImageData(carbImg, 0, 0);
  carbRCtx.putImageData(carbRImg, 0, 0);
  const carbonMap = new THREE.CanvasTexture(carbC);
  carbonMap.wrapS = THREE.RepeatWrapping;
  carbonMap.wrapT = THREE.RepeatWrapping;
  carbonMap.repeat.set(8, 8);
  carbonMap.colorSpace = THREE.SRGBColorSpace;
  carbonMap.anisotropy = maxAnisotropy;

  const carbonRoughness = new THREE.CanvasTexture(carbRC);
  carbonRoughness.wrapS = THREE.RepeatWrapping;
  carbonRoughness.wrapT = THREE.RepeatWrapping;
  carbonRoughness.repeat.set(8, 8);
  carbonRoughness.colorSpace = THREE.NoColorSpace;
  carbonRoughness.anisotropy = maxAnisotropy;

  const carbonNormalMap = heightToNormalTexture(carbHeight, carbSize, carbSize, 1.4, maxAnisotropy);
  carbonNormalMap.repeat.set(8, 8);

  // 4. Crisp 512×256 galvanized barrier & concrete wall + W-beam corrugation & bolt normal map.
  const wallW = 512, wallH = 256;
  const [wallCanvas, wallCtx] = makeCanvas(wallW, wallH);
  const wallRand = mulberry32(991723);
  const wallGrain = tileNoise(220, 40, wallRand);
  const wallWeather = tileNoise(22, 10, wallRand);
  const wallHeight = new Float32Array(wallW * wallH);
  const wallPixels = wallCtx.createImageData(wallW, wallH);
  for (let y = 0; y < wallH; y++) {
    const v = y / wallH;
    // Soft horizontal W-beam/corrugation rib relief.
    const rib = Math.sin(v * Math.PI * 4) * 0.25;
    const grime = Math.pow(1 - v, 4.2) * 14;
    const rainWash = Math.pow(v, 3.6) * 7;
    for (let x = 0; x < wallW; x++) {
      const u = x / wallW;
      const seamDist = Math.min(x, wallW - x, Math.abs(x - wallW / 2));
      const seam = seamDist < 2.2 ? (1 - seamDist / 2.2) : 0;
      const boltBand = Math.abs(x - 12) < 3.5 || Math.abs(x - wallW / 2) < 12;
      const boltY = Math.abs(((y + 32) % 64) - 32);
      const bolt = boltBand && boltY < 3.5 && seamDist > 3 && seamDist < 10 ? 0.28 : 0;
      const brush = wallGrain(u, v);
      const blotch = wallWeather(u, v);
      wallHeight[y * wallW + x] = 0.5 + rib + brush * 0.08 - seam * 0.55 + bolt;
      const i = (y * wallW + x) * 4;
      const streak = Math.sin(x * 0.17 + blotch * 5) * 4;
      const shade = 225 + brush * 12 + blotch * 10 + rib * 14 - seam * 62 - grime - (rainWash > 0 ? rainWash * (0.4 + blotch) : 0) + streak * 0.5 + (rand() - 0.5) * 4 - (bolt > 0 ? 18 : 0);
      wallPixels.data[i] = Math.max(0, Math.min(255, shade));
      wallPixels.data[i + 1] = Math.max(0, Math.min(255, shade));
      wallPixels.data[i + 2] = Math.max(0, Math.min(255, shade + 2));
      wallPixels.data[i + 3] = 255;
    }
  }
  wallCtx.putImageData(wallPixels, 0, 0);
  const barrierMap = new THREE.CanvasTexture(wallCanvas);
  barrierMap.wrapS = barrierMap.wrapT = THREE.RepeatWrapping;
  barrierMap.colorSpace = THREE.SRGBColorSpace;
  barrierMap.anisotropy = maxAnisotropy;
  const barrierNormalMap = heightToNormalTexture(wallHeight, wallW, wallH, 1.15, maxAnisotropy);

  // 5. Crisp 256×256 mip-friendly catch fence alpha map (reduced shimmer in motion).
  const fenceSize = 256;
  const [fenceCanvas, fenceCtx] = makeCanvas(fenceSize, fenceSize);
  fenceCtx.fillStyle = '#000';
  fenceCtx.fillRect(0, 0, fenceSize, fenceSize);
  fenceCtx.strokeStyle = '#fff';
  fenceCtx.lineWidth = 5.4;
  fenceCtx.lineCap = 'round';
  fenceCtx.beginPath();
  for (let i = -fenceSize; i <= fenceSize * 2; i += 32) {
    fenceCtx.moveTo(i, 0);
    fenceCtx.lineTo(i + fenceSize, fenceSize);
    fenceCtx.moveTo(i, 0);
    fenceCtx.lineTo(i - fenceSize, fenceSize);
  }
  fenceCtx.stroke();
  const fenceMap = new THREE.CanvasTexture(fenceCanvas);
  fenceMap.wrapS = fenceMap.wrapT = THREE.RepeatWrapping;
  fenceMap.colorSpace = THREE.NoColorSpace;
  fenceMap.anisotropy = maxAnisotropy;

  // 6. Showroom warm studio micro-grained concrete tiles.
  const [showC, showCtx] = makeCanvas(512, 512);
  const showRand = mulberry32(81239);
  const showGrain = tileNoise(96, 96, showRand);
  const showImg = showCtx.createImageData(512, 512);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const g = showGrain(x / 512, y / 512) * 14 + (showRand() - 0.5) * 4;
      const seam = (x % 256 < 2 || y % 256 < 2) ? 14 : 0;
      const i = (y * 512 + x) * 4;
      showImg.data[i] = Math.max(0, 44 + g + seam * 0.4);
      showImg.data[i + 1] = Math.max(0, 35 + g + seam * 0.3);
      showImg.data[i + 2] = Math.max(0, 28 + g + seam * 0.2);
      showImg.data[i + 3] = 255;
    }
  }
  showCtx.putImageData(showImg, 0, 0);
  const showroomFloorMap = new THREE.CanvasTexture(showC);
  showroomFloorMap.wrapS = THREE.RepeatWrapping;
  showroomFloorMap.wrapT = THREE.RepeatWrapping;
  showroomFloorMap.repeat.set(16, 16);
  showroomFloorMap.colorSpace = THREE.SRGBColorSpace;
  showroomFloorMap.anisotropy = maxAnisotropy;

  // 7. Start/Finish Chequered Strip
  const [chqC, chqCtx] = makeCanvas(256, 64);
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 8; x++) {
      chqCtx.fillStyle = (x + y) % 2 === 0 ? '#f0f2f6' : '#14161b';
      chqCtx.fillRect(x * 32, y * 32, 32, 32);
    }
  }
  const chequeredMap = new THREE.CanvasTexture(chqC);
  chequeredMap.wrapS = THREE.RepeatWrapping;
  chequeredMap.wrapT = THREE.RepeatWrapping;
  chequeredMap.repeat.set(4, 1);
  chequeredMap.colorSpace = THREE.SRGBColorSpace;
  chequeredMap.anisotropy = maxAnisotropy;

  // 8. Crisp 512×512 troweled pit-lane concrete + matching 512×512 slab joint normal map.
  const size = 512;
  const [pitCanvas, pitCtx] = makeCanvas(size, size);
  const concrete = pitCtx.createImageData(size, size);
  const pitHeight = new Float32Array(size * size);
  const concreteRand = mulberry32(251940);
  const pitGrain = tileNoise(212, 212, concreteRand);
  const pitMacro = tileNoise(14, 14, concreteRand);
  const pitBroom = tileNoise(18, 220, concreteRand);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const jY = Math.min(y % 256, 256 - (y % 256));
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const jX = Math.min(x % 256, 256 - (x % 256));
      const jointDist = Math.min(jX, jY);
      const joint = jointDist < 3 ? (1 - jointDist / 3) : 0;
      const grain = pitGrain(u, v);
      const mottle = pitMacro(u, v);
      const broom = pitBroom(u, v);
      pitHeight[y * size + x] = 0.5 + grain * 0.18 + broom * 0.08 - joint * 0.65;
      const shade = 152 + grain * 14 + mottle * 16 + broom * 6 + (concreteRand() - 0.5) * 4 - joint * 34;
      const i = (y * size + x) * 4;
      concrete.data[i] = Math.max(0, Math.min(255, shade));
      concrete.data[i + 1] = Math.max(0, Math.min(255, shade - 1));
      concrete.data[i + 2] = Math.max(0, Math.min(255, shade - 5));
      concrete.data[i + 3] = 255;
    }
  }
  pitCtx.putImageData(concrete, 0, 0);
  const pitConcreteMap = new THREE.CanvasTexture(pitCanvas);
  pitConcreteMap.wrapS = pitConcreteMap.wrapT = THREE.RepeatWrapping;
  pitConcreteMap.colorSpace = THREE.SRGBColorSpace;
  pitConcreteMap.anisotropy = maxAnisotropy;
  const pitConcreteNormalMap = heightToNormalTexture(pitHeight, size, size, 1.5, maxAnisotropy);

  cachedTextures = {
    asphaltMap,
    asphaltNormalMap,
    pitConcreteMap,
    pitConcreteNormalMap,
    kerbMap,
    kerbNormalMap,
    carbonMap,
    carbonRoughness,
    carbonNormalMap,
    barrierMap,
    barrierNormalMap,
    fenceMap,
    showroomFloorMap,
    chequeredMap,
  };
  return cachedTextures;
}

export async function loadGroundCoverTexture(): Promise<THREE.Texture> {
  const url = `${import.meta.env.BASE_URL}assets/terrain/freestylized-ground-cover.webp`;
  const groundCover = await new THREE.TextureLoader().loadAsync(url).catch((cause: unknown) => {
    throw new Error('Could not load the circuit ground texture.', { cause });
  });
  groundCover.wrapS = groundCover.wrapT = THREE.RepeatWrapping;
  // Packed R=soil, G=grass, B=moss noise mask centered near 0.502 — keep linear data space.
  groundCover.colorSpace = THREE.NoColorSpace;
  groundCover.userData.terrain = true;
  groundCover.anisotropy = activeCapAllTerrain
    ? Math.min(activeTerrainAnisotropy, activeMaxAnisotropy)
    : activeMaxAnisotropy;
  groundCover.userData.anisotropic = true;
  cachedGroundCover = groundCover;
  return groundCover;
}

export type StudioFinish = 'fresh' | 'race' | 'weathered';
const studioMaps = new Map<StudioFinish, THREE.CanvasTexture>();

// Five metres per repeat. Periodic noise keeps the longitudinal and lateral
// seams invisible. Large paving patches and tyre wear are added in track space.
export function studioAsphalt(finish: StudioFinish = 'race') {
  const cached = studioMaps.get(finish);
  if (cached) return cached;
  const size = 1024;
  const [canvas, ctx] = makeCanvas(size, size);
  const random = mulberry32(417232);
  const chip = tileNoise(332, 343, random), stone = tileNoise(153, 138, random);
  const binder = tileNoise(28, 31, random), roller = tileNoise(86, 6, random);
  const fissure = tileNoise(6, 7, random), warp = tileNoise(39, 45, random);
  const image = ctx.createImageData(size, size);
  const worn = finish === 'weathered', fresh = finish === 'fresh';
  const base = fresh ? 72 : worn ? 116 : 94;
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i += 4) {
      const u = x / size, v = y / size;
      const grit = chip(u,v), aggregate = stone(u,v), patch = binder(u,v);
      const crack = worn ? Math.max(0, 1 - Math.abs(fissure(u,v) + warp(u,v)*0.09 + grit*0.025) * 90) : 0;
      // Smooth low-contrast mineral variation avoids high-frequency shimmer on distant tarmac.
      const shade = base + (random()-0.5)*2.0 + (grit*10 + aggregate*12)*(fresh ? 0.65 : 1)
        + patch*(worn ? 18 : 10) + roller(u,v)*6 - crack*36;
      image.data[i] = shade + (worn ? 5 : -2);
      image.data[i+1] = shade + patch*3;
      image.data[i+2] = shade + (fresh ? 7 : worn ? -4 : 3);
      image.data[i+3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = activeMaxAnisotropy;
  map.userData.anisotropic = true;
  studioMaps.set(finish, map);
  return map;
}

// One periodic tile packs blade normals (RG), brightness (B) and a pasture mask (A).
let meadow: THREE.DataTexture | undefined;
export function alpineMeadow() {
  if (meadow) return meadow;
  const size = 512;
  const random = mulberry32(1458);
  const fields = tileNoise(5, 5, random);
  const soil = tileNoise(14, 14, random);
  const blades = Float32Array.from({length: size * size}, () => random() * 0.29);
  for (let i = 0; i < 9200; i++) {
    const x = random() * size, y = random() * size, angle = random() * Math.PI * 2;
    for (let j = 0; j < 5; j++) {
      const a = angle + j * 0.53;
      const dx = Math.cos(a), dy = Math.sin(a), length = 4 + random() * 7;
      for (let k = 0; k < length; k++) {
        const index = (Math.floor(y + k * dy) & 511) * size + (Math.floor(x + k * dx) & 511);
        blades[index] = Math.max(blades[index], 0.25 + 0.62 * k / length);
      }
    }
  }
  meadow = heightToNormalTexture(blades, size, size, 0.72, Math.min(activeTerrainAnisotropy, activeMaxAnisotropy));
  meadow.userData.terrainScan = true;
  const pixels = meadow.image.data;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = ((size - 1 - y) * size + x) * 4;
    pixels[i+2] = 30 + 240 * blades[y * size + x];
    pixels[i+3] = 128 + 180 * fields(x/size,y/size) + 72 * soil(x/size,y/size);
  }
  return meadow;
}
