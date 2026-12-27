import * as THREE from 'three';
import { getBarrierTextures } from './barrierTextures';
import { planCircuitBarriers, type BarrierPlanOptions, type BarrierStationPlan, type CircuitBarrierPlan } from './barrierPlanner';
import {
  buildDebrisBarrierGroup,
  DEBRIS_JERSEY_DEPTH,
  DEBRIS_JERSEY_HALF_DEPTH,
  DEBRIS_UPRIGHT_BASE_Y,
  type DebrisPolylinePoint,
  type DebrisRunInput,
} from './debrisBarrier';
import type { BarrierSystem, CircuitProfile } from './circuitProfiles';
import type { TrackSpline } from './trackSpline';

type ProfilePoint = readonly [depth: number, height: number, shade: number, v: number];

// Lean closed profiles (~half the vertices of the previous rib-heavy meshes) paired with crisp
// procedural textures for high-end circuit visuals at low-end laptop/phone frame cost.
const ARMCO_3_PROFILE: readonly ProfilePoint[] = [
  [0.18, -0.08, 0.24, 1.00],
  [0.00, 0.22, 0.72, 0.94],
  [0.00, 0.56, 1.06, 0.50],
  [0.02, 0.92, 1.02, 0.04],
  [0.24, 0.94, 0.78, 0.00],
  [0.24, 0.22, 0.40, 0.94],
  [0.18, -0.08, 0.22, 1.00],
];

const ARMCO_2_PROFILE: readonly ProfilePoint[] = [
  [0.18, -0.08, 0.24, 1.00],
  [0.00, 0.24, 0.72, 0.92],
  [0.00, 0.52, 1.06, 0.50],
  [0.03, 0.80, 1.00, 0.04],
  [0.24, 0.82, 0.76, 0.00],
  [0.18, -0.08, 0.22, 1.00],
];

const CONCRETE_PROFILE: readonly ProfilePoint[] = [
  [0.00, -0.14, 0.28, 1.00],
  [0.06, 0.20, 0.72, 0.80],
  [0.20, 1.00, 1.04, 0.06],
  [0.26, 1.04, 1.10, 0.00],
  [0.56, 1.02, 0.78, 0.04],
  [0.62, -0.14, 0.24, 1.00],
];

const TECPRO_PROFILE: readonly ProfilePoint[] = [
  [0.03, -0.10, 0.25, 1.00],
  [0.00, 0.14, 0.74, 0.88],
  [0.00, 0.78, 1.04, 0.24],
  [0.04, 1.04, 1.10, 0.02],
  [0.56, 1.06, 0.82, 0.00],
  [0.62, 0.80, 0.60, 0.24],
  [0.62, -0.10, 0.24, 1.00],
];

const WRAP_PROFILE: readonly ProfilePoint[] = [
  [0.03, -0.10, 0.26, 1.00],
  [0.00, 0.14, 0.72, 0.88],
  [0.00, 0.94, 1.02, 0.10],
  [0.06, 1.02, 1.10, 0.02],
  [0.46, 1.02, 0.80, 0.00],
  [0.52, -0.10, 0.24, 1.00],
];

const TYREWALL_PROFILE: readonly ProfilePoint[] = [
  [0.04, -0.12, 0.22, 1.00],
  [0.00, 0.14, 0.70, 0.86],
  [0.00, 0.94, 1.00, 0.14],
  [0.06, 1.08, 0.90, 0.04],
  [0.78, 1.10, 0.68, 0.00],
  [0.86, -0.12, 0.20, 1.00],
];

const SYSTEM_PROFILE: Record<BarrierSystem, readonly ProfilePoint[]> = {
  armco3: ARMCO_3_PROFILE,
  armco2: ARMCO_2_PROFILE,
  concrete: CONCRETE_PROFILE,
  tecpro: TECPRO_PROFILE,
  tyrewall: TYREWALL_PROFILE,
  wrap: WRAP_PROFILE,
};

function makeBannerTexture(palette: CircuitProfile['bannerPalette']): THREE.CanvasTexture {
  const count = Math.max(1, palette.length);
  const panelW = 512;
  const h = 96;
  const canvas = document.createElement('canvas');
  canvas.width = panelW * count;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  palette.forEach((p, idx) => {
    const x0 = idx * panelW;
    ctx.fillStyle = p.bg;
    ctx.fillRect(x0, 0, panelW, h);
    ctx.fillStyle = p.stripe;
    ctx.fillRect(x0, 0, panelW, 12);
    ctx.fillRect(x0, h - 10, panelW, 10);
    ctx.beginPath();
    ctx.moveTo(x0, 12);
    ctx.lineTo(x0 + 54, 12);
    ctx.lineTo(x0 + 32, h - 10);
    ctx.lineTo(x0, h - 10);
    ctx.fill();
    ctx.fillStyle = p.fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '800 50px "Arial Narrow", Arial, sans-serif';
    ctx.fillText(p.label, x0 + panelW * 0.52, h * 0.53, panelW - 92);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.userData.anisotropic = true;
  return tex;
}

function appendQuad(
  pos: number[], uv: number[], col: number[], idx: number[],
  ax: number, ay: number, az: number, au: number, av: number,
  bx: number, by: number, bz: number, bu: number, bv: number,
  cx: number, cy: number, cz: number, cu: number, cv: number,
  dx: number, dy: number, dz: number, du: number, dv: number,
  r: number, g: number, b: number,
): void {
  const base = pos.length / 3;
  pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
  uv.push(au, av, bu, bv, cu, cv, du, dv);
  for (let k = 0; k < 4; k++) col.push(r, g, b);
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

interface RibbonBuffer {
  pos: number[];
  uv: number[];
  col: number[];
  ao: number[];
  idx: number[];
}

function createBuffer(): RibbonBuffer {
  return { pos: [], uv: [], col: [], ao: [], idx: [] };
}

function finalizeRibbon(buf: RibbonBuffer, material: THREE.Material, name: string, castShadow = true): THREE.Mesh | undefined {
  if (!buf.idx.length) return undefined;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(buf.pos, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uv, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(buf.col, 3));
  if (buf.ao.length === buf.pos.length / 3) {
    geom.setAttribute('ao', new THREE.Float32BufferAttribute(buf.ao, 1));
  }
  geom.setIndex(buf.idx);
  geom.computeVertexNormals();
  const mesh = new THREE.Mesh(geom, material);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Builds the complete safety barrier & terrain-grounded edge architecture:
 * - Multi-system closed barrier geometry (3-tier/2-tier Armco, concrete Jersey, TecPro, wrap, tyre walls)
 * - Instanced galvanized steel H-beam Armco posts + bolted baseplates + spacer blocks
 * - Instanced tyre stack caps along tyre-wall tops
 * - End-cap attenuators & transition sleeves wherever barrier systems meet or open
 * - Street sidewalk aprons (e.g. Monaco terracotta promenade)
 * - Universal terrain-grounded retaining wall / embankment skirt (zero floating gaps!)
 * - Continuous FIA debris catch fencing with angled overhang stanchions & top rail
 * - Flush trackside sponsor barrier ribbons
 */
export function buildTrackBarriers(
  track: TrackSpline,
  _wallTexture: THREE.Texture,
  _fenceTexture: THREE.Texture,
  _wallNormalMap?: THREE.Texture,
  options: BarrierPlanOptions = {},
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Safety barriers';

  const plan: CircuitBarrierPlan = planCircuitBarriers(track, options);
  const { profile } = plan;
  const { samples, totalLength } = track;
  const n = samples.length;

  const hasCanvas = typeof document !== 'undefined';
  const tex = hasCanvas ? getBarrierTextures() : undefined;

  // Matte PMREM-lit standard materials ensure shadowed barriers, retaining walls,
  // and embankments receive sky/horizon irradiance even with HemisphereLight < 0.1.
  const armcoMat = new THREE.MeshStandardMaterial({
    map: tex?.armcoMap ?? null,
    vertexColors: true,
    roughness: 0.35,
    metalness: 0.75,
    side: THREE.DoubleSide,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    map: tex?.concreteMap ?? null,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const tecproMat = new THREE.MeshStandardMaterial({
    map: tex?.tecproMap ?? null,
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const tyreMat = new THREE.MeshStandardMaterial({
    map: tex?.tyreBeltMap ?? null,
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const wrapMat = new THREE.MeshStandardMaterial({
    map: tex?.tecproMap ?? null,
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const hardWallMat = new THREE.MeshStandardMaterial({
    map: profile.retaining.style === 'masonry' ? (tex?.masonryMap ?? null) : (tex?.concreteMap ?? null),
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const embankMat = new THREE.MeshStandardMaterial({
    map: tex?.concreteMap ?? null,
    vertexColors: true,
    roughness: 0.95,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const sidewalkTex = profile.sidewalk.style === 'terracotta' ? tex?.terracottaMap : tex?.stonePaveMap;
  const sidewalkMat = new THREE.MeshStandardMaterial({
    map: sidewalkTex ?? null,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const isFullDebrisBarrier = (st: BarrierStationPlan): boolean =>
    st.catchFence && !st.open && (st.system === 'armco3' || st.system === 'armco2' || st.system === 'concrete');

  const debrisKey = (st: BarrierStationPlan): string | null => {
    if (!st.catchFence || st.open) return null;
    if (isFullDebrisBarrier(st)) return 'full';
    if (st.system === 'tyrewall') return 'upper-tyrewall';
    if (st.system === 'tecpro') return 'upper-tecpro';
    if (st.system === 'wrap') return 'upper-wrap';
    return 'upper-rail';
  };

  const toDebrisPoint = (
    s: TrackSpline['samples'][number],
    st: BarrierStationPlan,
    side: -1 | 1,
  ): DebrisPolylinePoint => {
    const full = isFullDebrisBarrier(st);
    const outX = s.right.x * side;
    const outZ = s.right.z * side;
    const centerDepthOffset = full
      ? DEBRIS_JERSEY_HALF_DEPTH
      : st.system === 'tyrewall'
        ? 0.46
        : st.system === 'concrete' || st.system === 'tecpro'
          ? 0.34
          : st.system === 'wrap'
            ? 0.28
            : 0.20;
    const topY = st.y + (
      st.system === 'armco2' ? 0.80
        : st.system === 'armco3' ? 0.92
          : st.system === 'tyrewall' ? 1.08
            : st.system === 'wrap' ? 1.02
              : 1.04
    );
    return {
      x: st.x,
      y: st.y,
      z: st.z,
      outX,
      outZ,
      curvature: s.curvature,
      fullBarrier: full,
      baseY: full ? st.y : topY - DEBRIS_UPRIGHT_BASE_Y,
      centerDepthOffset,
    };
  };

  const systemBuffers: Record<BarrierSystem, RibbonBuffer> = {
    armco3: createBuffer(),
    armco2: createBuffer(),
    concrete: createBuffer(),
    tecpro: createBuffer(),
    tyrewall: createBuffer(),
    wrap: createBuffer(),
  };
  const plinthBuf = createBuffer();
  const sidewalkBuf = createBuffer();
  const hardWallBuf = createBuffer();
  const embankBuf = createBuffer();
  const bannerBuf = createBuffer();
  const bannerSides: (-1 | 1)[] = [];
  const bannerStations: number[] = [];
  const debrisRuns: DebrisRunInput[] = [];

  const postMatrices: THREE.Matrix4[] = [];
  const capMatrices: THREE.Matrix4[] = [];
  const capColors: number[] = [];
  const tyreCapMatrices: THREE.Matrix4[] = [];

  const obj = new THREE.Object3D();
  const zincColor = new THREE.Color(0xacb4ba);
  const concreteTint = new THREE.Color(0xb8b6ae);
  const impactA = new THREE.Color(profile.impactColors[0]);
  const impactB = new THREE.Color(profile.impactColors[1]);
  const wrapTint = new THREE.Color(profile.hairpinWrapColor);
  const sidewalkTint = new THREE.Color(profile.sidewalk.color);
  const curbTint = new THREE.Color(profile.sidewalk.curbColor);
  const retainTint = new THREE.Color(profile.retaining.baseColor);
  const copingTint = new THREE.Color(profile.retaining.copingColor);
  const embankTint = new THREE.Color(profile.retaining.style === 'embankment' ? 0x5c694b : profile.retaining.baseColor);
  const paint = new THREE.Color();

  const bannerPanelCount = Math.max(1, profile.bannerPalette.length);

  for (const sidePlan of plan.sides) {
    const { side, stations, runs } = sidePlan;

    for (const run of runs) {
      const prof = SYSTEM_PROFILE[run.system];
      const rows = prof.length;
      const buf = systemBuffers[run.system];
      const uvScale = run.system === 'armco3' || run.system === 'armco2' || run.system === 'concrete' ? 0.25 : 0.5;
      const baseIndex = buf.pos.length / 3;
      const isArmco = run.system === 'armco3' || run.system === 'armco2';
      const isImpact = run.system === 'tecpro' || run.system === 'tyrewall';

      if (isImpact) {
        // Non-shared per-segment vertices keep alternating TecPro & tyre wall colors razor-sharp!
        for (let i = run.start; i < run.end; i++) {
          const sa = samples[i % n];
          const sb = samples[(i + 1) % n];
          const stA = stations[i % n];
          const stB = stations[(i + 1) % n];
          const distA = i >= n ? totalLength : stA.s;
          const distB = i + 1 >= n ? totalLength : stB.s;
          paint.copy(Math.floor(distA / 4) % 2 === 0 ? impactA : impactB);
          for (let r = 0; r < rows - 1; r++) {
            const [d0, h0, sh0, v0] = prof[r];
            const [d1, h1, sh1, v1] = prof[r + 1];
            const latA0 = side * d0, latA1 = side * d1;
            const latB0 = side * d0, latB1 = side * d1;
            const ax0 = stA.x + sa.right.x * latA0, ay0 = stA.y + h0, az0 = stA.z + sa.right.z * latA0;
            const bx0 = stB.x + sb.right.x * latB0, by0 = stB.y + h0, bz0 = stB.z + sb.right.z * latB0;
            const bx1 = stB.x + sb.right.x * latB1, by1 = stB.y + h1, bz1 = stB.z + sb.right.z * latB1;
            const ax1 = stA.x + sa.right.x * latA1, ay1 = stA.y + h1, az1 = stA.z + sa.right.z * latA1;
            const sh = (sh0 + sh1) * 0.5;
            if (side < 0) {
              appendQuad(buf.pos, buf.uv, buf.col, buf.idx,
                ax0, ay0, az0, distA * uvScale, v0,
                bx0, by0, bz0, distB * uvScale, v0,
                bx1, by1, bz1, distB * uvScale, v1,
                ax1, ay1, az1, distA * uvScale, v1,
                paint.r * sh, paint.g * sh, paint.b * sh);
            } else {
              appendQuad(buf.pos, buf.uv, buf.col, buf.idx,
                ax0, ay0, az0, distA * uvScale, v0,
                ax1, ay1, az1, distA * uvScale, v1,
                bx1, by1, bz1, distB * uvScale, v1,
                bx0, by0, bz0, distB * uvScale, v0,
                paint.r * sh, paint.g * sh, paint.b * sh);
            }
          }
          if (run.system === 'tyrewall') {
            const yaw = Math.atan2(sa.tangent.x, sa.tangent.z);
            obj.position.set(stA.x + sa.right.x * side * 0.46, stA.y + 1.09, stA.z + sa.right.z * side * 0.46);
            obj.rotation.set(0, yaw, 0);
            obj.scale.set(1, 1, 1);
            obj.updateMatrix();
            tyreCapMatrices.push(obj.matrix.clone());
          }
        }
      } else {
        for (let i = run.start; i <= run.end; i++) {
          const s = samples[i % n];
          const st = stations[i % n];
          const dist = i >= n ? totalLength : st.s;
          if (isArmco) {
            paint.copy(zincColor);
          } else if (run.system === 'concrete') {
            paint.copy(concreteTint);
          } else {
            paint.copy(wrapTint);
          }

          for (let r = 0; r < rows; r++) {
            const [depth, height, shade, vCoord] = prof[r];
            const lat = side * depth;
            buf.pos.push(st.x + s.right.x * lat, st.y + height, st.z + s.right.z * lat);
            buf.col.push(paint.r * shade, paint.g * shade, paint.b * shade);
            buf.ao.push(Math.min(1, shade));
            buf.uv.push(dist * uvScale, vCoord);
          }

          // Instanced vertical H-beam posts (4 m spacing on street/curves, 8 m on straights; skipped where precast debris barriers replace Armco).
          const densePosts = profile.catchFencePolicy === 'street-continuous' || Math.abs(s.curvature) > 0.005;
          if (isArmco && !isFullDebrisBarrier(st) && i < run.end && (densePosts ? i % 2 === 0 : i % 4 === 0)) {
            const yaw = Math.atan2(s.tangent.x, s.tangent.z);
            const postDepth = 0.27;
            const postTop = run.system === 'armco3' ? 0.90 : 0.78;
            const postBot = st.isOverhangViaduct ? st.y - 0.55 : Math.min(st.y - 0.85, st.terrainY - 0.25);
            const postH = Math.max(1.0, Math.min(4.2, st.y + postTop - postBot));
            obj.position.set(
              st.x + s.right.x * side * postDepth,
              st.y + postTop - postH * 0.5,
              st.z + s.right.z * side * postDepth,
            );
            obj.rotation.set(0, yaw, 0);
            obj.scale.set(0.11, postH, 0.16);
            obj.updateMatrix();
            postMatrices.push(obj.matrix.clone());
          }
          // Transition sleeve wherever a precast FIA debris barrier starts or ends inside an Armco/concrete run.
          if ((isArmco || run.system === 'concrete') && i > run.start && i < run.end) {
            const prevFull = isFullDebrisBarrier(stations[(i - 1) % n]);
            const curFull = isFullDebrisBarrier(st);
            if (prevFull !== curFull) {
              const yaw = Math.atan2(s.tangent.x, s.tangent.z);
              obj.position.set(
                st.x + s.right.x * side * (DEBRIS_JERSEY_DEPTH * 0.5),
                st.y + 0.52,
                st.z + s.right.z * side * (DEBRIS_JERSEY_DEPTH * 0.5),
              );
              obj.rotation.set(0, yaw, 0);
              obj.scale.set(DEBRIS_JERSEY_DEPTH, 1.08, 0.28);
              obj.updateMatrix();
              capMatrices.push(obj.matrix.clone());
              capColors.push(0x6c7278);
            }
          }
        }

        const count = run.end - run.start + 1;
        for (let k = 0; k < count - 1; k++) {
          const stA = stations[(run.start + k) % n];
          const stB = stations[(run.start + k + 1) % n];
          // Skip ribbon geometry where the full precast concrete FIA debris barrier replaces it cleanly.
          if (isFullDebrisBarrier(stA) && isFullDebrisBarrier(stB)) continue;
          const a = baseIndex + k * rows;
          for (let r = 0; r < rows - 1; r++) {
            const p0 = a + r;
            if (side < 0) buf.idx.push(p0, p0 + rows, p0 + 1, p0 + 1, p0 + rows, p0 + rows + 1);
            else buf.idx.push(p0, p0 + 1, p0 + rows, p0 + 1, p0 + rows + 1, p0 + rows);
          }
        }
      }

      // Solid transition sleeve / end-cap block at start and end of every run
      for (const endIdx of [run.start, run.end]) {
        const s = samples[endIdx % n];
        const st = stations[endIdx % n];
        const yaw = Math.atan2(s.tangent.x, s.tangent.z);
        const capDepth = run.system === 'tyrewall' ? 0.88 : run.system === 'tecpro' || run.system === 'concrete' ? 0.64 : 0.34;
        const capH = run.system === 'armco2' ? 0.86 : 1.08;
        obj.position.set(
          st.x + s.right.x * side * (capDepth * 0.5),
          st.y + capH * 0.5 - 0.04,
          st.z + s.right.z * side * (capDepth * 0.5),
        );
        obj.rotation.set(0, yaw, 0);
        obj.scale.set(capDepth, capH, isImpact ? 0.46 : 0.28);
        obj.updateMatrix();
        capMatrices.push(obj.matrix.clone());
        capColors.push(
          st.open
            ? 0xe5a922
            : run.system === 'wrap'
              ? profile.hairpinWrapColor
              : isImpact
                ? profile.impactColors[0]
                : 0x565e66,
        );
      }

      // Close loop cleanly if the last run meets the first run with no opening.
      if (!isImpact && run.end === n - 1 && !stations[0].open && runs[0].start === 0 && runs[0].system === run.system &&
          !(isFullDebrisBarrier(stations[n - 1]) && isFullDebrisBarrier(stations[0]))) {
        const st0 = stations[0];
        const s0 = samples[0];
        const lastBase = buf.pos.length / 3;
        for (let r = 0; r < rows; r++) {
          const [depth, height, shade, vCoord] = prof[r];
          const lat = side * depth;
          buf.pos.push(st0.x + s0.right.x * lat, st0.y + height, st0.z + s0.right.z * lat);
          buf.col.push(paint.r * shade, paint.g * shade, paint.b * shade);
          buf.ao.push(Math.min(1, shade));
          buf.uv.push(totalLength * uvScale, vCoord);
        }
        const prev = lastBase - rows;
        for (let r = 0; r < rows - 1; r++) {
          const p0 = prev + r;
          if (side < 0) buf.idx.push(p0, p0 + rows, p0 + 1, p0 + 1, p0 + rows, p0 + rows + 1);
          else buf.idx.push(p0, p0 + 1, p0 + rows, p0 + 1, p0 + rows + 1, p0 + rows);
        }
      }
    }

    // 2. Concrete curb plinth, optional street sidewalk apron, and universal terrain-grounded skirt.
    for (let i = 0; i < n; i++) {
      const nextI = (i + 1) % n;
      const a = stations[i];
      const b = stations[nextI];
      if (a.open || b.open) continue;
      const sa = samples[i];
      const sb = samples[nextI];
      const ds = nextI === 0 ? totalLength - a.s : b.s - a.s;

      const outAx = sa.right.x * side, outAz = sa.right.z * side;
      const outBx = sb.right.x * side, outBz = sb.right.z * side;

      // Grounded kerb plinth directly beneath Armco guardrails (skip beneath full precast concrete debris barriers).
      const plinthTop = 0.09;
      const plinthBot = -0.16;
      const plinthDepth = 0.56;
      if ((a.system === 'armco3' || a.system === 'armco2') && !(isFullDebrisBarrier(a) && isFullDebrisBarrier(b))) {
        appendQuad(
          plinthBuf.pos, plinthBuf.uv, plinthBuf.col, plinthBuf.idx,
          a.x, a.y + plinthBot, a.z, a.s * 0.25, 1,
          b.x, b.y + plinthBot, b.z, (a.s + ds) * 0.25, 1,
          b.x, b.y + plinthTop, b.z, (a.s + ds) * 0.25, 0.72,
          a.x, a.y + plinthTop, a.z, a.s * 0.25, 0.72,
          curbTint.r * 0.88, curbTint.g * 0.88, curbTint.b * 0.88,
        );
        appendQuad(
          plinthBuf.pos, plinthBuf.uv, plinthBuf.col, plinthBuf.idx,
          a.x, a.y + plinthTop, a.z, a.s * 0.25, 0.5,
          b.x, b.y + plinthTop, b.z, (a.s + ds) * 0.25, 0.5,
          b.x + outBx * plinthDepth, b.y + plinthTop, b.z + outBz * plinthDepth, (a.s + ds) * 0.25, 0,
          a.x + outAx * plinthDepth, a.y + plinthTop, a.z + outAz * plinthDepth, a.s * 0.25, 0,
          curbTint.r, curbTint.g, curbTint.b,
        );
      }

      // Street sidewalk promenade behind the barrier (Monaco terracotta tiles, Baku stone, etc.)
      const swA = a.sidewalkWidth;
      const swB = b.sidewalkWidth;
      // When squeezed against an opposing parallel lane (maxOutwardFlareM === 0, e.g. Baku median), keep wall flush.
      const baseDepthA = a.maxOutwardFlareM === 0 ? 0.08 : isFullDebrisBarrier(a) ? DEBRIS_JERSEY_DEPTH : 0.62;
      const baseDepthB = b.maxOutwardFlareM === 0 ? 0.08 : isFullDebrisBarrier(b) ? DEBRIS_JERSEY_DEPTH : 0.62;
      const edgeDepthA = swA > 0 ? 0.50 + swA : baseDepthA;
      const edgeDepthB = swB > 0 ? 0.50 + swB : baseDepthB;
      if (swA > 0 && swB > 0) {
        const syA = a.y + 0.14;
        const syB = b.y + 0.14;
        const inA = 0.22;
        appendQuad(
          sidewalkBuf.pos, sidewalkBuf.uv, sidewalkBuf.col, sidewalkBuf.idx,
          a.x + outAx * inA, syA, a.z + outAz * inA, a.s * 0.35, 0,
          b.x + outBx * inA, syB, b.z + outBz * inA, (a.s + ds) * 0.35, 0,
          b.x + outBx * edgeDepthB, syB, b.z + outBz * edgeDepthB, (a.s + ds) * 0.35, swB * 0.35,
          a.x + outAx * edgeDepthA, syA, a.z + outAz * edgeDepthA, a.s * 0.35, swA * 0.35,
          sidewalkTint.r, sidewalkTint.g, sidewalkTint.b,
        );
        // Coping lip along the outer sidewalk edge
        const copH = 0.22;
        appendQuad(
          hardWallBuf.pos, hardWallBuf.uv, hardWallBuf.col, hardWallBuf.idx,
          a.x + outAx * (edgeDepthA - 0.18), syA + copH, a.z + outAz * (edgeDepthA - 0.18), a.s * 0.25, 0,
          b.x + outBx * (edgeDepthB - 0.18), syB + copH, b.z + outBz * (edgeDepthB - 0.18), (a.s + ds) * 0.25, 0,
          b.x + outBx * (edgeDepthB + 0.08), syB + copH, b.z + outBz * (edgeDepthB + 0.08), (a.s + ds) * 0.25, 0.18,
          a.x + outAx * (edgeDepthA + 0.08), syA + copH, a.z + outAz * (edgeDepthA + 0.08), a.s * 0.25, 0.18,
          copingTint.r, copingTint.g, copingTint.b,
        );
      }

      // Universal retaining wall or embankment skirt from deck outer edge down past terrainHeight,
      // clamped strictly against opposing road arms so walls NEVER cut into lower/adjacent roads.
      if (a.insideOpposingRoad || b.insideOpposingRoad) continue;
      const topA = swA > 0 ? a.y + 0.14 : a.y + 0.02;
      const topB = swB > 0 ? b.y + 0.14 : b.y + 0.02;
      const botY = a.isOverhangViaduct || b.isOverhangViaduct
        ? Math.max(a.skirtBottomY, b.skirtBottomY)
        : Math.min(a.skirtBottomY, b.skirtBottomY);
      const wallTopX_A = a.x + outAx * edgeDepthA;
      const wallTopZ_A = a.z + outAz * edgeDepthA;
      const wallTopX_B = b.x + outBx * edgeDepthB;
      const wallTopZ_B = b.z + outBz * edgeDepthB;

      if (a.useHardWall || b.useHardWall) {
        const rawFlareA = Math.min(2.4, Math.max(0.18, (topA - botY) * 0.06));
        const rawFlareB = Math.min(2.4, Math.max(0.18, (topB - botY) * 0.06));
        const flareA = Math.min(rawFlareA, a.maxOutwardFlareM);
        const flareB = Math.min(rawFlareB, b.maxOutwardFlareM);
        const vBotA = Math.max(0.6, (topA - botY) * 0.48);
        const vBotB = Math.max(0.6, (topB - botY) * 0.48);
        appendQuad(
          hardWallBuf.pos, hardWallBuf.uv, hardWallBuf.col, hardWallBuf.idx,
          wallTopX_A, topA, wallTopZ_A, a.s * 0.24, 0,
          wallTopX_B, topB, wallTopZ_B, (a.s + ds) * 0.24, 0,
          wallTopX_B + outBx * flareB, botY, wallTopZ_B + outBz * flareB, (a.s + ds) * 0.24, vBotB,
          wallTopX_A + outAx * flareA, botY, wallTopZ_A + outAz * flareA, a.s * 0.24, vBotA,
          retainTint.r, retainTint.g, retainTint.b,
        );
        // Inner vertical seal directly beneath front face (depth = 0) so overhangs never float.
        if (!a.isOverhangViaduct && !b.isOverhangViaduct) {
          appendQuad(
            hardWallBuf.pos, hardWallBuf.uv, hardWallBuf.col, hardWallBuf.idx,
            a.x, a.y + 0.02, a.z, a.s * 0.24, 0,
            b.x, b.y + 0.02, b.z, (a.s + ds) * 0.24, 0,
            b.x, botY, b.z, (a.s + ds) * 0.24, vBotB,
            a.x, botY, a.z, a.s * 0.24, vBotA,
            retainTint.r * 0.72, retainTint.g * 0.72, retainTint.b * 0.72,
          );
        }
      } else {
        const dropA = Math.max(0.5, topA - botY);
        const dropB = Math.max(0.5, topB - botY);
        const runOutA = Math.min(Math.min(6.5, dropA * 1.45), a.maxOutwardFlareM);
        const runOutB = Math.min(Math.min(6.5, dropB * 1.45), b.maxOutwardFlareM);
        appendQuad(
          embankBuf.pos, embankBuf.uv, embankBuf.col, embankBuf.idx,
          wallTopX_A, topA, wallTopZ_A, a.s * 0.1, 0,
          wallTopX_B, topB, wallTopZ_B, (a.s + ds) * 0.1, 0,
          wallTopX_B + outBx * runOutB, botY, wallTopZ_B + outBz * runOutB, (a.s + ds) * 0.1, 1,
          wallTopX_A + outAx * runOutA, botY, wallTopZ_A + outAz * runOutA, a.s * 0.1, 1,
          embankTint.r, embankTint.g, embankTint.b,
        );
        appendQuad(
          embankBuf.pos, embankBuf.uv, embankBuf.col, embankBuf.idx,
          a.x, a.y + 0.02, a.z, a.s * 0.1, 0,
          b.x, b.y + 0.02, b.z, (a.s + ds) * 0.1, 0,
          b.x + outBx * Math.min(0.3, b.maxOutwardFlareM), botY, b.z + outBz * Math.min(0.3, b.maxOutwardFlareM), (a.s + ds) * 0.1, 1,
          a.x + outAx * Math.min(0.3, a.maxOutwardFlareM), botY, a.z + outAz * Math.min(0.3, a.maxOutwardFlareM), a.s * 0.1, 1,
          embankTint.r * 0.72, embankTint.g * 0.72, embankTint.b * 0.72,
        );
      }

      // 3. Flush trackside sponsor banner ribbon directly behind/on top of non-debris-fence barrier rails
      // (skip on debris-fence sections so ribbons never Z-fight with the new wire panels, bolts, or windows).
      // Flip U on side > 0 so text reads strictly left-to-right when viewed from the track!
      if (a.hasBanner && b.hasBanner && !a.catchFence && !b.catchFence) {
        const bBot = a.system === 'armco2' ? 0.82 : a.system === 'armco3' ? 0.94 : 1.04;
        const bTop = bBot + 0.86;
        const bOff = a.system === 'concrete' ? 0.26 : 0.16;
        const rawU0 = a.s / 18 / bannerPanelCount;
        const rawU1 = (a.s + ds) / 18 / bannerPanelCount;
        const u0 = side > 0 ? -rawU0 : rawU0;
        const u1 = side > 0 ? -rawU1 : rawU1;
        appendQuad(
          bannerBuf.pos, bannerBuf.uv, bannerBuf.col, bannerBuf.idx,
          a.x + outAx * bOff, a.y + bBot, a.z + outAz * bOff, u0, 0,
          b.x + outBx * bOff, b.y + bBot, b.z + outBz * bOff, u1, 0,
          b.x + outBx * bOff, b.y + bTop, b.z + outBz * bOff, u1, 1,
          a.x + outAx * bOff, a.y + bTop, a.z + outAz * bOff, u0, 1,
          1, 1, 1,
        );
        bannerSides.push(side);
        bannerStations.push(a.s);
      }
    }

    // 4. Collect contiguous FIA debris barrier / catch-fence runs (wrapping seamlessly across s=0).
    const key0 = debrisKey(stations[0]);
    let splitStart = -1;
    for (let i = 1; i < n; i++) {
      if (debrisKey(stations[i]) !== key0) {
        splitStart = i;
        break;
      }
    }
    if (splitStart === -1 && key0 !== null) {
      debrisRuns.push({
        closedLoop: true,
        points: stations.map((st, idx) => toDebrisPoint(samples[idx], st, side)),
      });
    } else {
      const origin = splitStart === -1 ? 0 : splitStart;
      let currentKey: string | null = null;
      let currentPts: DebrisPolylinePoint[] = [];
      const closeOnto = (idx: number) => {
        if (!currentPts.length) return;
        const prev = currentPts[currentPts.length - 1];
        const s = samples[idx];
        const st = stations[idx];
        currentPts.push({
          x: st.x,
          y: st.y,
          z: st.z,
          outX: s.right.x * side,
          outZ: s.right.z * side,
          curvature: s.curvature,
          fullBarrier: prev.fullBarrier,
          baseY: prev.baseY + (st.y - prev.y),
          centerDepthOffset: prev.centerDepthOffset,
        });
      };
      for (let step = 0; step < n; step++) {
        const idx = (origin + step) % n;
        const st = stations[idx];
        const k = debrisKey(st);
        if (k === currentKey) {
          if (k !== null) currentPts.push(toDebrisPoint(samples[idx], st, side));
          continue;
        }
        // Close the previous run cleanly onto this station (keeping its own height & depth offset).
        if (currentKey !== null && currentPts.length > 0) {
          if (k !== null) closeOnto(idx);
          if (currentPts.length >= 2) debrisRuns.push({ points: currentPts });
        }
        currentKey = k;
        currentPts = k !== null ? [toDebrisPoint(samples[idx], st, side)] : [];
      }
      if (currentKey !== null && currentPts.length > 0) {
        if (debrisKey(stations[origin]) !== null) closeOnto(origin);
        if (currentPts.length >= 2) debrisRuns.push({ points: currentPts });
      }
    }
  }

  // Solid underside viaduct soffit beneath any elevated track span (e.g. Beau Rivage, Mirabeau, bridges)
  // so looking upward from lower roads never reveals hollow/transparent road bottoms.
  const leftStations = plan.sides[0].stations;
  const rightStations = plan.sides[1].stations;
  for (let i = 0; i < n; i++) {
    const nextI = (i + 1) % n;
    const la = leftStations[i], lb = leftStations[nextI];
    const ra = rightStations[i], rb = rightStations[nextI];
    if (la.dropM < 2.0 && ra.dropM < 2.0 && lb.dropM < 2.0 && rb.dropM < 2.0) continue;
    if (la.insideOpposingRoad || lb.insideOpposingRoad || ra.insideOpposingRoad || rb.insideOpposingRoad) continue;
    const ds = nextI === 0 ? totalLength - la.s : lb.s - la.s;
    const soffit = -0.32;
    appendQuad(
      hardWallBuf.pos, hardWallBuf.uv, hardWallBuf.col, hardWallBuf.idx,
      la.x, la.y + soffit, la.z, la.s * 0.12, 0,
      lb.x, lb.y + soffit, lb.z, (la.s + ds) * 0.12, 0,
      rb.x, rb.y + soffit, rb.z, (la.s + ds) * 0.12, 1.5,
      ra.x, ra.y + soffit, ra.z, la.s * 0.12, 1.5,
      retainTint.r * 0.68, retainTint.g * 0.68, retainTint.b * 0.68,
    );
  }

  const barrierMats: Record<BarrierSystem, THREE.Material> = {
    armco3: armcoMat,
    armco2: armcoMat,
    concrete: concreteMat,
    tecpro: tecproMat,
    tyrewall: tyreMat,
    wrap: wrapMat,
  };
  for (const sys of Object.keys(systemBuffers) as BarrierSystem[]) {
    const mesh = finalizeRibbon(systemBuffers[sys], barrierMats[sys], `Barrier · ${sys}`);
    if (mesh) group.add(mesh);
  }

  const plinthMesh = finalizeRibbon(plinthBuf, concreteMat, 'Barrier concrete plinth', false);
  if (plinthMesh) group.add(plinthMesh);

  const sidewalkMesh = finalizeRibbon(sidewalkBuf, sidewalkMat, 'Trackside sidewalk', false);
  if (sidewalkMesh) group.add(sidewalkMesh);

  const hardWallMesh = finalizeRibbon(hardWallBuf, hardWallMat, 'Retaining walls', false);
  if (hardWallMesh) group.add(hardWallMesh);

  const embankMesh = finalizeRibbon(embankBuf, embankMat, 'Runoff embankments', false);
  if (embankMesh) group.add(embankMesh);

  const debrisGroup = buildDebrisBarrierGroup(debrisRuns, { mode: 'trackside' });
  if (debrisGroup) {
    // Attach directly under `Safety barriers` so sectorDetail recognizes and distance-culls each InstancedMesh.
    while (debrisGroup.children.length > 0) group.add(debrisGroup.children[0]);
  }

  if (bannerBuf.idx.length) {
    const bannerMat = new THREE.MeshStandardMaterial({
      map: hasCanvas ? makeBannerTexture(profile.bannerPalette) : null,
      roughness: 0.78,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const bannerMesh = finalizeRibbon(bannerBuf, bannerMat, 'Trackside sponsor ribbons', false);
    if (bannerMesh) {
      bannerMesh.userData.bannerSides = bannerSides;
      bannerMesh.userData.bannerStations = bannerStations;
      group.add(bannerMesh);
    }
  }

  const steelMat = new THREE.MeshStandardMaterial({ color: 0x7b858d, roughness: 0.75, metalness: 0.55 });
  const boxGeom = new THREE.BoxGeometry(1, 1, 1);
  if (postMatrices.length) {
    const posts = new THREE.InstancedMesh(boxGeom, steelMat, postMatrices.length);
    postMatrices.forEach((m, i) => posts.setMatrixAt(i, m));
    posts.name = 'Armco steel posts';
    posts.receiveShadow = true;
    posts.computeBoundingSphere();
    group.add(posts);
  }
  if (capMatrices.length) {
    const caps = new THREE.InstancedMesh(boxGeom, new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0.0 }), capMatrices.length);
    const c = new THREE.Color();
    capMatrices.forEach((m, i) => {
      caps.setMatrixAt(i, m);
      caps.setColorAt(i, c.setHex(capColors[i]));
    });
    caps.name = 'Barrier end-caps and transitions';
    caps.receiveShadow = true;
    caps.computeBoundingSphere();
    group.add(caps);
  }
  if (tyreCapMatrices.length) {
    const tyreGeom = new THREE.CylinderGeometry(0.36, 0.36, 0.24, 8);
    const tyreCapMat = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.90, metalness: 0.0 });
    const caps = new THREE.InstancedMesh(tyreGeom, tyreCapMat, tyreCapMatrices.length * 2);
    const extra = new THREE.Object3D();
    tyreCapMatrices.forEach((m, i) => {
      caps.setMatrixAt(i * 2, m);
      extra.matrix.copy(m).multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.85));
      caps.setMatrixAt(i * 2 + 1, extra.matrix);
    });
    caps.name = 'Tyre wall rubber crowns';
    caps.receiveShadow = true;
    caps.computeBoundingSphere();
    group.add(caps);
  }
  return group;
}
