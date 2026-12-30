import * as THREE from 'three';

const LUT_SLICES = 16;
const LUT_WIDTH = LUT_SLICES * LUT_SLICES; // 256
const LUT_HEIGHT = LUT_SLICES; // 16

/** Must match the HDR pre-shaper in TrackRenderPass: s = c / (c + LUT_SHAPER_K). */
export const LUT_SHAPER_K = 0.42;

let cachedLut: THREE.DataTexture | null = null;

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function linearToSrgb(x: number): number {
  const v = clamp01(x);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

/** Stephen Hill's ACES Fitted RRT + ODT polynomial for linear sRGB input. */
function rrtAndOdtFit(v: number): number {
  const a = v * (v + 0.0245786) - 0.000090537;
  const b = v * (0.983729 * v + 0.432951) + 0.238081;
  return a / b;
}

function acesFitted(rIn: number, gIn: number, bIn: number): [number, number, number] {
  // sRGB / Rec.709 -> ACES AP1 (Hill input matrix)
  const r1 = 0.59719 * rIn + 0.35458 * gIn + 0.04823 * bIn;
  const g1 = 0.07600 * rIn + 0.90834 * gIn + 0.01566 * bIn;
  const b1 = 0.02840 * rIn + 0.13383 * gIn + 0.83777 * bIn;

  // RRT + ODT curve
  const r2 = rrtAndOdtFit(r1);
  const g2 = rrtAndOdtFit(g1);
  const b2 = rrtAndOdtFit(b1);

  // ACES AP1 -> linear sRGB / Rec.709 (Hill output matrix)
  const r3 = 1.60475 * r2 - 0.53108 * g2 - 0.07367 * b2;
  const g3 = -0.10208 * r2 + 1.10813 * g2 - 0.00605 * b2;
  const b3 = -0.00327 * r2 - 0.07276 * g2 + 1.07602 * b2;

  return [clamp01(r3), clamp01(g3), clamp01(b3)];
}

/**
 * Generates a 256×16 2D strip color LUT (16×16×16 packed = 16 KB VRAM).
 * Bakes:
 *   1. Inverse Reinhard HDR pre-shaper (maps [0, 1] -> [0, ∞) linear HDR)
 *   2. ACES Fitted RRT + ODT highlight roll-off
 *   3. Subtle motorsport broadcast color grade (clean toe, slight chroma pop,
 *      cool shadows / warm sunlit highlights)
 *   4. sRGB transfer encoding (so the composite pass finishes in 2 bilinear taps!)
 */
export function getBroadcastLut(): THREE.DataTexture {
  if (cachedLut) return cachedLut;

  const data = new Uint8Array(LUT_WIDTH * LUT_HEIGHT * 4);
  for (let bIdx = 0; bIdx < LUT_SLICES; bIdx++) {
    const sb = Math.min(0.996, bIdx / (LUT_SLICES - 1));
    const linB = (sb * LUT_SHAPER_K) / Math.max(0.0005, 1 - sb);
    for (let gIdx = 0; gIdx < LUT_SLICES; gIdx++) {
      const sg = Math.min(0.996, gIdx / (LUT_SLICES - 1));
      const linG = (sg * LUT_SHAPER_K) / Math.max(0.0005, 1 - sg);
      for (let rIdx = 0; rIdx < LUT_SLICES; rIdx++) {
        const sr = Math.min(0.996, rIdx / (LUT_SLICES - 1));
        const linR = (sr * LUT_SHAPER_K) / Math.max(0.0005, 1 - sr);

        let [r, g, b] = acesFitted(linR, linG, linB);

        // OLED motorsport grading in post-ACES linear space:
        // deep velvet black toe, selective chroma pop, and cool-shadow / warm-highlight split.
        const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
        const satNow = Math.max(r, g, b) - Math.min(r, g, b);
        const sat = 1.20 + (1 - satNow) * 0.14 - clamp01((luma - 0.82) / 0.18) * 0.18;
        r = clamp01(luma + (r - luma) * sat);
        g = clamp01(luma + (g - luma) * sat);
        b = clamp01(luma + (b - luma) * sat);

        const shadowW = clamp01(1 - luma / 0.28);
        const hiW = clamp01((luma - 0.55) / 0.45);
        r = clamp01(r + shadowW * -0.008 + hiW * 0.014);
        g = clamp01(g + shadowW * 0.001 + hiW * 0.004);
        b = clamp01(b + shadowW * 0.014 + hiW * -0.010);

        // Rich OLED black toe for inky tarmac, tyres, and carbon depth without clipping whites.
        r = clamp01(Math.pow(r, 1.09));
        g = clamp01(Math.pow(g, 1.09));
        b = clamp01(Math.pow(b, 1.09));

        const x = bIdx * LUT_SLICES + rIdx;
        const y = gIdx;
        const offset = (y * LUT_WIDTH + x) * 4;
        data[offset] = Math.round(linearToSrgb(r) * 255);
        data[offset + 1] = Math.round(linearToSrgb(g) * 255);
        data[offset + 2] = Math.round(linearToSrgb(b) * 255);
        data[offset + 3] = 255;
      }
    }
  }

  const lut = new THREE.DataTexture(data, LUT_WIDTH, LUT_HEIGHT, THREE.RGBAFormat);
  lut.minFilter = THREE.LinearFilter;
  lut.magFilter = THREE.LinearFilter;
  lut.wrapS = THREE.ClampToEdgeWrapping;
  lut.wrapT = THREE.ClampToEdgeWrapping;
  lut.generateMipmaps = false;
  lut.colorSpace = THREE.NoColorSpace;
  lut.needsUpdate = true;
  cachedLut = lut;
  return lut;
}

export function disposeBroadcastLut(): void {
  cachedLut?.dispose();
  cachedLut = null;
}

/**
 * Shared OLED display grade, solar glare and screen-space canopy scattering
 * used identically by TrackRenderPass and HighComposer's OutputPass.
 */
export const OLED_GRADE_GLSL = /* glsl */ `
  vec3 applyDisplayGrade(vec3 color, vec2 uv, vec3 sunGlare) {
    color = clamp(color, 0.0, 1.0);
    float light = dot(color, vec3(0.2126, 0.7152, 0.0722));
    // GT7-inspired daylight punch: crisp open midtones, clean shadow depth, rich sky/grass/paint vibrance.
    float curve = clamp(light + 0.42 * light * (1.0 - light) * (light - 0.38), 0.0, 1.0);
    curve = pow(curve, 1.015);
    float maxC = max(max(color.r, color.g), color.b);
    float minC = min(min(color.r, color.g), color.b);
    float vibrance = 1.30 + (1.0 - (maxC - minC)) * 0.22 - smoothstep(0.86, 1.0, light) * 0.24;
    color = vec3(curve) + (color - light) * vibrance;
    float shadows = smoothstep(0.03, 0.16, light) * (1.0 - smoothstep(0.20, 0.50, light));
    float highlights = smoothstep(0.55, 0.88, light) * (1.0 - smoothstep(0.88, 1.0, light));
    color += vec3(-0.004, 0.001, 0.008) * shadows + vec3(0.018, 0.008, -0.010) * highlights;
    // Subtle anamorphic solar glare streak when facing the sun during dry clear conditions.
    if (sunGlare.z > 0.001) {
      vec2 delta = uv - sunGlare.xy;
      float streak = exp(-abs(delta.y) * 58.0) * exp(-abs(delta.x) * 3.8);
      float halo = exp(-dot(delta * vec2(1.0, 1.6), delta * vec2(1.0, 1.6)) * 12.0);
      // Integrate the visible sky through foliage towards the projected sun.
      // HDR alpha tags distinguish clear sky (3), trees (2) and solids (1).
      // Restrict sampling to the halo. A fixed subpixel offset breaks up bands.
      float shafts = 0.0;
      float visibility = 1.0;
      float radius = length(delta*vec2(lensAspect,1.0));
      if (radius < 0.68) {
        float jitter = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        float gaps = 0.0, canopy = 0.0, weight = 0.0, direct = 0.0;
        vec2 tangent = vec2(-delta.y/lensAspect,delta.x*lensAspect);
        for (int i=0; i<16; i++) {
          float t = (float(i)+jitter)*0.0625;
          vec2 probe = sunGlare.xy + delta*t*t;
          if (any(lessThan(probe,vec2(0.0))) || any(greaterThan(probe,vec2(1.0)))) continue;
          float mask = texture2D(tDiffuse,probe).a;
          float sky = smoothstep(2.05,2.95,mask);
          float w = 1.0-0.8*t;
          gaps += sky*w;
          weight += w;
          canopy += (1.0-abs(clamp(mask,1.0,3.0)-2.0))*w;
          // Look just beside the ray for shadowing branches. Bright gaps
          // between adjacent occluders should scatter more than solid leaves.
          if (i>=4 && mod(float(i),2.0)<0.5) {
            vec2 offset = tangent*t*(mod(float(i),4.0)<1.0 ? .12 : -.12);
            float flank = texture2D(tDiffuse,probe+offset).a;
            canopy += 1.0-abs(clamp(flank,1.0,3.0)-2.0);
          }
          if (i<4) direct += sky*0.25;
        }
        float openSky = gaps/max(weight,1.0);
        float scatter = smoothstep(0.1,1.7,canopy)*openSky*openSky;
        float falloff = 1.0-smoothstep(0.06,0.68,radius);
        shafts = scatter*falloff*(0.16+0.08*direct);
        visibility = mix(1.0,0.78*direct+0.22*openSky,falloff);
      }
      color += vec3(1.0, 0.84, 0.62) * ((streak * 0.14 + halo * 0.11)*visibility + shafts) * sunGlare.z;
    }
    vec2 lens = (uv - vec2(0.5, 0.49)) * vec2(1.0, 0.94);
    color *= 1.0 - 0.055 * smoothstep(0.095, 0.48, dot(lens, lens));
    return clamp(color, 0.0, 1.0);
  }
`;
