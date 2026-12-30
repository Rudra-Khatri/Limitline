import * as THREE from 'three';
import { VALLEY_SUN_DIRECTION } from './valleySky';

/** Shared uniforms for cheap directional sun in-scattering & Rayleigh aerial depth. */
export const aerialPerspective = {
  uSunDir: { value: VALLEY_SUN_DIRECTION.clone() },
  uSunScatter: { value: new THREE.Color(0xffe7c6) },
  uScatterStrength: { value: 0.34 },
  uAerialTint: { value: new THREE.Color(0x6ca8eb) },
  uAerialStrength: { value: 0.30 },
};

export function applyAerialPerspective(shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, aerialPerspective);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vAtmosphereRay;')
    .replace('#include <project_vertex>', /* glsl */ `
      #include <project_vertex>
      vec4 atmoWorld = vec4( transformed, 1.0 );
      #ifdef USE_INSTANCING
        atmoWorld = instanceMatrix * atmoWorld;
      #endif
      atmoWorld = modelMatrix * atmoWorld;
      vAtmosphereRay = atmoWorld.xyz - cameraPosition;
    `);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', /* glsl */ `
      #include <common>
      varying vec3 vAtmosphereRay;
      uniform vec3 uSunDir;
      uniform vec3 uSunScatter;
      uniform float uScatterStrength;
      uniform vec3 uAerialTint;
      uniform float uAerialStrength;
    `)
    .replace('#include <fog_fragment>', /* glsl */ `
      #ifdef USE_FOG
        #ifdef FOG_EXP2
          float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
        #else
          float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
        #endif
        vec3 hazeColor = fogColor;
        if ( uAerialStrength > 0.001 ) {
          hazeColor = mix( hazeColor, uAerialTint, clamp( fogFactor * 1.15, 0.0, 1.0 ) * uAerialStrength );
        }
        if ( uScatterStrength > 0.001 ) {
          float sunDot = max( 0.0, dot( normalize( vAtmosphereRay ), uSunDir ) );
          float s2 = sunDot * sunDot;
          hazeColor += uSunScatter * ( s2 * s2 * 0.62 + s2 * 0.16 ) * uScatterStrength;
        }
        gl_FragColor.rgb = mix( gl_FragColor.rgb, hazeColor, fogFactor );
      #endif
    `);
}
