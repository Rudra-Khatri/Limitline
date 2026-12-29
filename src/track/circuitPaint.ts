import * as THREE from 'three';
import { DRIVERS, getGridOffset } from '../sim/grid';
import { TRACK_SURFACE_LIFTS, type TrackSpline } from './trackSpline';
import { activeMaxAnisotropy } from '../graphics/textureGenerator';
import { filterCarSpecular } from '../graphics/specularAntialiasing';

const WHITE = 0xebece6;
const YELLOW = 0xffc51b;
const LIMIT_TILE = 21;

// The atlas is baked only when a circuit loads. The inset leaves a gutter
// around the lettering so mipmaps don't pull in a neighbouring number.
function stencilAtlas(limit: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 128, 128);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 98px Arial, sans-serif';
  for (let i = 1; i <= DRIVERS.length; i++) {
    ctx.fillText(String(i), 128 * (i % 8) + 64, 128 * Math.floor(i / 8) + 68, 96);
  }
  const x = 128 * (LIMIT_TILE % 8) + 64, y = 128 * Math.floor(LIMIT_TILE / 8) + 64;
  ctx.beginPath();
  ctx.arc(x, y, 50, 0, 2 * Math.PI);
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#d92326';
  ctx.stroke();
  ctx.font = '900 58px Arial, sans-serif';
  ctx.fillStyle = '#191b1e';
  ctx.fillText(String(limit), x, y + 3, 76);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, activeMaxAnisotropy);
  return texture;
}

// Use world-space aggregate so adjacent strokes share a surface, and fade
// the fine grain before it starts shimmering at grazing angles.
export function finishPaint(material: THREE.MeshStandardMaterial) {
  material.customProgramCacheKey = () => 'circuit-paint-v1';
  filterCarSpecular(material, paintGrain);
}

export function paintGrain(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = 'varying vec2 vPaintXZ;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>', '#include <begin_vertex>\nvPaintXZ = position.xz;');
  shader.fragmentShader = 'varying vec2 vPaintXZ;\n' + shader.fragmentShader.replace(
    '#include <color_fragment>', `#include <color_fragment>
    float grainWeight = 1.0 - smoothstep(0.008, 0.045, length(fwidth(vPaintXZ)));
    vec2 grainCell = floor(vPaintXZ * 72.0);
    float grit = fract(52.9829189 * fract(dot(grainCell, vec2(0.06711056, 0.00583715))));
    diffuseColor.rgb *= mix(0.94, 0.99 - 0.36 * pow(grit, 6.0), grainWeight);
    `);
}

export function buildCircuitPaint(track: TrackSpline, venue?: string) {
  const positions: number[] = [], uv: number[] = [], colors: number[] = [], indices: number[] = [];
  const color = new THREE.Color();
  const { totalLength } = track;

  // Coordinates are in metres along and across the same spline as the cars.
  function stroke(s: number, length: number, left: number, right: number, shade = WHITE, tile = 0, pit = false) {
    const base = positions.length / 3;
    const steps = Math.max(1, Math.ceil(length / 1.2));
    color.setHex(shade);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const at = s + length * t;
      const frame = track.getInterpolatedAtS(at);
      for (let j = 0; j < 2; j++) {
        const d = j ? right : left;
        if (pit) {
          const { position: p } = track.getPitStation(at, track.pitSide < 0 ? -(j ? left : right) : d)!;
          const surface = track.queryVisualGround(p.x, p.z, undefined, 0, p.y);
          positions.push(p.x, surface.groundY + 0.012, p.z);
        } else {
          positions.push(frame.pos.x + frame.right.x * d,
            frame.pos.y + frame.right.y * d + TRACK_SURFACE_LIFTS.painted + 0.006,
            frame.pos.z + frame.right.z * d);
        }
        const wear = 1 - 0.14 * Math.exp(-Math.pow((d - frame.sample.racingOffset) / 1.5, 2));
        colors.push(color.r * wear, color.g * wear, color.b * wear);
        uv.push(tile ? (tile % 8 + 0.05 + j * 0.9) / 8 : 0.0625,
          tile ? 1 - (Math.floor(tile / 8) + 0.95 - t * 0.9) / 4 : 0.875);
      }
      const v = base + i * 2;
      if (i) indices.push(v - 2, v + 1, v, v - 2, v - 1, v + 1);
    }
  }

  for (let slot = 0; slot < DRIVERS.length; slot++) {
    const s = -14 - slot * 8;
    const x = getGridOffset(slot);
    const side = Math.sign(x);
    const half = Math.min(1.35, track.getSampleAtS(s).halfWidth - Math.abs(x) - 0.3);
    if (half < 1) continue;
    stroke(s + 2.15, 0.12, x - half, x + half);
    for (const edge of [x - half, x + half - 0.11]) stroke(s - 0.8, 2.95, edge, edge + 0.11);
    const outer = x + side * half;
    const tip = side * Math.min(Math.abs(outer) + 1.65, track.getSampleAtS(s).halfWidth - 0.3);
    stroke(s + 1.74, 0.13, Math.min(outer, tip), Math.max(outer, tip), YELLOW);
    const label = x - side * (half + 0.54);
    stroke(s + 1.13, 1.04, label - 0.38, label + 0.38, WHITE, slot + 1);
  }

  // Paint the actual activation and timing stations, merging coincident lines.
  const lines = [0];
  function transverse(s: number, width: number) {
    if (!Number.isFinite(s)) return;
    const at = ((s % totalLength) + totalLength) % totalLength;
    if (lines.some(other => Math.min(Math.abs(at - other), totalLength - Math.abs(at - other)) < 2)) return;
    lines.push(at);
    const half = track.getSampleAtS(at).halfWidth - 0.22;
    stroke(at - width / 2, width, -half, half);
  }
  for (const split of track.sectorSplits) transverse(split, 0.10);
  if (track.pitLane.path) {
    transverse(track.pitLane.entryS, 0.18);
    transverse(track.pitLane.exitS, 0.18);
    const start = track.pitLane.speedControl?.[0];
    if (start && start > 6) stroke(start - 4.8, 3.5, -1.08, 1.08, 0xffffff, LIMIT_TILE, true);
  }

  // Retain the street lane separators on boulevard sections only.
  const boulevard = ['district-12', 'district-17', 'district-18'].includes(venue ?? '');
  if (boulevard) {
    for (let s = 35; s < totalLength - 185; s += 9) {
      const sample = track.getSampleAtS(s);
      if (Math.abs(sample.curvature) > 0.003 || sample.halfWidth < 5.5 ||
          lines.some(line => Math.abs(s - line) < 5)) continue;
      for (const side of [-1, 1]) {
        const x = side * sample.halfWidth / 3;
        stroke(s, 3, x - 0.065, x + 0.065, 0xbcbdb6);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    map: stencilAtlas(Math.round(track.pitLane.speedLimitMs * 3.6)),
    vertexColors: true, roughness: 0.78, alphaTest: 0.4, alphaToCoverage: true,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  finishPaint(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Starting grid boxes';
  mesh.receiveShadow = true;
  return mesh;
}

// Sample by lap distance instead of interpolating red and white vertex
// colours through a whole kerb block. Mips average distant stripes.
export function kerbStripeMap(primary: number, secondary: number) {
  const data = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const shade = i < 128 ? primary : secondary;
    data.set([shade >> 16, (shade >> 8) & 255, shade & 255, 255], i * 4);
  }
  const map = new THREE.DataTexture(data, 256, 1);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}
