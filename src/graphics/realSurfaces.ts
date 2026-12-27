import * as THREE from 'three';
import { activeCapAllTerrain, activeMaxAnisotropy, activeTerrainAnisotropy } from './textureGenerator';

export type Scan = { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture };
const names = ['asphalt_track','asphalt_pit','grass','rock','gravel'] as const;
type Name = typeof names[number];
export const scans: Partial<Record<Name, Scan>> = {};
let loading: Promise<void> | undefined;

export function surfaceAnisotropy(
  texture: THREE.Texture,
  maximum: number,
  terrainLimit = activeTerrainAnisotropy,
  capAllTerrain = activeCapAllTerrain,
) {
  const isTerrain = Boolean(texture.userData.terrainScan || (capAllTerrain && texture.userData.terrain));
  return isTerrain ? Math.min(terrainLimit, maximum) : maximum;
}

export function syncLoadedSurfaceAnisotropy(): void {
  for (const scan of Object.values(scans)) {
    if (!scan) continue;
    for (const tex of [scan.map, scan.normalMap, scan.roughnessMap]) {
      const target = surfaceAnisotropy(tex, activeMaxAnisotropy);
      if (tex.anisotropy !== target) {
        tex.anisotropy = target;
        tex.needsUpdate = true;
      }
    }
  }
}

export function loadSurfaces() {
  const loader = new THREE.TextureLoader();
  async function load(name:Name, suffix:string) {
    const texture = await loader.loadAsync('/textures/real/' + name + '_' + suffix + '.jpg');
    texture.name = name + '_' + suffix;
    texture.colorSpace = suffix === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.userData.terrainScan = !name.startsWith('asphalt');
    texture.anisotropy = surfaceAnisotropy(texture,activeMaxAnisotropy);
    return texture;
  }
  return loading ??= Promise.all(names.map(async name => {
    const [map,normalMap,roughnessMap] = await Promise.all([
      load(name,'diff'), load(name,'nor_gl'), load(name,name === 'grass' ? 'rough' : 'arm'),
    ]);
    scans[name] = {map,normalMap,roughnessMap};
  })).then(() => undefined);
}
