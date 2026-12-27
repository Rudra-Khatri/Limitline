import * as THREE from 'three';
import { clamp, smoothstep } from '../core/math';
import type { WheelTelemetry } from '../core/types';

type DiscMaterial = THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;

const DISC_NAMES = /(?:^|[_ .])(?:discs?|brakedisc|brake_disc|rotor|amdb11_brake)(?:[_ .]|$)/i;
const RIM_NAMES = /(?:^|[_ .])(?:rim|rims|wheel_rim|barrel)(?:[_ .]|$)/i;
const FALLBACK_RING = new THREE.RingGeometry(0.45, 0.70, 36).rotateY(Math.PI / 2);

export function isBrakeDisc(name: string): boolean {
  return DISC_NAMES.test(name);
}

/** Rotor face temperature can briefly exceed the bulk reading during braking. */
export function brakeSurfaceHeat(bulkTempC: number, powerW: number, previousRise: number, dt: number) {
  const target = clamp(powerW * 0.00215, 0, 520);
  const timeConstant = target > previousRise ? 0.24 : 1.25;
  const rise = dt > 0 ? previousRise + (target - previousRise) * (1 - Math.exp(-dt / timeConstant)) : 0;
  const temperature = bulkTempC + rise;
  return { rise, glow: smoothstep(485, 925, temperature) };
}

export function createBrakeGlow(spin: THREE.Object3D, radius: number, side: number) {
  const discs = new Map<DiscMaterial, DiscMaterial>();
  const rims = new Map<DiscMaterial, DiscMaterial>();
  spin.traverse(object => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    const original = object.material as DiscMaterial;
    if (isBrakeDisc(original.name)) {
      if (!discs.has(original)) discs.set(original, original.clone());
      object.material = discs.get(original)!;
    } else if (RIM_NAMES.test(original.name) && 'emissive' in original) {
      if (!rims.has(original)) rims.set(original, original.clone());
      object.material = rims.get(original)!;
    }
  });
  const materials = [...discs.values()];
  const rimMaterials = [...rims.values()];
  // Where a model has a shared wheel atlas, put an emitter behind the spokes.
  // The depth test keeps the caliper, wheel and body in front of the hot surface.
  const ring = materials.length ? undefined : new THREE.Mesh(FALLBACK_RING, new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1,
  }));
  if (ring) {
    ring.name = 'brake-rotor-glow';
    ring.scale.setScalar(radius);
    ring.position.x = side * radius * 0.27;
    ring.visible = false;
  }
  let rise = 0;
  const color = new THREE.Color();
  return (wheel: WheelTelemetry, dt: number) => {
    const heat = brakeSurfaceHeat(wheel.brakeTempC, wheel.brakePowerW ?? 0, rise, dt);
    rise = heat.rise;
    const glow = heat.glow;
    color.setRGB(1, 0.013 + glow ** 1.4 * 0.11, 0.001 + glow * 0.015);
    for (const material of materials) {
      material.emissive.copy(color);
      material.emissiveIntensity = glow * 2.75;
    }
    // Subtle warm ember bounce onto inner rim barrels at peak brake temperatures.
    const bounce = Math.max(0, glow - 0.25) * 0.42;
    for (const material of rimMaterials) {
      material.emissive.copy(color);
      material.emissiveIntensity = bounce;
    }
    if (ring) {
      ring.visible = glow > 0.018;
      if (ring.visible && !ring.parent) spin.add(ring);
      ring.material.color.copy(color).multiplyScalar(1 + glow * 1.9);
      ring.material.opacity = Math.min(0.92, glow * 1.45);
    }
  };
}
