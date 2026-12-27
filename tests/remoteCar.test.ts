import { Group } from 'three';
import { expect, it, vi } from 'vitest';
import type { ImportedVehicleVisual } from '../src/graphics/importedCar';
import { RemoteCar } from '../src/multiplayer/remoteCar';
import type { RoomDriver } from '../src/multiplayer/client';
import { getGtCollisionShape } from '../src/physics/carCollision';
import { eventFor } from '../src/sim/raceEvents';

vi.mock('../src/graphics/carContactShadow', () => ({ CarContactShadow: class {} }));

it('uses the selected GT3 dimensions and applies the received wheel and pit state', async () => {
  const event = eventFor('buddh', 'bmw-m4-gt3-evo')!;
  const track = await event.circuit.createTrack();
  const station = track.getSampleAtS(900);
  const model: ImportedVehicleVisual = {
    mount: new Group(), wheelContacts: [],
    update: vi.fn(), setWheelsVisible: vi.fn(), setCompoundColor: vi.fn(), adjustWheelTravel: vi.fn(), setLivery: vi.fn(),
  };
  const driver: RoomDriver = { id: 'peer', name: 'BMW', slot: 1, carId: event.car.id, updatedAt: 1000,
    pose: {
      position: [station.pos.x, station.pos.y + event.car.cgHeightM, station.pos.z],
      velocity: [0, 0, -32], orientation: [0, 0, 0, 1], yaw: 0,
      steer: 0.4, steerAngle: 0.13, rpm: 5500, throttle: 0, brake: 0.65, gear: 4,
      trackS: station.s, offset: 0, lap: 1, crossed: true, wheels: [75, 95, 100, 96],
      travel: [0.048, 0.02, 0.015, 0.021], contacts: 13, slip: [0.7, 0, 0.2, 0],
      crush: [16, 0, 0, 0, 0, 0, 8, 0, 0, 0],
      slipWork: [12000, 0, 2200, 0], tyre: 'wet', limiter: true,
    } };
  const remote = new RemoteCar(driver, event, 0, 0, model);
  remote.update(driver, 1000, 2000, 2000, track);
  const t = remote.physics.telemetry;
  expect(remote.physics.spec.id).toBe(event.car.id);
  expect(remote.physics.collisionShape).toEqual(getGtCollisionShape(event.car));
  expect(t.damage.panels[0]).toBe(.5);
  expect(t.damage.suspension[0]).toBe(.25);
  expect(remote.poseFresh).toBe(true);
  expect(t).toMatchObject({ rpm: 5500, brake: 0.65, pitLimiterActive: true, steerAngleRad: 0.13 });
  expect(t.wheels[0]).toMatchObject({ steerAngleRad: 0.13, suspensionCompression: 0.048, slipPowerW: 12000 });
  expect(t.wheels[1].grounded).toBe(false);
  expect(t.wheels[2].wheelSpeedMs).toBeCloseTo(100 * event.car.tyreRadiusRearM);
  expect(model.setCompoundColor).toHaveBeenCalledTimes(2);
});
