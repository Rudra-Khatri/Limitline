import { expect, it } from 'vitest';
import { ROOM_CARS, ROOM_CIRCUITS } from '../src/multiplayer/client';
import { RACE_EVENTS } from '../src/sim/raceEvents';

it('offers the complete shipped circuit and vehicle roster in multiplayer', () => {
  const combinations = Object.values(ROOM_CARS).flatMap(ids =>
    ids.flatMap(car => ROOM_CIRCUITS.map(circuit => `${circuit}:${car}`)));
  expect(new Set(combinations)).toEqual(new Set(RACE_EVENTS.map(event => `${event.circuit.id}:${event.car.id}`)));
});
