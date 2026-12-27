import type { SceneryTransform, StudioHandle, StudioTransformMode } from './placement';

export interface ScreenPoint { x: number; y: number }

export interface SceneryFootprint {
  transform: SceneryTransform;
  width: number;
  depth: number;
  angle: number;
}

export function localSceneryPoint(x: number, z: number, yaw: number): { x: number; z: number } {
  const a = yaw * Math.PI / 180;
  return { x: x * Math.cos(a) - z * Math.sin(a), z: x * Math.sin(a) + z * Math.cos(a) };
}

export function sceneryHandles(center: ScreenPoint, footprint: SceneryFootprint, mode: StudioTransformMode, zoom: number) {
  const { transform, width, depth, angle } = footprint;
  const yaw = transform.yaw + angle;
  if (mode === 'rotate') return [{ id: 'rotate' as const, point: { x: center.x, y: center.y - 40 } }];
  if (mode === 'translate') return [
    { id: 'x' as const, point: { x: center.x + 43, y: center.y } },
    { id: 'z' as const, point: { x: center.x, y: center.y + 43 } },
    { id: 'plane' as const, point: center },
  ];
  const w = Math.max(27, width * (transform.scaleX ?? 1) * 0.5 * zoom);
  const d = Math.max(27, depth * (transform.scaleZ ?? 1) * 0.5 * zoom);
  const point = (x: number, z: number) => {
    const local = localSceneryPoint(x, z, -yaw);
    return { x: center.x + local.x, y: center.y + local.z };
  };
  return [{ id: 'width' as const, point: point(w, 0) }, { id: 'depth' as const, point: point(0, d) },
    { id: 'uniform' as const, point: point(w, d) }];
}

export function pickSceneryHandle(point: ScreenPoint, center: ScreenPoint, footprint: SceneryFootprint,
  mode: StudioTransformMode, zoom: number): StudioHandle | undefined {
  if (mode === 'rotate') {
    const r = Math.hypot(point.x - center.x, point.y - center.y);
    return Math.abs(r - 40) <= 7 ? 'rotate' : undefined;
  }
  return sceneryHandles(center, footprint, mode, zoom).find(handle =>
    Math.hypot(handle.point.x - point.x, handle.point.y - point.y) < 11)?.id;
}

export function drawSceneryHandles(ctx: CanvasRenderingContext2D, center: ScreenPoint, footprint: SceneryFootprint,
  mode: StudioTransformMode, zoom: number): void {
  const handles = sceneryHandles(center, footprint, mode, zoom);
  ctx.save();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#e2f399';
  if (mode === 'rotate') {
    ctx.beginPath();
    ctx.arc(center.x, center.y, 40, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const { id, point } of handles) {
    const color = id === 'x' || id === 'width' ? '#f08478' : id === 'z' || id === 'depth' ? '#8db9fb' : '#e2f399';
    ctx.fillStyle = ctx.strokeStyle = color;
    if (id !== 'plane' && mode !== 'rotate') {
      ctx.beginPath();
      ctx.moveTo(center.x, center.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
    }
    if (mode === 'translate' && id !== 'plane') {
      ctx.beginPath();
      if (id === 'x') {
        ctx.moveTo(point.x + 3, point.y);
        ctx.lineTo(point.x - 8, point.y - 5);
        ctx.lineTo(point.x - 8, point.y + 5);
      } else {
        ctx.moveTo(point.x, point.y + 3);
        ctx.lineTo(point.x - 5, point.y - 8);
        ctx.lineTo(point.x + 5, point.y - 8);
      }
      ctx.fill();
    } else {
      ctx.fillRect(point.x - 4, point.y - 4, 8, 8);
    }
  }
  ctx.restore();
}
