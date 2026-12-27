import { surfaceAnisotropy } from './realSurfaces';
import { Texture } from 'three';
import { activeMaxAnisotropy } from './textureGenerator';
import type { MeshStandardMaterial, WebGLProgramParametersWithUniforms } from 'three';

// Use radial distance so looking sideways cannot bring distant micro-detail back.
export const normalDetailFade = '1.0 - smoothstep(25.0, 35.0, length(vViewPosition))';

type Surface = (shader: WebGLProgramParametersWithUniforms) => void;
const surfaces = new WeakMap<MeshStandardMaterial, Surface>();

// One compile entry for Standard and Physical. Apply custom surface inputs
// before filtering the final normal, including any normal-map perturbation.
function compileSurface(this: MeshStandardMaterial, shader: WebGLProgramParametersWithUniforms) {
  surfaces.get(this)?.(shader);
  // Custom detail and decal samplers are not exposed as material.map.
  for (const { value } of Object.values(shader.uniforms)) {
    if (value instanceof Texture && !value.isRenderTargetTexture && value.anisotropy !== surfaceAnisotropy(value,activeMaxAnisotropy)) {
      value.anisotropy = surfaceAnisotropy(value,activeMaxAnisotropy);
      value.needsUpdate = true;
    }
  }
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_fragment>', /* glsl */ `
    #if defined( USE_NORMALMAP ) || defined( USE_BUMPMAP )
      float carDetailNear = ${normalDetailFade};
      normal = normalize(mix(nonPerturbedNormal, normal, carDetailNear));
    #endif
    vec3 normalDx = dFdx(normal);
    vec3 normalDy = dFdy(normal);
    float variance = min(0.45 * (dot(normalDx, normalDx) + dot(normalDy, normalDy)), 0.055);
    roughnessFactor = clamp(sqrt(roughnessFactor * roughnessFactor + variance), 0.14, 1.0);
    #include <lights_physical_fragment>
    #ifdef USE_CLEARCOAT
      material.clearcoatRoughness = clamp(sqrt(pow2(material.clearcoatRoughness) + variance), 0.14, 1.0);
    #endif
  `);
}

export function filterCarSpecular(material: MeshStandardMaterial, surface?: Surface): void {
  if (material.onBeforeCompile === compileSurface) return;
  if (surface) surfaces.set(material, surface);
  material.roughness = Math.max(0.14, material.roughness);
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '|geometric-aa';
  material.onBeforeCompile = compileSurface;
  material.needsUpdate = true;
}

// Compose a receiver with the existing material surface under the same compile hook.
export function extendSurface(material: MeshStandardMaterial, key: string, extend: Surface) {
  filterCarSpecular(material);
  const previous = surfaces.get(material);
  const base = material.customProgramCacheKey();
  material.customProgramCacheKey = () => base + '|' + key;
  surfaces.set(material, shader => {
    previous?.(shader);
    extend(shader);
  });
}
