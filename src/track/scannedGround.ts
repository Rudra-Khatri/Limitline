import { Vector3, type WebGLProgramParametersWithUniforms } from 'three';
import type { Scan } from '../graphics/realSurfaces';
import type { TerrainProfile } from './valleyTerrain';

export interface TurfOptions {
  /** Linear RGB multiplier applied to the scanned grass albedo. */
  tint: readonly [number, number, number];
  /** Parallel-to-track mowing stripe width in metres. */
  stripeWidthM?: number;
  /** Number of half-stripe cycles around the full lap (even integer for seamless start/finish wrap). */
  crossStripes?: number;
  /** Contrast strength of the directional mowing stripes (0..1). */
  stripeStrength?: number;
  /** Dry/straw balance (0 = lush green, 1 = arid desert turf). */
  dryness?: number;
}

// All grass tints calibrated 20% darker across every biome for deep, rich OLED-ready contrast.
export const DEFAULT_TURF_OPTIONS: Required<TurfOptions> = {
  tint: [0.424, 0.504, 0.576],
  stripeWidthM: 2.5,
  crossStripes: 640,
  stripeStrength: 0.92,
  dryness: 0.08,
};

const DESERT_VENUES = new Set(['buddh', 'district-08', 'district-13', 'district-15']);
const ALPINE_VENUES = new Set([
  'red-bull-ring', 'district-06', 'district-09', 'district-22',
  'district-24', 'district-26', 'district-27', 'district-30',
]);

export function seamlessCrossStripes(trackLengthM: number, targetWidthM = 6.8): number {
  const safeLen = Math.max(10, trackLengthM);
  return Math.max(2, Math.round(safeLen / (targetWidthM * 2)) * 2);
}

export function resolveTurfOptions(
  venueId?: string,
  terrainProfile?: TerrainProfile,
  mappedLandscape = false,
  trackLengthM?: number,
): Required<TurfOptions> {
  let base: Omit<Required<TurfOptions>, 'crossStripes'>;
  if ((venueId && DESERT_VENUES.has(venueId)) || terrainProfile === 'desert') {
    base = { tint: [0.440, 0.512, 0.488], stripeWidthM: 2.6, stripeStrength: 0.78, dryness: 0.16 };
  } else if ((venueId && ALPINE_VENUES.has(venueId)) || (mappedLandscape && !venueId)) {
    base = { tint: [0.368, 0.520, 0.544], stripeWidthM: 2.55, stripeStrength: 0.88, dryness: 0.08 };
  } else if (terrainProfile === 'coastal') {
    base = { tint: [0.496, 0.512, 0.576], stripeWidthM: 2.6, stripeStrength: 0.76, dryness: 0.24 };
  } else if (terrainProfile === 'moorland') {
    base = { tint: [0.400, 0.464, 0.528], stripeWidthM: 2.7, stripeStrength: 0.72, dryness: 0.20 };
  } else {
    base = { tint: [0.424, 0.504, 0.576], stripeWidthM: 2.5, stripeStrength: 0.92, dryness: 0.08 };
  }
  return {
    ...base,
    crossStripes: trackLengthM ? seamlessCrossStripes(trackLengthM) : DEFAULT_TURF_OPTIONS.crossStripes,
  };
}

/** Shared clock uniform updated once per frame in updateFoliageView (zero CPU/GC overhead). */
export const turfTime = { value: 0 };

export function setTurfTime(timeSec: number): void {
  turfTime.value = Number.isFinite(timeSec) ? timeSec % 4096 : 0;
}

// Both ARM and standalone grey roughness store roughness in green.
// Project the two tangent-space axes onto world XZ before lighting.
// Verge meshes additionally receive zero-overdraw volumetric parallax blades,
// breeze ripples, barrier/apron contact AO, and track-aligned anisotropic mowing stripes.
export function scannedGround(
  shader: WebGLProgramParametersWithUniforms,
  grass: Scan,
  other: Scan,
  kind: 'mapped' | 'valley' | 'verge',
  turf?: TurfOptions,
) {
  const hillside = kind === 'mapped';
  const verge = kind === 'verge';
  const opts: Required<TurfOptions> = {
    tint: turf?.tint ?? DEFAULT_TURF_OPTIONS.tint,
    stripeWidthM: turf?.stripeWidthM ?? DEFAULT_TURF_OPTIONS.stripeWidthM,
    crossStripes: turf?.crossStripes ?? DEFAULT_TURF_OPTIONS.crossStripes,
    stripeStrength: turf?.stripeStrength ?? DEFAULT_TURF_OPTIONS.stripeStrength,
    dryness: turf?.dryness ?? DEFAULT_TURF_OPTIONS.dryness,
  };

  shader.uniforms.uTurfTime = turfTime;
  shader.uniforms.uTurfTint = { value: new Vector3(opts.tint[0], opts.tint[1], opts.tint[2]) };
  shader.uniforms.uTurfDryness = { value: opts.dryness };
  if (verge) {
    shader.uniforms.uTurfMow = { value: new Vector3(opts.stripeWidthM, opts.crossStripes, opts.stripeStrength) };
  }

  const vertexPrefix = [
    'varying vec3 vTurfViewVec;',
    ...(hillside ? [] : ['varying vec3 vGroundSite;']),
    ...(verge ? [
      'attribute vec4 turfFrame;',
      'attribute vec2 turfDir;',
      'varying vec4 vTurfFrame;',
      'varying vec2 vTurfDir;',
    ] : []),
  ].join('\n') + '\n';

  const vertexAssign = [
    '#include <begin_vertex>',
    'vec4 turfWorldPos = modelMatrix * vec4(transformed, 1.0);',
    'vTurfViewVec = cameraPosition - turfWorldPos.xyz;',
    ...(hillside ? [] : ['vGroundSite = vec3(turfWorldPos.xz, normal.y);']),
    ...(verge ? ['vTurfFrame = turfFrame;', 'vTurfDir = turfDir;'] : []),
  ].join('\n');

  shader.vertexShader = vertexPrefix + shader.vertexShader.replace('#include <begin_vertex>', vertexAssign);

  const fragmentPrefix = [
    'uniform sampler2D turfColor, turfNormal, turfRough;',
    'uniform sampler2D soilColor, soilNormal, soilRough;',
    'uniform float uTurfTime;',
    'uniform vec3 uTurfTint;',
    'uniform float uTurfDryness;',
    'varying vec3 vTurfViewVec;',
    ...(hillside ? [] : ['uniform sampler2D groundMacro;', 'varying vec3 vGroundSite;']),
    ...(verge ? ['uniform vec3 uTurfMow;', 'varying vec4 vTurfFrame;', 'varying vec2 vTurfDir;'] : []),
    `float turfHash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }
    float turfNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(turfHash21(i), turfHash21(i + vec2(1.0, 0.0)), f.x),
        mix(turfHash21(i + vec2(0.0, 1.0)), turfHash21(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }
    float turfFbm(vec2 p) {
      return turfNoise(p) * 0.62 + turfNoise(p * 2.07 + vec2(19.3, 7.1)) * 0.38;
    }`,
  ].join('\n') + '\n';

  const hillsideBase = `
    #include <map_fragment>
    vec2 groundXZ = vSpaGround.xy;
    float field = texture2D(spaGroundDetail, groundXZ / 47.0).a;
    float macroFine = texture2D(spaGroundDetail, groundXZ / 14.0).a;
    float blendSoil = 1.0 - smoothstep(0.848, 0.883, vSlopeY + (field - 0.5) * 0.055);
    float green = smoothstep(0.07, 0.43, vSpaGround.w);
    float scanWeight = max(green, blendSoil);
    float turfEdgeRaw = green * (1.0 - blendSoil);
    diffuseColor.rgb = mix(spaSoil, diffuseColor.rgb, vSpaGround.z);
  `;

  const vergeBase = `
    vec2 groundXZ = vGroundSite.xy;
    float field = texture2D(groundMacro, groundXZ / 47.0).a;
    float macroFine = texture2D(groundMacro, groundXZ / 14.0).a;
    float blendSoil = ${kind === 'valley' ? '1.0 - smoothstep(0.848, 0.883, vGroundSite.z + (field - 0.5) * 0.055)' : 'vGroundCover.y'};
    float scanWeight = clamp(vGroundCover.x + blendSoil, 0.0, 1.0);
    float turfEdgeRaw = clamp(${kind === 'valley' ? 'vGroundCover.x * (1.0 - blendSoil)' : 'vGroundCover.x'}, 0.0, 1.0);
  `;

  const turfScale = verge ? '2.5' : '4.2';
  const soilScale = verge ? '5.0' : '12.0';
  const normalScale = verge ? '0.88' : '0.52';

  shader.fragmentShader = fragmentPrefix + shader.fragmentShader
    .replace('#include <map_fragment>', (hillside ? hillsideBase : vergeBase) + `
      float turfCamDist = length(vTurfViewVec);
      vec3 turfViewDirW = vTurfViewVec / max(turfCamDist, 0.0001);
      float nearGround = 1.0 - smoothstep(55.0, 125.0, turfCamDist);
      float macroDistBlend = smoothstep(18.0, 95.0, turfCamDist) * 0.48;
      // Pure-ALU multi-scale organic meadow noise (zero extra texture fetches, breaks all tiling grids).
      float broadFbm = turfFbm(groundXZ * 0.017 + vec2(3.7, 9.2));
      float clumpFbm = turfFbm(groundXZ * 0.088 + vec2(-11.4, 5.8));
      float tuftDetail = turfNoise(groundXZ * 0.38 + vec2(7.3, -4.1));
      // Domain-warp & rotate the secondary macro sample so straights never show a repeating lawn tile.
      vec2 turfUV = groundXZ / ${turfScale};
      vec2 turfUV2 = (vec2(groundXZ.x * 0.7986 - groundXZ.y * 0.6018, groundXZ.x * 0.6018 + groundXZ.y * 0.7986) + vec2(broadFbm, clumpFbm) * 2.6) / 9.4;
      vec2 soilUV = groundXZ / ${soilScale};
      // Derivatives must be evaluated before any distance or mask branch.
      vec2 tx = dFdx(turfUV), ty = dFdy(turfUV);
      vec2 tx2 = dFdx(turfUV2), ty2 = dFdy(turfUV2);
      vec2 sx = dFdx(soilUV), sy = dFdy(soilUV);
      ${verge ? `
      float mowWobble = (clumpFbm - 0.5) * 0.20 + (broadFbm - 0.5) * 0.16;
      float laneCoord = (vTurfFrame.x + mowWobble * 1.4) / max(uTurfMow.x, 1.0);
      float laneAA = clamp(fwidth(laneCoord) * 1.35, 0.04, 0.48);
      ` : ''}

      vec3 turfAlbedo = vec3(0.0);
      vec3 groundAlbedo = diffuseColor.rgb;
      vec2 groundSlope = vec2(0.0);
      float groundRough = 0.86;
      float turfMask = 0.0;
      float turfTipH = 0.5;
      float windWave = 0.5;
      float mowSignal = 0.0;
      float mowSheenBoost = 0.5;
      float stripeAmp = 0.0;

      if (turfEdgeRaw > 0.002) {
        vec3 baseTex = textureGrad(turfColor, turfUV, tx, ty).rgb;
        float h0 = smoothstep(0.10, 0.30, dot(baseTex, vec3(0.2126, 0.7152, 0.0722)));
        vec3 bladeColor = baseTex;
        turfTipH = h0;

        // Cheap dual-wave rolling wind shimmer driven by a single frame uniform.
        float windGust = 0.5 + 0.5 * sin(dot(groundXZ, vec2(0.31, 0.24)) - uTurfTime * 1.85 + broadFbm * 5.2);
        float windRipple = 0.5 + 0.5 * sin(dot(groundXZ, vec2(-0.18, 0.43)) - uTurfTime * 2.6 + clumpFbm * 3.8);
        windWave = windGust * 0.65 + windRipple * 0.35;

        if (nearGround > 0.0) {
          // Grazing-angle 2-layer height parallax (~5.2 cm real mown turf depth, zero extra geometry).
          float grazing = clamp(length(turfViewDirW.xz) / max(abs(turfViewDirW.y), 0.24), 0.0, 2.8);
          vec2 pDir = normalize(turfViewDirW.xz + vec2(0.00001)) * (grazing * ${verge ? '0.0076' : '0.0046'} * nearGround);
          vec2 windShift = vec2(0.0030, 0.0022) * (windWave - 0.5) * nearGround;
          vec3 tipTex = textureGrad(turfColor, turfUV - pDir * (1.0 - h0 * 0.5) + windShift, tx, ty).rgb;
          float h1 = smoothstep(0.10, 0.30, dot(tipTex, vec3(0.2126, 0.7152, 0.0722)));
          float tipCover = smoothstep(0.16, 0.78, h1);
          vec3 rootShaded = baseTex * mix(0.60, 0.92, h0);
          vec3 tipLit = tipTex * mix(0.92, 1.24, h1);
          vec3 layered = mix(rootShaded, tipLit, tipCover * 0.72);
          // Deep root self-shadowing between blades gives plush 3D thickness without alpha cutout shimmer.
          float rootAo = mix(0.62, 1.08, max(h0 * 0.42, h1 * 0.94));
          bladeColor = mix(baseTex, layered * rootAo, nearGround);
          turfTipH = mix(h0, h1, tipCover * 0.72 * nearGround);

          vec2 tNrm = textureGrad(turfNormal, turfUV, tx, ty).rg * 2.0 - 1.0;
          groundSlope = tNrm * ${normalScale};
          groundRough = textureGrad(turfRough, turfUV, tx, ty).g;
        }

        if (macroDistBlend > 0.005) {
          vec3 macroTex = textureGrad(turfColor, turfUV2, tx2, ty2).rgb;
          bladeColor = mix(bladeColor, macroTex, macroDistBlend);
        }

        // Rich multi-scale organic meadow variation: deep damp emerald hollows, bright sunlit clover
        // clumps, warm dry golden-olive patches, and subtle brown earth hints (zero flat lawn look).
        float fieldBlend = broadFbm * 0.58 + field * 0.42;
        float dryPatch = smoothstep(0.36, 0.80, broadFbm * 0.55 + clumpFbm * 0.35 + uTurfDryness * 0.42);
        float cloverPatch = smoothstep(0.56, 0.84, clumpFbm * 0.72 + tuftDetail * 0.28) * (1.0 - dryPatch * 0.65);
        float dampHollow = smoothstep(0.18, 0.52, 1.0 - fieldBlend);
        float microStraw = smoothstep(0.58, 0.92, tuftDetail) * (0.45 + 0.55 * nearGround);
        vec3 organicTint = mix(vec3(0.76, 0.92, 0.72), vec3(1.26, 1.08, 0.66), dryPatch);
        organicTint = mix(organicTint, vec3(1.10, 1.20, 0.78), cloverPatch * 0.55);
        organicTint = mix(organicTint, vec3(0.70, 0.82, 0.66), dampHollow * 0.35);
        organicTint = mix(organicTint, vec3(1.22, 1.00, 0.64), microStraw * 0.28 * (0.5 + 0.5 * dryPatch));
        float clumpShade = 0.76 + 0.30 * fieldBlend + 0.16 * (clumpFbm - 0.5) + 0.12 * (tuftDetail - 0.5) * nearGround;
        turfAlbedo = bladeColor * uTurfTint * organicTint * clumpShade;
        // Subtle rolling breeze highlight modulation across blade tips.
        turfAlbedo *= 1.0 + (windWave - 0.5) * (0.048 + 0.048 * turfTipH) * (0.35 + 0.65 * nearGround);

        ${verge ? `
        // Sweeping contour-aligned mowing bands (no plaid checkerboard) with view & sun blade anisotropy.
        float mowWave = sin(laneCoord * 3.14159265);
        float mowDir = smoothstep(-laneAA, laneAA, mowWave) * 2.0 - 1.0;
        float mowSeam = (1.0 - smoothstep(0.0, 0.14 + laneAA, abs(mowWave))) * smoothstep(0.22, 0.85, turfEdgeRaw);
        vec2 trackFwd = normalize(vTurfDir + vec2(0.00001));
        vec2 bladeLean = trackFwd * mowDir;
        float viewAlong = dot(bladeLean, normalize(turfViewDirW.xz + vec2(0.00001)));
        float sunAlong = dot(bladeLean, normalize(uSunDir.xz + vec2(0.00001)));
        float stripeAniso = 0.55 * viewAlong + 0.45 * sunAlong;
        mowSignal = clamp(mowDir * 0.46 + stripeAniso * 0.68, -1.0, 1.0);
        mowSheenBoost = 0.5 + 0.5 * mowSignal;
        float mowReach = 1.0 - smoothstep(14.0, 30.0, vTurfFrame.x);
        float mowPatch = 0.68 + 0.32 * broadFbm;
        stripeAmp = uTurfMow.z * 0.56 * mowReach * mowPatch * smoothstep(0.14, 0.62, turfEdgeRaw) * (1.0 - smoothstep(160.0, 440.0, turfCamDist));
        vec3 mowTint = mix(vec3(0.84, 0.88, 0.79), vec3(1.14, 1.12, 0.94), mowSheenBoost);
        turfAlbedo *= mix(vec3(1.0), mowTint, stripeAmp);
        // Subtle darker mower-deck overlap line between adjacent curved bands.
        turfAlbedo *= 1.0 - 0.085 * mowSeam * stripeAmp;

        // Gentle normal lean along mowing lanes + breeze gusts so direct sun sculpts bands naturally.
        if (nearGround > 0.0) {
          groundSlope += bladeLean * (0.12 * stripeAmp) + vec2(0.075, 0.055) * (windWave - 0.5);
        }

        // Irregular sun-baked/worn turf & off-line corner tyre-scuff near edge and barrier base.
        float scuffBand = smoothstep(0.30, 0.92, turfEdgeRaw) * (1.0 - smoothstep(0.12, 0.48, vTurfFrame.z));
        float scuffNoise = smoothstep(0.36, 0.78, clumpFbm * 0.58 + tuftDetail * 0.42);
        float edgeWear = (1.0 - smoothstep(0.0, 1.15, vTurfFrame.x)) * smoothstep(0.46, 0.86, clumpFbm * 0.6 + tuftDetail * 0.4);
        float scuff = clamp(vTurfFrame.w * scuffBand * scuffNoise * 0.36 + edgeWear * 0.28, 0.0, 0.60);
        turfAlbedo = mix(turfAlbedo, vec3(0.195, 0.165, 0.088), scuff);
        float barrierSand = smoothstep(0.74, 1.0, vTurfFrame.z) * smoothstep(0.40, 0.80, clumpFbm * 0.60 + broadFbm * 0.40);
        turfAlbedo = mix(turfAlbedo, vec3(0.14, 0.115, 0.075), barrierSand * 0.42);

        // Grounding contact AO beneath the outer Armco/tyre barrier.
        turfAlbedo *= mix(1.0, 0.56, smoothstep(0.78, 1.0, vTurfFrame.z));

        // Organic sandy/dusty soil lip and feathered tufted break right beside the white line / kerb.
        float edgeWindow = smoothstep(0.01, 0.18, turfEdgeRaw) * (1.0 - smoothstep(0.70, 0.94, turfEdgeRaw));
        float tuftBreak = ((h0 - 0.5) * 0.52 + (tuftDetail - 0.5) * 0.48 + (clumpFbm - 0.5) * 0.34) * edgeWindow;
        turfMask = smoothstep(0.06, 0.88, turfEdgeRaw + tuftBreak);
        float soilCrease = smoothstep(0.0, 0.26, turfEdgeRaw) * (1.0 - smoothstep(0.24, 0.72, turfEdgeRaw));
        float soilPatch = soilCrease * (0.26 + 0.32 * (1.0 - h0) + 0.26 * (1.0 - tuftDetail));
        turfAlbedo = mix(turfAlbedo, vec3(0.155, 0.128, 0.076), clamp(soilPatch, 0.0, 0.72));
        turfAlbedo *= mix(0.74, 1.0, smoothstep(0.0, 0.26, turfMask));
        ` : `
        turfMask = turfEdgeRaw;
        `}
      }

      if (blendSoil > 0.004) {
        // Warm and ground scanned gravel albedo so it meets dark turf without a harsh white-grey cliff.
        vec3 soilAlbedo = textureGrad(soilColor, soilUV, sx, sy).rgb * ${verge ? 'vec3(0.76, 0.72, 0.64)' : 'vec3(0.92, 0.90, 0.86)'};
        ${verge ? `
        float soilMix = 1.0 - turfMask;
        if (turfEdgeRaw > 0.002 && blendSoil < 0.996) {
          // Height-based pebble/tuft intersection: bright stones peek between blades; grass clumps creep onto gravel.
          float soilH = smoothstep(0.08, 0.24, dot(soilAlbedo, vec3(0.2126, 0.7152, 0.0722)));
          float edgeSpan = smoothstep(0.02, 0.22, turfEdgeRaw) * (1.0 - smoothstep(0.78, 0.96, turfEdgeRaw));
          float mixBias = ((turfTipH - soilH) * 0.48 + (macroFine - 0.5) * 0.42 + (field - 0.5) * 0.30) * edgeSpan;
          float organicTurf = smoothstep(0.10, 0.88, turfEdgeRaw / max(turfEdgeRaw + blendSoil, 0.001) + mixBias);
          soilMix = 1.0 - organicTurf;
          // Recessed contact shadow on the gravel edge directly beside thicker grass clumps.
          float rimShadow = organicTurf * (1.0 - organicTurf) * 4.0 * edgeSpan;
          soilAlbedo *= 1.0 - 0.22 * rimShadow;
          turfMask = organicTurf;
        }
        groundAlbedo = mix(turfAlbedo, soilAlbedo, soilMix);
        ` : `
        float soilMix = blendSoil;
        groundAlbedo = mix(turfAlbedo, soilAlbedo, blendSoil);
        `}
        if (nearGround > 0.0) {
          vec2 sNrm = (textureGrad(soilNormal, soilUV, sx, sy).rg * 2.0 - 1.0) * 0.32;
          float sRough = textureGrad(soilRough, soilUV, sx, sy).g;
          groundSlope = mix(groundSlope, sNrm, soilMix);
          groundRough = mix(groundRough, sRough, soilMix);
        }
      } else {
        groundAlbedo = turfAlbedo;
      }
      turfMask *= clamp(scanWeight, 0.0, 1.0);
    `)
    .replace('#include <color_fragment>', `
      #include <color_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, groundAlbedo, scanWeight);
    `)
    .replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      normal = normalize(normal + mat3(viewMatrix) * vec3(groundSlope.x, 0.0, groundSlope.y) * nearGround * scanWeight);
    `)
    .replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      float targetRough = mix(clamp(groundRough, 0.50, 0.96), 0.78, (1.0 - nearGround) * 0.65);
      ${verge ? 'targetRough = clamp(targetRough - mowSignal * 0.09 * stripeAmp - (windWave - 0.5) * 0.04, 0.44, 0.96);' : ''}
      roughnessFactor = mix(roughnessFactor, mix(max(groundRough, 0.62), targetRough, turfMask), scanWeight * (0.35 + 0.65 * nearGround));
    `)
    .replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      if (turfMask > 0.001) {
        float turfSunUp = clamp(uSunDir.y * 4.0, 0.0, 1.0);
        float turfLit = smoothstep(0.0, 0.08, dot(reflectedLight.directDiffuse, vec3(0.3333)));
        float turfBack = clamp(dot(-turfViewDirW, uSunDir), 0.0, 1.0);
        float turfSss = turfBack * turfBack * turfBack * (0.35 + 0.65 * turfTipH) * turfSunUp * turfLit;
        float turfNdotV = clamp(dot(normal, geometryViewDir), 0.0, 1.0);
        float turfOmv = 1.0 - turfNdotV;
        float turfFresnel = turfOmv * turfOmv * turfOmv;
        // Translucent warm-emerald blade scatter when low sun passes through grass tips.
        reflectedLight.directDiffuse += turfAlbedo * vec3(1.55, 1.72, 0.65) * turfSss * (0.24 + 0.20 * mowSheenBoost) * turfMask;
        // Soft grazing cuticle/microfiber sheen across mown blade tops.
        float turfSheen = turfFresnel * (0.042 + 0.052 * mowSheenBoost + 0.024 * windWave) * (0.35 + 0.65 * turfSunUp) * (0.45 + 0.55 * turfTipH);
        reflectedLight.indirectSpecular += mix(vec3(0.45, 0.56, 0.36), vec3(0.76, 0.80, 0.58), turfSunUp * 0.6) * turfSheen * turfMask;
      }
    `);

  for (const [name, scan] of [['turf', grass], ['soil', other]] as const) {
    shader.uniforms[name + 'Color'] = { value: scan.map };
    shader.uniforms[name + 'Normal'] = { value: scan.normalMap };
    shader.uniforms[name + 'Rough'] = { value: scan.roughnessMap };
  }
}
