import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { setModelTextureSpaces } from '../graphics/textureSpaces';

export const DEBRIS_BARRIER_URL = 'assets/circuit/fia_debris_barrier.glb';
export const DEBRIS_BAY_LENGTH = 4.0;
/** Distance from track-facing Jersey front foot (local z=+0.33) to upright center (local z=0). */
export const DEBRIS_JERSEY_HALF_DEPTH = 0.33;
/** Full width of the precast Jersey base (local z=-0.33..+0.33). */
export const DEBRIS_JERSEY_DEPTH = 0.66;
/** Height of the precast concrete Jersey top where the galvanized I-beam baseplate bolts on. */
export const DEBRIS_UPRIGHT_BASE_Y = 1.05;

const WIRE_TILE_M = 0.38; // 4 × 0.095 m diamond cells per repeating tile
const WIRE_Z = 0.068;
const WIRE_BOTTOM_Y = 1.14;
// FIA Standard 3502-2018 DF350 real-world height: ~3.57 m catch fence above the 1.05 m concrete Jersey wall (~4.62 m total).
const DEBRIS_FENCE_SCALE = (4.62 - DEBRIS_UPRIGHT_BASE_Y) / (3.573 - DEBRIS_UPRIGHT_BASE_Y);
const WIRE_TOP_Y = DEBRIS_UPRIGHT_BASE_Y + (2.95 - DEBRIS_UPRIGHT_BASE_Y) * DEBRIS_FENCE_SCALE; // ~3.74 m
const WIRE_OVERHANG_TIP_Y = 4.62;
const WIRE_OVERHANG_TIP_Z = WIRE_Z + (0.508 - WIRE_Z) * DEBRIS_FENCE_SCALE; // ~0.69 m
// Clear inner opening inside Photographer_Window_Frame (kept at authentic standing eye level above Jersey base)
const WIN_HALF_W = 0.647;
const WIN_BOT_Y = 1.683;
const WIN_TOP_Y = 2.447;

function scaleUpperGeometry(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geom = source.clone();
  const pos = geom.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (y > DEBRIS_UPRIGHT_BASE_Y) {
      pos.setY(i, DEBRIS_UPRIGHT_BASE_Y + (y - DEBRIS_UPRIGHT_BASE_Y) * DEBRIS_FENCE_SCALE);
    }
    if (z > 0.08) {
      pos.setZ(i, WIRE_Z + (z - WIRE_Z) * DEBRIS_FENCE_SCALE);
    }
  }
  pos.needsUpdate = true;
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

type ModuleName =
  | 'JerseyConcrete'
  | 'JerseyPockets'
  | 'UprightSteel'
  | 'UprightHardware'
  | 'SpliceSteel'
  | 'SpliceHardware'
  | 'WindowFrame'
  | 'TurnbucklesBlue'
  | 'TurnbucklesWire'
  | 'Cables';

interface ModulePart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface DebrisBarrierModules {
  fromGlb: boolean;
  parts: Record<ModuleName, ModulePart>;
  wireSolidGeom: THREE.BufferGeometry;
  wireWindowGeom: THREE.BufferGeometry;
  wireMaterial: THREE.MeshStandardMaterial;
}

export interface DebrisPolylinePoint {
  x: number;
  y: number;
  z: number;
  /** Outward unit horizontal normal pointing AWAY from the track surface. */
  outX: number;
  outZ: number;
  /** Local horizontal curvature magnitude (1/m) used to shorten bays around tight hairpins. */
  curvature?: number;
  /** True when this station should render the full concrete Jersey base + catch fence; false for upper fence only. */
  fullBarrier: boolean;
  /** World Y offset where local y=0 sits (for fullBarrier) OR where the upright baseplate sits (upperOnly -> offset by -1.05). */
  baseY: number;
  /** Lateral offset (m) from (x,z) along outward normal to the upright centerline (z=0 in module space). */
  centerDepthOffset: number;
  /** Close loop seamlessly when run wraps the whole track. */
  closedLoop?: boolean;
}

export interface DebrisRunInput {
  points: DebrisPolylinePoint[];
  closedLoop?: boolean;
}

let loadedModules: DebrisBarrierModules | null = null;
let fallbackModules: DebrisBarrierModules | null = null;
let loadingPromise: Promise<void> | null = null;

function createWireTextures(): { alphaMap: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const size = 512;
  const cells = 4; // 4 × 0.095 m = 0.38 m seamless diamond lattice
  const step = size / cells;

  const alphaCanvas = document.createElement('canvas');
  alphaCanvas.width = alphaCanvas.height = size;
  const actx = alphaCanvas.getContext('2d')!;
  actx.fillStyle = '#000';
  actx.fillRect(0, 0, size, size);

  const normCanvas = document.createElement('canvas');
  normCanvas.width = normCanvas.height = size;
  const nctx = normCanvas.getContext('2d')!;
  nctx.fillStyle = 'rgb(128,128,255)';
  nctx.fillRect(0, 0, size, size);

  // Draw crisp anti-aliased ±45° steel wires matching the 95 mm pitch source GLB,
  // with subtle extra optical thickness (~9.5 px / 0.006–0.007 m) so thin steel strands
  // stay visible without moiré shimmer at driving speed.
  const drawLattice = (ctx: CanvasRenderingContext2D, stroke: string, width: number) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.lineCap = 'square';
    ctx.beginPath();
    for (let i = -size; i <= size * 2; i += step) {
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.moveTo(i, 0);
      ctx.lineTo(i - size, size);
    }
    ctx.stroke();
  };

  drawLattice(actx, 'rgba(255,255,255,0.42)', 13);
  drawLattice(actx, 'rgba(255,255,255,0.96)', 8.5);

  // Tubular highlight bands across diagonal wires so sunlight glints cleanly along strands
  drawLattice(nctx, 'rgb(175,180,240)', 10);
  drawLattice(nctx, 'rgb(128,128,255)', 5);

  const alphaMap = new THREE.CanvasTexture(alphaCanvas);
  alphaMap.wrapS = alphaMap.wrapT = THREE.RepeatWrapping;
  alphaMap.colorSpace = THREE.NoColorSpace;
  alphaMap.anisotropy = 8;
  alphaMap.userData.anisotropic = true;

  const normalMap = new THREE.CanvasTexture(normCanvas);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.anisotropy = 8;
  normalMap.userData.anisotropic = true;

  return { alphaMap, normalMap };
}

function appendWireQuad(
  pos: number[], norm: number[], uv: number[], idx: number[],
  x0: number, y0: number, z0: number, v0: number,
  x1: number, y1: number, z1: number, v1: number,
  x2: number, y2: number, z2: number, v2: number,
  x3: number, y3: number, z3: number, v3: number,
  nx: number, ny: number, nz: number,
): void {
  const base = pos.length / 3;
  pos.push(x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3);
  for (let k = 0; k < 4; k++) norm.push(nx, ny, nz);
  // Tile UVs continuously in world meters so diamond intersections line up across bay seams, cutouts, and overhang bend.
  uv.push(
    (x0 + 2) / WIRE_TILE_M, v0 / WIRE_TILE_M,
    (x1 + 2) / WIRE_TILE_M, v1 / WIRE_TILE_M,
    (x2 + 2) / WIRE_TILE_M, v2 / WIRE_TILE_M,
    (x3 + 2) / WIRE_TILE_M, v3 / WIRE_TILE_M,
  );
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function buildWirePanelGeometry(withWindow: boolean): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const vTop = WIRE_TOP_Y - WIRE_BOTTOM_Y;
  const vWinBot = WIN_BOT_Y - WIRE_BOTTOM_Y;
  const vWinTop = WIN_TOP_Y - WIRE_BOTTOM_Y;

  if (!withWindow) {
    appendWireQuad(
      pos, norm, uv, idx,
      -2, WIRE_BOTTOM_Y, WIRE_Z, 0,
      2, WIRE_BOTTOM_Y, WIRE_Z, 0,
      2, WIRE_TOP_Y, WIRE_Z, vTop,
      -2, WIRE_TOP_Y, WIRE_Z, vTop,
      0, 0, 1,
    );
  } else {
    // Four strips around the exact open Photographer_Window_Frame cutout
    appendWireQuad(
      pos, norm, uv, idx,
      -2, WIRE_BOTTOM_Y, WIRE_Z, 0,
      2, WIRE_BOTTOM_Y, WIRE_Z, 0,
      2, WIN_BOT_Y, WIRE_Z, vWinBot,
      -2, WIN_BOT_Y, WIRE_Z, vWinBot,
      0, 0, 1,
    );
    appendWireQuad(
      pos, norm, uv, idx,
      -2, WIN_TOP_Y, WIRE_Z, vWinTop,
      2, WIN_TOP_Y, WIRE_Z, vWinTop,
      2, WIRE_TOP_Y, WIRE_Z, vTop,
      -2, WIRE_TOP_Y, WIRE_Z, vTop,
      0, 0, 1,
    );
    appendWireQuad(
      pos, norm, uv, idx,
      -2, WIN_BOT_Y, WIRE_Z, vWinBot,
      -WIN_HALF_W, WIN_BOT_Y, WIRE_Z, vWinBot,
      -WIN_HALF_W, WIN_TOP_Y, WIRE_Z, vWinTop,
      -2, WIN_TOP_Y, WIRE_Z, vWinTop,
      0, 0, 1,
    );
    appendWireQuad(
      pos, norm, uv, idx,
      WIN_HALF_W, WIN_BOT_Y, WIRE_Z, vWinBot,
      2, WIN_BOT_Y, WIRE_Z, vWinBot,
      2, WIN_TOP_Y, WIRE_Z, vWinTop,
      WIN_HALF_W, WIN_TOP_Y, WIRE_Z, vWinTop,
      0, 0, 1,
    );
  }

  // Angled 35° top overhang panel matching Galvanized_IBeam_Upright overhang arm
  const dy = WIRE_OVERHANG_TIP_Y - WIRE_TOP_Y;
  const dz = WIRE_OVERHANG_TIP_Z - WIRE_Z;
  const len = Math.hypot(dy, dz);
  const ony = -dz / len;
  const onz = dy / len;
  appendWireQuad(
    pos, norm, uv, idx,
    -2, WIRE_TOP_Y, WIRE_Z, vTop,
    2, WIRE_TOP_Y, WIRE_Z, vTop,
    2, WIRE_OVERHANG_TIP_Y, WIRE_OVERHANG_TIP_Z, vTop + len,
    -2, WIRE_OVERHANG_TIP_Y, WIRE_OVERHANG_TIP_Z, vTop + len,
    0, ony, onz,
  );

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geom.setIndex(idx);
  return geom;
}

function buildWireMaterial(): THREE.MeshStandardMaterial {
  const hasCanvas = typeof document !== 'undefined';
  const tex = hasCanvas ? createWireTextures() : undefined;
  return new THREE.MeshStandardMaterial({
    color: 0xc8d2de, // matches source GLB linear [0.597, 0.665, 0.753]
    alphaMap: tex?.alphaMap ?? null,
    normalMap: tex?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.45, 0.45),
    metalness: 0.9,
    roughness: 0.28,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
}

function boxGeo(w: number, h: number, d: number, x = 0, y = 0, z = 0, rx = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  if (x || y || z) g.translate(x, y, z);
  return g;
}

function mergeSimple(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (const g of geoms) {
    const base = pos.length / 3;
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    const gi = g.getIndex();
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      norm.push(n ? n.getX(i) : 0, n ? n.getY(i) : 1, n ? n.getZ(i) : 0);
      uv.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
    }
    if (gi) {
      for (let i = 0; i < gi.count; i++) idx.push(base + gi.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) idx.push(base + i);
    }
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}

function buildJerseyFallback(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.33, -0.01);
  shape.lineTo(0.33, -0.01);
  shape.lineTo(0.33, 0.122);
  shape.lineTo(0.20, 0.40);
  shape.lineTo(0.13, 1.06);
  shape.lineTo(-0.13, 1.06);
  shape.lineTo(-0.20, 0.40);
  shape.lineTo(-0.33, 0.122);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: 3.992, bevelEnabled: false });
  g.translate(0, 0, -1.996);
  g.rotateY(Math.PI / 2);
  return g;
}

function getFallbackModules(): DebrisBarrierModules {
  if (fallbackModules) return fallbackModules;
  const steelMat = new THREE.MeshStandardMaterial({ color: 0xaab4be, metalness: 0.85, roughness: 0.36 });
  const blueSteelMat = new THREE.MeshStandardMaterial({ color: 0x919fb2, metalness: 0.88, roughness: 0.32 });
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xbcbab2, metalness: 0.02, roughness: 0.88 });
  const pocketMat = new THREE.MeshStandardMaterial({ color: 0x3b3d3a, metalness: 0, roughness: 0.95 });
  const wireSteelMat = new THREE.MeshStandardMaterial({ color: 0xc8d2de, metalness: 0.9, roughness: 0.28 });

  const cableYs = [
    [1.14, 0.072], [1.65, 0.072], [2.15, 0.072],
    [2.65, 0.072], [2.95, 0.072], [3.573, 0.508],
  ] as const;
  const uprightSteel = scaleUpperGeometry(mergeSimple([
    boxGeo(0.09, 1.9, 0.11, 0, 2.0, 0),
    boxGeo(0.24, 0.022, 0.24, 0, 1.061, 0),
    boxGeo(0.085, 0.76, 0.10, 0, 3.26, 0.218, 0.610865),
  ]));
  const windowFrame = mergeSimple([
    boxGeo(1.34, 0.045, 0.055, 0, 2.447, WIRE_Z),
    boxGeo(1.34, 0.045, 0.055, 0, 1.683, WIRE_Z),
    boxGeo(0.045, 0.72, 0.055, -0.647, 2.065, WIRE_Z),
    boxGeo(0.045, 0.72, 0.055, 0.647, 2.065, WIRE_Z),
  ]);

  fallbackModules = {
    fromGlb: false,
    parts: {
      JerseyConcrete: { geometry: buildJerseyFallback(), material: concreteMat },
      JerseyPockets: { geometry: boxGeo(0.06, 0.064, 0.34, -1.108, 0.72, 0), material: pocketMat },
      UprightSteel: { geometry: uprightSteel, material: steelMat },
      UprightHardware: { geometry: scaleUpperGeometry(boxGeo(0.05, 0.04, 0.04, 0, 2.15, 0.072)), material: blueSteelMat },
      SpliceSteel: { geometry: boxGeo(0.46, 0.14, 0.314, 0, 0.86, 0), material: steelMat },
      SpliceHardware: { geometry: boxGeo(0.04, 0.04, 0.34, 0, 0.86, 0), material: blueSteelMat },
      WindowFrame: { geometry: windowFrame, material: steelMat },
      TurnbucklesBlue: { geometry: boxGeo(0.22, 0.04, 0.04, -1.12, 1.65, 0.072), material: blueSteelMat },
      TurnbucklesWire: { geometry: boxGeo(0.48, 0.02, 0.02, -1.12, 1.65, 0.072), material: wireSteelMat },
      Cables: {
        geometry: scaleUpperGeometry(mergeSimple(cableYs.map(([cy, cz]) => boxGeo(4.0, 0.024, 0.024, 0, cy, cz)))),
        material: wireSteelMat,
      },
    },
    wireSolidGeom: buildWirePanelGeometry(false),
    wireWindowGeom: buildWirePanelGeometry(true),
    wireMaterial: buildWireMaterial(),
  };
  return fallbackModules;
}

/**
 * Loads the modular FIA debris barrier GLB extracted from TracksideModels_New
 * and caches its shared geometries and PBR materials for synchronous track building.
 */
export function prepareDebrisBarrierModel(): Promise<void> {
  if (loadedModules) return Promise.resolve();
  if (!loadingPromise) {
    const base = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL ? import.meta.env.BASE_URL : '/';
    loadingPromise = new GLTFLoader()
      .loadAsync(`${base}${DEBRIS_BARRIER_URL}`)
      .then(({ scene }) => {
        setModelTextureSpaces(scene);
        const byName = new Map<string, ModulePart>();
        scene.traverse(node => {
          if (!(node instanceof THREE.Mesh)) return;
          const name = node.name || node.parent?.name;
          if (!name) return;
          const mat = (Array.isArray(node.material) ? node.material[0] : node.material) as THREE.MeshStandardMaterial;
          if (mat.map) {
            mat.map.anisotropy = 8;
            mat.map.needsUpdate = true;
          }
          if (mat.bumpMap) {
            mat.bumpMap.anisotropy = 4;
            mat.bumpMap.needsUpdate = true;
          }
          // Precast concrete & galvanized steel are solid single-shell meshes; DoubleSide on thin steel plates prevents edge blink.
          if (name === 'SpliceSteel' || name === 'WindowFrame' || name === 'UprightSteel') {
            mat.side = THREE.DoubleSide;
          }
          // Scale vertical uprights, overhang arms, and cables to full FIA DF350 height (4.62 m total).
          const scaledGeom = name === 'UprightSteel' || name === 'UprightHardware' || name === 'Cables'
            ? scaleUpperGeometry(node.geometry)
            : node.geometry;
          byName.set(name, { geometry: scaledGeom, material: mat });
        });
        const required: ModuleName[] = [
          'JerseyConcrete', 'JerseyPockets', 'UprightSteel', 'UprightHardware',
          'SpliceSteel', 'SpliceHardware', 'WindowFrame', 'TurnbucklesBlue',
          'TurnbucklesWire', 'Cables',
        ];
        for (const name of required) {
          if (!byName.has(name)) throw new Error(`Missing debris barrier module: ${name}`);
        }
        const parts = Object.fromEntries(required.map(name => [name, byName.get(name)!])) as Record<ModuleName, ModulePart>;
        loadedModules = {
          fromGlb: true,
          parts,
          wireSolidGeom: buildWirePanelGeometry(false),
          wireWindowGeom: buildWirePanelGeometry(true),
          wireMaterial: buildWireMaterial(),
        };
      })
      .catch(error => {
        loadingPromise = null;
        throw error;
      });
  }
  return loadingPromise;
}

export function getDebrisBarrierModules(): DebrisBarrierModules {
  return loadedModules ?? getFallbackModules();
}

export function setDebrisBarrierAnisotropy(anisotropy: number): void {
  const value = Math.max(1, anisotropy);
  if (!loadedModules) return;
  for (const part of Object.values(loadedModules.parts)) {
    const mat = part.material as THREE.MeshStandardMaterial;
    if (mat.map && mat.map.anisotropy !== value) {
      mat.map.anisotropy = value;
      mat.map.needsUpdate = true;
    }
  }
  for (const tex of [loadedModules.wireMaterial.alphaMap, loadedModules.wireMaterial.normalMap]) {
    if (tex && tex.anisotropy !== value) {
      tex.anisotropy = value;
      tex.needsUpdate = true;
    }
  }
}

interface SampledRunPoint {
  x: number;
  y: number;
  z: number;
  outX: number;
  outZ: number;
  s: number;
  curvature: number;
}

function interpolatePolyline(pts: DebrisPolylinePoint[], closed: boolean): { samples: SampledRunPoint[]; length: number } {
  const samples: SampledRunPoint[] = [];
  let total = 0;
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i <= count; i++) {
    const p = pts[i % pts.length];
    if (i > 0) {
      const prev = pts[(i - 1) % pts.length];
      total += Math.hypot(p.x - prev.x, p.z - prev.z);
    }
    const cx = p.x + p.outX * p.centerDepthOffset;
    const cz = p.z + p.outZ * p.centerDepthOffset;
    samples.push({
      x: cx,
      y: p.baseY,
      z: cz,
      outX: p.outX,
      outZ: p.outZ,
      s: total,
      curvature: Math.abs(p.curvature ?? 0),
    });
  }
  return { samples, length: total };
}

function sampleAt(samples: SampledRunPoint[], targetS: number): SampledRunPoint {
  if (targetS <= 0) return samples[0];
  const last = samples[samples.length - 1];
  if (targetS >= last.s) return last;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].s <= targetS) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const span = Math.max(1e-6, b.s - a.s);
  const t = (targetS - a.s) / span;
  const outX = a.outX + (b.outX - a.outX) * t;
  const outZ = a.outZ + (b.outZ - a.outZ) * t;
  const oLen = Math.hypot(outX, outZ) || 1;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    outX: outX / oLen,
    outZ: outZ / oLen,
    s: targetS,
    curvature: Math.max(a.curvature, b.curvature),
  };
}

function makeShearedBayMatrix(a: SampledRunPoint, b: SampledRunPoint): THREE.Matrix4 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const chord = Math.hypot(dx, dz);
  const dirX = chord > 1e-5 ? dx / chord : 1;
  const dirZ = chord > 1e-5 ? dz / chord : 0;
  // Local +Z points toward the track (-out). Choose X sign so det(X, Y, Z) = +1 (zero flipped winding).
  let zX = -(a.outX + b.outX) * 0.5;
  let zZ = -(a.outZ + b.outZ) * 0.5;
  const zLen = Math.hypot(zX, zZ) || 1;
  zX /= zLen;
  zZ /= zLen;

  // Orthonormalize X along the chord direction while preserving sign matching right-handed (Y × Z)
  const rx = zZ;
  const rz = -zX;
  const sign = dirX * rx + dirZ * rz >= 0 ? 1 : -1;
  const xX = dirX * sign;
  const xZ = dirZ * sign;
  const sx = Math.max(0.05, (chord + 0.025) / DEBRIS_BAY_LENGTH);
  const slopePerBayM = (dy / DEBRIS_BAY_LENGTH) * sign;

  // Vertical shear keeps Y strictly plumb across hills & ramps (zero leaning uprights or windows!).
  const m = new THREE.Matrix4();
  m.set(
    xX * sx, 0, zX, (a.x + b.x) * 0.5,
    slopePerBayM, 1, 0, (a.y + b.y) * 0.5,
    xZ * sx, 0, zZ, (a.z + b.z) * 0.5,
    0, 0, 0, 1,
  );
  return m;
}

function makeUprightMatrix(p: SampledRunPoint): THREE.Matrix4 {
  const zX = -p.outX;
  const zZ = -p.outZ;
  // Right-handed basis: X = Y × Z = (zZ, 0, -zX), Y = (0, 1, 0), Z = (zX, 0, zZ) -> det = +1
  const m = new THREE.Matrix4();
  m.set(
    zZ, 0, zX, p.x,
    0, 1, 0, p.y,
    -zX, 0, zZ, p.z,
    0, 0, 0, 1,
  );
  return m;
}

function splitRunBayStations(samples: SampledRunPoint[], length: number): number[] {
  const stations: number[] = [0];
  let cursor = 0;
  while (cursor < length - 0.15) {
    const here = sampleAt(samples, cursor);
    const ahead = sampleAt(samples, Math.min(length, cursor + 2.0));
    const curv = Math.max(here.curvature, ahead.curvature);
    // Use shorter bays on bends so the catch fence wraps smoothly around curves instead of forming polygons.
    const step = curv > 0.035 ? 1.15 : curv > 0.018 ? 1.75 : curv > 0.008 ? 2.6 : DEBRIS_BAY_LENGTH;
    const rem = length - cursor;
    if (rem <= step * 1.35) {
      if (rem > step * 1.08) {
        stations.push(cursor + rem * 0.5);
      }
      stations.push(length);
      break;
    }
    cursor += step;
    stations.push(cursor);
  }
  return stations;
}

function shouldHavePhotographerWindow(bayIndex: number, totalBays: number): boolean {
  // Matches the exact source GLB layouts:
  // 1 bay -> bay 0 (fia_debris_barrier_1bays.glb)
  // 3 bays -> bay 1 (fia_debris_barrier_3bays.glb)
  // 6+ bays -> bay 3, 9, 15, ... (fia_debris_barrier_6bays.glb)
  if (totalBays === 1) return true;
  if (totalBays <= 4) return bayIndex === Math.floor(totalBays / 2);
  return bayIndex % 6 === 3;
}

export interface DebrisAssemblyOptions {
  /** Base label prefix (defaults to trackside FIA catch fence names). */
  mode?: 'trackside' | 'pitwall';
}

/**
 * Builds instanced meshes for all provided debris-barrier / catch-fence runs using the
 * extracted modular FIA debris barrier assets (10× fewer download bytes and ~100× fewer
 * triangles than duplicating the raw curved GLBs).
 */
export function buildDebrisBarrierGroup(
  runs: readonly DebrisRunInput[],
  options: DebrisAssemblyOptions = {},
): THREE.Group | null {
  if (!runs.length) return null;
  const modules = getDebrisBarrierModules();
  const isPitWall = options.mode === 'pitwall';

  const jerseyMatrices: THREE.Matrix4[] = [];
  const spliceMatrices: THREE.Matrix4[] = [];
  const uprightMatrices: THREE.Matrix4[] = [];
  const cableMatrices: THREE.Matrix4[] = [];
  const wireSolidMatrices: THREE.Matrix4[] = [];
  const wireWindowMatrices: THREE.Matrix4[] = [];
  const windowFrameMatrices: THREE.Matrix4[] = [];
  const turnbuckleMatrices: THREE.Matrix4[] = [];

  for (const run of runs) {
    if (run.points.length < 2) continue;
    const closed = Boolean(run.closedLoop);
    const full = run.points[0].fullBarrier;
    const { samples, length } = interpolatePolyline(run.points, closed);
    if (length < 0.25) continue;

    const stations = splitRunBayStations(samples, length);
    const bayCount = stations.length - 1;
    if (bayCount <= 0) continue;

    // Uprights sit plumb at every bay boundary (skip duplicated start post on closed loops).
    const uprightCount = closed ? bayCount : bayCount + 1;
    for (let u = 0; u < uprightCount; u++) {
      uprightMatrices.push(makeUprightMatrix(sampleAt(samples, stations[u])));
    }

    // Splice plates bridge adjacent precast Jersey blocks on full debris barriers.
    if (full) {
      const jointStart = closed ? 0 : 1;
      for (let j = jointStart; j < bayCount; j++) {
        spliceMatrices.push(makeUprightMatrix(sampleAt(samples, stations[j])));
      }
    }

    for (let b = 0; b < bayCount; b++) {
      const a = sampleAt(samples, stations[b]);
      const c = sampleAt(samples, stations[b + 1]);
      const bayMat = makeShearedBayMatrix(a, c);
      if (full) jerseyMatrices.push(bayMat);
      cableMatrices.push(bayMat);

      const bayChord = Math.hypot(c.x - a.x, c.z - a.z);
      if (shouldHavePhotographerWindow(b, bayCount) && (!isPitWall || bayChord >= 2.6)) {
        wireWindowMatrices.push(bayMat);
        windowFrameMatrices.push(bayMat);
        turnbuckleMatrices.push(bayMat);
      } else {
        wireSolidMatrices.push(bayMat);
      }
    }
  }

  if (!cableMatrices.length) return null;

  const group = new THREE.Group();
  group.name = isPitWall ? 'Pit wall FIA debris catch fence' : 'FIA debris barrier assemblies';

  const wireDepthMat = modules.wireMaterial.alphaMap
    ? new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      alphaMap: modules.wireMaterial.alphaMap,
      alphaTest: 0.40,
      side: THREE.DoubleSide,
    })
    : undefined;

  const makeInstanced = (
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    matrices: THREE.Matrix4[],
    castShadow: boolean,
    depthMaterial?: THREE.Material,
  ): THREE.InstancedMesh | null => {
    if (!matrices.length) return null;
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    if (depthMaterial) mesh.customDepthMaterial = depthMaterial;
    mesh.computeBoundingSphere();
    return mesh;
  };

  const add = (mesh: THREE.InstancedMesh | null) => {
    if (mesh) group.add(mesh);
  };

  const { parts } = modules;
  add(makeInstanced('Debris barrier concrete', parts.JerseyConcrete.geometry, parts.JerseyConcrete.material, jerseyMatrices, true));
  add(makeInstanced('Debris barrier pockets', parts.JerseyPockets.geometry, parts.JerseyPockets.material, jerseyMatrices, false));
  add(makeInstanced('Debris barrier splice plates', parts.SpliceSteel.geometry, parts.SpliceSteel.material, spliceMatrices, false));
  add(makeInstanced('Debris barrier splice bolts', parts.SpliceHardware.geometry, parts.SpliceHardware.material, spliceMatrices, false));
  add(makeInstanced(
    isPitWall ? 'Pit wall catch fence posts' : 'Catch fence stanchions',
    parts.UprightSteel.geometry, parts.UprightSteel.material, uprightMatrices, true,
  ));
  add(makeInstanced('Catch fence hardware', parts.UprightHardware.geometry, parts.UprightHardware.material, uprightMatrices, false));
  add(makeInstanced(
    isPitWall ? 'Pit wall catch fence top rail' : 'Catch fence top rail',
    parts.Cables.geometry, parts.Cables.material, cableMatrices, true,
  ));
  add(makeInstanced(
    isPitWall ? 'Pit wall catch fencing' : 'FIA debris catch fencing',
    modules.wireSolidGeom, modules.wireMaterial, wireSolidMatrices, true, wireDepthMat,
  ));
  add(makeInstanced(
    isPitWall ? 'Pit wall catch fencing (windowed)' : 'FIA debris catch fencing (windowed)',
    modules.wireWindowGeom, modules.wireMaterial, wireWindowMatrices, true, wireDepthMat,
  ));
  add(makeInstanced('Catch fence window frames', parts.WindowFrame.geometry, parts.WindowFrame.material, windowFrameMatrices, true));
  add(makeInstanced('Catch fence turnbuckles', parts.TurnbucklesBlue.geometry, parts.TurnbucklesBlue.material, turnbuckleMatrices, false));
  add(makeInstanced('Catch fence turnbuckle wires', parts.TurnbucklesWire.geometry, parts.TurnbucklesWire.material, turnbuckleMatrices, false));

  return group;
}
