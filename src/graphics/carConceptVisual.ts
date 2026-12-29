import * as THREE from 'three';
import { clamp, smoothstep } from '../core/math';
import type { TyreCompoundId, VehicleTelemetry } from '../core/types';
import type { GroundQueryFn } from '../physics/vehiclePhysics';
import { TYRE_COMPOUNDS } from '../physics/vehicleConfig';
import { CarContactShadow } from './carContactShadow';
import type { ImportedVehicleVisual } from './importedCar';
import type { Livery } from './livery';
import { VALLEY_SUN_DIRECTION } from './valleySky';

export interface DetailedVehicleVisualOptions {
  isGhost?: boolean;
  isAi?: boolean;
  importedCar: ImportedVehicleVisual;
  tyreWidths?: readonly [number, number];
}

const DEFAULT_TYRE_WIDTHS: readonly [number, number] = [0.30, 0.31];
const contact = new THREE.Vector3();
const carUp = new THREE.Vector3();
const carBack = new THREE.Vector3();

/**
 * GT3 vehicle visual wrapper managing imported rigs, contact shadows,
 * wheel grounding adjustments, ghost fade, and pit-stop wheel visibility.
 */
export class DetailedVehicleVisual {
  public readonly root = new THREE.Group();
  public readonly contactShadow = new CarContactShadow(this.root);
  private readonly importedCar: ImportedVehicleVisual;
  private pitLift = 0;
  private pitWheelsVisible = true;
  private readonly tyreWidths: readonly [number, number];

  constructor(options: DetailedVehicleVisualOptions) {
    this.importedCar = options.importedCar;
    this.tyreWidths = options.tyreWidths ?? DEFAULT_TYRE_WIDTHS;
    this.root.add(this.importedCar.mount);
    this.root.addEventListener('removed', () => this.importedCar.restoreBody?.());
  }

  private fitTrackContact(telemetry: VehicleTelemetry, queryGround: GroundQueryFn, sunShadows: boolean, distant: boolean): void {
    const { position, quaternion } = this.root;
    const center = queryGround(position.x, position.z, telemetry.trackS, undefined, position.y - 0.35);
    carUp.set(0, 1, 0).applyQuaternion(quaternion);
    carBack.set(0, 0, 1).applyQuaternion(quaternion);

    const bodyShadow = 1 - smoothstep(0.36, 0.98, position.y - center.groundY);
    contact.set(position.x, center.groundY, position.z);
    this.contactShadow.setPatch(0, contact, center.normal, carBack, 1.42, 2.62,
      bodyShadow * (sunShadows ? 0.48 : 0.72));
    // Project a soft shadow away from the sun on presets without a shadow map.
    const shadowOffset = 0.43 / VALLEY_SUN_DIRECTION.y;
    contact.x -= VALLEY_SUN_DIRECTION.x * shadowOffset;
    contact.z -= VALLEY_SUN_DIRECTION.z * shadowOffset;
    contact.y = center.groundY - ((contact.x - position.x) * center.normal.x
      + (contact.z - position.z) * center.normal.z) / Math.max(0.6, center.normal.y);
    this.contactShadow.setPatch(1, contact, center.normal, carBack, 1.33, 2.64,
      sunShadows ? 0 : bodyShadow * 0.36);

    for (let index = 0; index < 4; index++) {
      const front = index < 2;
      const wheel = telemetry.wheels[index];
      contact.copy(this.importedCar.wheelContacts[index]);
      contact.applyQuaternion(quaternion).add(position);
      // At distance one tangent plane is enough for all four contact patches.
      const surface = distant ? center : queryGround(contact.x, contact.z, telemetry.trackS, undefined, contact.y);
      const { normal } = surface;
      const groundY = distant ? center.groundY - ((contact.x - position.x) * normal.x
        + (contact.z - position.z) * normal.z) / Math.max(0.6, normal.y) : surface.groundY;
      const gap = contact.y - groundY;
      const alongUp = Math.max(0.6, carUp.dot(normal));
      const touching = this.pitLift < 0.005 && (wheel.grounded || gap < 0);
      const adjustment = touching ? clamp((-0.002 - gap) * normal.y / alongUp, -0.12, 0.12) : 0;
      this.importedCar.adjustWheelTravel(index, adjustment);

      const height = gap + adjustment * alongUp / Math.max(0.6, normal.y);
      const opacity = this.pitWheelsVisible ? (sunShadows ? 0.63 : 0.84) * (1 - smoothstep(0.015, 0.24, height)) : 0;
      contact.addScaledVector(carUp, adjustment);
      contact.y = groundY - adjustment * (carUp.x * normal.x + carUp.z * normal.z) / Math.max(0.6, normal.y);
      this.contactShadow.setPatch(index + 2, contact, normal, carBack,
        this.tyreWidths[front ? 0 : 1] * 0.72, 0.36, opacity, -wheel.steerAngleRad);
    }
    this.contactShadow.visible = true;
    this.contactShadow.finishUpdate(position);
  }

  public get usesImportedModel(): boolean {
    return this.importedCar.mount.visible;
  }

  public fadeGhost(distance: number): void {
    const visibility = smoothstep(1.6, 6, distance);
    this.root.visible = visibility > 0;
    this.importedCar.setGhostVisibility?.(visibility);
  }

  public setCompoundColor(compound: TyreCompoundId): void {
    this.importedCar.setCompoundColor(Number.parseInt(TYRE_COMPOUNDS[compound].colorHex.slice(1), 16));
  }

  public setPitService(lift: number, wheelsVisible: boolean): void {
    this.pitLift = lift;
    if (this.pitWheelsVisible === wheelsVisible) return;
    this.pitWheelsVisible = wheelsVisible;
    this.importedCar.setWheelsVisible(wheelsVisible);
  }

  public seatOnWorkshopFloor(): void {
    const contacts = this.importedCar.wheelContacts;
    if (contacts.length) this.root.position.y = -Math.min(...contacts.map(point => point.y));
  }

  public setLivery(livery: Livery | null, team?: { color: number; accent: number }, onFitted?: () => void): void {
    this.importedCar.setLivery(livery, team, onFitted);
  }

  public waitForLivery(): Promise<void> {
    return this.importedCar.waitForLivery?.() ?? Promise.resolve();
  }

  public viewDistance = Infinity;

  public selectDetail(distance: number, full: boolean) {
    this.importedCar.selectDetail?.(distance, full);
  }

  public updateFromTelemetry(
    telemetry: VehicleTelemetry,
    dt: number,
    queryGround?: GroundQueryFn,
    sunShadows = false,
    distant = false,
    spin?: number[],
  ): void {
    this.root.position.set(telemetry.position.x, telemetry.position.y, telemetry.position.z);
    this.root.quaternion.set(
      telemetry.orientation.x,
      telemetry.orientation.y,
      telemetry.orientation.z,
      telemetry.orientation.w
    );

    if (this.usesImportedModel) this.importedCar.update(telemetry, dt, spin);
    if (queryGround) this.fitTrackContact(telemetry, queryGround, sunShadows, distant);
  }
}
