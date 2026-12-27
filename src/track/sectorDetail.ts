import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer';

const point = new THREE.Vector3(), matrix = new THREE.Matrix4();
type Update = (camera: THREE.Vector3, reduced: boolean, frustum: THREE.Frustum) => void;

// Pit patches share attribute buffers. Reassemble each source grid once before
// merging nearby tiles, otherwise the same vertices would be copied nine times.
function mergeTerrain(group: THREE.Group) {
  const grids = new Map<THREE.BufferAttribute, THREE.Mesh[]>();
  for (const tile of group.children) {
    // Only terrain grids store world-space vertices. Water shares this group
    // and needs its own rotation and elevation to stay on the waterline.
    if (!(tile instanceof THREE.Mesh) || !tile.geometry.hasAttribute('spaSurface')) continue;
    const key = tile.geometry.attributes.position;
    if (!grids.has(key)) grids.set(key, []);
    grids.get(key)!.push(tile);
  }
  const sectors = new Map<string, { parts: THREE.BufferGeometry[]; material: THREE.Material | THREE.Material[] }>();
  for (const tiles of grids.values()) {
    const first = tiles[0];
    const geometry = first.geometry;
    if (tiles.length > 1) {
      const indices: number[] = [];
      for (const tile of tiles) indices.push(...tile.geometry.index!.array);
      geometry.setIndex(indices);
    }
    geometry.computeBoundingSphere();
    const { x, z } = geometry.boundingSphere!.center;
    const key = [(first.material as THREE.Material).id, Math.floor(x / 1550), Math.floor(z / 1550)].join('/');
    if (!sectors.has(key)) sectors.set(key, {parts: [], material: first.material});
    sectors.get(key)!.parts.push(geometry);
  }
  for (const tiles of grids.values()) for (const tile of tiles) tile.removeFromParent();
  for (const {parts, material} of sectors.values()) {
    const merged = mergeGeometries(parts);
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = 'Terrain sector';
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

// Keep a single GPU submission per material. Select whole spatial cells, never
// isolated triangles, and retain the original vertices and all shader attributes.
function sectorIndices(mesh: THREE.Mesh, terrain: boolean, barrier: boolean): Update {
  const geometry = mesh.geometry;
  const positions = geometry.attributes.position;
  const original = geometry.index?.array ?? Uint32Array.from({length: positions.count}, (_, i) => i);
  const cells = new Map<number, number[]>();
  const woodland = mesh.name === 'Forest shells';
  const size = terrain || woodland ? 144 : 64;
  for (let i = 0; i < original.length; i += 3) {
    const v = original[i];
    const key = Math.floor(positions.getX(v)/size)*65536 + Math.floor(positions.getZ(v)/size);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key)!.push(v, original[i+1], original[i+2]);
  }
  const sections: { bounds: THREE.Box3; full: Uint32Array; mid: Uint32Array; far: Uint32Array; active: Uint32Array }[] = [];
  for (const indices of cells.values()) {
    const bounds = new THREE.Box3();
    for (const i of indices) bounds.expandByPoint(point.fromBufferAttribute(positions, i));
    const full = Uint32Array.from(indices);
    // Remap the cell locally so simplification cost scales with its vertex
    // count, even when the sector spans a large part of the circuit.
    const simplify = (ratio: number) => {
      if (!MeshoptSimplifier.supported || full.length < 96) return full;
      const compact = full.slice();
      const [remap, count] = MeshoptSimplifier.compactMesh(compact);
      const local = new Float32Array(count * 3);
      const source = new Uint32Array(count);
      for (let j = 0; j < full.length; j++) {
        const v = full[j], k = remap[v];
        source[k] = v;
        point.fromBufferAttribute(positions, v).toArray(local, k * 3);
      }
      const [result] = MeshoptSimplifier.simplify(compact, local, 3,
        Math.floor(full.length * ratio / 3)*3, 0.015, ['LockBorder']);
      for (let i = 0; i < result.length; i++) result[i] = source[result[i]];
      return result;
    };
    const deck = /lane|apron/i.test(mesh.name);
    const mid = terrain || barrier || deck ? simplify(0.55) : full;
    const far = terrain ? simplify(0.12) : barrier || deck ? simplify(0.22) : full;
    sections.push({ bounds, full, mid, far, active: full });
  }
  const index = new THREE.BufferAttribute(new Uint32Array(original), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setIndex(index);
  const empty = new Uint32Array();
  const padded = new THREE.Box3();
  return (eye, reduced, frustum) => {
    let changed = false;
    for (const cell of sections) {
      const distance = reduced ? cell.bounds.distanceToPoint(eye) : 0;
      // Pad by travel and angular drift until the next refresh. Leave the
      // local shadow volume intact and use full geometry for photo captures.
      const outside = reduced && distance > 65 &&
        !frustum.intersectsBox(padded.copy(cell.bounds).expandByScalar(8 + distance * 0.09));
      const next = outside || (!terrain && distance > (woodland ? 2300 : barrier ? 360 : 850)) ? empty :
        distance > 120 ? cell.far : distance > 40 ? cell.mid : cell.full;
      if (next !== cell.active) changed = true;
      cell.active = next;
    }
    if (!changed) return;
    let count = 0;
    for (const cell of sections) {
      index.array.set(cell.active, count);
      count += cell.active.length;
    }
    geometry.setDrawRange(0, count);
    if (!count) return;
    index.clearUpdateRanges();
    index.addUpdateRange(0, count);
    index.needsUpdate = true;
  };
}

// Compact visible instances in-place, keeping colours paired with transforms.
function instanceDetail(mesh: THREE.InstancedMesh, barrier: boolean): Update {
  const count = mesh.count;
  const matrices = mesh.instanceMatrix.array.slice();
  const colors = mesh.instanceColor?.array.slice();
  const reach = new Float32Array(count);
  const centers = new Float32Array(count * 3);
  mesh.computeBoundingSphere();
  for (let i = 0; i < count; i++) {
    matrix.fromArray(matrices, i*16).premultiply(mesh.matrixWorld);
    point.setFromMatrixPosition(matrix).toArray(centers, i*3);
    const scale = matrix.getMaxScaleOnAxis();
    if (barrier) {
      if (mesh.name === 'Tyre wall rubber crowns') reach[i] = 40;
      else if (
        mesh.name === 'Debris barrier pockets' ||
        mesh.name === 'Debris barrier splice plates' ||
        mesh.name === 'Debris barrier splice bolts' ||
        mesh.name === 'Catch fence hardware' ||
        mesh.name === 'Catch fence turnbuckles' ||
        mesh.name === 'Catch fence turnbuckle wires'
      ) reach[i] = 75;
      else if (
        mesh.name === 'Debris barrier concrete' ||
        mesh.name === 'FIA debris catch fencing' ||
        mesh.name === 'FIA debris catch fencing (windowed)' ||
        mesh.name === 'Catch fence stanchions' ||
        mesh.name === 'Catch fence top rail' ||
        mesh.name === 'Catch fence window frames'
      ) reach[i] = 360;
      else reach[i] = 120;
    } else {
      reach[i] = scale < 1 ? 40 : scale < 6 ? 120 : 420 + scale;
    }
  }
  // Barrier parts are stored in track order. Skip runs outside every
  // member's existing visibility radius before checking individual posts.
  const blockSize = 32;
  const blocks: THREE.Box3[] = [];
  for (let start = 0; start < count; start += blockSize) {
    const bounds = new THREE.Box3();
    let radius = 0;
    for (let i = start; i < Math.min(count, start + blockSize); i++) {
      bounds.expandByPoint(point.fromArray(centers, i * 3));
      radius = Math.max(radius, reach[i]);
    }
    blocks.push(bounds.expandByScalar(radius));
  }
  const slots = Uint32Array.from({ length: count }, (_, i) => i);
  const attributes = [mesh.instanceMatrix];
  if (mesh.instanceColor) attributes.push(mesh.instanceColor);
  for (const attribute of attributes) attribute.setUsage(THREE.DynamicDrawUsage);
  return (eye, reduced) => {
    let visible = 0;
    let changed = false;
    for (let block = 0; block < blocks.length; block++) {
      if (reduced && !blocks[block].containsPoint(eye)) continue;
      const end = Math.min(count, (block + 1) * blockSize);
      for (let i = block * blockSize; i < end; i++) {
        if (reduced && point.fromArray(centers, i*3).distanceToSquared(eye) > reach[i] ** 2) continue;
        if (slots[visible] !== i || visible >= mesh.count) {
          changed = true;
          slots[visible] = i;
          for (let j=0;j<16;j++) mesh.instanceMatrix.array[visible*16+j] = matrices[i*16+j];
          if (colors && mesh.instanceColor) {
            for (let j=0;j<3;j++) mesh.instanceColor.array[visible*3+j] = colors[i*3+j];
          }
        }
        visible++;
      }
    }
    mesh.count = visible;
    if (!changed) return;
    // A culled mesh may still have an upload pending. Cover the entire
    // visible prefix so it is always valid on its next draw.
    for (const attribute of attributes) {
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, visible * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  };
}

export async function prepareSectorDetail(root: THREE.Group) {
  await MeshoptSimplifier.ready;
  const terrain = root.getObjectByName('Mapped circuit terrain') ?? root.getObjectByName('Spa and Ardennes terrain');
  if (terrain instanceof THREE.Group) mergeTerrain(terrain);
  root.updateWorldMatrix(true, true);
  const updates: Update[] = [];
  // Small authored props have independent anchors. Keep the large stands
  // and crossing silhouettes beyond the point where signs become subpixel.
  root.traverse(node => {
    if (!node.userData.studioVenueId && node.parent?.name !== 'Overhead sponsor gantries') return;
    const bounds = new THREE.Box3().setFromObject(node);
    const extent = bounds.getSize(point).length();
    if (extent > 60 || bounds.isEmpty()) return;
    const limit = extent < 25 ? 150 : 260;
    updates.push((eye, reduced) => { node.visible = !reduced || bounds.distanceToPoint(eye) < limit; });
  });
  const barriers = root.getObjectByName('Safety barriers');
  root.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const barrier = mesh.parent === barriers;
    if (mesh instanceof THREE.InstancedMesh) {
      if (mesh.count > 60 && (mesh.name === 'Forest edge trees' || barrier || mesh.name === 'Venue fixtures' ||
          mesh.parent?.name === 'Team garages and pit lane signals')) updates.push(instanceDetail(mesh, barrier));
      return;
    }
    if (barrier || mesh.name === 'Forest shells' || mesh.name === 'Terrain sector' ||
        /^(GP asphalt|GP kerbs|GP runoff|Track edge paint|Mapped Spa pit lane|Pit lane foundations and shoulders|Paved garage apron|Pit lane markings)$/.test(mesh.name)) {
      updates.push(sectorIndices(mesh, mesh.name === 'Terrain sector', barrier));
    }
  });
  const last = new THREE.Vector3(Infinity,Infinity,Infinity);
  const rotation = new THREE.Quaternion();
  const frustum = new THREE.Frustum(), clip = new THREE.Matrix4();
  let fov = 0, aspect = 0;
  let previous = false;
  return (camera: THREE.PerspectiveCamera, reduced: boolean) => {
    const eye = camera.position;
    if (previous === reduced && (!reduced || (last.distanceToSquared(eye) < 36 &&
        Math.abs(rotation.dot(camera.quaternion)) > 0.9998 && Math.abs(camera.fov - fov) < 1 &&
        aspect === camera.aspect))) return;
    rotation.copy(camera.quaternion);
    aspect = camera.aspect;
    fov = camera.fov;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    previous = reduced;
    last.copy(eye);
    for (const update of updates) update(eye, reduced, frustum);
  };
}
