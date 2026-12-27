export const DEFAULT_PHOTO = {
  angle: -132, elevation: 12, distance: 7, fov: 43, roll: 0, framing: -0.35,
  shutter: 500, focusDistance: 12, aperture: 5.6, exposure: 0.15,
  contrast: 0, color: 0, brightness: 0, sepia: 0, vignette: 12, temperature: 0,
  bloom: 22, resolution: 2560,
  focusMode: 'tracking' as 'tracking' | 'manual' | 'infinity',
  bokeh: 'round' as 'round' | 'pentagon' | 'hexagon',
  sampling: 'quality' as 'standard' | 'quality',
  vignetteStyle: 'round' as 'round' | 'wide',
  lighting: 'session' as 'session' | 'daylight' | 'golden-hour',
};

export type PhotoSettings = typeof DEFAULT_PHOTO;

export const PHOTO_PRESETS = {
  'Trackside': DEFAULT_PHOTO,
  'Golden light': { ...DEFAULT_PHOTO, lighting: 'golden-hour', contrast: 12, temperature: 8, bloom: 34, aperture: 4 },
  'Panning': { ...DEFAULT_PHOTO, angle: -92, shutter: 30, aperture: 4, contrast: 8 },
  'Monochrome': { ...DEFAULT_PHOTO, color: -100, contrast: 18, vignette: 26, bloom: 10 },
} satisfies Record<string, PhotoSettings>;
