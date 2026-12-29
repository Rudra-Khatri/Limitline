import { clamp, smoothstep } from '../core/math';

const BANDS = ['engine_idle', 'engine_low', 'engine_mid', 'engine_high', 'engine_off'] as const;
const REFERENCE = [1200, 3000, 5500, 8000, 5500];
type Loop = { source: AudioBufferSourceNode; level: GainNode };

function mix(loop: Loop | undefined, rate: number, gain: number, now: number): void {
  if (!loop) return;
  loop.source.playbackRate.setTargetAtTime(rate, now, .022);
  loop.level.gain.setTargetAtTime(gain, now, .026);
}

/** Continuous player layers. Each file can independently fall back to the procedural mixer. */
export class GT3AudioEngine {
  private readonly bands: (Loop | undefined)[] = new Array(BANDS.length);
  private readonly requests = new AbortController();
  private readonly loops: Loop[] = [];
  private readonly scrubFilter: BiquadFilterNode;
  private whine?: Loop;
  private scrub?: Loop;
  private rumble?: Loop;
  shift?: AudioBuffer;

  constructor(private readonly ctx: AudioContext, exhaust: AudioNode, gearbox: AudioNode, contact: AudioNode) {
    this.scrubFilter = ctx.createBiquadFilter();
    this.scrubFilter.type = 'bandpass';
    this.scrubFilter.Q.value = 1.15;
    this.scrubFilter.connect(contact);
    BANDS.forEach((name, index) => {
      void this.loadLoop(name, exhaust).then(loop => { this.bands[index] = loop; });
    });
    void this.loadLoop('trans_whine', gearbox).then(loop => { this.whine = loop; });
    void this.loadLoop('tyre_scrub', this.scrubFilter).then(loop => { this.scrub = loop; });
    void this.loadLoop('kerb_rumble', contact).then(loop => { this.rumble = loop; });
    void this.load('shift_clunk').then(buffer => { this.shift = buffer; });
  }

  private async load(name: string): Promise<AudioBuffer | undefined> {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}audio/gt3/${name}.ogg`, { signal: this.requests.signal });
      if (response.ok) return await this.ctx.decodeAudioData(await response.arrayBuffer());
    } catch {
      // Offline, interrupted and unsupported Vorbis decodes all use the same fallback.
    }
  }

  private async loadLoop(name: string, destination: AudioNode): Promise<Loop | undefined> {
    const buffer = await this.load(name);
    if (!buffer || this.requests.signal.aborted) return;
    const level = this.ctx.createGain();
    level.gain.value = 0;
    level.connect(destination);
    const layer = { source: this.start(buffer, level), level };
    this.loops.push(layer);
    return layer;
  }

  private start(buffer: AudioBuffer, level: GainNode): AudioBufferSourceNode {
    const source = this.ctx.createBufferSource();
    source.loop = true;
    source.buffer = buffer;
    source.connect(level);
    source.start();
    return source;
  }

  engine(rpm: number, load: number, pitch: number, level: number, now: number): number {
    const lower = rpm < 3000 ? 0 : rpm < 5500 ? 1 : 2;
    const blend = smoothstep(REFERENCE[lower], REFERENCE[lower + 1], rpm) * Math.PI / 2;
    const coast = smoothstep(2000, 4800, rpm) * (1 - smoothstep(.04, .52, load)) * Math.PI / 2;
    const throttle = Math.cos(coast);
    let coverage = 0;
    for (let i = 0; i < this.bands.length; i++) {
      const loop = this.bands[i];
      if (!loop) continue;
      let weight = 0;
      if (i === 4) weight = Math.sin(coast);
      else if (i === lower) weight = Math.cos(blend) * throttle;
      else if (i === lower + 1) weight = Math.sin(blend) * throttle;
      coverage += weight * weight;
      mix(loop, clamp(rpm * pitch / REFERENCE[i], .2, 3), weight * level * .42, now);
    }
    // Keep each car's cylinder count, firing order, and airbox clearly in front;
    // the shared GT3 recording supplies natural exhaust grain underneath.
    return Math.sqrt(Math.max(.56, 1 - .44 * coverage));
  }

  transmission(speed: number, load: number, pitch: number, volume: number, now: number): void {
    const frequency = (255 + 21 * speed) * (1 + .035 * load) * pitch;
    mix(this.whine, frequency / 1050, volume * 1.8, now);
  }

  get hasWhine(): boolean { return !!this.whine; }
  get hasScrub(): boolean { return !!this.scrub; }
  get hasRumble(): boolean { return !!this.rumble; }

  tyres(slip: number, kerb: number, speed: number, pitch: number, now: number): void {
    this.scrubFilter.frequency.setTargetAtTime((445 + 1510 * slip) * pitch, now, .038);
    mix(this.scrub, (.73 + .53 * slip) * pitch, slip * (.24 + .68 * slip), now);
    mix(this.rumble, clamp(speed / 28, .45, 2.6) * pitch, kerb * .85, now);
  }

  reset(): void {
    for (const loop of this.loops) {
      const { source, level } = loop;
      source.stop();
      source.disconnect();
      level.gain.setValueAtTime(0, this.ctx.currentTime);
      loop.source = this.start(source.buffer!, level);
    }
  }

  dispose(): void {
    this.requests.abort();
    for (const loop of this.loops) {
      loop.source.stop();
      loop.source.disconnect();
      loop.level.disconnect();
    }
    this.scrubFilter.disconnect();
    this.loops.length = 0;
  }
}
