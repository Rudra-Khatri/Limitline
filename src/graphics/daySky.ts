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

export async function loadDaySky() {
  // Measure before conversion because the solar disc exceeds half-float range.
  const source = await new RGBELoader().setDataType(THREE.FloatType).loadAsync('/textures/real/sky_day_2k.hdr');
  const {width,height} = source.image;
  const data: unknown = source.image.data;
  if (!(data instanceof Float32Array)) throw new Error("Expected float RGBE radiance");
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
