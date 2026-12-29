import { formatLapTime } from '../core/math';
import type { LapRecord, TelemetrySample } from '../core/types';
import type { Simulator } from '../sim/simulator';
import { TelemetryRecorder } from '../telemetry/telemetryRecorder';
import { controlIcon } from './components/controlIcon';
import { openGameScreen } from './components/gameScreen';
import { drawCircuitTiles } from './components/racePicker';
import { escapeHtml } from './html';

interface Trace {
  label: string;
  value: (sample: TelemetrySample) => number;
  color: string;
}

const CHANNELS: { title: string; unit: string; range: [number, number]; traces: Trace[] }[] = [
  { title: 'Speed', unit: 'km/h', range: [0, 350], traces: [
    { label: 'Speed', value: s => s.speedKmh, color: '#f4f6f9' },
  ] },
  { title: 'Pedals', unit: '%', range: [0, 100], traces: [
    { label: 'Throttle', value: s => s.throttle * 100, color: '#1ed16d' },
    { label: 'Brake', value: s => s.brake * 100, color: '#ef333b' },
  ] },
  { title: 'Lateral load', unit: 'g', range: [-5, 5], traces: [
    { label: 'Lateral G', value: s => s.latG, color: '#f5a623' },
  ] },
  { title: 'Tyres', unit: '°C', range: [40, 130], traces: [
    { label: 'Front left', value: s => s.flTempC, color: '#f4f6f9' },
    { label: 'Front right', value: s => s.frTempC, color: '#ef333b' },
    { label: 'Rear left', value: s => s.rlTempC, color: '#5cc8ff' },
    { label: 'Rear right', value: s => s.rrTempC, color: '#f5a623' },
  ] },
];

interface TraceSource { label: string; samples: readonly TelemetrySample[] }

function drawChart(
  canvas: HTMLCanvasElement, channel: typeof CHANNELS[number], length: number,
  primary: readonly TelemetrySample[], comparison: readonly TelemetrySample[], cursor: number,
): void {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const ctx = canvas.getContext('2d')!;
  const dpr = Math.min(devicePixelRatio, 2);
  const w = rect.width;
  const h = rect.height;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.scale(dpr, dpr);
  const left = 43, right = w - 16, top = 14, bottom = h - 26;
  const [min, max] = channel.range;
  const x = (meters: number) => left + (meters / length) * (right - left);
  const y = (value: number) => bottom - (value - min) / (max - min) * (bottom - top);
  ctx.font = '11px monospace';
  ctx.textAlign = 'right';
  for (let tick = 0; tick <= 4; tick++) {
    const value = min + (max - min) * tick / 4;
    const py = y(value);
    ctx.strokeStyle = '#293b51';
    ctx.beginPath();
    ctx.moveTo(left, py);
    ctx.lineTo(right, py);
    ctx.stroke();
    ctx.fillStyle = '#b8c8dc';
    ctx.fillText(Number.isInteger(value) ? String(value) : value.toFixed(1), left - 8, py + 4);
  }
  const divisions = w < 470 ? 2 : 5;
  for (let tick = 0; tick <= divisions; tick++) {
    const meters = length * tick / divisions;
    const px = x(meters);
    ctx.strokeStyle = '#23364b';
    ctx.beginPath();
    ctx.moveTo(px, top);
    ctx.lineTo(px, bottom);
    ctx.stroke();
    ctx.fillStyle = '#b8c8dc';
    ctx.textAlign = tick === 0 ? 'left' : tick === divisions ? 'right' : 'center';
    ctx.fillText(`${(meters / 1000).toFixed(2)} km`, px, bottom + 17);
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top - 1, right - left, bottom - top + 2);
  ctx.clip();
  const plot = (samples: readonly TelemetrySample[], trace: Trace, alternate: boolean) => {
    if (samples.length < 2) return;
    ctx.strokeStyle = alternate ? channel.traces.length === 1 ? '#78d4ff' : trace.color : trace.color;
    ctx.globalAlpha = alternate ? 0.65 : 1;
    ctx.lineWidth = alternate ? 1.45 : 2;
    ctx.setLineDash(alternate ? [5, 4] : []);
    ctx.beginPath();
    samples.forEach((sample, i) => {
      const px = x(sample.trackS), py = y(trace.value(sample));
      if (i === 0 || Math.abs(sample.trackS - samples[i - 1].trackS) > length * 0.5) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  };
  for (const trace of channel.traces) {
    plot(comparison, trace, true);
    plot(primary, trace, false);
  }
  ctx.restore();
  const marker = x(cursor);
  ctx.strokeStyle = '#e9f4ff9c';
  ctx.beginPath();
  ctx.moveTo(marker, top);
  ctx.lineTo(marker, bottom);
  ctx.stroke();
}

export function openTelemetryModal(
  root: HTMLElement, sim: Simulator, initialLapId: string | null, onClose: () => void, onDrive?: () => void,
): void {
  const seen = new Set<string>();
  const recorded: LapRecord[] = [];
  for (const lap of [...sim.sessionLaps, ...sim.lapHistory]) {
    if ((lap.samples?.length ?? 0) <= 2 || seen.has(lap.id)) continue;
    seen.add(lap.id);
    recorded.push(lap);
  }
  const sources: TraceSource[] = [
    { label: 'Current session', samples: sim.telemetryRecorder.snapshot() },
    ...recorded.map(lap => ({ label: `Lap ${lap.lapNumber} · ${formatLapTime(lap.lapTimeMs)}`, samples: lap.samples! })),
  ];
  let sourceIndex = Math.max(0, initialLapId ? recorded.findIndex(lap => lap.id === initialLapId) + 1 : recorded.length ? 1 : 0);
  const firstCompare = recorded.findIndex((lap, i) => lap.valid && i + 1 !== sourceIndex);
  let comparisonIndex = firstCompare + 1;
  let channelIndex = 0;
  let cursor = sources[sourceIndex].samples[0]?.trackS ?? 0;
  let leaving = false;
  const length = Math.max(1, sim.track.totalLength);
  const { circuit, car } = sim.event;
  const { body, close } = openGameScreen(root, 'Telemetry', `${circuit.shortName} / ${car.displayName}`, 'tel-close', () => {
    observer.disconnect();
    if (!leaving) onClose();
  });
  const observer = new ResizeObserver(updateChart);

  function sourcePicker(key: string, label: string, name: string, disabled = false): string {
    const step = (direction: number, name: string) => `<button type="button" class="trace-arrow" data-game-step="${direction}"
      data-source="${key}" tabindex="-1" aria-label="${name} ${label}" ${disabled ? 'disabled' : ''}>
      ${controlIcon(direction < 0 ? 'left' : 'right')}</button>`;
    return `<div class="trace-slot trace-slot-${key}">
      <span class="game-caption" id="tel-label-${key}">${label}</span>
      <div class="trace-choices">${step(-1, 'Previous')}
        <button type="button" id="tel-${key}" data-source="${key}" data-game-choice aria-labelledby="tel-label-${key} tel-value-${key}"
          ${disabled ? 'disabled' : ''}><span id="tel-value-${key}">${escapeHtml(name)}</span></button>
        ${step(1, 'Next')}
      </div>
    </div>`;
  }

  function render(focusId?: string): void {
    observer.disconnect();
    const active = sources[sourceIndex];
    const comparison = comparisonIndex ? sources[comparisonIndex] : undefined;
    const channel = CHANNELS[channelIndex];
    const hasChart = active.samples.length >= 2;
    const topSpeed = active.samples.reduce((peak, sample) => Math.max(peak, sample.speedKmh), 0);
    body.innerHTML = `
      <div class="telemetry-screen">
        <div class="telemetry-toolbar">
          ${sourcePicker('primary', 'Primary trace', active.label, sources.length < 2)}
          ${sourcePicker('compare', 'Overlay trace', comparison?.label ?? 'Off', recorded.length <= Number(sourceIndex > 0))}
        </div>
        ${hasChart ? `
          <div class="telemetry-workspace">
            <nav class="telemetry-channels" aria-label="Telemetry channels">${CHANNELS.map(({ title }, i) =>
              `<button type="button" class="tab-btn ${i === channelIndex ? 'active' : ''}" id="tel-channel-${i}" data-channel="${i}" aria-pressed="${i === channelIndex}">${title}</button>`).join('')}</nav>
            <div class="trace-legend">
              ${channel.traces.map(trace => `<span><i style="--trace-color:${trace.color}"></i>${trace.label}</span>`).join('')}
              ${comparison ? '<span class="trace-dashed">Comparison</span>' : ''}
              <span class="trace-unit">${channel.unit}</span>
            </div>
            <canvas class="telemetry-plot" role="img" aria-label="${channel.title} by circuit distance, measured in ${channel.unit}"></canvas>
            <label class="trace-scrub"><span>Distance</span><input id="tel-distance" type="range" min="0" max="${length}" step="any" value="${cursor}"><output></output></label>
            <div class="trace-readout" aria-label="Values at the selected distance"></div>
          </div>` : `
          <section class="game-empty telemetry-empty">
            <canvas width="540" height="320" data-circuit-map="${escapeHtml(circuit.id)}" aria-hidden="true"></canvas>
            ${controlIcon('data')}
            <h3>No driving data yet</h3>
            <p>Drive on track to record speed, pedal input, cornering loads and tyre temperatures.</p>
            ${onDrive ? `<button id="tel-drive" class="game-action game-action-primary" type="button">Start Free Practice ${controlIcon('right')}</button>` : ''}
          </section>`}
        <div class="telemetry-footer">
          <p>${active.samples.length ? `${active.samples.length.toLocaleString()} samples · Peak ${Math.round(topSpeed)} km/h` : '0 samples'}</p>
          <button id="tel-export-csv" type="button" class="game-action" ${active.samples.length ? '' : 'disabled'}>
            ${controlIcon('export')}<span>Export CSV</span></button>
          <button id="tel-export-json" type="button" class="game-action" ${active.samples.length ? '' : 'disabled'}>
            ${controlIcon('export')}<span>Export JSON</span></button>
        </div>
      </div>`;
    const plot = body.querySelector<HTMLCanvasElement>('.telemetry-plot');
    if (plot) {
      observer.observe(plot);
      updateChart();
    } else drawCircuitTiles(body);
    if (focusId) body.querySelector<HTMLElement>(`#${focusId}`)?.focus({ preventScroll: true });
  }

  function updateChart(): void {
    const canvas = body.querySelector<HTMLCanvasElement>('.telemetry-plot');
    if (!canvas) return;
    const channel = CHANNELS[channelIndex];
    const active = sources[sourceIndex].samples;
    drawChart(canvas, channel, length, active, comparisonIndex ? sources[comparisonIndex].samples : [], cursor);
    const nearest = active.reduce((best, sample) =>
      Math.abs(sample.trackS - cursor) < Math.abs(best.trackS - cursor) ? sample : best);
    const distance = `${(cursor / 1000).toFixed(2)} km`;
    const slider = body.querySelector<HTMLInputElement>('#tel-distance')!;
    slider.style.setProperty('--trace-progress', `${cursor / length * 100}%`);
    slider.setAttribute('aria-valuetext', distance);
    body.querySelector('.trace-scrub output')!.textContent = distance;
    body.querySelector('.trace-readout')!.innerHTML = channel.traces.map(trace => `
      <span>${trace.label} <strong>${trace.value(nearest).toFixed(channel.unit === 'g' ? 2 : 0)} ${channel.unit}</strong></span>`).join('');
  }

  function stepTrace(key: string, direction: number): void {
    if (key === 'primary') {
      sourceIndex = (sourceIndex + direction + sources.length) % sources.length;
      if (comparisonIndex === sourceIndex) comparisonIndex = 0;
      cursor = sources[sourceIndex].samples[0]?.trackS ?? 0;
    } else {
      do {
        comparisonIndex = (comparisonIndex + direction + sources.length) % sources.length;
      } while (comparisonIndex !== 0 && comparisonIndex === sourceIndex);
    }
    render(`tel-${key}`);
  }

  body.addEventListener('keydown', event => {
    const button = event.target as HTMLButtonElement;
    if (!button.hasAttribute('data-game-choice') || !button.dataset.source || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    stepTrace(button.dataset.source, event.key === 'ArrowLeft' ? -1 : 1);
  });
  body.addEventListener('input', event => {
    const target = event.target as HTMLInputElement;
    if (target.id !== 'tel-distance') return;
    cursor = target.valueAsNumber;
    updateChart();
  });
  body.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || button.disabled) return;
    if (button.dataset.source) {
      stepTrace(button.dataset.source, button.dataset.gameStep === '-1' ? -1 : 1);
    } else if (button.dataset.channel !== undefined) {
      channelIndex = Number(button.dataset.channel);
      render(button.id);
    } else if (button.id === 'tel-drive') {
      leaving = true;
      close();
      onDrive?.();
    } else if (button.id.startsWith('tel-export-')) {
      const samples = [...sources[sourceIndex].samples];
      const csv = button.id.endsWith('-csv');
      const data = csv ? TelemetryRecorder.exportCsv(samples) : JSON.stringify(samples, null, 2);
      const url = URL.createObjectURL(new Blob([data], { type: csv ? 'text/csv' : 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `limitline-telemetry.${csv ? 'csv' : 'json'}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });
  render();
}
