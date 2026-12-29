import { activeMaxAnisotropy } from '../graphics/textureGenerator';
import { ClampToEdgeWrapping, MirroredRepeatWrapping, SRGBColorSpace, Texture, Vector2 } from 'three';

export interface Artwork {
  image: Blob;
  width: number;
  height: number;
  zoom: number;
  x: number;
  y: number;
  opacity: number;
  badge: boolean;
  hideDecals: boolean;
}

export async function importArtwork(file: File): Promise<Artwork> {
  if (file.size > 32 * 1024 * 1024) throw Error('Choose an image under 32 MB.');
  const source = await createImageBitmap(file).catch(() => {
    throw Error('Cannot read this image. Try PNG, JPEG or WebP.');
  });
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 4096 / Math.max(source.width, source.height));
  const width = canvas.width = Math.max(1, Math.round(source.width * scale));
  const height = canvas.height = Math.max(1, Math.round(source.height * scale));
  try {
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, width, height);
  } finally { source.close(); }
  const image = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('Image conversion failed.'))));
  return { image, width, height, zoom: 100, x: 0, y: 0, opacity: 100, badge: false, hideDecals: true };
}

export function artworkLayer() {
  let current: Blob | undefined;
  let pending: Promise<void> = Promise.resolve();
  const uniforms = {
    artMap: { value: null as Texture | null },
    artSize: { value: new Vector2() },
    artOffset: { value: new Vector2() },
    artStrength: { value: 0 },
    artBadge: { value: false },
  };
  function update(art?: Artwork, redraw?: () => void): Promise<void> {
    if (art?.image !== current) {
      current = art?.image;
      const previous = uniforms.artMap.value;
      previous?.dispose();
      previous?.image.close();
      uniforms.artMap.value = null;
      pending = art
        ? createImageBitmap(art.image, { imageOrientation: 'flipY' }).then(bitmap => {
            if (current !== art.image || uniforms.artMap.value) {
              bitmap.close();
              return;
            }
            const texture = new Texture(bitmap);
            texture.colorSpace = SRGBColorSpace;
            texture.wrapS = texture.wrapT = art.badge ? ClampToEdgeWrapping : MirroredRepeatWrapping;
            texture.anisotropy = activeMaxAnisotropy;
            texture.needsUpdate = true;
            uniforms.artMap.value = texture;
            redraw?.();
          }).catch(console.error)
        : Promise.resolve();
    }
    uniforms.artStrength.value = art ? art.opacity / 100 : 0;
    if (!art) return pending;
    const unit = art.zoom / 100 / (art.badge ? Math.max(art.width, art.height) : Math.min(art.width, art.height));
    uniforms.artSize.value.set(art.width * unit, art.height * unit);
    uniforms.artOffset.value.set(art.x, art.y).multiplyScalar(0.01);
    uniforms.artBadge.value = art.badge;
    return pending;
  }
  return { uniforms, update };
}

// Vehicle axes are right, up, rear. Each face has its own upright projection.
export const artworkShader = `
uniform sampler2D artMap;
uniform vec2 artSize, artOffset;
uniform float artStrength;
uniform bool artBadge;
vec4 artFace(vec2 point, float span) {
  vec2 uv = 0.5 + (point / span - artOffset) / artSize;
  vec4 texel = texture2D(artMap, uv);
  if (artBadge && any(greaterThan(abs(uv - 0.5), vec2(0.5)))) texel.a = 0.0;
  return vec4(texel.rgb * texel.a, texel.a);
}
vec3 applyArt(vec3 base, vec3 p, vec3 n) {
  if (artStrength <= 0.0) return base;
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(dot(w, vec3(1.0)), 0.00001);
  float h = p.y - 0.15;
  vec4 side = artFace(vec2(-p.z * sign(p.x), h), 0.94);
  vec4 top = artFace(vec2(p.x, -p.z - 1.35), artBadge ? 1.05 : 2.0);
  vec4 end = artFace(vec2(p.x * sign(p.z), h), 1.0);
  vec4 ink = (side * w.x + top * w.y + end * w.z) * artStrength;
  return base * (1.0 - ink.a) + ink.rgb;
}
float artInkAlpha(vec3 p, vec3 n) {
  if (artStrength <= 0.0) return 0.0;
  vec3 w = pow(abs(n), vec3(4.0));
  w /= max(dot(w, vec3(1.0)), 0.00001);
  float h = p.y - 0.15;
  float side = artFace(vec2(-p.z * sign(p.x), h), 0.94).a;
  float top = artFace(vec2(p.x, -p.z - 1.35), artBadge ? 1.05 : 2.0).a;
  float end = artFace(vec2(p.x * sign(p.z), h), 1.0).a;
  return clamp((side * w.x + top * w.y + end * w.z) * artStrength, 0.0, 1.0);
}`;
