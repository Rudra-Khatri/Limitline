import type { CircuitLandscapeProfile } from './spaTerrain';
import type { TrackSpline } from './trackSpline';
import { buildingSite, buildingsOverlap, rectangleOutline, type BuildingSite } from './buildingSites';

type FacilityKind = 'marshal' | 'hospitality' | 'service' | 'plaza' | 'screen' | 'bridge' | 'grandstand';
type Site = readonly [id: string, name: string, kind: FacilityKind, station: number, side: -1 | 1,
  width: number, depth: number, setback?: number];

const VENUE_SITES: Record<string, readonly Site[]> = {
  'red-bull-ring': [
    ['paddock-club', 'Spielberg paddock hospitality', 'hospitality', -109, 1, 57, 22, 12],
    ['team-transport', 'Team transport compound', 'service', -286, 1, 65, 24, 17],
    ['first-corner-village', 'Turn 1 spectator village', 'plaza', 340, -1, 35, 19, 6],
    ['first-corner-post', 'Turn 1 marshal post', 'marshal', 291, 1, 5.2, 4.2],
    ['hillside-screen', 'Hillside spectator screen', 'screen', 822, -1, 11, 5, 7],
    ['hairpin-post', 'Turn 3 marshal post', 'marshal', 1210, -1, 5.2, 4.2],
    ['hairpin-suite', 'Upper hairpin hospitality', 'hospitality', 1280, -1, 34, 15, 12],
    ['downhill-service', 'Downhill recovery staging', 'service', 1870, 1, 29, 15, 5],
    ['turn-four-post', 'Turn 4 marshal post', 'marshal', 2064, -1, 5.2, 4.2],
    ['infield-viewing', 'Infield spectator terrace', 'plaza', 2480, 1, 35, 21, 5],
    ['woodland-post', 'Woodland marshal post', 'marshal', 2854, 1, 5.2, 4.2],
    ['final-sector-camera', 'Final sector broadcast screen', 'screen', 3737, -1, 10, 5, 4],
    ['final-corner-post', 'Final corner marshal post', 'marshal', 4033, 1, 5.2, 4.2],
  ],
  'albert-park': [
    ['melbourne-walk', 'Melbourne Walk precinct', 'plaza', -160, -1, 41, 22, 11],
    ['paddock-club', 'Albert Park paddock hospitality', 'hospitality', -143, 1, 58, 20, 12],
    ['turn-one-screen', 'Turn 1 spectator screen', 'screen', 347, -1, 12, 5, 4],
    ['turn-two-post', 'Turn 2 marshal post', 'marshal', 485, 1, 5, 4],
    ['park-overpass', 'Albert Park pedestrian overpass', 'bridge', 741, -1, 4.8, 0],
    ['gardens-plaza', 'Park spectator precinct', 'plaza', 1148, -1, 36, 20, 5],
    ['gardens-post', 'Park marshal post', 'marshal', 1385, 1, 5, 4],
    ['lakeside-deck', 'Lakeside hospitality deck', 'hospitality', 2162, -1, 39, 17, 7],
    ['lakeside-stand', 'Lakeside temporary grandstand', 'grandstand', 2465, -1, 76, 15, 6],
    ['lakeside-screen', 'Lakeside spectator screen', 'screen', 2724, -1, 13, 5, 4],
    ['lakeside-post', 'Lakeside marshal post', 'marshal', 3240, -1, 5, 4],
    ['park-service', 'Park recovery compound', 'service', 3580, -1, 24, 14, 5],
    ['terrace-plaza', 'Final-sector spectator terrace', 'plaza', 4108, -1, 40, 19, 7],
    ['final-turn-post', 'Final sector marshal post', 'marshal', 4685, -1, 5, 4],
  ],
  buddh: [
    ['race-administration', 'Buddh media and administration', 'hospitality', -189, 1, 65, 27, 18],
    ['support-paddock', 'Buddh support paddock', 'service', -375, 1, 64, 26, 14],
    ['main-stand-plaza', 'Main grandstand entrance', 'plaza', -160, -1, 52, 22, 43],
    ['first-corner-post', 'Turn 1 marshal post', 'marshal', 186, -1, 5.4, 4.4],
    ['hairpin-screen', 'Turn 3 spectator screen', 'screen', 532, -1, 12, 6, 7],
    ['back-straight-post', 'Back straight marshal post', 'marshal', 1020, 1, 5.4, 4.4],
    ['back-straight-support', 'Back straight recovery compound', 'service', 1505, 1, 34, 17, 5],
    ['turn-four-post', 'Turn 4 marshal post', 'marshal', 1788, -1, 5.4, 4.4],
    ['infield-pavilion', 'Infield hospitality pavilion', 'hospitality', 2308, 1, 40, 20, 7],
    ['sweeper-screen', 'Turns 10–11 broadcast screen', 'screen', 3012, -1, 14, 6, 7],
    ['sweeper-stand', 'Buddh infield grandstand', 'grandstand', 3080, -1, 98, 23, 6],
    ['sweeper-plaza', 'Turns 10–11 spectator precinct', 'plaza', 3167, -1, 56, 26, 14],
    ['back-sector-post', 'Back sector marshal post', 'marshal', 3800, 1, 5.4, 4.4],
    ['final-turn-post', 'Final sector marshal post', 'marshal', 4528, -1, 5.4, 4.4],
  ],
};

export interface FacilityPlacement {
  id: string;
  name: string;
  kind: FacilityKind;
  x: number;
  z: number;
  yaw: number;
  width: number;
  depth: number;
  roadwayHeight?: number;
}

export type FacilityBox = (u: number, y: number, v: number, width: number, height: number, depth: number,
  color: number, yaw?: number, pitch?: number, roll?: number) => void;

export function placeVenueFacilities(track: TrackSpline, profile: CircuitLandscapeProfile,
  occupied: (x: number, z: number) => boolean, garages: readonly BuildingSite[]): FacilityPlacement[] {
  const result: FacilityPlacement[] = [];
  const freeGround = (x: number, z: number) => {
    const ground = track.queryVisualGround(x, z);
    const { pos, sample } = track.getInterpolatedAtS(ground.trackS);
    const limit = ground.trackOffset < 0 ? -sample.leftBarrier : sample.rightBarrier;
    return Math.hypot(x - pos.x, z - pos.z) > limit + 1.1 &&
      track.getPitPavementEdge(x, z) > 1.45 && !occupied(x, z) &&
      !result.some(other => {
        const dx = x - other.x, dz = z - other.z;
        const cos = Math.cos(other.yaw), sin = Math.sin(other.yaw);
        return Math.abs(dx * cos - dz * sin) < other.width / 2 + 1 &&
          Math.abs(dx * sin + dz * cos) < other.depth / 2 + 1;
      });
  };

  for (const [id, name, kind, station, preferred, width, nominalDepth, setback = 2] of VENUE_SITES[profile.id] ?? []) {
    // Sites are authored by lap distance. Small offsets account for stand
    // footprints, fences and alternate road/pit alignments in Track Studio.
    for (const [extension, sidestep, side] of [
      [0, 0, preferred], [4, 0, preferred], [8, -11, preferred], [10, 12, preferred],
      [18, -18, preferred], [28, 0, preferred], [38, 0, preferred], [3, 0, -preferred], [12, 13, -preferred],
    ]) {
      const { pos, tangent, right, sample } = track.getInterpolatedAtS(station + sidestep);
      const yaw = Math.atan2(-tangent.z, tangent.x) + (side < 0 ? 0 : Math.PI);
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      const left = sample.leftBarrier - 3 - extension;
      const rightEdge = sample.rightBarrier + 3 + extension;
      const bridge = kind === 'bridge';
      const depth = bridge ? rightEdge - left : nominalDepth;
      const offset = bridge ? (rightEdge + left) / 2 :
        (side < 0 ? sample.leftBarrier : sample.rightBarrier) + side * (setback + extension + depth / 2);
      const x = pos.x + right.x * offset;
      const z = pos.z + right.z * offset;
      if (!bridge) {
        const site = buildingSite(id, name, rectangleOutline(width, depth), { x, z, yaw: yaw * 180 / Math.PI, lift: 0 });
        if (garages.some(garage => buildingsOverlap(site, garage))) continue;
      }
      const clear = (u: number, v: number) => freeGround(x + u * cos + v * sin, z - u * sin + v * cos);
      const along = Math.max(1, Math.ceil(width / 9));
      let fits = true;
      for (let index = 0; index <= along && fits; index++) {
        const u = (index / along - 0.5) * width;
        fits = clear(u, -depth / 2) && clear(u, depth / 2) && (bridge || clear(u, 0));
      }
      if (!fits) continue;
      result.push({ id: `facility-${id}`, name, kind, x, z, yaw, width, depth,
        roadwayHeight: bridge ? pos.y : undefined });
      break;
    }
  }
  return result;
}

const FRAME = 0x434b4d;
const ALLOY = 0x9ba2a0;
const CONCRETE = 0xa9a597;
const ASPHALT = 0x555957;
const WHITE = 0xe8e6d9;

const TINTS: Record<string, [wall: number, trim: number, glass: number, canopy: number]> = {
  'red-bull-ring': [0xc4c4b8, 0x303e53, 0x406272, 0xbcbdb3],
  'albert-park': [0xcfd2c9, 0x287469, 0x4b7074, 0xd7dbd1],
  buddh: [0xc0aa8d, 0x9b5736, 0x46616b, 0xd5c4a4],
};

export function buildFacility(item: FacilityPlacement, profile: CircuitLandscapeProfile, put: FacilityBox,
  ground: (u: number, v: number) => number, label: (text: string, u: number, y: number, v: number, width: number) => void): void {
  const { kind, width: w, depth: d } = item;
  const [wall, trim, glass, canopy] = TINTS[profile.id] ?? TINTS['red-bull-ring'];
  if (kind === 'bridge') {
    const centerHeight = ground(0, 0);
    const deck = Math.max(centerHeight, item.roadwayHeight ?? centerHeight) + 7.4;
    put(0, deck, 0, w, 0.56, d, FRAME);
    put(0, deck + 2.76, 0, w + 0.5, 0.19, d + 0.7, canopy);
    for (const side of [-1, 1]) {
      const u = side * (w / 2 - 0.12);
      for (const height of [0.53, 2.43]) put(u, deck + height, 0, 0.13, 0.16, d, trim);
      const bays = Math.ceil(d / 3.4);
      for (let i = 0; i <= bays; i++) {
        const v = (i / bays - 0.5) * d;
        put(u, deck + 1.52, v, 0.14, 2.15, 0.14, ALLOY);
        if (i < bays) put(u, deck + 1.38, v + d / bays / 2, 0.065, 1.65, d / bays - 0.14, glass);
      }
    }
    for (const side of [-1, 1]) {
      const end = side * (d / 2 - 1.1);
      const soil = ground(0, end);
      const h = deck - soil;
      put(0, soil + h / 2, end, w - 0.2, h, 2.1, CONCRETE);
      for (let y = soil + 1.5; y < deck - 1; y += 2.3) {
        put(0, y, end + side * 1.08, w - 0.76, 1.65, 0.11, glass);
        put(0, y, end + side * 1.145, 0.10, 1.65, 0.12, ALLOY);
        put(0, y, end - side * 1.08, w - 0.76, 1.65, 0.11, glass);
        put(0, y, end - side * 1.145, 0.10, 1.65, 0.12, ALLOY);
      }
      put(0, deck + 0.36, end, w + 0.3, 0.38, 2.38, trim);
    }
    return;
  }

  const outerGround = [-1, 0, 1].flatMap(a => [-1, 0, 1].map(b => ground(a * w / 2, b * d / 2)));
  const base = Math.max(...outerGround) + 0.06;
  const foundation = base - Math.min(...outerGround) + 0.20;
  const top = kind === 'service' || kind === 'plaza' ? ASPHALT : CONCRETE;
  put(0, base - foundation / 2, 0, w, foundation, d, top);

  const pole = (u: number, v: number, h = 5.4) => {
    put(u, base + h / 2, v, 0.12, h, 0.12, ALLOY);
    put(u, base + h - 0.13, v + 0.43, 0.33, 0.16, 1.00, FRAME);
    put(u, base + h - 0.23, v + 0.72, 0.30, 0.045, 0.36, WHITE);
  };
  const safetyPosts = (v: number, spacing = 2.1) => {
    for (let u = -w / 2 + 1.2; u <= w / 2 - 1; u += spacing) {
      put(u, base + 0.43, v, 0.115, 0.86, 0.115, 0x747b75);
      put(u, base + 0.58, v, 0.125, 0.15, 0.125, 0xf2c645);
    }
  };
  const vehicle = (u: number, v: number, color: number, rescue = false) => {
    put(u, base + 0.68, v, 1.86, 0.83, 4.58, color);
    put(u, base + 1.49, v - 0.54, 1.84, 0.92, 3.41, color);
    put(u, base + 1.56, v + 1.17, 1.59, 0.49, 0.085, 0x2c444d);
    for (const a of [-1, 1]) {
      put(u + a * 0.94, base + 1.53, v + 0.58, 0.045, 0.43, 0.94, 0x3a555c);
      for (const b of [-1, 1]) put(u + a * 0.89, base + 0.40, v + b * 1.37, 0.31, 0.65, 0.65, 0x26292a);
      put(u + a * 0.68, base + 0.71, v + 2.29, 0.36, 0.19, 0.06, WHITE);
      put(u + a * 0.69, base + 0.74, v - 2.31, 0.22, 0.32, 0.06, 0x912d31);
    }
    put(u, base + 0.39, v + 2.32, 1.76, 0.16, 0.16, FRAME);
    if (rescue) put(u, base + 2.05, v + 0.69, 1.25, 0.18, 0.29, 0xefae39);
  };

  if (kind === 'marshal') {
    put(0, base + 0.52, -0.24, w - 0.5, 1.02, d - 0.7, wall);
    for (const u of [-w / 2 + 0.39, 0, w / 2 - 0.39]) {
      put(u, base + 1.85, 0.99, 0.12, 1.83, 0.12, FRAME);
      put(u, base + 1.86, -1.43, 0.115, 1.8, 0.115, FRAME);
    }
    put(0, base + 1.84, -1.52, w - 0.65, 1.83, 0.15, trim);
    put(0, base + 2.78, -0.17, w, 0.18, d - 0.14, canopy, 0, -0.075);
    put(0, base + 2.67, 1.74, w, 0.21, 0.12, trim);
    const signFront = (d - 0.7) / 2 - 0.24;
    put(0, base + 0.63, signFront + 0.025, 1.72, 0.78, 0.06, trim);
    label('MARSHAL', 0, base + 0.63, signFront + 0.061, 1.64);
    for (const u of [-1.08, 0.92]) {
      put(u, base + 1.44, 0.48, 0.46, 0.72, 0.29, 0xff832e);
      put(u, base + 1.96, 0.48, 0.24, 0.29, 0.25, 0xb8896b);
    }
    put(w / 2 - 0.51, base + 0.38, 1.75, 0.19, 0.75, 0.22, 0xb82233);
    return;
  }

  if (kind === 'screen') {
    for (const side of [-1, 1]) {
      put(side * w * 0.35, base + 3.45, -0.48, 0.30, 6.9, 0.30, ALLOY);
      put(side * w * 0.19, base + 2.46, -0.48, 0.16, 5.5, 0.16, FRAME, 0, 0, side * 0.52);
    }
    put(0, base + 5.37, 0, w - 0.55, 4.39, 0.58, FRAME);
    put(0, base + 5.37, 0.32, w - 0.9, 4.04, 0.085, 0x2d3f4a);
    put(0, base + 6.71, 0.38, w - 1, 0.84, 0.075, trim);
    label('RACE CONTROL', 0, base + 6.71, 0.43, w * 0.54);
    for (let i = 0; i < 4; i++) {
      const y = base + 5.91 - i * 0.61;
      put(-w * 0.27, y, 0.4, w * 0.16, 0.11, 0.017, [0xe17449, 0x90c3be, 0xc7c58d, 0x9caaa8][i]);
      put(w * 0.07, y, 0.4, w * 0.28, 0.09, 0.017, 0x829396);
    }
    return;
  }

  if (kind === 'plaza') {
    const tents = Math.max(2, Math.floor(w / 8));
    const bay = (w - 3) / tents;
    for (let i = 0; i < tents; i++) {
      const u = -w / 2 + 1.5 + (i + 0.5) * bay;
      const v = -d * 0.18 + (i % 2) * 1.2;
      const span = bay - 0.94;
      for (const x of [-1, 1]) {
        for (const z of [-1, 1]) put(u + x * (span / 2 - 0.14), base + 1.48, v + z * 2.45, 0.12, 2.96, 0.12, ALLOY);
      }
      const sheet = i % 3 ? canopy : trim;
      for (const side of [-1, 1]) put(u, base + 3.33, v + side * 1.33, span + 0.22, 0.12, 2.98, sheet, 0, side * 0.37);
      put(u, base + 2.79, v + 2.65, span + 0.22, 0.33, 0.14, sheet);
      put(u, base + 1.29, v - 2.43, span, 2.57, 0.10, i % 3 ? wall : trim);
      put(u, base + 0.52, v + 1.4, span * 0.64, 1.03, 1.04, trim);
      put(u, base + 1.06, v + 1.4, span * 0.69, 0.066, 1.10, WHITE);
      put(u + span * 0.38, base + 0.46, v + 3.7, 0.36, 0.91, 0.39, 0x46504d);
    }
    put(0, base + 0.024, d * 0.28, w - 2.1, 0.045, 2.2, CONCRETE);
    pole(w / 2 - 1.05, -d / 2 + 0.88);
    pole(-w / 2 + 1.05, -d / 2 + 0.88);
    return;
  }

  const service = kind === 'service';
  const buildingWidth = w - 2.0;
  const buildingDepth = d * (service ? 0.43 : 0.64);
  const front = -d / 2 + 0.8 + buildingDepth;
  const midpoint = front - buildingDepth / 2;
  const eave = service ? 4.85 : 7.44;
  put(0, base + eave / 2, midpoint, buildingWidth, eave, buildingDepth, wall);
  put(0, base + eave + 0.12, midpoint + 0.28, buildingWidth + 0.45, 0.26, buildingDepth + 0.83, canopy);
  put(0, base + eave - 0.02, front + 0.59, buildingWidth + 0.51, 0.36, 0.25, trim);
  put(0, base + 0.22, front + 0.19, buildingWidth, 0.43, 0.38, CONCRETE);
  const bays = Math.max(3, Math.floor(buildingWidth / (service ? 6.7 : 4.1)));
  const bay = buildingWidth / bays;
  for (let i = 0; i < bays; i++) {
    const u = (i + 0.5) * bay - buildingWidth / 2;
    if (service) {
      put(u, base + 1.90, front + 0.027, bay - 0.81, 3.80, 0.065, FRAME);
      for (let seam = 0; seam < 8; seam++) {
        put(u, base + 0.26 + seam * 0.43, front + 0.073, bay - 1.0, 0.35, 0.08, seam % 3 === 0 ? 0x818985 : 0x929893);
      }
      put(u + bay / 2 - 0.3, base + 1.64, front + 0.18, 0.13, 3.25, 0.22, 0xf1bc40);
      put(u + bay / 2 - 0.29, base + 0.028, front + 3.4, 0.082, 0.015, 5.1, WHITE);
      if (i % 2 === 0) vehicle(u, d / 2 - 3.16, i === 0 ? 0xe2e1d4 : 0x9fb4b7, i === 0);
    } else {
      for (const y of [2.12, 5.06]) {
        put(u, base + y, front + 0.028, bay - 0.21, 2.18, 0.075, i % 4 === 1 ? 0x56767b : glass);
        put(u, base + y - 0.38, front + 0.078, bay - 0.14, 0.085, 0.085, ALLOY);
        put(u + bay / 2 - 0.12, base + y, front + 0.105, 0.11, 2.34, 0.15, ALLOY);
        if (i % 3 !== 0) put(u - 0.4, base + y + 0.38, front + 0.068, bay * 0.24, 0.66, 0.044, 0x788482);
      }
      put(u, base + 3.57, front + 0.8, bay - 0.12, 0.18, 1.64, canopy);
      put(u, base + 4.43, front + 1.55, bay - 0.24, 0.92, 0.09, 0x668488);
      put(u + bay / 2 - 0.11, base + 4.18, front + 1.62, 0.094, 1.12, 0.094, FRAME);
    }
    if (i % 2 === 1) {
      put(u, base + eave + 0.45, midpoint - buildingDepth * 0.24, 1.56, 0.68, 0.98, ALLOY);
      put(u, base + eave + 0.80, midpoint - buildingDepth * 0.24, 1.21, 0.055, 0.81, FRAME);
    }
  }
  const signWidth = Math.min(w * 0.71, 14);
  put(0, base + eave - 0.66, front + 0.096, signWidth + 0.16, 0.91, 0.17, trim);
  const sign = service ? 'SERVICE & RECOVERY' : item.id === 'facility-race-administration' ? 'MEDIA CENTRE' : 'HOSPITALITY';
  label(sign, 0, base + eave - 0.66, front + 0.195, signWidth);
  pole(-w / 2 + 0.6, d / 2 - 1.48);
  pole(w / 2 - 0.6, d / 2 - 1.48);
  if (!service) safetyPosts(d / 2 - 0.44);
}
