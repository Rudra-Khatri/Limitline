import { clamp, quatInvRotateVec3, quatRotateVec3, smoothstep, vec3, vec3Dot, vec3Set } from '../core/math';
import type { CollisionMaterial, Quat, Vec3, VehicleImpact } from '../core/types';
import type { VehiclePhysics } from './vehiclePhysics';
import type { VehiclePhysicalSpec } from './vehicleConfig';

type Region = 'frontWing' | 'rearWing' | 'floor' | 0 | 1 | 2 | 3;

export interface CollisionPart {
  x: number;
  y: number;
  z: number;
  halfX: number;
  halfY: number;
  halfZ: number;
  region: Region;
  contactHeightFraction?: number;
}

function part(region: Region, minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number,
  contactHeightFraction?: number): CollisionPart {
  return {
    region, contactHeightFraction,
    x: (minX + maxX) / 2, y: (minY + maxY) / 2, z: (minZ + maxZ) / 2,
    halfX: (maxX - minX) / 2, halfY: (maxY - minY) / 2, halfZ: (maxZ - minZ) / 2,
  };
}

// The larger GT3 boxes include the hood, roof and rear wing. Bumpers and
// sills carry most of the load in an upright contact.
const GT_BUMPER_HEIGHT = 0.32;
const GT_SILL_HEIGHT = 0.26;

export const GT_R_COLLISION_SHAPE: readonly CollisionPart[] = [
  part('frontWing', -1.01, 1.01, -0.36, 0.39, -2.50, -1.08, GT_BUMPER_HEIGHT),
  part('floor', -1.04, 1.04, -0.37, 0.86, -1.08, 1.20, GT_SILL_HEIGHT),
  part('rearWing', -1.02, 1.02, -0.35, 0.85, 1.20, 2.43, GT_BUMPER_HEIGHT),
  part(0, -1.03, -0.70, -0.43, 0.28, -1.71, -1.01),
  part(1, 0.70, 1.03, -0.43, 0.28, -1.71, -1.01),
  part(2, -1.03, -0.70, -0.43, 0.28, 1.08, 1.78),
  part(3, 0.70, 1.03, -0.43, 0.28, 1.08, 1.78),
];

export function getGtCollisionShape(spec: VehiclePhysicalSpec): readonly CollisionPart[] {
  if (spec.id === 'gt-r') return GT_R_COLLISION_SHAPE;
  const veloce = spec.id === 'veloce-gt';
  const height = -spec.cgHeightM;
  const wheels = [-spec.frontAxleFromCgM, spec.rearAxleFromCgM].flatMap((z, axle) => {
    const halfTrack = (axle === 0 ? spec.frontTrackM : spec.rearTrackM) / 2;
    const halfWidth = axle === 0 ? 0.15 : 0.155;
    const radius = axle === 0 ? spec.tyreRadiusFrontM : spec.tyreRadiusRearM;
    return [-halfTrack, halfTrack].map((x, side) => part((axle * 2 + side) as 0 | 1 | 2 | 3,
      x - halfWidth, x + halfWidth, height, height + radius * 2, z - radius, z + radius));
  });
  if (spec.gtBody) {
    const [front, rear, width, roof] = spec.gtBody;
    return [
      part('frontWing', -width * 0.96, width * 0.96, height + 0.08, height + roof * 0.56,
        -front, -spec.frontAxleFromCgM, GT_BUMPER_HEIGHT),
      part('floor', -width, width, height + 0.09, height + roof,
        -spec.frontAxleFromCgM, spec.rearAxleFromCgM, GT_SILL_HEIGHT),
      part('rearWing', -width * 0.95, width * 0.95, height + 0.09, height + roof * 0.86,
        spec.rearAxleFromCgM, rear, GT_BUMPER_HEIGHT),
      ...wheels,
    ];
  }
  return [
    part('frontWing', -0.98, 0.98, height + 0.11, height + 0.78, veloce ? -2.42 : -2.51, -1.05, GT_BUMPER_HEIGHT),
    part('floor', -1.02, 1.02, height + 0.13, height + (veloce ? 1.25 : 1.31), -1.05, 1.05, GT_SILL_HEIGHT),
    part('rearWing', -1.01, 1.01, height + 0.13, height + (veloce ? 1.24 : 1.42), 1.05, veloce ? 2.12 : 2.40, GT_BUMPER_HEIGHT),
    ...wheels,
  ];
}

export interface CollisionBox {
  x: number;
  z: number;
  minY: number;
  maxY: number;
  ux: number;
  uz: number;
  halfX: number;
  halfZ: number;
  region: Region;
  contactHeightFraction: number;
}

export interface CollisionContact {
  depth: number;
  nx: number;
  nz: number;
  x: number;
  y: number;
  z: number;
  regionA: Region;
  regionB?: Region;
  barrierMaterial?: 'guardrail' | 'concrete';
}

interface ProjectedShape {
  shape: readonly CollisionPart[];
  pose: [number, number, number, number, number, number, number];
  boxes: CollisionBox[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const projectedShapes = new WeakMap<Vec3, ProjectedShape>();
const localX = vec3(1, 0, 0);
const localY = vec3(0, 1, 0);
const localZ = vec3(0, 0, 1);
const right = vec3();
const up = vec3();
const back = vec3();

export function projectCarShape(position: Vec3, orientation: Quat, shape: readonly CollisionPart[]): ProjectedShape {
  let projected = projectedShapes.get(position);
  if (projected?.shape === shape) {
    const p = projected.pose;
    if (p[0] === position.x && p[1] === position.y && p[2] === position.z &&
      p[3] === orientation.x && p[4] === orientation.y && p[5] === orientation.z && p[6] === orientation.w) return projected;
  } else {
    projected = {
      shape, pose: [0, 0, 0, 0, 0, 0, 0], minX: 0, maxX: 0, minZ: 0, maxZ: 0,
      boxes: shape.map(({ region }) => ({
        x: 0, z: 0, minY: 0, maxY: 0, ux: 1, uz: 0, halfX: 0, halfZ: 0, region, contactHeightFraction: 0.5,
      })),
    };
    projectedShapes.set(position, projected);
  }
  const pose = projected.pose;
  pose[0] = position.x;
  pose[1] = position.y;
  pose[2] = position.z;
  pose[3] = orientation.x;
  pose[4] = orientation.y;
  pose[5] = orientation.z;
  pose[6] = orientation.w;
  quatRotateVec3(right, orientation, localX);
  quatRotateVec3(up, orientation, localY);
  quatRotateVec3(back, orientation, localZ);
  const rightLength = Math.hypot(right.x, right.z);
  const ux = rightLength > 0.001 ? right.x / rightLength : 1;
  const uz = rightLength > 0.001 ? right.z / rightLength : 0;
  const upU = Math.abs(up.x * ux + up.z * uz);
  const upV = Math.abs(-up.x * uz + up.z * ux);
  const backU = Math.abs(back.x * ux + back.z * uz);
  const backV = Math.abs(-back.x * uz + back.z * ux);
  const upright = smoothstep(0.45, 0.85, up.y);
  projected.minX = projected.minZ = Infinity;
  projected.maxX = projected.maxZ = -Infinity;
  for (let i = 0; i < shape.length; i++) {
    const p = shape[i];
    const box = projected.boxes[i];
    const centerY = position.y + right.y * p.x + up.y * p.y + back.y * p.z;
    const halfY = Math.abs(right.y) * p.halfX + Math.abs(up.y) * p.halfY + Math.abs(back.y) * p.halfZ;
    box.x = position.x + right.x * p.x + up.x * p.y + back.x * p.z;
    box.z = position.z + right.z * p.x + up.z * p.y + back.z * p.z;
    box.minY = centerY - halfY;
    box.maxY = centerY + halfY;
    box.contactHeightFraction = 0.5 + ((p.contactHeightFraction ?? 0.5) - 0.5) * upright;
    box.ux = ux;
    box.uz = uz;
    box.halfX = rightLength * p.halfX + upU * p.halfY + backU * p.halfZ;
    box.halfZ = upV * p.halfY + backV * p.halfZ;
    const extentX = supportRadius(box, 1, 0);
    const extentZ = supportRadius(box, 0, 1);
    projected.minX = Math.min(projected.minX, box.x - extentX);
    projected.maxX = Math.max(projected.maxX, box.x + extentX);
    projected.minZ = Math.min(projected.minZ, box.z - extentZ);
    projected.maxZ = Math.max(projected.maxZ, box.z + extentZ);
  }
  return projected;
}

export function supportRadius(box: CollisionBox, x: number, z: number): number {
  return Math.abs(box.ux * x + box.uz * z) * box.halfX + Math.abs(-box.uz * x + box.ux * z) * box.halfZ;
}

// A face has a range along the tangent. A corner has a single support point.
const faceTolerance = 0.015;

export function supportFaceOffset(box: CollisionBox, nx: number, nz: number): number {
  const u = nx * box.ux + nz * box.uz;
  const v = nz * box.ux - nx * box.uz;
  return (Math.abs(v) < faceTolerance ? 0 : Math.sign(v) * u * box.halfZ) -
    (Math.abs(u) < faceTolerance ? 0 : Math.sign(u) * v * box.halfX);
}

export function supportFaceRadius(box: CollisionBox, nx: number, nz: number): number {
  const u = Math.abs(nx * box.ux + nz * box.uz);
  const v = Math.abs(nz * box.ux - nx * box.uz);
  return (u < faceTolerance ? v * box.halfX : 0) + (v < faceTolerance ? u * box.halfZ : 0);
}

function intersectBoxes(a: CollisionBox, b: CollisionBox, contact: CollisionContact): boolean {
  if (a.minY >= b.maxY || b.minY >= a.maxY) return false;
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  let depth = Infinity;
  let nx = 0;
  let nz = 0;
  for (let axis = 0; axis < 4; axis++) {
    const box = axis < 2 ? a : b;
    const x = axis % 2 ? -box.uz : box.ux;
    const z = axis % 2 ? box.ux : box.uz;
    const signed = dx * x + dz * z;
    const overlap = supportRadius(a, x, z) + supportRadius(b, x, z) - Math.abs(signed);
    if (overlap <= 0) return false;
    if (overlap < depth) {
      depth = overlap;
      const sign = signed < 0 ? -1 : 1;
      nx = x * sign;
      nz = z * sign;
    }
  }
  if (depth <= contact.depth) return false;
  const faceA = a.z * nx - a.x * nz + supportFaceOffset(a, -nx, -nz);
  const faceB = b.z * nx - b.x * nz + supportFaceOffset(b, nx, nz);
  const radiusA = supportFaceRadius(a, nx, nz);
  const radiusB = supportFaceRadius(b, nx, nz);
  const tangent = 0.5 * (Math.max(faceA - radiusA, faceB - radiusB) + Math.min(faceA + radiusA, faceB + radiusB));
  const normal = 0.5 * (nx * (a.x + b.x) + nz * (a.z + b.z) - supportRadius(a, nx, nz) + supportRadius(b, nx, nz));
  contact.depth = depth;
  contact.nx = nx;
  contact.nz = nz;
  contact.x = nx * normal - nz * tangent;
  const bottom = Math.max(a.minY, b.minY);
  const top = Math.min(a.maxY, b.maxY);
  contact.y = bottom + (top - bottom) * 0.5 * (a.contactHeightFraction + b.contactHeightFraction);
  contact.z = nz * normal + nx * tangent;
  contact.regionA = a.region;
  contact.regionB = b.region;
  return true;
}

const strike = vec3();
function accumulate(previous: number, severity: number) {
  return previous + (1 - previous) * severity;
}

function damagePart(car: VehiclePhysics, region: Region, energyJ: number, x: number, y: number, z: number): void {
  if (car.assists.carDamage === false || energyJ <= 2400) return;
  // Energy above the bumper allowance in joules. Saturating crush curves
  // keep repeated impacts bounded. The 0.7 factor sets the game severity.
  const energy = .7 * (energyJ - 2400);
  const crush = -Math.expm1(-energy / 65000);
  const bent = -Math.expm1(-Math.max(0, energy - 9000) / 115000);
  vec3Set(strike, x, y, z);
  quatInvRotateVec3(strike, car.orientation, strike);
  const d = car.damage;
  const wheel = typeof region === 'number';
  const end = wheel ? (region < 2 ? 0 : 4) : region === 'frontWing' ? 0 : region === 'rearWing' ? 4 : 2;
  const side = wheel ? (region % 2 ? 1 : -1) : clamp(strike.x / .85, -1, 1);
  const part = end === 0 ? 'frontWing' : end === 4 ? 'rearWing' : 'floor';
  d[part] = accumulate(d[part], crush * (wheel ? .38 : 1));
  for (let i = 0; i < 2; i++) {
    const weight = 1 - Math.max(0, i ? -side : side);
    d.panels[end + i] = accumulate(d.panels[end + i], crush * weight);
    const axle = end === 2 ? (strike.z < 0 ? 0 : 2) : end / 2;
    const transfer = wheel ? 1 : end === 2 ? .65 * smoothstep(.25, 1.3, Math.abs(strike.z)) : .36 + .44 * Math.abs(side);
    d.suspension[axle + i] = accumulate(d.suspension[axle + i], bent * weight * transfer);
  }
}

const axisNA = vec3(), axisNB = vec3(), axisTA = vec3(), axisTB = vec3();
const inertiaNA = vec3(), inertiaNB = vec3(), inertiaTA = vec3(), inertiaTB = vec3();

function inverseInertia(car: VehiclePhysics, axis: Vec3, out: Vec3): void {
  quatInvRotateVec3(out, car.orientation, axis);
  out.x /= car.spec.inertiaPitch;
  out.y /= car.spec.inertiaYaw;
  out.z /= car.spec.inertiaRoll;
  quatRotateVec3(out, car.orientation, out);
}

function applyImpulse(car: VehiclePhysics, inverseMass: number, nx: number, nz: number,
  normal: number, tangent: number, inertiaN: Vec3, inertiaT: Vec3): void {
  car.velocity.x += (nx * normal - nz * tangent) * inverseMass;
  car.velocity.z += (nz * normal + nx * tangent) * inverseMass;
  car.angularVelocity.x += inertiaN.x * normal + inertiaT.x * tangent;
  car.angularVelocity.y += inertiaN.y * normal + inertiaT.y * tangent;
  car.angularVelocity.z += inertiaN.z * normal + inertiaT.z * tangent;
}

function canRecordImpact(car: VehiclePhysics, impulse: number): boolean {
  const { time, impact } = car.telemetry;
  return !impact || time - impact.time >= 0.075 || impulse > impact.normalImpulseNs * 1.55;
}

function recordScrape(car: VehiclePhysics, contact: CollisionContact, material: CollisionMaterial,
  tangentSpeed: number, frictionImpulse: number, side = 1): void {
  if (Math.abs(tangentSpeed) < 2.5 || frictionImpulse < 2) return;
  const { time } = car.telemetry;
  const { x, y, z } = contact;
  const nx = contact.nx * side;
  const nz = contact.nz * side;
  const intensity = clamp(Math.sqrt(frictionImpulse * Math.abs(tangentSpeed) / 1400), 0, 1);
  const scrape = car.telemetry.collisionScrape;
  if (!scrape) {
    car.telemetry.collisionScrape = { time, intensity, speedMs: tangentSpeed, material, x, y, z, nx, nz };
    return;
  }
  scrape.intensity = time - scrape.time < 0.065 ? Math.max(intensity, scrape.intensity * 0.92) : intensity;
  scrape.time = time;
  scrape.speedMs = tangentSpeed;
  scrape.material = material;
  scrape.x = x;
  scrape.y = y;
  scrape.z = z;
  scrape.nx = nx;
  scrape.nz = nz;
}

export function resolveContact(a: VehiclePhysics, contact: CollisionContact, b?: VehiclePhysics, staticB = false): void {
  const { nx, nz, x, y, z, depth, regionA, regionB } = contact;
  const invA = 1 / (a.spec.dryMassKg + a.powertrain.fuelKg);
  const invB = b && !staticB ? 1 / (b.spec.dryMassKg + b.powertrain.fuelKg) : 0;
  const invMass = invA + invB;
  const ax = x - a.position.x;
  const ay = y - a.position.y;
  const az = z - a.position.z;
  const bx = b ? x - b.position.x : 0;
  const by = b ? y - b.position.y : 0;
  const bz = b ? z - b.position.z : 0;
  const correction = Math.max(0, depth - 0.004) * (b ? 0.93 : 1) / invMass;
  a.position.x += nx * correction * invA;
  a.position.z += nz * correction * invA;
  if (b && invB) {
    b.position.x -= nx * correction * invB;
    b.position.z -= nz * correction * invB;
  }

  // Contact velocity is V + ω × r. The same lever arms transform impulses
  // back into angular velocity through each car's world-space inverse inertia.
  vec3Set(axisNA, ay * nz, az * nx - ax * nz, -ay * nx);
  vec3Set(axisNB, by * nz, bz * nx - bx * nz, -by * nx);
  const closingSpeed = -(a.velocity.x * nx + a.velocity.z * nz + vec3Dot(a.angularVelocity, axisNA) -
    (b ? b.velocity.x * nx + b.velocity.z * nz + vec3Dot(b.angularVelocity, axisNB) : 0));
  if (closingSpeed <= 0) return;
  vec3Set(axisTA, ay * nx, -az * nz - ax * nx, ay * nz);
  vec3Set(axisTB, by * nx, -bz * nz - bx * nx, by * nz);
  const tangentSpeed = a.velocity.z * nx - a.velocity.x * nz + vec3Dot(a.angularVelocity, axisTA) -
    (b ? b.velocity.z * nx - b.velocity.x * nz + vec3Dot(b.angularVelocity, axisTB) : 0);

  inverseInertia(a, axisNA, inertiaNA);
  inverseInertia(a, axisTA, inertiaTA);
  let kn = invMass + vec3Dot(axisNA, inertiaNA);
  let kt = invMass + vec3Dot(axisTA, inertiaTA);
  let knt = vec3Dot(axisNA, inertiaTA);
  if (b && invB) {
    inverseInertia(b, axisNB, inertiaNB);
    inverseInertia(b, axisTB, inertiaTB);
    kn += vec3Dot(axisNB, inertiaNB);
    kt += vec3Dot(axisTB, inertiaTB);
    knt += vec3Dot(axisNB, inertiaTB);
  }

  const tyre = typeof regionA === 'number' || typeof regionB === 'number';
  const material = tyre ? 'tyre' : b ? 'bodywork' : contact.barrierMaterial ?? 'concrete';
  // A hard strike drives damaged bodywork against the rail and increases drag.
  const railFriction = 0.29 + 0.34 * smoothstep(5, 25, closingSpeed);
  const friction = material === 'tyre' ? 0.62 : material === 'concrete' ? 0.48 : material === 'guardrail' ? railFriction : 0.35;
  const rebound = clamp((closingSpeed - 1.2) * 0.035, 0, 1) *
    (tyre ? 0.14 : material === 'guardrail' ? 0.09 : 0.06);
  const normalChange = closingSpeed * (1 + rebound);

  // First test for sticking, then solve at the friction limit for a sliding
  // contact. The cross term keeps friction from pushing the contact back in.
  const determinant = kn * kt - knt * knt;
  let normalImpulse = (normalChange * kt + tangentSpeed * knt) / determinant;
  let tangentImpulse = (-tangentSpeed * kn - normalChange * knt) / determinant;
  if (normalImpulse < 0 || Math.abs(tangentImpulse) > friction * normalImpulse) {
    const direction = Math.sign(tangentImpulse);
    const opposingCoupling = -direction * knt;
    const ratio = direction * (opposingCoupling > 0 ? Math.min(friction, kn * 0.5 / opposingCoupling) : friction);
    normalImpulse = normalChange / (kn + ratio * knt);
    tangentImpulse = normalImpulse * ratio;
  }
  applyImpulse(a, invA, nx, nz, normalImpulse, tangentImpulse, inertiaNA, inertiaTA);
  if (b && invB) applyImpulse(b, invB, nx, nz, -normalImpulse, -tangentImpulse, inertiaNB, inertiaTB);

  if (!b) recordScrape(a, contact, material, tangentSpeed, Math.abs(tangentImpulse));
  else if (material === 'bodywork') {
    recordScrape(a, contact, material, tangentSpeed, Math.abs(tangentImpulse));
    if (invB) recordScrape(b, contact, material, tangentSpeed, Math.abs(tangentImpulse), -1);
  }
  if (closingSpeed >= 0.55) {
    const recordA = canRecordImpact(a, normalImpulse);
    const recordB = b && invB && canRecordImpact(b, normalImpulse);
    if (recordA || recordB) {
      const impact: VehicleImpact = { time: a.telemetry.time, x, y, z, nx, nz, material, barrier: !b,
        normalImpulseNs: normalImpulse, tangentialImpulseNs: Math.abs(tangentImpulse),
        closingSpeedMs: closingSpeed, slidingSpeedMs: Math.abs(tangentSpeed) };
      if (recordA) a.telemetry.impact = impact;
      if (b && recordB) b.telemetry.impact = impact;
    }
  }
  if (closingSpeed > 3.5) {
    // Dissipated normal work, shared between two deformable cars.
    const work = .5 * normalImpulse * closingSpeed * (1 - rebound) * (b ? .5 : 1);
    damagePart(a, regionA, work, ax, ay, az);
    if (b && invB && regionB !== undefined) damagePart(b, regionB, work, bx, by, bz);
  }
}

const pairContact: CollisionContact = { depth: 0, nx: 0, nz: 0, x: 0, y: 0, z: 0, regionA: 'floor' };

export function resolveCarPair(a: VehiclePhysics, b: VehiclePhysics, staticB = false): boolean {
  if ((a.position.x - b.position.x) ** 2 + (a.position.z - b.position.z) ** 2 > 6.6 ** 2 ||
      Math.abs(a.position.y - b.position.y) > 2.5) return false;
  const shapeA = projectCarShape(a.position, a.orientation, a.collisionShape);
  const shapeB = projectCarShape(b.position, b.orientation, b.collisionShape);
  if (shapeA.minX >= shapeB.maxX || shapeB.minX >= shapeA.maxX ||
    shapeA.minZ >= shapeB.maxZ || shapeB.minZ >= shapeA.maxZ) return false;

  pairContact.depth = 0;
  for (const boxA of shapeA.boxes) {
    for (const boxB of shapeB.boxes) intersectBoxes(boxA, boxB, pairContact);
  }
  if (!pairContact.depth) return false;
  resolveContact(a, pairContact, b, staticB);
  a.syncCollisionTelemetry();
  if (!staticB) b.syncCollisionTelemetry();
  return true;
}
