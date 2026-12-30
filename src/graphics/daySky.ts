import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

// RGBE rows start at the north pole. Invert Three's equirectUv at pixel centres.
export function measureSky(data:Float32Array, width:number, height:number) {
  let peak = -1, index = 0, count = 0;
  const horizon = new THREE.Color(0);
  for (let y=0; y<height/2; y++) {
    for (let x=0; x<width; x++) {
      const i = (y*width+x)*4;
      const luminance = 0.2126*data[i]+0.7152*data[i+1]+0.0722*data[i+2];
      if (luminance > peak) { peak=luminance; index=i/4; }
      if (y >= height*0.49) {
        horizon.r += data[i];
        horizon.g += data[i+1];
        horizon.b += data[i+2];
        count++;
      }
    }
  }
  const longitude = ((index%width+0.5)/width-0.5)*2*Math.PI;
  const elevation = (0.5-(Math.floor(index/width)+0.5)/height)*Math.PI;
  const direction = new THREE.Vector3(Math.cos(longitude)*Math.cos(elevation),Math.sin(elevation),Math.sin(longitude)*Math.cos(elevation));
  const right = new THREE.Vector3(0,1,0).cross(direction).normalize();
  return { axes:{direction,right,up:new THREE.Vector3().crossVectors(direction,right)}, horizon:horizon.multiplyScalar(1/Math.max(1,count)) };
}

// Roll off only the brightest pixels. A shared gain preserves the colour of
// the sun and leaves ordinary cloud and horizon radiance untouched.
export function limitSkyRadiance(data: Float32Array) {
  for (let i = 0; i < data.length; i += 4) {
    const peak = Math.max(data[i], data[i + 1], data[i + 2]);
    if (peak <= 4) continue;
    const scale = (8 - 16 / peak) / peak;
    data[i] *= scale;
    data[i + 1] *= scale;
    data[i + 2] *= scale;
  }
}

// Deepen washed-out pale daylight sky dome into a crisp GT7 cobalt-azure sky
// while keeping white clouds and the solar disc pure and unclipped.
export function enrichDaySky(data: Float32Array, width: number, height: number): void {
  const skyEnd = Math.floor(height * 0.53);
  for (let y = 0; y < skyEnd; y++) {
    const elev = Math.max(0, 1 - y / skyEnd);
    const blueMask = THREE.MathUtils.smoothstep(elev, 0.0, 0.65);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const peak = Math.max(r, g, b);
      // Leave clouds & solar disc bright and neutral; enrich predominantly blue sky pixels.
      if (peak > 2.2 || b <= r * 1.08) continue;
      const blueness = THREE.MathUtils.clamp((b - r) / Math.max(0.08, b), 0, 1);
      const weight = blueness * (0.45 + 0.55 * blueMask);
      data[i] = r * (1 - 0.34 * weight);
      data[i + 1] = g * (1 - 0.06 * weight);
      data[i + 2] = b * (1 + 0.24 * weight);
    }
  }
}

export async function loadDaySky() {
  // Measure before conversion because the solar disc exceeds half-float range.
  const source = await new RGBELoader().setDataType(THREE.FloatType).loadAsync('/textures/real/sky_day_2k.hdr');
  const {width,height} = source.image;
  const data: unknown = source.image.data;
  if (!(data instanceof Float32Array)) throw new Error("Expected float RGBE radiance");
  enrichDaySky(data, width, height);
  const lighting = measureSky(data,width,height);
  limitSkyRadiance(data);
  const pixels = Uint16Array.from(data, THREE.DataUtils.toHalfFloat);
  source.dispose();
  const texture = new THREE.DataTexture(pixels,width,height,THREE.RGBAFormat,THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.flipY = true;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return {...lighting,texture};
}
