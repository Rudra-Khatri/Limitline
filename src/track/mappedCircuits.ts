import { smoothstep } from '../core/math';
import { getCircuitProfile } from './circuitProfiles';
import { districtRoutes, routeNotes } from './districtRoutes';
import { escapeWidth } from './venueRunoff';
import type { Vec3 } from '../core/types';
import catalog from '../../scripts/roomCatalog.json';
import layouts from '../../public/assets/circuits/layouts.json';
import type { CircuitLandscapeProfile } from './spaTerrain';
import { TrackSpline, type DrivingLineSetup, type KerbZone, type PitLaneSpec, type TrackControlPoint } from './trackSpline';

interface MappedCircuit {
  name: string;
  shortName: string;
  country: string;
  description: string;
  pitLimitKmh: number;
  accent: string;
  width: number;
  verge: number;
  drivingLine: DrivingLineSetup;
  brakingPoints: readonly number[];
  pit: {
    wall: [before: number, after: number];
    limiter: [start: number, end: number];
    boxes: [first: number, spacing: number];
    merge: number;
  };
}

const VENUES = {
  'red-bull-ring': {
    name: 'Red Bull Ring', shortName: 'Red Bull Ring', country: 'Austria',
    description: 'Spielberg’s 4.318 km Grand Prix layout climbs through the opening corners to the Turn 3 hairpin, then drops into the fast final sector.',
    pitLimitKmh: 80, accent: '#284170', width: 12.6, verge: 11, drivingLine: { cornerSpeedFactor: 0.91 },
    brakingPoints: [283, 1229, 2042, 2517, 2873, 3838],
    pit: { wall: [280, 126], limiter: [247, 775], boxes: [302, 23], merge: 925 },
  },
  'albert-park': {
    name: 'Albert Park Grand Prix Circuit', shortName: 'Albert Park', country: 'Australia',
    description: 'Melbourne’s 5.278 km street circuit follows the lake, with the fast lakeside sweep and the revised 14-corner Grand Prix layout.',
    pitLimitKmh: 80, accent: '#276963', width: 11.4, verge: 5.7, drivingLine: { cornerSpeedFactor: 0.82 },
    brakingPoints: [330, 1068, 1859, 3301, 4094, 4615],
    pit: { wall: [405, 23], limiter: [159, 605], boxes: [255, 25], merge: 668 },
  },
  buddh: {
    name: 'Buddh International Circuit', shortName: 'Buddh International Circuit', country: 'India',
    description: 'Greater Noida’s 5.125 km Grand Prix layout links the Turn 3 hairpin and long back straight with the sweeping Turns 10–11 complex.',
    pitLimitKmh: 80, accent: '#87502e', width: 15, verge: 14, drivingLine: { cornerSpeedFactor: 0.79, apexOffsetFactor: 0.52 },
    brakingPoints: [149, 531, 1815, 2378, 3096, 3725, 4533],
    pit: { wall: [382, 17], limiter: [308, 750], boxes: [374, 26], merge: 848 },
  },
} satisfies Record<keyof typeof layouts, MappedCircuit>;

type OriginalId = keyof typeof VENUES;
export type MappedCircuitId = keyof typeof catalog.timing;
function district(id: MappedCircuitId) {
  const circuit = DISTRICT_CIRCUITS.find(entry => entry.id === id);
  if (!circuit) throw new Error('Unknown circuit '+id);
  return circuit;
}

export function mappedCircuitRoad(id: MappedCircuitId): TrackControlPoint[] {
  if (!(id in VENUES)) return district(id).roadPoints();
  const key = id as OriginalId;
  return roadPoints(key, VENUES[key], layouts[key].road);
}

function roadPoints(id: string, venue: MappedCircuit, road: number[][]): TrackControlPoint[] {
  let distance=0;
  return road.map(([x, y, z], i) => {
    if (i) distance+=Math.hypot(x-road[i-1][0],z-road[i-1][2]);
    // Survey spikes on the lakeside section create a short 13% descent.
    // Filter only the original 6 m samples, leaving edited heights and pit joins intact.
    if (id === 'albert-park' && distance > 1750 && distance < 4600) {
      let sum = 0, weight = 0;
      for (let j = -30; j <= 30; j++) {
        const w = Math.exp(-.005*j*j);
        sum += road[i+j][1]*w;
        weight += w;
      }
      y += (sum/weight-y)*smoothstep(1750,2100,distance)*smoothstep(4600,4250,distance);
    }
    const previous = road[(i - 4 + road.length) % road.length];
    const next = road[(i + 4) % road.length];
    const incoming = Math.atan2(z - previous[2], x - previous[0]);
    const outgoing = Math.atan2(next[2] - z, next[0] - x);
    const angle = Math.atan2(Math.sin(outgoing - incoming), Math.cos(outgoing - incoming));
    const openRunoff = id !== 'albert-park' && venue.verge>4;
    // Opposing legs along the Baku waterfront are only ~10 m apart.
    // Ease the two widths down locally to leave room for the divider.
    const pinch = id === 'district-17' ? Math.max(0, Math.min(1,
      (260 - Math.abs(distance - 2210)) / 55)) : 0;
    const other = id === 'district-17' ? Math.max(0, Math.min(1, (260 - Math.abs(distance - 4760)) / 55)) : 0;
    const roadWidth = openRunoff ? Math.max(13.2, venue.width) : venue.width - 2.2 * Math.max(pinch, other);
    const extra = Math.min(Math.abs(angle) * (id === 'buddh' ? 4.2 : 3.2), 4.2);
    const escape = openRunoff ? Math.min(34, 13 + Math.abs(angle) * 43) : venue.verge + extra;
    return {
      x, y, z, width: roadWidth + extra * (id === 'buddh' ? 0.36 : 0.14), bankingDeg: 0,
      runoffLeft: escapeWidth(id,distance,-1,angle > 0 ? escape : venue.verge),
      runoffRight: escapeWidth(id,distance,1,angle < 0 ? escape : venue.verge),
      gravelLeft: openRunoff && angle > 0.15,
      gravelRight: openRunoff && angle < -0.15,
    };
  });
}

export function createMappedCircuit(id: MappedCircuitId, points = mappedCircuitRoad(id),
  editPit?: (track: TrackSpline, original: PitLaneSpec) => PitLaneSpec): TrackSpline {
  if (!(id in VENUES)) return district(id).build(points, editPit);
  const key = id as OriginalId;
  return buildCircuit(key, VENUES[key], points, layouts[key].pit, editPit);
}

function buildCircuit(id: keyof typeof catalog.timing, venue: MappedCircuit, points: TrackControlPoint[], pit: number[][],
  editPit?: (track: TrackSpline, original: PitLaneSpec) => PitLaneSpec): TrackSpline {

  const pitBase = { entryS: Infinity, exitS: -Infinity, lateralOffset: 15, speedLimitMs: venue.pitLimitKmh / 3.6 };
  const preliminary = new TrackSpline(points, [], pitBase, 4, undefined, {}, false, true);
  const path: Vec3[] = pit.map(([x, y, z]) => ({ x, y, z }));
  const first = path[0], last = path[path.length - 1];
  const entryS = preliminary.queryGround(first.x, first.z).trackS;
  const exitS = preliminary.queryGround(last.x, last.z).trackS;

  const [firstBox, spacingM] = venue.pit.boxes;
  const lastBox = firstBox + spacingM * 9;
  const halfWidth = id === 'albert-park' ? 3.55 : 4.05;
  const pitLane: PitLaneSpec = {
    ...pitBase, path, entryS, exitS, halfWidth,
    apron: [[firstBox - 37, halfWidth], [firstBox - 18, 9], [lastBox + 18, 9], [lastBox + 38, halfWidth]],
    boxOffset: 5.15,
    boxes: { firstS: firstBox, spacingM },
    garageDepth: 10,
    garageRange: [firstBox - 12, lastBox + 12],
    wall: { beforeFinish: venue.pit.wall[0], afterFinish: venue.pit.wall[1], shoulderM: 1.5 },
    speedControl: venue.pit.limiter,
    mergeS: venue.pit.merge,
    tightRunoff: [[0, Infinity]],
  };

  const result = new TrackSpline(points, buildKerbs(preliminary, id), editPit?.(preliminary, pitLane) ?? pitLane,
    4, [catalog.timing[id].s1, catalog.timing[id].s2], venue.drivingLine, false, true);
  // 2024 FIA race configuration. Width is documented, longitudinal
  // placement is estimated from our Turn 9 and 10 exit kerbs.
  if (id === 'red-bull-ring') {
    for (const zone of result.kerbZones) {
      if (zone.side === 'left' && (Math.abs(zone.startS-3680)<40 || Math.abs(zone.startS-3867)<40)) zone.gravelWidth = 2.5;
    }
  }
  result.wideAprons = true;
  if (venue.verge > 4 && id !== 'albert-park') result.kerbWidth = 2;
  return result;
}

function buildKerbs(track: TrackSpline, venueId?: string): KerbZone[] {
  const threshold = getCircuitProfile(venueId).kerbs.curvatureThreshold ?? 0.0055;
  const zones: KerbZone[] = [];
  let active: KerbZone['side'] | undefined;
  let start = 0;
  for (const { s } of track.samples) {
    const curvature = (track.getSampleAtS(s - 7).curvature + track.getSampleAtS(s).curvature * 2 +
      track.getSampleAtS(s + 7).curvature) * 0.25;
    const side = Math.abs(curvature) < threshold ? undefined : curvature > 0 ? 'right' : 'left';
    if (side === active) continue;
    if (active && s - start > 10) {
      zones.push({ startS: Math.max(0, start - 3), endS: s + 2, side: active });
      if (s - start > 22) zones.push({
        startS: s + 4, endS: Math.min(track.totalLength, s + 24), side: active === 'left' ? 'right' : 'left',
      });
    }
    start = s;
    active = side;
  }
  // Exit strips can run into the next apex. Keep one continuous rib phase.
  const merged: KerbZone[] = [];
  const last: Partial<Record<KerbZone['side'], KerbZone>> = {};
  for (const zone of zones) {
    const previous = last[zone.side];
    if (previous && previous.endS >= zone.startS) previous.endS = Math.max(previous.endS,zone.endS);
    else {
      merged.push(zone);
      last[zone.side] = zone;
    }
  }
  return merged;
}

export const MAPPED_CIRCUITS = (Object.keys(VENUES) as OriginalId[]).map(id => {
  const { name, shortName, country, description, pitLimitKmh, accent, brakingPoints } = VENUES[id];
  const { lengthM } = catalog.timing[id];
  const { bounds, lake, stands } = layouts[id];
  const landscape: CircuitLandscapeProfile = { id, name, accent, brakingPoints, bounds, lake, stands };
  return { id, name, shortName, country, description, pitLimitKmh, lengthM, landscape, createTrack: () => createMappedCircuit(id) };
});


export const DISTRICT_CIRCUITS = districtRoutes.map(route => {
  const { city:shortName, name, country, region, lengthM, accent, corners, road, pit,
    braking:brakingPoints, width, wall, boxes, limiter, merge } = route;
  const id = route.id as keyof typeof catalog.timing;
  const street = ['district-12','district-14','district-17','district-18'].includes(id);
  const pitLimitKmh = street ? 60 : 80;
  const description = routeNotes[route.source];
  const venue: MappedCircuit = {
    name,shortName,country,description,pitLimitKmh,accent,brakingPoints,
    width, verge: street ? 4 : 10,
    drivingLine: {cornerSpeedFactor:street?0.76:0.81,apexOffsetFactor:0.42,gradeSeparated:id==='district-05'},
    // The hairpin at Zandvoort runs behind pit lane. Keep all ten
    // garages on the wider approach to the line.
    pit: {wall,limiter,boxes:id==='district-23' ? [119,18] : boxes,merge},
  };
  const xs=road.map(p=>p[0]),zs=road.map(p=>p[2]);
  const x=Math.round((Math.max(...xs)+Math.min(...xs))/2), z=Math.round((Math.max(...zs)+Math.min(...zs))/2);
  const landscape: CircuitLandscapeProfile = {id,name,accent,brakingPoints,
    bounds:[x-2760,z-2760,x+2760,z+2760],stands:[],region,turns:corners,
    lake:[]};
  return {id,name,shortName,country,description,pitLimitKmh,lengthM,landscape,lapRecordId:'gp-'+route.source,
    roadPoints: () => roadPoints(id, venue, road),
    build: (points: TrackControlPoint[], editPit?: (track: TrackSpline, original: PitLaneSpec) => PitLaneSpec) =>
      buildCircuit(id, venue, points, pit, editPit),
    createTrack:()=>buildCircuit(id,venue,roadPoints(id,venue,road),pit)};
});

export const CIRCUIT_CATALOG = [...MAPPED_CIRCUITS, ...DISTRICT_CIRCUITS];
