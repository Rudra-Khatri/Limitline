export type CircuitArchetype =
  | 'harbor-street'
  | 'street'
  | 'park-street'
  | 'city-night'
  | 'permanent'
  | 'alpine'
  | 'desert'
  | 'desert-night';

export type BarrierSystem = 'armco3' | 'armco2' | 'concrete' | 'tecpro' | 'tyrewall' | 'wrap';
export type CatchFencePolicy = 'street-continuous' | 'grandstand-and-corners' | 'high-speed-outer';
export type RetainingStyle = 'masonry' | 'concrete' | 'dark-concrete' | 'sandstone' | 'embankment';
export type SidewalkStyle = 'terracotta' | 'stone' | 'concrete' | 'promenade' | 'none';
export type FacadeStyle = 'monaco-riviera' | 'glass-skyline' | 'baku-limestone' | 'urban-mixed' | 'desert-modern';

export interface BarrierZoneOverride {
  startS: number;
  endS: number;
  side: -1 | 1;
  system: BarrierSystem;
  catchFence?: boolean;
}

export interface CircuitProfile {
  id: string;
  archetype: CircuitArchetype;
  primaryBarrier: 'armco3' | 'armco2' | 'concrete';
  cornerImpactSystem: 'tecpro' | 'tyrewall';
  impactColors: readonly [primary: number, secondary: number];
  /** Optional alternate color pair used for wraps or chicane TecPro. */
  hairpinWrapColor: number;
  catchFencePolicy: CatchFencePolicy;
  sidewalk: {
    style: SidewalkStyle;
    widthM: number;
    color: number;
    curbColor: number;
  };
  retaining: {
    style: RetainingStyle;
    baseColor: number;
    copingColor: number;
  };
  kerbs: {
    primary: number;
    secondary: number;
    accent?: number;
    /** Lower threshold catches tighter street/chicane corners cleanly. */
    curvatureThreshold?: number;
  };
  bannerPalette: readonly { bg: string; fg: string; stripe: string; label: string }[];
  facadeStyle: FacadeStyle;
  water?: {
    deepColor: number;
    shallowColor: number;
    sunTint: number;
  };
  streetMarks?: {
    dashedCenter?: boolean;
    drainGrates?: boolean;
  };
  /** Number of extra overhead sponsor gantries placed on clear straightaways. */
  overheadGantries: number;
  /** Optional station-specific barrier overrides (for signature corners like Fairmont Hairpin). */
  barrierOverrides?: readonly BarrierZoneOverride[];
  /** Whether to install double-arm Riviera / boulevard streetlamps along street edges. */
  streetLamps?: boolean;
  /** Minimum track edge drop (m) before a masonry/concrete wall replaces sloped turf. */
  embankmentWallThresholdM: number;
}

const DEFAULT_BANNERS = [
  { bg: '#0c2330', fg: '#f4f6f5', stripe: '#22c5a6', label: 'LIMITLINE' },
  { bg: '#f2f1ec', fg: '#152028', stripe: '#c82328', label: 'GRAND PRIX' },
  { bg: '#0f4c3a', fg: '#f4d37e', stripe: '#d4af37', label: 'CHRONO' },
  { bg: '#1c2a3a', fg: '#e9eef2', stripe: '#3b82f6', label: 'MOTORSPORT' },
] as const;

const ARCHETYPE_DEFAULTS: Record<CircuitArchetype, Omit<CircuitProfile, 'id' | 'bannerPalette'>> = {
  'harbor-street': {
    archetype: 'harbor-street',
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tecpro',
    impactColors: [0xc6242a, 0xf2f0ea],
    hairpinWrapColor: 0x25282c,
    catchFencePolicy: 'street-continuous',
    sidewalk: { style: 'terracotta', widthM: 2.3, color: 0xb56d57, curbColor: 0xc9c2b5 },
    retaining: { style: 'masonry', baseColor: 0x9b9180, copingColor: 0xcac2b4 },
    kerbs: { primary: 0xc82328, secondary: 0xf2efe8, curvatureThreshold: 0.0042 },
    facadeStyle: 'monaco-riviera',
    water: { deepColor: 0x164a78, shallowColor: 0x247394, sunTint: 0xdff2ff },
    streetMarks: { dashedCenter: true, drainGrates: true },
    overheadGantries: 3,
    streetLamps: true,
    embankmentWallThresholdM: 0.25,
  },
  street: {
    archetype: 'street',
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0xc6242a, 0xf2f0ea],
    hairpinWrapColor: 0x262b30,
    catchFencePolicy: 'street-continuous',
    sidewalk: { style: 'stone', widthM: 2.0, color: 0x8f8c83, curbColor: 0xb9b6ac },
    retaining: { style: 'concrete', baseColor: 0x8d8e88, copingColor: 0xb8b8b0 },
    kerbs: { primary: 0xc6242a, secondary: 0xf0ede6, curvatureThreshold: 0.0045 },
    facadeStyle: 'urban-mixed',
    streetMarks: { drainGrates: true },
    overheadGantries: 3,
    streetLamps: true,
    embankmentWallThresholdM: 0.25,
  },
  'city-night': {
    archetype: 'city-night',
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x1c6ba0, 0xf2f0ea],
    hairpinWrapColor: 0x20262e,
    catchFencePolicy: 'street-continuous',
    sidewalk: { style: 'concrete', widthM: 2.1, color: 0x6f7378, curbColor: 0x9ea2a6 },
    retaining: { style: 'dark-concrete', baseColor: 0x5c6066, copingColor: 0x90959a },
    kerbs: { primary: 0xc6242a, secondary: 0xf2f0ea, curvatureThreshold: 0.0045 },
    facadeStyle: 'glass-skyline',
    streetMarks: { drainGrates: true },
    overheadGantries: 3,
    streetLamps: true,
    embankmentWallThresholdM: 0.25,
  },
  'park-street': {
    archetype: 'park-street',
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x1f6e62, 0xf2f0ea],
    hairpinWrapColor: 0x262d2f,
    catchFencePolicy: 'grandstand-and-corners',
    sidewalk: { style: 'concrete', widthM: 1.8, color: 0x8a8c84, curbColor: 0xb8b9b0 },
    retaining: { style: 'concrete', baseColor: 0x868a84, copingColor: 0xb4b6ae },
    kerbs: { primary: 0x1e6f63, secondary: 0xf1efe8, curvatureThreshold: 0.005 },
    facadeStyle: 'glass-skyline',
    water: { deepColor: 0x275d6a, shallowColor: 0x3b7c82, sunTint: 0xd9f0f2 },
    overheadGantries: 2,
    streetLamps: false,
    embankmentWallThresholdM: 0.9,
  },
  alpine: {
    archetype: 'alpine',
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xb8242e, 0xf2f0ea],
    hairpinWrapColor: 0x25282c,
    catchFencePolicy: 'grandstand-and-corners',
    sidewalk: { style: 'none', widthM: 0, color: 0x808078, curbColor: 0xb4b4ac },
    retaining: { style: 'embankment', baseColor: 0x677252, copingColor: 0x9aa096 },
    kerbs: { primary: 0xb9222d, secondary: 0xf2f0ea },
    facadeStyle: 'urban-mixed',
    overheadGantries: 2,
    embankmentWallThresholdM: 2.2,
  },
  permanent: {
    archetype: 'permanent',
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc6242a, 0xf2f0ea],
    hairpinWrapColor: 0x23262a,
    catchFencePolicy: 'high-speed-outer',
    sidewalk: { style: 'none', widthM: 0, color: 0x808078, curbColor: 0xb2b2aa },
    retaining: { style: 'embankment', baseColor: 0x6b7156, copingColor: 0x9d9f96 },
    kerbs: { primary: 0xc6242a, secondary: 0xf0ede6 },
    facadeStyle: 'urban-mixed',
    overheadGantries: 2,
    embankmentWallThresholdM: 2.2,
  },
  desert: {
    archetype: 'desert',
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tecpro',
    impactColors: [0xc4282d, 0xf2f0ea],
    hairpinWrapColor: 0x26262a,
    catchFencePolicy: 'grandstand-and-corners',
    sidewalk: { style: 'none', widthM: 0, color: 0xb8aa92, curbColor: 0xd0c6b4 },
    retaining: { style: 'sandstone', baseColor: 0x9c8c72, copingColor: 0xc9bfa8 },
    kerbs: { primary: 0xc4282d, secondary: 0xf2eee4 },
    facadeStyle: 'desert-modern',
    overheadGantries: 2,
    embankmentWallThresholdM: 1.6,
  },
  'desert-night': {
    archetype: 'desert-night',
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x1c789c, 0xf2f0ea],
    hairpinWrapColor: 0x22272e,
    catchFencePolicy: 'street-continuous',
    sidewalk: { style: 'promenade', widthM: 1.9, color: 0xa49c90, curbColor: 0xcac4b8 },
    retaining: { style: 'concrete', baseColor: 0x8c8a84, copingColor: 0xb8b5ae },
    kerbs: { primary: 0x1c789c, secondary: 0xf2f0ea },
    facadeStyle: 'desert-modern',
    water: { deepColor: 0x104c6a, shallowColor: 0x1c7e8c, sunTint: 0xd9f2f7 },
    overheadGantries: 3,
    streetLamps: true,
    embankmentWallThresholdM: 1.2,
  },
};

function profile(
  id: string,
  archetype: CircuitArchetype,
  overrides: Partial<Omit<CircuitProfile, 'id' | 'archetype'>> = {},
): CircuitProfile {
  const base = ARCHETYPE_DEFAULTS[archetype];
  return {
    id,
    ...base,
    ...overrides,
    sidewalk: { ...base.sidewalk, ...overrides.sidewalk },
    retaining: { ...base.retaining, ...overrides.retaining },
    kerbs: { ...base.kerbs, ...overrides.kerbs },
    streetMarks: overrides.streetMarks ? { ...base.streetMarks, ...overrides.streetMarks } : base.streetMarks,
    water: overrides.water ? { ...(base.water ?? { deepColor: 0x1a5670, shallowColor: 0x2c788a, sunTint: 0xdff2ff }), ...overrides.water } : base.water,
    bannerPalette: overrides.bannerPalette ?? DEFAULT_BANNERS,
  };
}

const CIRCUIT_PROFILE_LIST: readonly CircuitProfile[] = [
  // Flagship mapped circuits
  profile('red-bull-ring', 'alpine', {
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xb9222d, 0xf2f0ea],
    kerbs: { primary: 0xc42430, secondary: 0xf3efe4 },
    bannerPalette: [
      { bg: '#13274c', fg: '#f4f6fa', stripe: '#d62839', label: 'SPIELBERG' },
      { bg: '#f1ede4', fg: '#13274c', stripe: '#20b289', label: 'STYRIA GP' },
      { bg: '#b9222d', fg: '#f5f2eb', stripe: '#f2c14e', label: 'RED BULL RING' },
      { bg: '#1a2029', fg: '#f0f3f6', stripe: '#d62839', label: 'LIMITLINE' },
    ],
  }),
  profile('albert-park', 'park-street', {
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x146d62, 0xf1efe8],
    kerbs: { primary: 0x0b7466, secondary: 0xf2eee4, accent: 0xf4c649, curvatureThreshold: 0.0048 },
    bannerPalette: [
      { bg: '#0b4f4a', fg: '#f4f7f5', stripe: '#f4c649', label: 'MELBOURNE' },
      { bg: '#f2f0e8', fg: '#0c3b3d', stripe: '#0e7c71', label: 'ALBERT PARK' },
      { bg: '#13313d', fg: '#f4f7f5', stripe: '#2ec4b6', label: 'LIMITLINE' },
      { bg: '#0d6e62', fg: '#f7f3e6', stripe: '#f4c649', label: 'GRAND PRIX' },
    ],
  }),
  profile('buddh', 'desert', {
    primaryBarrier: 'armco2',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc8642c, 0xf2ebd9],
    kerbs: { primary: 0xcf282c, secondary: 0xf3ecdc, accent: 0x1e7d53 },
    retaining: { style: 'concrete', baseColor: 0x998e7c, copingColor: 0xcabfae },
    bannerPalette: [
      { bg: '#8a4620', fg: '#f6f1e6', stripe: '#1e7d53', label: 'BUDDH INTL' },
      { bg: '#f3ede0', fg: '#2b211a', stripe: '#d46a2c', label: 'NOIDA GP' },
      { bg: '#175e42', fg: '#f4efe2', stripe: '#ee792c', label: 'LIMITLINE' },
      { bg: '#212730', fg: '#f2eee6', stripe: '#e07b39', label: 'GRAND PRIX' },
    ],
  }),

  // Monaco — flagship street/harbor reference matching both uploaded photos
  profile('district-04', 'harbor-street', {
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tecpro',
    impactColors: [0xc62328, 0xf2f0eb],
    hairpinWrapColor: 0x202328,
    sidewalk: { style: 'terracotta', widthM: 2.35, color: 0xbc6c55, curbColor: 0xd4cbbe },
    retaining: { style: 'masonry', baseColor: 0xd0c6b4, copingColor: 0xe3dcd0 },
    kerbs: { primary: 0xc82328, secondary: 0xf2f0ea, curvatureThreshold: 0.004 },
    facadeStyle: 'monaco-riviera',
    water: { deepColor: 0x124570, shallowColor: 0x1d6c94, sunTint: 0xe6f4ff },
    streetMarks: { dashedCenter: true, drainGrates: true },
    overheadGantries: 3,
    streetLamps: true,
    embankmentWallThresholdM: 0.2,
    bannerPalette: [
      { bg: '#0c5238', fg: '#e5c465', stripe: '#d4af37', label: 'MONTE-CARLO' },
      { bg: '#f3f1eb', fg: '#16212c', stripe: '#c62328', label: 'MONACO GP' },
      { bg: '#0e6d56', fg: '#f2f7f5', stripe: '#7ce3c6', label: 'PORT HERCULE' },
      { bg: '#a61c24', fg: '#f6f3ed', stripe: '#f2f0ea', label: 'AUTOMOBILE CLUB' },
      { bg: '#162235', fg: '#f3f4f6', stripe: '#d4af37', label: 'LIMITLINE' },
    ],
    // Fairmont Hairpin outer edge cushioned rubber wrap + Mirabeau/Ste-Devote/Rascasse TecPro
    barrierOverrides: [
      { startS: 232, endS: 282, side: -1, system: 'tecpro', catchFence: true },
      { startS: 1166, endS: 1218, side: -1, system: 'tecpro', catchFence: true },
      { startS: 1292, endS: 1344, side: 1, system: 'wrap', catchFence: true },
      { startS: 1456, endS: 1506, side: -1, system: 'tecpro', catchFence: true },
      { startS: 2132, endS: 2180, side: 1, system: 'tecpro', catchFence: true },
      { startS: 2948, endS: 2996, side: -1, system: 'tecpro', catchFence: true },
    ],
  }),

  // All remaining 26 district circuits tailored to real-world visual identities
  profile('district-05', 'permanent', { // Suzuka
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xb8242e, 0xf2f0ea],
    kerbs: { primary: 0xc82328, secondary: 0xf2f0ea },
    bannerPalette: [
      { bg: '#182433', fg: '#f2f4f6', stripe: '#d62828', label: 'SUZUKA' },
      { bg: '#f2f0ea', fg: '#1d2228', stripe: '#c82328', label: 'JAPAN GP' },
    ],
  }),
  profile('district-06', 'alpine', { // COTA
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x1c4b8f, 0xf2f0ea],
    kerbs: { primary: 0xc6242a, secondary: 0xf2f0ea, accent: 0x1c4b8f },
    bannerPalette: [
      { bg: '#163566', fg: '#f4f6f8', stripe: '#c6242a', label: 'AUSTIN GP' },
      { bg: '#f2f0ea', fg: '#163566', stripe: '#c6242a', label: 'AMERICAS' },
    ],
  }),
  profile('district-07', 'permanent', { // Silverstone
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0x202428, 0xf2f0ea],
    kerbs: { primary: 0x1e2226, secondary: 0xf0ede6 },
    bannerPalette: [
      { bg: '#132540', fg: '#f4f6f8', stripe: '#c81d25', label: 'SILVERSTONE' },
      { bg: '#f0f1f3', fg: '#132540', stripe: '#c81d25', label: 'BRITISH GP' },
    ],
  }),
  profile('district-08', 'desert-night', { // Bahrain
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tecpro',
    impactColors: [0xc62328, 0xf2f0ea],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea },
    retaining: { style: 'sandstone', baseColor: 0xa49276, copingColor: 0xcfc2aa },
    bannerPalette: [
      { bg: '#a61c24', fg: '#f5f2eb', stripe: '#f2f0ea', label: 'SAKHIR' },
      { bg: '#f3f1eb', fg: '#a61c24', stripe: '#c62328', label: 'BAHRAIN GP' },
    ],
  }),
  profile('district-09', 'alpine', { // Spa-Francorchamps
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc62328, 0xe8c431],
    kerbs: { primary: 0xc62328, secondary: 0xe8c431 },
    bannerPalette: [
      { bg: '#1a2029', fg: '#f3f4f6', stripe: '#e8c431', label: 'SPA' },
      { bg: '#b82028', fg: '#f6f3e8', stripe: '#e8c431', label: 'ARDENNES GP' },
    ],
  }),
  profile('district-10', 'permanent', { // Monza
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc62328, 0xf2f0ea],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea, accent: 0x1e8449 },
    bannerPalette: [
      { bg: '#186a3b', fg: '#f5f3ec', stripe: '#c62328', label: 'MONZA' },
      { bg: '#f2f0ea', fg: '#16241c', stripe: '#c62328', label: 'ITALIA GP' },
    ],
  }),
  profile('district-11', 'permanent', { // Imola
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc62328, 0xf2f0ea],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea, accent: 0x1e8449 },
  }),
  profile('district-12', 'city-night', { // Marina Bay Singapore
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0xc62328, 0xf2f0ea],
    water: { deepColor: 0x10364a, shallowColor: 0x1c596e, sunTint: 0xcfe8f7 },
    bannerPalette: [
      { bg: '#0c2340', fg: '#f5f6f8', stripe: '#e63946', label: 'MARINA BAY' },
      { bg: '#f2f0ea', fg: '#0c2340', stripe: '#00a896', label: 'SINGAPORE GP' },
    ],
  }),
  profile('district-13', 'desert-night', { // Yas Marina
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x1c84a6, 0xf2f0ea],
    kerbs: { primary: 0x1c84a6, secondary: 0xf2f0ea },
    bannerPalette: [
      { bg: '#0a4f6e', fg: '#f2f7fa', stripe: '#4cc9f0', label: 'YAS MARINA' },
      { bg: '#f0f4f6', fg: '#0a4f6e', stripe: '#1c84a6', label: 'ABU DHABI' },
    ],
  }),
  profile('district-14', 'city-night', { // Jeddah Corniche
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x0f7a53, 0xf2f0ea],
    kerbs: { primary: 0x0f7a53, secondary: 0xf2f0ea },
    water: { deepColor: 0x0e4d6c, shallowColor: 0x1c7d96, sunTint: 0xdff4ff },
    bannerPalette: [
      { bg: '#0b4a33', fg: '#f4f8f5', stripe: '#2ee59d', label: 'CORNICHE' },
      { bg: '#f1f3f2', fg: '#0b4a33', stripe: '#0f7a53', label: 'JEDDAH GP' },
    ],
  }),
  profile('district-15', 'desert-night', { // Lusail
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x8a1538, 0xf2f0ea],
    kerbs: { primary: 0x8a1538, secondary: 0xf2f0ea },
    retaining: { style: 'sandstone', baseColor: 0xa18f74, copingColor: 0xccc0a8 },
  }),
  profile('district-16', 'permanent', { // Shanghai
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc62328, 0xf2f0ea],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea },
  }),
  profile('district-17', 'street', { // Baku
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x1c6ba0, 0xf2f0ea],
    sidewalk: { style: 'stone', widthM: 2.2, color: 0xbfb298, curbColor: 0xd4cbb6 },
    retaining: { style: 'masonry', baseColor: 0xb2a489, copingColor: 0xd2c6ae },
    kerbs: { primary: 0x1c6ba0, secondary: 0xf2f0ea, accent: 0xc62328, curvatureThreshold: 0.0044 },
    facadeStyle: 'baku-limestone',
    bannerPalette: [
      { bg: '#0b4f7a', fg: '#f4f6f8', stripe: '#e63946', label: 'BAKU CITY' },
      { bg: '#f2eee4', fg: '#0b4f7a', stripe: '#00a896', label: 'CASPIAN GP' },
    ],
  }),
  profile('district-18', 'city-night', { // Las Vegas
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0xc62328, 0xf2f0ea],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea, curvatureThreshold: 0.0045 },
    bannerPalette: [
      { bg: '#1a1426', fg: '#f7f3ff', stripe: '#e04f5f', label: 'LAS VEGAS' },
      { bg: '#f2f0eb', fg: '#1a1426', stripe: '#c62328', label: 'THE STRIP' },
    ],
  }),
  profile('district-19', 'street', { // Miami
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x0f8a96, 0xf2f0ea],
    kerbs: { primary: 0x0f8a96, secondary: 0xf2f0ea, accent: 0xef476f },
    facadeStyle: 'glass-skyline',
    water: { deepColor: 0x11819c, shallowColor: 0x2cb0bf, sunTint: 0xe6fbff },
    bannerPalette: [
      { bg: '#086775', fg: '#f4fafb', stripe: '#ff5d8f', label: 'MIAMI GP' },
      { bg: '#f2f6f7', fg: '#086775', stripe: '#0f8a96', label: 'HARD ROCK' },
    ],
  }),
  profile('district-20', 'park-street', { // Gilles-Villeneuve Montreal
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0xc62328, 0xf2f0ea],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea },
    water: { deepColor: 0x1f5266, shallowColor: 0x357485, sunTint: 0xdff2fa },
  }),
  profile('district-21', 'street', { // Mexico City
    primaryBarrier: 'concrete',
    cornerImpactSystem: 'tecpro',
    impactColors: [0x157a4c, 0xf2f0ea],
    kerbs: { primary: 0x157a4c, secondary: 0xf2f0ea, accent: 0xc62328 },
  }),
  profile('district-22', 'alpine', { // Interlagos
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0x197a4b, 0xf2c94c],
    kerbs: { primary: 0x197a4b, secondary: 0xf2f0ea, accent: 0xf2c94c },
  }),
  profile('district-23', 'permanent', { // Zandvoort
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xe36414, 0xf2f0ea],
    kerbs: { primary: 0xe36414, secondary: 0xf2f0ea },
    retaining: { style: 'sandstone', baseColor: 0xa89b7c, copingColor: 0xccc0a4 },
  }),
  profile('district-24', 'alpine', { // Hungaroring
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc62328, 0xf2f0ea],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea, accent: 0x1e8449 },
  }),
  profile('district-25', 'permanent', { // Barcelona
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc62328, 0xe8c431],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea, accent: 0xe8c431 },
  }),
  profile('district-26', 'alpine', { // Portimão
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0x1f7a4c, 0xf2f0ea],
    kerbs: { primary: 0x1f7a4c, secondary: 0xf2f0ea, accent: 0xc62328 },
  }),
  profile('district-27', 'alpine', { // Istanbul Park
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc62328, 0xf2f0ea],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea },
  }),
  profile('district-28', 'permanent', { // Sepang
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0x1c6ba0, 0xf2f0ea],
    kerbs: { primary: 0x1c6ba0, secondary: 0xf2f0ea },
  }),
  profile('district-29', 'permanent', { // Hockenheimring
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc62328, 0xf2f0ea],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea },
  }),
  profile('district-30', 'alpine', { // Nürburgring GP
    primaryBarrier: 'armco3',
    cornerImpactSystem: 'tyrewall',
    impactColors: [0xc62328, 0xf2f0ea],
    kerbs: { primary: 0xc62328, secondary: 0xf2f0ea },
  }),
];

export const CIRCUIT_PROFILES: ReadonlyMap<string, CircuitProfile> = new Map(
  CIRCUIT_PROFILE_LIST.map(entry => [entry.id, entry]),
);

const DEFAULT_STUDIO_PROFILE = profile('default', 'permanent');

export function getCircuitProfile(id?: string): CircuitProfile {
  if (!id) return DEFAULT_STUDIO_PROFILE;
  return CIRCUIT_PROFILES.get(id) ?? DEFAULT_STUDIO_PROFILE;
}

export function isStreetArchetype(p: CircuitProfile): boolean {
  return p.archetype === 'harbor-street' || p.archetype === 'street' || p.archetype === 'city-night';
}
