import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export interface PhotoSample {
  target: THREE.WebGLRenderTarget;
  weight: number;
}

/** Average independently tone-mapped subpixel samples so bright edges retain their coverage. */
export function renderPhotoSamples(
  renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, width: number, height: number,
  count: number, render: (sample: PhotoSample) => void,
): boolean {
  const gl = renderer.getContext();
  if (!gl.getExtension('EXT_color_buffer_float')) return false;
  const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false });
  const material = new THREE.RawShaderMaterial({
    uniforms: { frame: { value: target.texture } },
    depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: `
      precision highp float;
      attribute vec3 position;
      attribute vec2 uv;
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position, 1.0); }
    `,
    fragmentShader: `
      precision highp float;
      uniform sampler2D frame;
      varying vec2 vUv;
      void main() { gl_FragColor = vec4(texture2D(frame, vUv).rgb, 1.0); }
    `,
  });
  const quad = new FullScreenQuad(material);
  const projection = camera.projectionMatrix.clone();
  const shadowAuto = renderer.shadowMap.autoUpdate;
  try {
    renderer.setRenderTarget(target);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
    const clear = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0, 0);
    renderer.clear(true, false, false);
    renderer.setClearColor(clear, alpha);
    const sample = { target, weight: 1 / count };
    for (let index = 0; index < count; index++) {
      // A centered, rotated rank-1 lattice spans the pixel in both axes.
      const jx = (index + 0.5) / count - 0.5;
      const jy = ((index * (count === 4 ? 3 : 5)) % count + 0.5) / count - 0.5;
      camera.projectionMatrix.elements[8] = projection.elements[8] - 2 * jx / width;
      camera.projectionMatrix.elements[9] = projection.elements[9] - 2 * jy / height;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      render(sample);
      renderer.shadowMap.autoUpdate = false;
    }
    renderer.setRenderTarget(null);
    quad.render(renderer);
    return true;
  } finally {
    renderer.setRenderTarget(null);
    camera.projectionMatrix.copy(projection);
    camera.projectionMatrixInverse.copy(projection).invert();
    renderer.shadowMap.autoUpdate = shadowAuto;
    target.dispose();
    material.dispose();
    quad.dispose();
  }
}
