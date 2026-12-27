import { clamp } from '../core/math';
import type { HudItemPlacement, HudLayoutData, HudPreferences, MfdPage } from '../core/types';

export type HudPlatform = 'desktop' | 'phone';

export interface HudItemSpec {
  id: string;
  label: string;
  required?: boolean; // essential controls/info that cannot be hidden via editor
  group: 'hud' | 'touch';
}

export const MFD_PAGES: readonly MfdPage[] = ['radar', 'tyres', 'splits', 'pace'];

export const DEFAULT_HUD_PREFERENCES: HudPreferences = {
  gtStyle: 'broadcast',
  defaultMfd: 'radar',
  showRadar: true,
  showMap: true,
  showStandings: true,
  showLapHistory: true,
  showDelta: true,
  showAssistIcons: true,
  showPedalBars: true,
  hudOpacity: 1,
  hudScale: 1,
};

export function resolveHudPreferences(saved: Partial<HudPreferences> | null | undefined): HudPreferences {
  if (!saved) return { ...DEFAULT_HUD_PREFERENCES };
  const gtStyle = saved.gtStyle === 'minimal' || saved.gtStyle === 'classic' ? saved.gtStyle : 'broadcast';
  const defaultMfd = MFD_PAGES.includes(saved.defaultMfd as MfdPage) ? (saved.defaultMfd as MfdPage) : 'radar';
  return {
    gtStyle,
    defaultMfd,
    showRadar: saved.showRadar ?? true,
    showMap: saved.showMap ?? true,
    showStandings: saved.showStandings ?? true,
    showLapHistory: saved.showLapHistory ?? true,
    showDelta: saved.showDelta ?? true,
    showAssistIcons: saved.showAssistIcons ?? true,
    showPedalBars: saved.showPedalBars ?? true,
    hudOpacity: clamp(typeof saved.hudOpacity === 'number' ? saved.hudOpacity : 1, 0.4, 1),
    hudScale: clamp(typeof saved.hudScale === 'number' ? saved.hudScale : 1, 0.75, 1.25),
  };
}

export function createEmptyHudLayout(): HudLayoutData {
  return { version: 1, snap: true, items: {} };
}

export function resolveHudLayout(saved: Partial<HudLayoutData> | null | undefined): HudLayoutData {
  if (!saved || typeof saved !== 'object') return createEmptyHudLayout();
  const items: Record<string, HudItemPlacement> = {};
  if (saved.items && typeof saved.items === 'object') {
    for (const [id, raw] of Object.entries(saved.items)) {
      if (!raw || typeof raw !== 'object') continue;
      if (typeof raw.nx !== 'number' || typeof raw.ny !== 'number' || !Number.isFinite(raw.nx) || !Number.isFinite(raw.ny)) continue;
      const entry: HudItemPlacement = {
        nx: clamp(raw.nx, 0.01, 0.99),
        ny: clamp(raw.ny, 0.01, 0.99),
      };
      if (typeof raw.scale === 'number' && Number.isFinite(raw.scale)) {
        entry.scale = clamp(Math.round(raw.scale * 20) / 20, 0.6, 1.5);
      }
      if (raw.hidden) entry.hidden = true;
      items[id] = entry;
    }
  }
  return {
    version: 1,
    snap: saved.snap ?? true,
    items,
  };
}

export function cloneHudLayout(layout: HudLayoutData): HudLayoutData {
  const items: Record<string, HudItemPlacement> = {};
  for (const [id, p] of Object.entries(layout.items)) items[id] = { ...p };
  return { version: 1, snap: layout.snap, items };
}

export function hudLayoutKey(platform: HudPlatform): string {
  return `hudLayout:${platform}:gt`;
}

export const HUD_ITEM_SPECS: Record<string, HudItemSpec> = {
  position: { id: 'position', label: 'Position & Lap', group: 'hud' },
  standings: { id: 'standings', label: 'Leaderboard', group: 'hud' },
  clock: { id: 'clock', label: 'Lap Clock', group: 'hud' },
  overview: { id: 'overview', label: 'Track Map', group: 'hud' },
  lapHistory: { id: 'lapHistory', label: 'Lap History', group: 'hud' },
  elapsed: { id: 'elapsed', label: 'Elapsed Timer', group: 'hud' },
  splits: { id: 'splits', label: 'Sector Splits', group: 'hud' },
  carStatus: { id: 'carStatus', label: 'Car Status & Fuel', group: 'hud' },
  dash: { id: 'dash', label: 'Speed & Gear', required: true, group: 'hud' },
  rightCluster: { id: 'rightCluster', label: 'Power & Pace', group: 'hud' },
  mfd: { id: 'mfd', label: 'Radar / MFD', group: 'hud' },
  alerts: { id: 'alerts', label: 'Status Banners', group: 'hud' },
  pitAlerts: { id: 'pitAlerts', label: 'Pit, Radio & Flags', group: 'hud' },
  actions: { id: 'actions', label: 'Quick Controls', required: true, group: 'hud' },
  camera: { id: 'camera', label: 'Camera Button', required: true, group: 'hud' },
  settings: { id: 'settings', label: 'Settings Button', required: true, group: 'hud' },
  pause: { id: 'pause', label: 'Pause Button', required: true, group: 'hud' },
  minimap: { id: 'minimap', label: 'Circuit Minimap', group: 'hud' },
  tyreBoard: { id: 'tyreBoard', label: 'Tyre Matrix', group: 'hud' },
  classicDash: { id: 'classicDash', label: 'Classic Dial', required: true, group: 'hud' },
  'touch:steerLeft': { id: 'touch:steerLeft', label: 'Steering', required: true, group: 'touch' },
  'touch:steerRight': { id: 'touch:steerRight', label: 'Steer Right', required: true, group: 'touch' },
  'touch:tiltCenter': { id: 'touch:tiltCenter', label: 'Tilt Recenter', required: true, group: 'touch' },
  'touch:brake': { id: 'touch:brake', label: 'Brake', required: true, group: 'touch' },
  'touch:throttle': { id: 'touch:throttle', label: 'Throttle', required: true, group: 'touch' },
  'touch:shiftDown': { id: 'touch:shiftDown', label: 'Shift Down', group: 'touch' },
  'touch:shiftUp': { id: 'touch:shiftUp', label: 'Shift Up', group: 'touch' },
  'touch:clutch': { id: 'touch:clutch', label: 'Clutch', group: 'touch' },
  'touch:lookBack': { id: 'touch:lookBack', label: 'Look Back', group: 'touch' },
  'touch:pitLimiter': { id: 'touch:pitLimiter', label: 'Pit Limiter', group: 'touch' },
};

export function getHudItemSpec(id: string): HudItemSpec {
  return HUD_ITEM_SPECS[id] ?? { id, label: id.replace(/^touch:/, ''), group: id.startsWith('touch:') ? 'touch' : 'hud' };
}

export function canHideHudItem(id: string): boolean {
  return !getHudItemSpec(id).required;
}

export function clampCenterToViewport(
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  viewportW: number,
  viewportH: number,
  margin = 4,
): { x: number; y: number } {
  const minX = Math.min(viewportW / 2, halfW + margin);
  const maxX = Math.max(viewportW / 2, viewportW - halfW - margin);
  const minY = Math.min(viewportH / 2, halfH + margin);
  const maxY = Math.max(viewportH / 2, viewportH - halfH - margin);
  return {
    x: clamp(cx, minX, maxX),
    y: clamp(cy, minY, maxY),
  };
}

export interface SnapResult {
  x: number;
  y: number;
  snappedX: boolean;
  snappedY: boolean;
  guideX?: number;
  guideY?: number;
}

export function snapCenter(
  cx: number,
  cy: number,
  viewportW: number,
  viewportH: number,
  enabled: boolean,
  thresholdPx = 10,
): SnapResult {
  if (!enabled || viewportW <= 0 || viewportH <= 0) {
    return { x: cx, y: cy, snappedX: false, snappedY: false };
  }
  const midX = viewportW / 2;
  const midY = viewportH / 2;
  let x = cx;
  let y = cy;
  let snappedX = false;
  let snappedY = false;
  let guideX: number | undefined;
  let guideY: number | undefined;

  // Prefer viewport centerlines first, then a subtle 2% grid.
  if (Math.abs(cx - midX) <= thresholdPx) {
    x = midX;
    snappedX = true;
    guideX = midX;
  } else {
    const stepX = Math.max(8, Math.round(viewportW * 0.02));
    const gx = Math.round(cx / stepX) * stepX;
    if (Math.abs(cx - gx) <= thresholdPx * 0.55) {
      x = gx;
      snappedX = true;
    }
  }

  if (Math.abs(cy - midY) <= thresholdPx) {
    y = midY;
    snappedY = true;
    guideY = midY;
  } else {
    const stepY = Math.max(8, Math.round(viewportH * 0.02));
    const gy = Math.round(cy / stepY) * stepY;
    if (Math.abs(cy - gy) <= thresholdPx * 0.55) {
      y = gy;
      snappedY = true;
    }
  }

  return { x, y, snappedX, snappedY, guideX, guideY };
}

export function placementToNormalized(
  cx: number,
  cy: number,
  viewportW: number,
  viewportH: number,
): { nx: number; ny: number } {
  return {
    nx: clamp(viewportW > 0 ? cx / viewportW : 0.5, 0.01, 0.99),
    ny: clamp(viewportH > 0 ? cy / viewportH : 0.5, 0.01, 0.99),
  };
}

export function normalizedToClampedPx(
  placement: Pick<HudItemPlacement, 'nx' | 'ny' | 'scale'>,
  halfW: number,
  halfH: number,
  viewportW: number,
  viewportH: number,
): { x: number; y: number } {
  const s = placement.scale ?? 1;
  return clampCenterToViewport(
    placement.nx * viewportW,
    placement.ny * viewportH,
    halfW * s,
    halfH * s,
    viewportW,
    viewportH,
  );
}

/**
 * Apply custom position, scale, and hidden state to an element with [data-hud-item].
 * Clearing (placement === undefined) restores the exact stylesheet layout.
 */
export function applyHudItemPlacement(
  el: HTMLElement,
  placement: HudItemPlacement | undefined,
  editing: boolean,
  viewportW = window.innerWidth,
  viewportH = window.innerHeight,
): void {
  const id = el.dataset.hudItem ?? '';
  const hideAllowed = canHideHudItem(id);
  const isHidden = Boolean(placement?.hidden && hideAllowed);
  el.classList.toggle('hud-layout-hidden', isHidden);
  el.classList.toggle('hud-layout-hidden-preview', isHidden && editing);

  if (!placement || (placement.scale === undefined && !isPlacedAtCustomPos(el, placement))) {
    // Only clear positioning if there's no custom placement at all.
    if (!placement) {
      el.classList.remove('hud-item-placed', 'hud-item-scaled');
      el.style.removeProperty('left');
      el.style.removeProperty('top');
      el.style.removeProperty('right');
      el.style.removeProperty('bottom');
      el.style.removeProperty('margin');
      el.style.removeProperty('transform');
      el.style.removeProperty('--hud-item-scale');
      el.style.removeProperty('position');
      return;
    }
  }

  const scale = clamp(placement.scale ?? 1, 0.6, 1.5);
  // Measure unscaled natural size before repositioning cleanly inside viewport.
  const rect = el.getBoundingClientRect();
  const prevScale = el.classList.contains('hud-item-placed')
    ? Number(el.style.getPropertyValue('--hud-item-scale') || 1)
    : 1;
  const halfW = rect.width > 0 ? rect.width / (2 * Math.max(0.4, prevScale)) : 32;
  const halfH = rect.height > 0 ? rect.height / (2 * Math.max(0.4, prevScale)) : 20;
  const pos = normalizedToClampedPx({ nx: placement.nx, ny: placement.ny, scale }, halfW, halfH, viewportW, viewportH);

  el.classList.add('hud-item-placed');
  el.style.setProperty('--hud-item-scale', String(scale));
  el.style.position = 'fixed';
  el.style.left = `${Math.round(pos.x)}px`;
  el.style.top = `${Math.round(pos.y)}px`;
  el.style.right = 'auto';
  el.style.bottom = 'auto';
  el.style.margin = '0';
  el.style.transform = `translate(-50%, -50%) scale(${scale})`;
}

function isPlacedAtCustomPos(_el: HTMLElement, placement: HudItemPlacement): boolean {
  return typeof placement.nx === 'number' && typeof placement.ny === 'number';
}

export function applyHudLayoutToRoot(
  root: HTMLElement,
  layout: HudLayoutData,
  editing = false,
): void {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  for (const el of root.querySelectorAll<HTMLElement>('[data-hud-item]')) {
    const id = el.dataset.hudItem;
    if (!id) continue;
    applyHudItemPlacement(el, layout.items[id], editing, vw, vh);
  }
}

/**
 * Project a rival world position & orientation into player-local radar coordinates.
 * +dx is right of the player, -dz is ahead of the player.
 */
export function projectRadarBlip(
  playerPos: { x: number; z: number },
  playerHeadingRad: number,
  rivalPos: { x: number; z: number },
  rivalHeadingRad: number,
): { dx: number; dz: number; relYaw: number } {
  const wx = rivalPos.x - playerPos.x;
  const wz = rivalPos.z - playerPos.z;
  const cos = Math.cos(playerHeadingRad);
  const sin = Math.sin(playerHeadingRad);
  // Heading matches RaceMap: angle = atan2(fwd.x, -fwd.z).
  // Forward unit vector is (sin, -cos); right unit vector is (cos, sin).
  const dx = wx * cos + wz * sin;
  const dz = -wx * sin + wz * cos;
  return { dx, dz, relYaw: rivalHeadingRad - playerHeadingRad };
}

/**
 * Determine which sides have a rival car alongside or close in blind spot.
 */
export function radarProximityAlert(
  blips: readonly { dx: number; dz: number }[],
): { left: number; right: number; rear: number } {
  let left = 0;
  let right = 0;
  let rear = 0;
  for (const b of blips) {
    const dist = Math.hypot(b.dx, b.dz);
    if (dist > 14) continue;
    const strength = clamp(1 - (dist - 3) / 11, 0, 1);
    if (b.dz >= -6 && b.dz <= 7 && Math.abs(b.dx) > 1.2) {
      if (b.dx < 0) left = Math.max(left, strength);
      else right = Math.max(right, strength);
    } else if (b.dz > 5 && b.dz <= 13 && Math.abs(b.dx) <= 4.5) {
      rear = Math.max(rear, strength * 0.85);
    }
  }
  return { left, right, rear };
}

/**
 * Return compact compound code echoing GT7 tyre tags (e.g. S4, M3, H2, IM, WT).
 */
export function shortCompoundCode(compound: string): string {
  switch (compound) {
    case 'soft': return 'S4';
    case 'medium': return 'M3';
    case 'hard': return 'H2';
    case 'inter': return 'IM';
    case 'wet': return 'WT';
    default: return compound.slice(0, 2).toUpperCase();
  }
}
