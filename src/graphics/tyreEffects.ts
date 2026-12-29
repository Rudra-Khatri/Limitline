import * as THREE from 'three';
import { smoothstep } from '../core/math';
import type { WheelTelemetry } from '../core/types';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';

export function tyreSlip(wheel: WheelTelemetry): number {
  if (wheel.isLocked) return 1;
  // Calibrated to GT3 slick peak-slip windows (~3.2–7.2° slip angle, ~6–16% slip ratio)
  // so drifts, power oversteer, trail braking, and lockups all lay progressive rubber.
  return Math.max(smoothstep(0.06, 0.16, Math.abs(wheel.slipRatio)),
    smoothstep(0.055, 0.125, Math.abs(wheel.slipAngleRad)));
}

export function wheelOffsets(spec: VehiclePhysicalSpec): THREE.Vector3[] {
  return [
    new THREE.Vector3(-spec.frontTrackM / 2, -spec.cgHeightM, -spec.frontAxleFromCgM),
    new THREE.Vector3(spec.frontTrackM / 2, -spec.cgHeightM, -spec.frontAxleFromCgM),
    new THREE.Vector3(-spec.rearTrackM / 2, -spec.cgHeightM, spec.rearAxleFromCgM),
    new THREE.Vector3(spec.rearTrackM / 2, -spec.cgHeightM, spec.rearAxleFromCgM),
  ];
}

// Both effects carry per-vertex or per-instance coverage through a single draw.
export function useVertexCoverage(material: THREE.MeshBasicMaterial): void {
  material.customProgramCacheKey = () => 'limitline-vertex-coverage';
  material.onBeforeCompile = compileCoverage;
}

function compileCoverage(shader: THREE.WebGLProgramParametersWithUniforms) {
    shader.vertexShader = 'attribute float coverage; varying float vCoverage;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoverage = coverage;');
    shader.fragmentShader = 'varying float vCoverage;\n' +
      shader.fragmentShader.replace('#include <alphatest_fragment>', 'diffuseColor.a *= vCoverage;\n#include <alphatest_fragment>');
}
