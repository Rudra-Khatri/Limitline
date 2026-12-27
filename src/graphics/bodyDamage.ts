import * as THREE from 'three';
import { smoothstep } from '../core/math';

// A sparse displacement field per crush zone. Rigs share these immutable
// offsets, while each damaged car owns its deformed geometry.
const fields = new WeakMap<THREE.BufferGeometry, Float32Array[]>();
const STRIDE = 7;

function bake(geometry: THREE.BufferGeometry) {
  const p = geometry.attributes.position;
  const n = geometry.attributes.normal;
  const rows: number[][] = Array.from({ length: 6 }, () => []);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const length = Math.abs(z);
    const longitudinal = smoothstep(1.22, 2.48, length);
    const side = smoothstep(.55, 1, Math.abs(x)) * (1 - smoothstep(.45, 1.6, length))
      * (1 - smoothstep(.18, .59, y));
    if (!longitudinal && !side) continue;
    // A single continuous displacement field across all material seams.
    // Limit fold slopes and depth to keep even fully crushed skins in order.
    const phase = 12 * z + 3 * x + 3 * y;
    const ripple = 14 * y + 4 * z;
    const fold = Math.sin(phase), crease = Math.sin(ripple);
    // First-order normal change from the slope of each crease.
    const nx = n?.getX(i) ?? 0, ny = n?.getY(i) ?? 0, nz = n?.getZ(i) ?? 0;
    if (longitudinal) {
      const right = smoothstep(-.82, .82, x);
      const wing = z > 0 ? smoothstep(.4, .78, y) : 0;
      const tilt = .016 * 12 * Math.cos(phase);
      const buckle = Math.sign(z) * .012 * 14 * Math.cos(ripple);
      for (let j = 0; j < 2; j++) {
        const w = longitudinal * (j ? right : 1 - right);
        if (w) rows[(z < 0 ? 0 : 4) + j].push(i, -.045 * x * w,
          (.016 * fold + .048 - .11 * wing) * w, -Math.sign(z) * (.205 + .012 * crease) * w,
          0, nz * buckle * w, -ny * tilt * w);
      }
    }
    if (side) {
      rows[x < 0 ? 2 : 3].push(i, -Math.sign(x) * side * (.085 + .009 * crease),
        .012 * side * crease, 0, 0, nx * Math.sign(x) * .009 * 14 * Math.cos(ripple) * side, 0);
    }
  }
  const result = rows.map(row => Float32Array.from(row));
  fields.set(geometry, result);
  return result;
}

export function bodyDamage(shell: THREE.Object3D) {
  const parts: { mesh: THREE.Mesh; source: THREE.BufferGeometry; zones: Float32Array[] }[] = [];
  shell.traverse(mesh => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const source = mesh.geometry;
    const zones = fields.get(source) ?? bake(source);
    if (zones.some(zone => zone.length)) parts.push({ mesh, source, zones });
  });
  const last = new Uint8Array(6);
  function restore() {
    for (const { mesh, source } of parts) {
      if (mesh.geometry === source) continue;
      mesh.geometry.dispose();
      mesh.geometry = source;
    }
    last.fill(0);
  }
  function update(panels: number[]) {
    for (let j = 0; j < 6; j++) {
      const next = Math.round(panels[j] * 32);
      if (next < last[j]) {
        // Rebuild from factory geometry on repair or replay rewind.
        restore();
        break;
      }
    }
    for (let j = 0; j < 6; j++) {
      const next = Math.round(panels[j] * 32);
      const delta = (next - last[j]) / 32;
      if (!delta) continue;
      last[j] = next;
      for (const { mesh, source, zones } of parts) {
        const offsets = zones[j];
        if (!offsets.length) continue;
        if (mesh.geometry === source) mesh.geometry = source.clone();
        const { position, normal } = mesh.geometry.attributes;
        const p = position.array, n = normal?.array;
        for (let k = 0; k < offsets.length; k += STRIDE) {
          const index = offsets[k] * 3;
          for (let axis = 0; axis < 3; axis++) {
            p[index + axis] += offsets[k + 1 + axis] * delta;
            if (n) n[index + axis] += offsets[k + 4 + axis] * delta;
          }
        }
        position.needsUpdate = true;
        if (normal) normal.needsUpdate = true;
        mesh.geometry.boundingBox = null;
        mesh.geometry.boundingSphere = null;
      }
    }
  }
  return { restore, update };
}
