import type { GraphicsPreset, GraphicsSettings } from '../core/types';

export const DEFAULT_GT_FOV = 42;

export const GRAPHICS_PRESETS: Record<Exclude<GraphicsPreset, 'custom'>, GraphicsSettings> = {
  low: {
    preset: 'low',
    resolutionScale: 1.0,
    dynamicResolution: true,
    shadowQuality: 0,
    reflectionQuality: 0,
    motionBlur: 0.35,
    cinematicLighting: true,
    antialiasing: true,
    tracksideDetail: 1,
    effectsQuality: 1,
    fov: DEFAULT_GT_FOV,
    cameraShake: 0.8,
    fpsLimit: 60,
    showPerfOverlay: false,
  },
  medium: {
    preset: 'medium',
    resolutionScale: 1.0,
    dynamicResolution: true,
    shadowQuality: 2,
    reflectionQuality: 1,
    motionBlur: 0.35,
    cinematicLighting: true,
    antialiasing: true,
    tracksideDetail: 1,
    effectsQuality: 1,
    fov: DEFAULT_GT_FOV,
    cameraShake: 0.85,
    fpsLimit: 60,
    showPerfOverlay: false,
  },
  high: {
    preset: 'high',
    resolutionScale: 1.0,
    dynamicResolution: true,
    shadowQuality: 4,
    reflectionQuality: 2,
    motionBlur: 0.35,
    cinematicLighting: true,
    antialiasing: true,
    tracksideDetail: 2,
    effectsQuality: 2,
    fov: DEFAULT_GT_FOV,
    cameraShake: 0.9,
    fpsLimit: 60,
    showPerfOverlay: false,
  },
};

export function graphicsPreset(preset: Exclude<GraphicsPreset, 'custom'>): GraphicsSettings {
  return { ...GRAPHICS_PRESETS[preset], fov: DEFAULT_GT_FOV };
}

export function samplingPreset(settings: GraphicsSettings): Exclude<GraphicsPreset,'custom'> {
  if (settings.preset !== 'custom') return settings.preset;
  return settings.basePreset ?? (settings.cinematicLighting || settings.tracksideDetail === 2 ? 'high' : 'medium');
}

export function samplingFloor(settings: GraphicsSettings) {
  return Math.min(settings.resolutionScale,resolutionFloor(samplingPreset(settings)));
}

export function resolutionFloor(preset: GraphicsPreset): number {
  return preset === 'medium' ? 0.90 : preset === 'low' ? 0.85 : 0.65;
}

export function getInitialGraphicsSettings(saved: GraphicsSettings | null, phone = false): GraphicsSettings {
  if (!saved) return graphicsPreset(phone ? 'low' : 'medium');

  // Map removed presets onto the 3 supported tiers and upgrade stock values while keeping user overrides.
  const rawPreset = saved.preset as string;
  const preset: GraphicsPreset = rawPreset === 'ultra' || rawPreset === 'cinematic' ? 'high'
    : rawPreset === 'ultra_low' ? 'low'
    : saved.preset;
  const legacyFov = rawPreset === 'ultra' ? 64 : 62;
  // Upgrade stock lenses from older defaults while keeping user overrides.
  const stockLens = !saved.customFov && (saved.fov === 50 || saved.fov === DEFAULT_GT_FOV ||
    saved.fov === 36 || saved.fov === 40 || saved.fov === 45 || (preset !== 'custom' && saved.fov === legacyFov));
  const fov = stockLens ? DEFAULT_GT_FOV : saved.fov;
  const defaultBlur = preset !== 'custom' ? GRAPHICS_PRESETS[preset].motionBlur ?? 0 : 0.35;
  const motionBlur = !saved.customMotionBlur && preset !== 'custom' && (saved.motionBlur ?? 0) === 0
    ? defaultBlur : (saved.motionBlur ?? defaultBlur);
  // Older profiles may predate camera motion. A saved zero is an explicit opt-out.
  const motionPreset = preset === 'custom' ? (phone ? 'low' : 'medium') : preset;
  const cameraShake = Number.isFinite(saved.cameraShake) ? saved.cameraShake : GRAPHICS_PRESETS[motionPreset].cameraShake;
  const originalResolutionScale = saved.resolutionScale;
  saved = { ...saved, preset, fov, motionBlur, cameraShake,
    dynamicResolution: preset === 'custom' ? saved.dynamicResolution : true,
    fpsLimit: preset !== 'custom' && !saved.fpsLimit ? 60 : saved.fpsLimit,
    resolutionScale: Math.max(resolutionFloor(preset), Math.min(1, saved.resolutionScale)) };
  if (rawPreset === 'ultra_low') {
    return {
      ...saved,
      ...GRAPHICS_PRESETS.low,
      fov,
      motionBlur,
      cameraShake,
      resolutionScale: originalResolutionScale === 0.70 && !saved.antialiasing
        ? GRAPHICS_PRESETS.low.resolutionScale : saved.resolutionScale,
      fpsLimit: saved.fpsLimit,
      showPerfOverlay: saved.showPerfOverlay,
    };
  }
  if (preset === 'high') {
    return {
      ...saved,
      ...GRAPHICS_PRESETS.high,
      fov,
      motionBlur,
      cameraShake,
      resolutionScale: saved.resolutionScale,
      fpsLimit: saved.fpsLimit,
      showPerfOverlay: saved.showPerfOverlay,
    };
  }
  if (preset === 'low' && saved.resolutionScale === 0.85 && !saved.antialiasing) {
    return {
      ...saved,
      resolutionScale: GRAPHICS_PRESETS.low.resolutionScale,
      antialiasing: true,
      shadowQuality: GRAPHICS_PRESETS.low.shadowQuality,
      fpsLimit: saved.fpsLimit === 60 ? GRAPHICS_PRESETS.low.fpsLimit : saved.fpsLimit,
    };
  }
  if (preset === 'medium') {
    return { ...saved, antialiasing: true, shadowQuality: GRAPHICS_PRESETS.medium.shadowQuality,
      cinematicLighting: saved.cinematicLighting ?? true };
  }
  if (preset === 'low') {
    return { ...saved, antialiasing: true, cinematicLighting: saved.cinematicLighting ?? true };
  }
  return { ...saved, antialiasing: true };
}

export function usesDynamicResolution(settings: GraphicsSettings, phone: boolean): boolean {
  return settings.dynamicResolution || (phone && settings.preset === 'high');
}

export function useCompactPost(settings: GraphicsSettings, phone: boolean): boolean {
  return samplingPreset(settings) === 'high' && (settings.compactPost ?? phone);
}

export function resolveGrassQuality(settings: GraphicsSettings): 0 | 1 | 2 {
  return settings.grassQuality ?? settings.tracksideDetail;
}

export function resolveTreesEnabled(settings: GraphicsSettings): boolean {
  return settings.treesEnabled ?? true;
}

export function resolveVenueDetailsEnabled(settings: GraphicsSettings): boolean {
  return settings.venueDetailsEnabled ?? settings.tracksideDetail > 0;
}

export function resolveTyreMarksEnabled(settings: GraphicsSettings): boolean {
  return settings.tyreMarksEnabled ?? settings.effectsQuality > 0;
}

export function resolveSmokeEnabled(settings: GraphicsSettings): boolean {
  return settings.smokeEnabled ?? settings.effectsQuality > 0;
}

export function resolveRainEnabled(settings: GraphicsSettings): boolean {
  return settings.rainEnabled ?? settings.effectsQuality > 0;
}

export function resolveSparksEnabled(settings: GraphicsSettings): boolean {
  return settings.sparksEnabled ?? settings.effectsQuality > 0;
}

export function resolveWetReflectionsEnabled(settings: GraphicsSettings): boolean {
  return settings.wetReflections ?? true;
}

export function resolveSunGlareEnabled(settings: GraphicsSettings): boolean {
  return settings.sunGlareEnabled ?? true;
}

export function resolveBloomEnabled(settings: GraphicsSettings): boolean {
  return settings.bloomEnabled ?? samplingPreset(settings) === 'high';
}

export function bloomStrength(settings: GraphicsSettings): number {
  if (!resolveBloomEnabled(settings)) return 0;
  return settings.bloom ?? 0.20;
}

