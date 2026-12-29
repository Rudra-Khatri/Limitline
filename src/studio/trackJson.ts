import { scenery } from './assets';
import { MAX_GRASS_CELLS } from './grassBrush';
import { clamp } from '../core/math';
import { KERB_PAINT, lapFraction, type KerbPaint, type KerbProfile, type KerbShape, type KerbSide, type StudioKerb } from '../track/kerbs';
import { LINE_COLORS, type LineColor, type LineKind, type StudioLine } from '../track/trackLines';
import { CIRCUIT_CATALOG, type MappedCircuitId } from '../track/mappedCircuits';
import type { TrackControlPoint, TrackSpline } from '../track/trackSpline';
import { type StudioGarageStyle, type StudioPit } from './pitLane';
import type { PitControl } from './pitRoute';
import {
  buildStudioTrack, editableKerbs, trackIssue, MAX_PROPS, MAX_POINTS, MIN_ROAD_POINTS, studioId, WORLD_LIMIT, withinLengthLimit,
  type StudioProject,
} from './project';

export interface TrackJsonKerb {
  id?: string;
  span?: number;
  startT: number;
  endT: number;
  side: KerbSide;
  width?: number;
  gravelWidth?: number;
  startWidth?: number;
  endWidth?: number;
  offset?: number;
  heightScale?: number;
  shape?: KerbShape;
  profile?: KerbProfile;
  paint?: KerbPaint;
  stripe?: number;
}

export interface TrackJsonPit {
  draft?: StudioPit;
  entryT: number;
  exitT: number;
  lateralOffset: number;
  pitWidth: number;
  speedKmh?: number;
  boxSpacing?: number;
  servicePosition?: number;
  garageStyle?: StudioGarageStyle;
  garageDepth?: number;
  joinStyle?: 'chevrons' | 'lines';
  points?: PitControl[];
}

export interface TrackPackageJson {
  format: 'limitline-track';
  version: 2;
  props: StudioProject['props'];
  grass?: StudioProject['grass'];
  forest?: StudioProject['forest'];
  venueScenery?: StudioProject['venueScenery'];
  name: string;
  roadWidth?: number;
  finish?: 'fresh' | 'race' | 'weathered';
  source?: MappedCircuitId;
  points: TrackControlPoint[];
  kerbs?: TrackJsonKerb[];
  lines?: StudioLine[];
  pit?: TrackJsonPit | null;
}

const VALID_PROFILES = new Set<KerbProfile>(['flat', 'bevel', 'raised']);
const VALID_SHAPES = new Set<KerbShape>(['uniform', 'taper', 'arch']);
const VALID_PAINTS = new Set<KerbPaint>(Object.keys(KERB_PAINT) as KerbPaint[]);
const VALID_LINE_KINDS = new Set<LineKind>(['solid', 'dashed', 'double', 'blend', 'chevron']);
const VALID_LINE_COLORS = new Set<LineColor>(Object.keys(LINE_COLORS) as LineColor[]);
const VALID_GARAGES = new Set<StudioGarageStyle>(['club', 'grand-prix', 'open']);
const VALID_FINISHES = new Set(['fresh', 'race', 'weathered'] as const);
const VALID_SOURCES = new Set<MappedCircuitId>(CIRCUIT_CATALOG.map(c => c.id));

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// The draft is authoritative in V2. The station summary remains useful
// for catalogues and for pre-built layouts without an editable draft.
function serializePit(track: TrackSpline, draft: StudioProject['pit']): TrackJsonPit | null | undefined {
  if (draft === null) return null;
  const lane = track.pitLane;
  if (!lane.path) return undefined;
  return {
    entryT: lane.entryS / track.totalLength,
    exitT: lane.exitS / track.totalLength,
    lateralOffset: lane.lateralOffset,
    pitWidth: lane.pitWidth ?? (lane.halfWidth ?? 4) * 2,
    speedKmh: lane.speedLimitMs * 3.6,
    boxSpacing: lane.boxes?.spacingM,
    garageStyle: lane.garageStyle,
    garageDepth: lane.garageDepth,
    joinStyle: lane.joinStyle,
    draft,
  };
}

/**
 * Exports any StudioProject (community or venue edit) to a compact, versioned
 * JSON package containing spline points, widths, runoffs, kerb ranges, and
 * parametric pit entry/exit stations.
 */
export function exportTrackPackage(project: StudioProject, track?: TrackSpline): TrackPackageJson {
  const built = track ?? (project.points.length >= MIN_ROAD_POINTS ? buildStudioTrack(project) : undefined);
  const issue = trackIssue(project, built);
  if (issue || !built) throw new Error(issue ?? 'Incomplete circuit.');
  const {source, roadWidth, finish, points, props, grass, venueScenery, lines} = project;
  return {
    format: 'limitline-track', version: 2,
    name: project.name.trim() || 'Untitled circuit',
    source, roadWidth, finish, points, props, grass, forest:project.forest, venueScenery, lines,
    kerbs: project.kerbs?.map(({start, ...k}) => ({...k, startT:start, endT:lapFraction(start+k.span)})),
    pit: serializePit(built, project.pit),
  };
}

export function exportTrackJson(project: StudioProject, track?: TrackSpline): string {
  const json = JSON.stringify(exportTrackPackage(project, track));
  importTrackJson(json); // Enforce reader limits before offering a download.
  return json;
}

function assertValidPoint(raw: unknown, index: number): TrackControlPoint {
  if (!raw || typeof raw !== 'object') throw new Error(`Road point ${index + 1} must be an object.`);
  const p = raw as Record<string, unknown>;
  if (!isFiniteNumber(p.x) || !isFiniteNumber(p.z)) {
    throw new Error(`Road point ${index + 1} is missing finite x/z coordinates.`);
  }
  const y = isFiniteNumber(p.y) ? p.y : 0;
  const width = isFiniteNumber(p.width) ? p.width : 12;
  const bankingDeg = isFiniteNumber(p.bankingDeg) ? p.bankingDeg : 0;
  const runoffLeft = isFiniteNumber(p.runoffLeft) ? p.runoffLeft : 8;
  const runoffRight = isFiniteNumber(p.runoffRight) ? p.runoffRight : 8;
  const point: TrackControlPoint = {
    x: clamp(p.x, -WORLD_LIMIT, WORLD_LIMIT),
    y: clamp(y, -100, 200),
    z: clamp(p.z, -WORLD_LIMIT, WORLD_LIMIT),
    width: clamp(width, 6, 32),
    bankingDeg: clamp(bankingDeg, -22, 22),
    runoffLeft: clamp(runoffLeft, 4, 150),
    runoffRight: clamp(runoffRight, 4, 150),
  };
  for (const key of ['pavedLeft','pavedRight'] as const) {
    if (p[key] !== undefined) point[key] = bounded(p[key],0,150,'paved runoff');
  }
  if (typeof p.gravelLeft === 'boolean') point.gravelLeft = p.gravelLeft;
  if (typeof p.gravelRight === 'boolean') point.gravelRight = p.gravelRight;
  return point;
}

function parseKerb(raw: unknown, index: number): StudioKerb {
  if (!raw || typeof raw !== 'object') throw new Error(`Kerb ${index + 1} must be an object.`);
  const k = raw as Record<string, unknown>;
  if (!isFiniteNumber(k.startT) || !isFiniteNumber(k.endT)) {
    throw new Error(`Kerb ${index + 1} is missing valid startT/endT spline stations.`);
  }
  if (k.side !== 'left' && k.side !== 'right') {
    throw new Error(`Kerb ${index + 1} side must be "left" or "right".`);
  }
  const rawSpan = k.endT >= k.startT ? k.endT - k.startT : k.endT + 1 - k.startT;
  const span = clamp(rawSpan, 0.0005, 0.95);
  const profile: KerbProfile = VALID_PROFILES.has(k.profile as KerbProfile) ? (k.profile as KerbProfile) : 'bevel';
  const paint: KerbPaint = VALID_PAINTS.has(k.paint as KerbPaint) ? (k.paint as KerbPaint) : 'red';
  const kerb: StudioKerb = {
    id: studioId(),
    start: lapFraction(k.startT),
    span,
    side: k.side,
    width: clamp(isFiniteNumber(k.width) ? k.width : 1.25, 0.25, 3.5),
    profile,
    paint,
    stripe: clamp(isFiniteNumber(k.stripe) ? k.stripe : 2.2, 0.65, 8),
  };
  if (VALID_SHAPES.has(k.shape as KerbShape)) kerb.shape = k.shape as KerbShape;
  if (isFiniteNumber(k.startWidth)) kerb.startWidth = clamp(k.startWidth, 0.15, 3.5);
  if (isFiniteNumber(k.endWidth)) kerb.endWidth = clamp(k.endWidth, 0.15, 3.5);
  if (isFiniteNumber(k.offset)) kerb.offset = clamp(k.offset, -1.5, 2.5);
  if (isFiniteNumber(k.gravelWidth)) kerb.gravelWidth = clamp(k.gravelWidth,0,20);
  if (isFiniteNumber(k.heightScale)) kerb.heightScale = clamp(k.heightScale, 0.2, 2.5);
  return kerb;
}

function parsePitControl(raw: unknown, index: number): PitControl {
  if (!raw || typeof raw !== 'object') throw new Error(`Pit control point ${index + 1} must be an object.`);
  const c = raw as Record<string, unknown>;
  if (!isFiniteNumber(c.at) || !isFiniteNumber(c.x) || !isFiniteNumber(c.y) || !isFiniteNumber(c.z)) {
    throw new Error(`Pit control point ${index + 1} has invalid coordinates.`);
  }
  const control: PitControl = {
    at: clamp(c.at, 0, 1),
    x: clamp(c.x, -WORLD_LIMIT, WORLD_LIMIT),
    y: clamp(c.y, -100, 200),
    z: clamp(c.z, -WORLD_LIMIT, WORLD_LIMIT),
  };
  if (c.tangent && typeof c.tangent === 'object') {
    const t = c.tangent as Record<string, unknown>;
    if (isFiniteNumber(t.x) && isFiniteNumber(t.y) && isFiniteNumber(t.z)) {
      if (Math.hypot(t.x,t.y,t.z)>100000) throw new Error('Pit tangent is too long.');
      control.tangent = { x: t.x, y: t.y, z: t.z };
    }
  }
  return control;
}

/**
 * Validates and imports a compact Limitline track JSON package into a StudioProject
 * ready to build through the shared `buildStudioTrack` pipeline.
 */
export function importTrackJson(raw: string): StudioProject {
  if (raw.length>4_000_000) throw new Error('Maximum JSON size is 4 million characters.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Could not parse track JSON.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Track JSON must be an object.');
  }
  const data = parsed as Record<string, unknown>;
  if (data.format !== 'limitline-track' || (data.version !== 1 && data.version !== 2)) {
    throw new Error('Unsupported track JSON format or version.');
  }
  if (!Array.isArray(data.points)) {
    throw new Error('Track JSON must include a points array.');
  }
  const source = typeof data.source === 'string' && VALID_SOURCES.has(data.source as MappedCircuitId)
    ? (data.source as MappedCircuitId)
    : undefined;
  if (data.version === 2 && data.source !== undefined && !source) throw new Error('Unknown venue.');
  const maxPoints = MAX_POINTS;
  if (data.points.length < MIN_ROAD_POINTS || data.points.length > maxPoints) {
    throw new Error(`Track JSON must contain between ${MIN_ROAD_POINTS} and ${maxPoints} road points.`);
  }

  const points = data.points.map(assertValidPoint);
  if (!withinLengthLimit(points)) throw new Error('Maximum circuit length is 14 km.');
  const project: StudioProject = {
    id: studioId(),
    name: typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 60) : 'Imported circuit',
    points,
    props: [],
  };
  if (source) project.source = source;
  if (data.forest !== undefined) {
    const f = data.forest as Record<string,unknown>;
    if (!f || !['mixed','conifer','deciduous','autumn','alpine','eucalyptus','tropical'].includes(String(f.style))) throw new Error('Unknown forest style.');
    project.forest = {
      style: f.style as NonNullable<StudioProject['forest']>['style'],
      density: bounded(f.density,5,100,'forest density'), setback: bounded(f.setback,2,70,'forest setback'),
      depth: bounded(f.depth,35,360,'forest depth'), seed: bounded(f.seed,0,Number.MAX_SAFE_INTEGER,'forest seed'),
    };
  }
  if (isFiniteNumber(data.roadWidth)) project.roadWidth = clamp(data.roadWidth, 6, 32);
  if (typeof data.finish === 'string' && VALID_FINISHES.has(data.finish as 'fresh' | 'race' | 'weathered')) {
    project.finish = data.finish as 'fresh' | 'race' | 'weathered';
  }
  if (data.kerbs !== undefined) {
    if (!Array.isArray(data.kerbs)) throw new Error('Track JSON kerbs must be an array.');
    if (data.kerbs.length>240) throw new Error('Maximum 240 kerbs.');
    project.kerbs = data.kerbs.map((k,i) => {
      const kerb = parseKerb(k,i);
      if (data.version === 2) {
        if (safeId(k.id)) kerb.id=k.id;
        kerb.start=bounded(k.startT,0,1,'kerb start');
        kerb.span=bounded(k.span,0,1,'kerb span');
      }
      return kerb;
    });
  }
  if (data.lines !== undefined) {
    if (!Array.isArray(data.lines)) throw new Error('Track JSON lines must be an array.');
    if (data.lines.length>180) throw new Error('Maximum 180 paint lines.');
    project.lines = data.lines.map((raw, i): StudioLine => {
      if (!raw || typeof raw !== 'object') throw new Error(`Paint line ${i + 1} must be an object.`);
      const l = raw as Record<string, unknown>;
      if (!Array.isArray(l.points) || l.points.length < 2) {
        throw new Error(`Paint line ${i + 1} must have at least two points.`);
      }
      if (l.points.length>512) throw new Error('Maximum 512 points per paint line.');
      const points = l.points.map((pt, j) => {
        if (!pt || typeof pt !== 'object') throw new Error(`Line ${i + 1} point ${j + 1} must be an object.`);
        const rec = pt as Record<string, unknown>;
        if (!isFiniteNumber(rec.x) || !isFiniteNumber(rec.z)) {
          throw new Error(`Line ${i + 1} point ${j + 1} has invalid coordinates.`);
        }
        return { x: clamp(rec.x, -WORLD_LIMIT, WORLD_LIMIT), z: clamp(rec.z, -WORLD_LIMIT, WORLD_LIMIT) };
      });
      return {
        id: safeId(l.id) ? l.id : studioId(),
        points,
        kind: VALID_LINE_KINDS.has(l.kind as LineKind) ? (l.kind as LineKind) : 'solid',
        color: VALID_LINE_COLORS.has(l.color as LineColor) ? (l.color as LineColor) : 'white',
        width: clamp(isFiniteNumber(l.width) ? l.width : 0.18, 0.06, 1.2),
        ...(isFiniteNumber(l.dash) ? { dash: clamp(l.dash, 0.4, 20) } : {}),
        ...(l.closed === true ? { closed: true } : {}),
        ...(l.followTrack === false ? { followTrack: false } : {}),
      };
    });
  }

  if (data.pit === null) {
    project.pit = null;
  } else if (data.version === 2 && data.pit !== undefined && (source || (data.pit as TrackJsonPit).draft)) {
    const lane = data.pit as TrackJsonPit;
    if (lane.draft !== undefined) project.pit = readPit(lane.draft);

  } else if (data.pit !== undefined) {
    if (typeof data.pit !== 'object') throw new Error('Track JSON pit must be an object or null.');
    const p = data.pit as Record<string, unknown>;
    if (!isFiniteNumber(p.entryT) || !isFiniteNumber(p.exitT) ||
        !isFiniteNumber(p.lateralOffset) || !isFiniteNumber(p.pitWidth)) {
      throw new Error('Track JSON pit must define finite entryT, exitT, lateralOffset, and pitWidth.');
    }
    const entryT = lapFraction(p.entryT);
    const exitT = lapFraction(p.exitT);
    const pitWidth = clamp(p.pitWidth, 6.0, 14.0);
    const lateralOffset = p.lateralOffset;
    const road = buildStudioTrack({ ...project, pit: null });
    const L = road.totalLength;
    const straddles = entryT > exitT;
    const entryBefore = straddles ? (1 - entryT) * L : lapFraction(exitT - entryT) * L * 0.5;
    const exitAfter = straddles ? exitT * L : lapFraction(exitT - entryT) * L * 0.5;
    const finishHalf = road.getSampleAtS(0).halfWidth;
    const gap = clamp(Math.abs(lateralOffset) - finishHalf - pitWidth / 2, 2.5, 14);
    const garageStyle: StudioGarageStyle = VALID_GARAGES.has(p.garageStyle as StudioGarageStyle)
      ? (p.garageStyle as StudioGarageStyle)
      : 'club';
    const pit: StudioPit = {
      route: 'parallel',
      entryBefore,
      exitAfter,
      width: pitWidth,
      gap: gap,
      speedKmh: clamp(isFiniteNumber(p.speedKmh) ? p.speedKmh : 60, 40, 100),
      boxSpacing: clamp(isFiniteNumber(p.boxSpacing) ? p.boxSpacing : 15, 13, 30),
      servicePosition: clamp(isFiniteNumber(p.servicePosition) ? p.servicePosition : 50, 0, 100),
      garageStyle,
      garageDepth: clamp(isFiniteNumber(p.garageDepth) ? p.garageDepth : 9.5, 8.5, 18),
      entryT,
      exitT,
      lateralOffset,
      pitWidth,
      joinStyle: p.joinStyle === 'lines' ? 'lines' : 'chevrons',
    };
    if (Array.isArray(p.points)) {
      if (p.points.length>256) throw new Error('Maximum 256 pit controls.');
      pit.points = p.points.map(parsePitControl).sort((a, b) => a.at - b.at);
    }
    project.pit = pit;
  }

  if (data.version === 2) readLayers(data,project);
  return project;
}

/**
 * Convenience helper to export any pre-built circuit (defined by control points
 * and a constructed TrackSpline) into the exact same compact JSON package format
 * used by community tracks.
 */
export function exportBuiltTrackJson(
  name: string,
  points: TrackControlPoint[],
  track: TrackSpline,
): string {
  const project: StudioProject = {
    id: studioId(),
    name,
    points,
    props: [],
    kerbs: editableKerbs(track),
  };
  return exportTrackJson(project, track);
}

const safeId = (id: unknown): id is string =>
  typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,160}$/.test(id) && !(id in Object.prototype);

function bounded(value: unknown, min: number, max: number, label: string) {
  if (!isFiniteNumber(value) || value < min || value > max) throw new Error('Invalid ' + label);
  return value;
}

function transform(raw: unknown) {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid scenery transform.');
  const t = raw as Record<string,unknown>;
  const result: import('./placement').SceneryTransform = {
    x: bounded(t.x,-WORLD_LIMIT,WORLD_LIMIT,'prop x'), z: bounded(t.z,-WORLD_LIMIT,WORLD_LIMIT,'prop z'),
    yaw: bounded(t.yaw,-1e5,1e5,'yaw'), lift: bounded(t.lift,-1000,1000,'lift'),
  };
  for (const k of ['scaleX','scaleY','scaleZ','pitch','roll'] as const) {
    if (t[k] !== undefined) result[k] = bounded(t[k],-1000,1000,k);
  }
  return result;
}

function readLayers(data: Record<string,unknown>, project: StudioProject) {
  if (data.props !== undefined) {
    if (!Array.isArray(data.props) || data.props.length > MAX_PROPS) throw new Error('Maximum 350 props.');
    const seen = new Set<string>();
    project.props = data.props.map(p => {
      if (!p || !safeId(p.id) || seen.has(p.id)) throw new Error('Invalid or duplicate prop ID.');
      seen.add(p.id);
      if (typeof p.assetId !== 'string' || !Object.prototype.hasOwnProperty.call(scenery,p.assetId))
        throw new Error('Only built-in scenery can be shared. Remove imported models before exporting.');
      return {...transform(p), id:p.id, assetId:p.assetId, height:bounded(p.height,0.01,1000,'height'),
        detail:bounded(p.detail,0,100,'detail')};
    });
  }
  if (data.venueScenery !== undefined) {
    const edits = data.venueScenery;
    if (!edits || typeof edits !== 'object' || Array.isArray(edits) || Object.keys(edits).length>10000)
      throw new Error('Invalid venue edits or more than 10000 overrides.');
    project.venueScenery = {};
    for (const [id,t] of Object.entries(edits)) {
      if (!safeId(id)) throw new Error('Invalid venue object ID.');
      project.venueScenery[id] = t === null ? null : transform(t);
    }
  }
  if (data.grass !== undefined) {
    const grass = data.grass as StudioProject['grass'];
    if (!grass || typeof grass.automatic !== 'boolean' || !grass.cells || typeof grass.cells !== 'object' ||
        Array.isArray(grass.cells) || Object.keys(grass.cells).length > MAX_GRASS_CELLS) throw new Error('Invalid grass or more than 32000 cells.');
    for (const [key,value] of Object.entries(grass.cells)) {
      if (!/^-?\d{1,4},-?\d{1,4}$/.test(key) || !Number.isInteger(value) || value<0 || value>16895)
        throw new Error('Invalid grass cell.');
    }
    project.grass = {automatic:grass.automatic,cells:grass.cells};
  }
}

function readPit(raw: unknown): StudioPit {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid pit draft.');
  const p = raw as Record<string,unknown>;
  if ((p.route !== 'venue' && p.route !== 'parallel') || !VALID_GARAGES.has(p.garageStyle as StudioGarageStyle))
    throw new Error('Invalid pit route or garage style.');
  const pit: StudioPit = {
    route:p.route, garageStyle:p.garageStyle as StudioGarageStyle,
    entryBefore:bounded(p.entryBefore,0,14000,'entry'), exitAfter:bounded(p.exitAfter,0,14000,'exit'),
    width:bounded(p.width,3,20,'lane width'), gap:bounded(p.gap,0,50,'gap'),
    speedKmh:bounded(p.speedKmh,20,150,'speed limit'), boxSpacing:bounded(p.boxSpacing,5,50,'box spacing'),
    servicePosition:bounded(p.servicePosition,0,100,'service position'), garageDepth:bounded(p.garageDepth,0,50,'garage depth'),
  };
  if (p.joinStyle === 'lines' || p.joinStyle === 'chevrons') pit.joinStyle = p.joinStyle;
  if (p.lateralOffset !== undefined) pit.lateralOffset = bounded(p.lateralOffset,-100,100,'offset');
  if (p.pitWidth !== undefined) pit.pitWidth = bounded(p.pitWidth,6,14,'pit width');
  for (const k of ['entryT','exitT'] as const) if (p[k] !== undefined) pit[k]=bounded(p[k],0,1,k);
  if (p.points !== undefined) {
    if (!Array.isArray(p.points) || p.points.length>256) throw new Error('Maximum 256 pit controls.');
    pit.points = p.points.map(parsePitControl);
  }
  return pit;
}
