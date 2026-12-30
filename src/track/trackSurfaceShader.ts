import * as THREE from 'three';
import { CarContactShadow } from '../graphics/carContactShadow';
import { extendSurface, filterCarSpecular } from '../graphics/specularAntialiasing';
import { applyAerialPerspective } from '../graphics/atmosphere';
import { applyBakedWorldLighting } from './bakedLighting';
import { turfTime } from './scannedGround';

const limit = 8;
const stride = 24;

// Each circuit owns its uniform storage. Keep the nearest eight fitted cars,
// including opponents with independent suspension and steering movement.
export class RoadContacts {
  readonly count = { value: 0 };
  private readonly bounds = { value: new THREE.Vector4() };
  readonly data = { value: new Float32Array(limit * stride) };
  private readonly distances = new Float32Array(limit);

  update(root: THREE.Group, eye: THREE.Vector3, active: boolean) {
    let n = 0;
    for (const patch of root.children) {
      if (!(patch instanceof CarContactShadow) || !patch.fitted) continue;
      patch.visible = !active && patch.vehicle.visible;
      if (!active || !patch.vehicle.visible) continue;
      const distance = patch.vehicle.position.distanceToSquared(eye);
      if (distance >= 10000) continue;
      let slot = n;
      if (n === limit) {
        slot = 0;
        for (let i = 1; i < limit; i++) if (this.distances[i] > this.distances[slot]) slot = i;
        if (distance >= this.distances[slot]) continue;
      } else n++;
      this.distances[slot] = distance;
      this.data.value.set(patch.receiver, slot * stride);
    }
    this.count.value = n;
    // Most road pixels are well outside the footprint of the nearest cars.
    // Use the same float coordinates sent to the shader after slot replacement.
    if (n) {
      const data = this.data.value;
      let minX = data[0], maxX = minX, minZ = data[1], maxZ = minZ;
      for (let i = stride; i < n * stride; i += stride) {
        minX = Math.min(minX, data[i]);
        maxX = Math.max(maxX, data[i]);
        minZ = Math.min(minZ, data[i + 1]);
        maxZ = Math.max(maxZ, data[i + 1]);
      }
      this.bounds.value.set(minX, minZ, maxX, maxZ);
    }
  }

  receive(material: THREE.MeshStandardMaterial, wetRoad = false) {
    extendSurface(material, wetRoad ? 'track-contact-wet-v1' : 'track-contact-v1', shader => {
      shader.uniforms.contactCount = this.count;
      shader.uniforms.contactBounds = this.bounds;
      shader.uniforms.contactData = this.data;
      shader.vertexShader = 'varying vec3 vContactWorld;\n' + shader.vertexShader.replace(
        '#include <project_vertex>', '#include <project_vertex>\nvContactWorld = (modelMatrix * vec4(transformed,1.0)).xyz;');
      shader.fragmentShader = `
        varying vec3 vContactWorld;
        uniform int contactCount;
        uniform vec4 contactBounds;
        bool outsideContacts(float radius) {
          return any(lessThan(vContactWorld.xz, contactBounds.xy - radius)) ||
                 any(greaterThan(vContactWorld.xz, contactBounds.zw + radius));
        }
        uniform vec4 contactData[${6 * limit}];
        float boxDistance(vec2 p, vec2 halfSize, float radius) {
          vec2 d = abs(p) - halfSize + radius;
          return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - radius;
        }
        float contactShade() {
          if (contactCount == 0 || outsideContacts(3.5)) return 0.0;
          float shade = 0.0;
          for (int i = 0; i < contactCount; ++i) {
            int k = i * 6;
            vec4 pose = contactData[k];
            vec2 delta = vContactWorld.xz - pose.xy;
            if (dot(delta,delta) > 12.0) continue;
            vec4 deck = contactData[k+1];
            float dy = vContactWorld.y - deck.x - dot(delta, deck.zw);
            if (abs(dy) > 0.85) continue;
            vec2 p = vec2(dot(delta, vec2(pose.w,-pose.z)), dot(delta,pose.zw));
            float lift = smoothstep(0.36, 0.98, deck.y);
            float d = boxDistance(p, vec2(0.83,2.08), 0.42);
            float body = (1.0 - smoothstep(-0.34,0.54 + lift,d)) * 0.78 * (1.0-lift);
            float tyres = 0.0;
            for (int j = 2; j < 6; ++j) {
              vec4 wheel = contactData[k+j];
              vec2 w = vContactWorld.xz - wheel.xy;
              vec2 local = vec2(dot(w,vec2(pose.w,-pose.z)),dot(w,pose.zw));
              float dist = boxDistance(local,vec2(wheel.z,0.24),0.11);
              tyres = max(tyres, wheel.w * (1.0 - smoothstep(-0.08,0.19,dist)));
            }
            shade = max(shade, 1.0 - (1.0-body)*(1.0-tyres));
          }
          return shade;
        }
        ${wetRoad ? `
        // Elongated GT7-style wet tarmac reflection streaks from car tail/rain lights & headlights.
        vec3 wetLightStreaks(float wetAmount) {
          if (wetAmount <= 0.04 || contactCount == 0 || outsideContacts(8.1)) return vec3(0.0);
          vec3 glow = vec3(0.0);
          for (int i = 0; i < contactCount; ++i) {
            int k = i * 6;
            vec4 pose = contactData[k];
            vec2 delta = vContactWorld.xz - pose.xy;
            if (dot(delta, delta) > 64.0) continue;
            vec4 deck = contactData[k+1];
            float dy = vContactWorld.y - deck.x - dot(delta, deck.zw);
            if (abs(dy) > 0.95) continue;
            vec2 p = vec2(dot(delta, vec2(pose.w, -pose.z)), dot(delta, pose.zw));
            // Behind car (+Z local): crimson tail/rain-light reflections smeared along puddles.
            float tailZ = p.y - 1.9;
            float tailPool = smoothstep(-0.3, 0.35, tailZ) * exp(-max(tailZ, 0.0) * 0.38) * exp(-p.x * p.x * 2.2);
            // Ahead of car (-Z local): softer cool-warm headlight pools.
            float headZ = -p.y - 1.9;
            float headPool = smoothstep(-0.3, 0.4, headZ) * exp(-max(headZ, 0.0) * 0.28) * exp(-p.x * p.x * 1.15);
            glow += (vec3(1.15, 0.08, 0.06) * tailPool + vec3(0.65, 0.72, 0.85) * headPool * 0.42);
          }
          return glow * wetAmount * 0.55;
        }
        ` : ''}
      ` + shader.fragmentShader.replace('#include <opaque_fragment>',
        wetRoad
          ? 'outgoingLight = outgoingLight * (1.0 - contactShade()) + wetLightStreaks(trackWetFilm * (0.35 + 0.65 * pool));\n#include <opaque_fragment>'
          : 'outgoingLight *= 1.0 - contactShade();\n#include <opaque_fragment>');
    });
  }
}

export function applyRoadWear(
  material: THREE.MeshStandardMaterial,
  wear: THREE.Texture,
  wetFilm: { value: number },
  nightGlow: { value: number },
  floodCount: number,
  hasNormalMap: boolean,
  allowBumpPerturb: boolean,
  deposits: THREE.Texture,
): void {
  const cacheSuffix = hasNormalMap ? '-nrm' : allowBumpPerturb ? '-bmp' : '-smooth';
  material.customProgramCacheKey = () => `track-surface-v3${cacheSuffix}-${floodCount}`;
  filterCarSpecular(material, shader => {
    shader.uniforms.trackDeposits = {value:deposits};
    shader.uniforms.trackWear = { value: wear };
    shader.uniforms.trackWetFilm = wetFilm;
    shader.uniforms.trackNightGlow = nightGlow;
    shader.uniforms.uRoadTime = turfTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 roadWear;
        varying vec4 vRoadWear;
        varying float vRoadCamDist;
        varying vec2 vRoadWorldXZ;
      `)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRoadWear = vec4(roadWear, 1.0);
        vRoadWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;
      `)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vRoadCamDist = length(mvPosition.xyz);
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D trackWear, trackDeposits;
        uniform float trackWetFilm;
        uniform float trackNightGlow;
        uniform float uRoadTime;
        varying vec4 vRoadWear;
        varying float vRoadCamDist;
        varying vec2 vRoadWorldXZ;
        float rdHash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }
        float rdNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(rdHash21(i), rdHash21(i + vec2(1.0, 0.0)), f.x),
            mix(rdHash21(i + vec2(0.0, 1.0)), rdHash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }
      `)
      .replace('#include <map_fragment>', `#include <map_fragment>
        // Keep genuine asphalt stone relief visible further down the road without distant shimmer.
        float roadNearDetail = 1.0 - smoothstep(45.0, 95.0, vRoadCamDist);
        float roadMicroFade = 1.0 - smoothstep(14.0, 46.0, vRoadCamDist);
        vec2 road = vRoadWear.xy;
        vec3 surfaceMask = texture2D(trackWear, vec2(road.x, 1.0 - road.y)).rgb;
        float rubber = mix(surfaceMask.r, 1.0, texture2D(trackDeposits,road).r);
        float tarSeal = smoothstep(0.18, 0.72, surfaceMask.b);
        float macroWear = rdNoise(vRoadWorldXZ * 0.065 + vec2(4.1, -2.7)) * 0.60
          + rdNoise(vRoadWorldXZ * 0.23 - vec2(7.3, 1.9)) * 0.40;
        float stoneMid = rdNoise(vRoadWorldXZ * 1.9 + vec2(-3.2, 8.1));
        float stoneFine = rdHash21(floor(vRoadWorldXZ * 26.0));
        float groove = clamp(rubber * 1.15 + smoothstep(0.15, 0.90, vRoadWear.z) * 0.26 * (0.65 + 0.35 * macroWear), 0.0, 1.0);
        float edge = abs(road.x * 2.0 - 1.0);
        // Normalize linear scan green (mean ~0.01 on dark asphalt_track_diff) for glint & micro-relief.
        float aggregate = clamp(sqrt(max(sampledDiffuseColor.g, 0.0)) * 2.2, 0.0, 1.0);
        #ifdef USE_ROUGHNESSMAP
          // Lift the very dark scanned asphalt (~0.01 linear) to realistic sunlit neutral charcoal (~0.033 linear),
          // matching the pit-lane scan and giving room for rubber tracks and tar cracks to read clearly.
          diffuseColor.rgb = diffuse * sampledDiffuseColor.rgb * vec3(2.40, 3.20, 3.75);
        #else
          diffuseColor.rgb = diffuse * mix(vec3(0.036, 0.041, 0.048), sampledDiffuseColor.rgb, roadNearDetail);
        #endif
        float shoulder = smoothstep(0.80, 1.0, edge);
        float drainageNoise = mix(0.5, surfaceMask.g, 0.55 + 0.45 * roadNearDetail);
        float pool = smoothstep(0.34, 0.70, drainageNoise + 0.08 * shoulder - 0.16 * groove);
        float puddleMask = pool * smoothstep(0.08, 0.55, trackWetFilm);
        // Multi-scale granular aggregate & paving tonal variation eliminates the smooth plastic look.
        vec3 base = diffuseColor.rgb;
        base *= 0.86 + 0.26 * macroWear + (drainageNoise - 0.5) * 0.16;
        base *= 1.0 + (stoneMid - 0.5) * 0.20 * roadNearDetail + (stoneFine - 0.5) * 0.22 * roadMicroFade;
        // Slightly paler, warmer sun-bleached stone outside the rubbered groove.
        base *= mix(vec3(1.06, 1.04, 1.00), vec3(0.56, 0.55, 0.57), groove * (1.0 - 0.20 * trackWetFilm));
        base *= 1.0 - trackWetFilm * (0.24 * pool - 0.06 * groove);
        // Dark warm-charcoal bitumen crack seals & grid oil spots (free B channel).
        base = mix(base, base * vec3(0.38, 0.36, 0.34), tarSeal * 0.72);
        // Realistic dark tyre marbles & dusty grit accumulated along outer track edges.
        float marbleBand = smoothstep(0.62, 0.84, edge) * (1.0 - smoothstep(0.95, 1.0, edge));
        float marbleSpeck = smoothstep(0.58, 0.86, surfaceMask.g * 0.6 + stoneMid * 0.4);
        float marbleDots = smoothstep(0.82, 0.96, stoneFine) * roadMicroFade;
        base *= 1.0 - (0.20 * marbleSpeck + 0.22 * marbleDots) * marbleBand * (1.0 - groove * 0.75);
        diffuseColor.rgb = base * (1.0 - 0.08 * shoulder);
      `);
    if (hasNormalMap) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <normal_fragment_maps>', `
          #ifdef USE_NORMALMAP_TANGENTSPACE
            vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
            float flatMask = (1.0 - 0.94 * puddleMask) * roadNearDetail;
            mapN.xy = mapN.xy * normalScale * flatMask;
            normal = normalize( tbn * mapN );
          #endif
        `);
    } else if (allowBumpPerturb) {
      // The colour and height maps are the same. Reuse the filtered aggregate
      // sample instead of three additional anisotropic bump texture lookups.
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <normal_fragment_maps>', `
          vec2 slope = vec2(dFdx(aggregate), dFdy(aggregate)) * bumpScale * roadNearDetail * (1.0 - 0.94 * puddleMask);
          normal = perturbNormalArb(-vViewPosition, normal, slope, faceDirection);
        `);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        #ifdef USE_ROUGHNESSMAP
          float relief = (texelRoughness.g - 0.75) * 0.48 * roadNearDetail;
        #else
          float relief = 0.0;
        #endif
        // Matte dusty outer stone (~0.90) vs satin polished rubbered line (~0.52) vs glossy tar crack seals (~0.42).
        float dryRough = mix(0.90, 0.52, groove) + (macroWear - 0.5) * 0.14 + (stoneMid - 0.5) * 0.12 * roadNearDetail + relief;
        roughnessFactor = clamp(mix(dryRough, 0.42, tarSeal * 0.75) - 0.14 * puddleMask, 0.16, 0.97);
      `)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          // Subtle polished-rubber satin grazing reflection (never dead matte black, never plastic).
          float polished = groove * (1.0 - trackWetFilm);
          reflectedLight.directSpecular *= mix(0.68, 1.18, polished);
          reflectedLight.indirectSpecular *= mix(0.46, 0.88, max(polished, trackWetFilm));
          // Boosted Schlick Fresnel (pow(1.0 - NdotV, 5.0)) for native-sim grazing asphalt sheen.
          float roadNdotV = saturate(dot(normal, geometryViewDir));
          float roadOmv = 1.0 - roadNdotV;
          float roadF5 = roadOmv * roadOmv;
          roadF5 = roadF5 * roadF5 * roadOmv;
          float drySheen = 0.014 + 0.052 * groove + 0.075 * tarSeal;
          float wetSheen = mix(drySheen, 0.85, puddleMask) + 0.24 * trackWetFilm * (0.35 + 0.65 * pool);
          reflectedLight.indirectSpecular += vec3(0.78, 0.82, 0.90) * roadF5 * wetSheen * (1.0 - trackNightGlow * 0.55);
          // Distance-faded dry aggregate stone micro-sparkle at low grazing sunlight angles.
          float sparkFade = roadNearDetail * (1.0 - trackWetFilm) * (1.0 - groove * 0.45);
          if (sparkFade > 0.01) {
            float glint = smoothstep(0.66, 0.94, aggregate * 0.55 + stoneFine * 0.45) * roadF5;
            reflectedLight.directSpecular += vec3(0.88, 0.86, 0.80) * glint * sparkFade * 0.26;
          }
          // Subtle animated raindrop ring ripple glint on close-up wet puddles.
          float rainRipple = puddleMask * roadNearDetail * trackWetFilm;
          if (rainRipple > 0.02) {
            vec2 cell = vRoadWear.xy * vec2(26.0, 920.0);
            float phase = fract(uRoadTime * 2.4 + sin(dot(floor(cell), vec2(12.9898, 78.233))) * 4375.5);
            float ringDist = abs(length(fract(cell) - 0.5) - phase * 0.45);
            float ring = (1.0 - smoothstep(0.0, 0.045, ringDist)) * (1.0 - phase);
            reflectedLight.indirectSpecular += vec3(0.78, 0.86, 1.0) * ring * rainRipple * 0.16;
          }
          if (trackNightGlow > 0.001) {
            float lampWave = cos(road.y * ${(floodCount * Math.PI * 2).toFixed(3)});
            float lampPool = lampWave * lampWave;
            float nightWet = (0.05 + 0.38 * trackWetFilm * (0.35 + 0.65 * pool) + 0.32 * puddleMask) * (0.28 + 0.72 * lampPool);
            reflectedLight.indirectSpecular += vec3(0.58, 0.72, 0.98) * nightWet * roadF5 * trackNightGlow;
          }
        }
      `);
    applyAerialPerspective(shader);
    applyBakedWorldLighting(shader, 'road');
  });
}
