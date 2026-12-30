import { loadForestAtlas } from '../track/forestCards';
import { propGroundHeight } from '../studio/placement';
import { PitPilot, PitBroadcast } from './pitPilot';
import { interpolatePose } from './renderPose';
import { loadSurfaces } from '../graphics/realSurfaces';
import { prepareSectorDetail } from '../track/sectorDetail';
import type { TimeOfDay } from '../core/timeOfDay';
import { StintPlan, SPRINT_LAPS } from '../ai/strategy';
import { prepareVenueModels } from '../track/circuitAssets';
import { prepareDebrisBarrierModel } from '../track/debrisBarrier';
import { ContactOverlay } from '../ui/contactOverlay';
import {
  createEmptyHudLayout,
  hudLayoutKey,
  projectRadarBlip,
  resolveHudLayout,
  resolveHudPreferences,
  type HudPlatform,
} from '../ui/hudLayout';
import * as THREE from 'three';
import { AiDriver } from '../ai/aiDriver';
import { SoundEngine, type PitRadio } from '../audio/soundEngine';
import { RaceRadioDirector } from '../audio/raceRadio';
import type { RadioCategory, RadioPriority, RadioTemplateVars } from '../career/radioLibrary';
import type { ControlPrompts } from '../input/controlPrompts';
import { clamp, lerp, smoothstep, vec3 } from '../core/math';
import { storage } from '../core/storage';
import type {
  AudioSettings,
  CameraMode,
  ControlSettings,
  DriverAssists,
  GameMode,
  GhostFrame,
  GraphicsPreset,
  GraphicsSettings,
  HudLayoutData,
  HudPreferences,
  LapRecord,
  LoadingStep,
  PerformanceMetrics,
  RadarBlip,
  TyreCompoundId,
  VehicleSetup,
  VehicleTelemetry,
  Vec3,
} from '../core/types';
import { CameraSystem } from '../graphics/cameraSystem';
import { loadCameraProfiles, readProfiles, type SavedCameraProfiles } from '../graphics/cameraProfiles';
import { loadImportedCar, type CarVisualFactory } from '../graphics/importedCar';
import { OpponentView } from '../graphics/opponentView';
import { DetailedVehicleVisual } from '../graphics/carConceptVisual';
import {
  getInitialGraphicsSettings,
  graphicsPreset,
  resolveGrassQuality,
  resolveRainEnabled,
  resolveSmokeEnabled,
  resolveSparksEnabled,
  resolveTreesEnabled,
  resolveTyreMarksEnabled,
  resolveVenueDetailsEnabled,
  resolveWetReflectionsEnabled,
} from '../graphics/graphicsSettings';
import { CarDebris } from '../graphics/carDebris';
import { smokeLimit } from '../graphics/tyreSmoke';
import { ParticleSystem } from '../graphics/particles';
import { ExhaustBackfireCone, SparkStreaks } from '../graphics/sparksAndExhaust';
import { Replay, replayCar } from '../video/replay';
import { DEFAULT_PHOTO, type PhotoSettings } from '../graphics/photoSettings';
import { TyreMarks } from '../graphics/tyreMarks';
import { PitCrew } from '../graphics/pitCrew';
import { hasWorkshopModifications, type Livery } from '../graphics/livery';
import { SimRenderer } from '../graphics/renderer';
import { isPhoneViewport } from '../ui/viewport';
import { loadGroundCoverTexture } from '../graphics/textureGenerator';
import { getInitialControlSettings, InputManager, type UiPadSignals } from '../input/inputManager';
import { resolveCarPair } from '../physics/carCollision';
import { capturePose, type MultiplayerClient } from '../multiplayer/client';
import { RemoteCar } from '../multiplayer/remoteCar';
import { updateGtBaselineSuspension } from '../physics/vehicleConfig';
import { PHYSICS_DT, VehiclePhysics } from '../physics/vehiclePhysics';
import { TelemetryRecorder } from '../telemetry/telemetryRecorder';
import { DriveReport } from '../telemetry/driveReport';
import { LapProgress } from '../track/lapProgress';
import { batchTrackside } from '../track/staticBatches';
import { allWheelsBeyondTrack, LapTimingState, LapTimingSystem } from '../track/lapTiming';
import { loadSpaLandscape } from '../track/spaTerrain';
import { buildSpaScene, type BuiltTrackObjects } from '../track/trackBuilder';
import { TrackSpline } from '../track/trackSpline';
import { DEFAULT_RACE_EVENT, eventFor, vehicleStorageKey, type RaceEvent } from './raceEvents';
import { buildGrid, DEFAULT_TEAM, DRIVERS, getGridOffset, TEAMS } from './grid';
import { PIT_WHEEL_OFF, PIT_WHEEL_ON, PitStop, type PitPhase } from './pitStop';
import { computeRaceFlags, forwardDistance, RaceSteward, slipstreamFactor, trafficBrakeRisk } from './raceControl';

import { scheduledCompound, type TyrePlan } from './tyrePlan';

export interface SessionConfig {
  tyrePlan?: TyrePlan;
  mode: GameMode;
  aiCount: number;
  aiDifficulty: number; // 0.78..1.08
  wetness: number;      // 0..1
  timeOfDay?: TimeOfDay;
  raceLaps: number;
  team?: number;
  startingGrid?: readonly number[];
  timed?: { label: string; seconds: number };
  programme?: boolean;
  development?: number;
  studioPitTest?: boolean;
  practiceDrive?: 'stock' | 'awd' | 'fwd';
  radioSpeaker?: string;
  voiceRadio?: boolean;
  radioSfx?: boolean;
}

export const CIRCUIT_LOADING_STEPS = 2;
export const SESSION_LOADING_STEPS = 3;

export interface EventResult {
  driverId: number;
  timeMs?: number;
  disqualified?: boolean;
}

export interface BenchmarkResult {
  avgFps: number;
  onePercentLowFps: number;
  avgFrameMs: number;
  recommendedPreset: Exclude<GraphicsPreset, 'custom'>;
}

export interface RaceStanding {
  name: string;
  isPlayer: boolean;
  position: number;
  trackS: number;
  lap: number;
  progress: number;
  gapSec: number;
  finishedAt?: number;
  driverId?: number;
  team?: string;
  disqualified?: boolean;
  notClassified?: boolean;
  bestLapMs?: number;
}

export interface SimUiSnapshot {
  mode: GameMode;
  paused: boolean;
  telemetry: VehicleTelemetry;
  timing: LapTimingState;
  elapsedMs: number;
  perf: PerformanceMetrics;
  cameraMode: CameraMode;
  racingPreview?: BuiltTrackObjects['racingPreview'];
  hudVisible: boolean;
  controlPrompts: ControlPrompts;
  devTelemetryVisible: boolean;
  raceStartPhase: 'idle' | 'lights' | 'racing' | 'finished';
  lightsLit: number;
  standings: RaceStanding[];
  raceLaps: number;
  onlineConnectionLost: boolean;
  pitPhase: PitPhase;
  pitAvailable: boolean;
  pitStatus: string;
  tyreCompound: TyreCompoundId;
  radio: string;
  radioMeta?: { speaker: string; priority: RadioPriority; category: string };
  timePenalty: number;
  sessionLabel?: string;
  sessionSeconds?: number;
  resultsReady: boolean;
  yellowFlag: boolean;
  blueFlag: boolean;
  rivals?: RadarBlip[];
  fuelStartKg?: number;
  wetness?: number;
}

interface AiCarInstance {
  previousPosition: THREE.Vector3;
  previousOrientation: THREE.Quaternion;
  renderTelemetry: VehicleTelemetry;
  renderPosition: THREE.Vector3;
  renderOrientation: THREE.Quaternion;
  physics: VehiclePhysics;
  visual: DetailedVehicleVisual;
  driver: AiDriver;
  strategy: StintPlan;
  lap: number;
  clock: LapProgress;
  progress: number;
  stuckFor: number;
  id: number;
  pit: PitStop;
  steward: RaceSteward;
  finishedAt?: number;
  lapStartMs?: number;
  bestLapMs?: number;
  lapInvalid?: boolean;
}

const AI_ROSTER = [
  { name: 'L. Bellini', color: 0xb91c1c, accent: 0xfef08a },
  { name: 'K. Lindqvist', color: 0x1d4ed8, accent: 0xf8fafc },
  { name: 'M. Sato', color: 0x0f766e, accent: 0xfbbf24 },
  { name: 'A. Moreau', color: 0x374151, accent: 0x38bdf8 },
  { name: 'R. Alvarez', color: 0x9333ea, accent: 0xf43f5e },
  { name: 'C. Leclercq', color: 0xdc2626, accent: 0xffffff },
  { name: 'J. Vance', color: 0x0369a1, accent: 0xfde047 },
  { name: 'T. Takahashi', color: 0xea580c, accent: 0x18181b },
  { name: 'N. Becker', color: 0x15803d, accent: 0xecfeff },
  { name: 'F. Rossi', color: 0x4338ca, accent: 0xfbbf24 },
];

export class Simulator {
  private readonly contactOverlay = new ContactOverlay();
  public readonly renderer: SimRenderer;
  public readonly track: TrackSpline;
  private trackScene?: BuiltTrackObjects;
  private woodlandNodes: THREE.Object3D[] = [];
  private disposed = false;
  private studioModels?: import('../studio/assets').StudioModels;
  public get trackLayout() { return this.trackScene?.layout; }
  public get circuitLoaded(): boolean { return this.trackScene !== undefined; }
  public readonly playerPhysics: VehiclePhysics;
  public readonly playerVisual: DetailedVehicleVisual;
  public readonly ghostVisual: DetailedVehicleVisual;
  public readonly particles: ParticleSystem;
  private readonly debris = new CarDebris();
  private readonly sparks: SparkStreaks;
  private readonly exhaustCone: ExhaustBackfireCone;
  private readonly tyreMarks: TyreMarks;
  public readonly cameraSystem: CameraSystem;
  private cameraPreview?: { system: CameraSystem; dirty: boolean; time: number; originalFov: number };
  public readonly input: InputManager;
  public readonly sound: SoundEngine;
  public readonly timing: LapTimingSystem;
  public readonly telemetryRecorder: TelemetryRecorder;
  public driveReport?: DriveReport;
  private skipResumeFrame = false;

  public graphicsSettings: GraphicsSettings;
  public controlSettings: ControlSettings;
  public assists: DriverAssists;
  public audioSettings: AudioSettings;
  public hudPreferences: HudPreferences = resolveHudPreferences(null);
  public hudLayout: HudLayoutData = createEmptyHudLayout();
  public activeSetup: VehicleSetup;
  public savedSetups: VehicleSetup[] = [];
  public lapHistory: LapRecord[] = [];
  public sessionLaps: LapRecord[] = [];
  public livery: Livery | null = null;

  public sessionConfig: SessionConfig = {
    mode: 'menu',
    aiCount: 5,
    aiDifficulty: 0.96,
    wetness: 0,
    raceLaps: 3,
  };

  private aiCars: AiCarInstance[] = [];
  private readonly collisionCars = new Set<VehiclePhysics>();
  private readonly opponentVisuals = new Map<number, DetailedVehicleVisual>();
  private room: MultiplayerClient | null = null;
  private rolloverSeconds = 0;
  private readonly remoteCars = new Map<string, RemoteCar>();
  private readonly remoteModels = new Map<string, CarVisualFactory>();
  private mode: GameMode = 'menu';
  private paused = false;
  private pausedFrameReady = false;
  private photoPose?: { settings: PhotoSettings; timeSec: number; ghostVisible: boolean };
  private readonly photoTarget = new THREE.Vector3();
  private readonly photoForward = new THREE.Vector3();
  private readonly photoVelocity = new THREE.Vector3();
  private readonly photoRotation = new THREE.Quaternion();
  private hudVisible = true;
  private devTelemetryVisible = false;
  private physicsAccumulator = 0;
  private previousSteer = 0;
  private readonly previousVelocity = new THREE.Vector3();
  private readonly renderVelocity = new THREE.Vector3();
  private readonly renderTelemetry: VehicleTelemetry;
  private readonly renderWheels: VehicleTelemetry['wheels'];
  private readonly previousMotion = { latG: 0, longG: 0, vertG: 0, speedMs: 0, brake: 0 };
  private previousWheels?: VehicleTelemetry['wheels'];
  private readonly previousPlayerPosition = new THREE.Vector3();
  private readonly previousPlayerOrientation = new THREE.Quaternion();
  private readonly renderPlayerPosition = new THREE.Vector3();
  private readonly renderPlayerOrientation = new THREE.Quaternion();
  private readonly audioCameraRight = new THREE.Vector3();
  private readonly stationaryAudioListener = vec3(0, 0, 0);
  private readonly opponents: VehicleTelemetry[] = [];
  private readonly audioScene = {
    position: this.audioCameraRight, right: this.audioCameraRight,
    velocity: this.stationaryAudioListener, opponents: this.opponents, wetness: 0, drivenSpeed: 0,
  };
  private readonly traffic: VehiclePhysics[] = [];
  private readonly wakeField: VehiclePhysics[] = [];
  private readonly aiEnvironment = { wetness: 0, pitDriving: false, slipstreamFactor: 0, pitSpeedLimitMs: 0 };
  private readonly wakeFactors: number[] = [];
  private readonly racePits: PitStop[] = [];
  private readonly servicingTeams = new Set<number>();
  private readonly pitEntrants: PitStop[] = [];

  private readonly busyBox = (pit: PitStop) => {
    for (const other of this.racePits) {
      if (other !== pit && other.team === pit.team && (other.phase === 'service' ||
          (other.phase === 'exit' && other.station !== undefined &&
           other.station < this.track.getPitBoxDistance(pit.team) + 7))) return true;
    }
    return false;
  };

  private playerPoseReady = false;
  private lastRafTime = 0;
  private lastUiUpdate = -Infinity;
  private loading = false;

  // Race start lights
  private raceStartPhase: 'idle' | 'lights' | 'racing' | 'finished' = 'idle';
  private lightsTimer = 0;
  private lightsLit = 0;
  private secondsSinceLightsOut?: number;
  private playerRaceLap = 1;
  private playerCrossedStart = false;
  private playerFinishedAt?: number;
  private playerDisqualified = false;
  private playerRetired = false;
  private checkeredAt?: number;
  private playerStint?: StintPlan;
  private readonly opponentView = new OpponentView();
  private readonly pitCamera = new PitBroadcast();
  private pitPilot = new PitPilot();
  private playerPit = new PitStop(DEFAULT_TEAM);
  private playerSteward = new RaceSteward();
  private readonly pitCrews = new Map<number, PitCrew>();
  private readonly radioDirector = new RaceRadioDirector();
  private radioMessage = '';
  private radioUntil = 0;
  private radioMeta?: { speaker: string; priority: RadioPriority; category: string };
  private pitLift = 0;
  private tyreWarningIssued = false;
  private fuelWarningIssued = false;
  private lastLapRadioIssued = false;
  private sessionStartedAt = 0;

  // Benchmark state
  private benchmarkActive = false;
  private benchmarkElapsed = 0;
  private benchmarkFrames: number[] = [];
  private benchmarkResolve?: (res: BenchmarkResult) => void;

  private timingState: LapTimingState;
  private lastPerf: PerformanceMetrics;
  private uiListener?: (snap: SimUiSnapshot) => void;
  private pauseListener?: (paused: boolean) => void;
  private uiPadListener?: (signals: UiPadSignals) => void;

  // Preallocated ground query bound to TrackSpline
  private readonly boundGroundQuery: TrackSpline['queryGround'];
  private readonly boundVisualGroundQuery: TrackSpline['queryVisualGround'];

  private constructor(
    canvas: HTMLCanvasElement,
    track: TrackSpline,
    graphics: GraphicsSettings,
    controls: ControlSettings,
    assists: DriverAssists,
    audio: AudioSettings,
    setup: VehicleSetup,
    laps: LapRecord[],
    savedSetups: VehicleSetup[],
    private readonly carVisual: CarVisualFactory,
    public readonly event: RaceEvent,
  ) {
    this.graphicsSettings = graphics;
    this.controlSettings = controls;
    this.assists = assists;
    this.audioSettings = audio;
    this.activeSetup = setup;
    this.lapHistory = laps;
    this.savedSetups = savedSetups;
    this.track = track;
    this.boundGroundQuery = (x, z, hintS, clearanceM, referenceY) => this.track.queryGround(x, z, hintS, clearanceM, referenceY);
    this.boundVisualGroundQuery = (x, z, hintS, clearanceM, referenceY) => this.track.queryVisualGround(x, z, hintS, clearanceM, referenceY);

    this.renderer = new SimRenderer(canvas, graphics, event.circuit.id === 'red-bull-ring');

    // Keep free-practice experiments local to this car and this session.
    this.playerPhysics = new VehiclePhysics(setup, assists, { ...event.car });
    this.renderTelemetry = { ...this.playerPhysics.telemetry };
    this.renderWheels = this.renderTelemetry.wheels.map(w => ({ ...w })) as VehicleTelemetry['wheels'];
    const playerModel = this.carVisual();
    this.playerVisual = new DetailedVehicleVisual({
      importedCar: playerModel,
      tyreWidths: this.carTyreWidths,
    });
    this.playerVisual.setCompoundColor(setup.tyreCompound);
    this.renderer.scene.add(this.playerVisual.root);
    this.renderer.bindShadowCar(playerModel.mount,event.car);
    this.renderer.getTrackRoot().add(this.playerVisual.contactShadow);

    this.ghostVisual = new DetailedVehicleVisual({ importedCar: this.carVisual('ghost') });
    this.ghostVisual.root.visible = false;
    this.renderer.getTrackRoot().add(this.ghostVisual.root);

    this.particles = new ParticleSystem(event.car, this.boundVisualGroundQuery);
    this.sparks = new SparkStreaks();
    this.exhaustCone = new ExhaustBackfireCone(event.car);
    this.playerVisual.root.add(this.exhaustCone.group);
    this.tyreMarks = new TyreMarks(event.car);
    this.renderer.getTrackRoot().add(this.particles.mesh, this.sparks.mesh, this.tyreMarks.mesh, this.debris.root);

    const steeringPoint = event.model && playerModel.mount.getObjectByName('steering')?.position;
    const cockpitEye: [number, number, number] | undefined = steeringPoint && steeringPoint.lengthSq() > 0.01
      ? [steeringPoint.x, steeringPoint.y + 0.26, steeringPoint.z + 0.36] : undefined;
    const bumperFrontZ = event.car.gtBody?.[0]
      ?? (event.car.id === 'veloce-gt' ? 2.39 : event.car.id === 'arden-gt' ? 2.48 : 2.47);
    this.cameraSystem = new CameraSystem(event.car.id, cockpitEye, bumperFrontZ);
    this.cameraSystem.baseFov = graphics.fov;
    this.cameraSystem.customFov = !!graphics.customFov;
    this.cameraSystem.shakeScale = graphics.cameraShake;

    this.sound = new SoundEngine(audio, event.car, track);
    this.telemetryRecorder = new TelemetryRecorder();

    const bestValid = laps.find((l) => l.valid) ?? null;
    this.timing = new LapTimingSystem(track, bestValid);
    this.timing.onLapCompleted = (lap) => {
      lap.trackId = event.circuit.lapRecordId ?? event.circuit.id;
      lap.vehicleId = event.car.id;
      lap.id = `${event.id}-${lap.id}`;
      lap.samples = this.telemetryRecorder.snapshot();
      this.telemetryRecorder.reset();
      this.sessionLaps.push(lap);
      if (this.mode === 'race' || this.mode === 'multiplayer' || this.sessionConfig.timed ||
          this.playerPhysics.spec.frontDriveShare !== this.event.car.frontDriveShare) return;
      this.lapHistory.push(lap);
      this.lapHistory.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
      void storage.saveLap(lap);
    };

    this.timingState = {
      currentLap: 1,
      lapStarted: false,
      currentLapTimeMs: 0,
      sector1Ms: null,
      sector2Ms: null,
      sector3Ms: null,
      currentSector: 1,
      lapValid: true,
      invalidationReason: null,
      bestLap: bestValid,
      lastLap: null,
      liveDeltaMs: 0,
      completedLaps: [],
      offTrackWarningTimer: 0,
    };

    this.lastPerf = {
      fps: 60,
      frameTimeMs: 16.6,
      onePercentLowFps: 60,
      physicsTimeMs: 0,
      drawCalls: 0,
      triangles: 0,
      memoryMb: null,
      resolutionScale: graphics.resolutionScale,
    };

    this.input = new InputManager(controls, {
      onCameraCycle: () => this.cycleCamera(),
      onResetCar: () => this.resetCarToTrack(),
      onHudToggle: () => {
        this.hudVisible = !this.hudVisible;
      },
      onDevTelemetryToggle: () => {
        this.devTelemetryVisible = !this.devTelemetryVisible;
      },
      onPauseToggle: () => {
        if (!this.loading && this.mode !== 'menu') {
          this.setPaused(!this.paused);
        }
      },
    });

    this.applyGraphics(graphics);
    this.enterShowroom();

    window.addEventListener('resize', this.resize);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    canvas.addEventListener('webglcontextlost', this.suspendDrive);
    canvas.addEventListener('webglcontextrestored', this.resize);
  }

  private get carTyreWidths(): readonly [number, number] {
    return [0.30, 0.31];
  }

  public static async create(canvas: HTMLCanvasElement, step: LoadingStep, event: RaceEvent = DEFAULT_RACE_EVENT): Promise<Simulator> {
    await step('Loading the car model and saved settings');
    const assistsKey = 'assists:gt';
    const platform: HudPlatform = isPhoneViewport() ? 'phone' : 'desktop';
    const layoutKey = hudLayoutKey(platform);
    const [graphics, controls, assists, audio, setup, laps, savedSetups, carVisual, livery, views, hudPrefs, hudLayout] = await Promise.all([
      storage.getKV<GraphicsSettings>('graphics'),
      storage.getKV<ControlSettings>('controls'),
      storage.getKV<DriverAssists>(assistsKey),
      storage.getKV<AudioSettings>('audio'),
      storage.getKV<VehicleSetup>(vehicleStorageKey('activeSetup', event)),
      storage.getAllLaps(event.circuit.lapRecordId ?? event.circuit.id, event.car.id),
      storage.getKV<VehicleSetup[]>(vehicleStorageKey('savedSetups', event)),
      loadImportedCar(event.car, event.model),
      storage.getKV<Livery>(vehicleStorageKey('livery', event)),
      storage.getKV<SavedCameraProfiles>(vehicleStorageKey('cameraViewsV1', event)),
      storage.getKV<Partial<HudPreferences>>('hudPrefs'),
      storage.getKV<Partial<HudLayoutData>>(layoutKey),
    ]);

    await step('Preparing the car and circuit layout');
    const track = await event.circuit.createTrack();
    const baseline = event.defaultSetup;
    const initialSetup = !setup ? { ...baseline } : updateGtBaselineSuspension(setup, baseline, event.car);
    const sim = new Simulator(
      canvas,
      track,
      getInitialGraphicsSettings(graphics, isPhoneViewport()),
      getInitialControlSettings(controls),
      assists ? { carDamage: false, ...assists } : {
        carDamage: false,
        autoGears: true,
        abs: true,
        tractionControl: 2,
        steeringAssist: 0,
        brakeAssist: false,
        racingLine: true,
        pitLimiterAssist: false,
      },
      audio ?? {
        masterVolume: 0.8,
        engineVolume: 0.85,
        tyresVolume: 0.75,
        ambienceVolume: 0.65,
        muted: false,
      },
      initialSetup,
      laps,
      savedSetups ?? [],
      carVisual,
      event,
    );
    sim.livery = livery;
    sim.hudPreferences = resolveHudPreferences(hudPrefs);
    sim.hudLayout = resolveHudLayout(hudLayout);
    sim.cameraSystem.profiles = loadCameraProfiles(views, sim.cameraSystem.order);
    if (livery) {
      sim.previewLivery(livery);
      await sim.playerVisual.waitForLivery().catch(() => {});
    }
    return sim;
  }

  public setCallbacks(
    onUiUpdate: (snap: SimUiSnapshot) => void,
    onPauseChange: (paused: boolean) => void,
    onUiPadSignals?: (signals: UiPadSignals) => void
  ): void {
    this.uiListener = onUiUpdate;
    this.pauseListener = onPauseChange;
    this.uiPadListener = onUiPadSignals;
  }

  private animationFrame?: number;
  private readonly suspendDrive = () => {
    this.driveReport?.stop();
    this.input.releaseDrivingControls();
    if (this.mode !== 'menu' && !this.paused && !this.loading && !this.benchmarkActive && this.raceStartPhase !== 'finished') {
      this.setPaused(true);
    }
  };
  private readonly onVisibilityChange = () => {
    if (document.hidden) this.suspendDrive();
    else {
      this.pausedFrameReady = false;
      this.lastRafTime = performance.now();
      if (this.cameraPreview) this.cameraPreview.dirty = true;
    }
  };
  private readonly resize = () => {
    this.pausedFrameReady = false;
    this.renderer.resize();
    if (this.cameraPreview) this.cameraPreview.dirty = true;
  };

  public stopLoop(): void {
    this.driveReport?.stop();
    if (this.animationFrame !== undefined) cancelAnimationFrame(this.animationFrame);
    this.animationFrame = undefined;
  }

  public dispose(): void {
    this.disposed = true;
    this.stopLoop();
    ++this.workshopRequest;
    this.removeWorkshopCar();
    window.removeEventListener('resize', this.resize);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.renderer.renderer.domElement.removeEventListener('webglcontextlost', this.suspendDrive);
    this.renderer.renderer.domElement.removeEventListener('webglcontextrestored', this.resize);
    this.leaveMultiplayer();
    this.contactOverlay.dispose();
    this.input.dispose();
    this.sound.dispose();
    this.studioModels?.dispose();
    this.trackScene?.dispose();
    this.trackScene = undefined;
    this.particles.smoke.dispose();
    this.debris.dispose();
    this.sparks.dispose();
    this.exhaustCone.dispose();
    this.renderer.dispose();
    this.renderer.renderer.forceContextLoss();
  }

  public startLoop(): void {
    if (this.animationFrame !== undefined) return;
    this.lastRafTime = performance.now();
    let nextRenderTime = 0;
    let lastFpsLimit = 0;
    const tick = (now: number) => {
      this.animationFrame = requestAnimationFrame(tick);
      if (this.loading) {
        nextRenderTime = 0;
        return;
      }

      const fpsLimit = this.photoPose ? 30 : this.benchmarkActive ? 0 : this.graphicsSettings.fpsLimit;
      if (fpsLimit !== lastFpsLimit || nextRenderTime === 0) nextRenderTime = now;
      lastFpsLimit = fpsLimit;
      if (fpsLimit > 0) {
        const interval = 1000 / fpsLimit;
        const lateness = now + 1 - nextRenderTime;
        if (lateness < 0) return;
        // Carry the deadline across refreshes so a 60 FPS cap on a 144 Hz display does not lock to 48 FPS.
        nextRenderTime += (Math.floor(lateness / interval) + 1) * interval;
      }

      const rawDt = (now - this.lastRafTime) / 1000;
      this.lastRafTime = now;
      const dt = Number.isFinite(rawDt) ? clamp(rawDt, 0, .1) : 0;

      this.frame(dt, rawDt);
    };
    this.animationFrame = requestAnimationFrame(tick);
  }

  public enterShowroom(): void {
    this.driveReport?.stop();
    this.leaveMultiplayer();
    this.mode = 'menu';
    this.paused = false;
    this.clearAiCars();
    this.ghostVisual.root.visible = false;
    this.clearPitVisuals();
    this.renderer.setShowroomMode(true);
    this.playerVisual.root.visible = true;
    this.playerPhysics.reset(vec3(0, 0, 0), 0, 0);
    this.previewLivery(this.livery);
    this.playerVisual.updateFromTelemetry(this.playerPhysics.telemetry, 0.016);
    this.sound.update(this.playerPhysics.telemetry, 'chase', true);
  }

  public async prepareShowroom(step: LoadingStep, enter?: () => void): Promise<void> {
    this.loading = true;
    try {
      await step('Preparing the showroom');
      enter?.();
      this.renderer.updateShowroomCamera(0, this.playerVisual.root.position);
      await this.renderer.prepareShaders();
      await step('Drawing the showroom');
      await this.renderer.drawLoadingFrame();
    } finally {
      this.lastRafTime = performance.now();
      this.loading = false;
    }
  }

  public get isMultiplayer(): boolean {
    return this.mode === 'multiplayer';
  }

  public get isRaceSession(): boolean { return this.mode === 'race' || this.isMultiplayer; }

  private leaveMultiplayer(): void {
    this.room?.leave();
    this.room = null;
    for (const remote of this.remoteCars.values()) this.removeRemote(remote);
    this.remoteCars.clear();
  }

  private removeRemote(remote: RemoteCar): void {
    this.renderer.getTrackRoot().remove(remote.visual.root, remote.visual.contactShadow);
    remote.visual.contactShadow.geometry.dispose();
    this.tyreMarks.forget(remote.physics.telemetry);
  }

  private async prepareRemoteModels(room: MultiplayerClient): Promise<void> {
    const ids = new Set(room.state.players.filter(driver => driver.id !== room.state.self)
      .map(driver => driver.carId ?? this.event.car.id));
    await Promise.all([...ids].map(async id => {
      if (this.remoteModels.has(id)) return;
      if (id === this.event.car.id) {
        this.remoteModels.set(id, this.carVisual);
        return;
      }
      const event = eventFor(this.event.circuit.id, id);
      if (!event) throw new Error('A car in this room requires a newer game version.');
      this.remoteModels.set(id, await loadImportedCar(event.car, event.model));
    }));
  }

  private updateRemoteCars(): void {
    const room = this.room;
    if (!room) return;
    const now = performance.now();
    const liveServerTime = room.liveUpdates ? room.serverTimeAt(now) : undefined;
    const active = new Set<string>();
    for (const driver of room.state.players) {
      if (driver.id === room.state.self) continue;
      active.add(driver.id);
      let remote = this.remoteCars.get(driver.id);
      if (!remote) {
        const livery = AI_ROSTER[driver.slot % AI_ROSTER.length];
        const id = driver.carId ?? this.event.car.id;
        const event = eventFor(this.event.circuit.id, id);
        const model = this.remoteModels.get(id);
        if (!event || !model) continue;
        remote = new RemoteCar(driver, event, livery.color, livery.accent, model('opponent'));
        this.sound.identifyOpponent(remote.physics.telemetry, event.car);
        this.placeGridCar(remote.physics, driver.slot);
        this.remoteCars.set(driver.id, remote);
        this.renderer.getTrackRoot().add(remote.visual.root, remote.visual.contactShadow);
      }
      remote.update(driver, room.state.now, room.lastReply, now, this.track, liveServerTime);
    }
    for (const [id, remote] of this.remoteCars) {
      if (active.has(id)) continue;
      this.removeRemote(remote);
      this.remoteCars.delete(id);
    }
  }

  private resetOnCircuit(car: VehiclePhysics, position: Vec3, yaw: number, station: number, normal: Vec3,
    keepConsumables = false): void {
    const floor = this.track.modelSurface?.sample(position.x, position.z, position.y);
    car.reset(floor ? vec3(position.x, floor.height, position.z) : position, yaw, station,
      floor?.normal ?? normal, keepConsumables);
  }

  private placeGridCar(car: VehiclePhysics, slot: number): number {
    const distance = this.track.totalLength - 14 - slot * 8;
    const station = this.track.getInterpolatedAtS(distance);
    const lateral = getGridOffset(slot);
    this.resetOnCircuit(car, vec3(station.pos.x + station.right.x * lateral,
      station.pos.y + station.right.y * lateral, station.pos.z + station.right.z * lateral),
      Math.atan2(-station.tangent.x, -station.tangent.z), distance, station.normal);
    car.telemetry.trackOffset = lateral;
    return distance;
  }

  private async prepareCircuit(step: LoadingStep): Promise<BuiltTrackObjects> {
    if (this.trackScene) return this.trackScene;

    const { circuit } = this.event;
    const studio = circuit.studio;
    const mappedLandscape = !!circuit.landscape;
    // Keep authored trees and their saved edit indices on Studio tracks.
    const regionalGroves = !studio && !!circuit.landscape && !circuit.landscape.region;
    await step('Loading terrain and circuit textures');
    const planting = studio ? studio.project.forest : circuit.club?.forest;
    const [cover, landscape, forestAtlas] = await Promise.all([
      loadGroundCoverTexture(),
      mappedLandscape ? loadSpaLandscape(circuit.landscape, regionalGroves) : undefined,
      planting || mappedLandscape ? loadForestAtlas(circuit.landscape?.id, planting?.style) : undefined,
      this.renderer.prepareTrackAtmosphere(),
      loadSurfaces(),
      (circuit.landscape || circuit.club) && prepareVenueModels(circuit.landscape?.id ?? circuit.id),
      prepareDebrisBarrierModel(),
    ]);
    await step('Building the track and its scenery');
    const studioAssets = studio && await import('../studio/assets');
    const models = studio && studioAssets && (this.studioModels = new studioAssets.StudioModels(studio.assets));
    const studioProps = studio?.project.props ?? [];
    const sizes = models && studio ? new Map(await Promise.all(
      [...new Set(studioProps.map(prop => prop.assetId))].map(async id => [id, (await models.get(id, 100)).footprint] as const),
    )) : undefined;
    const scene = buildSpaScene(this.track, cover, landscape, circuit.club, studio && {
      name: circuit.name.toUpperCase(), finish: studio.project.finish, venueScenery: studio.project.venueScenery, grass: studio.project.grass,
      forest: studio.project.forest, props: studioProps, sizes,
      assetName: id => studioAssets!.describeAsset(id, studio.assets).name,
      lines: studio.project.lines,
    }, forestAtlas, this.renderer.foliageLight);
    let updateSectors;
    try {
      if (models && studioAssets && studio) {
        const props = studioProps.filter(prop => !scene.scenery.blocked.has(`prop:${prop.id}`));
        await studioAssets.addStudioScenery(scene.tracksideGroup, props, models,
          prop => propGroundHeight(this.track, scene.terrainHeight, prop.x, prop.z), (x,z)=>propGroundHeight(this.track,scene.terrainHeight,x,z));
        batchTrackside(scene.tracksideGroup);
      }
      updateSectors = await prepareSectorDetail(scene.root);
      if (this.disposed) throw new Error('Circuit unloaded during preparation');
    } catch (error) {
      scene.dispose();
      throw error;
    }
    const updateFoliage = scene.updateFoliageView;
    scene.updateFoliageView = (camera, time, detail, compact, grassDetail, skipStaticShadows) => {
      updateFoliage(camera, time, detail, compact, grassDetail, skipStaticShadows ?? this.renderer.usesBakedStaticShadows);
      updateSectors(camera, detail < 2);
      scene.contacts.update(this.renderer.getTrackRoot(), camera.position,
        this.graphicsSettings.preset === 'low' || this.graphicsSettings.preset === 'medium');
    };
    this.woodlandNodes = [];
    scene.root.traverse(node => {
      if (node.name === 'Layered woodland' || node.name === 'Circuit woodland' || node.name === 'Forest shells' || node.name === 'Forest edge trees') {
        this.woodlandNodes.push(node);
      }
    });
    this.syncSceneVisibility(scene);
    scene.racingLineMesh.visible = this.assists.racingLine;
    this.renderer.getTrackRoot().add(scene.root, scene.lighting.group);
    // Circuit transforms are fixed during a session. Grass, racing lines and
    // pit signals animate their buffers and materials. Cars live outside this group.
    scene.root.updateWorldMatrix(true, true);
    scene.root.traverse(object => {
      object.matrixAutoUpdate = false;
      object.matrixWorldAutoUpdate = false;
    });
    // Three still recurses into every child of a frozen group. The circuit
    // above is immutable. Moving cars, crew and lights are sibling groups.
    scene.root.updateMatrixWorld = () => {};
    this.trackScene = scene;
    return scene;
  }

  public async startSession(config: SessionConfig, step: LoadingStep, room?: MultiplayerClient): Promise<void> {
    if (room) {
      const { circuitId, players, self } = room.state;
      const carId = players.find(driver => driver.id === self)?.carId;
      if ((circuitId && circuitId !== this.event.circuit.id) || (carId && carId !== this.event.car.id)) {
        throw new Error('The circuit or car does not match this room.');
      }
    }
    void this.sound.resume();
    this.loading = true;
    try {
      const trackScene = await this.prepareCircuit(step);
      await step(config.mode === 'race' || room ? 'Preparing the starting grid' : 'Preparing the cars and session');
      this.leaveMultiplayer();
      this.room = room ?? null;
      this.setPaused(false);
      this.setupSession(room ? { ...config, timeOfDay: room.state.timeOfDay ?? 'daylight' } : config);
      if (room) {
        await this.prepareRemoteModels(room);
        this.updateRemoteCars();
      }
      this.sound.prepareOpponents(this.aiCars.length + this.remoteCars.size);
      const sunShadows = this.graphicsSettings.shadowQuality > 0;
      for (const ai of this.aiCars) ai.visual.updateFromTelemetry(ai.physics.telemetry, 0, this.boundVisualGroundQuery, sunShadows);
      for (const remote of this.remoteCars.values()) {
        remote.visual.updateFromTelemetry(remote.physics.telemetry, 0, this.boundVisualGroundQuery, sunShadows);
      }
      const player = this.playerPhysics.telemetry;
      this.playerVisual.updateFromTelemetry(player, 0, this.boundVisualGroundQuery, sunShadows || this.graphicsSettings.preset === 'medium');

      await step('Compiling track and car shaders');
      const ghost = config.mode === 'timetrial' ? this.lapHistory.find(lap => lap.valid)?.ghost?.[0] : undefined;
      this.positionTrackCamera(ghost ? ghost.s - 30 : player.trackS + 160);
      await this.renderer.prepareShaders();
      await step('Loading the first track views');
      if (ghost) {
        this.ghostVisual.root.position.fromArray(ghost.pos);
        this.ghostVisual.root.quaternion.fromArray(ghost.quat);
        this.ghostVisual.root.visible = true;
      }
      try {
        await this.renderer.drawLoadingFrame();
      } finally {
        this.ghostVisual.root.visible = false;
      }
      this.cameraSystem.update(this.renderer.camera, player, this.track, 0);
      trackScene.updateRacingLine(player.trackS, player.speedMs, player.longG, 0, player);
      this.renderer.updateSunShadowTarget(player.position);
      trackScene.updateFoliageView(this.renderer.camera, performance.now() * 0.001, this.graphicsSettings.tracksideDetail, isPhoneViewport(), resolveGrassQuality(this.graphicsSettings));
      await this.renderer.drawLoadingFrame();
      if (room) {
        await step('Waiting for all drivers to finish loading');
        await room.readyForStart();
      }
    } finally {
      this.lastRafTime = performance.now();
      this.loading = false;
    }
  }

  private setupSession(config: SessionConfig): void {
    this.driveReport?.stop();
    this.input.releaseDrivingControls();
    this.sound.reset();
    this.sound.startEngine();
    this.debris.reset();
    this.particles.reset();
    this.sparks.reset();
    this.tyreMarks.reset();
    this.track.evolution.reset(this.event.circuit.studio?.project.finish);
    this.sessionConfig = { ...config };
    this.mode = config.mode;
    this.paused = false;
    this.physicsAccumulator = 0;
    this.clearAiCars();
    this.renderer.setShowroomMode(false);
    const time = config.timeOfDay ?? 'daylight';
    this.renderer.setTrackWetness(config.wetness, time);
    if (time !== 'night') this.trackScene?.bakedLighting.rebake(this.renderer.sunDirection);
    this.trackScene?.lighting.setNight(time === 'night', true);
    this.trackScene?.setWetness(config.wetness, this.reflectiveAsphalt);
    this.ghostVisual.root.visible = false;
    this.telemetryRecorder.reset();
    this.sessionLaps = [];
    const roomSlot = this.room?.state.players.find(driver => driver.id === this.room?.state.self)?.slot;
    const team = clamp(roomSlot ?? config.team ?? DEFAULT_TEAM, 0, TEAMS.length - 1);
    this.pitPilot = new PitPilot();
    this.rolloverSeconds = 0;
    this.playerPit = new PitStop(team);
    this.playerSteward = new RaceSteward();
    this.clearPitVisuals();
    this.pitLift = 0;
    this.radioDirector.resetSession();
    this.radioDirector.setSpeaker(config.radioSpeaker ?? 'Race Engineer');
    this.radioDirector.setOptions({
      voiceEnabled: Boolean(config.voiceRadio),
      audioEnabled: config.radioSfx ?? Boolean(config.programme),
    });
    this.radioMessage = '';
    this.radioMeta = undefined;
    this.tyreWarningIssued = this.fuelWarningIssued = this.lastLapRadioIssued = false;
    this.playerFinishedAt = undefined;
    this.playerDisqualified = false;
    this.playerRetired = false;
    this.checkeredAt = undefined;
    this.playerVisual.root.visible = true;
    this.timing.enforceTrackLimits = config.mode !== 'race' && config.mode !== 'multiplayer';
    const stock = this.event.car.frontDriveShare;
    const layout = config.mode === 'practice' && !config.programme && !config.timed
      ? config.practiceDrive : undefined;
    this.playerPhysics.spec.frontDriveShare = layout === 'awd' ? 0.4 : layout === 'fwd' ? 1 : stock;
    const useHistory = this.timing.enforceTrackLimits && !config.timed && this.playerPhysics.spec.frontDriveShare === stock;
    this.timing.setBestLap(useHistory ? this.lapHistory.find(lap => lap.valid) ?? null : null);

    this.playerPhysics.applySetup(this.activeSetup, true);
    const startCompound = config.wetness >= 0.6 ? 'wet' : config.wetness >= 0.22 ? 'inter' : this.activeSetup.tyreCompound;
    if (this.isRaceSession || config.timed) {
      this.playerPhysics.setup.tyreCompound = this.isRaceSession ? config.tyrePlan?.start ?? startCompound : startCompound;
      if (this.isRaceSession) this.playerPhysics.setup.fuelLoadKg = Math.min(110,
        Math.max(this.activeSetup.fuelLoadKg, 4 + config.raceLaps * 2.35));
    }
    this.playerStint = this.mode === 'race' ? new StintPlan(config.raceLaps, team * 2 + 1, this.playerPhysics.setup.fuelLoadKg) : undefined;
    if (config.development) this.playerPhysics.setup.frontWingAngle += config.development * 0.65;
    this.playerPhysics.assists = { ...this.assists };
    this.playerVisual.setCompoundColor(this.playerPhysics.setup.tyreCompound);
    this.refreshPlayerLivery(this.livery, config.mode === 'race' || config.timed ? team : undefined);
    this.playerSteward.recordCompound(this.playerPhysics.setup.tyreCompound);

    this.playerRaceLap = 1;
    this.playerCrossedStart = false;
    this.secondsSinceLightsOut = undefined;
    this.sessionStartedAt = this.playerPhysics.telemetry.time;
    if (config.mode === 'race' || config.timed) {
      const grid = buildGrid(clamp(config.aiCount, 1, 19), team, config.startingGrid);
      const playerId = team * 2 + 1;
      // Place AI cars ahead on grid, player at P(gridTotal)
      for (const [slot, roster] of grid.entries()) {
        if (roster.id === playerId) continue;
        const tyreCompound = config.wetness >= 0.22 ? startCompound : slot % 3 === 0 ? 'medium' : 'soft';
        const aiPhys = new VehiclePhysics(
          { ...this.playerPhysics.setup, tyreCompound },
          {
            ...this.assists,
            autoGears: true,
            abs: true,
            tractionControl: 2,
            steeringAssist: 0,
            brakeAssist: false,
            racingLine: false,
            pitLimiterAssist: true,
          },
          this.event.car,
        );
        aiPhys.collisionShape = this.playerPhysics.collisionShape;
        this.sound.identifyOpponent(aiPhys.telemetry, this.event.car);
        const sDist = config.timed ? this.placeFlyingCar(aiPhys, slot + 1) : this.placeGridCar(aiPhys, slot);

        let aiVis = this.opponentVisuals.get(roster.id);
        if (!aiVis) {
          aiVis = new DetailedVehicleVisual({ importedCar: this.carVisual('opponent'), tyreWidths: this.carTyreWidths });
          aiVis.setLivery(null, roster);
          this.opponentVisuals.set(roster.id, aiVis);
        }
        aiVis.setCompoundColor(tyreCompound);
        this.renderer.getTrackRoot().add(aiVis.root, aiVis.contactShadow);

        const steward = new RaceSteward();
        steward.recordCompound(tyreCompound);
        const clock = new LapProgress(this.track);
        clock.reset(sDist, this.sessionStartedAt * 1000, true);
        this.aiCars.push({
          previousPosition: new THREE.Vector3().copy(aiPhys.position),
          previousOrientation: new THREE.Quaternion().copy(aiPhys.orientation),
          renderTelemetry: { ...aiPhys.telemetry },
          renderPosition: new THREE.Vector3(),
          renderOrientation: new THREE.Quaternion(),
          physics: aiPhys,
          visual: aiVis,
          driver: new AiDriver({ name: roster.name, skill: config.aiDifficulty }, config.timed ? undefined : slot),
          strategy: new StintPlan(config.raceLaps, roster.id, aiPhys.powertrain.fuelKg),
          lap: 1,
          clock,
          progress: sDist - this.track.totalLength,
          stuckFor: 0,
          id: roster.id,
          pit: new PitStop(roster.team),
          steward,
        });
      }

      const pSlot = Math.max(0, grid.findIndex(driver => driver.id === playerId));
      if (config.timed) {
        const start = this.placeFlyingCar(this.playerPhysics, 0);
        this.timing.reset(start, this.playerPhysics.telemetry.time, true);
        this.raceStartPhase = 'idle';
      } else {
        this.startRaceLights(this.placeGridCar(this.playerPhysics, pSlot));
      }
    } else if (config.mode === 'multiplayer') {
      this.startRaceLights(this.placeGridCar(this.playerPhysics, roomSlot ?? 0));
    } else {
      // Free Practice or Time Trial: rolling start or clean grid launch near S/F
      const pitTest = config.studioPitTest && this.track.pitLane.boxes;
      const length = this.track.totalLength;
      const startS = pitTest ? (length + this.track.pitLane.entryS - 85) % length :
        length - (config.mode === 'timetrial' ? 140 : 14);
      const gs = this.track.getSampleAtS(startS);
      const yaw = Math.atan2(-gs.tangent.x, -gs.tangent.z);
      this.resetOnCircuit(this.playerPhysics, gs.pos, yaw, startS, gs.normal);
      // Give rolling start velocity in Time Trial so flying lap begins cleanly
      if (config.mode === 'timetrial') {
        const launchSpeed = 40;
        this.playerPhysics.velocity.x = gs.tangent.x * launchSpeed;
        this.playerPhysics.velocity.y = gs.tangent.y * launchSpeed;
        this.playerPhysics.velocity.z = gs.tangent.z * launchSpeed;
        this.playerPhysics.powertrain.gear = 4;
        const frontOmega = launchSpeed / this.event.car.tyreRadiusFrontM;
        const rearOmega = launchSpeed / this.event.car.tyreRadiusRearM;
        this.playerPhysics.wheelOmega = [frontOmega, frontOmega, rearOmega, rearOmega];
      }
      this.timing.reset(startS, this.playerPhysics.telemetry.time, true);
      this.raceStartPhase = 'idle';
      if (pitTest) this.requestPitStop(this.playerPhysics.setup.tyreCompound === 'hard' ? 'medium' : 'hard');
    }

    this.cameraSystem.setMode(this.cameraSystem.defaultMode);
    this.cameraSystem.lookDirection = 'center';
    this.replay.reset();
    this.playerPoseReady = false;
  }

  private startRaceLights(s: number): void {
    this.timing.reset(s, this.playerPhysics.telemetry.time, true);
    this.raceStartPhase = 'lights';
    this.lightsTimer = 0;
    this.lightsLit = 0;
  }

  private advanceStartingLights(room: MultiplayerClient | null): void {
    const duration = 4.6;
    this.lightsTimer = room ? duration + (performance.now() - room.startTime) / 1000 : this.lightsTimer + PHYSICS_DT;
    if (this.lightsTimer >= duration) {
      this.raceStartPhase = 'racing';
      this.secondsSinceLightsOut = 0;
      this.sessionStartedAt = this.playerPhysics.telemetry.time;
      this.radioEvent('start', { pos: this.computeStandings().find(s => s.isPlayer)?.position ?? 1 }, { force: true });
    }
    const lit = this.lightsTimer < 0 || this.raceStartPhase === 'racing' ? 0 : Math.min(5, 1 + Math.floor(this.lightsTimer / 0.75));
    this.lightsLit = lit;
  }

  private placeFlyingCar(car: VehiclePhysics, slot: number): number {
    const length = this.track.totalLength;
    const distance = length - Math.min(90 + 24 * slot, length * (0.15 + slot * 0.04));
    const station = this.track.getSampleAtS(distance);
    const speed = clamp(station.targetSpeedMs * 0.68, 15, 43);
    this.resetOnCircuit(car, station.pos, Math.atan2(-station.tangent.x, -station.tangent.z), distance, station.normal);
    car.velocity.x = station.tangent.x * speed;
    car.velocity.y = station.tangent.y * speed;
    car.velocity.z = station.tangent.z * speed;
    car.powertrain.gear = speed > 32 ? 4 : 2;
    car.wheelOmega = [
      speed / car.spec.tyreRadiusFrontM, speed / car.spec.tyreRadiusFrontM,
      speed / car.spec.tyreRadiusRearM, speed / car.spec.tyreRadiusRearM,
    ];
    return distance;
  }

  private baselineLapMs(skill: number): number {
    let sec = 0;
    const samples = this.track.samples;
    for (let i = 1; i < samples.length; i++) {
      sec += Math.max(0.5, samples[i].s - samples[i - 1].s) / Math.max(15, samples[i].targetSpeedMs);
    }
    const gtScale = 1.15;
    const wetScale = 1 + this.sessionConfig.wetness * 0.16;
    return (sec * 1000 * gtScale * wetScale) / clamp(skill, 0.72, 1.08);
  }

  public getEventResults(endTimed = false): EventResult[] | undefined {
    const playerId = this.playerPit.team * 2 + 1;
    if (this.sessionConfig.timed && (endTimed || this.raceStartPhase === 'finished')) {
      return [
        { driverId: playerId, timeMs: this.timingState.completedLaps.filter(lap => lap.valid)
          .reduce<number | undefined>((best, lap) => Math.min(best ?? Infinity, lap.lapTimeMs), undefined) },
        ...this.aiCars.map(ai => ({
          driverId: ai.id,
          timeMs: ai.bestLapMs ?? (endTimed ? this.baselineLapMs(ai.driver.profile.skill) * (0.996 + ((ai.id * 7) % 11) * 0.0012) : undefined),
        })),
      ].sort((a, b) => (a.timeMs ?? Infinity) - (b.timeMs ?? Infinity));
    }
    if (this.mode !== 'race' || !this.resultsReady()) return undefined;
    return this.computeStandings().map(entry => ({
      driverId: entry.driverId!, timeMs: entry.finishedAt === undefined || entry.notClassified ? undefined :
        entry.finishedAt - this.sessionStartedAt * 1000, disqualified: entry.disqualified,
    }));
  }

  private resultsReady(): boolean {
    if (this.raceStartPhase !== 'finished') return false;
    if (this.sessionConfig.timed) return true;
    return this.mode === 'race' && this.playerFinishedAt !== undefined &&
      (this.aiCars.every(ai => ai.finishedAt !== undefined) || (this.checkeredAt !== undefined &&
        this.playerPhysics.telemetry.time * 1000 - this.checkeredAt > 125_000));
  }

  public retireFromProgrammeRace(): void {
    if (this.mode !== 'race' || !this.sessionConfig.programme || this.raceStartPhase !== 'racing') return;
    const nowMs = this.playerPhysics.telemetry.time * 1000;
    const totalRaceM = this.sessionConfig.raceLaps * this.track.totalLength;
    this.playerRetired = true;
    this.playerPit.phase = 'idle';
    this.playerPit.station = undefined;
    this.playerFinishedAt = nowMs;
    this.raceStartPhase = 'finished';
    this.playerVisual.root.visible = this.playerVisual.contactShadow.visible = false;
    for (const ai of this.aiCars) {
      if (ai.finishedAt !== undefined) continue;
      const remainingM = Math.max(0, totalRaceM - ai.progress);
      const lapMs = this.baselineLapMs(ai.driver.profile.skill);
      ai.lap = this.sessionConfig.raceLaps + 1;
      ai.finishedAt = nowMs + (remainingM / this.track.totalLength) * lapMs;
      ai.progress = totalRaceM;
    }
    this.checkeredAt ??= nowMs;
    this.radio('Car retired. Final classification simulated.');
    this.setPaused(false);
  }

  public resetPlayerToTrack(manual = false): void {
    const s = this.playerPit.raceStation(this.track, this.playerPhysics.telemetry.trackS);
    const pitActive = this.playerPit.station !== undefined ||
      ['approach', 'service', 'exit'].includes(this.playerPit.phase);
    if (pitActive && manual) {
      if (!this.track.usesModelSurface || this.playerPit.phase === 'service') return;
      const t = this.playerPhysics.telemetry;
      if (this.track.queryGround(t.position.x, t.position.z, t.trackS, undefined,
          t.position.y - this.playerPhysics.restCgHeight).surface === 'pitlane' &&
          t.wheels.some(wheel => wheel.grounded)) return;
    }
    if (pitActive) {
      this.playerPit.phase = 'idle';
      this.playerPit.station = undefined;
    }
    this.pitPilot.active = false;
    // Recover at the same race station, including across the pit timing line.
    const gs = this.track.getInterpolatedAtS(s);
    const yaw = Math.atan2(-gs.tangent.x, -gs.tangent.z);
    this.input.releaseDrivingControls();
    this.resetOnCircuit(this.playerPhysics, gs.pos, yaw, s, gs.normal, this.mode === 'race' || this.mode === 'multiplayer');
    if (this.timing.progress.started) this.timing.invalidate(manual ? 'Car reset' : 'Rollover recovery');
    this.rolloverSeconds = 0;
    this.sound.reset();
    this.replay.reset();
    this.playerPoseReady = false;
    this.cameraSystem.setMode(this.cameraSystem.mode);
  }

  public requestPitStop(compound: TyreCompoundId): void {
    if (this.event.circuit.studio && !this.track.pitLane.boxes) return;
    if ((this.mode !== 'race' && this.mode !== 'practice' && this.mode !== 'qualifying' && this.mode !== 'multiplayer') || this.raceStartPhase === 'finished' || this.paused) return;
    if (!['idle', 'requested'].includes(this.playerPit.phase)) return;
    if (this.playerPit.phase === 'requested' && this.playerPit.compound === compound) return;
    this.playerPit.request(compound);
    this.radio('Box, box.', 'radio-box');
  }

  private radio(message: string, cue?: PitRadio, category: RadioCategory = 'pit-call', priority: RadioPriority = 'high'): void {
    const active = this.radioDirector.trigger(category, this.playerPhysics.telemetry.time, undefined, {
      force: true,
      exactText: message,
      priority,
      durationSec: 7,
    });
    this.radioMessage = active?.text ?? message;
    this.radioUntil = active?.untilSec ?? (this.playerPhysics.telemetry.time + 7);
    this.radioMeta = active ? { speaker: active.speaker, priority: active.priority, category: active.category } : undefined;
    if (cue) this.sound.radioCue(cue);
  }

  private radioEvent(category: RadioCategory, vars?: RadioTemplateVars, opts?: { force?: boolean; priority?: RadioPriority }): void {
    const active = this.radioDirector.trigger(category, this.playerPhysics.telemetry.time, vars, opts);
    if (!active) return;
    this.radioMessage = active.text;
    this.radioUntil = active.untilSec;
    this.radioMeta = { speaker: active.speaker, priority: active.priority, category: active.category };
  }

  private applyPitResult(car: VehiclePhysics, visual: DetailedVehicleVisual, pit: PitStop, steward: RaceSteward): void {
    visual.setCompoundColor(car.setup.tyreCompound);
    steward.recordCompound(car.setup.tyreCompound);
    steward.serve(pit.servedSeconds);
    if (car === this.playerPhysics) {
      this.tyreWarningIssued = false;
    }
  }

  public setPaused(p: boolean): void {
    this.pausedFrameReady = false;
    if (p) this.driveReport?.stop();
    if (this.paused !== p) {
      this.input.releaseDrivingControls();
    }
    if (!p) {
      this.endPhotoMode();
      this.endCameraPreview(false);
    }
    this.paused = p;
    this.pauseListener?.(p);
  }

  public startDriveReport(): void {
    if (!this.paused || this.isMultiplayer || this.mode === 'menu') return;
    this.driveReport = new DriveReport({
      build: import.meta.env.LIMITLINE_BUILD, physics: import.meta.env.LIMITLINE_PHYSICS,
      physicsHz: 1 / PHYSICS_DT, circuit: this.event.circuit.id, car: this.event.car.id,
      mode: this.mode, aiCount: this.aiCars.length, wetness: this.sessionConfig.wetness,
      camera: this.cameraSystem.mode, views: this.cameraSystem.profiles, phone: isPhoneViewport(),
      graphics: { ...this.graphicsSettings }, assists: { ...this.assists }, setup: { ...this.playerPhysics.setup },
      viewport: [window.innerWidth, window.innerHeight], pixelRatio: window.devicePixelRatio,
    }, this.renderer);
    this.skipResumeFrame = true;
    this.setPaused(false);
  }

  public beginCameraPreview(): CameraSystem | undefined {
    if (!this.paused || this.isMultiplayer || !this.trackScene || this.photoPose || this.cameraPreview) return;
    const system = this.cameraSystem.createPreview();
    this.cameraPreview = { system, dirty: true, time: performance.now() * 0.001, originalFov: this.renderer.camera.fov };
    return system;
  }

  public refreshCameraPreview(mode: CameraMode): void {
    if (!this.cameraPreview) return;
    this.cameraPreview.system.setMode(mode);
    this.cameraPreview.dirty = true;
  }

  public endCameraPreview(apply: boolean): void {
    if (!this.cameraPreview) return;
    const { system, originalFov } = this.cameraPreview;
    this.cameraPreview = undefined;
    this.pausedFrameReady = false;
    if (apply) {
      this.cameraSystem.profiles = readProfiles(system.profiles, this.cameraSystem.order);
      this.cameraSystem.setMode(system.mode);
      void storage.setKV(vehicleStorageKey('cameraViewsV1', this.event), { ...this.cameraSystem.profiles, chaseRevision: 1 });
    } else {
      // The live system eases from the current lens, so discard the preview lens first.
      this.renderer.camera.fov = originalFov;
      this.renderer.camera.updateProjectionMatrix();
    }
  }

  private readonly replay = new Replay();
  private video?: { cars: ReturnType<typeof replayCar>[]; hidden: THREE.Object3D[]; exporting: boolean };

  public get replayDuration() { return this.replay.duration; }

  public beginVideoMode() {
    if (!this.beginPhotoMode()) return false;
    const cars = [replayCar(this.playerPhysics.telemetry), ...this.aiCars.map(ai => replayCar(ai.physics.telemetry))];
    const hidden = [this.debris.root, this.particles.mesh, this.sparks.mesh, this.exhaustCone.group, this.tyreMarks.mesh,
      ...Array.from(this.pitCrews.values(), crew => crew.root)].filter(item => item.visible);
    for (const item of hidden) item.visible = false;
    this.video = { cars, hidden, exporting: false };
    return true;
  }

  public setVideoSize(width: number, height: number) {
    this.renderer.setVideoPreview(width, height);
  }

  public showVideoFrame(time: number, settings: PhotoSettings) {
    const video = this.video;
    const scene = this.trackScene;
    if (!video || !scene || !this.photoPose) return;
    for (let i = 0; i < video.cars.length; i++) {
      const car = video.cars[i];
      this.replay.sample(time, i, car);
      if (i === 0) this.playerVisual.updateFromTelemetry(car, 0, this.boundVisualGroundQuery, video.exporting || this.graphicsSettings.shadowQuality > 0, false, car.spin);
    }
    const player = video.cars[0];
    this.renderPlayerPosition.copy(player.position);
    this.renderPlayerOrientation.copy(player.orientation);
    this.photoPose.settings = settings;
    this.updatePhotoCamera(player);
    this.opponentView.begin(this.renderer.camera);
    for (let i = 1; i < video.cars.length; i++) {
      this.opponentView.consider(this.aiCars[i - 1].visual, video.cars[i].position);
    }
    for (let i = 1; i < video.cars.length; i++) {
      const car = video.cars[i];
      this.opponentView.update(this.aiCars[i - 1].visual, car, 0, this.boundVisualGroundQuery,
        video.exporting || this.graphicsSettings.shadowQuality > 0, car.spin);
    }
    this.renderer.setVideoTime(time);
    this.renderer.updateSunShadowTarget(player.position);
    scene.lighting.update(this.renderPlayerPosition, this.renderPlayerOrientation);
    scene.updateFoliageView(this.renderer.camera, time, 2);
    if (!video.exporting) this.renderer.render(0, 0);
  }

  public async exportVideo(width: number, height: number, fps: number, frames: number, samples: number,
    prepare: (index: number) => void, progress: (done: number) => void, signal: AbortSignal) {
    const video = this.video;
    const scene = this.trackScene;
    if (!video || !scene || video.exporting) throw new Error('Open Video Mode to export.');
    const { encodeVideo } = await import('../video/encode');
    signal.throwIfAborted();
    video.exporting = true;
    try {
      scene.setWetness(this.sessionConfig.wetness, true);
      return await this.renderer.exportVideo(width, height, samples, (canvas, render) =>
        encodeVideo(canvas, fps, frames, index => {
          prepare(index);
          render();
        }, progress, signal));
    } finally {
      scene.setWetness(this.sessionConfig.wetness, this.reflectiveAsphalt);
      video.exporting = false;
    }
  }

  public beginPhotoMode(): boolean {
    if (!this.paused || this.isMultiplayer || !this.trackScene || this.photoPose || this.cameraPreview) return false;
    this.photoPose = {
      settings: { ...DEFAULT_PHOTO },
      timeSec: performance.now() * 0.001, ghostVisible: this.ghostVisual.root.visible,
    };
    this.trackScene.racingLineMesh.visible = false;
    this.trackScene.tracksideGroup.visible = true;
    this.ghostVisual.root.visible = false;
    this.renderer.setPhotoPreview(true);
    return true;
  }

  public endPhotoMode(): void {
    if (!this.photoPose) return;
    if (this.video) {
      for (const item of this.video.hidden) item.visible = true;
      this.video = undefined;
      this.renderer.setVideoPreview();
      const shadows = this.graphicsSettings.shadowQuality > 0;
      this.playerVisual.updateFromTelemetry(this.playerPhysics.telemetry, 0, this.boundVisualGroundQuery, shadows);
      for (const ai of this.aiCars) ai.visual.updateFromTelemetry(ai.physics.telemetry, 0, this.boundVisualGroundQuery, shadows);
    }
    this.ghostVisual.root.visible = this.photoPose.ghostVisible;
    this.photoPose = undefined;
    this.pausedFrameReady = false;
    this.renderer.setPhotoEffects();
    this.renderer.setPhotoPreview(false);
    this.cameraSystem.setMode(this.cameraSystem.mode);
    if (this.trackScene) {
      this.trackScene.racingLineMesh.visible = this.assists.racingLine;
      this.syncSceneVisibility(this.trackScene);
    }
  }

  public setPhotoSettings(settings: PhotoSettings): void {
    if (this.photoPose) this.photoPose.settings = { ...settings };
  }

  private updatePhotoCamera(subject = this.playerPhysics.telemetry): void {
    const pose = this.photoPose?.settings;
    if (!pose) return;
    const { camera } = this.renderer;
    this.photoForward.set(0, 0, -1).applyQuaternion(this.renderPlayerOrientation);
    const azimuth = Math.atan2(this.photoForward.x, this.photoForward.z) + THREE.MathUtils.degToRad(pose.angle);
    const elevation = THREE.MathUtils.degToRad(pose.elevation);
    const radius = pose.distance * Math.cos(elevation);
    this.photoTarget.copy(this.renderPlayerPosition);
    this.photoTarget.y += 0.34;
    camera.position.set(radius * Math.sin(azimuth), pose.distance * Math.sin(elevation), radius * Math.cos(azimuth));
    camera.position.add(this.photoTarget);
    const { x, z } = camera.position;
    const surface = this.track.queryVisualGround(x, z, subject.trackS);
    camera.position.y = Math.max(camera.position.y, surface.groundY + 0.35, (this.trackScene?.terrainHeight(x, z) ?? -Infinity) + 0.35);
    // Fit the lens to the short side on portrait screens and leave room for the tools below the car.
    const portraitScale = Math.min(1, camera.aspect);
    const lens = Math.tan(THREE.MathUtils.degToRad(pose.fov * 0.5)) / portraitScale;
    const fov = portraitScale === 1 ? pose.fov : THREE.MathUtils.radToDeg(2 * Math.atan(lens));
    const aimOffset = pose.framing * pose.distance * lens * camera.aspect * portraitScale;
    this.photoTarget.x += aimOffset * Math.cos(azimuth);
    this.photoTarget.z -= aimOffset * Math.sin(azimuth);
    this.photoTarget.y -= pose.distance * lens * (1 - portraitScale) * 0.28;
    if (camera.fov !== fov || camera.near !== 0.15) {
      camera.fov = fov;
      camera.near = 0.15;
      camera.updateProjectionMatrix();
    }
    camera.up.set(0, 1, 0);
    camera.lookAt(this.photoTarget);
    camera.rotateZ(THREE.MathUtils.degToRad(pose.roll));
    const carDistance = camera.position.distanceTo(this.renderPlayerPosition);
    const distance = pose.focusMode === 'tracking' ? carDistance : pose.focusMode === 'manual' ? pose.focusDistance : camera.far;
    const strength = Math.min(1, Math.max(0, (22 / pose.aperture - 1) / 9));
    const { x: vx, y: vy, z: vz } = subject.velocity;
    this.photoVelocity.set(vx, vy, vz).applyQuaternion(this.photoRotation.copy(camera.quaternion).invert());
    this.renderer.setPhotoEffects({ settings: pose, distance, strength, carDistance, velocity: this.photoVelocity });
  }

  public capturePhoto(): Promise<Blob> {
    const scene = this.trackScene;
    const pose = this.photoPose;
    if (!scene || !pose || !this.paused || this.isMultiplayer) return Promise.reject(new Error('Open Photo Mode to capture a shot.'));
    const player = this.playerPhysics.telemetry;
    const capture = this.renderer.capturePhoto(pose.settings, () => {
      this.updatePhotoCamera();
      this.renderer.updateSunShadowTarget(player.position);
      scene.tracksideGroup.visible = true;
      scene.setWetness(this.sessionConfig.wetness, true);
      scene.updateFoliageView(this.renderer.camera, pose.timeSec, 2);
    });
    scene.setWetness(this.sessionConfig.wetness, this.reflectiveAsphalt);
    scene.updateFoliageView(this.renderer.camera, pose.timeSec, 2, isPhoneViewport());
    return capture;
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraSystem.setMode(mode);
  }

  public cycleCamera(): void {
    if (!this.loading && !this.paused && this.mode !== 'menu') this.cameraSystem.cycleMode();
  }

  public resetCarToTrack(): void {
    if (!this.loading && this.mode !== 'menu' && !this.paused && this.raceStartPhase !== 'lights') this.resetPlayerToTrack(true);
  }

  public getCameraOrder(): CameraMode[] {
    return this.cameraSystem.order;
  }

  private syncSceneVisibility(scene: BuiltTrackObjects): void {
    scene.tracksideGroup.visible = resolveVenueDetailsEnabled(this.graphicsSettings);
    const showTrees = resolveTreesEnabled(this.graphicsSettings);
    for (const node of this.woodlandNodes) node.visible = showTrees;
  }

  private get reflectiveAsphalt(): boolean {
    return resolveWetReflectionsEnabled(this.graphicsSettings) &&
      Boolean(this.graphicsSettings.cinematicLighting || this.graphicsSettings.reflectionQuality > 0);
  }

  public applyGraphics(settings: GraphicsSettings): void {
    this.pausedFrameReady = false;
    this.graphicsSettings = { ...settings };
    this.renderer.applyGraphicsSettings(settings);
    this.cameraSystem.baseFov = settings.fov;
    this.cameraSystem.customFov = !!settings.customFov;
    this.cameraSystem.shakeScale = settings.cameraShake;
    if (this.trackScene) {
      this.syncSceneVisibility(this.trackScene);
      this.trackScene.setWetness(this.sessionConfig.wetness, this.reflectiveAsphalt);
    }
    void storage.setKV('graphics', settings);
  }

  public applyControls(settings: ControlSettings): void {
    this.controlSettings = { ...settings, bindings: { ...settings.bindings } };
    this.input.setSettings(this.controlSettings);
    void storage.setKV('controls', this.controlSettings);
  }

  public setCarDamage(enabled: boolean): void {
    this.applyAssists({ ...this.assists, carDamage: enabled });
  }

  public applyAssists(assists: DriverAssists): void {
    this.pausedFrameReady = false;
    this.assists = { ...assists };
    this.playerPhysics.assists = { ...assists };
    this.playerPhysics.setDamageEnabled(assists.carDamage !== false);
    for (const ai of this.aiCars) ai.physics.setDamageEnabled(assists.carDamage !== false);
    if (!assists.carDamage) {
      this.debris.reset();
      this.playerPit.repairSeconds = 0;
      for (const ai of this.aiCars) ai.pit.repairSeconds = 0;
    }
    if (this.trackScene) this.trackScene.racingLineMesh.visible = assists.racingLine;
    const assistsKey = 'assists:gt';
    void storage.setKV(assistsKey, this.assists);
  }

  public applyAudio(settings: AudioSettings): void {
    this.pausedFrameReady = false;
    this.audioSettings = { ...settings };
    this.sound.applySettings(settings);
    void storage.setKV('audio', settings);
  }

  public applyHudPreferences(prefs: HudPreferences): void {
    this.hudPreferences = resolveHudPreferences(prefs);
    void storage.setKV('hudPrefs', this.hudPreferences);
  }

  public applyHudLayout(layout: HudLayoutData, persist = true): void {
    this.hudLayout = resolveHudLayout(layout);
    if (persist) {
      const platform: HudPlatform = isPhoneViewport() ? 'phone' : 'desktop';
      void storage.setKV(hudLayoutKey(platform), this.hudLayout);
    }
  }

  public async resetAllHudLayouts(): Promise<void> {
    this.hudLayout = createEmptyHudLayout();
    const keys = [
      hudLayoutKey('desktop'),
      hudLayoutKey('phone'),
    ];
    await Promise.all(keys.map(key => storage.setKV(key, createEmptyHudLayout())));
  }

  public applyVehicleSetup(setup: VehicleSetup, resetCar = false): void {
    if (this.mode !== 'menu' && this.timing.progress.started) this.timing.invalidate('Setup changed');
    this.activeSetup = { ...setup };
    this.playerPhysics.applySetup(this.activeSetup, resetCar);
    this.playerVisual.setCompoundColor(this.activeSetup.tyreCompound);
    void storage.setKV(vehicleStorageKey('activeSetup', this.event), this.activeSetup);
  }

  private readonly refreshWorkshopRender = () => this.renderer.refreshShowroomShadow();
  private workshopTextureFilters = new Map<THREE.Texture, number>();

  private sharpenWorkshopTextures(visual: DetailedVehicleVisual): void {
    const max = Math.min(16, this.renderer.renderer.capabilities.getMaxAnisotropy());
    visual.root.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap'] as const) {
          const texture = material[key];
          if (!(texture instanceof THREE.Texture) || texture.anisotropy >= max) continue;
          this.workshopTextureFilters.set(texture, texture.anisotropy);
          texture.anisotropy = max;
          texture.needsUpdate = true;
        }
      }
    });
  }

  private refreshPlayerLivery(livery: Livery | null, team?: number): void {
    this.playerVisual.setLivery(livery, team === undefined || this.event.model ? undefined : TEAMS[team], this.refreshWorkshopRender);
  }

  private workshopPreview?: { event: string; visual: DetailedVehicleVisual };
  private workshopRequest = 0;
  private drawShowroom = true;

  public setShowroomRendering(enabled: boolean): void { this.drawShowroom = enabled; }

  public async showWorkshopCar(event: RaceEvent, livery: Livery): Promise<boolean> {
    const request = ++this.workshopRequest;
    if (event.car.id === this.event.car.id) {
      this.sharpenWorkshopTextures(this.playerVisual);
      this.paintWorkshopCar(event, livery);
      return true;
    }
    if (this.workshopPreview?.event !== event.id) {
      const factory = await loadImportedCar(event.car, event.model);
      if (request !== this.workshopRequest) return false;
      this.removeWorkshopCar();
      const visual = new DetailedVehicleVisual({ importedCar: factory('player') });
      this.workshopPreview = { event: event.id, visual };
      this.renderer.scene.add(visual.root);
      visual.updateFromTelemetry(this.playerPhysics.telemetry, 0);
      this.sharpenWorkshopTextures(visual);
      this.playerVisual.root.visible = false;
    }
    this.paintWorkshopCar(event, livery);
    return true;
  }

  public paintWorkshopCar(event: RaceEvent, livery: Livery): void {
    const visual = event.car.id === this.event.car.id ? this.playerVisual
      : this.workshopPreview?.event === event.id ? this.workshopPreview.visual : undefined;
    if (!visual) return;
    visual.setLivery(livery, undefined, this.refreshWorkshopRender);
    visual.seatOnWorkshopFloor();
    this.renderer.refreshShowroomShadow();
  }

  private removeWorkshopCar(): void {
    const visual = this.workshopPreview?.visual;
    if (!visual) return;
    visual.setLivery(null);
    visual.root.removeFromParent();
    visual.root.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) material.dispose();
    });
    visual.contactShadow.geometry.dispose();
    this.workshopPreview = undefined;
  }

  private restoreWorkshopTextureFilters(): void {
    for (const [texture, anisotropy] of this.workshopTextureFilters) {
      texture.anisotropy = anisotropy;
      texture.needsUpdate = true;
    }
    this.workshopTextureFilters.clear();
  }

  public closeWorkshop(): void {
    ++this.workshopRequest;
    this.restoreWorkshopTextureFilters();
    this.removeWorkshopCar();
    this.playerVisual.root.visible = true;
    this.previewLivery(this.livery);
  }

  public async captureCarPortrait(): Promise<Blob | null> {
    if (!hasWorkshopModifications(this.livery) || this.mode !== 'menu' || this.renderer.isWorkshopActive || this.disposed) {
      return null;
    }
    await this.playerVisual.waitForLivery().catch(() => {});
    if (!hasWorkshopModifications(this.livery) || this.mode !== 'menu' || this.renderer.isWorkshopActive || this.disposed) {
      return null;
    }
    this.sharpenWorkshopTextures(this.playerVisual);
    try {
      return await this.renderer.captureCarPortrait(this.playerVisual.root);
    } finally {
      this.restoreWorkshopTextureFilters();
    }
  }

  public previewLivery(livery: Livery | null, team?: number): void {
    this.refreshPlayerLivery(livery, team);
    this.playerVisual.updateFromTelemetry(this.playerPhysics.telemetry, 0);
    this.renderer.refreshShowroomShadow();
  }

  public applySavedLivery(livery: Livery | null): void {
    this.livery = livery;
    this.previewLivery(livery);
  }

  public saveSetupPreset(setup: VehicleSetup): void {
    const idx = this.savedSetups.findIndex((s) => s.name === setup.name);
    if (idx >= 0) this.savedSetups[idx] = { ...setup };
    else this.savedSetups.push({ ...setup });
    void storage.setKV(vehicleStorageKey('savedSetups', this.event), this.savedSetups);
  }

  public runHardwareBenchmark(): Promise<BenchmarkResult> {
    this.benchmarkActive = true;
    this.benchmarkElapsed = 0;
    this.benchmarkFrames = [];
    this.renderer.setShowroomMode(false);
    return new Promise((resolve) => {
      this.benchmarkResolve = resolve;
    });
  }

  public async prepareBenchmark(step: LoadingStep): Promise<void> {
    this.loading = true;
    try {
      await this.prepareCircuit(step);
      await step('Compiling the benchmark scene');
      this.renderer.setShowroomMode(false);
      this.positionTrackCamera(0);
      await this.renderer.prepareShaders();
      await step('Drawing the benchmark scene');
      await this.renderer.drawLoadingFrame();
    } catch (error) {
      this.renderer.setShowroomMode(this.mode === 'menu');
      throw error;
    } finally {
      this.lastRafTime = performance.now();
      this.loading = false;
    }
  }

  private positionTrackCamera(s: number): void {
    const station = this.track.getInterpolatedAtS(s);
    const ahead = this.track.getInterpolatedAtS(s + 40);
    this.renderer.camera.position.set(
      station.pos.x + station.right.x * 4.5, station.pos.y + 4.8, station.pos.z + station.right.z * 4.5,
    );
    this.renderer.camera.up.set(0, 1, 0);
    this.renderer.camera.lookAt(ahead.pos.x, ahead.pos.y + 1.5, ahead.pos.z);
    this.renderer.updateSunShadowTarget(station.pos);
    this.trackScene?.updateFoliageView(this.renderer.camera, performance.now() * 0.001, this.graphicsSettings.tracksideDetail, isPhoneViewport(), resolveGrassQuality(this.graphicsSettings));
  }


  private clearAiCars(): void {
    for (const ai of this.aiCars) {
      this.renderer.getTrackRoot().remove(ai.visual.root, ai.visual.contactShadow);
      ai.visual.setPitService(0, true);
    }
    this.aiCars = [];
  }

  private recoverStrandedAi(dt: number, cars: readonly VehiclePhysics[]): void {
    for (const ai of this.aiCars) {
      if (['approach', 'service', 'exit'].includes(ai.pit.phase)) continue;
      const car = ai.physics;
      const t = car.telemetry;
      const station = this.track.getSampleAtS(t.trackS);
      const stranded = t.speedMs < 2.5 && (Math.abs(t.trackOffset) > station.halfWidth - 1
        || (t.throttle > 0.45 && t.gear > 0));
      ai.stuckFor = stranded ? ai.stuckFor + dt : 0;
      if (ai.stuckFor < 7) continue;

      const target = this.track.getInterpolatedAtS(t.trackS);
      if (cars.some((other) => other !== car
        && Math.hypot(other.position.x - target.pos.x, other.position.z - target.pos.z) < 21)) continue;

      car.reset(target.pos, Math.atan2(-target.tangent.x, -target.tangent.z), t.trackS, target.normal, true);
      ai.lapInvalid = true;
      ai.driver.resetAfterRecovery();
      ai.stuckFor = 0;
    }
  }

  private resolveCarCollisions(cars: readonly VehiclePhysics[]): void {
    const touched = this.collisionCars;
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        if (resolveCarPair(cars[i], cars[j])) {
          touched.add(cars[i]);
          touched.add(cars[j]);
        }
      }
    }
    for (const car of touched) car.enforceBarrierBounds(this.boundGroundQuery);
    touched.clear();
  }

  private readonly ghostTarget = new THREE.Quaternion();

  private updateGhostCar(lapTimeMs: number): void {
    const ghostFrames: GhostFrame[] | undefined = this.timingState.bestLap?.ghost;
    if (this.mode !== 'timetrial' || !this.timingState.lapStarted || !ghostFrames || ghostFrames.length < 2 ||
        lapTimeMs > ghostFrames[ghostFrames.length - 1].t) {
      this.ghostVisual.root.visible = false;
      return;
    }

    this.ghostVisual.root.visible = true;
    let lo = 0;
    let hi = ghostFrames.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (ghostFrames[mid].t <= lapTimeMs) lo = mid;
      else hi = mid;
    }
    const a = ghostFrames[lo];
    const b = ghostFrames[hi];
    const alpha = b.t > a.t ? clamp((lapTimeMs - a.t) / (b.t - a.t), 0, 1) : 0;

    this.ghostVisual.root.position.set(
      a.pos[0] + (b.pos[0] - a.pos[0]) * alpha,
      a.pos[1] + (b.pos[1] - a.pos[1]) * alpha,
      a.pos[2] + (b.pos[2] - a.pos[2]) * alpha
    );
    const root = this.ghostVisual.root;
    root.quaternion.fromArray(a.quat).slerp(this.ghostTarget.fromArray(b.quat), alpha);
    this.ghostVisual.fadeGhost(root.position.distanceTo(this.renderPlayerPosition));
  }

  private frame(dt: number, rawDt = dt): void {
    // Handle automated hardware benchmark sweep
    if (this.benchmarkActive) {
      this.benchmarkElapsed += dt;
      this.benchmarkFrames.push(dt * 1000);
      const s = (this.benchmarkElapsed / 4.5) * this.track.totalLength * 0.55;
      this.positionTrackCamera(s);
      this.lastPerf = this.renderer.render(dt, 0);

      if (this.benchmarkElapsed >= 4.2) {
        this.benchmarkActive = false;
        const sorted = [...this.benchmarkFrames].sort((a, b) => a - b);
        const avgMs = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
        const p99Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
        const avgFps = Math.round(1000 / Math.max(1, avgMs));
        const lowFps = Math.round(1000 / Math.max(1, p99Ms));

        let recommended: Exclude<GraphicsPreset, 'custom'> = 'medium';
        if (avgFps >= 68) recommended = 'high';
        else if (avgFps >= 48) recommended = 'medium';
        else recommended = 'low';

        if (this.mode === 'menu') this.renderer.setShowroomMode(true);
        this.benchmarkResolve?.({
          avgFps,
          onePercentLowFps: lowFps,
          avgFrameMs: Number(avgMs.toFixed(1)),
          recommendedPreset: recommended,
        });
        this.benchmarkResolve = undefined;
      }
      return;
    }

    const inSession = this.mode !== 'menu';
    this.contactOverlay.update(inSession && !this.photoPose, this.playerPhysics.telemetry);
    const gtSpeedMs = this.playerPhysics.telemetry.speedMs;
    const { controls, lookDirection, uiSignals } = this.input.poll(dt, inSession && !this.paused, inSession, gtSpeedMs);
    if ((!inSession || this.paused) && uiSignals.active) {
      void this.sound.resume();
      this.uiPadListener?.(uiSignals);
    }
    if (!inSession) {
      if (this.drawShowroom) {
        this.renderer.updateShowroomCamera(dt, (this.workshopPreview?.visual ?? this.playerVisual).root.position);
        this.lastPerf = this.renderer.render(dt, 0);
      }
      this.emitUiSnapshot();
      return;
    }

    // Continue polling menu controls while the frozen frame stays on screen.
    const preview = this.cameraPreview;
    if (this.video) {
      if (!this.video.exporting) this.renderer.render(0, 0);
      return;
    }
    if (preview && !preview.dirty) return;
    const freeze = this.paused && !this.isMultiplayer && !preview && !this.photoPose;
    if (freeze && this.pausedFrameReady) {
      this.emitUiSnapshot();
      return;
    }
    this.pausedFrameReady = false;
    let physicsTimeMs = 0;
    const room = this.room;
    const racingOnline = this.mode === 'multiplayer';
    const ownerBoost = racingOnline && room?.connected && room.state.assisted === true && room.state.ownerAccess === true &&
      room.state.players.some(driver => driver.id === room.state.self && driver.ownerBoost);
    const simulate = (!this.paused || racingOnline) &&
      !(this.sessionConfig.timed && this.raceStartPhase === 'finished') &&
      !(this.sessionConfig.programme && this.resultsReady());
    const report = simulate && this.driveReport?.recording && !this.skipResumeFrame ? this.driveReport : undefined;
    this.skipResumeFrame = false;
    const index = report?.count ?? 0;
    let aiMs = 0, collisionMs = 0, sceneStart = 0;
    if (room) this.updateRemoteCars();

    if (simulate) {
      this.cameraSystem.lookDirection = lookDirection;
      const playerControls = this.playerRetired
        ? { ...controls, throttle: 0, brake: 1, autoReverse: false, clutch: false }
        : this.paused ? { ...controls, steer: 0, throttle: 0, brake: 0.7, autoReverse: false } : controls;

      const trafficCars = this.traffic, wakeCars = this.wakeField, pitStops = this.racePits;
      const busyBox = this.busyBox;
      const racing = this.mode === 'race' || racingOnline;
      const { wetness } = this.sessionConfig;
      trafficCars.length = wakeCars.length = pitStops.length = 0;
      pitStops.push(this.playerPit);
      if (!this.playerRetired) trafficCars.push(this.playerPhysics);
      for (const ai of this.aiCars) {
        pitStops.push(ai.pit);
        trafficCars.push(ai.physics);
      }
      for (const car of trafficCars) wakeCars.push(car);
      for (const remote of this.remoteCars.values()) {
        if (!remote.poseFresh) continue;
        wakeCars.push(remote.physics);
      }
      const wakes = this.wakeFactors;
      wakes[0] = slipstreamFactor(this.playerPhysics, wakeCars, this.track);
      for (let i = 0; i < this.aiCars.length; i++) {
        wakes[i + 1] = slipstreamFactor(this.aiCars[i].physics, wakeCars, this.track);
      }
      const physStart = performance.now();
      // Drop excess elapsed time after a stall so subsequent frames do not chase a backlog.
      if (report) {
        report.data.rawMs[index] = rawDt * 1000;
        report.data.clampedMs[index] = dt * 1000;
        report.data.droppedMs[index] = 1000 * (Math.max(0, rawDt - dt) +
          Math.max(0, this.physicsAccumulator + dt - .1));
      }
      this.physicsAccumulator = Math.min(this.physicsAccumulator + dt, .1);

      while (this.physicsAccumulator >= PHYSICS_DT - 1e-9) {
        if (this.raceStartPhase === 'lights') this.advanceStartingLights(room);
        const staging = this.raceStartPhase === 'lights';
        const launchTime = staging ? -1 : this.secondsSinceLightsOut;
        if (this.isRaceSession && this.raceStartPhase==='racing' && this.playerCrossedStart &&
            !this.playerRetired && this.playerFinishedAt===undefined && this.playerPit.phase==='idle') {
          const compound=scheduledCompound(this.sessionConfig.tyrePlan,this.playerPit.stops,this.playerRaceLap,this.sessionConfig.raceLaps);
          if (compound) this.requestPitStop(compound);
        }
        const pitPhase = this.playerPit.phase;
        const stops = this.playerPit.stops;
        const priorService = this.playerPit.serviceProgress;
        const pitControls = this.playerRetired || this.raceStartPhase === 'lights' ? undefined :
          this.pitPilot.update(this.playerPit, this.playerPhysics, this.track, PHYSICS_DT, this.playerSteward.timePenalty,
            busyBox(this.playerPit), wakeCars, wetness);
        if (this.playerPit.stops !== stops) {
          this.playerStint?.service(this.playerPhysics, this.timing.progress.distance / this.track.totalLength);
          this.applyPitResult(this.playerPhysics, this.playerVisual, this.playerPit, this.playerSteward);
        }
        if (pitPhase === 'service') this.sound.pitServiceCue(priorService, this.playerPit.serviceProgress);
        if (pitPhase === 'requested' && this.playerPit.phase === 'approach' && !this.playerPhysics.pitLimiterActive) {
          this.radio('Pit assist active. Approaching the box.');
        } else if (pitPhase === 'approach' && this.playerPit.phase === 'requested') {
          this.radio('Box missed. Continue through the pit lane and try next lap.');
        } else if (pitPhase === 'service' && this.playerPit.phase === 'exit') {
          this.radio('Stop complete. Returning to the track.');
        } else if (pitPhase === 'exit' && this.playerPit.phase === 'idle') {
          this.radio('Pit exit clear. You have control.');
        }
        if (this.playerPit.takeExitLineCut() && !ownerBoost) {
          if (this.mode === 'race' || this.mode === 'multiplayer') {
            this.playerSteward.timePenalty += 5;
            this.radio('Five-second penalty for crossing the pit exit line.');
          } else if (this.mode === 'qualifying' || this.mode === 'practice') {
            this.timing.invalidate('Pit Exit Line Crossed');
            this.radio('Lap invalidated for crossing the pit exit line.');
          }
        }
        if (!this.paused && !this.playerRetired && controls.keyboardSteering !== undefined) {
          this.input.stepGtControls(playerControls, PHYSICS_DT, this.playerPhysics.telemetry.speedMs, this.playerPhysics.telemetry);
        } else if (playerControls.keyboardSteering && !this.paused) {
          playerControls.steer = this.input.keyboardSteerAt(dt - this.physicsAccumulator + PHYSICS_DT);
        }
        const finalStep = this.physicsAccumulator < 2 * PHYSICS_DT - 1e-9;
        if (finalStep) {
          const before = this.playerPhysics.telemetry;
          this.previousVelocity.copy(before.velocity);
          const previous = this.previousMotion;
          previous.latG = before.latG;
          previous.longG = before.longG;
          previous.vertG = before.vertG;
          previous.speedMs = before.speedMs;
          previous.brake = before.brake;
          this.previousSteer = before.steerAngleRad;
          // Each physics step swaps the wheel buffers, so the last sample remains available.
          this.previousWheels = this.playerPhysics.telemetry.wheels;
          this.previousPlayerPosition.copy(this.playerPhysics.position);
          this.previousPlayerOrientation.copy(this.playerPhysics.orientation);
          this.playerPoseReady = true;
        }
        const autoGears = this.playerPhysics.assists.autoGears;
        if (pitControls) this.playerPhysics.assists.autoGears = true;
        this.playerPhysics.step(
          pitControls ?? (staging ? { ...playerControls, steer: 0, autoReverse: false, gridHold: true }
            : launchTime !== undefined && launchTime < 4 ? { ...playerControls, raceLaunch: true } : playerControls),
          this.boundGroundQuery,
          {
            wetness,
            pitDriving: Boolean(pitControls),
            pitRequested: this.playerPit.phase === 'requested',
            slipstreamFactor: wakes[0],
            trafficRisk: !pitControls && !staging && !this.playerRetired && !this.paused &&
              this.assists.abs && this.assists.trafficBraking !== false && this.input.brakeHeld && playerControls.brake > 0.08
              ? trafficBrakeRisk(this.playerPhysics, wakeCars, this.track.totalLength) : 0,
            pitSpeedLimitMs: this.track.pitLane.speedLimitMs,
            ownerBoost: ownerBoost && !staging && !this.playerRetired,
          },
          PHYSICS_DT
        );
        if (!staging && !this.playerRetired) {
          const car = this.playerPhysics.telemetry;
          this.track.evolution.pass(car,this.track.getSampleAtS(car.trackS).width,PHYSICS_DT,wetness);
        }
        this.cameraSystem.sampleRoad(this.playerPhysics.telemetry);
        this.playerPhysics.assists.autoGears = autoGears;
        if (!this.paused && !this.playerRetired) this.input.updateHaptics(this.playerPhysics.telemetry);
        if (!staging && !this.playerRetired) {
          const { orientation } = this.playerPhysics.telemetry;
          const upY = 1 - 2 * (orientation.x ** 2 + orientation.z ** 2);
          this.rolloverSeconds = upY < -0.35 ? this.rolloverSeconds + PHYSICS_DT : 0;
          if (this.rolloverSeconds >= 1.65) {
            this.resetPlayerToTrack();
          }
        }

        // Step AI cars
        for (const [index, ai] of this.aiCars.entries()) {
          const running = this.raceStartPhase !== 'lights' && ai.finishedAt === undefined;
          const distance = ai.progress / this.track.totalLength;
          if (racing && running && finalStep && (ai.pit.phase === 'idle' || ai.pit.phase === 'requested')) {
            const busy = this.sessionConfig.raceLaps > SPRINT_LAPS &&
              pitStops.some(p => p !== ai.pit && p.team === ai.pit.team && p.phase !== 'idle');
            const box = ai.strategy.shouldBox(ai.physics, ai.lap, distance, ai.pit.stops, wetness >= 0.22, busy);
            if (!box && ai.pit.phase === 'requested' && ai.lap > this.sessionConfig.raceLaps - 2) ai.pit.phase = 'idle';
            if (box && ai.pit.phase === 'idle') {
              const compound = ai.physics.setup.tyreCompound;
              ai.pit.request(compound === 'wet' || compound === 'inter' ? compound : compound === 'medium' ? 'hard' : 'medium');
            }
          }
          const before = ai.pit.stops;
          const pit = ai.pit.phase !== 'idle' && (running || ai.pit.station !== undefined)
            ? ai.pit.update(ai.physics, this.track, PHYSICS_DT, true, ai.steward.timePenalty,
              busyBox(ai.pit), trafficCars, wetness)
            : undefined;
          if (ai.pit.stops !== before) {
            ai.strategy.service(ai.physics, distance);
            this.applyPitResult(ai.physics, ai.visual, ai.pit, ai.steward);
          }
          const aiStart = report && !pit ? performance.now() : 0;
          const aiControls = pit ?? ai.driver.computeRaceInputs(ai.physics, this.track, trafficCars, PHYSICS_DT, wetness, launchTime, ai.pit.phase === 'requested');
          if (report && !pit) aiMs += performance.now() - aiStart;
          // Only the last substep brackets this frame's render time.
          if (finalStep) {
            ai.previousPosition.copy(ai.physics.position);
            ai.previousOrientation.copy(ai.physics.orientation);
          }
          const env = this.aiEnvironment;
          env.wetness = wetness;
          env.pitDriving = Boolean(pit);
          env.slipstreamFactor = wakes[index + 1];
          env.pitSpeedLimitMs = this.track.pitLane.speedLimitMs;
          ai.physics.step(aiControls, this.boundGroundQuery, env, PHYSICS_DT);
          const car = ai.physics.telemetry;
          this.track.evolution.pass(car,this.track.getSampleAtS(car.trackS).width,PHYSICS_DT,wetness);
        }

        // Online vehicles use delayed snapshots for display and drafting. Only cars
        // simulated on the same physics clock can exchange collision impulses.
        if (this.aiCars.length > 0) {
          const collisionStart = report ? performance.now() : 0;
          this.resolveCarCollisions(trafficCars);
          if (report) collisionMs += performance.now() - collisionStart;
        }

        this.debris.step(trafficCars, PHYSICS_DT, this.boundVisualGroundQuery);
        if (!racingOnline && !report) this.replay.record(this.playerPhysics.telemetry, this.aiCars);
        this.physicsAccumulator -= PHYSICS_DT;
        if (this.secondsSinceLightsOut !== undefined) {
          this.secondsSinceLightsOut += PHYSICS_DT;
          if (this.secondsSinceLightsOut > 25) this.secondsSinceLightsOut = undefined;
        }
      }
      if (this.aiCars.length > 0 && this.raceStartPhase !== 'lights') this.recoverStrandedAi(dt, trafficCars);
      physicsTimeMs = performance.now() - physStart;
      if (report) {
        report.data.physicsMs[index] = Math.max(0, physicsTimeMs - aiMs - collisionMs);
        report.data.aiMs[index] = aiMs;
        report.data.collisionMs[index] = collisionMs;
        sceneStart = physStart + physicsTimeMs;
      }

      // Update lap timing & telemetry recording for player
      const pt = this.playerPhysics.telemetry;
      const playerGround = this.boundGroundQuery(pt.position.x, pt.position.z, pt.trackS, undefined,
        pt.position.y - this.playerPhysics.restCgHeight);
      const playerRaceS = this.playerPit.raceStation(this.track, pt.trackS);
      const playerInPit = playerGround.surface === 'pitlane' || this.playerPit.station !== undefined;
      if (this.playerFinishedAt === undefined) {
        this.timingState = this.timing.update(
          pt.time,
          playerRaceS,
          pt.trackOffset,
          allWheelsBeyondTrack(pt.wheels),
          [pt.position.x, pt.position.y, pt.position.z],
          [pt.orientation.x, pt.orientation.y, pt.orientation.z, pt.orientation.w],
          pt.steerInput,
          pt.speedMs,
          this.playerPhysics.setup.tyreCompound,
          playerInPit
        );
        if (this.timingState.lapStarted) {
          this.telemetryRecorder.record(this.timingState.currentLapTimeMs, pt, playerRaceS);
        }
      }

      if (this.sessionConfig.timed) {
        for (const ai of this.aiCars) {
          const t = ai.physics.telemetry;
          const sNow = ai.pit.raceStation(this.track, t.trackS);
          const crossing = ai.clock.update(sNow, pt.time * 1000);
          const inPit = ai.pit.station !== undefined || t.wheels.some(w => w.surface === 'pitlane');
          const offTrack = !inPit && (allWheelsBeyondTrack(t.wheels) ||
            Math.abs(t.trackOffset) > this.track.getSampleAtS(t.trackS).halfWidth + 2.05);
          if (offTrack) ai.lapInvalid = true;
          if (crossing === 'start' || crossing === 'lap') {
            if (ai.lapStartMs !== undefined && !ai.lapInvalid) {
              const duration = ai.clock.crossingMs - ai.lapStartMs;
              if (ai.clock.plausibleDuration(duration)) ai.bestLapMs = Math.min(ai.bestLapMs ?? Infinity, duration);
            }
            ai.lap = ai.clock.lap;
            ai.lapStartMs = ai.clock.crossingMs;
            ai.lapInvalid = offTrack;
          }
        }
        if (pt.time >= this.sessionStartedAt + this.sessionConfig.timed.seconds) this.raceStartPhase = 'finished';
      }

      // Update race lap counters for player & AI
      if (racing) {
        if ((this.mode === 'race' || this.mode === 'multiplayer') && this.raceStartPhase === 'racing') {
          const out = pt.speedMs > 3 && playerGround.surface !== 'pitlane' && pt.wheels.every(w =>
            !['asphalt', 'rubbered', 'painted', 'pitlane', 'kerb', 'concrete'].includes(w.surface));
          const notice = this.playerSteward.update(dt, out, playerGround.pitLimited ?? false, pt.speedMs,
            this.track.pitLane.speedLimitMs, pt.gear, Boolean(ownerBoost));
          if (notice) this.radio(notice, undefined, 'stewards', 'high');
          else if (!this.tyreWarningIssued && pt.wheels.some(wheel => wheel.wear > 0.58)) {
            this.tyreWarningIssued = true;
            this.radioEvent('tyres', { compound: this.playerPhysics.setup.tyreCompound }, { force: true });
          } else if (!this.fuelWarningIssued && this.playerPhysics.powertrain.fuelKg < 2) {
            this.fuelWarningIssued = true;
            this.radioEvent('fuel', undefined, { force: true });
          } else if (!this.lastLapRadioIssued && this.timingState.currentLap === this.sessionConfig.raceLaps && this.sessionConfig.raceLaps > 1) {
            this.lastLapRadioIssued = true;
            this.radioEvent('finish', { pos: this.computeStandings().find(s => s.isPlayer)?.position ?? 1, lapsLeft: 1 });
          }
        }
        // Determine the first finisher before classifying any lapped cars from this frame.
        const playerCrossing = this.timingState.currentLap > this.playerRaceLap && this.playerFinishedAt === undefined;
        if (!racingOnline && playerCrossing && this.timingState.currentLap > this.sessionConfig.raceLaps) {
          this.checkeredAt ??= this.timing.progress.crossingMs;
        }
        let aiCrossing = false;
        for (const ai of this.aiCars) {
          if (ai.finishedAt !== undefined) continue;
          const t = ai.physics.telemetry;
          const sNow = ai.pit.raceStation(this.track, t.trackS);
          if (this.raceStartPhase !== 'lights' && ai.clock.started) {
            const ground = this.boundGroundQuery(t.position.x, t.position.z, t.trackS);
            const out = t.speedMs > 3 && ground.surface !== 'pitlane' && t.wheels.every(w =>
              !['asphalt', 'rubbered', 'painted', 'pitlane', 'kerb', 'concrete'].includes(w.surface));
            ai.steward.update(dt, out, ground.pitLimited ?? false, t.speedMs, this.track.pitLane.speedLimitMs, t.gear);
          }
          const crossing = ai.clock.update(sNow, pt.time * 1000);
          ai.progress = ai.clock.distance;
          if (crossing !== 'lap') continue;
          aiCrossing = true;
          if (ai.clock.lap > this.sessionConfig.raceLaps) {
            this.checkeredAt = Math.min(this.checkeredAt ?? Infinity, ai.clock.crossingMs);
          }
        }
        if (this.timingState.lapStarted && this.playerFinishedAt === undefined) {
          this.playerCrossedStart = true;
          this.playerRaceLap = Math.min(this.sessionConfig.raceLaps + 1, this.timingState.currentLap);
          const finished = racingOnline
            ? room && room.state.players.some(driver => driver.id === room.state.self && driver.finishedAt !== undefined)
            : playerCrossing && this.timing.progress.crossingMs >= (this.checkeredAt ?? Infinity);
          if (finished) {
            this.playerFinishedAt = this.timing.progress.crossingMs;
            this.playerDisqualified = this.mode === 'race' && this.sessionConfig.raceLaps > SPRINT_LAPS && !this.playerSteward.tyreRuleMet;
            this.raceStartPhase = 'finished';
            if (this.playerDisqualified) {
              this.radio('Disqualified. We did not complete the required tyre compounds.', undefined, 'stewards', 'critical');
            } else {
              const pos = this.computeStandings().find(s => s.isPlayer)?.position ?? 1;
              this.radio(
                pos === 1 ? 'Checkered flag! What a drive — P1, race winner!' :
                  pos <= 3 ? `Podium finish! P${pos} — mega drive from start to flag!` :
                    `Checkered flag! P${pos} at the line — great effort today.`,
                undefined,
                'finish',
                'critical',
              );
            }
          }
        }
        if (aiCrossing) {
          for (const ai of this.aiCars) {
            if (ai.finishedAt !== undefined || ai.clock.lap === ai.lap) continue;
            ai.lap = ai.clock.lap;
            if (ai.clock.crossingMs >= (this.checkeredAt ?? Infinity)) ai.finishedAt = ai.clock.crossingMs;
          }
        }
      }

      this.pitLift = this.updatePitVisuals(this.playerPit, this.playerPhysics, this.playerVisual, this.playerRetired);
      for (const crew of this.pitCrews.values()) crew.root.visible = false;

      // One crew and one release signal per team, including during a double-stack.
      const activeCrews = this.servicingTeams, entrants = this.pitEntrants;
      for (const team of activeCrews) this.trackScene?.setReleaseLight(team,'off');
      activeCrews.clear();
      entrants.length = 0;
      if (!this.playerRetired && this.playerPit.station !== undefined) entrants.push(this.playerPit);
      for (const ai of this.aiCars) if (ai.pit.station !== undefined) entrants.push(ai.pit);
      if (entrants.length > 1) entrants.sort((a,b) => Number(b.phase === 'service') - Number(a.phase === 'service') ||
        Number(b.phase === 'exit') - Number(a.phase === 'exit'));
      for (const pit of entrants) {
        if (!activeCrews.has(pit.team) && this.updatePitCrew(pit)) activeCrews.add(pit.team);
      }

      if (room?.connected) {
        room.publish(capturePose(pt, this.playerRaceLap, this.playerCrossedStart, playerRaceS,
          this.playerPhysics.setup.tyreCompound, this.playerSteward.timePenalty));
      }

      const fraction = clamp(this.physicsAccumulator / PHYSICS_DT, 0, 1);
      // Update the pack on the same simulation interval as the player.
      for (let i = 0; i < this.aiCars.length; i++) {
        const ai = this.aiCars[i];
        const t = ai.physics.telemetry;
        const lift = this.updatePitVisuals(ai.pit, ai.physics, ai.visual);
        const position = ai.renderPosition;
        const orientation = ai.renderOrientation;
        interpolatePose(ai.previousPosition, ai.previousOrientation, t, fraction, position, orientation);
        const visualState = Object.assign(ai.renderTelemetry, t);
        visualState.position = position;
        visualState.orientation = orientation;
        position.y += lift;
      }
      const showTyreMarks = resolveTyreMarksEnabled(this.graphicsSettings);
      if (this.tyreMarks.mesh.visible && !showTyreMarks) this.tyreMarks.breakTrails();
      this.tyreMarks.mesh.visible = showTyreMarks;
      if (this.tyreMarks.mesh.visible) {
        const sampleMark = this.trackScene?.sampleMark;
        const shellActive = resolveGrassQuality(this.graphicsSettings) > 0;
        this.tyreMarks.update(pt, this.track, this.sessionConfig.wetness, undefined, sampleMark, shellActive);
        if (this.graphicsSettings.effectsQuality === 2) {
          for (const ai of this.aiCars) this.tyreMarks.update(ai.physics.telemetry, this.track, this.sessionConfig.wetness, undefined, sampleMark, shellActive);
          for (const remote of this.remoteCars.values()) {
            if (remote.poseFresh) this.tyreMarks.update(remote.physics.telemetry, this.track, this.sessionConfig.wetness, remote.wheelOffsets, sampleMark, shellActive);
          }
        }
      }
    }

    const player = this.playerPhysics.telemetry;
    if (simulate) {
      this.trackScene?.updateRacingLine(player.trackS, player.speedMs, player.longG, this.playerPoseReady ? dt : 0, player);
    }
    const alpha = this.playerPoseReady ? clamp(this.physicsAccumulator / PHYSICS_DT, 0, 1) : 1;
    interpolatePose(this.previousPlayerPosition, this.previousPlayerOrientation, player, alpha,
      this.renderPlayerPosition, this.renderPlayerOrientation);
    this.renderPlayerPosition.y += this.pitLift;
    this.trackScene?.lighting.update(this.renderPlayerPosition, this.renderPlayerOrientation);
    const renderPlayer = Object.assign(this.renderTelemetry, player);
    renderPlayer.position = this.renderPlayerPosition;
    renderPlayer.orientation = this.renderPlayerOrientation;
    renderPlayer.time = this.playerPoseReady ? player.time - (1 - alpha) * PHYSICS_DT : player.time;
    if (this.playerPoseReady && this.previousWheels) {
      renderPlayer.velocity = this.renderVelocity.copy(this.previousVelocity).lerp(player.velocity, alpha);
      renderPlayer.latG = lerp(this.previousMotion.latG, player.latG, alpha);
      renderPlayer.longG = lerp(this.previousMotion.longG, player.longG, alpha);
      renderPlayer.vertG = lerp(this.previousMotion.vertG, player.vertG, alpha);
      renderPlayer.speedMs = lerp(this.previousMotion.speedMs, player.speedMs, alpha);
      renderPlayer.brake = lerp(this.previousMotion.brake, player.brake, alpha);
      renderPlayer.steerAngleRad = lerp(this.previousSteer, player.steerAngleRad, alpha);
      const previous = this.previousWheels;
      renderPlayer.wheels = this.renderWheels;
      for (let i = 0; i < player.wheels.length; i++) {
        const wheel = player.wheels[i];
        const out = Object.assign(renderPlayer.wheels[i], wheel);
        out.angularVelocity = lerp(previous[i].angularVelocity, wheel.angularVelocity, alpha);
        out.wheelSpeedMs = lerp(previous[i].wheelSpeedMs, wheel.wheelSpeedMs, alpha);
        out.latForceN = lerp(previous[i].latForceN, wheel.latForceN, alpha);
        out.longForceN = lerp(previous[i].longForceN, wheel.longForceN, alpha);
        out.normalLoadN = lerp(previous[i].normalLoadN, wheel.normalLoadN, alpha);
        out.steerAngleRad = lerp(previous[i].steerAngleRad, wheel.steerAngleRad, alpha);
        out.suspensionCompression = lerp(previous[i].suspensionCompression, wheel.suspensionCompression, alpha);
      }
    }
    const renderDt = Math.min(dt, 36 * PHYSICS_DT);
    if (simulate && !this.playerRetired) {
      this.playerVisual.updateFromTelemetry(renderPlayer, renderDt,
        this.boundVisualGroundQuery, this.graphicsSettings.shadowQuality > 0 || this.graphicsSettings.preset === 'medium');
    }
    if (simulate && !this.photoPose) {
      this.updateGhostCar(Math.max(0, this.timingState.currentLapTimeMs - (1 - alpha) * PHYSICS_DT * 1000));
    }
    const views = preview?.system ?? this.cameraSystem;
    if (this.photoPose) this.updatePhotoCamera();
    else views.update(this.renderer.camera, renderPlayer, this.track, simulate ? renderDt : 0);
    const camera = this.renderer.camera;
    const broadcast = this.pitPilot.active && !this.photoPose && !preview && !this.playerRetired;
    if (broadcast) this.pitCamera.update(camera, this.playerPit, this.track, renderPlayer, simulate ? renderDt : 0);
    else this.pitCamera.reset();
    this.opponentView.begin(camera);
    for (const ai of this.aiCars) this.opponentView.consider(ai.visual, ai.renderTelemetry.position);
    for (const remote of this.remoteCars.values()) this.opponentView.consider(remote.visual, remote.physics.telemetry.position);
    const shadows = this.graphicsSettings.shadowQuality > 0;
    for (const ai of this.aiCars) {
      this.opponentView.update(ai.visual, ai.renderTelemetry, simulate ? renderDt : 0, this.boundVisualGroundQuery, shadows);
    }
    for (const remote of this.remoteCars.values()) {
      this.opponentView.update(remote.visual, remote.physics.telemetry, simulate && remote.poseFresh ? dt : 0,
        this.boundVisualGroundQuery, shadows);
    }
    const cameraMode = broadcast ? 'trackside' : views.mode;
    if (simulate) {
      this.debris.render();
      const fxQuality = this.graphicsSettings.effectsQuality;
      const showSmoke = resolveSmokeEnabled(this.graphicsSettings);
      const showRain = resolveRainEnabled(this.graphicsSettings);
      const showSparks = resolveSparksEnabled(this.graphicsSettings);
      this.particles.update(player, dt, showSmoke || showRain ? (fxQuality || 1) as 0 | 1 | 2 : 0, camera,
        this.sessionConfig.wetness, room ? this.remoteCars.values() : this.aiCars, showSmoke, showRain,
        smokeLimit(this.graphicsSettings.preset, fxQuality), this.renderer.sunDirection);
      if (showSparks) {
        this.sparks.update(renderPlayer, dt, camera, (fxQuality || 1) as 0 | 1 | 2, this.event.car.cgHeightM);
        this.exhaustCone.update(renderPlayer, dt, this.event.car.limiterRpm);
      } else {
        if (this.sparks.mesh.count > 0) this.sparks.reset();
        this.sparks.mesh.visible = false;
        this.exhaustCone.group.visible = false;
      }
    }
    if (this.paused) this.sound.update(player, cameraMode, true);
    else {
      camera.updateMatrixWorld();
      const audio = this.audioScene;
      audio.position = camera.position;
      audio.right.setFromMatrixColumn(camera.matrixWorld, 0);
      audio.velocity = !broadcast && (cameraMode === 'trackside' || cameraMode === 'free') ? this.stationaryAudioListener : player.velocity;
      audio.wetness = this.sessionConfig.wetness;
      audio.drivenSpeed = Math.abs(player.wheels[2].wheelSpeedMs + player.wheels[3].wheelSpeedMs) * .5;
      let count = 0;
      for (let i = 0; i < this.aiCars.length; i++) audio.opponents[count++] = this.aiCars[i].physics.telemetry;
      if (this.remoteCars.size) {
        for (const remote of this.remoteCars.values()) {
          if (remote.poseFresh) audio.opponents[count++] = remote.physics.telemetry;
        }
      }
      audio.opponents.length = count;
      this.sound.update(player, cameraMode, false, audio);
    }
    this.renderer.updateSunShadowTarget(renderPlayer.position);
    this.trackScene?.updateFoliageView(this.renderer.camera, this.photoPose?.timeSec ?? preview?.time ?? performance.now() * 0.001,
      this.photoPose ? 2 : this.graphicsSettings.tracksideDetail, isPhoneViewport(),
      this.photoPose ? 2 : resolveGrassQuality(this.graphicsSettings));
    // Estimate local shaded vs sunlit track sectors (Suzuka crossover, wet overcast shade).
    const venueId = this.event.circuit.landscape?.id;
    const s = player.trackS;
    const inTunnel = venueId === 'district-05'
      ? smoothstep(4620, 4645, s) * (1 - smoothstep(4735, 4760, s))
      : 0;
    this.renderer.updateEyeAdaptation(dt, Math.max(inTunnel, this.sessionConfig.wetness * 0.25));
    if (preview) {
      this.renderer.drawCameraPreview();
      preview.dirty = false;
      return;
    }
    const viewMovesWithCar = cameraMode !== 'trackside' && cameraMode !== 'free';
    if (report) {
      report.data.sceneMs[index] = performance.now() - sceneStart;
      report.beginRender();
    }
    const renderStart = report ? performance.now() : 0;
    this.lastPerf = this.renderer.render(dt, physicsTimeMs, simulate && viewMovesWithCar ? player.speedMs : 0);
    if (report) {
      report.data.submitMs[index] = performance.now() - renderStart;
      report.endRender();
    }
    this.pausedFrameReady = freeze;
    const hudStart = report ? performance.now() : 0;
    this.emitUiSnapshot();
    if (report) {
      report.data.hudMs[index] = performance.now() - hudStart;
      report.finishFrame(this.renderer, cameraMode, this.input.driveInput);
    }
  }

  private computeStandings(): RaceStanding[] {
    if (this.sessionConfig.timed) {
      const timed = [
        { name: 'YOU (LIMITLINE)', isPlayer: true, trackS: this.playerPhysics.telemetry.trackS,
          lap: this.timingState.currentLap, team: TEAMS[this.playerPit.team].name, bestLapMs: this.timingState.bestLap?.lapTimeMs },
        ...this.aiCars.map(ai => ({
          name: ai.driver.profile.name, isPlayer: false, trackS: ai.physics.telemetry.trackS,
          lap: ai.lap, team: TEAMS[DRIVERS[ai.id].team].name, bestLapMs: ai.bestLapMs,
        })),
      ];
      return timed.sort((a, b) => (a.bestLapMs ?? Infinity) - (b.bestLapMs ?? Infinity))
        .map((driver, index) => ({ ...driver, position: index + 1, progress: 0, gapSec: 0 }));
    }
    if (this.mode !== 'race' && this.mode !== 'multiplayer') return [];
    const L = this.track.totalLength;
    const pS = this.playerPit.raceStation(this.track, this.playerPhysics.telemetry.trackS);
    const pProgress = this.timing.progress.distance;
    const minimumLaps = Math.floor(this.sessionConfig.raceLaps * 0.9);

    const online = this.room?.state;
    const list: RaceStanding[] = online ? [...online.players].sort((a, b) => a.slot - b.slot).map(driver => {
      const trackS = driver.pose?.raceS ?? driver.pose?.trackS ?? Math.max(0, L - 14 - driver.slot * 8);
      const lap = driver.pose?.lap ?? 1;
      const penaltySec = driver.id === online.self ? this.playerSteward.timePenalty : (driver.pose?.penalty ?? 0);
      return {
        name: driver.name, isPlayer: driver.id === online.self, position: 1, trackS, lap,
        progress: driver.progressM ?? ((lap - 1) * L + trackS - (driver.pose?.crossed ? 0 : L)),
        gapSec: 0, finishedAt: driver.finishedAt === undefined ? undefined : driver.finishedAt + 1000 * penaltySec,
      };
    }) : [
      {
        name: 'YOU (LIMITLINE)',
        isPlayer: true,
        position: 1,
        trackS: pS,
        lap: this.playerRaceLap,
        progress: pProgress,
        gapSec: 0,
        finishedAt: this.playerFinishedAt === undefined ? undefined : this.playerFinishedAt + 1000 * this.playerSteward.timePenalty,
        disqualified: this.playerDisqualified,
        notClassified: this.playerRetired ||
          (this.mode === 'race' && this.playerFinishedAt !== undefined && this.playerRaceLap - 1 < minimumLaps),
        driverId: this.mode === 'race' ? this.playerPit.team * 2 + 1 : undefined,
        team: this.mode === 'race' ? TEAMS[this.playerPit.team].name : undefined,
      },
      ...this.aiCars.map((ai) => ({
        name: ai.driver.profile.name,
        isPlayer: false,
        position: 1,
        trackS: ai.pit.raceStation(this.track, ai.physics.telemetry.trackS),
        lap: ai.lap,
        progress: ai.progress,
        gapSec: 0,
        driverId: ai.id,
        team: TEAMS[DRIVERS[ai.id].team].name,
        finishedAt: ai.finishedAt === undefined ? undefined : ai.finishedAt + 1000 * ai.steward.timePenalty,
        disqualified: ai.finishedAt !== undefined && this.sessionConfig.raceLaps > SPRINT_LAPS && !ai.steward.tyreRuleMet,
        notClassified: ai.finishedAt !== undefined && ai.lap - 1 < minimumLaps,
      })),
    ];

    list.sort((a, b) => {
      if (Boolean(a.disqualified) !== Boolean(b.disqualified)) return a.disqualified ? 1 : -1;
      if (Boolean(a.notClassified) !== Boolean(b.notClassified)) return a.notClassified ? 1 : -1;
      if (a.finishedAt !== undefined || b.finishedAt !== undefined) {
        if (this.mode === 'race' && a.finishedAt !== undefined && b.finishedAt !== undefined && a.lap !== b.lap) return b.lap - a.lap;
        return (a.finishedAt ?? Infinity) - (b.finishedAt ?? Infinity);
      }
      return b.progress - a.progress;
    });
    const leader = list[0];
    list.forEach((item, idx) => {
      item.position = idx + 1;
      item.gapSec = leader.finishedAt !== undefined && item.finishedAt !== undefined
        ? (item.finishedAt - leader.finishedAt) / 1000
        : Math.max(0, (leader.progress - item.progress) / 58);
    });
    return list;
  }

  private emitUiSnapshot(): void {
    if (!this.uiListener) return;
    const now = performance.now();
    if (now - this.lastUiUpdate < 40) return;
    this.lastUiUpdate = now;
    this.uiListener({
      mode: this.mode,
      paused: this.paused,
      telemetry: this.playerPhysics.telemetry,
      timing: this.timingState,
      elapsedMs: this.raceStartPhase === 'lights' ? 0 :
        Math.max(0, (this.playerPhysics.telemetry.time - this.sessionStartedAt) * 1000),
      perf: this.lastPerf,
      cameraMode: this.cameraSystem.mode,
      racingPreview: this.assists.racingLine ? this.trackScene?.racingPreview : undefined,
      hudVisible: this.hudVisible,
      controlPrompts: this.input.getPrompts(),
      devTelemetryVisible: this.devTelemetryVisible,
      raceStartPhase: this.raceStartPhase,
      lightsLit: this.lightsLit,
      standings: this.computeStandings(),
      raceLaps: this.sessionConfig.raceLaps,
      onlineConnectionLost: this.mode === 'multiplayer' && !this.room?.connected,
      pitPhase: this.playerPit.phase,
      pitAvailable: (!this.event.circuit.studio || Boolean(this.track.pitLane.boxes)) &&
        (this.mode === 'practice' || this.mode === 'qualifying' || this.isRaceSession) && this.raceStartPhase !== 'finished',
      pitStatus: this.getPitStatus(),
      tyreCompound: this.playerPhysics.setup.tyreCompound,
      radio: this.playerPhysics.telemetry.time < this.radioUntil ? this.radioMessage : '',
      radioMeta: this.playerPhysics.telemetry.time < this.radioUntil ? this.radioMeta : undefined,
      timePenalty: this.playerSteward.timePenalty,
      sessionLabel: this.sessionConfig.timed?.label,
      sessionSeconds: this.sessionConfig.timed ? Math.max(0, this.sessionConfig.timed.seconds -
        (this.playerPhysics.telemetry.time - this.sessionStartedAt)) : undefined,
      resultsReady: Boolean(this.sessionConfig.programme && this.resultsReady()),
      fuelStartKg: this.playerPhysics.setup.fuelLoadKg,
      wetness: this.sessionConfig.wetness,
      rivals: this.computeRadarBlips(),
      ...this.computeHudAwareness(),
    });
  }

  private computeRadarBlips(): RadarBlip[] {
    if (this.mode === 'menu') return [];
    const pt = this.playerPhysics.telemetry;
    const pq = pt.orientation;
    const pFwdX = -2 * (pq.x * pq.z + pq.w * pq.y);
    const pFwdZ = -(1 - 2 * (pq.x * pq.x + pq.y * pq.y));
    const pHeading = Math.atan2(pFwdX, -pFwdZ);
    const rangeSq = 48 * 48;
    const blips: RadarBlip[] = [];
    const push = (t: VehicleTelemetry, color: string, isOnline?: boolean) => {
      const wx = t.position.x - pt.position.x;
      const wz = t.position.z - pt.position.z;
      if (wx * wx + wz * wz > rangeSq) return;
      const rq = t.orientation;
      const rFwdX = -2 * (rq.x * rq.z + rq.w * rq.y);
      const rFwdZ = -(1 - 2 * (rq.x * rq.x + rq.y * rq.y));
      const rHeading = Math.atan2(rFwdX, -rFwdZ);
      const proj = projectRadarBlip(pt.position, pHeading, t.position, rHeading);
      blips.push({ dx: proj.dx, dz: proj.dz, relYaw: proj.relYaw, color, isOnline });
    };
    for (const ai of this.aiCars) {
      const team = TEAMS[DRIVERS[ai.id]?.team];
      const color = team ? `#${team.color.toString(16).padStart(6, '0')}` : '#e8eef7';
      push(ai.physics.telemetry, color);
    }
    for (const remote of this.remoteCars.values()) {
      if (!remote.poseFresh) continue;
      push(remote.physics.telemetry, '#e8eef7', true);
    }
    return blips;
  }

  private computeHudAwareness(): {
    yellowFlag: boolean;
    blueFlag: boolean;
  } {
    if (this.mode === 'menu' || this.playerRetired) {
      return { yellowFlag: false, blueFlag: false };
    }
    const pt = this.playerPhysics.telemetry;
    const L = this.track.totalLength;
    const pS = this.playerPit.raceStation(this.track, pt.trackS);
    const pProg = this.timing.progress.distance;
    const rivals: Parameters<typeof computeRaceFlags>[1][number][] = [];
    const pushCar = (car: VehiclePhysics, progress: number, inPit: boolean) => {
      const t = car.telemetry;
      rivals.push({ trackS: t.trackS, speedMs: t.speedMs, onTrack: t.onTrack, inPit, progress });
    };

    for (const ai of this.aiCars) {
      pushCar(ai.physics, ai.progress, ai.pit.station !== undefined);
    }
    for (const remote of this.remoteCars.values()) {
      if (!remote.poseFresh) continue;
      const pose = remote.driver.pose;
      const rS = pose?.raceS ?? pose?.trackS ?? remote.physics.telemetry.trackS;
      const rLap = pose?.lap ?? 1;
      const rProg = remote.driver.progressM ?? ((rLap - 1) * L + rS - (pose?.crossed ? 0 : L));
      pushCar(remote.physics, rProg, remote.physics.telemetry.wheels.some(w => w.surface === 'pitlane'));
    }

    return computeRaceFlags(
      { trackS: pS, speedMs: pt.speedMs, onTrack: pt.onTrack, inPit: this.playerPit.station !== undefined, progress: pProg },
      rivals,
      L,
      this.mode === 'race' || this.mode === 'multiplayer',
    );
  }

  private clearPitVisuals(): void {
    for (const [team, crew] of this.pitCrews) {
      crew.root.visible = false;
      this.trackScene?.setReleaseLight(team, 'off');
    }
    this.playerVisual.setPitService(0, true);
  }

  private updatePitVisuals(pit: PitStop, car: VehiclePhysics, visual: DetailedVehicleVisual, retired = false): number {
    const p = !retired && pit.phase === 'service' ? pit.serviceProgress : 0;
    const lift = PitCrew.lift(p);
    if (p >= PIT_WHEEL_ON) visual.setCompoundColor(pit.compound);
    else if (retired) visual.setCompoundColor(car.setup.tyreCompound);
    visual.setPitService(lift, p < PIT_WHEEL_OFF || p >= PIT_WHEEL_ON);
    return lift;
  }

  private updatePitCrew(pit: PitStop): boolean {
    const box = this.track.getPitBoxDistance(pit.team);
    const gap = box - (pit.station ?? 0);
    const service = pit.phase === 'service';
    const exiting = pit.phase === 'exit';
    if (!service && !(pit.phase === 'approach' && gap >= -2 && gap < 27) &&
        !(exiting && pit.station !== undefined && gap > -13)) return false;

    let crew = this.pitCrews.get(pit.team);
    if (!crew) {
      const team = TEAMS[pit.team];
      crew = new PitCrew(team.color, team.accent, this.event.car);
      this.pitCrews.set(pit.team, crew);
      this.renderer.getTrackRoot().add(crew.root);
    }
    const mark = this.track.getPitBoxPose(pit.team);
    const {x,z} = mark.position;
    crew.update({x,z,y:this.boundVisualGroundQuery(x,z).groundY}, mark.yaw,
      service ? pit.serviceProgress : exiting ? 1 : 0, pit.compound, pit.removedCompound, this.track.pitSide);
    this.trackScene?.setReleaseLight(pit.team, exiting && pit.wait !== 'release' ? 'green' : 'red');
    return true;
  }

  private getPitStatus(): string {
    const pit = this.playerPit;
    if (pit.phase === 'idle' && pit.station === undefined) return '';
    if (pit.wait === 'release') return 'RED · Holding for fast-lane traffic';
    if (pit.phase === 'service') return pit.serviceProgress === 0 && this.playerSteward.timePenalty > 0
      ? 'RED · Serving time penalty' : pit.repairSeconds > 0
        ? `RED · Tyres and repairs (+${pit.repairSeconds.toFixed(1)} s)` : 'RED · Changing tyres';
    if (pit.wait === 'box') return 'Teammate in the box · Queue behind and keep the fast lane clear';
    if (pit.wait === 'merge') return 'Yielding to race traffic';
    if (pit.wait === 'traffic') return 'Waiting for pit traffic';
    const t = this.playerPhysics.telemetry;
    const limit = Math.round(this.track.pitLane.speedLimitMs * 3.6);
    const speed = `${Math.round(t.speedKmh)} / ${limit} km/h`;
    if (this.pitPilot.active) {
      if (pit.phase === 'requested') return 'Pit assist · Taking pit entry';
      if (pit.phase === 'exit') return 'Pit assist · Returning to track';
      const remaining = this.track.getPitBoxDistance(pit.team) - (pit.station ?? 0);
      return `Pit assist · Box ${pit.team+1} in ${Math.max(0,Math.round(remaining))} m · ${speed}`;
    }
    const limiter = t.pitLimiterActive ? '' : ` · Limiter [${this.input.getPrompts().pitLimiter}]`;
    const pastLimit = pit.station !== undefined && pit.station >= (this.track.pitLane.speedControl?.[1] ?? this.track.pitLength);
    if (pit.phase === 'idle') return pastLimit ? 'Stay right of the blend line' : `Pit lane · ${speed}${limiter}`;
    if (pit.phase === 'requested') {
      if (pit.station !== undefined && pit.station > (this.track.pitLane.speedControl?.[0] ?? 80) + 8) {
        return 'Continue to pit exit · Box next lap';
      }
      const remaining = forwardDistance(t.trackS, this.track.pitLane.entryS, this.track.totalLength);
      if (remaining <= 35 || t.trackS >= this.track.pitLane.entryS && t.trackS < this.track.pitLane.entryS + 80) {
        return 'Pit assist · Approaching entry';
      }
      const needsCompound = this.mode === 'race' && this.sessionConfig.raceLaps > SPRINT_LAPS && !this.playerSteward.tyreRuleMet &&
        pit.compound === this.playerPhysics.setup.tyreCompound;
      return `${pit.compound.toUpperCase()} · Pit entry in ${Math.ceil(remaining / 25) * 25} m${needsCompound ? ' · Different dry compound still required' : ''}`;
    }
    if (pit.phase === 'exit') return pastLimit
      ? `Stay right of the blend line${t.pitLimiterActive ? ` · Limiter [${this.input.getPrompts().pitLimiter}]` : ''}`
      : `GREEN · Yield to the fast lane · ${speed}`;
    const boxDistance = this.track.getPitBoxDistance(pit.team) - (pit.station ?? 0);
    const label = `Box ${pit.team + 1} · ${TEAMS[pit.team].name}`;
    if (boxDistance > 24) return `${label} in ${Math.ceil(boxDistance / 5) * 5} m · ${speed}${limiter}`;
    if (boxDistance < -0.95) return 'Box passed · Continue to pit exit';
    const lateral = pit.boxOffsetError < -0.64 ? 'Move right onto the marks'
      : pit.boxOffsetError > 0.64 ? 'Move left onto the marks' : 'Stop on the marks';
    return `${label} · ${lateral}${boxDistance > 1 ? ` in ${Math.ceil(boxDistance)} m` : ''}`;
  }

  public applyPreset(preset: Exclude<GraphicsPreset, 'custom'>): void {
    const next = { ...graphicsPreset(preset), showPerfOverlay: this.graphicsSettings.showPerfOverlay };
    this.applyGraphics(next);
  }
}
