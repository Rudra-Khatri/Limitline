import { Color, Vector3, type MeshStandardMaterial, type Scene, type WebGLRenderer } from 'three';
import { aerialPerspective } from './atmosphere';
import { extendSurface } from './specularAntialiasing';

export type PaintFinish = 'metallic' | 'matte' | 'chrome';

export const PAINT_FINISHES: readonly { id: PaintFinish; label: string }[] = [
  { id: 'metallic', label: 'Metallic' },
  { id: 'matte', label: 'Matte' },
  { id: 'chrome', label: 'Chrome' },
] as const;

interface PaintParams {
  metalness: number;
  roughness: number;
  envMapIntensity: number;
  coat: number;
  coatRough: number;
  flake: number;
  mode: number;
}

// Keep top-level Three material fields aligned with the automotive finish contract;
// the shader splits these into a deep pigmented basecoat + sharp optical clearcoat.
const FINISH_PARAMS: Record<PaintFinish, PaintParams> = {
  metallic: { metalness: 0.72, roughness: 0.14, envMapIntensity: 0.94, coat: 0.84, coatRough: 0.095, flake: 0.48, mode: 0 },
  matte: { metalness: 0.16, roughness: 0.62, envMapIntensity: 1.0, coat: 0.0, coatRough: 0.42, flake: 0.0, mode: 1 },
  chrome: { metalness: 1.0, roughness: 0.14, envMapIntensity: 1.16, coat: 1.0, coatRough: 0.067, flake: 0.0, mode: 2 },
};

// Shared across all bodywork materials so reflections always track the active studio/sky rig.
export const paintLighting = {
  uCoatSunDir: { value: aerialPerspective.uSunDir.value.clone() },
  uCoatSunColor: { value: new Color(1.0, 0.96, 0.90) },
  uCoatFillDir: { value: new Vector3(-0.4, 0.63, 0.67).normalize() },
  uCoatFillColor: { value: new Color(0.80, 0.90, 1.0) },
  uCoatIntensity: { value: 1.0 },
  uCoatFillIntensity: { value: 0.25 },
  uCoatEnvGain: { value: 1.0 },
  uCoatSunGated: { value: 1.0 },
};

export interface PaintLightingState {
  keyDir: Vector3;
  keyColor: Color | number;
  keyIntensity: number;
  fillDir: Vector3;
  fillColor: Color | number;
  fillIntensity: number;
  envGain: number;
  sunGated: boolean;
}

export function getPaintLighting(): PaintLightingState {
  return {
    keyDir: paintLighting.uCoatSunDir.value.clone(),
    keyColor: paintLighting.uCoatSunColor.value.clone(),
    keyIntensity: paintLighting.uCoatIntensity.value,
    fillDir: paintLighting.uCoatFillDir.value.clone(),
    fillColor: paintLighting.uCoatFillColor.value.clone(),
    fillIntensity: paintLighting.uCoatFillIntensity.value,
    envGain: paintLighting.uCoatEnvGain.value,
    sunGated: paintLighting.uCoatSunGated.value > 0.5,
  };
}

export function setPaintLighting(state: PaintLightingState): void {
  paintLighting.uCoatSunDir.value.copy(state.keyDir).normalize();
  if (state.keyColor instanceof Color) paintLighting.uCoatSunColor.value.copy(state.keyColor);
  else paintLighting.uCoatSunColor.value.setHex(state.keyColor);
  paintLighting.uCoatIntensity.value = state.keyIntensity;
  paintLighting.uCoatFillDir.value.copy(state.fillDir).normalize();
  if (state.fillColor instanceof Color) paintLighting.uCoatFillColor.value.copy(state.fillColor);
  else paintLighting.uCoatFillColor.value.setHex(state.fillColor);
  paintLighting.uCoatFillIntensity.value = state.fillIntensity;
  paintLighting.uCoatEnvGain.value = state.envGain;
  paintLighting.uCoatSunGated.value = state.sunGated ? 1 : 0;
}

interface CoatUniforms {
  uCoatStrength: { value: number };
  uCoatRough: { value: number };
  uFlakeStrength: { value: number };
  uPaintMode: { value: number };
}

const coatUniformsMap = new WeakMap<MeshStandardMaterial, CoatUniforms>();

// Three uses scene.environmentIntensity for implicit environment maps.
// Bind the current scene's PMREM explicitly to retain the paint's own gain.
function bindPaintSky(this: MeshStandardMaterial, _renderer: WebGLRenderer, scene: Scene) {
  this.envMap = scene.environment;
}

function getCoatUniforms(material: MeshStandardMaterial): CoatUniforms {
  let u = coatUniformsMap.get(material);
  if (!u) {
    u = {
      uCoatStrength: { value: FINISH_PARAMS.metallic.coat },
      uCoatRough: { value: FINISH_PARAMS.metallic.coatRough },
      uFlakeStrength: { value: FINISH_PARAMS.metallic.flake },
      uPaintMode: { value: FINISH_PARAMS.metallic.mode },
    };
    coatUniformsMap.set(material, u);
  }
  return u;
}

export function setMaterialPaintFinish(material: MeshStandardMaterial, finish: PaintFinish = 'metallic'): void {
  const params = FINISH_PARAMS[finish] ?? FINISH_PARAMS.metallic;
  material.metalness = params.metalness;
  material.roughness = params.roughness;
  material.envMapIntensity = params.envMapIntensity;
  const u = getCoatUniforms(material);
  u.uCoatStrength.value = params.coat;
  u.uCoatRough.value = params.coatRough;
  u.uFlakeStrength.value = params.flake;
  u.uPaintMode.value = params.mode;
}

/**
 * Configures GT7-style two-stage automotive bodywork:
 * - Rich pigmented basecoat preserving crisp white/saturated liveries
 * - Angular metallic flop (deepened/cooled roll-off across curved fenders)
 * - Distance-faded dual-scale aluminum micro-flake with per-flake tilted normals
 * - Close-range analytic clearcoat orange-peel waviness
 * - Energy-conserving optical clearcoat sampling the live PMREM environment
 *   at razor-sharp lacquer roughness, paired with dual-lobe GGX specular
 */
export function finishBodywork(material: MeshStandardMaterial, finish: PaintFinish = 'metallic'): void {
  const alreadyHooked = coatUniformsMap.has(material);
  setMaterialPaintFinish(material, finish);
  material.onBeforeRender = bindPaintSky;
  if (alreadyHooked) return;
  const u = getCoatUniforms(material);
  extendSurface(material, 'automotive-paint-v3', shader => {
    Object.assign(shader.uniforms, u, paintLighting);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCoatObjPos;\nvarying float vCoatDist;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoatObjPos = position;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCoatDist = -mvPosition.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vCoatObjPos;
        varying float vCoatDist;
        uniform float uCoatStrength;
        uniform float uCoatRough;
        uniform float uFlakeStrength;
        uniform float uPaintMode;
        uniform vec3 uCoatSunDir;
        uniform vec3 uCoatSunColor;
        uniform vec3 uCoatFillDir;
        uniform vec3 uCoatFillColor;
        uniform float uCoatIntensity;
        uniform float uCoatFillIntensity;
        uniform float uCoatEnvGain;
        uniform float uCoatSunGated;
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float coatAoVal = 1.0;
        #if defined( USE_COLOR_ALPHA )
          coatAoVal = clamp(vColor.r, 0.24, 1.0);
        #elif defined( USE_COLOR )
          coatAoVal = clamp(vColor.r, 0.24, 1.0);
        #endif
        float coatDecalMask = 0.0;
        vec3 coatRawBase = vec3(0.0);
        float coatWhiteAmt = 0.0;
      `)
      .replace('#include <lights_physical_fragment>', `{
          coatRawBase = clamp(diffuseColor.rgb / max(coatAoVal, 0.24), vec3(0.0), vec3(1.0));
          float pLuma = dot(coatRawBase, vec3(0.2126, 0.7152, 0.0722));
          float pMax = max(max(coatRawBase.r, coatRawBase.g), coatRawBase.b);
          float pMin = min(min(coatRawBase.r, coatRawBase.g), coatRawBase.b);
          float pSat = pMax - pMin;
          coatWhiteAmt = smoothstep(0.45, 0.78, pLuma) * (1.0 - smoothstep(0.06, 0.22, pSat));
          if (uPaintMode < 0.5) {
            float isSilver = smoothstep(0.16, 0.34, pLuma) * (1.0 - coatWhiteAmt) * (1.0 - smoothstep(0.05, 0.16, pSat));
            float isDark = 1.0 - smoothstep(0.02, 0.14, pLuma);
            float baseMetal = mix(0.28, 0.56, isSilver);
            baseMetal = mix(baseMetal, 0.06, coatWhiteAmt);
            baseMetal = mix(baseMetal, 0.18, isDark);
            float baseRough = mix(0.28, 0.20, coatWhiteAmt);
            // Wet-lacquer internal-reflection darkening deepens saturated pigments under IOR 1.5 clearcoat.
            diffuseColor.rgb *= mix(0.98, 1.0, max(coatWhiteAmt, coatDecalMask * 0.6));
            metalnessFactor = mix(baseMetal, 0.04, coatDecalMask);
            roughnessFactor = mix(baseRough, 0.22, coatDecalMask);
          } else if (uPaintMode < 1.5) {
            metalnessFactor = mix(0.08 + 0.14 * (1.0 - smoothstep(0.08, 0.26, pSat)), 0.04, coatDecalMask);
            roughnessFactor = mix(0.61, 0.44, coatDecalMask);
          } else {
            metalnessFactor = mix(0.84,0.04,coatDecalMask);
            roughnessFactor = mix(0.16,0.24,coatDecalMask);
          }
        }
        #include <lights_physical_fragment>
      `)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          vec3 coatGeoN = normalize(normal);
          vec3 coatV = normalize(geometryViewDir);
          float coatNdotV = clamp(dot(coatGeoN, coatV), 0.0, 1.0);
          float coatOmv = 1.0 - coatNdotV;
          float coatF2 = coatOmv * coatOmv;
          float coatF5 = coatF2 * coatF2 * coatOmv;
          float coatSpecOcc = mix(0.26, 1.0, smoothstep(0.18, 0.92, coatAoVal));

          vec3 cnDx = dFdx(coatGeoN);
          vec3 cnDy = dFdy(coatGeoN);
          float coatVar = min(0.40 * (dot(cnDx, cnDx) + dot(cnDy, cnDy)), 0.04);

          vec3 coatL1 = normalize(mat3(viewMatrix) * uCoatSunDir);
          vec3 coatL2 = normalize(mat3(viewMatrix) * uCoatFillDir);
          vec3 coatH1 = normalize(coatL1 + coatV);
          vec3 coatH2 = normalize(coatL2 + coatV);
          float coatNdotL1 = clamp(dot(coatGeoN, coatL1), 0.0, 1.0);
          float coatNdotL2 = clamp(dot(coatGeoN, coatL2), 0.0, 1.0);
          float sunLit = mix(1.0, smoothstep(0.0, 0.09, dot(reflectedLight.directDiffuse + reflectedLight.directSpecular, vec3(0.3333))), uCoatSunGated);

          if (uPaintMode < 0.5) {
            // 1) Angular metallic flop: facing planes stay luminous, curved shoulders shift deeper & cooler.
            float flopAmt = mix(0.30, 0.10, coatWhiteAmt) * (1.0 - coatDecalMask * 0.65);
            float flopLuma = mix(1.08, 1.0 - flopAmt, coatF2);
            vec3 flopTint = mix(vec3(1.03, 1.01, 0.99), vec3(0.85, 0.90, 1.06), coatF2 * coatOmv * (0.35 + 0.65 * (1.0 - coatWhiteAmt)));
            reflectedLight.directDiffuse *= flopLuma * flopTint;
            reflectedLight.indirectDiffuse *= mix(1.05, 1.0 - flopAmt * 0.85, coatF2) * flopTint;

            // 2) Close-range analytic clearcoat orange-peel waviness (breaks up flat CG reflections).
            float peelFade = (1.0 - smoothstep(4.5, 13.5, vCoatDist)) * uCoatStrength;
            vec3 coatN = coatGeoN;
            if (peelFade > 0.01) {
              vec3 op = vCoatObjPos * 62.0;
              vec3 ripple = vec3(
                cos(op.x + sin(op.z * 0.73) * 1.4),
                cos(op.y * 1.13 + sin(op.x * 0.81) * 1.2),
                cos(op.z * 0.91 + sin(op.y * 0.67) * 1.3)
              ) * (0.011 * peelFade);
              coatN = normalize(coatGeoN + ripple);
            }
            float cNdotV = clamp(dot(coatN, coatV), 0.0, 1.0);
            float cOmv = 1.0 - cNdotV;
            float cF = cOmv * cOmv;
            cF = 0.04 + 0.96 * (cF * cF * cOmv);

            // 3) Energy-conserving Fresnel transmission so clearcoat replaces basecoat instead of chalking it grey.
            float baseTransmit = 1.0 - cF * uCoatStrength * 0.56;
            reflectedLight.directDiffuse *= baseTransmit;
            reflectedLight.indirectDiffuse *= baseTransmit;
            reflectedLight.directSpecular *= baseTransmit;
            reflectedLight.indirectSpecular *= baseTransmit;

            // 4) Dual-scale metallic micro-flake sparkle with per-flake random normal tilt.
            float flakeFade = (1.0 - smoothstep(8.5, 24.0, vCoatDist)) * uFlakeStrength * (1.0 - coatWhiteAmt * 0.82) * (1.0 - coatDecalMask);
            if (flakeFade > 0.01) {
              vec3 fp1 = floor(vCoatObjPos * 290.0);
              vec3 fp2 = floor((vCoatObjPos * 1.37 + vec3(17.1, 31.7, 43.3)) * 185.0);
              float r1a = fract(sin(dot(fp1, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
              float r1b = fract(sin(dot(fp1, vec3(39.3468, 11.135, 83.155))) * 24634.6345);
              float r2a = fract(sin(dot(fp2, vec3(73.156, 52.235, 9.151))) * 65432.1234);
              vec3 jitter = normalize(coatGeoN + (vec3(r1a, r1b, r2a) - 0.5) * 0.46);
              float fH1 = max(dot(jitter, coatH1), 0.0);
              float fH2 = max(dot(jitter, coatH2), 0.0);
              float glint1 = pow(fH1, 56.0) * smoothstep(0.66, 0.99, r1a) * coatNdotL1 * sunLit;
              float glint2 = pow(fH2, 42.0) * smoothstep(0.72, 0.99, r2a) * coatNdotL2;
              float microGrain = (r1b - 0.5) * 0.14 + (r2a - 0.5) * 0.10;
              vec3 flakeTint = mix(vec3(0.92, 0.95, 1.0), coatRawBase * 1.5 + 0.16, 0.55);
              reflectedLight.directDiffuse *= 1.0 + microGrain * flakeFade * 0.35;
              reflectedLight.directSpecular += flakeTint * (
                glint1 * uCoatSunColor * uCoatIntensity +
                glint2 * uCoatFillColor * uCoatFillIntensity * 0.85
              ) * flakeFade * 0.95 * coatSpecOcc;
            }

            // Sample the lacquer independently of the more diffuse base.
            float effCoatRough = clamp(sqrt(uCoatRough * uCoatRough + coatVar * 0.45), 0.024, 0.28);
            #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
              vec3 coatEnv = getIBLRadiance(coatV, coatN, effCoatRough) * uCoatEnvGain;
              reflectedLight.indirectSpecular += coatEnv * cF * 0.78 * uCoatStrength * coatSpecOcc;
            #endif

            // 6) Dual-lobe direct clearcoat GGX (tight razor needle + silky wrap shoulder).
            float aTight = max(effCoatRough * effCoatRough, 0.0008);
            float aWide = clamp(aTight * 6.0,0.045,0.16);
            float cH1 = clamp(dot(coatN, coatH1), 0.0, 1.0);
            float cH2 = clamp(dot(coatN, coatH2), 0.0, 1.0);
            float d1t = cH1 * cH1 * (aTight - 1.0) + 1.0;
            float d1w = cH1 * cH1 * (aWide - 1.0) + 1.0;
            float spec1 = ((aTight / max(PI * d1t * d1t, 0.0001)) * 0.14 + (aWide / max(PI * d1w * d1w, 0.0001)) * 0.08) * coatNdotL1;
            float d2t = cH2 * cH2 * (aTight - 1.0) + 1.0;
            float d2w = cH2 * cH2 * (aWide - 1.0) + 1.0;
            float spec2 = ((aTight / max(PI * d2t * d2t, 0.0001)) * 0.12 + (aWide / max(PI * d2w * d2w, 0.0001)) * 0.06) * coatNdotL2;
            float fKey = 0.04 + 0.96 * pow(clamp(1.0 - max(dot(coatH1, coatV), 0.0), 0.0, 1.0), 5.0);
            float fFill = 0.04 + 0.96 * pow(clamp(1.0 - max(dot(coatH2, coatV), 0.0), 0.0, 1.0), 5.0);
            reflectedLight.directSpecular += (
              uCoatSunColor * min(spec1 * fKey * 1.55, 4.0) * uCoatIntensity * sunLit +
              uCoatFillColor * min(spec2 * fFill * 0.95, 2.2) * uCoatFillIntensity
            ) * uCoatStrength * coatSpecOcc;
          } else if (uPaintMode < 1.5) {
            // Satin-matte automotive wrap: sculptural velvety edge sheen & soft broad PMREM rolloff.
            float sheen = coatF2 * coatOmv;
            vec3 satinTint = mix(coatRawBase * 1.35 + vec3(0.08), vec3(0.92, 0.95, 1.0), 0.35);
            reflectedLight.indirectSpecular += satinTint * sheen * 0.11 * coatSpecOcc * min(1.0, uCoatIntensity);
            float wrap = 0.7*pow(max(0.0,dot(coatGeoN,coatH1)),8.0)*coatNdotL1*sunLit;
            reflectedLight.directSpecular += satinTint * uCoatSunColor * uCoatIntensity * wrap * 0.055 * coatSpecOcc;
            #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
              vec3 satinEnv = getIBLRadiance(coatV, coatGeoN, 0.56) * uCoatEnvGain;
              reflectedLight.indirectSpecular += satinEnv * (0.015 + 0.075 * coatF2) * coatSpecOcc;
            #endif
          } else {
            // Use a narrow, filtered reflection lobe for coloured chrome.
            float chromeRough = clamp(sqrt(uCoatRough * uCoatRough + coatVar * 0.35), 0.020, 0.18);
            #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
              vec3 mirrorEnv = getIBLRadiance(coatV, coatGeoN, chromeRough) * uCoatEnvGain;
              // Preserve tint at normal incidence and roll toward silver at grazing angles.
              vec3 chromeTint = mix(mix(vec3(0.62), sqrt(coatRawBase), 0.88), vec3(1.0), coatF5 * 0.6);
              reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, mirrorEnv * chromeTint, 0.68*(1.0-coatDecalMask)) * coatSpecOcc;
            #endif
            float aCh = max(chromeRough * chromeRough, 0.0005);
            float cH1 = clamp(dot(coatGeoN, coatH1), 0.0, 1.0);
            float dCh = cH1 * cH1 * (aCh - 1.0) + 1.0;
            reflectedLight.directSpecular += uCoatSunColor * min((aCh / max(PI * dCh * dCh, 0.0001)) * 0.09 * coatNdotL1, 2.8) * uCoatIntensity * sunLit * coatSpecOcc * (1.0-coatDecalMask);
          }
          // Compress very bright sky reflections together across RGB so that
          // they keep their hue and painted surfaces retain panel contrast.
          vec3 skySpec = reflectedLight.indirectSpecular;
          float peak = max(skySpec.r, max(skySpec.g, skySpec.b));
          float shoulder = mix(1.12, 0.48, coatF2);
          // Preserve the pigment through broad studio and sky reflections.
          // Keep glancing highlights, clear vinyl and neutral finishes untinted.
          float pigmentPeak = max(coatRawBase.r, max(coatRawBase.g, coatRawBase.b));
          vec3 pigment = coatRawBase / max(0.025, pigmentPeak);
          float chroma = pigmentPeak - min(coatRawBase.r, min(coatRawBase.g, coatRawBase.b));
          float body = (1.0 - coatDecalMask) * (1.0 - coatF2);
          float saturated = smoothstep(0.01, 0.18, chroma) * (1.0 - coatDecalMask);
          float tint = saturated * (1.0 - coatF5);
          vec3 reflectionTint = mix(vec3(1.0), sqrt(pigment), tint * (uPaintMode > 1.5 ? 0.42 : 0.82));
          reflectedLight.indirectSpecular = reflectionTint * skySpec / (1.0 + shoulder * peak);
          reflectedLight.directSpecular *= mix(vec3(1.0), reflectionTint, 0.60);
          // Roll off bright painted panels before filmic tone mapping pushes
          // saturated colours towards white. Keep the glossy highlights separate.
          vec3 panel = reflectedLight.indirectDiffuse + reflectedLight.directDiffuse;
          float level = max(panel.r, max(panel.g, panel.b));
          float gain = 1.0 / (1.0 + saturated * 0.65 * max(0.0, level - 0.55));
          reflectedLight.indirectDiffuse *= (1.0 - 0.24 * body) * gain;
          reflectedLight.directDiffuse *= (1.0 - 0.12 * body) * gain;
        }
      `);
  });
}
