import * as THREE from 'three';
import type { VehicleTelemetry } from '../core/types';
import type { GroundQueryFn } from '../physics/vehiclePhysics';
import type { DetailedVehicleVisual } from './carConceptVisual';

// Rank the whole field before picking rigs so grid order never consumes the budget.
export class OpponentView {
  private readonly clip = new THREE.Matrix4();
  private readonly frustum = new THREE.Frustum();
  private readonly bounds = new THREE.Sphere(new THREE.Vector3(), 4);
  private readonly eye = new THREE.Vector3();
  private first?: DetailedVehicleVisual;
  private second?: DetailedVehicleVisual;

  begin(camera: THREE.Camera) {
    camera.updateWorldMatrix(true, false);
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.first = this.second = undefined;
  }

  consider(car: DetailedVehicleVisual, position: VehicleTelemetry['position']) {
    const center = this.bounds.center.set(position.x, position.y, position.z);
    const distance = center.distanceTo(this.eye);
    const visible = this.frustum.intersectsSphere(this.bounds);
    // Retain nearby casters just outside the frame.
    car.viewDistance = visible || distance < 8 ? distance : Infinity;
    if (!visible || distance > 21) return;
    if (!this.first || distance < this.first.viewDistance) {
      this.second = this.first;
      this.first = car;
    } else if (!this.second || distance < this.second.viewDistance) this.second = car;
  }

  update(car: DetailedVehicleVisual, state: VehicleTelemetry, dt: number, ground: GroundQueryFn,
    shadows: boolean, spin?: number[]) {
    const distance = car.viewDistance;
    car.selectDetail(distance, car === this.first || car === this.second);
    car.root.visible = distance !== Infinity;
    if (!car.root.visible) {
      car.contactShadow.visible = car.contactShadow.fitted = false;
      return;
    }
    car.updateFromTelemetry(state, dt, ground, shadows, distance > 43, spin);
  }
}
