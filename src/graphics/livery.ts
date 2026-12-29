import { finishBodywork, setMaterialPaintFinish, type PaintFinish } from './paint';
import { activeMaxAnisotropy } from '../graphics/textureGenerator';
import { extendSurface } from './specularAntialiasing';
import { CanvasTexture, Color, DoubleSide, MeshStandardMaterial, SRGBColorSpace, type Texture } from 'three';

import { artworkLayer, artworkShader, type Artwork } from './artwork';
import type { GarageParts } from './garageParts';

export interface Livery {
  primary: number;
  accent: number;
  lettering: number;
  pattern: number;
  finish?: PaintFinish;
  number: string;
  leftSticker: string;
  rightSticker: string;
  artwork?: Artwork;
  factoryPaint?: boolean;
  parts?: GarageParts;
}

export const DEFAULT_LIVERY: Livery = {
  primary: 0x5c1118, accent: 0xe10600, lettering: 0xf3f4f6, pattern: 0,
  number: '24', leftSticker: 'LIMITLINE', rightSticker: 'GT3',
};
export const LIVERY_PATTERNS = ['Centre stripe', 'Two-tone', 'Chevron', 'Split flanks', 'Solid', 'Twin stripes', 'Diagonal band', 'Nose fade', 'Shoulder stripe'] as const;

export function hasWorkshopModifications(livery: Livery | null | undefined): boolean {
  if (!livery) return false;
  if (!livery.factoryPaint) return true;
  if ((livery.finish ?? 'metallic') !== 'metallic') return true;
  return Boolean(livery.parts?.wheel && livery.parts.wheel !== 'oem');
}

export function colorHex(color: number): string { return `#${color.toString(16).padStart(6, '0')}`; }

export function createDecalTexture(livery: Livery): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const ink = colorHex(livery.lettering);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const draw = (text: string, x: number, y: number, font: string, maxW: number, strokeW: number) => {
    ctx.font = font;
    ctx.lineWidth = strokeW;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.strokeText(text, x, y, maxW);
    ctx.fillStyle = ink;
    ctx.fillText(text, x, y, maxW);
  };
  draw(livery.number, 861, 192, '900 80px "Arial Narrow", sans-serif', 125, 7);
  draw(livery.leftSticker.toUpperCase(), 526, 78, '800 32px "Arial Narrow", sans-serif', 190, 4);
  draw(livery.rightSticker.toUpperCase(), 526, 306, '800 32px "Arial Narrow", sans-serif', 190, 4);
  draw(livery.number, 131, 445, '900 86px "Arial Narrow", sans-serif', 105, 8);
  draw(livery.number, 644, 445, '900 86px "Arial Narrow", sans-serif', 105, 8);
  draw(livery.leftSticker.toUpperCase(), 334, 445, '800 42px "Arial Narrow", sans-serif', 220, 5);
  draw(livery.rightSticker.toUpperCase(), 847, 445, '800 42px "Arial Narrow", sans-serif', 220, 5);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = activeMaxAnisotropy;
  texture.userData.anisotropic = true;
  return texture;
}

/** Projects the editor patterns and decals onto paintable body panels in vehicle coordinates. */
export function createVehiclePaint(opponent: boolean) {
  const paint = new MeshStandardMaterial({
    roughness: 0.14, metalness: 0.72, side: DoubleSide, vertexColors: true,
  });
  finishBodywork(paint, 'metallic');
  paint.name = 'Paint (livery)';
  if (!opponent) paint.forceSinglePass = true;
  const art = artworkLayer();
  const uniforms = {
    ...art.uniforms,
    paintPrimary: { value: new Color(0xa9b2ba) },
    paintAccent: { value: new Color(0x293743) },
    paintPattern: { value: 4 },
    paintDecals: { value: null as Texture | null },
    paintHasDecals: { value: 0 },
  };
  extendSurface(paint, 'limitline-vehicle-paint-gt3', shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 paintSource;\nvarying vec3 paintPosition;\nvarying vec3 paintNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\npaintPosition = paintSource;\npaintNormal = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        ${artworkShader}
        varying vec3 paintPosition;
        varying vec3 paintNormal;
        uniform vec3 paintPrimary;
        uniform vec3 paintAccent;
        uniform float paintPattern;
        uniform sampler2D paintDecals;
        uniform float paintHasDecals;
      `)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float across = abs(paintPosition.x);
        float forward = -paintPosition.z;
        float stripe;
        if (paintPattern < 0.5) {
          float aa = clamp(fwidth(across) * 1.2, 0.004, 0.018);
          stripe = 1.0 - smoothstep(0.056 - aa, 0.056 + aa, across);
        } else if (paintPattern < 1.5) {
          float d = forward + across * 0.8;
          float aa = clamp(fwidth(d) * 1.2, 0.005, 0.022);
          stripe = smoothstep(-0.105 - aa, -0.105 + aa, d);
        } else if (paintPattern < 2.5) {
          float d = abs(forward - 1.12 + across * 1.9);
          float aa = clamp(fwidth(d) * 1.2, 0.005, 0.022);
          stripe = 1.0 - smoothstep(0.175 - aa, 0.175 + aa, d);
        } else if (paintPattern < 3.5) {
          float aa = clamp(fwidth(across) * 1.2, 0.005, 0.022);
          stripe = smoothstep(0.235 - aa, 0.235 + aa, across);
        } else if (paintPattern < 4.5) {
          stripe = 0.0;
        } else if (paintPattern < 5.5) {
          float d = abs(across - 0.14);
          float aa = clamp(fwidth(d) * 1.2, 0.003, 0.014);
          stripe = 1.0 - smoothstep(0.041 - aa, 0.041 + aa, d);
        } else if (paintPattern < 6.5) {
          float d = abs(forward + paintPosition.x * 1.75);
          float aa = clamp(fwidth(d) * 1.2, 0.005, 0.022);
          stripe = 1.0 - smoothstep(0.30 - aa, 0.30 + aa, d);
        } else if (paintPattern < 7.5) {
          stripe = smoothstep(0.75, 2.35, forward);
        } else {
          float d = abs(across - 0.61);
          float aa = clamp(fwidth(d) * 1.2, 0.004, 0.016);
          stripe = 1.0 - smoothstep(0.040 - aa, 0.040 + aa, d);
        }
        vec3 paintColor = mix(paintPrimary, paintAccent, stripe);
        // Subtle dark pin-line separating painted graphic bands for crisp motorsport finish.
        float pinLine = stripe * (1.0 - stripe) * 4.0 * float(paintPattern < 3.5 || (paintPattern > 4.5 && paintPattern < 6.5) || paintPattern > 7.5);
        paintColor *= 1.0 - 0.28 * pinLine;
        paintColor = applyArt(paintColor, paintPosition, paintNormal);
        float liveryInkMask = artInkAlpha(paintPosition, paintNormal);
        vec2 uvPaint = vec2(0.5 + forward / 4.65, 0.5 - paintPosition.x / (2.0 * 1.06));
        if (paintHasDecals > 0.5 && paintNormal.y > 0.25 &&
            all(greaterThan(uvPaint, vec2(0.02))) && all(lessThan(uvPaint, vec2(0.98)))) {
          vec4 decal = texture2D(paintDecals, vec2(uvPaint.x, 0.25 + 0.75 * uvPaint.y));
          paintColor = mix(paintColor, decal.rgb, decal.a);
          liveryInkMask = max(liveryInkMask, decal.a);
        }
        if (paintHasDecals > 0.5 && abs(paintNormal.x) > 0.55 && across > 0.56) {
          float u = 0.5 + sign(paintPosition.x) * forward / 2.65;
          float v = 0.125 + (paintPosition.y - 0.13) * 1.08;
          if (u > 0.02 && u < 0.98 && v > 0.02 && v < 0.23) {
            vec4 decal = texture2D(paintDecals, vec2(0.5 * u + (paintPosition.x < 0.0 ? 0.0 : 0.5), v));
            paintColor = mix(paintColor, decal.rgb, decal.a);
            liveryInkMask = max(liveryInkMask, decal.a);
          }
        }
        coatDecalMask = liveryInkMask;
        // Decals & custom artwork are dielectric vinyl ink under clearcoat — soften AO slightly so whites stay crisp.
        vec3 baseAo = mix(diffuseColor.rgb, vec3(1.0), liveryInkMask * 0.55);
        diffuseColor.rgb = baseAo * paintColor;
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // Vinyl decals/wraps have smooth dielectric roughness rather than bare metallic flake.
        roughnessFactor = mix(roughnessFactor, 0.22, liveryInkMask);
      `)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.04, liveryInkMask);
      `);
  });
  return {
    artwork: art.update,
    material: paint,
    set(primary: number, accent: number, pattern: number, decals: Texture | null, finish: PaintFinish = 'metallic') {
      setMaterialPaintFinish(paint, finish);
      uniforms.paintPrimary.value.setHex(primary);
      uniforms.paintAccent.value.setHex(accent);
      uniforms.paintPattern.value = pattern;
      uniforms.paintDecals.value = decals;
      uniforms.paintHasDecals.value = Number(Boolean(decals));
    },
  };
}
