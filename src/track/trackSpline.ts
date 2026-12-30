import { SurfaceEvolution } from './surfaceEvolution';
import { wheelSurface } from './wheelSurface';
import { clamp, smoothstep, vec3 } from '../core/math';
import type { SurfaceType, Vec3 } from '../core/types';
import type { GroundSample } from '../physics/vehiclePhysics';
import { TrackWalls } from './trackWalls';
import type { CircuitSurface } from './circuitSurface';
import { KERB_WIDTH, kerbRib, kerbSpacing, kerbRamp, kerbLift, kerbWidthAt, type KerbSide, type KerbZone } from './kerbs';
export type { KerbZone } from './kerbs';

// Small-scale paving unevenness below the resolution of the elevation
// spline. World coordinates keep both axles on the same profile, including
// across the lap seam. The longer waves are shared by both sides of the car.
export function pavementReliefM(x: number, z: number): number {
  return 0.0028 * Math.sin(0.19 * x + 0.12 * z)
    + 0.0021 * Math.sin(0.17 * x - 0.28 * z)
    + 0.0011 * Math.sin(0.51 * x + 0.37 * z)
    + 0.00055 * Math.sin(0.76 * x - 0.96 * z);
}

function interpolateApron(a: number | undefined, b: number | undefined, t: number) {
  if (a === undefined && b === undefined) return;
  const start = a ?? 3.2, end = b ?? 3.2;
  return start + (end - start) * t;
}

export interface TrackControlPoint {
  x: number;
  y: number;
  z: number;
  width: number;      // full asphalt width (m)
  bankingDeg: number; // positive = banked toward inside of right turn
  runoffLeft: number; // distance from left asphalt edge to barrier (m)
  runoffRight: number;
  gravelLeft?: boolean;
  gravelRight?: boolean;
  pavedLeft?: number;
  pavedRight?: number;
}

export interface TrackSamplePoint {
  s: number;          // cumulative distance (m)
  pos: Vec3;
  tangent: Vec3;      // unit forward along track
  right: Vec3;        // unit right across track (incorporating banking)
  normal: Vec3;       // unit surface up normal (incorporating slope & banking)
  width: number;      // full asphalt width (m)
  halfWidth: number;
  bankingRad: number;
  curvature: number;  // signed curvature 1/R (+ right turn, - left turn)
  runoffLeft: number;
  runoffRight: number;
  leftBarrier: number;
  rightBarrier: number;
  gravelLeft: boolean;
  gravelRight: boolean;
  pavedLeft?: number;
  pavedRight?: number;
  kerbLeft: boolean;
  kerbRight: boolean;
  sector: 1 | 2 | 3;
  racingOffset: number; // optimal lateral offset (m)
  targetSpeedMs: number;
  cornerCurvature?: number;
  cornerFactor?: number;
}

export interface PitLaneSpec {
  entryS: number;
  exitS: number;
  /** Optional normalized [0, 1) main-track spline station for pit entry branching. */
  entryT?: number;
  /** Optional normalized [0, 1) main-track spline station for pit exit rejoining. */
  exitT?: number;
  lateralOffset: number; // + right or - left of main centerline (m)
  /** Full fast-lane width (m); mirrors halfWidth * 2 when set parametrically. */
  pitWidth?: number;
  speedLimitMs: number;
  path?: readonly Vec3[];
  halfWidth?: number;
  apron?: readonly (readonly [distance: number, outerWidth: number])[];
  boxOffset?: number;
  boxHalfWidth?: number;
  boxes?: { firstS: number; spacingM: number };
  garageDepth?: number;
  garageStyle?: 'club' | 'grand-prix' | 'open';
  garageRange?: readonly [start: number, end: number];
  retaining?: readonly (readonly [from: number, to: number, height: number])[];
  speedControl?: readonly [number, number]; // distance along the mapped lane
  mergeS?: number; // first point where the pit exit joins the GP road
  wall?: { centerS?: number; beforeFinish: number; afterFinish: number; shoulderM: number };
  garageBarrierOffset?: number; // GP offset of the perimeter barrier behind the garages
  tightRunoff?: readonly (readonly [from: number, to: number])[];
  joinStyle?: 'chevrons' | 'lines';
}

export interface DrivingLineSetup {
  cornerSpeedFactor?: number;
  apexOffsetFactor?: number;
  gradeSeparated?: boolean;
}

export const PIT_SHOULDER_M = 6;
export const PIT_BOX_OFFSET = 2.45;

export const TRACK_SURFACE_LIFTS = {
  asphalt: 0.02,
  painted: 0.026,
  pitlane: 0.025,
  runoff: -0.01,
};

interface PitLocation {
  y: number;
  normal: Vec3;
  distance: number;
  s: number;
  offset: number;
  tangentX: number;
  tangentZ: number;
}

// Nonuniform Hermite tangents with alpha = 1/2. Share the spatial
// knot intervals with width, banking and runoff on the same segment.
export function centripetal(a: Vec3, b: Vec3, c: Vec3, d: Vec3) {
  const knot = (p: Vec3, q: Vec3) => Math.max(1e-5, Math.sqrt(Math.hypot(p.x-q.x, p.y-q.y, p.z-q.z)));
  const u = knot(a,b), v = knot(b,c), w = knot(c,d);
  return (p: number, q: number, r: number, s: number, t: number) => {
    const m = v * ((q-p)/u - (r-p)/(u+v)) + r-q;
    const n = v * ((s-r)/w - (s-q)/(v+w)) + r-q;
    return q + t * (m + t * (3*(r-q) - 2*m - n + t*(m+n-2*(r-q))));
  };
}


export function samplePitPath(path: readonly Vec3[]): { points: Vec3[]; distances: number[]; knots: number[] } {
  const points: Vec3[] = [], distances: number[] = [], knots: number[] = [];
  const append = (point: Vec3) => {
    const previous = points.at(-1);
    const span = previous ? Math.hypot(point.x - previous.x, point.z - previous.z) : 0;
    if (previous && span < 1e-6) return;
    points.push(point);
    distances.push((distances.at(-1) ?? 0) + span);
  };
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const before = path[i - 1] ?? vec3(2 * a.x - b.x, 2 * a.y - b.y, 2 * a.z - b.z);
    const after = path[i + 2] ?? vec3(2 * b.x - a.x, 2 * b.y - a.y, 2 * b.z - a.z);
    const catmullRom = centripetal(before, a, b, after);
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.8));
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      append(vec3(catmullRom(before.x, a.x, b.x, after.x, t), catmullRom(before.y, a.y, b.y, after.y, t),
        catmullRom(before.z, a.z, b.z, after.z, t)));
      if (step === 0) knots.push(distances.at(-1)!);
    }
  }
  if (path.length) {
    append(path.at(-1)!);
    knots.push(distances.at(-1)!);
  }
  return { points, distances, knots };
}

export class TrackSpline {
  public kerbWidth = KERB_WIDTH;
  public wideAprons = false;
  public apronWidth(sample: TrackSamplePoint, side:number) {
    const width = side < 0 ? sample.pavedLeft : sample.pavedRight;
    if (width !== undefined) return Math.min(width, Math.max(0,Math.abs(side < 0 ? sample.leftBarrier : sample.rightBarrier) - sample.halfWidth - 0.2));
    if (!this.wideAprons) return 3.2;
    const verge = side<0 ? sample.runoffLeft : sample.runoffRight;
    const available = (side<0 ? -sample.leftBarrier : sample.rightBarrier)-sample.halfWidth;
    return Math.min(available-0.2,3.2+Math.max(0,verge-12)*0.58);
  }

  public readonly samples: TrackSamplePoint[] = [];
  public readonly totalLength: number;
  public readonly evolution: SurfaceEvolution;
  public readonly kerbZones: KerbZone[];
  private authoredKerbs?: Record<KerbSide, KerbZone[][]>;

  public setEditedKerbs(zones: KerbZone[]): void {
    this.kerbZones.splice(0, this.kerbZones.length, ...zones);
    const n = this.samples.length;
    const bins = { left: Array.from({ length: n }, (): KerbZone[] => []), right: Array.from({ length: n }, (): KerbZone[] => []) };
    for (const zone of zones) {
      const start = Math.floor(zone.startS / this.totalLength * n);
      const end = Math.min(n - 1, Math.floor(zone.endS / this.totalLength * n));
      for (let i = start; i <= end; i++) bins[zone.side][i].push(zone);
    }
    this.authoredKerbs = bins;
    for (const sample of this.samples) {
      sample.kerbLeft = Boolean(this.editedKerbAt(sample.s, 'left'));
      sample.kerbRight = Boolean(this.editedKerbAt(sample.s, 'right'));
    }
  }

  public pitKerbGap(s: number, side: number): boolean {
    if (side !== this.pitSide || !this.pitLength) return false;
    const row = this.getSampleAtS(s);
    return this.isPitRoadOpening(row.pos.x + row.right.x*side*row.halfWidth,
      row.pos.z + row.right.z*side*row.halfWidth);
  }

  private editedKerbAt(s: number, side: KerbSide): KerbZone | undefined {
    const cells = this.authoredKerbs?.[side];
    const zones = cells?.[Math.min(cells.length - 1, Math.floor(s / this.totalLength * cells.length))];
    for (let i = (zones?.length ?? 0) - 1; i >= 0; i--) {
      const zone = zones![i];
      if (s >= zone.startS && s <= zone.endS)
        return this.pitKerbGap(s, side === 'left' ? -1 : 1) ? undefined : zone;
    }
  }
  // Sparse two-metre cells index the very triangles used to render the splitter.
  private splitter?: (x: number, z: number) => number;
  setSplitterSurface(vertices: number[]) {
    const cells = new Map<number, number[]>();
    const key = (x: number, z: number) => x * 65536 + z;
    for (let i=0; i<vertices.length; i+=9) {
      const ax=vertices[i], az=vertices[i+2], bx=vertices[i+3], bz=vertices[i+5], cx=vertices[i+6], cz=vertices[i+8];
      for (let x=Math.floor(Math.min(ax,bx,cx)/2); x<=Math.max(ax,bx,cx)/2; x++) {
        for (let z=Math.floor(Math.min(az,bz,cz)/2); z<=Math.max(az,bz,cz)/2; z++) {
          const id = key(x,z);
          if (!cells.has(id)) cells.set(id, []);
          cells.get(id)!.push(i);
        }
      }
    }
    this.splitter = !cells.size ? undefined : (x,z) => {
      const entries = cells.get(key(Math.floor(x/2),Math.floor(z/2)));
      let top = -Infinity;
      if (entries) for (const i of entries) {
        const ax=vertices[i], az=vertices[i+2], dx=x-ax, dz=z-az;
        const ux=vertices[i+3]-ax, uz=vertices[i+5]-az, vx=vertices[i+6]-ax, vz=vertices[i+8]-az;
        const det=ux*vz-uz*vx;
        if (Math.abs(det)<1e-10) continue;
        const u=(dx*vz-dz*vx)/det, v=(ux*dz-uz*dx)/det;
        if (u>=0 && v>=0 && u+v<=1) top=Math.max(top,(1-u-v)*vertices[i+1]+u*vertices[i+4]+v*vertices[i+7]);
      }
      return top;
    };
  }

  get pitSide(): 1 | -1 { return this.pitLane.lateralOffset < 0 ? -1 : 1; }

  inPitSpan(s: number, pad = 0) {
    const {entryS, exitS} = this.pitLane;
    if (!Number.isFinite(entryS) || !Number.isFinite(exitS)) return false;
    return entryS <= exitS
      ? (s >= entryS-pad && s <= exitS+pad) || s+this.totalLength <= exitS+pad || s-this.totalLength >= entryS-pad
      : s >= entryS-pad || s <= exitS+pad;
  }

  inPitWall(s: number) {
    const wall = this.pitLane.wall;
    return !!wall && wrapStation(s-(wall.centerS ?? 0)+wall.beforeFinish, this.totalLength) <= wall.beforeFinish+wall.afterFinish;
  }

  public readonly pitLane: PitLaneSpec;
  public readonly walls: TrackWalls;
  public readonly sectorSplits: readonly [number, number];
  public get pitDistances(): readonly number[] { return this.pitSamples.knots; }
  public readonly pitLength: number;
  public modelSurface?: CircuitSurface;

  public setModelSurface(surface: CircuitSurface): void {
    this.modelSurface = surface;
    const laneHalfWidth = this.pitLane.halfWidth ?? 3.6;
    const clearOfPit = (x: number, y: number, z: number): boolean => {
      const pit = this.getPitLocation(x, z);
      if (!pit || Math.abs(pit.y - y) > 1.7) return true;
      return this.pitSide * pit.offset < -laneHalfWidth - 1.5 || this.pitSide * pit.offset > this.getPitApronWidth(pit.s) + 1.5;
    };
    this.walls.setModelWalls(surface.walls.filter(({ start: a, end: b }) =>
      clearOfPit(a.x, a.y, a.z) && clearOfPit(b.x, b.y, b.z) &&
      clearOfPit((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, (a.z + b.z) * 0.5)));
  }

  // Spatial grid for O(1) global closest-point fallback (when hintS is absent or car jumped)
  private wheelRay?: ReturnType<typeof wheelSurface>;
  private readonly gridCellSize = 40;
  private readonly grid = new Map<string, number[]>();
  private readonly pitCells = new Map<number, number[]>();
  private readonly pitGrid = new Map<number, number[]>();
  private readonly pitSamples: ReturnType<typeof samplePitPath>;
  private get pitPath() { return this.pitSamples.points; }
  private get pitSampleDistances() { return this.pitSamples.distances; }
  private readonly pitTiming?: { entry: number; finish: number; exit: number };
  private readonly boundSampleAtS = (s: number): TrackSamplePoint => this.getSampleAtS(s);

  constructor(
    controlPoints: TrackControlPoint[],
    kerbZones: KerbZone[],
    pitLane: PitLaneSpec,
    samplesPerSegment = 48,
    sectorSplits?: readonly [number, number],
    private readonly drivingLineSetup: DrivingLineSetup = {},
    public readonly usesModelSurface = false,
    studioWidths = false,
  ) {
    this.kerbZones = kerbZones;
    this.pitLane = pitLane;

    const n = controlPoints.length;
    const rawPts: {
      pos: Vec3;
      width: number;
      bankingRad: number;
      runoffLeft: number;
      runoffRight: number;
      gravelLeft: boolean;
      gravelRight: boolean;
      pavedLeft?: number;
      pavedRight?: number;
    }[] = [];

    for (let i = 0; i < n; i++) {
      const p0 = controlPoints[(i - 1 + n) % n];
      const p1 = controlPoints[i];
      const p2 = controlPoints[(i + 1) % n];
      const p3 = controlPoints[(i + 2) % n];

      const catmullRom = centripetal(p0, p1, p2, p3);
      // Long hand-drawn spans need extra samples before arc-length resampling.
      const steps = Math.max(samplesPerSegment, Math.min(640, Math.ceil(Math.hypot(p2.x-p1.x, p2.z-p1.z) / 1.5)));
      for (let j = 0; j < steps; j++) {
        const t = j / steps;
        const x = catmullRom(p0.x, p1.x, p2.x, p3.x, t);
        const y = catmullRom(p0.y, p1.y, p2.y, p3.y, t);
        const z = catmullRom(p0.z, p1.z, p2.z, p3.z, t);
        const width = catmullRom(p0.width, p1.width, p2.width, p3.width, t);
        const bankingDeg = catmullRom(p0.bankingDeg, p1.bankingDeg, p2.bankingDeg, p3.bankingDeg, t);
        const runoffLeft = catmullRom(p0.runoffLeft, p1.runoffLeft, p2.runoffLeft, p3.runoffLeft, t);
        const runoffRight = catmullRom(p0.runoffRight, p1.runoffRight, p2.runoffRight, p3.runoffRight, t);

        rawPts.push({
          pos: vec3(x, y, z),
          width: studioWidths ? clamp(width, 6, 32) : clamp(width, 10, 20),
          bankingRad: (-bankingDeg * Math.PI) / 180,
          runoffLeft: clamp(runoffLeft, 4, 150),
          runoffRight: clamp(runoffRight, 4, 150),
          pavedLeft: interpolateApron(p1.pavedLeft,p2.pavedLeft,smoothstep(0,1,t)),
          pavedRight: interpolateApron(p1.pavedRight,p2.pavedRight,smoothstep(0,1,t)),
          gravelLeft: t < 0.5 ? Boolean(p1.gravelLeft) : Boolean(p2.gravelLeft),
          gravelRight: t < 0.5 ? Boolean(p1.gravelRight) : Boolean(p2.gravelRight),
        });
      }
    }

    // Resample to uniform 2.0 m arc-length intervals for O(1) indexing & ultra-fast lookups
    const arcLengths: number[] = [0];
    let accum = 0;
    const totalRaw = rawPts.length;
    for (let i = 1; i <= totalRaw; i++) {
      const a = rawPts[i - 1].pos;
      const b = rawPts[i % totalRaw].pos;
      accum += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      arcLengths.push(accum);
    }
    this.totalLength = accum;
    this.evolution = new SurfaceEvolution(accum);
    this.sectorSplits = sectorSplits ?? [accum * 0.34, accum * 0.68];
    const pitPath = pitLane.path;
    this.pitSamples = samplePitPath(pitPath ?? []);
    this.pitLength = this.pitSampleDistances.at(-1) ?? 0;
    if (pitPath) this.indexPitPath();

    const targetCount = Math.round(this.totalLength / 2.0);
    const ds = this.totalLength / targetCount;

    let rawIdx = 0;
    for (let k = 0; k < targetCount; k++) {
      const targetS = k * ds;
      while (rawIdx < totalRaw - 1 && arcLengths[rawIdx + 1] < targetS) {
        rawIdx++;
      }
      const s0 = arcLengths[rawIdx];
      const s1 = arcLengths[rawIdx + 1];
      const alpha = s1 > s0 ? (targetS - s0) / (s1 - s0) : 0;
      const a = rawPts[rawIdx];
      const b = rawPts[(rawIdx + 1) % totalRaw];

      this.samples.push({
        s: targetS,
        pos: vec3(
          a.pos.x + (b.pos.x - a.pos.x) * alpha,
          a.pos.y + (b.pos.y - a.pos.y) * alpha,
          a.pos.z + (b.pos.z - a.pos.z) * alpha
        ),
        tangent: vec3(0, 0, -1),
        right: vec3(1, 0, 0),
        normal: vec3(0, 1, 0),
        width: a.width + (b.width - a.width) * alpha,
        halfWidth: (a.width + (b.width - a.width) * alpha) * 0.5,
        bankingRad: a.bankingRad + (b.bankingRad - a.bankingRad) * alpha,
        curvature: 0,
        leftBarrier: 0,
        rightBarrier: 0,
        runoffLeft: a.runoffLeft + (b.runoffLeft - a.runoffLeft) * alpha,
        runoffRight: a.runoffRight + (b.runoffRight - a.runoffRight) * alpha,
        pavedLeft: interpolateApron(a.pavedLeft,b.pavedLeft,alpha),
        pavedRight: interpolateApron(a.pavedRight,b.pavedRight,alpha),
        gravelLeft: alpha < 0.5 ? a.gravelLeft : b.gravelLeft,
        gravelRight: alpha < 0.5 ? a.gravelRight : b.gravelRight,
        kerbLeft: false,
        kerbRight: false,
        sector: 1,
        racingOffset: 0,
        targetSpeedMs: 80,
      });
    }

    const m = this.samples.length;
    // Compute tangents, banked frames, curvature, sectors, kerbs
    for (let i = 0; i < m; i++) {
      const prev = this.samples[(i - 1 + m) % m];
      const curr = this.samples[i];
      const next = this.samples[(i + 1) % m];

      const tx = next.pos.x - prev.pos.x;
      const ty = next.pos.y - prev.pos.y;
      const tz = next.pos.z - prev.pos.z;
      const tLen = Math.hypot(tx, ty, tz) || 1;
      curr.tangent = vec3(tx / tLen, ty / tLen, tz / tLen);

      // Horizontal right = tangent x worldUp (0,1,0) -> (-tz, 0, tx) normalized
      // Check: if tangent = (0,0,-1), tangent x (0,1,0) = (1,0,0) -> +X right!
      const rx0 = -curr.tangent.z;
      const rz0 = curr.tangent.x;
      const rLen0 = Math.hypot(rx0, rz0) || 1;
      const rxFlat = rx0 / rLen0;
      const rzFlat = rz0 / rLen0;

      // Base surface normal = rightFlat x tangent (points upward)
      // Check: (1,0,0) x (0,0,-1) = (0,1,0) -> +Y!
      const nx0 = 0 * curr.tangent.z - rzFlat * curr.tangent.y;
      const ny0 = rzFlat * curr.tangent.x - rxFlat * curr.tangent.z;
      const nz0 = rxFlat * curr.tangent.y - 0 * curr.tangent.x;

      // Apply banking rotation around tangent axis
      const cb = Math.cos(curr.bankingRad);
      const sb = Math.sin(curr.bankingRad);
      curr.right = vec3(
        rxFlat * cb + nx0 * sb,
        ny0 * sb,
        rzFlat * cb + nz0 * sb
      );
      curr.normal = vec3(
        nx0 * cb - rxFlat * sb,
        ny0 * cb,
        nz0 * cb - rzFlat * sb
      );

      // Signed curvature in XZ plane: positive = turning right, negative = turning left
      const tPrevX = curr.pos.x - prev.pos.x;
      const tPrevZ = curr.pos.z - prev.pos.z;
      const tNextX = next.pos.x - curr.pos.x;
      const tNextZ = next.pos.z - curr.pos.z;
      const lPrev = Math.hypot(tPrevX, tPrevZ) || 1;
      const lNext = Math.hypot(tNextX, tNextZ) || 1;
      const crossXZ = (tPrevX * tNextZ - tPrevZ * tNextX) / (lPrev * lNext);
      // Check sign: tangent (0,0,-1) turning right toward (+1,0,0):
      // tPrev = (0, -1), tNext = (+0.1, -1) -> cross = 0*(-1) - (-1)*(+0.1) = +0.1 > 0!
      // So crossXZ > 0 means turning RIGHT!
      curr.curvature = crossXZ / ds;

      const pitClearance = pitPath ? 0 : smoothstep(-18, 0, curr.s - this.pitLane.entryS)
        + (1 - smoothstep(0, 18, curr.s - this.pitLane.exitS));
      const pitSide = this.pitLane.lateralOffset < 0 ? -1 : 1;
      curr.leftBarrier = -(curr.halfWidth + curr.runoffLeft);
      curr.rightBarrier = curr.halfWidth + curr.runoffRight;
      if (!pitPath) {
        const offset = (Math.abs(this.pitLane.lateralOffset) + 5) * Math.min(1, pitClearance);
        if (pitSide > 0) curr.rightBarrier = Math.max(curr.rightBarrier, offset);
        else curr.leftBarrier = -Math.max(-curr.leftBarrier, offset);
      }
      if (pitLane.garageBarrierOffset && pitLane.wall) {
        const s = wrapStation(curr.s - (pitLane.wall.centerS ?? 0) + this.totalLength/2, this.totalLength) - this.totalLength/2;
        const frontage = smoothstep(-pitLane.wall.beforeFinish - 35, -pitLane.wall.beforeFinish, s) *
          (1 - smoothstep(pitLane.wall.afterFinish, pitLane.wall.afterFinish + 35, s));
        if (pitSide > 0) {
          curr.rightBarrier += Math.max(0, pitLane.garageBarrierOffset - curr.rightBarrier) * frontage;
        } else {
          curr.leftBarrier -= Math.max(0, pitLane.garageBarrierOffset + curr.leftBarrier) * frontage;
        }
      }

      // Sector assignment (roughly 1/3 each)
      curr.sector = curr.s < this.sectorSplits[0] ? 1 : curr.s < this.sectorSplits[1] ? 2 : 3;

      curr.kerbLeft = this.kerbZones.some(
        (k) => k.side === 'left' && curr.s >= k.startS && curr.s <= k.endS
      );
      curr.kerbRight = this.kerbZones.some(
        (k) => k.side === 'right' && curr.s >= k.startS && curr.s <= k.endS
      );

      // Register in spatial grid
      const gx = Math.floor(curr.pos.x / this.gridCellSize);
      const gz = Math.floor(curr.pos.z / this.gridCellSize);
      const key = `${gx},${gz}`;
      let list = this.grid.get(key);
      if (!list) {
        list = [];
        this.grid.set(key, list);
      }
      list.push(i);
    }

    if (this.pitLength > 0 && pitLane.garageBarrierOffset) {
      this.flareBarrierAroundPitCorridor();
    }
    this.fitInsideRunoff();
    this.computeRacingLineAndSpeedProfile();
    if (this.pitLength > 0) {
      const start = this.pitPath[0];
      const end = this.pitPath.at(-1)!;
      const finish = this.samples[0];
      const distanceToLine = (p: Vec3) => (p.x - finish.pos.x) * finish.tangent.x +
        (p.z - finish.pos.z) * finish.tangent.z;
      const after = this.pitPath.findIndex(p => distanceToLine(p) >= 0);
      if (after > 0) {
        const beforeLine = distanceToLine(this.pitPath[after - 1]);
        const afterLine = distanceToLine(this.pitPath[after]);
        const fraction = -beforeLine / (afterLine - beforeLine);
        this.pitTiming = {
          entry: this.queryGround(start.x, start.z).trackS,
          finish: this.pitSampleDistances[after - 1] + fraction *
            (this.pitSampleDistances[after] - this.pitSampleDistances[after - 1]),
          exit: this.queryGround(end.x, end.z).trackS,
        };
      }
    }
    if (kerbZones.length) this.setEditedKerbs(kerbZones);
    this.walls = new TrackWalls(this);
  }

  /**
   * Ensures the outer perimeter barrier routes cleanly around the full pit lane,
   * apron, and garage footprint when `garageBarrierOffset` is active, so barriers
   * never cut across the pit entry taper, service lane, or pit exit merge.
   */
  private flareBarrierAroundPitCorridor(): void {
    const pitSide = this.pitLane.lateralOffset < 0 ? -1 : 1;
    const key = pitSide > 0 ? 'rightBarrier' : 'leftBarrier';
    const n = this.samples.length;
    const required = new Float32Array(n);
    const step = 2.0;
    const pad = 2.4;
    for (let d = 0; d <= this.pitLength; d += step) {
      const s = Math.min(d, this.pitLength);
      const outer = pitSide * (this.getPitApronWidth(s) + this.getPitGarageDepth(s));
      const inner = -pitSide * this.getPitLaneHalfWidth(s);
      for (const edgeOffset of [outer, inner]) {
        const station = this.getPitStation(s, edgeOffset);
        if (!station) continue;
        const { x, z } = station.position;
        // Find nearest main-track sample within the pit corridor using the spatial grid.
        const gx = Math.floor(x / this.gridCellSize);
        const gz = Math.floor(z / this.gridCellSize);
        let bestIdx = -1;
        let bestD2 = Infinity;
        for (let ox = -1; ox <= 1; ox++) {
          for (let oz = -1; oz <= 1; oz++) {
            const list = this.grid.get(`${gx + ox},${gz + oz}`);
            if (!list) continue;
            for (const idx of list) {
              const p = this.samples[idx].pos;
              const d2 = (x - p.x) ** 2 + (z - p.z) ** 2;
              if (d2 < bestD2) { bestD2 = d2; bestIdx = idx; }
            }
          }
        }
        if (bestIdx < 0) continue;
        const sample = this.samples[bestIdx];
        const lat = pitSide * ((x - sample.pos.x) * sample.right.x + (z - sample.pos.z) * sample.right.z);
        if (lat > sample.halfWidth + 0.25 && lat + pad > required[bestIdx]) {
          required[bestIdx] = lat + pad;
        }
      }
    }
    // Smoothly flare into and out of the pit perimeter so corners stay clean and miter-safe.
    for (let i = 0; i < n; i++) {
      const target = required[i];
      if (target <= 0) continue;
      for (let off = -16; off <= 16; off++) {
        const j = (i + off + n) % n;
        const dist = Math.abs(off) * (this.totalLength / n);
        const blend = 1 - smoothstep(0, 32, dist);
        const cur = Math.abs(this.samples[j][key]);
        const next = Math.max(cur, this.samples[j].halfWidth + this.samples[j][pitSide > 0 ? 'runoffRight' : 'runoffLeft'] +
          Math.max(0, target - (this.samples[j].halfWidth + this.samples[j][pitSide > 0 ? 'runoffRight' : 'runoffLeft'])) * blend);
        this.samples[j][key] = pitSide * next;
      }
    }
  }

  private fitInsideRunoff(): void {
    const clearance = 0.67;
    const count = this.samples.length;
    for (const side of [-1, 1]) {
      const key = side < 0 ? 'leftBarrier' : 'rightBarrier';
      const widths = this.samples.map(sample => sample[key] * side);
      for (let i = 0; i < count; i++) {
        const a = this.samples[i], b = this.samples[(i + 1) % count];
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const length = Math.hypot(dx, dz);
        if (length < 1e-4) continue;
        // Keep every rail profile advancing along the bend, including its back face.
        const convergence = side * ((a.right.x - b.right.x) * dx + (a.right.z - b.right.z) * dz) / length;
        if (convergence <= 0) continue;
        const limit = Math.max(Math.max(a.halfWidth, b.halfWidth) + 1.15, 0.81 * length / convergence - clearance);
        if (limit >= Math.max(widths[i], widths[(i + 1) % count])) continue;
        for (let offset = -36; offset <= 37; offset++) {
          const j = (i + offset + count) % count;
          const ds = this.samples[j].s - a.s;
          const distance = Math.max(0, Math.min(Math.abs(ds), this.totalLength - Math.abs(ds)) - length);
          const floor = this.samples[j].halfWidth + 1.15;
          widths[j] = Math.min(widths[j], Math.max(floor, limit + distance * 0.37));
        }
      }
      // Opposing arms of a hairpin can meet even when both individual edges
      // advance correctly. Keep each rail on its own side of the gap.
      const limits = widths.slice();
      const cellSize = this.gridCellSize;
      for (let i = 0; i < count; i++) {
        const sample = this.samples[i];
        const { x, y, z } = sample.pos;
        const reach = 2 * (widths[i] + clearance);
        for (let cx = Math.floor((x - reach) / cellSize); cx <= Math.floor((x + reach) / cellSize); cx++) {
          for (let cz = Math.floor((z - reach) / cellSize); cz <= Math.floor((z + reach) / cellSize); cz++) {
            const neighbors = this.grid.get(`${cx},${cz}`);
            if (!neighbors) continue;
            for (const index of neighbors) {
              const neighbor = this.samples[index];
              const distance = Math.abs(neighbor.s - sample.s);
              if (Math.min(distance, this.totalLength - distance) < 28) continue;
              const dy = Math.abs(y - neighbor.pos.y);
              // Allow crossing bridges (e.g. Suzuka, parallel < 0.75) to pass overhead undisturbed,
              // while clamping truly parallel switchback terraces (e.g. Monaco Mirabeau, parallel ~ 0.96) cleanly apart.
              const parallel = Math.abs(sample.tangent.x * neighbor.tangent.x + sample.tangent.z * neighbor.tangent.z);
              if (dy > 5 && (dy > 12 || parallel < 0.75)) continue;
              const dx = neighbor.pos.x - x;
              const dz = neighbor.pos.z - z;
              const across = side * (sample.right.x * dx + sample.right.z * dz);
              if (across <= 0) continue;
              const midpoint = (dx * dx + dz * dz) / (2 * across);
              // On tight two-way street medians (e.g. Baku Neftchilar Ave) allow the barrier to hug the white line
              // rather than protruding into the opposing asphalt lane.
              const tightFloor = Math.min(sample.halfWidth + 1.15, Math.max(sample.halfWidth + 0.05, midpoint - 0.10));
              limits[i] = Math.min(limits[i], Math.max(tightFloor, midpoint - clearance - 0.55));
            }
          }
        }
      }
      for (let i = 0; i < count; i++) {
        if (limits[i] >= widths[i]) continue;
        const tightCap = Math.min(this.samples[i].halfWidth + 1.15, limits[i]);
        for (let offset = -28; offset <= 28; offset++) {
          const j = (i + offset + count) % count;
          const distance = Math.abs(this.samples[j].s - this.samples[i].s);
          const limit = limits[i] + Math.min(distance, this.totalLength - distance) * 0.43;
          const floor = offset === 0 ? tightCap : this.samples[j].halfWidth + 1.15;
          widths[j] = Math.min(widths[j], Math.max(limit, floor));
        }
      }
      for (const [i, sample] of this.samples.entries()) sample[key] = side * widths[i];
    }
  }

  /**
   * Computes a smooth apex-hugging racing line and physically-consistent target speed
   * profile using forward/backward acceleration/braking integration.
   */
  public computeRacingLineAndSpeedProfile(): void {
    const m = this.samples.length;
    const ds = this.totalLength / m;

    // Weight the apex toward the inside and the approach/exit toward the outside.
    let offsets = new Float32Array(m);
    let smoothed = new Float32Array(m);
    const apexOffset = (this.drivingLineSetup.apexOffsetFactor ?? 1) ** 0.8;
    for (let i = 0; i < m; i++) {
      let apexCurvature = 0;
      let approachCurvature = 0;
      for (let k = -24; k <= 24; k++) {
        const curvature = this.samples[(i + k + m) % m].curvature;
        // Move the inside target a little past the geometric apex and
        // give the approach more room to open the steering on exit.
        const distance = Math.abs(k + 0.5);
        apexCurvature += curvature * Math.max(0, 1 - distance / 9);
        approachCurvature += curvature * Math.max(0, 1 - Math.abs(distance - 18) / 7) * (k > 0 ? 1.06 : 0.94);
      }
      const maxOffset = this.samples[i].halfWidth - 2;
      offsets[i] = clamp((apexCurvature - approachCurvature * 0.34) * 62 * apexOffset, -maxOffset, maxOffset);
    }
    for (let pass = 0; pass < 8; pass++) {
      for (let i = 0; i < m; i++) {
        smoothed[i] = (offsets[(i - 2 + m) % m] + 2 * offsets[i] + offsets[(i + 2) % m]) * 0.25;
      }
      [offsets, smoothed] = [smoothed, offsets];
    }

    for (let i = 0; i < m; i++) {
      const sample = this.samples[i];
      const maxOffset = sample.halfWidth - 2;
      sample.racingOffset = clamp(offsets[i], -maxOffset, maxOffset);
    }

    // Estimate class-specific corner speed from mechanical grip and aero load.
    const speedLimit = new Float32Array(m);
    const cornerSpeedFactor = this.drivingLineSetup.cornerSpeedFactor ?? 1;
    for (let i = 0; i < m; i++) {
      let curvature = 0;
      for (let k = -4; k <= 4; k++) {
        curvature += this.samples[(i + k + m) % m].curvature / 9;
      }
      this.samples[i].cornerCurvature = curvature;
      this.samples[i].cornerFactor = cornerSpeedFactor;
      const lateralGrip = 1.45;
      const aeroGrip = 0.00155;
      const cornerSpeed = Math.sqrt(lateralGrip * 9.81 / Math.max(0.001, Math.abs(curvature) - aeroGrip));
      speedLimit[i] = clamp(cornerSpeed * (0.82 + 0.18 * cornerSpeedFactor), 15, 96);
    }

    // Backward pass to leave enough distance for braking into the next corner.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = m - 1; i >= 0; i--) {
        const nextIdx = (i + 1) % m;
        const vNext = speedLimit[nextIdx];
        const decelG = 1.12 + 0.006 * vNext;
        const vMaxBraking = Math.sqrt(vNext * vNext + 2 * decelG * 9.81 * ds);
        if (speedLimit[i] > vMaxBraking) {
          speedLimit[i] = vMaxBraking;
        }
      }
    }

    // Forward pass to limit acceleration between corners.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < m; i++) {
        const prevIdx = (i - 1 + m) % m;
        const vPrev = speedLimit[prevIdx];
        const accel = clamp(16.5 - vPrev * 0.115, 2.8, 15);
        const vMaxAccel = Math.sqrt(vPrev * vPrev + 2 * accel * ds);
        if (speedLimit[i] > vMaxAccel) {
          speedLimit[i] = vMaxAccel;
        }
      }
    }

    for (let i = 0; i < m; i++) {
      this.samples[i].targetSpeedMs = speedLimit[i];
    }
  }

  public getSampleAtS(s: number): TrackSamplePoint {
    const wrapped = wrapStation(s, this.totalLength);
    const idx = Math.floor((wrapped / this.totalLength) * this.samples.length) % this.samples.length;
    return this.samples[idx];
  }

  public getInterpolatedAtS(s: number): {
    pos: Vec3;
    tangent: Vec3;
    right: Vec3;
    normal: Vec3;
    sample: TrackSamplePoint;
  } {
    const wrapped = wrapStation(s, this.totalLength);
    const fIdx = (wrapped / this.totalLength) * this.samples.length;
    const i0 = Math.floor(fIdx) % this.samples.length;
    const i1 = (i0 + 1) % this.samples.length;
    const t = fIdx - Math.floor(fIdx);
    const a = this.samples[i0];
    const b = this.samples[i1];

    return {
      pos: vec3(
        a.pos.x + (b.pos.x - a.pos.x) * t,
        a.pos.y + (b.pos.y - a.pos.y) * t,
        a.pos.z + (b.pos.z - a.pos.z) * t
      ),
      tangent: vec3(
        a.tangent.x + (b.tangent.x - a.tangent.x) * t,
        a.tangent.y + (b.tangent.y - a.tangent.y) * t,
        a.tangent.z + (b.tangent.z - a.tangent.z) * t
      ),
      right: vec3(
        a.right.x + (b.right.x - a.right.x) * t,
        a.right.y + (b.right.y - a.right.y) * t,
        a.right.z + (b.right.z - a.right.z) * t
      ),
      normal: vec3(
        a.normal.x + (b.normal.x - a.normal.x) * t,
        a.normal.y + (b.normal.y - a.normal.y) * t,
        a.normal.z + (b.normal.z - a.normal.z) * t
      ),
      sample: t === 0 || (a.halfWidth === b.halfWidth && a.bankingRad === b.bankingRad) ? a : {
        ...a, width: a.width + (b.width - a.width) * t,
        halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * t,
        bankingRad: a.bankingRad + (b.bankingRad - a.bankingRad) * t,
      },
    };
  }

  /** Sample the top face of the track meshes for tyre placement and contact shadows. */
  public queryVisualGround(x: number, z: number, hintS?: number, clearanceM?: number, referenceY?: number): GroundSample {
    const sample = this.queryGround(x, z, hintS, clearanceM, referenceY);
    if (this.usesModelSurface) return sample;
    switch (sample.surface) {
      case 'asphalt':
      case 'rubbered':
        sample.groundY += TRACK_SURFACE_LIFTS.asphalt;
        break;
      case 'painted':
        sample.groundY += TRACK_SURFACE_LIFTS.painted;
        break;
      case 'pitlane':
        sample.groundY += this.pitLane.path
          ? TRACK_SURFACE_LIFTS.asphalt + (TRACK_SURFACE_LIFTS.pitlane - TRACK_SURFACE_LIFTS.asphalt) * sample.pitGradeBlend
          : TRACK_SURFACE_LIFTS.pitlane;
        break;
      case 'kerb':
        // Macro height is part of groundY. The tyre footprint filters the ribs separately.
        sample.groundY += sample.kerbBumpM + (sample.kerbSpacingM !== undefined ? TRACK_SURFACE_LIFTS.asphalt : 0);
        break;
      default:
        sample.groundY += TRACK_SURFACE_LIFTS.runoff;
    }
    return sample;
  }

  private indexPitPath(): void {
    for (let i = 0; i + 1 < this.pitPath.length; i++) {
      const a = this.pitPath[i], b = this.pitPath[i + 1];
      const distance = this.pitSampleDistances[i];
      const margin = this.getPitApronWidth(distance) + Math.max(PIT_SHOULDER_M, this.getPitGarageDepth(distance)) + 1;
      for (let x = Math.floor((Math.min(a.x, b.x) - margin) / 16); x <= Math.floor((Math.max(a.x, b.x) + margin) / 16); x++) {
        for (let z = Math.floor((Math.min(a.z, b.z) - margin) / 16); z <= Math.floor((Math.max(a.z, b.z) + margin) / 16); z++) {
          const key = x * 65536 + z;
          const cell = this.pitGrid.get(key);
          if (cell) cell.push(i);
          else this.pitGrid.set(key, [i]);
        }
      }
    }
  }

  public getPitApronWidth(distance: number): number {
    const halfWidth = this.pitLane.halfWidth ?? 3.6;
    const laneWidth = this.getPitLaneHalfWidth(distance);
    const apron = this.pitLane.apron;
    if (!apron || distance <= apron[0][0] || distance >= apron.at(-1)![0]) return laneWidth;
    for (let i = 1; i < apron.length; i++) {
      const [toS, toWidth] = apron[i];
      if (distance > toS) continue;
      const [fromS, fromWidth] = apron[i - 1];
      return laneWidth + Math.max(0, fromWidth + (toWidth - fromWidth) * smoothstep(fromS, toS, distance) - halfWidth);
    }
    return laneWidth;
  }

  public getPitLaneHalfWidth(distance: number): number {
    const width = this.pitLane.halfWidth ?? 3.6;
    if (!this.pitLane.joinStyle || !this.pitLength) return width;
    const taper = Math.min(28, this.pitLength * 0.13);
    const end = Math.min(distance, this.pitLength - distance);
    return width * (0.08 + 0.92 * smoothstep(0, taper, end));
  }

  public isPitJoinZone(distance: number): boolean {
    const speed = this.pitLane.speedControl;
    return Boolean(this.pitLane.joinStyle && speed && (distance < speed[0] || distance > speed[1]));
  }

  public isPitRoadOpening(x: number, z: number): boolean {
    const pit = this.getPitLocation(x, z);
    if (!pit) return false;
    const [entry,exit] = this.pitLane.speedControl ?? [this.pitLength*0.45,this.pitLength*0.55];
    // Reserve the whole splitter, including its two raised kerbs, on mapped
    // lanes as well as editor-built lanes. Leave clearance at the wide end.
    const gap = this.pitPavementEdge(pit);
    return gap < 0.2 || ((pit.s <= entry+2 || pit.s >= exit-2) && gap < 5.6);
  }

  public getPitGarageDepth(distance: number): number {
    const range = this.pitLane.garageRange;
    const frontage = range ? smoothstep(range[0] - 3, range[0], distance) *
      (1 - smoothstep(range[1], range[1] + 3, distance)) : 1;
    return (this.pitLane.garageDepth ?? 0) * frontage * smoothstep(5.8, 7.9, this.getPitApronWidth(distance));
  }

  // Narrow the original 16 m cell for repeated wheel queries. Distance to
  // a segment changes by at most the distance travelled, so a segment more
  // than two half-diagonals behind at the centre cannot win anywhere inside.
  private pitCandidates(x: number, z: number): number[] | undefined {
    const col = Math.floor(x / 4), row = Math.floor(z / 4);
    const key = col * 65536 + row;
    const cached = this.pitCells.get(key);
    if (cached) return cached;
    const cell = this.pitGrid.get(Math.floor(col / 4) * 65536 + Math.floor(row / 4));
    if (!cell || cell.length <= 8) return cell;
    const cx = col * 4 + 2, cz = row * 4 + 2;
    const distances = [];
    let best = Infinity;
    for (const i of cell) {
      const a = this.pitPath[i], b = this.pitPath[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const t = clamp(((cx - a.x) * dx + (cz - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const d2 = (cx - a.x - t * dx) ** 2 + (cz - a.z - t * dz) ** 2;
      distances.push(d2);
      best = Math.min(best, d2);
    }
    const cutoff = (Math.sqrt(best) + 4 * Math.SQRT2 + 1e-6) ** 2;
    const candidates: number[] = [];
    for (let j = 0; j < cell.length; j++) if (distances[j] <= cutoff) candidates.push(cell[j]);
    this.pitCells.set(key, candidates);
    return candidates;
  }

  public getPitLocation(x: number, z: number): PitLocation | null {
    const cell = this.pitCandidates(x, z);
    if (!cell) return null;
    let nearest = Infinity;
    let bestSegment = -1;
    let fraction = 0;
    for (const i of cell) {
      const a = this.pitPath[i], b = this.pitPath[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const span = dx * dx + dz * dz;
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (span || 1), 0, 1);
      const distance = (x - a.x - t * dx) ** 2 + (z - a.z - t * dz) ** 2;
      if (distance >= nearest) continue;
      nearest = distance;
      bestSegment = i;
      fraction = t;
    }
    if (bestSegment < 0) return null;
    const a = this.pitPath[bestSegment], b = this.pitPath[bestSegment + 1];
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    const along = ((x - a.x) * dx + (z - a.z) * dz) / length;
    // End the lane at the same cross sections used by the pavement mesh.
    if ((bestSegment === 0 && along < -0.02) ||
        (bestSegment === this.pitPath.length - 2 && along > length + 0.02)) return null;
    const s = this.pitSampleDistances[bestSegment] + fraction * length;
    const offset = ((z - a.z) * dx - (x - a.x) * dz) / length;
    const distance = Math.sqrt(nearest);
    const width = this.pitSide * offset > 0 ? this.getPitApronWidth(s) : this.getPitLaneHalfWidth(s);
    if (distance > width + Math.max(PIT_SHOULDER_M, this.getPitGarageDepth(s))) return null;
    const nx = -dy * dx / (length * length), nz = -dy * dz / (length * length);
    const normalLength = Math.hypot(nx, 1, nz);
    return { y: a.y + fraction * dy, normal: vec3(nx / normalLength, 1 / normalLength, nz / normalLength),
      distance, s, offset, tangentX: dx / length, tangentZ: dz / length };
  }

  public isInMappedPitCorridor(x: number, z: number): boolean {
    return this.distanceToMappedPit(x, z) < (this.pitLane.halfWidth ?? 3.6) + 1.5;
  }

  public distanceToMappedPit(x: number, z: number): number {
    return this.getPitLocation(x, z)?.distance ?? Infinity;
  }

  public getPitPavementEdge(x: number, z: number): number {
    const pit = this.getPitLocation(x, z);
    return pit ? this.pitPavementEdge(pit) : Infinity;
  }

  private pitPavementEdge(pit: PitLocation): number {
    return pit.distance - (this.pitSide * pit.offset > 0 ? this.getPitApronWidth(pit.s) : this.getPitLaneHalfWidth(pit.s));
  }

  public getPitStation(distance: number, offset = 0): { position: Vec3; yaw: number } | undefined {
    const path = this.pitPath;
    if (path.length < 2) return;
    const s = clamp(distance, 0, this.pitSampleDistances.at(-1)!);
    let lo = 0, hi = path.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (this.pitSampleDistances[mid] <= s) lo = mid;
      else hi = mid;
    }
    const a = path[lo], b = path[hi];
    const length = this.pitSampleDistances[hi] - this.pitSampleDistances[lo];
    const t = (s - this.pitSampleDistances[lo]) / length;
    const prior = path[Math.max(0, lo - 1)], next = path[Math.min(path.length - 1, hi + 1)];
    const dx = (b.x - prior.x) * (1 - t) + (next.x - a.x) * t;
    const dz = (b.z - prior.z) * (1 - t) + (next.z - a.z) * t;
    const tangentLength = Math.hypot(dx, dz);
    return {
      position: vec3(a.x + t * (b.x - a.x) - dz / tangentLength * offset, a.y + t * (b.y - a.y),
        a.z + t * (b.z - a.z) + dx / tangentLength * offset),
      yaw: Math.atan2(-dx, -dz),
    };
  }

  public getPitBoxPose(team: number) {
    return this.getPitStation(this.getPitBoxDistance(team), this.pitSide*(this.pitLane.boxOffset ?? PIT_BOX_OFFSET))!;
  }

  public getPitBoxDistance(team: number): number {
    const boxes = this.pitLane.boxes;
    return boxes ? boxes.firstS + team * boxes.spacingM : 0;
  }

  public getPitRaceStation(distance: number, fallback: number): number {
    const timing = this.pitTiming;
    if (!timing) return fallback;
    return distance < timing.finish
      ? timing.entry + (this.totalLength - timing.entry) * distance / timing.finish
      : timing.exit * (distance - timing.finish) / (this.pitLength - timing.finish);
  }

  /**
   * Fast ground & surface query used by the 300 Hz physics engine.
   * Uses hintS for O(1) local window search; falls back to spatial grid.
   */
  public queryGround(x: number, z: number, hintS?: number, barrierClearanceM = 0.98, referenceY?: number): GroundSample & {
    trackSurfaceY: number;
    trackHalfWidth: number;
    pitGradeBlend: number;
  } {
    const m = this.samples.length;
    let bestIdx = 0;
    let bestDistSq = Infinity;
    const wrappedHint = hintS !== undefined && Number.isFinite(hintS)
      ? wrapStation(hintS, this.totalLength) : undefined;
    const pitWasChecked = this.pitPath.length > 1 && (wrappedHint === undefined ||
      this.usesModelSurface || this.inPitSpan(wrappedHint, 50));
    const nearbyPit = pitWasChecked ? this.getPitLocation(x, z) : null;
    // La Source puts two sections of GP road beside the pit exit. Choosing the
    // branch from the prior wheel's station can hold the uphill grade past the crest.
    const pitExit = !this.usesModelSurface && nearbyPit && nearbyPit.s >= this.pitLength - 125 &&
      nearbyPit.distance < (this.pitLane.halfWidth ?? 3.6) + 1.8;
    let needsFallback = true;
    if (wrappedHint !== undefined && !pitExit) {
      const centerIdx = Math.floor((wrappedHint / this.totalLength) * m) % m;
      const windowRadius = 7; // Covers the wheelbase and the previous 300 Hz center sample
      let idx = (centerIdx - windowRadius + m) % m;
      for (let off = -windowRadius; off <= windowRadius; off++) {
        const p = this.samples[idx].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = idx;
          needsFallback = Math.abs(off) === windowRadius || d2 > 55 * 55;
        }
        if (++idx === m) idx = 0;
      }
    }

    // Coherent wheel contacts already have a cheap local station hint.
    // Resolve ambiguous decks and stale hints before searching the runoff grid.
    if (referenceY !== undefined && !pitExit && (needsFallback || this.drivingLineSetup.gradeSeparated)) {
      const segment = (this.wheelRay ??= wheelSurface(this.samples))(x, z, referenceY);
      if (segment >= 0) {
        const next = (segment + 1) % m;
        const a = this.samples[segment].pos, b = this.samples[next].pos;
        bestIdx = (x-a.x)**2 + (z-a.z)**2 <= (x-b.x)**2 + (z-b.z)**2 ? segment : next;
        needsFallback = false;
      }
    }

    // Fallback to spatial grid if hint missed (e.g., far off-track or initial spawn)
    if (needsFallback) {
      const gx = Math.floor(x / this.gridCellSize);
      const gz = Math.floor(z / this.gridCellSize);
      for (let ox = -2; ox <= 2; ox++) {
        for (let oz = -2; oz <= 2; oz++) {
          const list = this.grid.get(`${gx + ox},${gz + oz}`);
          if (!list) continue;
          for (let j = 0; j < list.length; j++) {
            const idx = list[j];
            const p = this.samples[idx].pos;
            const dx = x - p.x;
            const dz = z - p.z;
            // At a crossover the lower road can be nearer in plan view.
            const dy = this.drivingLineSetup.gradeSeparated && referenceY !== undefined ? p.y-referenceY : 0;
            const d2 = dx * dx + dz * dz + dy * dy;
            if (d2 < bestDistSq) {
              bestDistSq = d2;
              bestIdx = idx;
            }
          }
        }
      }
      if (bestDistSq === Infinity) {
        for (let idx = 0; idx < m; idx++) {
          const p = this.samples[idx].pos;
          const dx = x - p.x;
          const dz = z - p.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestIdx = idx;
          }
        }
      }
    }

    // The closest point can lie on either side of the nearest sample. Pick
    // the nearer of those segments so height stays continuous between stations.
    const nearest = this.samples[bestIdx];
    const prev = this.samples[(bestIdx - 1 + m) % m];
    const next = this.samples[(bestIdx + 1) % m];
    const tPrev = project(x, z, prev, nearest);
    const tNext = project(x, z, nearest, next);
    const prevDist = (x - (prev.pos.x + tPrev * (nearest.pos.x - prev.pos.x))) ** 2
      + (z - (prev.pos.z + tPrev * (nearest.pos.z - prev.pos.z))) ** 2;
    const nextDist = (x - (nearest.pos.x + tNext * (next.pos.x - nearest.pos.x))) ** 2
      + (z - (nearest.pos.z + tNext * (next.pos.z - nearest.pos.z))) ** 2;
    const usePrev = prevDist < nextDist;
    const s0 = usePrev ? prev : nearest;
    const sNext = usePrev ? nearest : next;
    const t = usePrev ? tPrev : tNext;

    const cx = s0.pos.x + (sNext.pos.x - s0.pos.x) * t;
    const cy = s0.pos.y + (sNext.pos.y - s0.pos.y) * t;
    const cz = s0.pos.z + (sNext.pos.z - s0.pos.z) * t;
    const rightX = s0.right.x + (sNext.right.x - s0.right.x) * t;
    const rightZ = s0.right.z + (sNext.right.z - s0.right.z) * t;
    const rightLen = Math.hypot(rightX, rightZ) || 1;
    const rx = rightX / rightLen;
    const rz = rightZ / rightLen;
    const trackOffset = ((x - cx) * rx + (z - cz) * rz) / rightLen;
    const trackS = (s0.s + t * (this.totalLength / m)) % this.totalLength;
    const hw = s0.halfWidth + (sNext.halfWidth - s0.halfWidth) * t;
    const banking = s0.bankingRad + (sNext.bankingRad - s0.bankingRad) * t;
    let trackSurfaceY = cy + clamp(trackOffset, -hw - 2, hw + 2) * Math.sin(banking);
    let groundY = trackSurfaceY;
    const station = t < 0.5 ? s0 : sNext;

    // Determine surface type, kerb sawtooth ripple, and rubbering
    let surface: SurfaceType = 'grass';
    let kerbBumpM = 0;
    let kerbSpacingM: number | undefined;
    let onTrack = false;
    let trackRubbering = 0;

    // Pit lane strip runs alongside main straight on the right (+X)
    const inPitRange = this.inPitSpan(trackS);
    const nearPit = this.pitLane.path && (this.usesModelSurface ||
      this.inPitSpan(trackS, 30));
    const pit = nearPit ? (pitWasChecked ? nearbyPit : this.getPitLocation(x, z)) : null;
    const roadEdge = Math.abs(trackOffset) - hw;
    // At a grade-separated pit crossing, wheel height identifies the deck.
    let usePitDeck = roadEdge > 0;
    if (this.modelSurface && pit && referenceY !== undefined && pit.y < trackSurfaceY - 1.65 &&
        pit.distance <= (this.pitLane.halfWidth ?? 3.6) + PIT_SHOULDER_M) {
      usePitDeck = Math.abs(referenceY - pit.y) < Math.abs(referenceY - trackSurfaceY);
    }
    const mappedPit = usePitDeck ? pit : null;
    const pitDist = this.pitLane.path ? mappedPit?.distance ?? Infinity
      : Math.abs(trackOffset - this.pitLane.lateralOffset);
    let pitBlend = 0;

    const pavedEdge = mappedPit ? this.pitPavementEdge(mappedPit) : pitDist - (this.pitLane.halfWidth ?? 3.6);
    const garageDepth = mappedPit && this.pitSide * mappedPit.offset > 0 ? this.getPitGarageDepth(mappedPit.s) : 0;
    const onPitRoad = Boolean((mappedPit || inPitRange) && pavedEdge <= garageDepth);
    if (mappedPit) {
      const distanceToExit = this.pitLength - mappedPit.s;
      const joinsGpGrade = smoothstep(12, 46, mappedPit.s) * smoothstep(74, 98, distanceToExit);
      pitBlend = joinsGpGrade * smoothstep(0, 4, roadEdge) * (1 - smoothstep(0, PIT_SHOULDER_M, pavedEdge - garageDepth));
      groundY += (mappedPit.y - groundY) * pitBlend;
    }
    const edgeDist = Math.abs(trackOffset) - hw;
    const zone = edgeDist >= -1.51 && !onPitRoad ? this.editedKerbAt(trackS,trackOffset < 0 ? 'left' : 'right') : undefined;
    const local = edgeDist - (zone?.offset ?? 0);
    const width = zone?.width !== undefined ? kerbWidthAt(zone,(trackS-zone.startS)/Math.max(0.01,zone.endS-zone.startS)) : this.kerbWidth;
    if (onPitRoad) {
      surface = 'pitlane';
      onTrack = true;
    } else if (zone && local >= 0 && local <= width) {
      surface = 'kerb';
      onTrack = true;
      const across = local / width;
      const gain = clamp(zone.heightScale ?? 1, 0.2, 1.45) * kerbRamp(zone, trackS);
      groundY += kerbLift(zone.profile ?? 'bevel',across) * gain;
      kerbSpacingM = zone.profile === 'flat' ? 0 : kerbSpacing(zone);
      kerbBumpM = kerbRib(zone,trackS,across) * gain;
    } else if (Math.abs(trackOffset) <= hw) {
      onTrack = true;
      // White edge lines (0.18 m wide)
      if (Math.abs(trackOffset) >= hw - 0.22 && (!pit || !this.isPitJoinZone(pit.s) || this.pitPavementEdge(pit) >= 0.20)) {
        surface = 'painted';
      } else {
        const distFromRacingLine = Math.abs(trackOffset - (s0.racingOffset + (sNext.racingOffset - s0.racingOffset) * t));
        trackRubbering = this.evolution.grip(trackS, trackOffset, hw*2, Math.max(0,1-distFromRacingLine/2.2));
        surface = trackRubbering > 0 ? 'rubbered' : 'asphalt';
      }
    } else {
      if (zone?.gravelWidth && local >= width && local < width + zone.gravelWidth) {
        surface = 'gravel';
      } else if (edgeDist <= (1-t)*this.apronWidth(s0,trackOffset)+t*this.apronWidth(sNext,trackOffset)) {
        surface = 'concrete';
      } else if (trackOffset < 0 ? station.gravelLeft : station.gravelRight) {
        surface = 'gravel';
      }
    }

    const leftBarrier = s0.leftBarrier + (sNext.leftBarrier - s0.leftBarrier) * t;
    const rightBarrier = s0.rightBarrier + (sNext.rightBarrier - s0.rightBarrier) * t;
    const leftOverlap = (leftBarrier - trackOffset) * rightLen + barrierClearanceM;
    const rightOverlap = (trackOffset - rightBarrier) * rightLen + barrierClearanceM;
    let penetration = onPitRoad ? 0 : Math.max(0, leftOverlap, rightOverlap);
    let wallSide = penetration === 0 ? 0 : leftOverlap > rightOverlap ? 1 : -1;
    const pitSide = this.pitLane.lateralOffset < 0 ? -1 : 1;
    const pitWall = this.pitLane.wall;
    if (pitWall && (this.inPitWall(trackS))) {
      const wallDist = pitSide * trackOffset - hw - pitWall.shoulderM;
      const wallOverlap = barrierClearanceM + 0.23 - Math.abs(wallDist);
      if (wallOverlap > penetration) {
        penetration = wallOverlap;
        wallSide = pitSide * (wallDist >= 0 ? 1 : -1);
      }
    }

    // Use the road's bank near the edge and the unbanked slope beyond the apron.
    const bankWeight = 1 - smoothstep(hw + 1.5, hw + 2.5, Math.abs(trackOffset));
    const normalX = s0.normal.x + (sNext.normal.x - s0.normal.x) * t;
    const normalY = s0.normal.y + (sNext.normal.y - s0.normal.y) * t;
    const normalZ = s0.normal.z + (sNext.normal.z - s0.normal.z) * t;
    const bankTilt = Math.sin(banking) * (1 - bankWeight);
    let nx = normalX + rx * bankTilt;
    let ny = normalY;
    let nz = normalZ + rz * bankTilt;
    if (mappedPit && pitBlend > 0) {
      nx += (mappedPit.normal.x - nx) * pitBlend;
      ny += (mappedPit.normal.y - ny) * pitBlend;
      nz += (mappedPit.normal.z - nz) * pitBlend;
    }
    if (this.modelSurface) {
      const pitGrade = onPitRoad && mappedPit;
      const modelGround = this.modelSurface.sample(x, z, pitGrade ? pitGrade.y : trackSurfaceY);
      if (modelGround) {
        groundY = modelGround.height;
        if (!pitGrade) trackSurfaceY = groundY;
        const { x: slopeX, y: slopeY, z: slopeZ } = modelGround.normal;
        nx = slopeX;
        ny = slopeY;
        nz = slopeZ;
        // Keep lap limits tied to the white lines. Kerbs and runoff can feel
        // different at the tyre without changing timing or sector projection.
        const material = modelGround.surface;
        if (material && material !== 'asphalt' && !onPitRoad && !onTrack) surface = material;
      } else if (pitGrade) {
        groundY = pitGrade.y;
      }
      // Model walls are resolved by the indexed faces, including pit dividers.
      penetration = 0;
      wallSide = 0;
    }
    if (this.splitter && !this.modelSurface) {
      const top = this.splitter(x, z);
      if (top > groundY && top - groundY < 0.5) {
        groundY = Math.min(top, groundY + 0.065);
        kerbBumpM = 0;
        kerbSpacingM = undefined;
        surface = 'kerb';
      }
    }
    const normalLen = Math.hypot(nx, ny, nz) || 1;

    return {
      groundY,
      trackSurfaceY,
      trackHalfWidth: hw,
      normal: vec3(nx / normalLen, ny / normalLen, nz / normalLen),
      surface,
      pitGradeBlend: pitBlend,
      pitEntry: Boolean(pit && (this.usesModelSurface ? onPitRoad : inPitRange && pitSide * trackOffset > 1.5) &&
        pit.s >= 8 && pit.s <= (this.pitLane.speedControl?.[0] ?? 80) &&
        pit.distance <= (this.pitLane.halfWidth ?? 3.6)),
      pitLimited: Boolean(onPitRoad && (!mappedPit || !this.pitLane.speedControl ||
        (mappedPit.s >= this.pitLane.speedControl[0] && mappedPit.s <= this.pitLane.speedControl[1]))),
      kerbBumpM, kerbSpacingM,
      pavementM: surface === 'asphalt' || surface === 'rubbered' || surface === 'painted'
        ? pavementReliefM(x, z) * smoothstep(0, 0.55, hw - Math.abs(trackOffset)) : 0,
      trackS,
      trackOffset,
      onTrack,
      trackRubbering,
      barrierPenetrationM: penetration,
      barrierNormalX: rx * wallSide,
      barrierNormalZ: rz * wallSide,
      trackRightX: rx,
      trackRightZ: rz,
      findBarrierContact: this.walls?.findContact,
      sampleAtS: this.boundSampleAtS,
    };
  }
}

function project(x: number, z: number, a: TrackSamplePoint, b: TrackSamplePoint): number {
  const dx = b.pos.x - a.pos.x;
  const dz = b.pos.z - a.pos.z;
  return clamp(((x - a.pos.x) * dx + (z - a.pos.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
}

// Preserve the original addition and subtraction rounding at station boundaries.
function wrapStation(s: number, length: number): number {
  if (s >= 0 && s < length) {
    const shifted = s + length;
    return shifted === 2 * length ? 0 : shifted - length;
  }
  return ((s % length) + length) % length;
}
