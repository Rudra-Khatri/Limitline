import type { VehicleSetup } from '../core/types';
import {
  DEFAULT_GT_R_SETUP,
  GT_R_SPEC,
  type VehiclePhysicalSpec,
} from '../physics/vehicleConfig';
import { GT_ROSTER, type GtModel } from '../physics/gtRoster';
import type { ClubScenery } from '../track/trackBuilder';
import { DISTRICT_CIRCUITS, MAPPED_CIRCUITS } from '../track/mappedCircuits';
import type { CircuitLandscapeProfile } from '../track/spaTerrain';
import type { TrackSpline } from '../track/trackSpline';
import type { StudioAsset, StudioProject } from '../studio/project';

export interface CircuitInfo {
  id: string;
  name: string;
  shortName: string;
  country: string;
  description: string;
  pitLimitKmh: number;
  lengthM: number;
  createTrack: () => TrackSpline | Promise<TrackSpline>;
  club?: ClubScenery;
  landscape?: CircuitLandscapeProfile;
  lapRecordId?: string;
  studio?: { project: StudioProject; assets: StudioAsset[] };
}

export interface RaceEvent {
  id: string;
  circuit: CircuitInfo;
  car: VehiclePhysicalSpec;
  defaultSetup: VehicleSetup;
  model?: GtModel;
}

export const DEFAULT_RACE_EVENT = {
  id: 'red-bull-ring-gt',
  circuit: MAPPED_CIRCUITS[0],
  car: GT_R_SPEC,
  defaultSetup: DEFAULT_GT_R_SETUP,
} satisfies RaceEvent;

const VEHICLES: readonly [string, VehiclePhysicalSpec, VehicleSetup, GtModel?][] = [
  ['gt', GT_R_SPEC, DEFAULT_GT_R_SETUP],
  ...GT_ROSTER.map(([car, setup, model]): [string, VehiclePhysicalSpec, VehicleSetup, GtModel] => [car.id, car, setup, model]),
];

export const RACE_EVENTS: readonly RaceEvent[] = VEHICLES.flatMap(([suffix, car, defaultSetup, model]) =>
  [...MAPPED_CIRCUITS, ...DISTRICT_CIRCUITS].map(circuit => ({ id: `${circuit.id}-${suffix}`, circuit, car, defaultSetup, model })));

export function eventFor(circuitId: string, vehicleId: VehiclePhysicalSpec['id']): RaceEvent | undefined {
  return RACE_EVENTS.find(event => event.circuit.id === circuitId && event.car.id === vehicleId);
}

export function resolveRaceEvent(id: string | null): RaceEvent {
  const migrated = id?.replace(/^(?:valdoro|spa|nurburgring-gp|nurburgring|shanghai|yas-marina|monaco|catalunya|suzuka)-/, 'red-bull-ring-')
    .replace(/^porto-/, 'albert-park-').replace(/^moorland-/, 'buddh-')
    .replace(/-(?:veloce|arden|falcon-gt|verdant-gt|ember-gt|strada-gt|apex-cup|arrow-touring|monarch-gt|kestrel-gt|sprint-gt)$/, '-gt');
  return RACE_EVENTS.find(event => event.id === migrated) ?? DEFAULT_RACE_EVENT;
}

export function getRaceEvent(search: string): RaceEvent {
  return resolveRaceEvent(new URLSearchParams(search).get('event'));
}

export function vehicleStorageKey(key: string, event: RaceEvent): string {
  return `${key}:${event.car.id}`;
}
