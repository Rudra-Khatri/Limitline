import {
  formatRadioText,
  pickRadioMessage,
  type RadioCategory,
  type RadioMessage,
  type RadioPriority,
  type RadioTemplateVars,
} from '../career/radioLibrary';

const PRIORITY_RANK: Record<RadioPriority, number> = {
  low: 0,
  normal: 1,
  high: 2,
  critical: 3,
};

const CATEGORY_COOLDOWN_SEC: Record<RadioCategory, number> = {
  start: 60,
  lap1: 45,
  overtake: 14,
  defense: 16,
  gap: 24,
  pace: 20,
  yellow: 18,
  blue: 15,
  weather: 35,
  tyres: 40,
  fuel: 40,
  'pit-window': 45,
  'pit-call': 2,
  'pit-exit': 6,
  brakes: 35,
  stewards: 8,
  team: 35,
  finish: 4,
};

export interface ActiveRadioTransmission {
  id: string;
  category: RadioCategory;
  priority: RadioPriority;
  speaker: string;
  text: string;
  untilSec: number;
}

export class RaceRadioDirector {
  private readonly usedIds = new Set<string>();
  private readonly lastCategoryAt = new Map<RadioCategory, number>();
  private active: ActiveRadioTransmission | null = null;
  private speakerName = 'Race Engineer';
  private voiceEnabled = false;
  private audioEnabled = true;

  constructor(speakerName = 'Race Engineer') {
    this.speakerName = speakerName;
  }

  public setSpeaker(name: string): void {
    this.speakerName = name.trim() || 'Race Engineer';
  }

  public setOptions(opts: { voiceEnabled?: boolean; audioEnabled?: boolean }): void {
    if (opts.voiceEnabled !== undefined) this.voiceEnabled = opts.voiceEnabled;
    if (opts.audioEnabled !== undefined) this.audioEnabled = opts.audioEnabled;
  }

  public resetSession(): void {
    this.usedIds.clear();
    this.lastCategoryAt.clear();
    this.active = null;
  }

  public getActive(nowSec: number): ActiveRadioTransmission | null {
    if (this.active && nowSec < this.active.untilSec) return this.active;
    return null;
  }

  public get usedCount(): number {
    return this.usedIds.size;
  }

  public trigger(
    category: RadioCategory,
    nowSec: number,
    vars?: RadioTemplateVars,
    options?: { force?: boolean; exactText?: string; priority?: RadioPriority; durationSec?: number; rand?: number },
  ): ActiveRadioTransmission | null {
    const force = Boolean(options?.force);
    const lastAt = this.lastCategoryAt.get(category) ?? -Infinity;
    if (!force && nowSec - lastAt < CATEGORY_COOLDOWN_SEC[category]) return null;

    const msg: RadioMessage | undefined = options?.exactText
      ? { id: `${category}-custom`, category, priority: options.priority ?? 'high', text: options.exactText }
      : pickRadioMessage(category, this.usedIds, options?.rand ?? Math.random());
    if (!msg) return null;

    const priority = options?.priority ?? msg.priority;
    const current = this.getActive(nowSec);
    if (!force && current && PRIORITY_RANK[priority] < PRIORITY_RANK[current.priority]) {
      return null;
    }

    const text = formatRadioText(msg.text, vars);
    const durationSec = options?.durationSec ?? (priority === 'critical' ? 8 : priority === 'high' ? 7 : 5.8);
    if (!options?.exactText) this.usedIds.add(msg.id);
    this.lastCategoryAt.set(category, nowSec);
    this.active = {
      id: msg.id,
      category,
      priority,
      speaker: this.speakerName,
      text,
      untilSec: nowSec + durationSec,
    };

    if (this.audioEnabled) playVhfBeep(priority === 'critical' ? 'alert' : 'open');
    if (this.voiceEnabled) speakRadioLine(text);
    return this.active;
  }
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
    if (sharedAudioCtx.state === 'suspended') void sharedAudioCtx.resume().catch(() => {});
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Synthesizes a compact VHF race-radio squelch + tone burst without requiring external samples.
 */
export function playVhfBeep(kind: 'open' | 'close' | 'alert' = 'open'): void {
  const ctx = getAudioCtx();
  if (!ctx || ctx.state !== 'running') return;
  try {
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(kind === 'alert' ? 0.14 : 0.1, now + 0.008);
    master.gain.exponentialRampToValueAtTime(0.0001, now + (kind === 'alert' ? 0.24 : 0.13));

    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1750;
    band.Q.value = 1.9;
    band.connect(master);
    master.connect(ctx.destination);

    const osc = ctx.createOscillator();
    osc.type = 'square';
    if (kind === 'alert') {
      osc.frequency.setValueAtTime(1480, now);
      osc.frequency.setValueAtTime(1920, now + 0.09);
    } else if (kind === 'close') {
      osc.frequency.setValueAtTime(1260, now);
      osc.frequency.setValueAtTime(980, now + 0.045);
    } else {
      osc.frequency.setValueAtTime(1520, now);
      osc.frequency.setValueAtTime(1820, now + 0.04);
    }
    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.22;
    osc.connect(oscGain);
    oscGain.connect(band);
    osc.start(now);
    osc.stop(now + (kind === 'alert' ? 0.24 : 0.13));

    // Short VHF noise squelch burst
    const len = Math.max(1, Math.floor(ctx.sampleRate * 0.06));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const nGain = ctx.createGain();
    nGain.gain.value = 0.35;
    noise.connect(nGain);
    nGain.connect(band);
    noise.start(now);
    noise.stop(now + 0.06);
  } catch {
    // Non-fatal in locked audio contexts
  }
}

export function speakRadioLine(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.08;
    utter.pitch = 0.94;
    utter.volume = 0.78;
    synth.speak(utter);
  } catch {
    // Ignore when TTS is blocked
  }
}
