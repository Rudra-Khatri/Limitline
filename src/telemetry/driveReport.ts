import type { CameraMode } from '../core/types';
import type { SimRenderer } from '../graphics/renderer';

// Allocate only when the driver starts a capture. No growing arrays during racing.
const MAX_FRAMES = 12_000;
const columns = ['rawMs', 'clampedMs', 'droppedMs', 'physicsMs', 'aiMs', 'collisionMs', 'sceneMs',
  'submitMs', 'hudMs', 'gpuMs', 'drawCalls', 'triangles', 'targetAllocations', 'outputWidth', 'outputHeight',
  'internalWidth', 'internalHeight', 'renderScale', 'camera', 'aa', 'input'] as const;
type Column = typeof columns[number];

function distribution(data: Float32Array, count: number) {
  const sorted = data.slice(0, count).filter(Number.isFinite).sort();
  if (!sorted.length) return null;
  const at = (p: number) => +sorted[Math.ceil(sorted.length * p) - 1].toFixed(3);
  return { samples: sorted.length, median: at(.5), p95: at(.95), p99: at(.99), max: at(1) };
}

interface TimerExtension { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number }

// Sample intermittently, never wait for the GPU, and discard disjoint intervals.
export class GpuTimer {
  lastMs?: number;
  private readonly ext: TimerExtension | null;
  private query: WebGLQuery | null = null;
  private index = -1;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }

  begin(index: number, samples?: Float32Array) {
    const { gl, ext } = this;
    if (!ext || index % 15 !== 0 || gl.isContextLost()) return;
    const target = ext.TIME_ELAPSED_EXT;
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
    if (this.query) {
      if (!disjoint && !gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) return;
      this.lastMs = disjoint ? undefined : gl.getQueryParameter(this.query, gl.QUERY_RESULT) / 1e6;
      if (samples && this.lastMs !== undefined) samples[this.index] = this.lastMs;
      this.dispose();
    }
    if (disjoint || gl.getQuery(target, gl.CURRENT_QUERY)) return;
    this.query = gl.createQuery();
    if (!this.query) return;
    this.index = index;
    gl.beginQuery(target, this.query);
  }

  end(index: number) {
    if (this.ext && this.query && this.index === index) this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
  }

  dispose() {
    if (this.query) this.gl.deleteQuery(this.query);
    this.query = null;
  }
}

export class DriveReport {
  readonly data = Object.fromEntries(columns.map(name => [name, new Float32Array(MAX_FRAMES)])) as Record<Column, Float32Array>;
  readonly started = new Date().toISOString();
  private readonly timer?: GpuTimer;
  private readonly cameras: CameraMode[] = [];
  private readonly aa: string[] = [];
  private readonly inputs: string[] = [];
  private allocations: number;
  private elapsed = 0;
  count = 0;
  recording = true;

  constructor(readonly settings: Record<string, unknown>, renderer: SimRenderer) {
    this.allocations = renderer.targetAllocations;
    this.data.gpuMs.fill(NaN);
    const gl = renderer.renderer.getContext();
    if ('beginQuery' in gl) this.timer = new GpuTimer(gl);
  }

  beginRender() { this.timer?.begin(this.count, this.data.gpuMs); }
  endRender() { this.timer?.end(this.count); }

  finishFrame(renderer: SimRenderer, camera: CameraMode, input: string) {
    const { data, count: i } = this;
    const { domElement, info } = renderer.renderer;
    const scale = Number(domElement.dataset.temporalAa) || 1;
    data.drawCalls[i] = info.render.calls;
    data.triangles[i] = info.render.triangles;
    data.targetAllocations[i] = Math.max(0, renderer.targetAllocations - this.allocations);
    this.allocations = renderer.targetAllocations;
    data.outputWidth[i] = domElement.width;
    data.outputHeight[i] = domElement.height;
    data.internalWidth[i] = Math.max(1, Math.round(domElement.width * scale));
    data.internalHeight[i] = Math.max(1, Math.round(domElement.height * scale));
    data.renderScale[i] = renderer.resolutionScale * scale;
    data.camera[i] = this.code(this.cameras, camera);
    data.aa[i] = this.code(this.aa, renderer.frameAA);
    data.input[i] = this.code(this.inputs, input);
    this.elapsed += data.rawMs[i];
    this.count++;
    if (this.count >= MAX_FRAMES || this.elapsed >= 60_000) this.stop();
  }

  private code<T>(list: T[], value: T) {
    const index = list.indexOf(value);
    return index < 0 ? list.push(value) - 1 : index;
  }

  stop() {
    this.recording = false;
    this.timer?.dispose();
  }

  summary() {
    const { data, count } = this;
    let over50 = 0, over100 = 0, dropped = 0, allocations = 0;
    for (let i = 0; i < count; i++) {
      if (data.rawMs[i] > 50) over50++;
      if (data.rawMs[i] > 100) over100++;
      dropped += data.droppedMs[i];
      allocations += data.targetAllocations[i];
    }
    const perMinute = (n: number) => this.elapsed ? +(n * 60_000 / this.elapsed).toFixed(2) : 0;
    return {
      frames: count, elapsedMs: +this.elapsed.toFixed(1), droppedMs: +dropped.toFixed(2),
      over50, over100, over50PerMinute: perMinute(over50), over100PerMinute: perMinute(over100),
      targetAllocations: allocations, frameMs: distribution(data.rawMs, count),
    };
  }

  exportJson() {
    const metrics = columns.filter(key => !['camera', 'aa', 'input'].includes(key));
    return JSON.stringify({
      schema: 1, started: this.started, settings: this.settings, summary: this.summary(),
      distributions: Object.fromEntries(metrics.map(key => [key, distribution(this.data[key], this.count)])),
      labels: { camera: this.cameras, aa: this.aa, input: this.inputs },
      frames: Object.fromEntries(columns.map(key => [key,
        Array.from(this.data[key].subarray(0, this.count), value => +value.toFixed(3))])),
    });
  }
}
