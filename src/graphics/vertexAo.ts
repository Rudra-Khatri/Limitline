import * as THREE from 'three';

export interface CarAoOptions {
  /** Floor Y in the geometry's local coordinate space (default: -spec.cgHeightM). */
  floorY: number;
  /** Wheel centers in vehicle local space [FL, FR, RL, RR]. */
  wheels: readonly THREE.Vector3[];
  frontRadius: number;
  rearRadius: number;
  frontWidth?: number;
  rearWidth?: number;
  /** Optional bounding box of the whole car body in local space. */
  bodyBox?: THREE.Box3;
  /** Set true when baking a wheel/rim/brake geometry centered at a wheel pivot. */
  isWheelLocal?: boolean;
  /** Wheel side (+1 right, -1 left) for wheel-local barrel cavity darkening. */
  wheelSide?: number;
  /** Wheel axis alignment ('x' for standard LIMITLINE space). */
  wheelAxis?: 'x' | 'z';
  /** Wheel radius for wheel-local rim AO. */
  wheelRadius?: number;
  /** Minimum AO floor so shadowed creases keep readable detail. */
  minAo?: number;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** Exact rounded-box SDF (Inigo Quilez) for the chassis/underbody occluder. */
function sdBox(
  px: number, py: number, pz: number,
  cx: number, cy: number, cz: number,
  hx: number, hy: number, hz: number,
): number {
  const qx = Math.abs(px - cx) - hx;
  const qy = Math.abs(py - cy) - hy;
  const qz = Math.abs(pz - cz) - hz;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  const oz = Math.max(qz, 0);
  return Math.hypot(ox, oy, oz) + Math.min(Math.max(qx, Math.max(qy, qz)), 0);
}

/** Cylinder SDF for each wheel occluding arches, suspension, and sidepods. */
function sdWheel(
  px: number, py: number, pz: number,
  wx: number, wy: number, wz: number,
  radius: number, halfWidth: number,
  axisZ: boolean,
): number {
  const da = Math.abs(axisZ ? pz - wz : px - wx) - halfWidth;
  const dr = Math.hypot(py - wy, axisZ ? px - wx : pz - wz) - radius;
  return Math.min(Math.max(dxOr(da), dr), 0) + Math.hypot(Math.max(da, 0), Math.max(dr, 0));
}

function dxOr(v: number): number { return v; }

/**
 * Computes fast analytic SDF-based vertex ambient occlusion once on CPU at load/build time.
 * Zero per-frame GPU cost, zero SSAO post-processing pass, zero stacked MeshPhysicalMaterial hacks.
 *
 * Writes baked AO into the geometry's `color` attribute (preserving/multiplying any
 * existing vertex color data so tinted meshes retain their albedo hue).
 */
export function bakeCarVertexAo(geometry: THREE.BufferGeometry, options: CarAoOptions): void {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return;

  let nor = geometry.getAttribute('normal');
  if (!nor) {
    geometry.computeVertexNormals();
    nor = geometry.getAttribute('normal');
  }

  const count = pos.count;
  const existingColor = geometry.getAttribute('color');
  const colors = new Float32Array(count * 3);
  const minAo = options.minAo ?? (options.isWheelLocal ? 0.30 : 0.24);

  if (options.isWheelLocal) {
    const rMax = Math.max(0.12, options.wheelRadius ?? 0.33);
    const side = options.wheelSide ?? 1;
    const axisZ = options.wheelAxis === 'z';
    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const axialCoord = axisZ ? z : x;
      const axialNor = axisZ ? nor.getZ(i) : nor.getX(i);
      const radialCoord = axisZ ? x : z;
      const radial = Math.hypot(y, radialCoord) / rMax;
      const axialOut = clamp((axialCoord * side + 0.14) / 0.28, 0, 1);
      const outwardFace = clamp(axialNor * side * 0.5 + 0.5, 0, 1);
      const barrelShade = 0.42 + 0.58 * axialOut;
      const hubShade = 0.62 + 0.38 * clamp(radial * 1.15, 0, 1);
      const floorContact = 0.72 + 0.28 * clamp((y + rMax) / (rMax * 0.85), 0, 1);
      const ao = clamp(barrelShade * (0.76 + 0.24 * outwardFace) * hubShade * floorContact, minAo, 1);
      if (existingColor) {
        colors[i * 3] = existingColor.getX(i) * ao;
        colors[i * 3 + 1] = existingColor.getY(i) * ao;
        colors[i * 3 + 2] = existingColor.getZ(i) * ao;
      } else {
        colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = ao;
      }
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return;
  }

  const floorY = options.floorY;
  const fRad = options.frontRadius;
  const rRad = options.rearRadius;
  const fHalfW = (options.frontWidth ?? 0.30) * 0.5;
  const rHalfW = (options.rearWidth ?? 0.34) * 0.5;
  const axisZ = options.wheelAxis === 'z';

  const box = options.bodyBox ?? new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute);
  const cx = (box.min.x + box.max.x) * 0.5;
  const cz = (box.min.z + box.max.z) * 0.5;
  const bodyHx = Math.max(axisZ ? 1.20 : 0.45, (box.max.x - box.min.x) * (axisZ ? 0.38 : 0.34));
  const bodyHz = Math.max(axisZ ? 0.45 : 1.20, (box.max.z - box.min.z) * (axisZ ? 0.34 : 0.38));
  const bodyHy = Math.max(0.18, (box.max.y - floorY) * 0.26);
  const bodyCy = floorY + bodyHy + 0.08;

  const wheels = options.wheels;
  const sampleSdf = (x: number, y: number, z: number, skipSelfBox: boolean): number => {
    let d = y - floorY;
    for (let w = 0; w < wheels.length; w++) {
      const wc = wheels[w];
      const front = w < 2;
      const dw = sdWheel(x, y, z, wc.x, wc.y, wc.z, front ? fRad : rRad, front ? fHalfW : rHalfW, axisZ);
      if (dw < d) d = dw;
    }
    if (!skipSelfBox) {
      const db = sdBox(x, y, z, cx, bodyCy, cz, bodyHx, bodyHy, bodyHz);
      if (db < d) d = db;
    }
    return d;
  };

  const stepH = [0.06, 0.16, 0.34, 0.62];
  const stepW = [0.42, 0.30, 0.18, 0.10];

  for (let i = 0; i < count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    let nx = nor.getX(i);
    let ny = nor.getY(i);
    let nz = nor.getZ(i);
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-4) {
      nx /= nLen; ny /= nLen; nz /= nLen;
    } else {
      nx = 0; ny = 1; nz = 0;
    }

    const selfDist = sdBox(px, py, pz, cx, bodyCy, cz, bodyHx, bodyHy, bodyHz);
    const skipBox = selfDist < 0.08;
    let occ = 0;
    for (let s = 0; s < 4; s++) {
      const h = stepH[s];
      const d = sampleSdf(px + nx * h, py + ny * h, pz + nz * h, skipBox);
      occ += Math.max(0, h - d) / h * stepW[s];
    }

    const heightAboveFloor = py - floorY;
    const lowProximity = 1 - clamp(heightAboveFloor / 0.52, 0, 1);
    const downward = clamp(-ny * 0.65 + 0.35, 0, 1);
    const underbodyOcc = lowProximity * lowProximity * (0.28 + 0.50 * downward);

    let archOcc = 0;
    for (let w = 0; w < wheels.length; w++) {
      const wc = wheels[w];
      const front = w < 2;
      const rad = front ? fRad : rRad;
      const halfW = front ? fHalfW : rHalfW;
      const dw = sdWheel(px, py, pz, wc.x, wc.y, wc.z, rad, halfW, axisZ);
      if (dw < 0.24) {
        const proximity = 1 - clamp(Math.max(0, dw) / 0.24, 0, 1);
        const inward = clamp(((px - wc.x) * nx + (py - wc.y) * ny + (pz - wc.z) * nz) < 0 ? 1 : 0.45, 0, 1);
        archOcc = Math.max(archOcc, proximity * proximity * 0.62 * inward);
      }
    }

    const rearMost = axisZ ? box.min.x : box.max.z;
    const rearDist = axisZ ? px - rearMost : rearMost - pz;
    const isRearHalf = axisZ ? px < cx - bodyHx * 0.4 : pz > cz + bodyHz * 0.4;
    const lateralAbs = Math.abs(axisZ ? pz : px);
    const diffuserOcc = (isRearHalf && rearDist < 0.72 && heightAboveFloor < 0.40)
      ? (1 - clamp(heightAboveFloor / 0.40, 0, 1)) * (1 - clamp(lateralAbs / 0.95, 0, 1)) * 0.34
      : 0;

    // Recesses below the cockpit rim receive little sky irradiance.
    const longitudinal = Math.abs(axisZ ? px : pz);
    const cockpit = (1 - clamp((lateralAbs - 0.18) / 0.21, 0, 1))
      * (1 - clamp((longitudinal - 0.40) / 0.38, 0, 1))
      * (1 - clamp((heightAboveFloor - 0.45) / 0.30, 0, 1));
    const skyLift = ny > 0.45 && heightAboveFloor > 0.48 ? 0.08 : 0;
    const ao = clamp(1 - Math.max(occ * 0.85, archOcc) - underbodyOcc * 0.72 - diffuserOcc - cockpit * 0.38 + skyLift, minAo, 1);

    if (existingColor) {
      colors[i * 3] = existingColor.getX(i) * ao;
      colors[i * 3 + 1] = existingColor.getY(i) * ao;
      colors[i * 3 + 2] = existingColor.getZ(i) * ao;
    } else {
      colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = ao;
    }
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/**
 * Guarantees a white `color` attribute exists on any geometry sharing a
 * `vertexColors: true` material so drivers never bind (0, 0, 0) black.
 */
export function ensureVertexColorAttribute(geometry: THREE.BufferGeometry, value = 1): void {
  if (geometry.hasAttribute('color')) return;
  const pos = geometry.getAttribute('position');
  if (!pos) return;
  const data = new Float32Array(pos.count * 3);
  data.fill(value);
  geometry.setAttribute('color', new THREE.BufferAttribute(data, 3));
}

