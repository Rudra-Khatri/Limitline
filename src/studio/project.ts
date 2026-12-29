import { pavementConflict } from './clearance';
import { storage } from '../core/storage';
import type { CircuitInfo, RaceEvent } from '../sim/raceEvents';
import { TrackSpline, type KerbZone, type PitLaneSpec, type TrackControlPoint } from '../track/trackSpline';
import { createMappedCircuit, mappedCircuitRoad, CIRCUIT_CATALOG, type MappedCircuitId } from '../track/mappedCircuits';
import { parallelPitDefaults, buildParallelPit, buildParametricPit, editVenuePit, NO_STUDIO_PIT, studioPitIssue, type StudioPit } from './pitLane';
import type { SceneryTransform } from './placement';
import { authoredKerbZones, type StudioKerb } from '../track/kerbs';
import type { StudioLine } from '../track/trackLines';
import type { GrassPaint } from './grassBrush';
import { editPitPath, hasPitDisplacement, type PitPath } from './pitRoute';
import type { StudioReference } from './reference';
import type { StudioForest } from '../track/forest';

export const WORLD_LIMIT = 4000;
export const MAX_POINTS = 1200;
export const MAX_PROPS = 350;
export const MAX_ASSET_BYTES = 80 * 1024 * 1024;
export const studioId = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)),
  word => word.toString(16).padStart(8, '0')).join('');

export interface StudioAsset {
  id: string;
  name: string;
  fileName: string;
  files: { name: string; data: Blob }[];
}

export interface StudioProp extends SceneryTransform {
  id: string;
  assetId: string;
  height: number;
  detail: number;
}

export interface StudioProject {
  id: string;
  name: string;
  points: TrackControlPoint[];
  props: StudioProp[];
  source?: MappedCircuitId;
  pit?: StudioPit | null;
  venueScenery?: Record<string, SceneryTransform | null>;
  kerbs?: StudioKerb[];
  lines?: StudioLine[];
  grass?: GrassPaint;
  reference?: StudioReference;
  forest?: StudioForest;
  roadWidth?: number;
  finish?: 'fresh' | 'race' | 'weathered';
}

export interface StudioLibrary {
  version: 1;
  projects: StudioProject[];
  assets: StudioAsset[];
  activeId: string;
}

export type StudioTemplate = 'club' | 'technical' | 'oval' | 'coastal' | 'blank';

const layouts = {
  club: [
    [-206, 0], [-206, -126], [-181, -213], [-115, -245], [-22, -245], [82, -216],
    [159, -153], [198, -64], [198, 56], [154, 135], [76, 173], [-38, 176],
    [-137, 165], [-190, 109],
  ],
  technical: [
    [-280, 0], [-280, -158], [-257, -254], [-191, -300], [-96, -284], [-29, -229],
    [53, -212], [155, -255], [244, -260], [309, -200], [308, -98], [254, -44],
    [158, -38], [94, 6], [102, 75], [179, 108], [230, 163], [199, 229],
    [108, 247], [0, 205], [-92, 226], [-191, 247], [-255, 207], [-280, 124],
  ],
  oval: [[-165,0],[-165,-180],[-135,-278],[-67,-331],[0,-343],[67,-331],[135,-278],[165,-180],
    [165,0],[165,180],[135,278],[67,331],[0,343],[-67,331],[-135,278],[-165,180]],
  coastal: [[-380,0],[-380,-200],[-325,-310],[-186,-325],[-85,-252],[26,-233],[132,-282],
    [280,-285],[365,-200],[348,-96],[207,-41],[64,-75],[-50,-54],[-88,33],[-29,95],[143,97],
    [258,172],[260,264],[152,309],[23,271],[-117,303],[-246,285],[-346,213]],
  blank: [],
} as const;

export function roadPoint(x: number, z: number, style?: TrackControlPoint): TrackControlPoint {
  return { y: 0, width: 12, bankingDeg: 0, runoffLeft: 8, runoffRight: 8, ...style, x, z };
}

export function createProject(template: StudioTemplate = 'club'): StudioProject {
  return {
    id: studioId(),
    name: { oval: 'Banked Speedway', coastal: 'Coastal Ridge', blank: 'Untitled circuit', club: 'Meadow Circuit', technical: 'Switchback Park' }[template],
    points: layouts[template].map(([x, z], i) => ({
      ...roadPoint(x, z),
      ...(template === 'oval' ? { width: 16, bankingDeg: Math.abs(z) > 200 ? 14 : 2 } : {}),
      ...(template === 'coastal' ? { y: i < 3 || i > 20 ? 0 : 18 * Math.sin((i - 2) * Math.PI / 18) } : {}),
    })),
    props: [],
  };
}

export function createVenueProject(source: MappedCircuitId): StudioProject {
  const venue = CIRCUIT_CATALOG.find(circuit => circuit.id === source)!;
  return { id: studioId(), name: `${venue.shortName} edit`, points: mappedCircuitRoad(source), props: [], source };
}

export async function loadStudioLibrary(): Promise<{ library: StudioLibrary; persisted: boolean }> {
  const saved = await storage.getKV<StudioLibrary>('track-studio');
  if (saved?.version === 1 && saved.projects.length) return { library: saved, persisted: true };
  const project = createProject();
  return { library: { version: 1, projects: [project], assets: [], activeId: project.id }, persisted: false };
}

export function saveStudioLibrary(library: StudioLibrary): Promise<void> {
  return storage.setKV('track-studio', library, true);
}

export const MIN_ROAD_POINTS = 4;

export function buildStudioTrack(project: StudioProject, onPitPath?: (path: PitPath | undefined) => void): TrackSpline {
  const draft = project.pit;
  const editPath = (road: TrackSpline, base: PitLaneSpec) => {
    onPitPath?.(base.path);
    return draft?.points ? editPitPath(road, base, draft.points, draft.route === 'parallel') : base;
  };
  const buildStudioPit = (road: TrackSpline, p: NonNullable<StudioProject['pit']>): PitLaneSpec => {
    const hasParametric =
      p.entryT !== undefined && p.exitT !== undefined &&
      p.lateralOffset !== undefined && p.pitWidth !== undefined;
    if (!hasParametric && (p.entryBefore + p.exitAfter > road.totalLength || Math.min(p.entryBefore,p.exitAfter)<75)) {
      return buildParametricPit(road, {...p, entryT: 1-p.entryBefore/road.totalLength, exitT: p.exitAfter/road.totalLength,
        lateralOffset: p.lateralOffset ?? road.samples[0].halfWidth + p.gap + p.width/2, pitWidth: p.width});
    }
    if (hasParametric && (p.entryT! < p.exitT! || p.lateralOffset! < 0)) {
      return buildParametricPit(road, {
        entryT: p.entryT!,
        exitT: p.exitT!,
        lateralOffset: p.lateralOffset!,
        pitWidth: p.pitWidth!,
        speedKmh: p.speedKmh,
        boxSpacing: p.boxSpacing,
        servicePosition: p.servicePosition,
        garageStyle: p.garageStyle,
        garageDepth: p.garageDepth,
        joinStyle: p.joinStyle,
      });
    }
    return buildParallelPit(road, p);
  };
  if (project.source) {
    const track = createMappedCircuit(project.source, project.points, (road, original) => {
      if (draft === null) return editPath(road, NO_STUDIO_PIT);
      if (!draft) return editPath(road, original);
      const base = draft.route === 'venue' ? editVenuePit(original, draft) : buildStudioPit(road, draft);
      return editPath(road, base);
    });
    if (project.kerbs) track.setEditedKerbs(authoredKerbZones(project.kerbs, track.totalLength));
    return track;
  }
  const road = new TrackSpline(project.points, [], NO_STUDIO_PIT, 24, undefined, {}, false, true);
  const pit = editPath(road, draft?.route === 'parallel' ? buildStudioPit(road, draft) : NO_STUDIO_PIT);
  const track = pit.path ? new TrackSpline(project.points, [], pit, 24, undefined, {}, false, true) : road;
  // Fan out toward the outside of the turn. A raised cosine keeps the
  // approach and exit tangential, including bends across the lap seam.
  const { samples, totalLength } = track;
  const step = totalLength / samples.length;
  for (const side of [-1,1]) {
    const paved = side < 0 ? 'pavedLeft' : 'pavedRight';
    const runoff = side < 0 ? 'runoffLeft' : 'runoffRight';
    const gravel = side < 0 ? 'gravelLeft' : 'gravelRight';
    const widths = new Float32Array(samples.length);
    for (const [i,s] of samples.entries()) {
      const strength = Math.min(1, Math.max(0, (-side * (s.cornerCurvature ?? 0) - 0.002) / 0.013));
      if (!strength) continue;
      const reach = Math.min(85, totalLength * 0.4);
      for (let j = -Math.floor(reach/step); j*step <= reach; j++) {
        const k = (i+j+samples.length) % samples.length;
        widths[k] = Math.max(widths[k], strength * (1 + Math.cos(Math.PI*j*step/reach)) / 2);
      }
    }
    samples.forEach((s,i) => {
      if (s[paved] !== undefined) return;
      const base = Math.min(3.2, s[runoff]-0.25);
      s[paved] = s[gravel] ? base : base + (s[runoff] - base - 0.45) * widths[i];
    });
  }
  if (project.kerbs) {
    track.setEditedKerbs(authoredKerbZones(project.kerbs, track.totalLength));
    return track;
  }
  const kerbs: KerbZone[] = [];
  let active: KerbZone | undefined;
  for (const sample of track.samples) {
    const side = Math.abs(sample.curvature) >= 0.0045 ? sample.curvature > 0 ? 'right' : 'left' : undefined;
    if (active && active.side !== side) {
      if (sample.s - active.startS >= 5) kerbs.push({ ...active, endS: sample.s });
      active = undefined;
    }
    if (side && !active) active = { startS: sample.s, endS: track.totalLength, side };
  }
  if (active) kerbs.push(active);
  track.setEditedKerbs(kerbs);
  return track;
}

export function editableKerbs(track: TrackSpline): StudioKerb[] {
  return track.kerbZones.map((zone, index) => ({ id: `default-${index}`, start: zone.startS / track.totalLength,
    span: (zone.endS - zone.startS) / track.totalLength, side: zone.side, gravelWidth:zone.gravelWidth, width: zone.width ?? track.kerbWidth, profile: zone.profile ?? 'bevel', paint: zone.paint ?? 'red', stripe: zone.stripe ?? 2.2 }));
}

// Reject oversized control polygons before allocating metre-spaced road samples.
export function withinLengthLimit(points: TrackControlPoint[]) {
  let length = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    length += Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    if (length > 14000) return false;
  }
  return true;
}

export function validateLayout(project: StudioProject, track?: TrackSpline) {
  const { points } = project;
  if (points.length < MIN_ROAD_POINTS) return { issue: 'Place at least four road points to close the circuit.' };
  const minimum = project.source ? 2 : 5;
  for (let i = 0; i < points.length; i++) {
    const p = points[i], next = points[(i + 1) % points.length];
    if (Math.hypot(next.x - p.x, next.z - p.z) < minimum) {
      return { issue: `Separate adjacent road points by at least ${minimum} m.`, blocked: true, position: p };
    }
  }
  if (!withinLengthLimit(points)) return { issue: 'Shorten the circuit to 14 km or less.', blocked: true };
  if (!track) return { issue: 'Extend the circuit to at least 240 m.' };
  if (track.totalLength > 14000) return { issue: 'Shorten the circuit to 14 km or less.', blocked: true };
  const overlap = pavementConflict(track);
  if (overlap) return { issue: overlap.message, position: overlap.position, blocked: true };
  if (project.pit || project.source && project.pit !== null) {
    const issue = studioPitIssue(track, project.pit?.route === 'parallel',
      Boolean(project.pit?.points?.some(hasPitDisplacement)));
    if (issue) return { issue, blocked: true };
  }
  if (track.totalLength < 240) return { issue: 'Extend the circuit to at least 240 m.' };
  if (track.samples.some(sample => Math.abs(sample.tangent.y) > 0.32)) {
    return { issue: 'Soften steep elevation changes between road points.' };
  }
  return {};
}

export function trackIssue(project: StudioProject, track?: TrackSpline): string | undefined {
  return validateLayout(project, track).issue;
}

export function studioRaceEvent(base: RaceEvent, project: StudioProject, assets: StudioAsset[], track: TrackSpline): RaceEvent {
  const venue = CIRCUIT_CATALOG.find(circuit => circuit.id === project.source);
  const circuit: CircuitInfo = {
    id: `studio-${project.id}`, name: project.name, shortName: project.name, country: 'Track Editor',
    description: 'Custom playtest', pitLimitKmh: Math.round(track.pitLane.speedLimitMs * 3.6), lengthM: track.totalLength,
    landscape: venue?.landscape,
    createTrack: () => track,
    studio: { project, assets },
  };
  return { ...base, id: circuit.id, circuit };
}

export function fitPit(project: StudioProject, road: TrackSpline, style: StudioPit['garageStyle']) {
  const base = parallelPitDefaults(road);
  const setup = style === 'open' ? { width: 7, gap: 2.8, boxSpacing: 13, speedKmh: 50 } :
    style === 'grand-prix' ? { width: 10, gap: 5, boxSpacing: 18, speedKmh: 80, garageDepth: 13 } : {};
  for (const [entry, exit] of [[180,205], [205,180], [225,235], [155,175], [260,260], [140,150]]) {
    if (entry + exit >= road.totalLength * 0.84) continue;
    const pit = { ...base, ...setup, garageStyle: style, entryBefore: entry, exitAfter: exit };
    const draft = { ...project, pit };
    if (!trackIssue(draft, buildStudioTrack(draft))) return pit;
  }
}
