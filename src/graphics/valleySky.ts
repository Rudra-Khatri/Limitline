import * as THREE from 'three';
import { smoothstep } from '../core/math';

export const VALLEY_HAZE = 0xa8d2f5;
export const VALLEY_SUN_COLOR = 0xfff0d4;
export const GOLDEN_SUN_COLOR = 0xffbd78;
export const GOLDEN_HAZE = 0xe2b598;
const sunAzimuth = (460.5 / 512 - 0.5) * Math.PI * 2;

function sunAt(elevation: number): THREE.Vector3 {
  const latitude = THREE.MathUtils.degToRad(elevation);
  return new THREE.Vector3(
    Math.cos(sunAzimuth) * Math.cos(latitude), Math.sin(latitude), Math.sin(sunAzimuth) * Math.cos(latitude),
  );
}

// Sun direction aligned across sky dome, directional shadows, and atmospheric scatter.
export const VALLEY_SUN_DIRECTION = sunAt(40);
export const GOLDEN_SUN_DIRECTION = sunAt(10);

// Periodic value noise on a horizontal cloud layer. Sampling in world direction
// keeps the panorama continuous at the longitude seam and compresses distant banks.
function cloudField() {
  let seed = 7341;
  const values = Float32Array.from({length: 256 * 256}, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
  return (x: number, z: number) => {
    let density = 0, amplitude = 0.5;
    for (let octave = 0; octave < 7; octave++) {
      const i = Math.floor(x), j = Math.floor(z);
      const u = smoothstep(0, 1, x - i), v = smoothstep(0, 1, z - j);
      const a = i & 255, b = (i + 1) & 255;
      const c = (j & 255) << 8, d = ((j + 1) & 255) << 8;
      const near = values[c + a] * (1 - u) + values[c + b] * u;
      const far = values[d + a] * (1 - u) + values[d + b] * u;
      density += amplitude * (near * (1 - v) + far * v);
      const next = x * 1.64 - z * 1.22;
      z = z * 1.64 + x * 1.22;
      x = next;
      amplitude *= 0.51;
    }
    return density;
  };
}

/**
 * Dedicated night floodlight + midnight-indigo sky PMREM source baked once.
 * Gives bodywork, rims, and glazing authentic circuit floodlight streaks instead of studio strips.
 */
export function createNightProbe(): THREE.DataTexture {
  const width = 512, height = 256;
  const pixels = new Uint16Array(width * height * 4);
  const zenith = new THREE.Color(0x040918);
  const horizon = new THREE.Color(0x162642);
  const ground = new THREE.Color(0x090b10);
  const coolBank = new THREE.Color(0xdceaff);
  const warmBank = new THREE.Color(0xffdcb0);
  const pixel = new THREE.Color();
  const temp = new THREE.Color();
  const banks = 8;

  for (let y = 0; y < height; y++) {
    const lat = Math.PI * ((y + 0.5) / height - 0.5);
    const up = Math.sin(lat);
    if (up >= 0) pixel.copy(horizon).lerp(zenith, smoothstep(0, 0.55, up));
    else pixel.copy(horizon).lerp(ground, smoothstep(0, 0.25, -up));
    const bankBand = Math.exp(-Math.pow((up - 0.22) / 0.11, 2));
    const lowStrip = Math.exp(-Math.pow((up - 0.04) / 0.05, 2));
    for (let x = 0; x < width; x++) {
      const lon = ((x + 0.5) / width) * Math.PI * 2;
      let r = pixel.r, g = pixel.g, b = pixel.b;
      // Overhead spaced stadium floodlight gantries for sharp metallic/clearcoat highlights.
      const wave = Math.cos(lon * banks);
      const tower = Math.pow(Math.max(0, wave), 22) * bankBand;
      if (tower > 0.001) {
        const tint = Math.sin(lon * banks * 0.5) > 0 ? coolBank : warmBank;
        temp.copy(tint).multiplyScalar(tower * 6.5);
        r += temp.r; g += temp.g; b += temp.b;
      }
      // Continuous soft pit-wall / grandstands horizon bounce.
      const ribbon = (0.35 + 0.65 * Math.pow(Math.max(0, Math.sin(lon * 3.0 + 0.8)), 4)) * lowStrip * 0.72;
      r += warmBank.r * ribbon * 0.55;
      g += coolBank.g * ribbon * 0.55;
      b += coolBank.b * ribbon * 0.68;

      const offset = (y * width + x) * 4;
      pixels[offset] = THREE.DataUtils.toHalfFloat(r);
      pixels[offset + 1] = THREE.DataUtils.toHalfFloat(g);
      pixels[offset + 2] = THREE.DataUtils.toHalfFloat(b);
      pixels[offset + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const map = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  map.colorSpace = THREE.LinearSRGBColorSpace;
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.wrapS = THREE.RepeatWrapping;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// Bake once per lighting mode. No noise evaluation in the frame loop.
export function createValleyProbe(golden: boolean): THREE.DataTexture {
  const width = 1024, height = 512;
  const clouds = cloudField();
  const pixels = new Uint16Array(width * height * 4);
  const haze = new THREE.Color(golden ? GOLDEN_HAZE : VALLEY_HAZE);
  const overhead = new THREE.Color(golden ? 0x3f679e : 0x154ca6);
  const azure = new THREE.Color(0x3b82d6);
  const lower = new THREE.Color(golden ? 0x362a24 : 0x171b1e);
  const skyline = new THREE.Color(golden ? 0x2a2120 : 0x1c252b);
  const sun = new THREE.Color(golden ? GOLDEN_SUN_COLOR : VALLEY_SUN_COLOR);
  const cloudTint = new THREE.Color(golden ? 0xffcfa8 : 0xf4f8ff);
  const sunDirection = golden ? GOLDEN_SUN_DIRECTION : VALLEY_SUN_DIRECTION;
  const base = new THREE.Color(), pixel = new THREE.Color(), light = new THREE.Color();
  const longitudes = Float32Array.from({ length: width }, (_, x) => 2 * Math.PI * ((x + 0.5) / width - 0.5));
  const east = Float32Array.from(longitudes, Math.cos);
  const north = Float32Array.from(longitudes, Math.sin);
  const horizontalSun = Float32Array.from(longitudes, lon =>
    Math.cos(lon) * sunDirection.x + Math.sin(lon) * sunDirection.z);

  for (let y = 0; y < height; y++) {
    const latitude = Math.PI * ((y + 0.5) / height - 0.5);
    const up = Math.sin(latitude), horizontal = Math.cos(latitude);
    if (golden) base.copy(haze).lerp(overhead, 1 - Math.exp(-4.6 * Math.max(0, up)));
    else base.copy(haze).lerp(azure, smoothstep(0, 0.24, up)).lerp(overhead, smoothstep(0.2, 0.92, up));
    // Dark treeline band creates a crisp horizon boundary on diffuse/rough PBR surfaces.
    base.lerp(skyline, 1 - smoothstep(-0.045, 0, up));
    base.lerp(lower, smoothstep(0.0, 0.38, -up));
    const cloudBand = smoothstep(0.025, 0.18, up) * (1 - smoothstep(0.68, 0.98, up));
    // Compress the far cloud bank gradually to keep it within the panorama's resolution.
    const scale = 2.25 * horizontal / Math.sqrt(0.021 + up * up);
    for (let x = 0; x < width; x++) {
      const aim = horizontal * horizontalSun[x] + up * sunDirection.y;
      const forward = Math.max(0, aim);
      const glow = Math.pow(forward, 12) * (golden ? 0.68 : 0.18);
      const disk = smoothstep(0.99993, 0.999995, aim) * 24;
      pixel.copy(base).add(light.copy(sun).multiplyScalar(glow));
      if (cloudBand > 0.001) {
        const u = east[x] * scale, v = north[x] * scale;
        const footprint = 0.5 * Math.PI / width * scale / Math.max(0.16,up);
        const density = (clouds(u, v)*2 + clouds(u+east[x]*footprint,v+north[x]*footprint)
          + clouds(u-east[x]*footprint,v-north[x]*footprint)) * 0.25;
        const cover = smoothstep(0.52, 0.61, density) * cloudBand * (1 - smoothstep(0.94, 0.995, aim));
        if (cover > 0) {
          // Estimate optical depth toward the sun to shade the cloud base and light its rim.
          const occlusion = clouds(u + sunDirection.x * 0.22, v + sunDirection.z * 0.22);
          const sunlight = 1 - smoothstep(0.44, 0.72, occlusion);
          const radiance = (golden ? 0.48 : 1.12) + 1.85 * sunlight + 0.82 * forward ** 4;
          pixel.multiplyScalar(1 - cover).add(light.copy(cloudTint).multiplyScalar(cover * radiance));
        }
      }
      const offset = (y * width + x) * 4;
      pixels[offset] = THREE.DataUtils.toHalfFloat(pixel.r + sun.r * disk);
      pixels[offset + 1] = THREE.DataUtils.toHalfFloat(pixel.g + sun.g * disk);
      pixels[offset + 2] = THREE.DataUtils.toHalfFloat(pixel.b + sun.b * disk);
      pixels[offset + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const map = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  map.colorSpace = THREE.LinearSRGBColorSpace;
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.wrapS = THREE.RepeatWrapping;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

/**
 * Keep the existing dome tessellation and horizon coverage.
 */
function buildHorizonWarpedSphere(radius: number): THREE.SphereGeometry {
  const geometry = new THREE.SphereGeometry(radius, 24, 12);
  const pos = geometry.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const len = Math.hypot(x, y, z) || 1;
    const ny = y / len;
    const warpedY = Math.sign(ny) * Math.pow(Math.abs(ny), 1.42);
    const horizLen = Math.hypot(x, z);
    const targetHoriz = Math.sqrt(Math.max(0, 1 - warpedY * warpedY)) * radius;
    const horizScale = horizLen > 1e-4 ? targetHoriz / horizLen : 0;
    pos.setXYZ(i, x * horizScale, warpedY * radius, z * horizScale);
  }
  pos.needsUpdate = true;
  geometry.computeBoundingSphere();
  return geometry;
}

/** Lightweight point-star constellation rendered only at night (zero fragment cost). */
function buildNightStars(radius: number): THREE.Points {
  const count = 180;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  let seed = 42071;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    const u = rnd();
    const v = 0.08 + rnd() * 0.92;
    const theta = u * Math.PI * 2;
    const sinPhi = Math.sqrt(Math.max(0, 1 - v * v));
    const r = radius * 0.985;
    positions[i * 3] = Math.cos(theta) * sinPhi * r;
    positions[i * 3 + 1] = v * r;
    positions[i * 3 + 2] = Math.sin(theta) * sinPhi * r;
    const bright = (0.35 + rnd() * 0.65) * smoothstep(0.08, 0.35, v);
    const warmth = rnd();
    colors[i * 3] = bright * (0.85 + warmth * 0.15);
    colors[i * 3 + 1] = bright * (0.90 + warmth * 0.06);
    colors[i * 3 + 2] = bright * (1.0 - warmth * 0.12);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 2.0,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(geo, mat);
  stars.name = 'Night stars';
  stars.renderOrder = 2;
  stars.visible = false;
  return stars;
}

export function createValleySky(radius: number) {
  const sources = new Map<boolean | 'night', THREE.DataTexture>();
  function probe(mode: boolean | 'night') {
    let source = sources.get(mode);
    if (!source) {
      source = mode === 'night' ? createNightProbe() : createValleyProbe(mode);
      sources.set(mode, source);
    }
    return source;
  }
  const uniforms = {
    panorama: { value: probe(false) },
    horizon: { value: new THREE.Color(VALLEY_HAZE) },
    sunDirection: { value: VALLEY_SUN_DIRECTION.clone() },
    sunlight: { value: new THREE.Color(VALLEY_SUN_COLOR) },
    overcast: { value: 0 },
    night: { value: 0 },
    cloudDrift: { value: 0 },
  };
  const geometry = buildHorizonWarpedSphere(radius);
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vSkyRay;
      void main() {
        vSkyRay = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position.z = gl_Position.w;
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      uniform sampler2D panorama;
      uniform vec3 sunDirection, sunlight, horizon;
      uniform float overcast, night, cloudDrift;
      varying vec3 vSkyRay;
      void main() {
        vec3 ray = normalize(vSkyRay);
        float aim = dot(ray, sunDirection);
        vec3 sky;
        if (night < 0.5) {
          // Subtle continuous horizontal drift keeps distant clouds subtly alive (zero noise cost).
          vec2 skyUv = equirectUv(ray);
          skyUv.x = fract(skyUv.x + cloudDrift * smoothstep(0.02, 0.25, ray.y));
          sky = texture2D(panorama, skyUv).rgb;
          float corona = smoothstep(0.987, 0.99998, aim);
          sky += sunlight * (corona * corona * 1.2 + smoothstep(0.999975, 0.999992, aim) * 14.0);
          vec3 cloudDeck = mix(horizon, vec3(0.26, 0.31, 0.36), smoothstep(0.0, 0.85, ray.y));
          sky = mix(sky, cloudDeck, overcast * 0.96);
        } else {
          vec3 zenith = mix(vec3(0.002, 0.004, 0.018), vec3(0.015, 0.025, 0.050), overcast);
          sky = mix(horizon, zenith, smoothstep(0.0, 0.44, ray.y));
          float halo = smoothstep(0.994, 0.9999, aim);
          float moon = smoothstep(0.99990, 0.99997, aim);
          sky += (vec3(moon * 2.6) + vec3(0.10, 0.16, 0.28) * halo * halo * 0.65) * (1.0 - overcast);
        }
        // Opaque sky tag for light shafts in the floating-point scene buffer.
        // Fixed-point canvas output clamps it to one.
        gl_FragColor = vec4(sky, 3.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // Three applies scene fog in output space, after tone mapping.
        gl_FragColor.rgb = mix(linearToOutputTexel(vec4(horizon, 1.0)).rgb,
          gl_FragColor.rgb, smoothstep(0.0, 0.115, ray.y));
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Circuit sky';
  mesh.renderOrder = 2;

  const stars = buildNightStars(radius);
  mesh.add(stars);

  return {
    mesh, probe,
    setTime(timeSec: number) {
      uniforms.cloudDrift.value = (timeSec * 0.00045) % 1;
    },
    setWeather(haze: THREE.Color, sun: THREE.Vector3, sunlight: THREE.Color, golden: boolean, overcast: number, night = false) {
      uniforms.night.value = night ? 1 : 0;
      uniforms.horizon.value.copy(haze);
      uniforms.sunDirection.value.copy(sun);
      uniforms.sunlight.value.copy(sunlight);
      if (!night) uniforms.panorama.value = probe(golden);
      uniforms.overcast.value = overcast;
      stars.visible = night && overcast < 0.85;
      (stars.material as THREE.PointsMaterial).opacity = Math.max(0, 0.78 * (1 - overcast));
    },
    dispose() {
      for (const source of sources.values()) source.dispose();
      stars.geometry.dispose();
      (stars.material as THREE.Material).dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
