import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import type { DetailedVehicleVisual } from '../src/graphics/carConceptVisual';
import { OpponentView } from '../src/graphics/opponentView';

it('reserves full rigs for the nearest visible pair and restores cars on a camera cut', () => {
  const view = new OpponentView();
  const camera = new THREE.PerspectiveCamera(65, 1, 0.1, 500);
  const cars = [11, 9, -10, 8, 60].map(distance => ({
    position: new THREE.Vector3(0, 0, -distance),
    visual: {
      root: new THREE.Group(), contactShadow: { visible: true, fitted: true },
      selectDetail: vi.fn(), updateFromTelemetry: vi.fn(),
    } as unknown as DetailedVehicleVisual,
  }));
  function frame() {
    view.begin(camera);
    for (const car of cars) view.consider(car.visual, car.position);
    for (const car of cars) view.update(car.visual, {} as never, 0, vi.fn(), true);
  }
  frame();
  expect(cars[0].visual.selectDetail).toHaveBeenCalledWith(11, false);
  expect(cars[1].visual.selectDetail).toHaveBeenCalledWith(9, true);
  expect(cars[3].visual.selectDetail).toHaveBeenCalledWith(8, true);
  expect(cars[4].visual.updateFromTelemetry).toHaveBeenCalledWith({}, 0, expect.any(Function), true, true, undefined);
  const behind = cars[2].visual;
  expect(behind.updateFromTelemetry).not.toHaveBeenCalled();
  expect(behind.contactShadow.fitted).toBe(false);
  camera.rotation.y = Math.PI;
  frame();
  expect(behind.root.visible).toBe(true);
  expect(behind.selectDetail).toHaveBeenLastCalledWith(10, true);
  expect(behind.updateFromTelemetry).toHaveBeenCalledOnce();
});
