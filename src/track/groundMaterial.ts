import { scans } from '../graphics/realSurfaces';
import { scannedGround, type TurfOptions } from './scannedGround';
import { alpineMeadow } from '../graphics/textureGenerator';
import { filterCarSpecular } from '../graphics/specularAntialiasing';
import * as THREE from 'three';
import { applyAerialPerspective } from '../graphics/atmosphere';
import { applyBakedWorldLighting } from './bakedLighting';

export function createGroundMaterial(
  coverTexture: THREE.Texture,
  cliffTexture?: THREE.Texture,
  alpine = false,
  valley = false,
  turf?: TurfOptions,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map: scans.grass?.map ?? (alpine ? alpineMeadow() : coverTexture), vertexColors: true, roughness: 0.96, metalness: 0.0 });
  const grass = scans.grass, other = valley ? scans.rock : scans.gravel;
  material.customProgramCacheKey = () => grass && other ? (valley ? 'scanned-valley' : 'scanned-verge') : alpine ? 'alpine-verge' : cliffTexture ? 'ground-cover-with-cliffs' : 'ground-cover';
  filterCarSpecular(material, shader => {
    if (grass) shader.uniforms.groundMacro = {value:alpineMeadow()};
    if (cliffTexture) shader.uniforms.cliffMap = { value: cliffTexture };

    const varyings = `
      varying vec2 vGroundCover;
      varying float vGroundDist;
      #ifdef GROUND_CLIFFS
        varying vec2 vBroadGroundUv;
        varying vec3 vCliffUv;
        varying vec2 vCliffBlend;
      #endif
    `;
    const defines = cliffTexture && !grass ? '#define GROUND_CLIFFS' : '';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        ${defines}
        ${varyings}
        attribute vec2 groundCover;
        #ifdef GROUND_CLIFFS
          attribute float cliffBlend;
        #endif
      `)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGroundCover = groundCover;
        #ifdef GROUND_CLIFFS
          vBroadGroundUv = vec2(
            position.x + position.z * 0.42 + position.y * 0.51,
            position.z - position.x * 0.23 - position.y * 0.68
          ) / 56.0;
          float layers = position.y + position.x * 0.14 - position.z * 0.075;
          layers += 31.0 * sin(position.x * 0.0035 + position.z * 0.0023);
          vCliffUv = vec3(position.x / 153.0, layers / 96.0, position.z / 133.0);
          float direction = abs(normal.x) / max(0.001, abs(normal.x) + abs(normal.z));
          vCliffBlend = vec2(cliffBlend, smoothstep(0.27, 0.73, direction));
        #endif
      `)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vGroundDist = -mvPosition.z;
      `);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        ${defines}
        ${varyings}
        #ifdef GROUND_CLIFFS
          uniform sampler2D cliffMap;
        #endif
      `);
    if (grass && other) {
      scannedGround(shader, grass, other, valley ? 'valley' : 'verge', turf);
    } else {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <map_fragment>', `
          #ifdef USE_MAP
            // The packed texture contains soil, grass, and mossy ground in its RGB channels.
            float groundNear = 1.0 - smoothstep(32.0, 175.0, vGroundDist);
            ${alpine ? `
            vec4 blade = texture2D(map, vMapUv);
            vec3 detail = vec3(1.0 + (blade.b-0.5)*1.38*groundNear);
            ` : `
            vec3 grains = texture2D(map, vMapUv).rgb;
            float greenery = mix(grains.g, grains.b, vGroundCover.y);
            float surface = mix(grains.r, greenery, vGroundCover.x);
            vec3 detail = vec3(1.0 + (surface - 0.502) * mix(0.76, 1.10, vGroundCover.x) * (0.28 + 0.72 * groundNear));
            `}
            #ifdef GROUND_CLIFFS
              float broadCover = texture2D(map, vBroadGroundUv).b;
              detail *= 1.0 + (broadCover - 0.5) * 0.62 * vGroundCover.x;
              if (vCliffBlend.x > 0.01) {
                vec3 front = texture2D(cliffMap, vCliffUv.xy).rgb;
                vec3 side = texture2D(cliffMap, vCliffUv.zy + vec2(0.71, 0.35)).rgb;
                vec3 rock = mix(front, side, vCliffBlend.y);
                detail = mix(detail, 1.0 + (rock - vec3(0.20, 0.20, 0.21)) * 1.38, vCliffBlend.x);
              }
            #endif
            diffuseColor.rgb *= detail * mix(1.0, 0.80, vGroundCover.x);
          #endif
        `);
      if (alpine) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        normal = normalize(normal + mat3(viewMatrix)*vec3(blade.r-0.5,0.0,blade.g-0.5)*vGroundCover.x*groundNear);
      `);
    }
    applyAerialPerspective(shader);
    applyBakedWorldLighting(shader, 'world');
  });
  return material;
}
