import type { TrackSpline } from '../track/trackSpline';
import { TEAMS } from '../sim/grid';
import type { StudioProject } from './project';
import { drawSceneryHandles, localSceneryPoint, pickSceneryHandle, type SceneryFootprint } from './mapGizmo';
import type { StudioTransformMode } from './placement';
import { KERB_PAINT, type StudioKerb } from '../track/kerbs';
import { kerbStation } from './surfaceTools';
import { GRASS_CELL, grassDensity, type GrassBrush } from './grassBrush';
import type { PitPath } from './pitRoute';
import type { SnapMarker } from './snapping';
import { pitMergeSections } from '../track/pitMerges';

export type MapPoint = { x: number; z: number };
export type ScenerySelection = { type: 'prop' | 'venue'; id: string };
export type StudioSelection = { type: 'road'; index: number } | { type: 'pit' } | { type: 'pit-point'; at: number }
  | { type: 'kerb'; id: string } | ScenerySelection;
export type StudioTool = 'select' | 'road' | 'prop' | 'kerb' | 'grass';

export interface PitMapPoint extends MapPoint { at: number }
interface SurfaceOverlay {
  kerbs?: StudioKerb[];
  brush?: GrassBrush;
  drafted?: StudioKerb;
  pitPoints?: PitMapPoint[];
  pitDraft?: PitPath;
  snapMarker?: SnapMarker;
  conflict?: MapPoint;
  ghosts?: import('./sceneryRows').RowPreview[];
  referenceImage?: ImageBitmap;
  outline?: MapPoint[];
  calibrating?: MapPoint[];
  forestSites?: Float32Array;
}

export interface MapScenery extends SceneryFootprint {
  selection: ScenerySelection;
  color: string;
}

export class StudioMap {
  private readonly context: CanvasRenderingContext2D;
  private readonly observer: ResizeObserver;
  private center: MapPoint = { x: 0, z: 0 };
  private zoom = 1;
  private width = 0;
  private height = 0;
  private frame = 0;

  constructor(readonly canvas: HTMLCanvasElement, redraw: () => void) {
    this.context = canvas.getContext('2d')!;
    this.observer = new ResizeObserver(() => {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const initial = this.width === 0;
      this.width = width;
      this.height = height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      this.context.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (initial) this.fit([]);
      redraw();
    });
    this.observer.observe(canvas);
  }

  dispose(): void {
    this.observer.disconnect();
    cancelAnimationFrame(this.frame);
  }

  private project(point: MapPoint) {
    return { x: (point.x - this.center.x) * this.zoom + this.width / 2,
      y: (point.z - this.center.z) * this.zoom + this.height / 2 };
  }

  world(x: number, y: number): MapPoint {
    return { x: (x - this.width / 2) / this.zoom + this.center.x,
      z: (y - this.height / 2) / this.zoom + this.center.z };
  }

  pan(dx: number, dy: number): void {
    this.center.x -= dx / this.zoom;
    this.center.z -= dy / this.zoom;
  }

  magnify(factor: number, x = this.width / 2, y = this.height / 2): void {
    const before = this.world(x, y);
    this.zoom = Math.max(0.045, Math.min(12, this.zoom * factor));
    const after = this.world(x, y);
    this.center.x += before.x - after.x;
    this.center.z += before.z - after.z;
  }

  fit(points: readonly MapPoint[]): void {
    if (!this.width) return;
    const minX = points.length ? Math.min(...points.map(point => point.x)) : -220;
    const maxX = points.length ? Math.max(...points.map(point => point.x)) : 220;
    const minZ = points.length ? Math.min(...points.map(point => point.z)) : -250;
    const maxZ = points.length ? Math.max(...points.map(point => point.z)) : 250;
    this.center = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
    this.zoom = Math.max(0.045, Math.min(3, (this.width - 74) / (maxX - minX + 48),
      (this.height - 96) / (maxZ - minZ + 48)));
  }

  metresFor(pixels: number): number { return pixels / this.zoom; }

  shows(point: MapPoint, buffer = 20): boolean {
    const { x, y } = this.project(point);
    return x >= -buffer && x <= this.width + buffer && y >= -buffer && y <= this.height + buffer;
  }

  pick(project: StudioProject, scenery: MapScenery[], track: TrackSpline | undefined, x: number, y: number): StudioSelection | undefined {
    const point = this.world(x, y);
    for (let i = scenery.length - 1; i >= 0; i--) {
      const { transform, angle, width, depth, selection } = scenery[i];
      const local = localSceneryPoint(point.x - transform.x, point.z - transform.z, transform.yaw + angle);
      if (Math.abs(local.x) * this.zoom <= Math.max(6, width * (transform.scaleX ?? 1) * this.zoom / 2) &&
          Math.abs(local.z) * this.zoom <= Math.max(6, depth * (transform.scaleZ ?? 1) * this.zoom / 2)) return selection;
    }
    const pit = track?.getPitLocation(point.x, point.z);
    if (pit && track && (pit.offset < 0 ? -pit.offset <= track.getPitLaneHalfWidth(pit.s) :
      pit.offset <= track.getPitApronWidth(pit.s) + track.getPitGarageDepth(pit.s))) {
      const ground = track.queryGround(point.x, point.z);
      if (ground.surface === 'pitlane') return { type: 'pit' };
    }
    let nearest = 13;
    let result: StudioSelection | undefined;
    const consider = (point: MapPoint, selection: StudioSelection) => {
      const screen = this.project(point);
      const distance = Math.hypot(x - screen.x, y - screen.y);
      if (distance >= nearest) return;
      nearest = distance;
      result = selection;
    };
    project.points.forEach((point, index) => consider(point, { type: 'road', index }));
    return result;
  }

  handleAt(item: MapScenery, mode: StudioTransformMode, x: number, y: number) {
    return pickSceneryHandle({ x, y }, this.project(item.transform), item, mode, this.zoom);
  }

  pitPointAt(points: readonly PitMapPoint[], x: number, y: number): PitMapPoint | undefined {
    let nearest = 12, found: PitMapPoint | undefined;
    for (const point of points) {
      const screen = this.project(point);
      const distance = Math.hypot(screen.x - x, screen.y - y);
      if (distance >= nearest) continue;
      found = point;
      nearest = distance;
    }
    return found;
  }

  kerbHandle(track: TrackSpline, kerb: StudioKerb, x: number, y: number): 'start' | 'end' | undefined {
    for (const [handle, progress] of [['start', 0], ['end', 1]] as const) {
      const point = this.project(kerbStation(track, kerb, progress));
      if (Math.hypot(point.x - x, point.y - y) < 10) return handle;
    }
  }

  draw(project: StudioProject, scenery: MapScenery[], track: TrackSpline | undefined,
    selection: StudioSelection | undefined, tool: StudioTool, cursor: MapPoint | undefined,
    mode: StudioTransformMode, snap: number, surfaces: SurfaceOverlay = {}): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.paint(project, scenery, track, selection, tool, cursor, mode, snap, surfaces));
  }

  private drawPits(track: TrackSpline, selected: boolean): void {
    const { boxes, halfWidth = 4, garageStyle, garageDepth = 9.5, boxOffset = 5, speedControl } = track.pitLane;
    if (!boxes || !speedControl) return;
    const ctx = this.context;
    const steps = Math.ceil(track.pitLength / 6);
    const corner = (s: number, off: number) => this.project(track.getPitStation(s, off)!.position);
    const polygon = (points: { x: number; y: number }[], fill: string, stroke: string) => {
      ctx.beginPath();
      for (const [i, point] of points.entries()) {
        if (i === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.fill();
      ctx.stroke();
    };
    const lanes = Array.from({ length: steps + 1 }, (_, i) => track.pitLength * i / steps);
    for (const run of pitMergeSections(track)) {
      polygon([...run.map(s => this.project(s.left)), ...run.slice().reverse().map(s => this.project(s.right))], '#61423e', '#b1ada2');
    }
    polygon([...lanes.map(s => corner(s, -track.getPitLaneHalfWidth(s))),
      ...lanes.slice().reverse().map(s => corner(s, track.getPitApronWidth(s)))],
      '#324958', selected ? '#e2f399' : '#88aebb');
    for (const [i, team] of TEAMS.entries()) {
      const s = track.getPitBoxDistance(i);
      if (garageStyle !== 'open') {
        const a = s - boxes.spacingM * 0.49, b = s + boxes.spacingM * 0.49;
        const leftA = track.getPitApronWidth(a), leftB = track.getPitApronWidth(b);
        polygon([corner(a, leftA), corner(b, leftB), corner(b, leftB + garageDepth), corner(a, leftA + garageDepth)],
          garageStyle === 'club' ? '#4d5550' : '#55616b', '#9aa5a7');
      }
      polygon([corner(s - 3.6, boxOffset - 1.4), corner(s + 3.6, boxOffset - 1.4),
        corner(s + 3.6, boxOffset + 1.4), corner(s - 3.6, boxOffset + 1.4)], '#2d414d',
      '#' + team.accent.toString(16).padStart(6, '0'));
    }
    ctx.font = '10px ui-monospace, monospace';
    for (const [s, text] of [[speedControl[0], 'PIT IN'], [speedControl[1], 'PIT OUT']] as const) {
      const a = corner(s, -halfWidth), b = corner(s, halfWidth);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = '#a7d9eb';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#d4f0fb';
      ctx.fillText(text, b.x + 6, b.y + 2);
    }
  }

  private paint(project: StudioProject, scenery: MapScenery[], track: TrackSpline | undefined,
    selection: StudioSelection | undefined, tool: StudioTool, cursor: MapPoint | undefined,
    mode: StudioTransformMode, snap: number, surfaces: SurfaceOverlay): void {
    const ctx = this.context;
    const { width, height, zoom } = this;
    ctx.fillStyle = '#101918';
    ctx.fillRect(0, 0, width, height);
    const top = this.world(0, 0), bottom = this.world(width, height);
    const gridSteps = [1, 2, 5, 10, 20, 50, 100, 250, 500, 1000].map(step => step * (snap || 5));
    const tick = gridSteps.find(step => step * zoom > 15) ?? 1000;
    const grid = (step: number, color: string) => {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      for (let x = Math.ceil(top.x / step) * step; x <= bottom.x; x += step) {
        const screen = Math.floor(this.project({ x, z: 0 }).x) + 0.5;
        ctx.moveTo(screen, 0);
        ctx.lineTo(screen, height);
      }
      for (let z = Math.ceil(top.z / step) * step; z <= bottom.z; z += step) {
        const screen = Math.floor(this.project({ x: 0, z }).y) + 0.5;
        ctx.moveTo(0, screen);
        ctx.lineTo(width, screen);
      }
      ctx.stroke();
    };
    grid(tick, '#1b2926');
    grid(tick * 5, '#273934');
    const ref = project.reference;
    if (ref?.visible) {
      const p = this.project(ref);
      ctx.save();
      ctx.globalAlpha = ref.opacity;
      if (surfaces.referenceImage) {
        ctx.translate(p.x, p.y);
        ctx.rotate(ref.angle * Math.PI / 180);
        ctx.drawImage(surfaces.referenceImage, -ref.width * zoom / 2, -ref.height * zoom / 2, ref.width * zoom, ref.height * zoom);
      } else if (surfaces.outline) {
        ctx.beginPath();
        for (const [i, world] of surfaces.outline.entries()) {
          const point = this.project(world);
          if (i) ctx.lineTo(point.x, point.y);
          else ctx.moveTo(point.x, point.y);
        }
        ctx.closePath();
        ctx.strokeStyle = '#77e2fa';
        ctx.lineWidth = Math.max(2, 10 * zoom);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (surfaces.forestSites) {
      const sites = surfaces.forestSites;
      ctx.fillStyle = '#639a61a9';
      const radius = Math.max(1.5, Math.min(4, zoom * 2));
      for (let i = 0; i < sites.length; i += 5) {
        const p = this.project({ x: sites[i], z: sites[i + 2] });
        if (p.x < 0 || p.x > width || p.y < 0 || p.y > height) continue;
        ctx.fillRect(p.x - radius, p.y - radius, 2 * radius, 2 * radius);
      }
    }

    if (surfaces.brush && project.grass) {
      const cells = project.grass.cells;
      const size = Math.max(1, GRASS_CELL * zoom + 0.1);
      for (const key of Object.keys(cells)) {
        const [x, z] = key.split(',').map(Number);
        const point = this.project({ x: x * GRASS_CELL, z: z * GRASS_CELL });
        if (point.x < -size || point.x > width || point.y < -size || point.y > height) continue;
        const density = grassDensity(cells[key]);
        ctx.fillStyle = project.grass.automatic && density < 0.64 ? `rgba(187,105,85,${(0.66 - density) * 0.68})` :
          `rgba(166,210,102,${density * 0.78})`;
        ctx.fillRect(point.x, point.y, size, size);
      }
    }

    const samples = track?.samples;
    if (samples?.length) {
      const edge = (factor: number, verge = false) => samples.map(sample => {
        const offset = verge ? factor < 0 ? sample.leftBarrier : sample.rightBarrier : sample.halfWidth * factor;
        return this.project({ x: sample.pos.x + sample.right.x * offset, z: sample.pos.z + sample.right.z * offset });
      });
      const ribbon = (left: { x: number; y: number }[], right: { x: number; y: number }[], color: string, stroke?: string) => {
        ctx.beginPath();
        ctx.moveTo(left[0].x, left[0].y);
        for (const point of left) ctx.lineTo(point.x, point.y);
        ctx.closePath();
        ctx.moveTo(right[0].x, right[0].y);
        for (const point of right) ctx.lineTo(point.x, point.y);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill('evenodd');
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      };
      ribbon(edge(-1, true), edge(1, true), ref?.visible ? '#28433a77' : '#28433a');
      ribbon(edge(-1), edge(1), ref?.visible ? '#454c4777' : '#454c47', '#848d77');
      const left = edge(-1), right = edge(1);
      ctx.lineWidth = 2.4;
      for (let i = 0; !surfaces.kerbs && i < samples.length; i += 2) {
        const j = (i + 2) % samples.length;
        const sample = samples[i];
        const lane = sample.kerbLeft ? left : sample.kerbRight ? right : undefined;
        if (!lane) continue;
        const world = this.world(lane[i].x, lane[i].y);
        if (track?.isPitRoadOpening(world.x, world.z)) continue;
        ctx.strokeStyle = i % 4 ? '#d98466' : '#e2d6bf';
        ctx.beginPath();
        ctx.moveTo(lane[i].x, lane[i].y);
        ctx.lineTo(lane[j].x, lane[j].y);
        ctx.stroke();
      }
      const directionEvery = Math.max(8, Math.round(55 / (2 * zoom)));
      for (let i = Math.round(directionEvery / 2); i < samples.length; i += directionEvery) {
        const sample = samples[i];
        const center = this.project(sample.pos);
        const screenAngle = Math.atan2(sample.tangent.z, sample.tangent.x);
        ctx.save();
        ctx.translate(center.x, center.y);
        ctx.rotate(screenAngle);
        ctx.beginPath();
        ctx.moveTo(-3.5, -3.5);
        ctx.lineTo(2, 0);
        ctx.lineTo(-3.5, 3.5);
        ctx.strokeStyle = '#ccd4af';
        ctx.lineWidth = 1.35;
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = '#ddf296';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(left[0].x, left[0].y);
      ctx.lineTo(right[0].x, right[0].y);
      ctx.stroke();
    } else if (project.points.length > 1) {
      ctx.beginPath();
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = '#b5c88b';
      project.points.forEach((point, index) => {
        const p = this.project(point);
        if (index) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
      });
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (track && surfaces.kerbs) for (const kerb of surfaces.drafted ? [...surfaces.kerbs, surfaces.drafted] : surfaces.kerbs) {
      if (surfaces.drafted?.id === kerb.id && kerb !== surfaces.drafted) continue;
      const active = selection?.type === 'kerb' && selection.id === kerb.id || kerb === surfaces.drafted;
      const count = Math.max(2, Math.ceil(kerb.span * track.totalLength / 3));
      ctx.beginPath();
      for (let i = 0; i <= count; i++) {
        const point = this.project(kerbStation(track, kerb, i / count));
        if (i) ctx.lineTo(point.x, point.y);
        else ctx.moveTo(point.x, point.y);
      }
      ctx.strokeStyle = active ? '#f1ffab' : '#' + KERB_PAINT[kerb.paint].toString(16).padStart(6, '0');
      ctx.lineWidth = Math.max(active ? 4 : 2, kerb.width * zoom);
      ctx.stroke();
      if (active) for (const t of [0, 1]) {
        const point = this.project(kerbStation(track, kerb, t));
        ctx.fillStyle = '#eeffa5';
        ctx.fillRect(point.x - 4, point.y - 4, 8, 8);
      }
    }
    if (track) this.drawPits(track, selection?.type === 'pit' || selection?.type === 'pit-point');

    if (tool === 'road' && cursor && !track && project.points.length) {
      const from = this.project(project.points.at(-1)!);
      const to = this.project(cursor);
      ctx.beginPath();
      ctx.setLineDash([3, 4]);
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = '#d6e797';
      ctx.stroke();
      ctx.setLineDash([]);
    }
    project.points.forEach((point, index) => {
      const p = this.project(point);
      const selected = selection?.type === 'road' && selection.index === index;
      ctx.beginPath();
      ctx.arc(p.x, p.y, selected ? 6.5 : index === 0 ? 5.2 : 3.5, 0, 2 * Math.PI);
      ctx.fillStyle = selected || index === 0 ? '#e3f4a2' : '#1b2724';
      ctx.strokeStyle = selected ? '#121b17' : '#a2b394';
      ctx.lineWidth = 1.4;
      ctx.fill();
      ctx.stroke();
    });
    let active: MapScenery | undefined;
    for (const item of scenery) {
      const { transform, color, width, depth, angle } = item;
      const p = this.project(transform);
      const selected = selection?.type === item.selection.type && selection.id === item.selection.id;
      if (selected) active = item;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(-(transform.yaw + angle) * Math.PI / 180);
      ctx.fillStyle = color;
      ctx.strokeStyle = selected ? '#f4ffe1' : '#15201b';
      ctx.lineWidth = selected ? 2 : 1.2;
      const w = Math.max(8, width * (transform.scaleX ?? 1) * zoom);
      const d = Math.max(8, depth * (transform.scaleZ ?? 1) * zoom);
      ctx.fillRect(-w / 2, -d / 2, w, d);
      ctx.strokeRect(-w / 2, -d / 2, w, d);
      if (selected) {
        ctx.beginPath();
        ctx.moveTo(0, -d / 2);
        ctx.lineTo(0, -d / 2 - 5);
        ctx.stroke();
      }
      ctx.restore();
    }
    if (active && tool === 'select') drawSceneryHandles(ctx, this.project(active.transform), active, mode, zoom);

    if (surfaces.pitDraft?.length) {
      ctx.beginPath();
      surfaces.pitDraft.forEach((point, index) => {
        const p = this.project(point);
        if (index) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
      });
      ctx.strokeStyle = '#74d9f3';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    for (const point of surfaces.pitPoints ?? []) {
      const p = this.project(point);
      const active = selection?.type === 'pit-point' && selection.at === point.at;
      const end = point.at === 0 || point.at === 1;
      const size = active ? 8 : end ? 6 : 4.5;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - size);
      ctx.lineTo(p.x + size, p.y);
      ctx.lineTo(p.x, p.y + size);
      ctx.lineTo(p.x - size, p.y);
      ctx.closePath();
      ctx.fillStyle = active ? '#e6fbff' : end ? '#65d4ed' : '#1a3845';
      ctx.strokeStyle = active ? '#12242c' : '#96d9e8';
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
      if (end) {
        ctx.fillStyle = '#c9edf7';
        ctx.font = 'bold 10px ui-monospace, monospace';
        ctx.fillText(point.at === 0 ? 'ENTRY' : 'EXIT', p.x + size + 5, p.y + 3);
      }
    }

    for (const ghost of surfaces.ghosts ?? []) {
      const p = this.project(ghost.transform);
      const w = Math.max(4,ghost.width*zoom), d = Math.max(3,ghost.depth*zoom);
      ctx.save();
      ctx.translate(p.x,p.y);
      ctx.rotate(-ghost.transform.yaw*Math.PI/180);
      ctx.fillStyle = ghost.blocked ? '#ff604d77' : '#95efbf66';
      ctx.strokeStyle = ghost.blocked ? '#ff604d' : '#95efbf';
      ctx.lineWidth = 1.5;
      ctx.fillRect(-w/2,-d/2,w,d);
      ctx.strokeRect(-w/2,-d/2,w,d);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fillRect(-w/2,d/2-2,w,2);
      ctx.restore();
    }
    if (surfaces.conflict) {
      const p = this.project(surfaces.conflict);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 18, 0, Math.PI * 2);
      ctx.fillStyle = '#ff534744';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ff7466';
      ctx.stroke();
    }
    if (surfaces.snapMarker) {
      const { position, label, origin } = surfaces.snapMarker;
      if (origin) {
        const from = this.project(origin), to = this.project(position);
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.strokeStyle = '#74e1fd';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
      const p = this.project(position);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
      ctx.strokeStyle = '#74e1fd';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.font = '11px ui-monospace, monospace';
      ctx.fillStyle = '#102128';
      ctx.fillRect(p.x + 11, p.y - 18, ctx.measureText(label).width + 10, 17);
      ctx.fillStyle = '#afefff';
      ctx.fillText(label, p.x + 16, p.y - 6);
    }

    if (surfaces.calibrating?.length) {
      const pin = this.project(surfaces.calibrating[0]);
      const target = cursor && this.project(cursor);
      ctx.beginPath();
      if (target) { ctx.moveTo(pin.x, pin.y); ctx.lineTo(target.x, target.y); }
      ctx.arc(pin.x, pin.y, 5, 0, 2 * Math.PI);
      ctx.strokeStyle = '#92eaff';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (cursor && surfaces.brush) {
      const p = this.project(cursor);
      ctx.beginPath();
      ctx.arc(p.x, p.y, surfaces.brush.radius * zoom, 0, 2 * Math.PI);
      ctx.fillStyle = surfaces.brush.mode === 'paint' ? '#a7cc6440' : '#e4906d40';
      ctx.strokeStyle = surfaces.brush.mode === 'paint' ? '#c8e983' : '#f2a384';
      ctx.lineWidth = 1.5;
      ctx.fill(); ctx.stroke();
    } else if (cursor && tool !== 'select') {
      const p = this.project(cursor);
      ctx.beginPath();
      ctx.moveTo(p.x - 8, p.y);
      ctx.lineTo(p.x + 8, p.y);
      ctx.moveTo(p.x, p.y - 8);
      ctx.lineTo(p.x, p.y + 8);
      ctx.strokeStyle = '#e4f3a1';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    if (width < 100) return;
    const scale = [5, 10, 25, 50, 100, 250, 500, 1000].find(value => value * zoom > 45) ?? 1000;
    ctx.fillStyle = '#a8baad';
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText(`${scale} m`, 20, height - 25);
    ctx.fillRect(20, height - 19, scale * zoom, 1);
    ctx.fillRect(20, height - 22, 1, 7);
    ctx.fillRect(20 + scale * zoom, height - 22, 1, 7);
  }
}
