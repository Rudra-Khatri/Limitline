import { GT3AudioEngine } from './audioEngine';
import { gtCycles, gtMix, referenceRpm } from './gtEngine';
import { gtContactPressure } from '../physics/contactMetrics';
import { clamp, smoothstep } from '../core/math';
import type { AudioSettings, CameraMode, VehicleTelemetry } from '../core/types';
import { GT_R_SPEC, type VehiclePhysicalSpec } from '../physics/vehicleConfig';
import type { TrackSpline } from '../track/trackSpline';
import { combustionState, createCombustion, createPropagation, enginePropagation, type AcousticListener } from './engineAcoustics';
import {
  createExhaustStep, createTone, type ExhaustStepInput, createExhaustVoiceState, dynamicEngineTone, engineAcousticProfile, stepExhaustVoice,
  type EngineAcousticProfile, type ExhaustBurstEvent, type ExhaustVoiceState,
} from './exhaustAcoustics';
import { createDrivingAcoustics, drivingAcoustics } from './drivingAcoustics';

const PIT_SAMPLES = ['radio-box', 'radio-limiter', 'radio-exit', 'jack', 'wheel-gun'] as const;
const MAX_OPPONENT_VOICES = 5;
const MIX_INTERVAL = 1 / 30;
type PitSample = typeof PIT_SAMPLES[number];
export type PitRadio = Extract<PitSample, `radio-${string}`>;

type Pulse = { source: AudioBufferSourceNode; gain: GainNode };
type Noise = { filter: BiquadFilterNode; gain: GainNode };

type EngineVoice = {
  model?: string;
  layers: { source: AudioBufferSourceNode; level: GainNode }[];
  lowpass: BiquadFilterNode;
  chestEQ: BiquadFilterNode;
  barkEQ: BiquadFilterNode;
  bass: BiquadFilterNode;
  ignition: GainNode;
  exhaustState: ExhaustVoiceState;
  lastUpdateAt?: number;
  roarNoise?: Noise;
  turboOsc?: OscillatorNode;
  turboGain?: GainNode;
  gearWhineOsc?: OscillatorNode;
  gearWhineGain?: GainNode;
  output: GainNode;
  propagation: BiquadFilterNode;
  ground: DelayNode;
  groundGain: GainNode;
  pan: StereoPannerNode;
  tyres?: { rolling: Noise; scrub: Noise; pan: StereoPannerNode };
};

type Reflection = { delay: DelayNode; level: GainNode; pan: StereoPannerNode };

export interface AudioScene extends AcousticListener {
  opponents: readonly VehicleTelemetry[];
  wetness?: number;
  drivenSpeed?: number;
}

function gain(ctx: AudioContext, volume: number, dest: AudioNode): GainNode {
  const node = ctx.createGain();
  node.gain.value = volume;
  node.connect(dest);
  return node;
}

function filter(ctx: AudioContext, type: BiquadFilterType, hz: number, q: number, dest: AudioNode): BiquadFilterNode {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.frequency.value = hz;
  node.Q.value = q;
  node.connect(dest);
  return node;
}

function tune(param: AudioParam, value: number, now: number, smoothing = 0.03): void {
  param.setTargetAtTime(value, now, smoothing);
}

function makeBoomBuffer(ctx: BaseAudioContext): AudioBuffer {
  const len = 0.28;
  return makeSignalBuffer(ctx, len, t => {
    const phi = 2 * Math.PI * ((142 / 18) * (1 - Math.exp(-18 * t)) + 36 * t);
    const attack = smoothstep(0, 0.003, t);
    const decay = Math.exp(-t * 11.5) * (1 - smoothstep(0.22, len, t));
    const rumble = (Math.random() * 2 - 1) * 0.22;
    const body = Math.sin(phi) + 0.36 * Math.sin(2 * phi) + rumble;
    return Math.tanh(body * 2.9) * attack * decay;
  });
}

function makeCrackBuffer(ctx: BaseAudioContext): AudioBuffer {
  const len = 0.095;
  return makeSignalBuffer(ctx, len, t => {
    const phi = 2 * Math.PI * ((780 / 55) * (1 - Math.exp(-55 * t)) + 160 * t);
    const attack = smoothstep(0, 0.0012, t);
    const decay = Math.exp(-t * 36) * (1 - smoothstep(0.072, len, t));
    const snap = (Math.random() * 2 - 1) * (0.85 + 0.45 * Math.exp(-t * 120));
    return Math.tanh((Math.sin(phi) * 0.65 + snap * 0.9) * 3.4) * attack * decay;
  });
}

function makeNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * 3.2), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let brown = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    brown = 0.974 * brown + 0.026 * white;
    data[i] = clamp(white * 0.45 + brown * 1.45, -1, 1) * Math.min(1, i / 64, (data.length - i - 1) / 64);
  }
  return buffer;
}

function makeSignalBuffer(ctx: BaseAudioContext, seconds: number, signal: (time: number) => number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.round(seconds * ctx.sampleRate), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = signal(i / ctx.sampleRate);
  return buffer;
}

function makePinkNoise(ctx: BaseAudioContext): AudioBuffer {
  // Octave bands updated at progressively lower rates approximate a 1/f spectrum.
  const octaves = new Float32Array(12);
  let sample = 0;
  let sum = 0;
  return makeSignalBuffer(ctx, 3.2, t => {
    const next = ++sample;
    const changed = 31 - Math.clz32(next & -next);
    if (changed < octaves.length) {
      const value = Math.random() * 2 - 1;
      sum += value - octaves[changed];
      octaves[changed] = value;
    }
    const seam = Math.min(1, t * 500, Math.max(0, (3.2 - t) * 500));
    return (sum + Math.random() * 2 - 1) * 0.077 * seam;
  });
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private settings: AudioSettings;
  private master!: GainNode;
  private engineBus!: GainNode;
  private tyreBus!: GainNode;
  private ambienceBus!: GainNode;
  private tyreFader!: GainNode;
  private contactPan!: StereoPannerNode;
  private windFader!: GainNode;
  private cameraFilter!: BiquadFilterNode;
  private noiseBuffer!: AudioBuffer;
  private modulation!: AudioBuffer;
  private boomBuffer!: AudioBuffer;
  private crackBuffer!: AudioBuffer;
  private readonly gtBuffers = new Map<string, AudioBuffer[]>();

  private driver!: EngineVoice;
  private samples!: GT3AudioEngine;
  private shiftCutUntil = 0;
  private readonly spatial = createPropagation();
  private readonly onboard = { pan: 0, pitch: 1, level: 1, lowpass: 14500, exhaust: .95, groundLevel: 0, groundDelay: .001 };
  private readonly contacts = createDrivingAcoustics();
  private readonly pressure = { lateral: 0, braking: 0, total: 0 };
  private readonly combustion = createCombustion();
  private readonly weights = [0, 0, 0];
  private readonly exhaustStep = createExhaustStep();
  private readonly tone = createTone();
  private readonly stepInput: ExhaustStepInput;
  private readonly selected: VehicleTelemetry[] = [];
  private readonly priorities = new Float64Array(MAX_OPPONENT_VOICES);
  private readonly opponentSpecs = new WeakMap<VehicleTelemetry, VehiclePhysicalSpec>();
  private readonly specProfiles = new WeakMap<VehiclePhysicalSpec, EngineAcousticProfile>();
  private reflections: Reflection[] = [];
  private opponentVoices: EngineVoice[] = [];
  private readonly voicedOpponents: (VehicleTelemetry | undefined)[] = [];
  private road!: Noise;
  private scrub!: Noise;
  private tyreLoad!: Noise;
  private groan!: Noise;
  private tyreSlide!: Noise;
  private tyreSqueal!: Noise;
  private tread!: Noise;
  private treadPulse!: Pulse;
  private gravel!: Noise;
  private grass!: Noise;
  private kerb!: Noise;
  private kerbPulse!: Pulse;
  private brakeFriction!: Noise;
  private spray!: Noise;
  private suspension!: Noise;
  private floorScrape!: Noise;
  private collisionScrape!: Noise;
  private collisionPan!: StereoPannerNode;
  private wind!: Noise;
  private startingEngine = false;
  private starterAt = -Infinity;
  private wasBottoming = false;
  private lastImpact = -1;
  private heardImpacts = new WeakSet<NonNullable<VehicleTelemetry['impact']>>();
  private nextMixAt = 0;
  private retryResumeAt = 0;
  private resumePending = false;
  private readonly hits = new Set<AudioBufferSourceNode>();
  private lastMasterGain = 0;

  private readonly pitSamples = new Map<PitSample, AudioBuffer>();
  private readonly pitSources = new Set<AudioBufferSourceNode>();
  private radioEndsAt = 0;

  constructor(settings: AudioSettings, private readonly spec = GT_R_SPEC, private readonly track?: Pick<TrackSpline, 'getSampleAtS'>) {
    this.settings = { ...settings };
    this.stepInput = {
      rpm: 0, throttle: 0, ignition: 0, speedMs: 0, wheelspin: 0,
      gear: 0, dt: 0, now: 0, profile: this.profileFor(spec),
    };
  }

  public async resume(): Promise<void> {
    if (!this.ctx) this.init();
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed' || this.resumePending) return;
    this.resumePending = true;
    try {
      await ctx.resume();
      if (this.ctx === ctx) this.nextMixAt = 0;
    } catch {
      // A browser interruption can defer audio until the next interaction.
    } finally {
      this.resumePending = false;
    }
  }

  public reset(): void {
    this.startingEngine = false;
    this.starterAt = -Infinity;
    for (const source of this.pitSources) source.stop();
    this.pitSources.clear();
    for (const hit of this.hits) {
      hit.stop();
      hit.disconnect();
    }
    this.hits.clear();
    this.shiftCutUntil = 0;
    this.radioEndsAt = 0;
    this.wasBottoming = false;
    if (this.ctx) {
      this.samples.reset();
      this.setMasterGain(0, this.ctx.currentTime);
      this.driver.exhaustState = createExhaustVoiceState();
      this.driver.lastUpdateAt = undefined;
      for (const voice of this.opponentVoices) {
        voice.exhaustState = createExhaustVoiceState();
        voice.lastUpdateAt = undefined;
      }
    }
    this.lastImpact = -1;
    this.heardImpacts = new WeakSet();
    if (this.ctx) tune(this.collisionScrape.gain.gain, 0, this.ctx.currentTime, 0.02);
    this.nextMixAt = 0;
    this.voicedOpponents.length = 0;
  }

  public startEngine(): void {
    this.startingEngine = !this.settings.muted;
  }

  public prepareOpponents(count: number): void {
    if (!this.ctx) return;
    const voices = Math.min(count, MAX_OPPONENT_VOICES);
    while (this.opponentVoices.length < voices) {
      const voice = this.voice(true);
      const pan = this.ctx.createStereoPanner();
      pan.connect(this.tyreBus);
      voice.tyres = {
        pan,
        rolling: this.noise('bandpass', 420, 0.7, pan),
        scrub: this.noise('bandpass', 1270, 0.92, pan),
      };
      this.opponentVoices.push(voice);
    }
  }

  public identifyOpponent(car: VehicleTelemetry, spec: VehiclePhysicalSpec): void {
    this.opponentSpecs.set(car, spec);
  }

  private playPitSample(name: PitSample, level: number, pan = 0, pitch = 1, delay = 0): AudioBufferSourceNode | undefined {
    const ctx = this.ctx;
    const buffer = this.pitSamples.get(name);
    if (!ctx || ctx.state !== 'running' || this.settings.muted || !buffer) return;
    const source = ctx.createBufferSource();
    const output = gain(ctx, level, this.cameraFilter);
    const stereo = ctx.createStereoPanner();
    stereo.pan.value = pan;
    stereo.connect(output);
    source.buffer = buffer;
    source.playbackRate.value = pitch;
    source.connect(stereo);
    this.pitSources.add(source);
    source.onended = () => {
      source.disconnect();
      stereo.disconnect();
      output.disconnect();
      this.pitSources.delete(source);
    };
    source.start(ctx.currentTime + delay);
    return source;
  }

  public radioCue(cue: PitRadio): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const delay = Math.max(0, this.radioEndsAt - now);
    if (delay > 2) return;
    const source = this.playPitSample(cue, 1.25, 0, 1, delay);
    if (source?.buffer) this.radioEndsAt = now + delay + source.buffer.duration;
  }

  public pitServiceCue(previous: number, progress: number): void {
    for (const point of [0.12, 0.86]) {
      if (previous < point && progress >= point) this.playPitSample('jack', 0.7 * this.settings.ambienceVolume);
    }
    for (const point of [0.18, 0.66]) {
      if (previous >= point || progress < point) continue;
      for (let wheel = 0; wheel < 4; wheel++) {
        const pan = wheel % 2 ? 0.48 : -0.48;
        this.playPitSample('wheel-gun', 0.5 * this.settings.ambienceVolume, pan, 1.6 + wheel * 0.13, wheel * 0.038);
      }
    }
  }

  private engineLevel(now: number): number {
    return this.settings.engineVolume * .84 * (now < this.radioEndsAt ? .45 : 1);
  }

  public applySettings(settings: AudioSettings): void {
    this.settings = { ...settings };
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (settings.muted) this.setMasterGain(0, now);
    tune(this.engineBus.gain, this.engineLevel(now), now);
    tune(this.tyreBus.gain, settings.tyresVolume, now);
    tune(this.ambienceBus.gain, settings.ambienceVolume, now);
  }

  private loop(buffer: AudioBuffer, dest: AudioNode, offset = 0): AudioBufferSourceNode {
    const source = this.ctx!.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(dest);
    source.start(0, offset);
    return source;
  }

  private pulse(dest: AudioParam): Pulse {
    const level = this.ctx!.createGain();
    level.gain.value = 0;
    level.connect(dest);
    return { source: this.loop(this.modulation, level), gain: level };
  }

  private noise(type: BiquadFilterType, hz: number, q: number, dest: AudioNode, buffer = this.noiseBuffer): Noise {
    const ctx = this.ctx!;
    const output = gain(ctx, 0, dest);
    const band = filter(ctx, type, hz, q, output);
    this.loop(buffer, band, Math.random() * buffer.duration);
    return { filter: band, gain: output };
  }

  private profileFor(spec: VehiclePhysicalSpec): EngineAcousticProfile {
    let cached = this.specProfiles.get(spec);
    if (!cached) {
      cached = engineAcousticProfile(spec);
      this.specProfiles.set(spec, cached);
    }
    return cached;
  }

  private voice(isRemote = false, spec = this.spec): EngineVoice {
    const ctx = this.ctx!;
    const profile = this.profileFor(spec);
    const pan = ctx.createStereoPanner();
    pan.connect(this.engineBus);
    const propagation = filter(ctx, 'lowpass', 14500, 0.63, pan);
    const output = gain(ctx, 0, propagation);
    const groundGain = gain(ctx, 0, propagation);
    const ground = ctx.createDelay(0.04);
    ground.connect(groundGain);
    output.connect(ground);

    const ignition = gain(ctx, 1, output);
    const saturation = ctx.createWaveShaper();
    saturation.oversample = isRemote ? 'none' : '2x';
    saturation.connect(ignition);
    const bass = filter(ctx, 'lowshelf', 88, 0.72, saturation);
    const barkEQ = filter(ctx, 'peaking', profile.barkHz, 1.05, bass);
    const chestEQ = filter(ctx, 'peaking', profile.chestHz, 1.1, barkEQ);
    const lowpass = filter(ctx, 'lowpass', 3200, 0.65, chestEQ);
    const voice: EngineVoice = {
      layers: [],
      lowpass,
      chestEQ,
      barkEQ,
      bass,
      ignition,
      exhaustState: createExhaustVoiceState(),
      output,
      propagation,
      ground,
      groundGain,
      pan,
    };
    if (!isRemote) {
      const roarNoise = this.noise('bandpass', 680, 0.85, saturation);

      const turboGain = gain(ctx, 0, output);
      const turboOsc = ctx.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.connect(turboGain);
      turboOsc.start();

      const gearWhineGain = gain(ctx, 0, output);
      const gearWhineOsc = ctx.createOscillator();
      gearWhineOsc.type = 'triangle';
      gearWhineOsc.connect(gearWhineGain);
      gearWhineOsc.start();

      Object.assign(voice, {
        roarNoise,
        turboOsc, turboGain,
        gearWhineOsc, gearWhineGain,
      });
    }
    return voice;
  }

  private attachGt(voice: EngineVoice, spec: VehiclePhysicalSpec, remote: boolean, rate: number) {
    if (voice.model === spec.id) return;
    const ctx = this.ctx!;
    let buffers = this.gtBuffers.get(spec.id);
    if (!buffers) {
      buffers = gtCycles(spec, ctx.sampleRate).map(pcm => {
        const buffer = ctx.createBuffer(1, pcm.length, ctx.sampleRate);
        buffer.getChannelData(0).set(pcm);
        return buffer;
      });
      this.gtBuffers.set(spec.id, buffers);
    }
    for (const layer of voice.layers) {
      layer.source.stop();
      layer.source.disconnect();
      layer.level.disconnect();
    }
    // Start the paths on the same crank angle, independently for each opponent.
    const offset = remote ? Math.random() * buffers[0].duration : 0;
    const when = ctx.currentTime + .008;
    voice.model = spec.id;
    voice.layers = buffers.map(buffer => {
      const level = gain(ctx, 0, voice.lowpass);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(level);
      source.playbackRate.value = rate;
      source.start(when, offset);
      return { source, level };
    });
  }

  private init(): void {
    const AudioCtx =
      window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = (this.ctx = new AudioCtx({ latencyHint: 'balanced' }));
    void Promise.allSettled(PIT_SAMPLES.map(async name => {
      const response = await fetch(`${import.meta.env.BASE_URL}assets/audio/pit/${name}.mp3`);
      if (response.ok) this.pitSamples.set(name, await ctx.decodeAudioData(await response.arrayBuffer()));
    }));

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 11;
    compressor.ratio.value = 3.2;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.11;
    // Preserve the compressor's attack while rounding off occasional combined
    // peaks from nearby engines, exhaust bangs and impacts.
    const ceiling = ctx.createWaveShaper();
    ceiling.curve = Float32Array.from({ length: 4097 }, (_, i) => {
      const sample = i / 2048 - 1;
      const magnitude = Math.abs(sample);
      return magnitude <= 0.78 ? sample : Math.sign(sample) * (0.78 + 0.18 * Math.tanh((magnitude - 0.78) / 0.18));
    });
    ceiling.connect(ctx.destination);
    compressor.connect(ceiling);

    this.master = gain(ctx, 0, compressor);
    this.cameraFilter = filter(ctx, 'lowpass', 18500, 0.55, this.master);
    this.engineBus = gain(ctx, this.engineLevel(ctx.currentTime), this.cameraFilter);
    this.tyreBus = gain(ctx, this.settings.tyresVolume, this.cameraFilter);
    this.ambienceBus = gain(ctx, this.settings.ambienceVolume, this.cameraFilter);
    this.contactPan = ctx.createStereoPanner();
    this.contactPan.connect(this.tyreBus);
    this.tyreFader = gain(ctx, 1, this.contactPan);
    this.collisionPan = ctx.createStereoPanner();
    this.collisionPan.connect(this.cameraFilter);
    this.windFader = gain(ctx, 1, this.ambienceBus);

    this.noiseBuffer = makeNoiseBuffer(ctx);
    this.modulation = makeSignalBuffer(ctx, 1, t => Math.sin(2 * Math.PI * t));
    this.boomBuffer = makeBoomBuffer(ctx);
    this.crackBuffer = makeCrackBuffer(ctx);

    this.driver = this.voice(false);
    this.attachGt(this.driver, this.spec, false, this.spec.idleRpm / referenceRpm);
    this.samples = new GT3AudioEngine(ctx, this.driver.lowpass, this.driver.output, this.tyreFader);
    if (this.track) {
      this.reflections = [-1, 1].map(side => {
        const pan = ctx.createStereoPanner();
        pan.pan.value = side * 0.7;
        pan.connect(this.engineBus);
        const level = gain(ctx, 0, pan);
        const wallFilter = filter(ctx, 'lowpass', 3800, 0.65, level);
        const delay = ctx.createDelay(0.32);
        delay.connect(wallFilter);
        this.driver.output.connect(delay);
        return { delay, level, pan };
      });
    }
    this.road = this.noise('bandpass', 260, 0.75, this.tyreFader);
    this.tyreLoad = this.noise('bandpass', 155, 1.35, this.tyreFader);
    this.groan = this.noise('lowpass', 260, 1.7, this.tyreFader);
    this.scrub = this.noise('bandpass', 1180, 1.1, this.tyreFader);
    this.tyreSlide = this.noise('bandpass', 490, 0.8, this.tyreFader);
    this.tyreSqueal = this.noise('bandpass', 1900, 2.8, this.tyreFader);
    this.tread = this.noise('lowpass', 210, 0.76, this.tyreFader);
    this.treadPulse = this.pulse(this.tread.gain.gain);
    this.gravel = this.noise('bandpass', 720, 0.75, this.tyreFader);
    this.grass = this.noise('lowpass', 360, 1.0, this.tyreFader);
    const kerbGate = gain(ctx, 0.75, this.tyreFader);
    this.kerb = this.noise('lowpass', 240, 1.3, kerbGate);
    this.kerbPulse = this.pulse(kerbGate.gain);
    this.kerbPulse.gain.gain.value = 0.36;
    this.brakeFriction = this.noise('highpass', 2120, 0.62, this.tyreFader);
    this.suspension = this.noise('lowpass', 138, 0.67, this.tyreFader);
    this.spray = this.noise('bandpass', 1240, 0.56, this.tyreFader);
    this.floorScrape = this.noise('bandpass', 1240, 0.9, this.tyreFader);
    this.collisionScrape = this.noise('bandpass', 1950, 1.1, this.collisionPan);
    this.wind = this.noise('bandpass', 400, 0.72, this.windFader, makePinkNoise(ctx));
  }

  private noiseHit(
    dest: AudioNode,
    hz: number,
    volume: number,
    decay: number,
    type: BiquadFilterType = 'bandpass',
    q = 0.95,
    delay = 0,
    cap = 14,
  ): void {
    if (volume < 0.002 || this.hits.size >= cap) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime + delay;
    const envelope = gain(ctx, 0, dest);
    envelope.gain.setValueAtTime(0, now);
    envelope.gain.linearRampToValueAtTime(volume, now + 0.004);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + decay);
    const band = filter(ctx, type, hz, q, envelope);
    const sound = ctx.createBufferSource();
    sound.buffer = this.noiseBuffer;
    sound.connect(band);
    sound.start(now, Math.random() * (this.noiseBuffer.duration - decay));
    sound.stop(now + decay + 0.02);
    this.hits.add(sound);
    sound.onended = () => {
      this.hits.delete(sound);
      sound.disconnect();
      band.disconnect();
      envelope.disconnect();
    };
  }

  private playBufferHit(
    dest: AudioNode,
    buffer: AudioBuffer,
    volume: number,
    rate: number,
    filterType: BiquadFilterType,
    hz: number,
    q: number,
    when: number,
    cap: number,
  ): void {
    if (volume < 0.003 || this.hits.size >= cap) return;
    const ctx = this.ctx!;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = clamp(rate, 0.55, 1.8);
    const output = gain(ctx, volume, dest);
    const shaped = filter(ctx, filterType, hz, q, output);
    source.connect(shaped);
    this.hits.add(source);
    source.onended = () => {
      this.hits.delete(source);
      source.disconnect();
      shaped.disconnect();
      output.disconnect();
    };
    source.start(when);
  }

  private playExhaustBurst(
    voice: EngineVoice,
    burst: ExhaustBurstEvent,
    profile: EngineAcousticProfile,
    now: number,
    isPlayer: boolean,
  ): void {
    const cap = isPlayer ? 28 : 12;
    const when = now + burst.delaySec;
    const intensity = burst.intensity * .32 * (isPlayer ? 1 : 0.72);

    switch (burst.kind) {
      case 'downshift-boom':
        this.playBufferHit(voice.output, this.boomBuffer, 1.05 * intensity,
          profile.boomPitch * (0.94 + Math.random() * 0.12), 'lowpass', 320, 0.85, when, cap);
        this.playBufferHit(voice.output, this.crackBuffer, 0.68 * intensity,
          0.90 + Math.random() * 0.25, 'bandpass', 1020 + Math.random() * 620, 1.1, when, cap);
        this.noiseHit(voice.output, 1850, 0.34 * intensity, 0.036, 'bandpass', 1.1, burst.delaySec, cap);
        break;
      case 'limiter-bang':
        this.playBufferHit(voice.output, this.boomBuffer, 0.84 * intensity,
          profile.boomPitch * (1.02 + Math.random() * 0.22), 'lowpass', 390, 0.85, when, cap);
        this.playBufferHit(voice.output, this.crackBuffer, 0.90 * intensity,
          0.96 + Math.random() * 0.34, 'bandpass', 1280 + Math.random() * 900, 1.25, when, cap);
        this.noiseHit(voice.output, 440 + Math.random() * 240, 0.42 * intensity, 0.085, 'bandpass', 1.55, burst.delaySec, cap);
        break;
      case 'upshift-crack':
        if (isPlayer) this.noiseHit(voice.output, 155, 0.45 * intensity, 0.055, 'lowpass', 1.8, burst.delaySec, cap);
        this.playBufferHit(voice.output, this.boomBuffer, 0.62 * intensity,
          profile.boomPitch * 1.16, 'lowpass', 360, 0.85, when, cap);
        this.playBufferHit(voice.output, this.crackBuffer, 0.80 * intensity,
          1.05 + Math.random() * 0.25, 'bandpass', 1520 + Math.random() * 720, 1.15, when, cap);
        break;
      case 'pop':
        this.playBufferHit(voice.output, this.boomBuffer, 0.56 * intensity,
          profile.boomPitch * (1.04 + Math.random() * 0.24), 'lowpass', 410, 0.85, when, cap);
        this.playBufferHit(voice.output, this.crackBuffer, 0.68 * intensity,
          0.94 + Math.random() * 0.36, 'bandpass', 1120 + Math.random() * 1050, 1.3, when, cap);
        break;
      case 'crackle':
        this.playBufferHit(voice.output, this.crackBuffer, 0.46 * intensity,
          1.05 + Math.random() * 0.45, 'bandpass', 1420 + Math.random() * 1250, 1.45, when, cap);
        this.noiseHit(voice.output, 520 + Math.random() * 340, 0.24 * intensity, 0.048, 'bandpass', 1.75, burst.delaySec, cap);
        break;
    }
  }

  private updateVoice(
    voice: EngineVoice, car: VehicleTelemetry, pitch: number, now: number,
    spec: VehiclePhysicalSpec, exhaustDirection: number, wheelspin = 0, interior = false, drivenSpeed = car.speedMs,
  ): void {
    const isPlayer = voice === this.driver;
    const profile = this.profileFor(spec);
    const shaftRpm = clamp(car.rpm, spec.idleRpm, spec.limiterRpm + 300);
    this.attachGt(voice, spec, !isPlayer, shaftRpm * pitch / referenceRpm);
    const { rpm, throttle, ignition } = combustionState(car, spec, this.combustion);
    if (this.startingEngine && isPlayer && voice.layers.length) {
      this.startingEngine = false;
      if (car.speedMs < 3 && ignition > 0) this.starterAt = now;
    }
    const starting = isPlayer ? now - this.starterAt : Infinity;
    const catchRev = smoothstep(0.04, 0.24, starting) * (1 - smoothstep(0.29, 0.79, starting));

    const dt = voice.lastUpdateAt !== undefined ? clamp(now - voice.lastUpdateAt, 0.005, 0.1) : MIX_INTERVAL;
    voice.lastUpdateAt = now;

    const previousGear = voice.exhaustState.lastGear;
    if (isPlayer && previousGear && previousGear > 0 && car.gear > 0 && previousGear !== car.gear) {
      this.shiftCutUntil = now + .052;
      this.playBufferHit(voice.output, this.samples.shift ?? this.boomBuffer, .53,
        pitch * (.97 + .06 * Math.random()), 'lowpass', 7200, .7, now, 36);
    }
    const input = this.stepInput;
    input.rpm = rpm;
    input.throttle = throttle;
    input.ignition = ignition;
    input.speedMs = car.speedMs;
    input.wheelspin = wheelspin;
    input.gear = car.gear;
    input.gtTopGear = car.gear === spec.gearRatios.length && !car.pitLimiterActive;
    input.dt = dt;
    input.now = now;
    input.profile = profile;
    const exhaustStep = stepExhaustVoice(voice.exhaustState, input, this.exhaustStep);
    for (let i = 0; i < exhaustStep.bursts.length; i++) {
      this.playExhaustBurst(voice, exhaustStep.bursts[i], profile, now, isPlayer);
    }

    if (isPlayer && exhaustStep.bovStrength > 0.12 && profile.turboLevel > 0) {
      const bov = exhaustStep.bovStrength * profile.turboLevel * .45;
      this.noiseHit(voice.output, 2950, 0.26 * bov, 0.09, 'bandpass', 2.4, 0, 28);
      if (bov > 0.38) {
        this.noiseHit(voice.output, 2450, 0.17 * bov, 0.065, 'bandpass', 2.7, 0.048, 28);
      }
    }

    // A traction-control cut softens the engine note without firing a rev-limiter or lift-off effect.
    const tractionCut = car.tractionControlCut ?? 0;
    const toneThrottle = throttle * (1 - 0.22 * exhaustStep.topSpeedBlend) * (1 - 0.55 * tractionCut);
    const tone = dynamicEngineTone(
      car.rpm, rpm, toneThrottle, ignition * (1 - 0.38 * tractionCut), car.speedMs,
      exhaustStep.blipEnvelope, exhaustStep.limiterActive, exhaustStep.burnoutIntensity, profile, now, this.tone,
    );

    const mixRpm = Math.max(rpm, 0.18 * catchRev);
    const mixThrottle = Math.max(tone.effectiveThrottle, 0.62 * catchRev);
    const weights = gtMix(mixThrottle, mixRpm, interior, this.weights);
    const rate = (shaftRpm + catchRev * 950) * pitch / referenceRpm;
    const startGain = smoothstep(0, 0.18, starting) * (1 + 0.26 * catchRev);
    const level = (0.72 + 0.34 * Math.sqrt(mixThrottle) + 0.14 * exhaustStep.blipEnvelope)
      * exhaustDirection * (1 - 0.22 * exhaustStep.topSpeedBlend);

    const shiftCut = isPlayer && now < this.shiftCutUntil;
    tune(voice.ignition.gain, startGain * tone.ignitionGain * (shiftCut ? .23 : 1), now,
      shiftCut || exhaustStep.limiterActive > .1 ? .004 : .018);
    tune(voice.lowpass.frequency, 1250 + 2700 * rpm + 2300 * mixThrottle, now, exhaustStep.blipEnvelope > 0.05 ? 0.010 : 0.028);
    tune(voice.chestEQ.frequency, profile.chestHz, now, 0.04);
    tune(voice.chestEQ.gain, tone.chestDb * .2, now, 0.028);
    tune(voice.barkEQ.frequency, profile.barkHz * (0.92 + 0.20 * rpm), now, 0.032);
    tune(voice.barkEQ.gain, tone.barkDb * .2, now, 0.028);
    tune(voice.bass.gain, tone.bassDb * .2, now, 0.032);

    const procedural = isPlayer
      ? this.samples.engine(shaftRpm + catchRev * 950, mixThrottle, pitch, level * (interior ? .78 : 1), now)
      : 1;
    for (let i = 0; i < voice.layers.length; i++) {
      const layer = voice.layers[i];
      tune(layer.level.gain, level * weights[i] * procedural, now, 0.026);
      tune(layer.source.playbackRate, rate, now, 0.022);
    }

    if (isPlayer && voice.roarNoise) {
      tune(voice.roarNoise.filter.frequency, 440 + 1650 * rpm + 420 * tone.effectiveThrottle, now, 0.032);
      tune(voice.roarNoise.gain.gain, startGain * tone.roarNoiseGain * .13 * exhaustDirection, now, 0.028);
    }
    if (isPlayer && voice.turboOsc && voice.turboGain) {
      const turboSpool = profile.hasTurbo ? voice.exhaustState.boost * profile.turboLevel : 0;
      tune(voice.turboOsc.frequency, (1650 + 3900 * voice.exhaustState.boost + 900 * rpm) * pitch, now, 0.040);
      tune(voice.turboGain.gain, turboSpool * .14 * (interior ? 0.042 : 0.068), now, 0.040);
    }
    if (isPlayer && voice.gearWhineOsc && voice.gearWhineGain) {
      const load = tone.effectiveThrottle;
      const whine = car.gear > 0 ? profile.gearWhineLevel * smoothstep(2, 40, drivenSpeed)
        * (.32 + .68 * load) * (interior ? .18 : .074) : 0;
      this.samples.transmission(drivenSpeed, load, pitch, whine, now);
      tune(voice.gearWhineOsc.frequency, (255 + drivenSpeed * 21) * (1 + .035 * load) * pitch, now);
      tune(voice.gearWhineGain.gain, this.samples.hasWhine ? 0 : whine * .45, now, .035);
    }
  }

  private applyPropagation(voice: EngineVoice, spatial: ReturnType<typeof enginePropagation>, level: number, now: number): void {
    tune(voice.pan.pan, spatial.pan, now, 0.038);
    tune(voice.output.gain, spatial.level * level, now, 0.05);
    tune(voice.propagation.frequency, spatial.lowpass, now, 0.07);
    tune(voice.ground.delayTime, spatial.groundDelay, now, 0.085);
    tune(voice.groundGain.gain, spatial.groundLevel, now, 0.085);
  }

  private reflectFromBarriers(car: VehicleTelemetry, scene: AudioScene, inside: boolean, now: number): void {
    const station = this.track?.getSampleAtS(car.trackS);
    if (!station) return;
    const { right, pos } = station;
    const { position, right: cameraRight } = scene;
    const listenerOffset = (position.x - pos.x) * right.x + (position.y - pos.y) * right.y + (position.z - pos.z) * right.z;
    const direct = Math.hypot(position.x - car.position.x, position.y - car.position.y, position.z - car.position.z);
    const alignment = right.x * cameraRight.x + right.y * cameraRight.y + right.z * cameraRight.z;
    for (let i = 0; i < this.reflections.length; i++) {
      const reflector = this.reflections[i];
      const wall = i === 0 ? station.leftBarrier : station.rightBarrier;
      const lateral = car.trackOffset + listenerOffset - 2 * wall;
      const span = listenerOffset - car.trackOffset;
      const path = Math.sqrt(Math.max(0, direct ** 2 - span ** 2) + lateral ** 2);
      const sameSide = (car.trackOffset - wall) * (listenerOffset - wall) > 0;
      const level = sameSide ? (inside ? 0.18 : 0.36) / (1 + path / 10) * (1 - smoothstep(35, 72, path)) : 0;
      tune(reflector.delay.delayTime, clamp((path - direct) / 343, 0.004, 0.31), now, 0.16);
      tune(reflector.pan.pan, alignment * (i === 0 ? -0.76 : 0.76), now, 0.09);
      tune(reflector.level.gain, level, now, 0.12);
    }
  }

  public update(car: VehicleTelemetry, cameraMode: CameraMode, paused: boolean, scene?: AudioScene): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (ctx.state !== 'running') {
      const now = performance.now();
      if (!paused && !this.settings.muted && !document.hidden && now >= this.retryResumeAt) {
        this.retryResumeAt = now + 1000;
        void this.resume();
      }
      return;
    }
    const now = ctx.currentTime;
    const silent = paused || this.settings.muted;
    this.setMasterGain(silent ? 0 : this.settings.masterVolume * .76, now);
    if (silent) {
      this.wasBottoming = false;
      tune(this.collisionScrape.gain.gain, 0, now, 0.02);
      this.driver.exhaustState.lastGear = undefined;
      this.driver.exhaustState.lastThrottle = 0;
      this.driver.exhaustState.lastRpm = 0;
      this.driver.lastUpdateAt = undefined;
      for (const voice of this.opponentVoices) {
        voice.exhaustState.lastGear = undefined;
        voice.exhaustState.lastThrottle = 0;
        voice.exhaustState.lastRpm = 0;
        voice.lastUpdateAt = undefined;
      }
      return;
    }
    if (now < this.nextMixAt) return;
    // Leave room for frame jitter so a 60 Hz render loop doesn't fall to 30 Hz.
    this.nextMixAt = now + 1 / 75;
    tune(this.engineBus.gain, this.engineLevel(now), now, 0.045);

    const interior = cameraMode === 'cockpit' || cameraMode === 'nose';
    const detached = cameraMode === 'trackside' || cameraMode === 'free';
    const player = scene && !interior
      ? enginePropagation(car, scene, this.spec, scene.wetness ?? 0, this.spatial)
      : this.onboard;
    const cutoff = cameraMode === 'cockpit' ? 5800 : interior ? 8400 : 18500;
    tune(this.cameraFilter.frequency, cutoff, now, .075);
    this.applyPropagation(this.driver, player, interior ? 1.04 : detached ? 1.05 : 1.24, now);
    if (scene) this.reflectFromBarriers(car, scene, interior, now);
    tune(this.tyreFader.gain, player.level * .70 * (interior ? 0.80 : 1), now);
    tune(this.windFader.gain, detached ? 0 : .6, now);
    const speed = clamp(car.speedMs / 92, 0, 1);
    const acoustics = drivingAcoustics(car, scene?.wetness ?? 0, this.contacts);
    this.updateVoice(this.driver, car, player.pitch, now, this.spec, player.exhaust, acoustics.wheelspin, interior, scene?.drivenSpeed);
    this.samples.tyres(acoustics.combinedSlip, acoustics.kerb, car.speedMs, player.pitch, now);
    const { x, y, z, w } = car.orientation;
    const cameraRight = scene?.right;
    const rightAlignment = cameraRight ? cameraRight.x * (1 - 2 * (y * y + z * z)) +
      cameraRight.y * 2 * (x * y + w * z) + cameraRight.z * 2 * (x * z - w * y) : 1;
    tune(this.contactPan.pan, clamp(player.pan + acoustics.surfacePan * rightAlignment * (interior ? 0.38 : 0.25), -1, 1), now, 0.065);
    tune(this.road.gain.gain, acoustics.road * 0.24 + acoustics.cornerLoad * (interior ? 0.25 : 0.2), now, 0.045);
    tune(this.road.filter.frequency, 195 + speed * 510 - acoustics.cornerLoad * 55, now);
    const slide = acoustics.wheelspin + acoustics.lockup;
    const scrub = Math.max(0, acoustics.scrub - slide * 0.64);
    // A lower register for supported turns and braking, before audible slip.
    const pressure = gtContactPressure(car, this.pressure);
    const loadLevel = pressure.total * (1 - 0.55 * Math.max(acoustics.squeal, acoustics.lockup));
    tune(this.tyreLoad.gain.gain, loadLevel * 0.43, now, 0.042);
    tune(this.tyreLoad.filter.frequency, (135 + 105 * speed + 80 * pressure.braking) * player.pitch, now, 0.05);
    tune(this.groan.gain.gain, acoustics.groan * (0.34 - 0.16 * acoustics.squeal), now, 0.040);
    tune(this.groan.filter.frequency, (220 + 270 * acoustics.groan + 90 * speed + 115 * acoustics.axleTone) * player.pitch, now, 0.045);
    tune(this.scrub.gain.gain, Math.max(scrub, acoustics.cornerLoad * .32, acoustics.combinedSlip) * (this.samples.hasScrub ? .16 : .42), now, 0.026);
    tune(this.scrub.filter.frequency, (660 + speed * 420 + acoustics.combinedSlip * 780) * player.pitch, now);
    tune(this.tyreSlide.gain.gain, (acoustics.wheelspin * 0.72 + acoustics.lockup * 0.44), now, 0.025);
    tune(this.tyreSlide.filter.frequency, (435 + speed * 370 + acoustics.wheelspin * 740) * player.pitch, now);
    const tyreSqueal = clamp(acoustics.squeal + acoustics.wheelspin * 0.52, 0, 1.15);
    tune(this.tyreSqueal.gain.gain, tyreSqueal * (this.samples.hasScrub ? .14 : interior ? .28 : .46), now, 0.028);
    tune(this.tyreSqueal.filter.frequency,
      (1470 + speed * 520 + 800 * smoothstep(0.08, 0.29, acoustics.squealAngle) + acoustics.wheelspin * 380) * player.pitch, now, 0.032);
    tune(this.tread.gain.gain, acoustics.treadPulse * 0.18, now);
    tune(this.treadPulse.source.playbackRate, clamp(acoustics.treadFrequency * player.pitch, 1, 80), now);
    tune(this.treadPulse.gain.gain, acoustics.treadPulse * 0.15, now);
    tune(this.kerb.gain.gain, acoustics.kerb * (this.samples.hasRumble ? .18 : .52), now, 0.022);
    const rib = car.wheels.find(w => w.grounded && w.kerbSpacingM)?.kerbSpacingM;
    tune(this.kerbPulse.source.playbackRate, clamp(car.speedMs / (rib ?? 1.1), 3, 120), now);
    tune(this.gravel.gain.gain, acoustics.gravel * 0.39, now, 0.026);
    tune(this.gravel.filter.frequency, 440 + speed * 1070, now);
    tune(this.grass.gain.gain, acoustics.grass * 0.29, now, 0.032);
    tune(this.suspension.gain.gain, acoustics.suspension * (interior ? 0.30 : 0.16), now, 0.018);
    tune(this.brakeFriction.gain.gain, acoustics.brakeFriction * (interior ? 0.057 : 0.084), now, 0.044);
    tune(this.brakeFriction.filter.frequency, (1680 + speed * 1240) * player.pitch, now);
    tune(this.floorScrape.gain.gain, car.bottomingOut ? speed * 0.22 : 0, now, 0.018);
    tune(this.spray.gain.gain, acoustics.spray * (interior ? 0.15 : 0.27), now, 0.065);
    tune(this.spray.filter.frequency, 790 + speed * 960, now);
    const rainAmbience = smoothstep(0.18, 0.95, scene?.wetness ?? 0) * (interior ? 0.028 : 0.045);
    const lowAir = smoothstep(140 / 3.6, 55, car.speedMs) * (interior ? 0.015 : 0.028);
    tune(this.wind.gain.gain, Math.max(rainAmbience, lowAir, acoustics.highSpeedWind * (interior ? 0.075 : 0.14)), now, 0.075);
    if (!this.wasBottoming && car.bottomingOut && speed > 0.15) {
      this.noiseHit(this.cameraFilter, 195, speed * 0.31, 0.094, 'lowpass', 0.95, 0, 36);
    }
    this.wasBottoming = car.bottomingOut;
    const hit = car.impact;
    const scrape = car.collisionScrape;
    const scrapeActive = scrape && car.time - scrape.time < 0.075;
    const collision = scrapeActive ? scrape : hit;
    if (collision && cameraRight) {
      const lateral = (collision.x - car.position.x) * cameraRight.x + (collision.z - car.position.z) * cameraRight.z;
      tune(this.collisionPan.pan, clamp(player.pan + lateral * (interior ? 0.28 : 0.16), -0.9, 0.9), now, 0.012);
    }
    tune(this.collisionScrape.gain.gain, scrapeActive ? scrape.intensity *
      (scrape.material === 'tyre' ? 0.19 : 0.34) * player.level : 0, now, scrapeActive ? 0.016 : 0.035);
    if (scrapeActive) {
      const base = scrape.material === 'tyre' ? 570 : scrape.material === 'bodywork' ? 740 :
        scrape.material === 'guardrail' ? 1550 : 920;
      tune(this.collisionScrape.filter.frequency, base + Math.min(1800, Math.abs(scrape.speedMs) * 45), now, 0.025);
    }
    if (now - this.lastImpact >= 0.055 && this.playImpact(car, this.collisionPan, player.level, 40)) this.lastImpact = now;

    const field = !detached ? .62 : 1;
    this.mixOpponents(scene, now, field * (interior ? 0.40 : detached ? 1.10 : 0.80), hit);
  }

  private playImpact(car: VehicleTelemetry, output: AudioNode, level: number, cap: number): boolean {
    const hit = car.impact;
    if (!hit || level < 0.015 || car.time - hit.time > 0.15 || this.heardImpacts.has(hit)) return false;
    this.heardImpacts.add(hit);
    const energy = 0.5 * hit.normalImpulseNs * hit.closingSpeedMs;
    const body = clamp(Math.sqrt(energy / 28000), 0.035, 0.77);
    const edge = clamp(hit.tangentialImpulseNs * hit.slidingSpeedMs / 24000, 0, 0.32);
    const rail = hit.material === 'guardrail';
    const rubber = hit.material === 'tyre';
    const gtPanel = hit.material === 'bodywork';
    this.noiseHit(output, rubber ? 170 : 128 + body * 85, body * level, 0.075 + body * 0.15, 'lowpass', 0.85, 0, cap);
    this.noiseHit(output, rail ? 2200 : rubber ? 680 : gtPanel ? 1530 : 1080,
      (body * (rail ? 0.46 : gtPanel ? 0.39 : 0.27) + edge) * level,
      rail ? 0.12 + body * 0.14 : 0.045 + body * 0.13, 'bandpass', rail ? 2.4 : 1.05, 0.003, cap);
    if (rail && body > 0.30) {
      this.noiseHit(output, 3160, body * 0.16 * level, 0.16, 'bandpass', 5.5, 0.012, cap);
    } else if (gtPanel && body > 0.30) {
      this.noiseHit(output, 2800, body * 0.14 * level, 0.044, 'bandpass', 1.8, 0.012, cap);
    }
    return true;
  }

  private setMasterGain(value: number, now: number): void {
    if (this.lastMasterGain === value) return;
    this.lastMasterGain = value;
    tune(this.master.gain, value, now, 0.04);
  }

  private mixOpponents(scene: AudioScene | undefined, now: number, volume: number,
    playerImpact: VehicleTelemetry['impact']): void {
    // Maintain only the nearest voices without sorting or copying the field.
    const selected = this.selected;
    let count = 0;
    if (scene) {
      for (let i = 0; i < scene.opponents.length; i++) {
        const car = scene.opponents[i];
        const { x, y, z } = car.position;
        const distanceSq = (x - scene.position.x) ** 2 + (y - scene.position.y) ** 2 + (z - scene.position.z) ** 2;
        const priority = distanceSq * (this.voicedOpponents.includes(car) ? .8 : 1);
        let slot = count;
        while (slot > 0 && this.priorities[slot - 1] > priority) {
          if (slot < MAX_OPPONENT_VOICES) {
            selected[slot] = selected[slot - 1];
            this.priorities[slot] = this.priorities[slot - 1];
          }
          slot--;
        }
        if (slot >= MAX_OPPONENT_VOICES) continue;
        this.priorities[slot] = priority;
        selected[slot] = car;
        if (count < MAX_OPPONENT_VOICES) count++;
      }
    }
    selected.length = count;
    this.prepareOpponents(selected.length);
    for (let i = 0; i < this.voicedOpponents.length; i++) {
      const car = this.voicedOpponents[i];
      if (car && !selected.includes(car)) {
        this.voicedOpponents[i] = undefined;
        const ex = this.opponentVoices[i].exhaustState;
        ex.lastGear = undefined;
        ex.exhaustHeat = 0;
        ex.boost = 0;
        ex.lastThrottle = 0;
        ex.lastRpm = 0;
        this.opponentVoices[i].lastUpdateAt = undefined;
      }
    }
    for (let i = 0; i < count; i++) {
      const car = selected[i];
      if (this.voicedOpponents.includes(car)) continue;
      const slot = this.voicedOpponents.indexOf(undefined);
      this.voicedOpponents[slot < 0 ? this.voicedOpponents.length : slot] = car;
    }
    let playedImpact = false;
    for (let i = 0; i < this.opponentVoices.length; i++) {
      const engine = this.opponentVoices[i];
      const car = this.voicedOpponents[i];
      if (!car || !scene) {
        tune(engine.output.gain, 0, now);
        if (engine.tyres) {
          tune(engine.tyres.rolling.gain.gain, 0, now);
          tune(engine.tyres.scrub.gain.gain, 0, now);
        }
        continue;
      }
      const spec = this.opponentSpecs.get(car) ?? this.spec;
      const spatial = enginePropagation(car, scene, spec, scene.wetness ?? 0, this.spatial);
      this.updateVoice(engine, car, spatial.pitch, now, spec, spatial.exhaust);
      this.applyPropagation(engine, spatial, volume, now);
      if (engine.tyres) {
        const patch = drivingAcoustics(car, scene.wetness ?? 0, this.contacts);
        const level = spatial.level * volume;
        if (!playedImpact && car.impact !== playerImpact) playedImpact = this.playImpact(car, engine.tyres.pan, level * 0.7, 24);
        tune(engine.tyres.pan.pan, spatial.pan, now, 0.05);
        tune(engine.tyres.rolling.gain.gain, (patch.road * 0.10 + patch.spray * 0.12) * level, now, 0.06);
        tune(engine.tyres.rolling.filter.frequency, (230 + car.speedMs * 6 + patch.spray * 580) * spatial.pitch, now);
        tune(engine.tyres.scrub.gain.gain, patch.scrub * level * 0.16, now, 0.05);
        tune(engine.tyres.scrub.filter.frequency, (920 + patch.scrub * 680) * spatial.pitch, now);
      }
    }
  }

  public dispose(): void {
    if (!this.ctx) return;
    this.samples.dispose();
    void this.ctx.close();
    this.ctx = null;
    this.reset();
    this.gtBuffers.clear();
    this.opponentVoices = [];
    this.reflections = [];
    this.pitSamples.clear();
  }
}
