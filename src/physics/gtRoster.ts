import { gtPowertrain } from './gtPerformance';
import { clamp } from '../core/math';
import {
  ARDEN_GT_SPEC, DEFAULT_ARDEN_GT_SETUP, DEFAULT_GT_R_SETUP, DEFAULT_VELOCE_GT_SETUP, GT_R_SPEC, VELOCE_GT_SPEC,
  type RosterCarId, type VehiclePhysicalSpec,
} from './vehicleConfig';
import type { VehicleSetup } from '../core/types';

type Position = readonly [number, number, number];

export interface GtModel {
  file: string;
  credit: string;
  yaw: number;
  scale: number;
  wheelCenters: readonly Position[];
  steeringCenter?: Position;
}

type GtEntry = readonly [VehiclePhysicalSpec, VehicleSetup, GtModel];

interface GtDefinition {
  id: RosterCarId;
  name: string;
  engine: 'v8' | 'flat-six' | 'turbo';
  mass: number;
  wheelbase: number;
  frontAxle: number;
  tracks: readonly [number, number];
  radii: readonly [number, number];
  body: readonly [front: number, rear: number, halfWidth: number, height: number];
  color: number;
  engineLabel: string;
  model: Omit<GtModel, 'file'>;
}

const engines = {
  v8: [ARDEN_GT_SPEC, DEFAULT_ARDEN_GT_SETUP, 'arden-gt'],
  'flat-six': [VELOCE_GT_SPEC, DEFAULT_VELOCE_GT_SETUP, 'veloce-gt'],
  turbo: [GT_R_SPEC, DEFAULT_GT_R_SETUP, 'gt-r'],
} as const;

function entry(def: GtDefinition): GtEntry {
  const [base, setup, engineFamily] = engines[def.engine];
  const inertiaScale = def.mass / base.dryMassKg * (def.wheelbase / base.wheelbaseM) ** 2;
  return [
    {
      ...base, id: def.id, name: def.name, displayName: def.name, engineFamily, engineLabel: def.engineLabel,
      paintColor: def.color, dryMassKg: def.mass,
      wheelbaseM: def.wheelbase, frontAxleFromCgM: def.frontAxle, rearAxleFromCgM: def.wheelbase - def.frontAxle,
      frontTrackM: def.tracks[0], rearTrackM: def.tracks[1],
      tyreRadiusFrontM: def.radii[0], tyreRadiusRearM: def.radii[1],
      // The engine family also supplies a chassis template. Bound its CG
      // for low-roof or narrow cars using estimated packaging limits.
      cgHeightM: Math.min(base.cgHeightM, Math.max(0.395, def.body[3] * 0.34), (def.tracks[0] + def.tracks[1]) * 0.125),
      inertiaRoll: base.inertiaRoll * def.mass / base.dryMassKg,
      inertiaPitch: base.inertiaPitch * inertiaScale, inertiaYaw: base.inertiaYaw * inertiaScale,
      frontalAreaM2: clamp(def.body[2] * 2 * def.body[3] * 0.79, 2.02, 2.22),
      gtBody: def.body,
      ...gtPowertrain(def.id, def.radii[1], base.gearRatios.at(-1)!),
    },
    { ...setup, name: `${def.name} Baseline` },
    { file: def.id + '.glb', ...def.model },
  ];
}

// Wheel centres and envelope are measured from the shipped GLBs. GT engine and setup
// families are balanced against the existing Limitline cars.
export const GT_ROSTER: readonly GtEntry[] = [
  entry({ id: 'mercedes-amg-gt3', name: 'Mercedes-AMG GT3', engine: 'v8', engineLabel: '6.2 L naturally aspirated V8',
    mass: 1325, wheelbase: 2.629, frontAxle: 1.27, tracks: [1.727, 1.731], radii: [0.34, 0.353],
    body: [2.23, 2.51, 1.035, 1.28], color: 0x9ea8ab,
    model: { credit: 'Ddiaz Design', yaw: Math.PI, scale: 100, wheelCenters: [
      [0.0086342, 0.0034202, 0.014], [-0.0086342, 0.0034202, 0.014],
      [0.0086561, 0.0035566, -0.012285], [-0.0086561, 0.0035566, -0.012285],
    ] } }),
  entry({ id: 'bmw-m4-gt3-evo', name: 'BMW M4 GT3 Evo', engine: 'turbo', engineLabel: '3.0 L twin-turbo inline-six',
    mass: 1320, wheelbase: 2.907, frontAxle: 1.42, tracks: [1.708, 1.683], radii: [0.34, 0.355],
    body: [2.31, 2.45, 1.045, 1.31], color: 0xe6ebef,
    model: { credit: 'Ddiaz Design', yaw: Math.PI, scale: 100, steeringCenter: [0.0031, 0.0077, 0.00067], wheelCenters: [
      [0.0085375, 0.003422, 0.0157], [-0.0085375, 0.003422, 0.0157],
      [0.0084168, 0.0036022, -0.01337], [-0.0084168, 0.0036022, -0.01337],
    ] } }),
  entry({ id: 'lamborghini-huracan-gt3', name: 'Lamborghini Huracán GT3 EVO2', engine: 'v8', engineLabel: '5.2 L naturally aspirated V10',
    mass: 1275, wheelbase: 2.699, frontAxle: 1.30, tracks: [1.691, 1.659], radii: [0.348, 0.359],
    body: [2.46, 2.35, 1.136, 1.24], color: 0x87bc36,
    model: { credit: 'VTX', yaw: Math.PI, scale: 0.9, steeringCenter: [0.367, 0.784, 0.36], wheelCenters: [
      [0.9389079, 0.396309, 1.3860393], [-0.9401968, 0.396309, 1.3860393],
      [0.9210711, 0.4086945, -1.6131775], [-0.9220213, 0.4086945, -1.6131775],
    ] } }),
  entry({ id: 'mclaren-720s-gt3', name: 'McLaren 720S GT3', engine: 'turbo', engineLabel: '4.0 L twin-turbo V8',
    mass: 1285, wheelbase: 2.65, frontAxle: 1.41, tracks: [1.647, 1.642], radii: [0.339, 0.35],
    body: [2.56, 2.3, 1.045, 1.16], color: 0xf15216,
    model: { credit: 'toddeppe', yaw: Math.PI, scale: 1.04, steeringCenter: [0.2643, 0.668, 0.367], wheelCenters: [
      [0.7918875, 0.3283457, 1.1600819], [-0.7916824, 0.3284825, 1.1600821],
      [0.7894871, 0.3382227, -1.388279], [-0.7894944, 0.3378768, -1.388279],
    ] } }),
  entry({ id: 'porsche-992-gt3-r', name: 'Porsche 911 GT3 R (992)', engine: 'flat-six', engineLabel: '4.2 L naturally aspirated flat-six',
    mass: 1250, wheelbase: 2.517, frontAxle: 1.45, tracks: [1.682, 1.654], radii: [0.34, 0.352],
    body: [2.54, 2.3, 1.03, 1.29], color: 0x1d8e62,
    model: { credit: 'vecarz', yaw: Math.PI, scale: 100, steeringCenter: [0.0031, 0.0075, 0.0026], wheelCenters: [
      [0.0084108, 0.0036047, 0.013013], [-0.0084108, 0.0036047, 0.013013],
      [0.0083449, 0.0037459, -0.0121529], [-0.0081969, 0.003747, -0.0121538],
    ] } }),
  entry({ id: 'porsche-911-gt3-rs', name: 'Porsche 911 GT3 RS', engine: 'flat-six', engineLabel: '4.0 L naturally aspirated flat-six',
    mass: 1430, wheelbase: 2.455, frontAxle: 1.4, tracks: [1.539, 1.539], radii: [0.388, 0.388],
    body: [2.48, 2.2, 1.02, 1.38], color: 0xe9e7df,
    model: { credit: 'Black Snow', yaw: Math.PI, scale: 1, steeringCenter: [0.3452, 0.7506, 0.1921], wheelCenters: [
      [0.7700859, 0.3042668, 1.166499], [-0.7692682, 0.3042668, 1.166499],
      [0.7700859, 0.3042668, -1.2889577], [-0.7692682, 0.3042668, -1.2889577],
    ] } }),
  entry({ id: 'bmw-z4-gt3', name: 'BMW Z4 GT3', engine: 'v8', engineLabel: '4.4 L naturally aspirated V8',
    mass: 1290, wheelbase: 2.501, frontAxle: 1.250, tracks: [1.686, 1.686], radii: [0.347, 0.347],
    body: [2.286, 2.195, 1.023, 1.247], color: 0xdde7ed,
    model: { credit: 'Dave Love SketchFab', yaw: Math.PI, scale: 1.01, steeringCenter: [0.3260328, 0.6922091, -0.1970488], wheelCenters: [
      [0.8340158, 0.2674842, 1.1927242], [-0.8350482, 0.2674842, 1.1927242],
      [0.8342893, 0.2674842, -1.2832192], [-0.8347439, 0.2674842, -1.2832192],
    ] } }),
  entry({ id: 'lexus-rc-f-gt3', name: 'Lexus RC F GT3', engine: 'v8', engineLabel: '5.4 L naturally aspirated V8',
    mass: 1300, wheelbase: 2.730, frontAxle: 1.310, tracks: [1.7, 1.64], radii: [0.357, 0.357],
    body: [2.324, 2.515, 1.035, 1.312], color: 0xebebed,
    model: { credit: 'Dave Love SketchFab', yaw: Math.PI, scale: 100, steeringCenter: [0.0040305, 0.0076245, 0.0027675], wheelCenters: [
      [0.0085, 0.0034035, 0.013686], [-0.0085, 0.0034035, 0.013686],
      [0.0082, 0.0034815, -0.013614], [-0.0082, 0.0034815, -0.0136135],
    ] } }),
  entry({ id: 'audi-r8-lms-evo', name: 'Audi R8 LMS Evo', engine: 'v8', engineLabel: '5.2 L naturally aspirated V10',
    mass: 1280, wheelbase: 2.700, frontAxle: 1.485, tracks: [1.653, 1.633], radii: [0.338, 0.352],
    body: [2.502, 2.07, 0.999, 1.2], color: 0xdedee4,
    model: { credit: 'Dave Love SketchFab', yaw: Math.PI, scale: 100, steeringCenter: [0.0032487, 0.0065195, 0.0044787], wheelCenters: [
      [0.0082633, 0.0033722, 0.0135009], [-0.0082633, 0.0033722, 0.0135009],
      [0.0081626, 0.0035182, -0.013499], [-0.0081626, 0.0035182, -0.013499],
    ] } }),
  entry({ id: 'bentley-continental-gt3', name: 'Bentley Continental GT3', engine: 'turbo', engineLabel: '4.0 L twin-turbo V8',
    mass: 1300, wheelbase: 2.890, frontAxle: 1.387, tracks: [1.675, 1.678], radii: [0.358, 0.375],
    body: [2.349, 2.791, 1.053, 1.688], color: 0xecf1eb,
    model: { credit: 'vecarz', yaw: Math.PI, scale: 0.0125, steeringCenter: [-27.3666954, 69.9230476, 11.8246619], wheelCenters: [
      [66.9576629, 28.6329367, 128.8725307], [-67.0340296, 29.6176968, 128.8725204],
      [66.7225846, 30.0989147, -102.3150342], [-67.5422714, 29.8395342, -102.3149997],
    ] } }),
  entry({ id: 'corvette-c8r-gt3', name: 'Corvette C8.R TF Sport', engine: 'v8', engineLabel: '5.5 L naturally aspirated V8',
    mass: 1300, wheelbase: 2.709, frontAxle: 1.463, tracks: [1.727, 1.71], radii: [0.34, 0.351],
    body: [2.628, 2.163, 1.103, 1.376], color: 0xe7dbc4,
    model: { credit: 'toddeppe', yaw: Math.PI, scale: 1, wheelCenters: [
      [0.8636577, 0.3404654, 1.2302452], [-0.8636581, 0.3405121, 1.2301994],
      [0.8548605, 0.3516991, -1.4786911], [-0.8548601, 0.3515899, -1.4786911],
    ] } }),
  entry({ id: 'ferrari-296-gt3', name: 'Ferrari 296 GT3', engine: 'turbo', engineLabel: '3.0 L twin-turbo V6',
    mass: 1300, wheelbase: 2.714, frontAxle: 1.465, tracks: [1.73, 1.724], radii: [0.346, 0.358],
    body: [2.642, 2.189, 1.21, 1.479], color: 0xdb202c,
    model: { credit: 'vecarz', yaw: 2.4921541, scale: 1.02, steeringCenter: [-0.1698458, 0.3298188, -0.7580127], wheelCenters: [
      [1.0688886, -0.1942467, 0.0117737], [-0.2818363, -0.1896252, 1.0372934],
      [-0.5423194, -0.1735767, -2.1051945], [-1.8882344, -0.1700786, -1.0831666],
    ] } }),
  entry({ id: 'ferrari-488-gt3', name: 'Ferrari 488 GT3', engine: 'turbo', engineLabel: '3.9 L twin-turbo V8',
    mass: 1295, wheelbase: 2.714, frontAxle: 1.492, tracks: [1.73, 1.724], radii: [0.346, 0.358],
    body: [2.669, 2.161, 1.21, 1.479], color: 0xbb202a,
    model: { credit: 'VTX', yaw: 2.4921541, scale: 1.02, steeringCenter: [-0.1698458, 0.3298188, -0.7580127], wheelCenters: [
      [1.0688886, -0.1942467, 0.0117737], [-0.2818363, -0.1896252, 1.0372934],
      [-0.5423194, -0.1735767, -2.1051945], [-1.8882344, -0.1700786, -1.0831666],
    ] } }),
  entry({ id: 'ferrari-812-superfast', name: 'Ferrari 812 Superfast GT', engine: 'v8', engineLabel: '6.5 L naturally aspirated V12',
    mass: 1420, wheelbase: 2.726, frontAxle: 1.336, tracks: [1.699, 1.683], radii: [0.339, 0.349],
    body: [2.457, 2.598, 1.046, 1.403], color: 0xb61724,
    model: { credit: 'toddeppe', yaw: 0.0000000, scale: 1, steeringCenter: [-0.343977, 0.6496115, 0.0747105], wheelCenters: [
      [-0.8493962, 0.3305191, -1.3659584], [0.8493964, 0.3305185, -1.3659573],
      [-0.84, 0.3409995, 1.3599995], [0.8434855, 0.340999, 1.3599999],
    ] } }),
  entry({ id: 'ford-mustang-gt3', name: 'Ford Mustang GT3 #77', engine: 'v8', engineLabel: '5.4 L naturally aspirated V8',
    mass: 1325, wheelbase: 2.775, frontAxle: 1.332, tracks: [1.666, 1.655], radii: [0.352, 0.35],
    body: [2.387, 2.671, 1.034, 1.438], color: 0xfcdddd,
    model: { credit: 'toddeppe', yaw: Math.PI, scale: 1, steeringCenter: [0.3204862, 0.7845875, 0.0518724], wheelCenters: [
      [0.8331387, 0.3489289, 1.5602064], [-0.8331382, 0.3489291, 1.5602064],
      [0.8274037, 0.3489001, -1.2148117], [-0.8274035, 0.3489, -1.2148117],
    ] } }),
  entry({ id: 'subaru-brz-gt300', name: 'Subaru BRZ GT300', engine: 'turbo', engineLabel: '2.0 L turbo flat-four',
    mass: 1240, wheelbase: 2.703, frontAxle: 1.379, tracks: [1.607, 1.625], radii: [0.353, 0.357],
    body: [2.347, 2.284, 1.003, 1.372], color: 0x335eae,
    model: { credit: 'vecarz', yaw: Math.PI, scale: 1, steeringCenter: [-0.3469, 0.66595, 0.0666], wheelCenters: [
      [0.8036, 0.3537, 1.3635], [-0.8036, 0.3537, 1.3635],
      [0.81235, 0.35685, -1.33955], [-0.81235, 0.35685, -1.33955],
    ] } }),
];
