import { Mesh, NoColorSpace, SRGBColorSpace, Texture, type Object3D } from 'three';

const colors = ['map', 'emissiveMap', 'specularColorMap', 'sheenColorMap'];
const data = ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'bumpMap', 'alphaMap',
  'clearcoatNormalMap', 'clearcoatMap', 'clearcoatRoughnessMap', 'displacementMap',
  'transmissionMap', 'thicknessMap', 'sheenRoughnessMap', 'specularIntensityMap'];

// Imported models can reuse one image for colour and packed scalar channels.
// Split conflicting samplers once at load time, keeping their image data shared.
export function setModelTextureSpaces(root: Object3D) {
  const variants = new Map<Texture, Texture>();
  root.traverse(node => {
    if (!(node instanceof Mesh)) return;
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      for (const slots of [colors, data]) {
        const space = slots === colors ? SRGBColorSpace : NoColorSpace;
        for (const slot of slots) {
          const texture = material[slot];
          if (!(texture instanceof Texture)) continue;
          texture.userData.anisotropic = true;
          if (texture.colorSpace === space) continue;
          let variant = variants.get(texture);
          if (!variant) {
            variant = texture.clone();
            variant.colorSpace = space;
            variant.needsUpdate = true;
            variants.set(texture, variant);
          }
          material[slot] = variant;
        }
      }
    }
  });
}
