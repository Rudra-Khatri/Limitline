import { expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { TyreSmoke, smokeLimit } from '../src/graphics/tyreSmoke';
import { wheelOffsets } from '../src/graphics/tyreEffects';
import { VehiclePhysics } from '../src/physics/vehiclePhysics';

it('shares one indexed quad and stable instance buffers across changing smoke budgets', () => {
  const smoke = new TyreSmoke();
  const car = new VehiclePhysics();
  const corners = wheelOffsets(car.spec);
  const camera = new PerspectiveCamera();
  const sun = new Vector3(1, 2, 3);
  const g = smoke.mesh.geometry;
  const centers = g.attributes.center.array;
  const puffs = g.attributes.puff.array;
  const run = (frames: number, cap = 140) => {
    for (let i = 0; i < frames; i++) {
      smoke.begin(1 / 60, cap, sun, camera);
      smoke.emit(car.telemetry, corners, 1 / 60, 0);
      smoke.finish();
    }
    return g.instanceCount;
  };
  expect(g.index?.count).toBe(6);
  expect(g.groups).toHaveLength(0);
  expect(smoke.mesh.frustumCulled).toBe(false);
  expect(smoke.mesh.material.depthWrite).toBe(false);
  for (const w of car.telemetry.wheels) Object.assign(w, {
    grounded: true, surface: 'asphalt', slipRatio: .05, slipAngleRad: 0, slipPowerW: 55000,
  });
  expect(run(180)).toBe(0);
  for (const w of car.telemetry.wheels) w.slipRatio = 1;
  expect(run(180, smokeLimit('medium', 1))).toBe(140);
  expect(run(180, smokeLimit('high', 2))).toBe(200);
  expect(run(1, smokeLimit('low', 1))).toBe(90);
  expect(g.attributes.center.array).toBe(centers);
  expect(g.attributes.puff.array).toBe(puffs);
  expect(centers.every(Number.isFinite)).toBe(true);
  for (const w of car.telemetry.wheels) w.grounded = false;
  expect(run(180)).toBe(0);
  expect(smoke.mesh.visible).toBe(false);
  const tyre = car.telemetry.wheels[0];
  Object.assign(tyre, { grounded: true, slipRatio: 0, isLocked: true });
  expect(run(10)).toBeGreaterThan(0);
  smoke.reset();
  Object.assign(tyre, { isLocked: false, slipAngleRad: -.34 });
  expect(run(10)).toBeGreaterThan(0);
  smoke.dispose();
});
