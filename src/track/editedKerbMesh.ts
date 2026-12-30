import * as THREE from 'three';
import { clipSurface } from './clipSurface';
import { KERB_PAINT, kerbRib, kerbSpacing, kerbRamp, kerbLift, kerbWidthAt } from './kerbs';
import { TRACK_SURFACE_LIFTS, type TrackSpline } from './trackSpline';

export interface KerbThemeColors {
  primary: number;
  secondary: number;
}

/**
 * Generates watertight, solid 3D beveled kerb geometry flush with the tarmac edge
 * for both authored studio kerb zones (with custom width/profile/paint/stripe) and
 * pre-built/auto-generated circuit kerb zones.
 *
 * Cross-section (left-to-right on a right-side kerb):
 *   P0: inner skirt tucked under tarmac edge (zero gap / zero floating lip)
 *   P1: inner bevel edge rising cleanly from tarmac
 *   P2: crowned center ridge with subtle ribbed texture height
 *   P3: outer shoulder bevel descending toward the verge
 *   P4: outer skirt tucked down into runoff/verge
 * Plus smooth longitudinal entry/exit ramps and closed end-caps.
 */
export function appendEditedKerbs(
  track: TrackSpline,
  positions: number[],
  indices: number[],
  colors: number[],
  theme?: KerbThemeColors,
  uvs?: number[],
): void {
  const paint = new THREE.Color();
  const baseAsphalt = TRACK_SURFACE_LIFTS.asphalt;
  const skirtInnerY = baseAsphalt - 0.015;
  const skirtOuterY = TRACK_SURFACE_LIFTS.runoff - 0.022;
  const primaryDefault = theme?.primary ?? KERB_PAINT.red;
  const secondaryDefault = theme?.secondary ?? 0xf3f3ee;
  const cols = 5;

  const pushProfileRow = (
    sample: ReturnType<TrackSpline['getInterpolatedAtS']>,
    side: -1 | 1,
    width: number,
    profile: 'flat' | 'bevel' | 'raised',
    ramp: number,
    baseColor: THREE.Color,
    latShift: number,
    heightScale: number,
    rib = 0,
    vCoord = 0,
  ) => {
    const hw = sample.sample.halfWidth;
    const h = (across: number) => baseAsphalt + kerbLift(profile, across) * ramp * heightScale;
    const raw: { d: number; u: number; yLift: number; ao: number }[] = [
      // P0: inner foot tucked strictly beneath tarmac edge (dark contact crease)
      { d: latShift - 0.025, u: 0.0, yLift: skirtInnerY, ao: 0.62 },
      // P1: inner bevel lip flush with edge
      {
        d: latShift + width * .2,
        u: 0.2,
        yLift: h(.2) + rib * ramp * heightScale * .86,
        ao: 0.92,
      },
      // P2: beveled crown midpoint (sunlit ridge)
      {
        d: latShift + width * 0.5,
        u: 0.5,
        yLift: h(0.5) + rib * ramp * heightScale,
        ao: 1.04,
      },
      // P3: outer shoulder bevel
      {
        d: latShift + width * .78,
        u: 0.78,
        yLift: h(.78) + rib * ramp * heightScale * .82,
        ao: 0.86,
      },
      // P4: outer skirt tucked down into runoff/verge
      { d: latShift + width + 0.055, u: 1.0, yLift: skirtOuterY, ao: 0.64 },
    ];
    // Keep column order strictly left -> right so normals face +Y upward on both sides.
    const ordered = side > 0 ? raw : raw.slice().reverse();
    const bankSin = Math.sin(sample.sample.bankingRad);
    for (const pt of ordered) {
      const offset = side * (hw + pt.d);
      const bank = THREE.MathUtils.clamp(offset, -hw - 2, hw + 2) * bankSin;
      positions.push(
        sample.pos.x + sample.right.x * offset,
        sample.pos.y + bank + pt.yLift,
        sample.pos.z + sample.right.z * offset,
      );
      colors.push(baseColor.r * pt.ao, baseColor.g * pt.ao, baseColor.b * pt.ao);
      if (uvs) uvs.push(pt.u, vCoord);
    }
  };

  // Close the kerb end at startS or endS by stitching the profile down to the tarmac base plane.
  const pushEndCap = (
    sample: ReturnType<TrackSpline['getInterpolatedAtS']>,
    side: -1 | 1,
    width: number,
    profile: 'flat' | 'bevel' | 'raised',
    ramp: number,
    baseColor: THREE.Color,
    isStart: boolean,
    latShift: number,
    heightScale: number,
  ) => {
    const startIdx = positions.length / 3;
    const hw = sample.sample.halfWidth;
    const bankSin = Math.sin(sample.sample.bankingRad);
    const h = (across: number) => baseAsphalt + kerbLift(profile, across) * ramp * heightScale;
    const pts: [number, number][] = [
      [latShift - 0.025, skirtInnerY],
      [latShift + width * .2, h(.2)],
      [latShift + width * 0.5, h(0.5)],
      [latShift + width * .78, h(.78)],
      [latShift + width + 0.055, skirtOuterY],
    ];
    for (const [d, topY] of pts) {
      const offset = side * (hw + d);
      const bank = THREE.MathUtils.clamp(offset, -hw - 2, hw + 2) * bankSin;
      const x = sample.pos.x + sample.right.x * offset;
      const z = sample.pos.z + sample.right.z * offset;
      const base = sample.pos.y + bank;
      positions.push(x, base + skirtOuterY, z);
      colors.push(baseColor.r * 0.64, baseColor.g * 0.64, baseColor.b * 0.64);
      if (uvs) uvs.push(0.5, 0);
      positions.push(x, base + topY, z);
      colors.push(baseColor.r * 0.88, baseColor.g * 0.88, baseColor.b * 0.88);
      if (uvs) uvs.push(0.5, 0.2);
    }
    const flip = (side > 0) !== isStart;
    for (let k = 0; k < cols - 1; k++) {
      const a = startIdx + k * 2;
      if (flip) indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
      else indices.push(a, a + 3, a + 1, a, a + 2, a + 3);
    }
  };

  for (const zone of track.kerbZones) {
    const zoneLength = zone.endS - zone.startS;
    if (zoneLength < 0.25) continue;
    const side: -1 | 1 = zone.side === 'left' ? -1 : 1;
    const profile = zone.profile ?? 'bevel';
    const stripe = Math.max(0.5, zone.stripe ?? 2.2);
    const latShift = zone.offset ?? 0;
    const heightScale = THREE.MathUtils.clamp(zone.heightScale ?? 1, 0.2, 2.5);
    const primaryHex = zone.paint ? KERB_PAINT[zone.paint] : primaryDefault;
    const secondaryHex = zone.paint === 'white' ? KERB_PAINT.white : secondaryDefault;

    let cappedStart = false;
    let lastValidEndSample: ReturnType<TrackSpline['getInterpolatedAtS']> | undefined;
    let lastValidEndRamp = 0;
    let lastValidEndWidth = 0;
    let lastValidColor = new THREE.Color(primaryHex);

    for (let s = zone.startS, stripeIndex = 0; s < zone.endS - 0.0001; s += stripe, stripeIndex++) {
      paint.setHex(stripeIndex % 2 ? secondaryHex : primaryHex);
      const end = Math.min(zone.endS, s + stripe);
      const count = Math.max(1, Math.ceil((end - s) / (profile === 'flat' ? 0.8 : kerbSpacing(zone) / 6)));
      let wasOpen = true;
      let prevRowStart = -1;
      for (let i = 0; i <= count; i++) {
        const curS = s + (end - s) * i / count;
        const sample = track.getInterpolatedAtS(curS);
        const open = track.pitKerbGap(curS, side);
        if (open && lastValidEndSample) {
          pushEndCap(lastValidEndSample, side, lastValidEndWidth, profile, lastValidEndRamp, lastValidColor, false, latShift, heightScale);
          lastValidEndSample = undefined;
          cappedStart = false;
        }
        const distStart = curS - zone.startS;

        const progress = THREE.MathUtils.clamp(distStart / zoneLength, 0, 1);
        const width = zone.width === undefined ? track.kerbWidth : kerbWidthAt(zone, progress);
        const ramp = kerbRamp(zone, curS);
        const rowStart = positions.length / 3;
        pushProfileRow(sample, side, width, profile, ramp, paint, latShift, heightScale, kerbRib(zone,curS,0.5), curS / Math.max(0.5, kerbSpacing(zone)));

        if (!open) {
          if (!cappedStart) {
            pushEndCap(sample, side, width, profile, ramp, paint, true, latShift, heightScale);
            cappedStart = true;
          }
          lastValidEndSample = sample;
          lastValidEndRamp = ramp;
          lastValidEndWidth = width;
          lastValidColor.copy(paint);
        }

        const bridge = open || wasOpen;
        wasOpen = open;
        if (i && !bridge && prevRowStart >= 0) {
          for (let col = 0; col < cols - 1; col++) {
            const a = prevRowStart + col;
            const b = rowStart + col;
            indices.push(a, b + 1, b, a, a + 1, b + 1);
          }
        }
        prevRowStart = rowStart;
      }
    }
    if (lastValidEndSample) {
      pushEndCap(lastValidEndSample, side, lastValidEndWidth, profile, lastValidEndRamp, lastValidColor, false, latShift, heightScale);
    }
  }
}

export function editedKerbGeometry(track: TrackSpline, theme?: KerbThemeColors): THREE.BufferGeometry {
  const positions: number[] = [], indices: number[] = [], colors: number[] = [], uvs: number[] = [];
  appendEditedKerbs(track, positions, indices, colors, theme, uvs);
  const visible = clipSurface(positions, indices, (x,z) => track.getPitPavementEdge(x,z), [{values: colors, size: 3}, {values: uvs, size: 2}]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(visible);
  geometry.computeVertexNormals();
  return geometry;
}

let cachedKerbMaps: { map: THREE.DataTexture; bumpMap: THREE.DataTexture } | null = null;

/**
 * Pure DataTexture (zero DOM/network cost) supplying transverse sawtooth corrugation
 * ribs, weathered painted concrete grain, rubber scuffing, and dark edge seams on kerbs.
 */
export function getKerbSurfaceMaps(): { map: THREE.DataTexture; bumpMap: THREE.DataTexture } {
  if (cachedKerbMaps) return cachedKerbMaps;
  const w = 128, h = 256;
  const albedo = new Uint8Array(w * h * 4);
  const bump = new Uint8Array(w * h * 4);
  let seed = 41897;
  const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);

  for (let y = 0; y < h; y++) {
    const v = y / h;
    // 6 crisp transverse corrugation ribs per tile cycle.
    const ribPhase = (v * 6) % 1;
    const rib = Math.pow(Math.sin(ribPhase * Math.PI), 0.72);
    const grooveShadow = 0.80 + 0.20 * rib;
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      const grain = (rnd() - 0.5) * 0.14;
      // Tyre rubber scuff marks hugging the inner-to-mid kerb crown.
      const scuffBand = Math.exp(-Math.pow((u - 0.36) / 0.18, 2));
      const streak = Math.sin(v * Math.PI * 10 + u * 5.2) * 0.5 + 0.5;
      const scuff = scuffBand * (0.04 + 0.10 * streak * (0.4 + 0.6 * rnd()));
      // Subtle painted edge grime on inner tarmac lip & outer grass seam.
      const innerSeam = 1 - 0.24 * Math.exp(-u / 0.09);
      const outerSeam = 1 - 0.22 * Math.exp(-(1 - u) / 0.10);
      const shade = Math.max(0.50, Math.min(1.0, (grooveShadow + grain - scuff) * innerSeam * outerSeam));
      const px = Math.round(shade * 255);
      const idx = (y * w + x) * 4;
      albedo[idx] = px;
      albedo[idx + 1] = Math.round(shade * 252);
      albedo[idx + 2] = Math.round(shade * 246);
      albedo[idx + 3] = 255;

      const edgeMask = Math.min(1, u / 0.12, (1 - u) / 0.12);
      const height = Math.max(0, Math.min(255, Math.round((0.18 + 0.72 * rib * edgeMask + (rnd() - 0.5) * 0.08) * 255)));
      bump[idx] = bump[idx + 1] = bump[idx + 2] = height;
      bump[idx + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(albedo, w, h, THREE.RGBAFormat);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const bumpMap = new THREE.DataTexture(bump, w, h, THREE.RGBAFormat);
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.generateMipmaps = true;
  bumpMap.minFilter = THREE.LinearMipmapLinearFilter;
  bumpMap.magFilter = THREE.LinearFilter;
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.needsUpdate = true;

  cachedKerbMaps = { map, bumpMap };
  return cachedKerbMaps;
}

// Gravel follows tapered kerbs continuously and is clipped before the pit
// surface. Sampling in metres keeps the aggregate at the same world scale.
export function buildKerbGravel(track: TrackSpline, scan?: import('../graphics/realSurfaces').Scan) {
  const pos:number[] = [], uv:number[] = [], indices:number[] = [], colors:number[] = [];
  for (const zone of track.kerbZones) {
    if (!zone.gravelWidth) continue;
    const side = zone.side === 'left' ? -1 : 1;
    const steps = Math.max(1,Math.ceil((zone.endS-zone.startS)/0.65));
    let previousOpen = true;
    for (let i=0; i<=steps; i++) {
      const t = i/steps;
      const s = zone.startS+(zone.endS-zone.startS)*t;
      const open = track.pitKerbGap(s, side);
      const {pos:center,right,sample} = track.getInterpolatedAtS(s);
      const width = zone.width === undefined ? track.kerbWidth : kerbWidthAt(zone,t);
      const inner = sample.halfWidth+(zone.offset ?? 0)+width;
      const outer = Math.min(inner+zone.gravelWidth, (side < 0 ? -sample.leftBarrier : sample.rightBarrier)-0.12);
      for (let j=0; j<=4; j++) {
        const d = side * (inner + Math.max(0,outer-inner)*j/4);
        const x = center.x+right.x*d, z = center.z+right.z*d;
        const noise = Math.sin(x*3.2+z*7.45)*Math.cos(x*8.9-z*4.2);
        pos.push(x,center.y+Math.sin(sample.bankingRad)*side*Math.min(Math.abs(d),sample.halfWidth+2)+0.014+noise*0.005,z);
        uv.push(x*0.45,z*0.45);
        const tone = (j===0 || j===4 ? 0.72 : 1) + noise*0.14;
        colors.push(tone,tone*0.94,tone*0.83);
        const k = pos.length/3-1;
        if (i && j && !open && !previousOpen) indices.push(k-6,k-5,k,k-6,k,k-1);
      }
      previousOpen = open;
    }
  }
  if (!indices.length) return;
  const visible = clipSurface(pos,indices,(x,z)=>track.getPitPavementEdge(x,z),[{values:colors,size:3},{values:uv,size:2}]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setIndex(visible);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
    ...scan, vertexColors:true, side:THREE.DoubleSide, color:scan ? 0xffffff : 0xb7a98c, roughness:0.98,
  }));
  mesh.name = 'Kerb gravel strips';
  mesh.receiveShadow = true;
  return mesh;
}
