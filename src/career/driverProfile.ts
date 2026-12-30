export type DriverArchetypeId =
  | 'qualifier'
  | 'tyre-whisperer'
  | 'late-braker'
  | 'rain-master'
  | 'ironman';

export type HelmetPatternId =
  | 'aero-v'
  | 'heritage-stripe'
  | 'split-carbon'
  | 'apex-chevron'
  | 'rising-wave'
  | 'works-block';

export type HelmetFinishId = 'gloss' | 'metallic' | 'matte' | 'chrome';

export type HairStyleId =
  | 'short-crop'
  | 'swept-back'
  | 'curly-fade'
  | 'slick-part'
  | 'buzz-cut'
  | 'shoulder-tied';

export interface DriverArchetypeSpec {
  id: DriverArchetypeId;
  label: string;
  tagline: string;
  bonus: string;
}

export const DRIVER_ARCHETYPES: readonly DriverArchetypeSpec[] = [
  { id: 'qualifier', label: 'Qualifier', tagline: 'Single-lap killer', bonus: '+10% RP from Q1–Q3 sessions' },
  { id: 'tyre-whisperer', label: 'Tyre Whisperer', tagline: 'Long-stint tactician', bonus: '+10% RP on races ≥ 6 laps' },
  { id: 'late-braker', label: 'Late Braker', tagline: 'Apex hunter', bonus: '+10% bonus points morale on overtakes' },
  { id: 'rain-master', label: 'Rain Master', tagline: 'Fearless in spray', bonus: '+15% RP in damp or wet rounds' },
  { id: 'ironman', label: 'Ironman', tagline: 'Consistent finisher', bonus: '+10% principal trust on classified finishes' },
] as const;

export const NATIONALITIES = [
  { code: 'GBR', flag: '🇬🇧', label: 'United Kingdom' },
  { code: 'DEU', flag: '🇩🇪', label: 'Germany' },
  { code: 'ITA', flag: '🇮🇹', label: 'Italy' },
  { code: 'FRA', flag: '🇫🇷', label: 'France' },
  { code: 'ESP', flag: '🇪🇸', label: 'Spain' },
  { code: 'BEL', flag: '🇧🇪', label: 'Belgium' },
  { code: 'NLD', flag: '🇳🇱', label: 'Netherlands' },
  { code: 'AUT', flag: '🇦🇹', label: 'Austria' },
  { code: 'CHE', flag: '🇨🇭', label: 'Switzerland' },
  { code: 'SWE', flag: '🇸🇪', label: 'Sweden' },
  { code: 'FIN', flag: '🇫🇮', label: 'Finland' },
  { code: 'IND', flag: '🇮🇳', label: 'India' },
  { code: 'JPN', flag: '🇯🇵', label: 'Japan' },
  { code: 'AUS', flag: '🇦🇺', label: 'Australia' },
  { code: 'NZL', flag: '🇳🇿', label: 'New Zealand' },
  { code: 'USA', flag: '🇺🇸', label: 'United States' },
  { code: 'CAN', flag: '🇨🇦', label: 'Canada' },
  { code: 'BRA', flag: '🇧🇷', label: 'Brazil' },
  { code: 'MEX', flag: '🇲🇽', label: 'Mexico' },
  { code: 'PRT', flag: '🇵🇹', label: 'Portugal' },
  { code: 'KOR', flag: '🇰🇷', label: 'South Korea' },
  { code: 'ZAF', flag: '🇿🇦', label: 'South Africa' },
] as const;

export type NationalityCode = typeof NATIONALITIES[number]['code'];

/**
 * Facial feature morph schema mapped 1:1 to MakeHuman/MPFB2 CC0 blendshape target names
 * for Phase 2 real rigged GLB head export (scripts/build_human_assets.py).
 */
export interface DriverFaceMorphs {
  skinTone: number;       // 0 (fair) .. 1 (deep)
  age: number;            // 0 (18) .. 1 (50)
  jawWidth: number;       // -1 .. 1
  chinLength: number;     // -1 .. 1
  cheekFullness: number;  // -1 .. 1
  noseBridge: number;     // -1 .. 1
  noseWidth: number;      // -1 .. 1
  browRidge: number;      // -1 .. 1
  browTilt: number;       // -1 .. 1
  eyeSpacing: number;     // -1 .. 1
  eyeTilt: number;        // -1 .. 1
  lipFullness: number;    // -1 .. 1
  hairStyle: HairStyleId;
  hairColor: string;
  eyeColor: string;
}

export interface MorphTargetSpec {
  key: Exclude<keyof DriverFaceMorphs, 'hairStyle' | 'hairColor' | 'eyeColor'>;
  label: string;
  group: 'Base' | 'Structure' | 'Eyes & Brow' | 'Nose & Mouth';
  min: number;
  max: number;
  step: number;
  mpfb2Target: string;
}

export const MPFB2_MORPH_SPECS: readonly MorphTargetSpec[] = [
  { key: 'skinTone', label: 'Skin Tone', group: 'Base', min: 0, max: 1, step: 0.05, mpfb2Target: 'macro:phenotype/skin-melanin' },
  { key: 'age', label: 'Age', group: 'Base', min: 0, max: 1, step: 0.05, mpfb2Target: 'macro:age' },
  { key: 'jawWidth', label: 'Jaw Width', group: 'Structure', min: -1, max: 1, step: 0.05, mpfb2Target: 'head-jaw-width' },
  { key: 'chinLength', label: 'Chin Length', group: 'Structure', min: -1, max: 1, step: 0.05, mpfb2Target: 'chin-height' },
  { key: 'cheekFullness', label: 'Cheekbones', group: 'Structure', min: -1, max: 1, step: 0.05, mpfb2Target: 'cheek-bones-volume' },
  { key: 'browRidge', label: 'Brow Ridge', group: 'Eyes & Brow', min: -1, max: 1, step: 0.05, mpfb2Target: 'eyebrows-prominence' },
  { key: 'browTilt', label: 'Brow Angle', group: 'Eyes & Brow', min: -1, max: 1, step: 0.05, mpfb2Target: 'eyebrows-angle' },
  { key: 'eyeSpacing', label: 'Eye Spacing', group: 'Eyes & Brow', min: -1, max: 1, step: 0.05, mpfb2Target: 'eyes-distance' },
  { key: 'eyeTilt', label: 'Eye Tilt', group: 'Eyes & Brow', min: -1, max: 1, step: 0.05, mpfb2Target: 'eyes-trans-tilt' },
  { key: 'noseBridge', label: 'Nose Bridge', group: 'Nose & Mouth', min: -1, max: 1, step: 0.05, mpfb2Target: 'nose-bridge-depth' },
  { key: 'noseWidth', label: 'Nose Width', group: 'Nose & Mouth', min: -1, max: 1, step: 0.05, mpfb2Target: 'nose-width' },
  { key: 'lipFullness', label: 'Lip Fullness', group: 'Nose & Mouth', min: -1, max: 1, step: 0.05, mpfb2Target: 'mouth-lip-volume' },
] as const;

export const HAIR_STYLES: readonly { id: HairStyleId; label: string }[] = [
  { id: 'short-crop', label: 'Short Crop' },
  { id: 'swept-back', label: 'Swept Back' },
  { id: 'curly-fade', label: 'Curly Fade' },
  { id: 'slick-part', label: 'Side Part' },
  { id: 'buzz-cut', label: 'Buzz Cut' },
  { id: 'shoulder-tied', label: 'Tied Back' },
] as const;

export interface HelmetDesign {
  pattern: HelmetPatternId;
  finish: HelmetFinishId;
  primary: string;
  secondary: string;
  accent: string;
  visorTint: string;
  showNumber: boolean;
  showNameStrip: boolean;
}

export const HELMET_PATTERNS: readonly { id: HelmetPatternId; label: string }[] = [
  { id: 'aero-v', label: 'Aero V' },
  { id: 'heritage-stripe', label: 'Heritage Stripe' },
  { id: 'split-carbon', label: 'Split Carbon' },
  { id: 'apex-chevron', label: 'Apex Chevron' },
  { id: 'rising-wave', label: 'Rising Wave' },
  { id: 'works-block', label: 'Works Block' },
] as const;

export const HELMET_FINISHES: readonly { id: HelmetFinishId; label: string }[] = [
  { id: 'metallic', label: 'Metallic' },
  { id: 'gloss', label: 'Gloss' },
  { id: 'matte', label: 'Matte' },
  { id: 'chrome', label: 'Chrome' },
] as const;

export const VISOR_TINTS = [
  { label: 'Dark Smoke', color: '#11161f' },
  { label: 'Iridium Gold', color: '#d49d2a' },
  { label: 'Electric Blue', color: '#2178d6' },
  { label: 'Crimson Mirror', color: '#c41d34' },
  { label: 'Emerald Tint', color: '#13996b' },
  { label: 'Clear Rain', color: '#7fa1bc' },
] as const;

export interface HelmetPreset {
  label: string;
  design: HelmetDesign;
}

export const HELMET_PRESETS: readonly HelmetPreset[] = [
  { label: 'Works Crimson', design: { pattern: 'aero-v', finish: 'metallic', primary: '#14171f', secondary: '#f2f4f8', accent: '#e02830', visorTint: '#c41d34', showNumber: true, showNameStrip: true } },
  { label: 'Gold Heritage', design: { pattern: 'heritage-stripe', finish: 'gloss', primary: '#0f131a', secondary: '#f5f2e9', accent: '#e6b84c', visorTint: '#d49d2a', showNumber: true, showNameStrip: true } },
  { label: 'Nordic Ice', design: { pattern: 'apex-chevron', finish: 'matte', primary: '#0d1b2a', secondary: '#e4eef8', accent: '#38bdf8', visorTint: '#2178d6', showNumber: true, showNameStrip: true } },
  { label: 'Emerald GT', design: { pattern: 'split-carbon', finish: 'metallic', primary: '#0e3628', secondary: '#14161b', accent: '#34d399', visorTint: '#13996b', showNumber: true, showNameStrip: true } },
  { label: 'Papaya Wave', design: { pattern: 'rising-wave', finish: 'chrome', primary: '#ff5f1f', secondary: '#0d1118', accent: '#f8fafc', visorTint: '#11161f', showNumber: true, showNameStrip: true } },
  { label: 'Silver Arrow', design: { pattern: 'works-block', finish: 'chrome', primary: '#c8d0da', secondary: '#151921', accent: '#14b8a6', visorTint: '#2178d6', showNumber: true, showNameStrip: true } },
] as const;

export interface DriverProfile {
  firstName: string;
  lastName: string;
  code: string;
  number: number;
  nationality: NationalityCode;
  archetype: DriverArchetypeId;
  suitPrimary: string;
  suitAccent: string;
  faceMorphs: DriverFaceMorphs;
  helmet: HelmetDesign;
}

export function createDefaultDriverProfile(): DriverProfile {
  return {
    firstName: 'Alex',
    lastName: 'Mercer',
    code: 'MRC',
    number: 27,
    nationality: 'GBR',
    archetype: 'late-braker',
    suitPrimary: '#141821',
    suitAccent: '#e02830',
    faceMorphs: {
      skinTone: 0.35,
      age: 0.25,
      jawWidth: 0.1,
      chinLength: 0.05,
      cheekFullness: 0.0,
      noseBridge: 0.1,
      noseWidth: 0.0,
      browRidge: 0.15,
      browTilt: -0.05,
      eyeSpacing: 0.0,
      eyeTilt: 0.0,
      lipFullness: 0.0,
      hairStyle: 'short-crop',
      hairColor: '#2d2219',
      eyeColor: '#4c718f',
    },
    helmet: { ...HELMET_PRESETS[0].design },
  };
}

export function sanitizeDriverCode(code: string, lastName: string): string {
  const cleaned = code.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  if (cleaned.length === 3) return cleaned;
  const fallback = lastName.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  return (cleaned + fallback + 'DRV').slice(0, 3);
}

export function formatDriverFullName(profile: DriverProfile): string {
  const name = `${profile.firstName.trim()} ${profile.lastName.trim()}`.trim();
  return name || 'Driver';
}

export function formatDriverShortName(profile: DriverProfile): string {
  const first = profile.firstName.trim();
  const last = profile.lastName.trim();
  if (first && last) return `${first[0].toUpperCase()}. ${last}`;
  return last || first || 'Driver';
}

export function nationalityMeta(code: NationalityCode) {
  return NATIONALITIES.find(item => item.code === code) ?? NATIONALITIES[0];
}

export function archetypeMeta(id: DriverArchetypeId): DriverArchetypeSpec {
  return DRIVER_ARCHETYPES.find(item => item.id === id) ?? DRIVER_ARCHETYPES[0];
}

export function exportHelmetTextureDataUrl(
  design: HelmetDesign,
  driver: Pick<DriverProfile, 'number' | 'code' | 'lastName'>,
  width = 1024,
  height = 512,
): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ok = renderHelmetUvTexture(canvas, design, driver);
  return ok ? canvas.toDataURL('image/png') : null;
}

/**
 * Generates a flat UV-ready helmet wrap texture (1024x512 by default) ready to bind directly
 * to the Phase 2 CC0 3D racing helmet GLB material.
 */
export function renderHelmetUvTexture(
  canvas: HTMLCanvasElement,
  design: HelmetDesign,
  driver: Pick<DriverProfile, 'number' | 'code' | 'lastName'>,
): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Base shell coat
  ctx.fillStyle = design.primary;
  ctx.fillRect(0, 0, w, h);

  drawHelmetPattern(ctx, w, h, design);

  if (design.finish === 'metallic' || design.finish === 'chrome') {
    const sheen = ctx.createLinearGradient(0, 0, 0, h);
    sheen.addColorStop(0, design.finish === 'chrome' ? 'rgba(255,255,255,0.34)' : 'rgba(255,255,255,0.16)');
    sheen.addColorStop(0.45, 'rgba(255,255,255,0)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.32)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h);
  }

  // Visor band across frontal UV equator
  ctx.fillStyle = '#090b0f';
  ctx.fillRect(w * 0.2, h * 0.36, w * 0.6, h * 0.23);
  ctx.fillStyle = design.visorTint;
  ctx.globalAlpha = 0.88;
  ctx.fillRect(w * 0.22, h * 0.385, w * 0.56, h * 0.18);
  ctx.globalAlpha = 1;

  // Name strip on brow
  if (design.showNameStrip) {
    ctx.fillStyle = 'rgba(8,10,14,0.82)';
    ctx.fillRect(w * 0.25, h * 0.33, w * 0.5, h * 0.045);
    ctx.fillStyle = '#f8fafc';
    ctx.font = `800 ${Math.round(h * 0.03)}px "Inter", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((driver.lastName || driver.code).toUpperCase(), w * 0.5, h * 0.353);
  }

  // Race number decals on left/right crown flanks
  if (design.showNumber) {
    ctx.font = `900 italic ${Math.round(h * 0.16)}px "Noto Sans Display Condensed", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(3, h * 0.012);
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.fillStyle = '#ffffff';
    for (const x of [w * 0.12, w * 0.88]) {
      ctx.strokeText(String(driver.number), x, h * 0.54);
      ctx.fillText(String(driver.number), x, h * 0.54);
    }
  }
  return true;
}

function drawHelmetPattern(ctx: CanvasRenderingContext2D, w: number, h: number, design: HelmetDesign): void {
  const { pattern, secondary, accent } = design;
  switch (pattern) {
    case 'aero-v':
      ctx.fillStyle = secondary;
      ctx.beginPath();
      ctx.moveTo(w * 0.12, 0);
      ctx.lineTo(w * 0.5, h * 0.52);
      ctx.lineTo(w * 0.88, 0);
      ctx.lineTo(w * 0.74, 0);
      ctx.lineTo(w * 0.5, h * 0.34);
      ctx.lineTo(w * 0.26, 0);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.62);
      ctx.lineTo(w * 0.5, h * 0.42);
      ctx.lineTo(w, h * 0.62);
      ctx.lineTo(w, h * 0.72);
      ctx.lineTo(w * 0.5, h * 0.52);
      ctx.lineTo(0, h * 0.72);
      ctx.closePath();
      ctx.fill();
      break;
    case 'heritage-stripe':
      ctx.fillStyle = secondary;
      ctx.fillRect(w * 0.42, 0, w * 0.16, h);
      ctx.fillStyle = accent;
      ctx.fillRect(w * 0.385, 0, w * 0.025, h);
      ctx.fillRect(w * 0.59, 0, w * 0.025, h);
      ctx.fillRect(0, h * 0.68, w, h * 0.055);
      break;
    case 'split-carbon':
      ctx.fillStyle = secondary;
      ctx.beginPath();
      ctx.moveTo(w * 0.46, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h);
      ctx.lineTo(w * 0.28, h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(w * 0.44, 0);
      ctx.lineTo(w * 0.49, 0);
      ctx.lineTo(w * 0.31, h);
      ctx.lineTo(w * 0.26, h);
      ctx.closePath();
      ctx.fill();
      // Subtle carbon weave diagonal hatch
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = Math.max(1, h * 0.008);
      for (let i = -h; i < w + h; i += Math.max(12, Math.round(h * 0.04))) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + h, h);
        ctx.stroke();
      }
      break;
    case 'apex-chevron':
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i === 1 ? accent : secondary;
        const y = h * (0.14 + i * 0.24);
        ctx.beginPath();
        ctx.moveTo(0, y + h * 0.14);
        ctx.lineTo(w * 0.5, y - h * 0.05);
        ctx.lineTo(w, y + h * 0.14);
        ctx.lineTo(w, y + h * 0.22);
        ctx.lineTo(w * 0.5, y + h * 0.03);
        ctx.lineTo(0, y + h * 0.22);
        ctx.closePath();
        ctx.fill();
      }
      break;
    case 'rising-wave':
      ctx.fillStyle = secondary;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.72);
      ctx.bezierCurveTo(w * 0.28, h * 0.36, w * 0.62, h * 0.9, w, h * 0.32);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = accent;
      ctx.lineWidth = Math.max(4, h * 0.045);
      ctx.beginPath();
      ctx.moveTo(0, h * 0.68);
      ctx.bezierCurveTo(w * 0.28, h * 0.32, w * 0.62, h * 0.86, w, h * 0.28);
      ctx.stroke();
      break;
    case 'works-block':
      ctx.fillStyle = secondary;
      ctx.fillRect(0, h * 0.56, w, h * 0.44);
      ctx.fillStyle = accent;
      ctx.fillRect(0, h * 0.52, w, h * 0.06);
      ctx.fillRect(w * 0.46, 0, w * 0.08, h * 0.52);
      break;
  }
}

/**
 * Draws a crisp studio-lit 3/4 racing helmet preview inside the Driver & Helmet designer tab.
 */
export function renderHelmetPreview(
  canvas: HTMLCanvasElement,
  design: HelmetDesign,
  driver: Pick<DriverProfile, 'number' | 'code' | 'lastName'>,
): boolean {
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Studio cyclorama backdrop
  const bg = ctx.createRadialGradient(w * 0.48, h * 0.36, w * 0.06, w * 0.5, h * 0.5, w * 0.62);
  bg.addColorStop(0, '#222834');
  bg.addColorStop(0.55, '#12151c');
  bg.addColorStop(1, '#090b0f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Floor shadow
  const shadow = ctx.createRadialGradient(w * 0.5, h * 0.84, w * 0.04, w * 0.5, h * 0.84, w * 0.32);
  shadow.addColorStop(0, 'rgba(0,0,0,0.75)');
  shadow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shadow;
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.84, w * 0.32, h * 0.065, 0, 0, Math.PI * 2);
  ctx.fill();

  const cx = w * 0.5;
  const cy = h * 0.49;
  const r = Math.min(w, h) * 0.365;

  // Clip to sculpted 3/4 full-face GT3 helmet silhouette
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.96, cy + r * 0.06);
  ctx.bezierCurveTo(cx - r * 1.02, cy - r * 0.62, cx - r * 0.55, cy - r * 1.04, cx + r * 0.05, cy - r * 1.02);
  ctx.bezierCurveTo(cx + r * 0.66, cy - r * 1.0, cx + r * 1.02, cy - r * 0.52, cx + r * 0.98, cy + r * 0.16);
  ctx.bezierCurveTo(cx + r * 0.95, cy + r * 0.54, cx + r * 0.68, cy + r * 0.84, cx + r * 0.24, cy + r * 0.88);
  ctx.lineTo(cx - r * 0.42, cy + r * 0.88);
  ctx.bezierCurveTo(cx - r * 0.78, cy + r * 0.86, cx - r * 0.95, cy + r * 0.58, cx - r * 0.96, cy + r * 0.06);
  ctx.closePath();
  ctx.clip();

  // Paint shell base & livery pattern inside silhouette
  ctx.fillStyle = design.primary;
  ctx.fillRect(cx - r * 1.1, cy - r * 1.1, r * 2.2, r * 2.2);
  ctx.save();
  ctx.translate(cx - r, cy - r);
  drawHelmetPattern(ctx, r * 2, r * 2, design);
  ctx.restore();

  // Finish shading (matte / gloss / metallic / chrome)
  const formGrad = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.44, r * 0.08, cx + r * 0.12, cy + r * 0.12, r * 1.25);
  if (design.finish === 'matte') {
    formGrad.addColorStop(0, 'rgba(255,255,255,0.14)');
    formGrad.addColorStop(0.55, 'rgba(0,0,0,0)');
    formGrad.addColorStop(1, 'rgba(0,0,0,0.52)');
  } else if (design.finish === 'chrome') {
    formGrad.addColorStop(0, 'rgba(255,255,255,0.72)');
    formGrad.addColorStop(0.24, 'rgba(210,225,245,0.22)');
    formGrad.addColorStop(0.56, 'rgba(20,24,32,0.08)');
    formGrad.addColorStop(1, 'rgba(0,0,0,0.62)');
  } else {
    formGrad.addColorStop(0, design.finish === 'metallic' ? 'rgba(255,255,255,0.42)' : 'rgba(255,255,255,0.28)');
    formGrad.addColorStop(0.35, 'rgba(255,255,255,0.05)');
    formGrad.addColorStop(0.68, 'rgba(0,0,0,0.05)');
    formGrad.addColorStop(1, 'rgba(0,0,0,0.58)');
  }
  ctx.fillStyle = formGrad;
  ctx.fillRect(cx - r * 1.1, cy - r * 1.1, r * 2.2, r * 2.2);

  // Aero chin spoiler & rear ducktail rib
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  ctx.beginPath();
  ctx.moveTo(cx + r * 0.52, cy + r * 0.36);
  ctx.quadraticCurveTo(cx + r * 0.96, cy + r * 0.3, cx + r * 1.02, cy + r * 0.1);
  ctx.lineTo(cx + r * 1.05, cy + r * 0.7);
  ctx.lineTo(cx + r * 0.48, cy + r * 0.8);
  ctx.closePath();
  ctx.fill();

  // Visor recess & gasket
  ctx.fillStyle = '#090c11';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.96, cy - r * 0.24);
  ctx.quadraticCurveTo(cx - r * 0.24, cy - r * 0.29, cx + r * 0.28, cy - r * 0.16);
  ctx.quadraticCurveTo(cx + r * 0.36, cy + r * 0.14, cx + r * 0.22, cy + r * 0.28);
  ctx.quadraticCurveTo(cx - r * 0.3, cy + r * 0.36, cx - r * 0.94, cy + r * 0.22);
  ctx.closePath();
  ctx.fill();

  // Tinted mirrored visor
  const visorGrad = ctx.createLinearGradient(cx - r * 0.9, cy - r * 0.26, cx + r * 0.26, cy + r * 0.3);
  visorGrad.addColorStop(0, '#0b0e14');
  visorGrad.addColorStop(0.32, design.visorTint);
  visorGrad.addColorStop(0.58, '#dbeafe');
  visorGrad.addColorStop(0.75, design.visorTint);
  visorGrad.addColorStop(1, '#090b10');
  ctx.fillStyle = visorGrad;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.92, cy - r * 0.19);
  ctx.quadraticCurveTo(cx - r * 0.24, cy - r * 0.23, cx + r * 0.22, cy - r * 0.11);
  ctx.quadraticCurveTo(cx + r * 0.28, cy + r * 0.11, cx + r * 0.17, cy + r * 0.22);
  ctx.quadraticCurveTo(cx - r * 0.3, cy + r * 0.29, cx - r * 0.9, cy + r * 0.16);
  ctx.closePath();
  ctx.fill();

  // Visor brow name strip
  if (design.showNameStrip) {
    ctx.fillStyle = 'rgba(10,12,16,0.88)';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.94, cy - r * 0.26);
    ctx.quadraticCurveTo(cx - r * 0.26, cy - r * 0.31, cx + r * 0.29, cy - r * 0.18);
    ctx.lineTo(cx + r * 0.27, cy - r * 0.08);
    ctx.quadraticCurveTo(cx - r * 0.26, cy - r * 0.21, cx - r * 0.94, cy - r * 0.16);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.translate(cx - r * 0.32, cy - r * 0.19);
    ctx.rotate(0.08);
    ctx.fillStyle = '#f8fafc';
    ctx.font = `800 ${Math.round(r * 0.105)}px "Inter", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((driver.lastName || driver.code).toUpperCase(), 0, 0);
    ctx.restore();
  }

  // Visor pivot bolt hardware
  ctx.fillStyle = '#9aa5b5';
  ctx.beginPath();
  ctx.arc(cx + r * 0.34, cy - r * 0.01, r * 0.068, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#181d26';
  ctx.beginPath();
  ctx.arc(cx + r * 0.34, cy - r * 0.01, r * 0.036, 0, Math.PI * 2);
  ctx.fill();

  // Chin vent slits
  ctx.fillStyle = 'rgba(8,10,14,0.72)';
  for (let i = 0; i < 3; i++) {
    ctx.fillRect(cx - r * 0.62 + i * r * 0.14, cy + r * 0.52, r * 0.09, r * 0.045);
  }

  // HANS anchor post
  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.arc(cx + r * 0.42, cy + r * 0.52, r * 0.048, 0, Math.PI * 2);
  ctx.fill();

  // Racing number decal on cheek/crown side panel
  if (design.showNumber) {
    ctx.font = `900 italic ${Math.round(r * 0.42)}px "Noto Sans Display Condensed", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(3, r * 0.035);
    ctx.strokeStyle = 'rgba(0,0,0,0.62)';
    ctx.fillStyle = '#f8fafc';
    ctx.strokeText(String(driver.number), cx + r * 0.56, cy + r * 0.12);
    ctx.fillText(String(driver.number), cx + r * 0.56, cy + r * 0.12);
  }

  // Specular studio softbox strip on crown
  if (design.finish !== 'matte') {
    ctx.save();
    ctx.translate(cx - r * 0.25, cy - r * 0.64);
    ctx.rotate(-0.36);
    ctx.fillStyle = design.finish === 'chrome' ? 'rgba(255,255,255,0.58)' : 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.42, r * 0.11, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();

  // Rim light outline
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.96, cy + r * 0.06);
  ctx.bezierCurveTo(cx - r * 1.02, cy - r * 0.62, cx - r * 0.55, cy - r * 1.04, cx + r * 0.05, cy - r * 1.02);
  ctx.bezierCurveTo(cx + r * 0.66, cy - r * 1.0, cx + r * 1.02, cy - r * 0.52, cx + r * 0.98, cy + r * 0.16);
  ctx.bezierCurveTo(cx + r * 0.95, cy + r * 0.54, cx + r * 0.68, cy + r * 0.84, cx + r * 0.24, cy + r * 0.88);
  ctx.lineTo(cx - r * 0.42, cy + r * 0.88);
  ctx.bezierCurveTo(cx - r * 0.78, cy + r * 0.86, cx - r * 0.95, cy + r * 0.58, cx - r * 0.96, cy + r * 0.06);
  ctx.stroke();
  return true;
}
