import type { Quaternion, Vector3 } from 'three';
import type { VehicleTelemetry } from '../core/types';

// Three's slerp expects a Three quaternion as its argument. Load the plain
// telemetry into the output first, then blend back toward the previous tick.
export function interpolatePose(previousPosition: Vector3, previousOrientation: Quaternion,
  current: VehicleTelemetry, alpha: number, position: Vector3, orientation: Quaternion): void {
  position.copy(current.position);
  orientation.copy(current.orientation);
  if (alpha >= 1 || position.distanceToSquared(previousPosition) >= 4) return;
  position.lerp(previousPosition, 1 - alpha);
  orientation.slerp(previousOrientation, 1 - alpha);
}
