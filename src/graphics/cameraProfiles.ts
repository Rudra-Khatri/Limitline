import type { CameraMode } from '../core/types';
import { clamp } from '../core/math';

export type DrivingView = Exclude<CameraMode, 'free' | 'trackside'>;
export type AdjustableView = DrivingView;

// Angles are in degrees and positions in centimetres relative to the factory mount.
export const NEUTRAL = { pitch: 0, yaw: 0, height: 0, distance: 0, side: 0, fov: 0 };
export type CameraOffsets = typeof NEUTRAL;
export type CameraProfiles = Partial<Record<AdjustableView, CameraOffsets>>;
export type Axis = keyof CameraOffsets;
type Adjustment = [Axis, string, number, number, number];

export function isChaseView(view: CameraMode): view is 'chase' | 'chase-far' {
  return view === 'chase' || view === 'chase-far';
}

export function isDrivingView(view: CameraMode): view is DrivingView {
  return view !== 'free' && view !== 'trackside';
}

export function adjustments(view: AdjustableView): Adjustment[] {
  const angles: Adjustment[] = [
    ['pitch', 'Pitch', -20, 20, 0.1],
    ['yaw', 'Yaw', -35, 35, 0.1],
  ];
  const chase = isChaseView(view);
  const seat = view === 'cockpit';
  return [
    ...angles,
    ['height', 'Height', chase ? -65 : seat ? -6 : -3, chase ? 180 : seat ? 8 : 24, 1],
    ['distance', chase ? 'Distance' : 'Fore / aft', chase ? -190 : seat ? -10 : -6, chase ? 400 : seat ? 12 : 6, 1],
    ['side', 'Lateral', chase ? -150 : -10, chase ? 150 : 10, 1],
    ['fov', 'FOV offset', -20, 20, 0.5],
  ];
}

// Read only supported mounts and reject malformed values before applying them to Three.
export function readProfiles(raw: CameraProfiles | null, modes: CameraMode[]): CameraProfiles {
  const profiles: CameraProfiles = {};
  const views: AdjustableView[] = modes.filter(isDrivingView);
  for (const view of views) {
    const saved = raw?.[view];
    if (!saved) continue;
    const offsets = { ...NEUTRAL };
    for (const [key, , min, max] of adjustments(view)) {
      if (Number.isFinite(saved[key])) offsets[key] = clamp(saved[key], min, max);
    }
    profiles[view] = offsets;
  }
  return profiles;
}

export type SavedCameraProfiles = CameraProfiles & { chaseRevision?: number };

// Only discard the obsolete close-up and previous stock trims on legacy GT saves.
// Apply marks new edits so even a deliberate recreation of that view survives reload.
export function loadCameraProfiles(raw: SavedCameraProfiles | null, modes: CameraMode[]): CameraProfiles {
  const profiles = readProfiles(raw, modes);
  const c = profiles.chase;
  if (!raw?.chaseRevision && c && !c.pitch && !c.yaw && !c.side) {
    const closeUp = c.distance === -170 && c.height === -44 && c.fov === -7;
    const stock = c.fov === 0 && ((c.distance === -50 && c.height === -10) || (c.distance === -110 && c.height === 0));
    if (closeUp || stock) delete profiles.chase;
  }
  return profiles;
}
