import { MeshDepthMaterial, type Material, type WebGLProgramParametersWithUniforms } from 'three';

type Layout = (shader: WebGLProgramParametersWithUniforms, shadow: boolean) => void;
const layouts = new WeakMap<Material, Layout>();
function compileFoliage(this: Material, shader: WebGLProgramParametersWithUniforms) {
  layouts.get(this)!(shader, this instanceof MeshDepthMaterial);
}

// The depth pass must address exactly the same atlas rectangle as the colour pass.
export function prepareFoliage(material: Material, depth: MeshDepthMaterial, layout: Layout) {
  for (const pass of [material, depth]) {
    layouts.set(pass, layout);
    pass.onBeforeCompile = compileFoliage;
  }
}
