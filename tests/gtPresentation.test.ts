import * as THREE from 'three';
import { expect, it } from 'vitest';
import { CameraSystem } from '../src/graphics/cameraSystem';
import { brakeSurfaceHeat } from '../src/graphics/brakeGlow';
import { createGtCar } from '../src/graphics/gtCar';
import { ARDEN_GT_SPEC, DEFAULT_ARDEN_GT_SETUP, DEFAULT_VELOCE_GT_SETUP, VELOCE_GT_SPEC } from '../src/physics/vehicleConfig';
import { VehiclePhysics } from '../src/physics/vehiclePhysics';
import { createPortoCircuit } from '../src/track/gtCircuits';

it('keeps the GT chase framing stable from the grid to race speed', () => {
  const track = createPortoCircuit();
  const { telemetry } = new VehiclePhysics(DEFAULT_ARDEN_GT_SETUP, undefined, ARDEN_GT_SPEC);
  const camera = new THREE.PerspectiveCamera(62, 16 / 9);
  const rig = new CameraSystem(ARDEN_GT_SPEC.id);
  rig.update(camera, telemetry, track, 1 / 60);
  const gridDistance = camera.position.z - telemetry.position.z;
  const gridFov = camera.fov;
  expect(gridDistance).toBeCloseTo(6.0, 6);
  expect(camera.position.y - telemetry.position.y).toBeGreaterThan(1.58);
  expect(camera.position.y - telemetry.position.y).toBeLessThan(1.66);
  expect(gridFov).toBeCloseTo(48, 6);
  telemetry.speedMs = 70;
  telemetry.velocity.z = -70;
  for (let i = 0; i < 120; i++) {
    telemetry.position.z -= telemetry.speedMs / 60;
    rig.update(camera, telemetry, track, 1 / 60);
  }
  expect(Math.abs(camera.position.z - telemetry.position.z - gridDistance)).toBeLessThan(0.01);
  const expectedBoost = 4 * (telemetry.speedMs / 84) ** 2;
  expect(Math.abs(camera.fov - gridFov - expectedBoost)).toBeLessThan(0.01);
  expect(camera.position.x).toBeCloseTo(telemetry.position.x);
});

it('resets the GT chase camera position when the car teleports', () => {
  const track = createPortoCircuit();
  const car = new VehiclePhysics(DEFAULT_ARDEN_GT_SETUP, undefined, ARDEN_GT_SPEC).telemetry;
  const camera = new THREE.PerspectiveCamera();
  const rig = new CameraSystem(ARDEN_GT_SPEC.id);
  rig.update(camera, car, track, 1 / 60);
  const offset = camera.position.clone().sub(car.position);

  car.position.x += 95;
  car.position.y += 10;
  rig.update(camera, car, track, 1 / 60);
  expect(camera.position.clone().sub(car.position).distanceTo(offset)).toBeLessThan(0.001);
});

it('lights a hot rotor after sustained brake work, then fades after release', () => {
  let heat = brakeSurfaceHeat(410, 0, 0, 1 / 60);
  expect(heat.glow).toBe(0);
  for (let i = 0; i < 40; i++) heat = brakeSurfaceHeat(410, 225_000, heat.rise, 1 / 60);
  expect(heat.glow).toBeGreaterThan(0.75);
  const released = brakeSurfaceHeat(410, 0, heat.rise, 1 / 60);
  expect(released.glow).toBeGreaterThan(0.7);
  for (let i = 0; i < 400; i++) heat = brakeSurfaceHeat(410, 0, heat.rise, 1 / 60);
  expect(heat.glow).toBe(0);
});

it.each([
  { name: 'Veloce GT3', spec: VELOCE_GT_SPEC, setup: DEFAULT_VELOCE_GT_SETUP },
  { name: 'Arden GT3', spec: ARDEN_GT_SPEC, setup: DEFAULT_ARDEN_GT_SETUP },
])('keeps the $name wheels in sync with steering and lockup', ({ spec, setup }) => {
  const visual = createGtCar(spec)();
  const { telemetry } = new VehiclePhysics(setup, undefined, spec);
  const hub = visual.mount.getObjectByName('wheel-front-left')!;
  const spokes = hub.getObjectByName('rim-spokes')!;
  const blur = hub.getObjectByName('rim-blur')!;
  telemetry.wheels[0].steerAngleRad = 0.13;
  telemetry.wheels[1].steerAngleRad = 0.16;
  telemetry.wheels[0].angularVelocity = 60;
  visual.update(telemetry, 1 / 60);
  expect(hub.rotation.y).toBeCloseTo(-0.13);
  expect(visual.mount.getObjectByName('wheel-front-right')!.rotation.y).toBeCloseTo(-0.16);
  expect(spokes.visible).toBe(false);
  expect(blur.visible).toBe(true);
  telemetry.wheels[0].isLocked = true;
  visual.update(telemetry, 1 / 60);
  expect(spokes.visible).toBe(true);
  expect(blur.visible).toBe(false);
});
