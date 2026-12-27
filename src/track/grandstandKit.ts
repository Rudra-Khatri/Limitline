import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function buildGrandstandKit(covered: boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = covered ? 'Cantilever grandstand' : 'Open grandstand';
  const pieces: THREE.BufferGeometry[] = [];
  const tint = new THREE.Color();
  const concrete = 0xa5a9aa, steel = 0x344651, roof = 0xbfcdd2, rail = 0xb9c5cb;
  const add = (geometry: THREE.BufferGeometry, color: number) => {
    const result = geometry.index ? geometry.toNonIndexed() : geometry;
    if (result !== geometry) geometry.dispose();
    const count = result.getAttribute('position').count;
    tint.setHex(color);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) tint.toArray(colors, i * 3);
    result.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    pieces.push(result);
  };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: number) =>
    add(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color);
  const beam = (from: number[], to: number[], width: number, color: number) => {
    const start = new THREE.Vector3().fromArray(from), end = new THREE.Vector3().fromArray(to);
    const delta = end.clone().sub(start);
    const geometry = new THREE.BoxGeometry(width, delta.length(), width);
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
    const center = start.lerp(end, 0.5);
    add(geometry.applyQuaternion(turn).translate(center.x, center.y, center.z), color);
  };

  const width = 25, rows = 10, tread = 0.89, rise = 0.46;
  const front = 5.1, back = front - rows * tread;
  box(width, 0.30, 10.7, 0, 0.13, 0.32, concrete);
  for (const x of [-11.7, -4.3, 4.3, 11.7]) {
    box(0.42, 4.45, 0.42, x, 2.45, back - 0.26, steel);
    beam([x, 0.38, front - 0.51], [x, 4.95, back - 0.24], 0.25, steel);
    beam([x, 0.39, back - 0.26], [x, 3.85, back + 2.2], 0.13, steel);
  }
  for (let row = 0; row < rows; row++) {
    const y = 0.62 + row * rise, z = front - (row + 0.5) * tread;
    box(width - 0.08, 0.17, tread + 0.012, 0, y - 0.09, z, row % 2 ? concrete : 0xb8bbba);
    box(width - 0.10, rise - 0.17, 0.10, 0, y - rise * 0.53, z + tread / 2 - 0.04, concrete);
    for (const x of [-8.0, 0, 8.0]) {
      box(1.18, rise * 0.52, tread * 0.47, x, y + rise * 0.25, z - tread * 0.25, 0x818b91);
      box(1.12, 0.025, 0.078, x, y + 0.022, z + tread * 0.40, 0xc8b779);
    }
    for (const [section, center] of [-10.43, -4.0, 4.0, 10.43].entries()) {
      const count = section === 0 || section === 3 ? 6 : 12;
      for (let seat = 0; seat < count; seat++) {
        const x = center + (seat - (count - 1) / 2) * 0.53;
        const colors = [0x425c79, 0x4c6f90, 0x5b83a0, 0x3a5474];
        const color = colors[(section + Math.floor(row / 3) + (seat % 5 === 0 ? 1 : 0)) % colors.length];
        box(0.455, 0.13, 0.41, x, y + 0.16, z + 0.02, color);
        box(0.453, 0.34, 0.090, x, y + 0.36, z - 0.19, color);
      }
    }
  }
  const top = 0.62 + (rows - 1) * rise;
  box(width, 0.20, 1.24, 0, top - 0.06, back - 0.60, concrete);
  for (const z of [front + 0.02, back - 1.10]) {
    const floor = z > 0 ? 0.60 : top;
    for (let x = -12.25; x < 12.3; x += 1.53) box(0.050, 0.96, 0.05, x, floor + 0.47, z, rail);
    for (const y of [0.45, 0.94]) box(24.6, 0.055, 0.054, 0, floor + y, z, steel);
  }
  for (const x of [-12.42, 12.42]) {
    beam([x, 1.52, front], [x, top + 1, back - 0.96], 0.045, steel);
    for (let row = 0; row < rows; row += 2) box(0.048, 0.98, 0.05, x, 1.09 + rise * row, front - tread * (row + 0.5), rail);
  }

  if (covered) {
    const profile = [[back - 1.02, 7.52], [back + 0.82, 8.36], [0.44, 8.65], [3.98, 8.20], [6.22, 7.62]];
    for (const x of [-11.8, -4.0, 4.0, 11.8]) {
      beam([x, top, back - 0.58], [x, 8.03, back - 0.55], 0.31, steel);
      beam([x, top + 0.29, back - 0.57], [x, 8.40, 1.66], 0.18, steel);
      for (let i = 1; i < profile.length; i++) {
        const [az, ay] = profile[i - 1], [bz, by] = profile[i];
        beam([x, ay - 0.24, az], [x, by - 0.24, bz], 0.135, steel);
      }
    }
    for (let i = 1; i < profile.length; i++) {
      const [az, ay] = profile[i - 1], [bz, by] = profile[i];
      const length = Math.hypot(bz - az, by - ay), angle = -Math.atan2(by - ay, bz - az);
      const panel = new THREE.BoxGeometry(width + 0.56, 0.16, length + 0.025).rotateX(angle)
        .translate(0, (ay + by) / 2, (az + bz) / 2);
      add(panel, i % 2 ? roof : 0xcbd4d6);
      for (let x = -12.30; x < 12.50; x += 1.14) {
        beam([x, ay + 0.095, az], [x, by + 0.095, bz], 0.035, 0x8599a3);
      }
    }
    box(width + 0.56, 0.36, 0.20, 0, 7.54, 6.24, steel);
    box(width + 0.55, 0.10, 0.04, 0, 7.58, 6.35, 0xc2a45d);
  }
  const merged = mergeGeometries(pieces)!;
  pieces.forEach(piece => piece.dispose());
  // Bake cheap vertical + cantilevered-canopy contact AO into grandstand vertex colors
  // so seating tiers, risers, and concrete bases sit grounded with zero SSAO cost.
  const pos = merged.getAttribute('position');
  const col = merged.getAttribute('color');
  const nor = merged.getAttribute('normal');
  const aoAttr = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = nor ? nor.getY(i) : 1;
    const baseAo = 0.72 + 0.28 * THREE.MathUtils.smoothstep(y, 0.0, 1.4);
    const roofAo = covered && y < 7.2 && z < 5.6
      ? 0.64 + 0.36 * THREE.MathUtils.smoothstep(z, back - 0.6, 5.6) * (0.45 + 0.55 * THREE.MathUtils.smoothstep(y, 4.5, 0.5))
      : 1.0;
    const downwardAo = ny < -0.2 ? 0.80 : 1.0;
    const ao = THREE.MathUtils.clamp(baseAo * roofAo * downwardAo, 0.42, 1.0);
    aoAttr[i] = ao;
    col.setXYZ(i, col.getX(i) * ao, col.getY(i) * ao, col.getZ(i) * ao);
  }
  merged.setAttribute('ao', new THREE.Float32BufferAttribute(aoAttr, 1));
  const standMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.67, metalness: 0.14 });
  const mesh = new THREE.Mesh(merged, standMat);
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  return group;
}
