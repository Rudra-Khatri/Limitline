import type * as THREE from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

let loader: KTX2Loader | undefined;
let supported = false;

/** Configure the shared KTX2 transcoder against the active WebGLRenderer. */
export function configureCarKtx2(renderer: THREE.WebGLRenderer): KTX2Loader | undefined {
  if (typeof document === 'undefined') return undefined;
  if (!loader) {
    loader = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`);
  }
  if (!supported) {
    loader.detectSupport(renderer);
    supported = true;
  }
  return loader;
}

/**
 * Return a KTX2Loader for glTF car textures, probing compressed-texture support
 * with an immediately disposed 1×1 canvas if called before SimRenderer exists.
 */
export function getCarKtx2Loader(): KTX2Loader | undefined {
  if (typeof document === 'undefined') return undefined;
  if (loader && supported) return loader;
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const gl = probe.getContext('webgl2') ?? probe.getContext('webgl');
  if (!gl) return undefined;
  try {
    loader ??= new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`);
    const shim = {
      extensions: {
        has: (name: string) => Boolean(gl.getExtension(name)),
        get: (name: string) => gl.getExtension(name),
      },
    } as unknown as THREE.WebGLRenderer;
    loader.detectSupport(shim);
    supported = true;
    return loader;
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
