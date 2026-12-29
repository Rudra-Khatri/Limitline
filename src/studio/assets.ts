import { setModelTextureSpaces } from '../graphics/textureSpaces';
import { circuitCatalog, circuitAsset, isStand, loadCircuitModel, modelRow, foundation } from '../track/circuitAssets';
import * as THREE from 'three';
import { MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAX_ASSET_BYTES, studioId, type StudioAsset, type StudioProp } from './project';
import { applySceneryTransform } from './placement';
import type { AssetFootprint } from './sceneryLayout';
import { buildGrandstandKit } from '../track/grandstandKit';

export const scenery = {
  ...circuitCatalog,
  pine: { name: 'Pine tree', category: 'Nature', file: 'nature/PineTree_1.glb', height: 12, color: '#75a985' },
  oak: { name: 'Broadleaf tree', category: 'Nature', file: 'nature/CommonTree_1.glb', height: 9, color: '#a1bf7b' },
  birch: { name: 'Autumn birch', category: 'Nature', file: 'nature/BirchTree_Autumn_2.glb', height: 11, color: '#d1a96d' },
  bush: { name: 'Bush', category: 'Nature', file: 'nature/Bush_1.glb', height: 1.7, color: '#90b38d' },
  rock: { name: 'Basalt rock', category: 'Nature', file: 'nature/Rock_Moss_3.glb', height: 2.5, color: '#a1a6ae' },
  house: { name: 'Trackside house', category: 'Buildings', file: 'buildings/House1.glb', height: 8, color: '#dfa389' },
  building: { name: 'Paddock building', category: 'Buildings', file: 'buildings/Building2_Small.glb', height: 12, color: '#c2a8dc' },
  barrier: { name: 'Concrete barrier', category: 'Track furniture', file: '', height: 1, color: '#aebdc7' },
  tyre: { name: 'Tyre stack', category: 'Track furniture', file: '', height: 1.1, color: '#767e89' },
  cone: { name: 'Traffic cone', category: 'Track furniture', file: '', height: 0.65, color: '#f29364' },
  stand: { name: 'Covered grandstand', category: 'Buildings', file: '', height: 8.8, color: '#96bdd0' },
  'open-stand': { name: 'Open grandstand', category: 'Buildings', file: '', height: 5.7, color: '#96aebd' },
} as const;

type SceneryId = keyof typeof scenery;
const modelExtensions = /\.(glb|gltf|obj|fbx|stl|ply)$/i;
export const assetAccept = '.glb,.gltf,.obj,.fbx,.stl,.ply,.bin,.mtl,.png,.jpg,.jpeg,.webp,.tga,.bmp,.gif';

export function describeAsset(id: string, assets: readonly StudioAsset[]) {
  if (circuitAsset(id)) return circuitCatalog[id];
  if (Object.hasOwn(scenery, id)) return scenery[id as SceneryId];
  return { name: assets.find(asset => asset.id === id)?.name ?? 'Missing asset', category: 'My assets',
    height: 6, color: '#dfc58c' };
}

export function assetFromFiles(files: File[]): StudioAsset {
  const models = files.filter(file => modelExtensions.test(file.name));
  if (models.length !== 1) {
    throw new Error('Select one model and its companion files. Models can be GLB, glTF, OBJ, FBX, STL or PLY.');
  }
  if (files.reduce((total, file) => total + file.size, 0) > MAX_ASSET_BYTES) {
    throw new Error('The model and its companion files must total 80 MB or less.');
  }
  if (new Set(files.map(file => file.name.toLowerCase())).size !== files.length) {
    throw new Error('Give each companion file a unique name.');
  }
  const fileName = models[0].name;
  return {
    id: studioId(), name: fileName.replace(modelExtensions, '').slice(0, 60), fileName,
    files: files.map(file => ({ name: file.name, data: file })),
  };
}

export function assetsFromFiles(files: File[]): StudioAsset[] {
  const models = files.filter(file => modelExtensions.test(file.name));
  if (models.length <= 1) return [assetFromFiles(files)];
  const companions = files.filter(file => !modelExtensions.test(file.name));
  return models.map(model => {
    const stem = model.name.replace(modelExtensions, '').toLowerCase();
    const hasDependencies = /\.(gltf|obj|fbx)$/i.test(model.name);
    const dependencies = hasDependencies ? companions.filter(file => !/\.mtl$/i.test(file.name) ||
      file.name.toLowerCase() === `${stem}.mtl` || models.filter(item => /\.obj$/i.test(item.name)).length === 1) : [];
    return assetFromFiles([model, ...dependencies]);
  });
}

function makeKitProp(id: string): THREE.Group {
  if (id === 'stand' || id === 'open-stand') return buildGrandstandKit(id === 'stand');
  const group = new THREE.Group();
  const box = (x: number, y: number, z: number, width: number, height: number, depth: number, color: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth),
      new THREE.MeshStandardMaterial({ color, roughness: 0.82 }));
    mesh.position.set(x, y, z);
    group.add(mesh);
  };
  if (id === 'barrier') {
    box(0, 0.16, 0, 3.2, 0.32, 0.6, 0x8e9b9e);
    box(0, 0.58, 0, 3.2, 0.70, 0.38, 0xabb6b3);
    box(0, 0.73, 0.195, 3.15, 0.13, 0.015, 0xd39a57);
  } else if (id === 'tyre') {
    const geometry = new THREE.TorusGeometry(0.36, 0.13, 9, 20);
    const material = new THREE.MeshStandardMaterial({ color: 0x292f32, roughness: 0.92 });
    for (let i = 0; i < 4; i++) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = 0.13 + i * 0.245;
      group.add(mesh);
    }
  } else if (id === 'cone') {
    box(0, 0.035, 0, 0.52, 0.07, 0.52, 0x26282b);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.208, 0.58, 20),
      new THREE.MeshStandardMaterial({ color: 0xe86d32, roughness: 0.64 }));
    mesh.position.y = 0.36;
    group.add(mesh);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.099, 0.124, 0.09, 20),
      new THREE.MeshStandardMaterial({ color: 0xe5e5cf, roughness: 0.64 }));
    band.position.y = 0.414;
    group.add(band);
  }
  return group;
}

async function parseModel(asset: StudioAsset): Promise<THREE.Object3D> {
  const manager = new THREE.LoadingManager();
  const urls = new Map<string, string>();
  const failures = new Set<string>();
  manager.onError = url => failures.add(url);
  for (const file of asset.files) urls.set(file.name.toLowerCase(), URL.createObjectURL(file.data));
  manager.setURLModifier(url => {
    if (/^(blob:|data:)/i.test(url)) return url;
    const name = url.replaceAll('\\', '/').split('/').at(-1)!;
    const local = urls.get(decodeURIComponent(name).toLowerCase());
    if (!local) {
      failures.add(name);
      return 'data:application/octet-stream;base64,';
    }
    return local;
  });
  const source = asset.files.find(file => file.name === asset.fileName)?.data;
  if (!source) throw new Error('The source model is missing.');
  const ext = asset.fileName.split('.').at(-1)?.toLowerCase();
  let object: THREE.Object3D;
  let complete!: () => void;
  const allTextures = new Promise<void>(resolve => { complete = resolve; });
  manager.onLoad = complete;
  manager.itemStart('model');
  try {
    if (ext === 'glb' || ext === 'gltf') {
      const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
      object = (await loader.parseAsync(await source.arrayBuffer(), '')).scene;
    } else if (ext === 'obj') {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      const loader = new OBJLoader(manager);
      const mtl = asset.files.find(file => /\.mtl$/i.test(file.name));
      if (mtl) {
        const { MTLLoader } = await import('three/addons/loaders/MTLLoader.js');
        const materials = new MTLLoader(manager).parse(await mtl.data.text(), '');
        loader.setMaterials(materials);
      }
      object = loader.parse(await source.text());
    } else if (ext === 'fbx') {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      object = new FBXLoader(manager).parse(await source.arrayBuffer(), '');
    } else {
      const blob = await source.arrayBuffer();
      const geometry = ext === 'stl'
        ? new (await import('three/addons/loaders/STLLoader.js')).STLLoader().parse(blob)
        : new (await import('three/addons/loaders/PLYLoader.js')).PLYLoader().parse(blob);
      if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
      object = new THREE.Mesh(geometry,
        new THREE.MeshStandardMaterial({ color: 0xd5dcde, roughness: 0.78, vertexColors: geometry.hasAttribute('color') }));
      if (ext === 'stl') object.rotation.x = -Math.PI / 2;
    }
    manager.itemEnd('model');
    await allTextures;
    if (failures.size > 0) {
      disposeStudioObjects(object);
      throw new Error('A model dependency could not be loaded. Select its textures and companion files together.');
    }
    setModelTextureSpaces(object);
    return object;
  } finally {
    for (const url of urls.values()) URL.revokeObjectURL(url);
  }
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  return Math.floor((geometry.index?.count ?? geometry.getAttribute('position')?.count ?? 0) / 3);
}

export function countAssetTriangles(object: THREE.Object3D): number {
  let total = 0;
  object.traverse(node => {
    if (node instanceof THREE.Mesh) total += triangleCount(node.geometry);
  });
  return total;
}

export function disposeStudioObjects(...objects: THREE.Object3D[]): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  for (const object of objects) object.traverse(node => {
    if (!(node instanceof THREE.Mesh) && !(node instanceof THREE.Line) && !(node instanceof THREE.Points)) return;
    if (node instanceof THREE.InstancedMesh) node.dispose();
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
}

export function simplifyGeometry(source: THREE.BufferGeometry, percent: number): THREE.BufferGeometry {
  if (percent >= 100 || !MeshoptSimplifier.supported || triangleCount(source) <= 4) return source;
  const geometry = source.index ? source : mergeVertices(source);
  const positions = geometry.getAttribute('position');
  const vertices = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i++) {
    vertices[i * 3] = positions.getX(i);
    vertices[i * 3 + 1] = positions.getY(i);
    vertices[i * 3 + 2] = positions.getZ(i);
  }
  const indices = Uint32Array.from(geometry.index!.array);
  const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: indices.length, materialIndex: 0 }];
  const output: number[] = [];
  const result = new THREE.BufferGeometry();
  for (const group of groups) {
    const original = indices.subarray(group.start, group.start + group.count);
    const target = Math.max(3, Math.floor(original.length * percent / 300) * 3);
    const reduced = original.length > target
      ? MeshoptSimplifier.simplify(original, vertices, 3, target, percent >= 75 ? 0.018 : 0.075,
        percent >= 50 ? [] : ['Permissive'])[0]
      : original;
    result.addGroup(output.length, reduced.length, group.materialIndex);
    for (const index of reduced) output.push(index);
  }
  if (output.length === 0 || output.length >= indices.length) {
    if (geometry !== source) geometry.dispose();
    result.dispose();
    return source;
  }
  const compactIndices = Uint32Array.from(output);
  const [remap, count] = MeshoptSimplifier.compactMesh(compactIndices);
  result.setIndex(new THREE.BufferAttribute(count > 65536 ? compactIndices : Uint16Array.from(compactIndices), 1));
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    const { itemSize, normalized } = attribute;
    const ArrayType = attribute.array.constructor as new (length: number) => typeof attribute.array;
    const compact = new THREE.BufferAttribute(new ArrayType(count * itemSize), itemSize, normalized);
    for (let i = 0; i < remap.length; i++) {
      if (remap[i] >= count) continue;
      for (let j = 0; j < itemSize; j++) compact.setComponent(remap[i], j, attribute.getComponent(i, j));
    }
    result.setAttribute(name, compact);
  }
  if (geometry !== source) geometry.dispose();
  return result;
}

function normalizeProp(source: THREE.Object3D): THREE.Group {
  const bounds = new THREE.Box3().setFromObject(source);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  if (!Number.isFinite(size.lengthSq()) || size.lengthSq() < 1e-8) throw new Error('The model has no usable geometry.');
  const divisor = size.y > size.length() * 0.035 ? size.y : Math.max(size.x, size.z);
  const base = new THREE.Group();
  base.position.set(-center.x, -bounds.min.y, -center.z);
  base.add(source);
  const unit = new THREE.Group();
  unit.scale.setScalar(1 / divisor);
  unit.add(base);
  return unit;
}

export interface AssetVariant {
  object: THREE.Group;
  original: number;
  triangles: number;
  footprint: AssetFootprint;
}

export class StudioModels {
  private readonly sources = new Map<string, Promise<AssetVariant>>();
  private readonly variants = new Map<string, Promise<AssetVariant>>();
  private disposed = false;

  constructor(private readonly assets: readonly StudioAsset[]) {}

  private async load(id: string): Promise<AssetVariant> {
    const info = circuitAsset(id);
    if (info && (isStand(id) || info.category === 'World Circuits')) {
      await Promise.all([loadCircuitModel(id),loadCircuitModel(id,true)]);
      const object = modelRow(id,1,1)!;
      object.scale.setScalar(1/info.height);
      const original = countAssetTriangles(object);
      return {object,original,triangles:original,footprint:{width:info.width/info.height,depth:info.depth/info.height,height:1}};
    }
    const entry = Object.hasOwn(scenery, id) ? scenery[id as SceneryId] : undefined;
    const supplied = this.assets.find(asset => asset.id === id);
    const object = entry
      ? entry.file ? (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
        .loadAsync(`${import.meta.env.BASE_URL}assets/${entry.file}`)).scene : makeKitProp(id)
      : supplied ? await parseModel(supplied) : undefined;
    if (!object) throw new Error('This asset is missing from the library.');
    try {
      if (entry) setModelTextureSpaces(object);
      if (info) object.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        const map = node.material.map;
        if (map) { map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8; map.needsUpdate = true; }
      });
      const original = countAssetTriangles(object);
      if (original < 1) throw new Error('The model contains no polygon meshes.');
      if (original > 2_000_000) throw new Error('Use a model with at most two million triangles.');
      object.traverse(node => {
        if (node instanceof THREE.SkinnedMesh || node instanceof THREE.InstancedMesh ||
            node instanceof THREE.Mesh && Object.keys(node.geometry.morphAttributes).length) {
          throw new Error('Export the model as a static mesh before importing it.');
        }
        if (node instanceof THREE.Light || node instanceof THREE.Camera) node.visible = false;
        if (node instanceof THREE.Mesh) node.receiveShadow = true;
      });
      const normalized = normalizeProp(object);
      const { x, y, z } = new THREE.Box3().setFromObject(normalized).getSize(new THREE.Vector3());
      return { object: normalized, original, triangles: original, footprint: { width: x, depth: z, height: y } };
    } catch (error) {
      disposeStudioObjects(object);
      throw error;
    }
  }

  get(id: string, percent: number): Promise<AssetVariant> {
    if (!this.sources.has(id)) {
      const source = this.load(id);
      this.sources.set(id, source);
      void source.then(asset => { if (this.disposed) disposeStudioObjects(asset.object); }, () => this.sources.delete(id));
    }
    const source = this.sources.get(id)!;
    if (percent >= 100) return source;
    const key = `${id}:${percent}`;
    if (!this.variants.has(key)) {
      const promise = Promise.all([source, MeshoptSimplifier.ready]).then(([src]) => {
        const object = src.object.clone(true);
        const processed = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
        object.traverse(node => {
          if (!(node instanceof THREE.Mesh)) return;
          const geometry = node.geometry;
          if (!processed.has(geometry)) processed.set(geometry, simplifyGeometry(geometry, percent));
          node.geometry = processed.get(geometry)!;
        });
        if (this.disposed) for (const [original, reduced] of processed) if (original !== reduced) reduced.dispose();
        return { ...src, object, triangles: countAssetTriangles(object) };
      });
      this.variants.set(key, promise);
      void promise.catch(() => this.variants.delete(key));
    }
    return this.variants.get(key)!;
  }

  dispose(): void {
    this.disposed = true;
    const loads = [...this.sources.values(), ...this.variants.values()];
    void Promise.allSettled(loads).then(results => {
      disposeStudioObjects(...results.flatMap(result => result.status === 'fulfilled' ? [result.value.object] : []));
    });
    this.sources.clear();
    this.variants.clear();
  }
}

export function placeStudioProp(asset: AssetVariant, prop: StudioProp, y: number,
  terrain?: (x:number,z:number)=>number): THREE.Group {
  const mounted = new THREE.Group();
  mounted.add(asset.object.clone(true));
  applySceneryTransform(mounted, prop, y, prop.height);
  if (terrain && (isStand(prop.assetId) || circuitAsset(prop.assetId) || ['house','building'].includes(prop.assetId))) {
    const width = asset.footprint.width * prop.height, depth = asset.footprint.depth * prop.height;
    const rise = isStand(prop.assetId) ? 0.16 : circuitAsset(prop.assetId) ? 0.045 : 0.1;
    mounted.userData.deck = {width,depth,rise};
    foundation(mounted,prop,width,depth,terrain,rise);
  }
  return mounted;
}

function propMatrix(prop: StudioProp, y: number): THREE.Matrix4 {
  const position = new THREE.Vector3(prop.x, y + prop.lift, prop.z);
  const rotation = new THREE.Euler(THREE.MathUtils.degToRad(prop.pitch ?? 0), THREE.MathUtils.degToRad(prop.yaw),
    THREE.MathUtils.degToRad(prop.roll ?? 0), 'YXZ');
  const scale = new THREE.Vector3(prop.scaleX ?? 1, prop.scaleY ?? 1, prop.scaleZ ?? 1).multiplyScalar(prop.height);
  return new THREE.Matrix4().compose(position, new THREE.Quaternion().setFromEuler(rotation), scale);
}

export async function addStudioScenery(root: THREE.Group, props: readonly StudioProp[], models: StudioModels,
  groundHeight: (prop: StudioProp) => number, terrain?: (x:number,z:number)=>number): Promise<void> {
  const groups = new Map<AssetVariant, StudioProp[]>();
  for (const prop of props) {
    const asset = await models.get(prop.assetId, prop.detail);
    const group = groups.get(asset);
    if (group) group.push(prop);
    else groups.set(asset, [prop]);
  }
  for (const [asset, group] of groups) {
    const meshes: THREE.Mesh[] = [];
    asset.object.updateMatrixWorld(true);
    asset.object.traverseVisible(node => { if (node instanceof THREE.Mesh) meshes.push(node); });
    const id = group[0].assetId;
    const canInstance = !isStand(id) && circuitAsset(id)?.category !== 'World Circuits' && !['house','building'].includes(id) && group.length > 1 && meshes.every(mesh => {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      return mesh.matrixWorld.determinant() > 0 && materials.every(material => !material.transparent);
    });
    if (!canInstance) {
      for (const prop of group) root.add(placeStudioProp(asset, prop, groundHeight(prop), terrain));
      continue;
    }
    const matrices = group.map(prop => {
      if (!terrain || !circuitAsset(id)) return propMatrix(prop, groundHeight(prop));
      const base = new THREE.Group();
      applySceneryTransform(base, prop, 0, prop.height);
      const y = foundation(base, prop, asset.footprint.width*prop.height, asset.footprint.depth*prop.height, terrain, 0.045);
      root.add(base);
      return propMatrix(prop,y);
    });
    const modelMatrix = new THREE.Matrix4();
    for (const mesh of meshes) {
      const instances = new THREE.InstancedMesh(mesh.geometry, mesh.material, matrices.length);
      for (const [index, matrix] of matrices.entries()) {
        instances.setMatrixAt(index, modelMatrix.multiplyMatrices(matrix, mesh.matrixWorld));
      }
      instances.receiveShadow = mesh.receiveShadow;
      instances.castShadow = mesh.castShadow;
      instances.computeBoundingSphere();
      root.add(instances);
    }
  }
}
