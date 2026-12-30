import { scans } from '../graphics/realSurfaces';
import { resolveTurfOptions, scannedGround } from './scannedGround';
import { alpineMeadow } from '../graphics/textureGenerator';
import * as THREE from 'three';
import { filterCarSpecular } from '../graphics/specularAntialiasing';
import { applyAerialPerspective } from '../graphics/atmosphere';
import { applyBakedWorldLighting } from './bakedLighting';
import type { SpaLandscape } from './spaTerrain';

export function terrainSurfaceShader(material: THREE.MeshStandardMaterial, landscape: SpaLandscape, detail: THREE.Texture) {
  const alpine = landscape.profile?.id === 'red-bull-ring';
  const grass = scans.grass, other = scans.rock;
  material.customProgramCacheKey = () => grass && other ? 'scanned-terrainSurfaceShader' : alpine ? 'alpine-meadow' : 'terrain-surface-v2';
  const dry = landscape.profile?.id === 'buddh' || landscape.profile?.region === 'sand';
  const soil = new THREE.Color(alpine ? 0x8a7549 : dry ? 0x947e56 : 0x6b6754);
  const richGrass = new THREE.Color(alpine ? 0x2f6b18 : dry ? 0x6a6432 : 0x376922);
  const lightGrass = new THREE.Color(alpine ? 0x548f26 : dry ? 0x928546 : 0x6e8c32);
  filterCarSpecular(material, shader => {
    shader.uniforms.spaGroundDetail = { value: grass || alpine ? alpineMeadow() : detail };
    shader.uniforms.spaSoil = { value: soil };
    shader.uniforms.spaDampGrass = { value: richGrass };
    shader.uniforms.spaMeadow = { value: lightGrass };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 spaSurface;\nvarying vec4 vSpaGround;\nvarying float vSpaCamDist; varying float vSlopeY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSpaGround = vec4((modelMatrix * vec4(position,1.0)).xz, spaSurface); vSlopeY = normalize(mat3(modelMatrix) * normal).y;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSpaCamDist = -mvPosition.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec4 vSpaGround;
        varying float vSpaCamDist; varying float vSlopeY;
        uniform sampler2D spaGroundDetail;
        uniform vec3 spaSoil;
        uniform vec3 spaDampGrass;
        uniform vec3 spaMeadow;
      `);
    if (grass && other) {
      scannedGround(shader, grass, other, 'mapped', resolveTurfOptions(landscape.profile?.id, undefined, true));
    } else {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          float spaNear = 1.0 - smoothstep(32.0, 175.0, vSpaCamDist);
          ${alpine ? `
          vec4 blade = texture2D(spaGroundDetail, vSpaGround.xy * 0.20);
          float field = texture2D(spaGroundDetail, vSpaGround.xy * 0.020).a;
          float green = smoothstep(0.07, 0.43, vSpaGround.w);
          vec3 turf = mix(spaDampGrass, spaMeadow, smoothstep(0.12,0.86,field));
          turf = mix(turf, spaSoil, smoothstep(0.78,0.99,field));
          vec3 ground = mix(spaSoil, turf, green);
          diffuseColor.rgb = mix(ground, diffuseColor.rgb, vSpaGround.z * (1.0 - 0.88 * green));
          diffuseColor.rgb *= (0.82 + 0.36 * field) * (1.0 + (blade.b-0.5)*1.38*spaNear);
          vec3 grain = blade.rgb;
          vec3 pasture = vec3(field);
          ` : `
          vec3 grain = texture2D(spaGroundDetail, vSpaGround.xy * 0.34).rgb;
          vec2 rotated = vec2(vSpaGround.x + vSpaGround.y * 0.63, vSpaGround.y - vSpaGround.x * 0.63);
          vec3 pasture = texture2D(spaGroundDetail, rotated * 0.024).rgb;
          float field = pasture.b;
          float green = smoothstep(0.07, 0.43, vSpaGround.w);
          vec3 turf = mix(spaDampGrass, spaMeadow, smoothstep(0.34, 0.94, vSpaGround.w + (field - 0.5) * 0.55));
          float detail = 1.0 + ((mix(grain.r, grain.g, green) - 0.50) * 0.78 * spaNear) + (pasture.g - 0.50) * 0.48 * (0.35 + 0.65 * spaNear);
          vec3 localGround = mix(spaSoil, turf, green) * detail;
          diffuseColor.rgb = mix(localGround, diffuseColor.rgb * (0.96 + (field - 0.5) * 0.27), vSpaGround.z);
          // Independent broad fields break up the repeated fine grass pattern.
          vec3 fields = texture2D(spaGroundDetail, rotated * 0.0031).rgb;
          float dryPatch = smoothstep(0.37, 0.63, fields.g);
          vec3 tint = mix(vec3(0.86,0.94,0.75), vec3(1.18,1.06,0.83), dryPatch);
          tint = mix(tint, vec3(0.76,0.69,0.59), smoothstep(0.53,0.74,fields.r));
          diffuseColor.rgb *= mix(vec3(1.0), tint, green);
          `}
          // cos(32 degrees) .. cos(28 degrees), broken at the edge by the soil mask.
          float rock = 1.0 - smoothstep(0.848,0.883, vSlopeY + (field-0.5)*0.055);
          vec3 mineral = vec3(0.178,0.169,0.157) * (0.56 + pasture.r * 0.88 + (grain.b-0.5)*spaNear);
          diffuseColor.rgb = mix(diffuseColor.rgb, mineral, rock);
        `);
      if (alpine) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        normal = normalize(normal + mat3(viewMatrix)*vec3(blade.r-0.5,0.0,blade.g-0.5)*green*spaNear);
      `);
    }
    applyAerialPerspective(shader);
    applyBakedWorldLighting(shader, 'world');
  });
}
