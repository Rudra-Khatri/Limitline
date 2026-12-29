import { clamp, quatRotateVec3, vec3 } from '../core/math';
import type { CameraMode, VehicleTelemetry } from '../core/types';
import { DRIVERS, TEAMS } from '../sim/grid';
import type { RaceStanding } from '../sim/simulator';
import type { RacingPreview } from '../track/racingLine';
import type { TrackSpline } from '../track/trackSpline';

const MAP_SIZE = 256;
const CAR_FORWARD = vec3(0, 0, -1);

export class RaceMap {
  public readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly sections: Array<{
    path: Path2D; sector: number; minX: number; maxX: number; minZ: number; maxZ: number;
  }> = [];
  private readonly route = new Path2D();
  private readonly routePoints: Array<[number, number]> = [];
  private readonly pitPoints: Array<[number, number]> = [];
  private overview?: HTMLCanvasElement;
  private readonly pit = new Path2D();
  private readonly sectors = [new Path2D(), new Path2D(), new Path2D()];
  private readonly heading = vec3();
  private readonly bounds: { x: number; z: number; scale: number };
  private readonly finish: TrackSpline['samples'][number];

  constructor(private readonly track: TrackSpline) {
    this.canvas.width = this.canvas.height = MAP_SIZE;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Circuit map and race positions');
    this.finish = track.getSampleAtS(0);

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const first = track.samples[0];
    let previous = first;
    this.route.moveTo(first.pos.x, first.pos.z);
    this.routePoints.push([first.pos.x, first.pos.z]);
    this.sectors[first.sector - 1].moveTo(first.pos.x, first.pos.z);
    for (let index = 0; index < track.samples.length; index++) {
      const sample = track.samples[index];
      const { x, z } = sample.pos;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
      if (index % 3 && sample.sector === previous.sector) continue;
      this.route.lineTo(x, z);
      this.routePoints.push([x, z]);
      const sector = this.sectors[sample.sector - 1];
      if (sample.sector !== previous.sector) sector.moveTo(previous.pos.x, previous.pos.z);
      sector.lineTo(x, z);
      previous = sample;
    }
    // Local maps only stroke sections intersecting the rotated viewport.
    // Keep the exact route for overview and nearby crossing roads.
    let start = first;
    for (let i = 1; i <= track.samples.length; i++) {
      const end = track.samples[i % track.samples.length];
      if (i !== track.samples.length && i % 3 && start.sector === end.sector) continue;
      const sector = i === track.samples.length ? start.sector : end.sector;
      let part = this.sections[this.sections.length - 1];
      if (!part || part.sector !== sector || part.maxX - part.minX > 128 || part.maxZ - part.minZ > 128) {
        const {x,z} = start.pos;
        part = { path: new Path2D(), sector, minX:x, maxX:x, minZ:z, maxZ:z };
        part.path.moveTo(x,z);
        this.sections.push(part);
      }
      const {x,z} = end.pos;
      part.path.lineTo(x,z);
      part.minX = Math.min(part.minX,x);
      part.minZ = Math.min(part.minZ,z);
      part.maxX = Math.max(part.maxX,x);
      part.maxZ = Math.max(part.maxZ,z);
      start = end;
    }
    this.route.closePath();
    this.sectors[previous.sector - 1].lineTo(first.pos.x, first.pos.z);
    track.pitLane.path?.forEach((point, index) => {
      if (index === 0) this.pit.moveTo(point.x, point.z);
      else this.pit.lineTo(point.x, point.z);
      this.pitPoints.push([point.x, point.z]);
    });

    // Fit into the circular mask even when the extrema sit on a diagonal.
    const x = (minX + maxX) / 2;
    const z = (minZ + maxZ) / 2;
    const radius = this.track.samples.reduce((max, sample) =>
      Math.max(max, Math.hypot(sample.pos.x - x, sample.pos.z - z)), 1);
    this.bounds = { x, z, scale: (MAP_SIZE / 2 - 20) / radius };
  }

  public draw(player: VehicleTelemetry, standings: readonly RaceStanding[], camera: CameraMode, showPit: boolean, mobile = false,
    preview?: RacingPreview, view: 'auto' | 'overview' | 'local' = 'auto'): void {
    const ctx = this.ctx;
    const follow = view === 'auto' ? mobile || camera === 'chase' || camera === 'chase-far' : view === 'local';
    const heading = quatRotateVec3(this.heading, player.orientation, CAR_FORWARD);
    const angle = Math.atan2(heading.x, -heading.z);
    const range = view === 'local' ? 320 : mobile ? 238 : 182;
    const scale = follow ? MAP_SIZE / (range + player.speedMs * 2.2) : this.bounds.scale;
    const pixels = 1 / scale;

    const radius = 224 * pixels;
    const visible = (x: number, z: number) => Math.abs(x-player.position.x) <= radius && Math.abs(z-player.position.z) <= radius;
    let route = this.route;
    const sector = view === 'overview' || mobile ? 0 : this.track.getSampleAtS(player.trackS).sector - 1;
    let highlight = this.sectors[sector];
    if (follow) {
      route = new Path2D();
      highlight = new Path2D();
      for (const part of this.sections) {
        if (part.minX > player.position.x + radius || part.maxX < player.position.x - radius ||
            part.minZ > player.position.z + radius || part.maxZ < player.position.z - radius) continue;
        route.addPath(part.path);
        if (!mobile && part.sector === sector + 1) highlight.addPath(part.path);
      }
    }
    ctx.clearRect(0, 0, MAP_SIZE, MAP_SIZE);
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);
    ctx.lineJoin = ctx.lineCap = 'round';
    const isOverview = view === 'overview' && !mobile;
    if (isOverview) {
      ctx.drawImage(this.ensureOverview(), 0, 0);
      if (showPit && this.pitPoints.length > 1) {
        this.strokePolyline(ctx, this.pitPoints, false, '#ffd381', 2.8, [6, 6]);
      }
    }
    ctx.save();
    ctx.translate(MAP_SIZE / 2, MAP_SIZE * (follow ? 0.64 : 0.5));
    if (follow) ctx.rotate(-angle);
    ctx.scale(scale, scale);
    ctx.translate(follow ? -player.position.x : -this.bounds.x, follow ? -player.position.z : -this.bounds.z);
    ctx.lineJoin = ctx.lineCap = 'round';
    if (!isOverview) {
      ctx.strokeStyle = mobile ? 'rgba(20, 18, 25, 0.74)' : 'rgba(7, 18, 29, 0.94)';
      ctx.lineWidth = (mobile ? 12 : follow ? 17 : 12) * pixels;
      ctx.stroke(route);
      ctx.strokeStyle = mobile ? 'rgba(252, 242, 226, 0.8)' : '#e8f1fb';
      ctx.lineWidth = (mobile ? 7 : follow ? 9 : 5) * pixels;
      ctx.stroke(route);
      if (!mobile) {
        ctx.strokeStyle = follow ? '#83dbea' : '#9de6ff';
        ctx.lineWidth = (follow ? 4 : 5) * pixels;
        ctx.stroke(highlight);
      }
      if (showPit || (follow && !mobile)) {
        ctx.strokeStyle = showPit ? '#ffd381' : 'rgba(158, 175, 199, 0.69)';
        ctx.lineWidth = 2.8 * pixels;
        ctx.setLineDash([6 * pixels, 6 * pixels]);
        ctx.stroke(this.pit);
        ctx.setLineDash([]);
      }
    }

    if (preview?.length) drawGuidance(ctx, preview, pixels * (mobile ? 5 : follow ? 7 : 4));
    this.drawFinish(pixels);

    for (const standing of standings) {
      if (standing.isPlayer) continue;
      const { pos } = this.track.getSampleAtS(standing.trackS);
      if (follow && !visible(pos.x,pos.z)) continue;
      const team = standing.driverId === undefined ? undefined : TEAMS[DRIVERS[standing.driverId]?.team];
      ctx.beginPath();
      ctx.arc(pos.x, pos.z, (follow ? 5.2 : 4.5) * pixels, 0, Math.PI * 2);
      ctx.fillStyle = team ? `#${team.color.toString(16).padStart(6, '0')}` : '#e4edf9';
      ctx.fill();
      ctx.strokeStyle = '#101c29';
      ctx.lineWidth = 2 * pixels;
      ctx.stroke();
    }

    ctx.translate(
      follow ? player.position.x : clamp(player.position.x, this.bounds.x - 108 * pixels, this.bounds.x + 108 * pixels),
      follow ? player.position.z : clamp(player.position.z, this.bounds.z - 108 * pixels, this.bounds.z + 108 * pixels),
    );
    ctx.rotate(angle);
    ctx.scale(pixels, pixels);
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8, 8);
    ctx.lineTo(0, 4);
    ctx.lineTo(-8, 8);
    ctx.closePath();
    ctx.fillStyle = mobile || view !== 'auto' ? '#e02830' : '#f4f6f9';
    ctx.fill();
    ctx.strokeStyle = '#090b0f';
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.restore();
  }

  private strokePolyline(
    ctx: CanvasRenderingContext2D,
    points: readonly (readonly [number, number])[],
    closed: boolean,
    color: string,
    lineWidth: number,
    dash: number[] = [],
  ): void {
    if (points.length < 2) return;
    const { x: bx, z: bz, scale } = this.bounds;
    const half = MAP_SIZE * 0.5;
    ctx.beginPath();
    ctx.moveTo(half + (points[0][0] - bx) * scale, half + (points[0][1] - bz) * scale);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(half + (points[i][0] - bx) * scale, half + (points[i][1] - bz) * scale);
    }
    if (closed) ctx.closePath();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.setLineDash(dash);
    ctx.stroke();
    if (dash.length) ctx.setLineDash([]);
  }

  private ensureOverview(): HTMLCanvasElement {
    if (this.overview) return this.overview;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = MAP_SIZE;
    const octx = canvas.getContext('2d')!;
    // Render the static overview directly in 1:1 pixel space (no Path2D / self-readback / tiny CTM scale).
    this.strokePolyline(octx, this.routePoints, true, 'rgba(6, 8, 12, 0.92)', 10);
    this.strokePolyline(octx, this.routePoints, true, '#f4f6f9', 4.8);
    this.overview = canvas;
    return canvas;
  }

  private drawFinish(pixels: number): void {
    const { ctx, finish } = this;
    ctx.save();
    ctx.translate(finish.pos.x, finish.pos.z);
    ctx.rotate(Math.atan2(finish.tangent.x, -finish.tangent.z));
    ctx.scale(pixels, pixels);
    ctx.fillStyle = '#06111d';
    ctx.fillRect(-10, -4, 20, 8);
    ctx.fillStyle = '#e8f1fb';
    for (let index = 0; index < 4; index++) {
      ctx.fillRect(-8 + index * 4, index % 2 ? 0 : -3, 4, 3);
    }
    ctx.restore();
  }
}

// Batch adjacent segments of the same colour. Clip both ends to the
// fractional position so the line travels continuously across the lap seam.
export function drawGuidance(ctx: CanvasRenderingContext2D, preview: RacingPreview, width: number): void {
  const { points, direction, station, length } = preview;
  const n = points.length;
  let current = station;
  const end = station + direction * length;
  let style = '';
  ctx.lineWidth = width;
  while ((end - current) * direction > 0) {
    const segment = direction > 0 ? Math.floor(current) : Math.ceil(current) - 1;
    const next = direction > 0 ? Math.min(end, segment + 1) : Math.max(end, segment);
    const index = ((segment % n) + n) % n;
    const a = points[index], b = points[(index + 1) % n];
    if (style !== a.css) {
      if (style) ctx.stroke();
      style = a.css;
      ctx.strokeStyle = style;
      ctx.beginPath();
      ctx.moveTo(a.x + (b.x - a.x) * (current - segment), a.z + (b.z - a.z) * (current - segment));
    }
    ctx.lineTo(a.x + (b.x - a.x) * (next - segment), a.z + (b.z - a.z) * (next - segment));
    current = next;
  }
  if (style) ctx.stroke();
}
