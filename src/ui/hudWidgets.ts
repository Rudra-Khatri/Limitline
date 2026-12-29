import { clamp, formatDelta, formatLapTime, quatRotateVec3, vec3 } from '../core/math';
import type { MfdPage, RadarBlip, VehicleTelemetry } from '../core/types';
import type { SimUiSnapshot } from '../sim/simulator';
import type { TrackSpline } from '../track/trackSpline';
import { MFD_PAGES, radarProximityAlert } from './hudLayout';

// Setting textContent replaces the text node even for an unchanged readout.
export function setHudText(node: Element, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

const RADAR_SIZE = 220;
const RADAR_RANGE_M = 36;
const CAR_FORWARD = vec3(0, 0, -1);

export const HUD_ICONS = {
  fuel: '<path d="M5 20V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v15M3 20h15M8 7h5M16 9h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 1-3 0v-2a1 1 0 0 0-1-1"/>',
  brake: '<circle cx="12" cy="12" r="4"/><path d="M12 3a9 9 0 0 1 9 9h-2M12 21a9 9 0 0 1-9-9h2M6.2 5.4A9 9 0 0 0 3.5 9m14.3 9.6a9 9 0 0 0 2.7-3.6"/>',
  abs: '<circle cx="12" cy="12" r="6.2"/><path d="M5.2 6.8a9 9 0 0 0 0 10.4M18.8 6.8a9 9 0 0 1 0 10.4"/>',
  tc: '<circle cx="12" cy="12" r="3"/><path d="M12 4v3m0 10v3M4 12h3m10 0h3M6.3 6.3l2.1 2.1m7.2 7.2 2.1 2.1M17.7 6.3l-2.1 2.1M8.4 15.6l-2.1 2.1"/>',
  pit: '<path d="M5 17a7 7 0 1 1 14 0M12 12l3.5-3.5M8 20h8"/><circle cx="12" cy="13" r="1.3"/>',
  damage: '<path d="M12 3.5 21 19H3L12 3.5Zm0 6v4.2m0 2.6v.2"/>',
  autoBrake: '<path d="M4 12h4m8 0h4M12 4a8 8 0 0 1 8 8M4 12a8 8 0 0 1 8-8m-3 9 2 2 4-4"/>',
  turbo: '<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6"/><path d="M12 5.5c2 1 3 2.5 2 4.8M18.5 12c-1 2-2.5 3-4.8 2M12 18.5c-2-1-3-2.5-2-4.8M5.5 12c1-2 2.5-3 4.8-2"/>',
  power: '<path d="M13 2.5 5 13.5h5.5L9.5 21.5 19 10h-5.8L13 2.5Z"/>',
  dry: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2m0 14.6v2.2M2.5 12h2.2m14.6 0h2.2M5.3 5.3l1.6 1.6m10.2 10.2 1.6 1.6M5.3 18.7l1.6-1.6m10.2-10.2 1.6-1.6"/>',
  damp: '<path d="M12 3.5c-2.2 3.3-5.2 6.2-5.2 9.4a5.2 5.2 0 1 0 10.4 0c0-3.2-3-6.1-5.2-9.4ZM7 21h10"/>',
  wet: '<path d="M5.5 13a3.5 3.5 0 0 1 .4-7 5 5 0 0 1 9.1-1.7A4.2 4.2 0 1 1 15.8 13H5.5m2.5 3-1.7 3.8m5.7-3.8-1.7 3.8m5.7-3.8-1.7 3.8"/>',
  left: '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
  right: '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
  layout: '<rect x="3" y="3" width="7" height="6" rx="1"/><rect x="14" y="3" width="7" height="9" rx="1"/><rect x="3" y="13" width="7" height="8" rx="1"/><rect x="14" y="16" width="7" height="5" rx="1"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.6"/>',
  eyeOff: '<path d="m3 3 18 18M10.4 5.7A10.7 10.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.5 16.5 0 0 1-3.3 4M6.6 6.7A16.5 16.5 0 0 0 2.5 12s3.5 6.5 9.5 6.5c1.6 0 3-.4 4.2-1"/>',
  reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9M4.5 4.5V9H9"/>',
  snap: '<path d="M4 9h16M4 15h16M9 4v16M15 4v16"/>',
} as const;

export function hudIcon(name: keyof typeof HUD_ICONS, cls = ''): string {
  return `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${HUD_ICONS[name]}</svg>`;
}

/** Project nearby traffic and road edges into the player’s local frame. */
export class ProximityRadar {
  public readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly heading = vec3();
  private readonly leftPts: [number, number][] = [];
  private readonly rightPts: [number, number][] = [];

  constructor(private readonly track: TrackSpline, private readonly accentColor = '#e02830') {
    this.canvas.width = this.canvas.height = RADAR_SIZE;
    this.canvas.className = 'hud-radar-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Proximity radar');
  }

  public draw(player: VehicleTelemetry, blips: readonly RadarBlip[]): void {
    const ctx = this.ctx;
    const S = RADAR_SIZE;
    const C = S / 2;
    const R = C - 6;
    const scale = R / RADAR_RANGE_M;

    ctx.clearRect(0, 0, S, S);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(C - R, C - R, 2 * R, 2 * R, 12);
    ctx.clip();
    ctx.fillStyle = 'rgba(8, 10, 14, 0.72)';
    ctx.fillRect(0, 0, S, S);

    // Subtle concentric distance rings & fine cardinal hairlines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)';
    ctx.lineWidth = 1.25;
    for (const frac of [0.34, 0.67]) {
      ctx.beginPath();
      ctx.arc(C, C, R * frac, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(C - R, C);
    ctx.lineTo(C + R, C);
    ctx.moveTo(C, C - R);
    ctx.lineTo(C, C + R);
    ctx.stroke();

    // Live track road surface projected into player-local frame.
    const heading = quatRotateVec3(this.heading, player.orientation, CAR_FORWARD);
    const angle = Math.atan2(heading.x, -heading.z);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const toLocal = (wx: number, wz: number): [number, number] => {
      const dx = wx - player.position.x;
      const dz = wz - player.position.z;
      return [
        C + (dx * cos + dz * sin) * scale,
        C + (-dx * sin + dz * cos) * scale,
      ];
    };

    const L = this.track.totalLength;
    this.leftPts.length = 0;
    this.rightPts.length = 0;
    for (let ds = -44; ds <= 48; ds += 4) {
      const s = ((player.trackS + ds) % L + L) % L;
      const sample = this.track.getSampleAtS(s);
      const lx = sample.pos.x - sample.right.x * sample.halfWidth;
      const lz = sample.pos.z - sample.right.z * sample.halfWidth;
      const rx = sample.pos.x + sample.right.x * sample.halfWidth;
      const rz = sample.pos.z + sample.right.z * sample.halfWidth;
      this.leftPts.push(toLocal(lx, lz));
      this.rightPts.push(toLocal(rx, rz));
    }

    if (this.leftPts.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(this.leftPts[0][0], this.leftPts[0][1]);
      for (let i = 1; i < this.leftPts.length; i++) ctx.lineTo(this.leftPts[i][0], this.leftPts[i][1]);
      for (let i = this.rightPts.length - 1; i >= 0; i--) ctx.lineTo(this.rightPts[i][0], this.rightPts[i][1]);
      ctx.closePath();

      const roadGrad = ctx.createLinearGradient(0, C - R, 0, C + R);
      roadGrad.addColorStop(0, 'rgba(255, 255, 255, 0.04)');
      roadGrad.addColorStop(0.24, 'rgba(255, 255, 255, 0.18)');
      roadGrad.addColorStop(0.76, 'rgba(255, 255, 255, 0.18)');
      roadGrad.addColorStop(1, 'rgba(255, 255, 255, 0.04)');
      ctx.fillStyle = roadGrad;
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.66)';
      ctx.lineWidth = 2.0;
      for (const pts of [this.leftPts, this.rightPts]) {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.stroke();
      }
      // Subtle dashed centerline for crisp orientation inside the radar scope
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([6, 8]);
      ctx.beginPath();
      for (let i = 0; i < this.leftPts.length; i++) {
        const mx = (this.leftPts[i][0] + this.rightPts[i][0]) * 0.5;
        const my = (this.leftPts[i][1] + this.rightPts[i][1]) * 0.5;
        if (i === 0) ctx.moveTo(mx, my);
        else ctx.lineTo(mx, my);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Crisp side distance ticks
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let m = -20; m <= 20; m += 10) {
      const y = C + m * scale;
      const width = m === 0 ? 14 : 7;
      ctx.moveTo(C - R + 5, y);
      ctx.lineTo(C - R + 5 + width, y);
      ctx.moveTo(C + R - 5, y);
      ctx.lineTo(C + R - 5 - width, y);
    }
    ctx.stroke();

    const drawCarSilhouette = (hw: number, hl: number, fill: string, stroke: string, windshield: string) => {
      ctx.beginPath();
      ctx.moveTo(0, -hl);
      ctx.quadraticCurveTo(hw, -hl * 0.96, hw, -hl * 0.45);
      ctx.lineTo(hw, hl * 0.86);
      ctx.quadraticCurveTo(hw, hl, hw * 0.65, hl);
      ctx.lineTo(-hw * 0.65, hl);
      ctx.quadraticCurveTo(-hw, hl, -hw, hl * 0.86);
      ctx.lineTo(-hw, -hl * 0.45);
      ctx.quadraticCurveTo(-hw, -hl * 0.96, 0, -hl);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      // Subtle cockpit windscreen visor for instant heading read
      ctx.fillStyle = windshield;
      ctx.fillRect(-hw * 0.68, -hl * 0.42, hw * 1.36, hl * 0.34);
    };

    let traffic = false;
    for (const b of blips) {
      const dist = Math.hypot(b.dx, b.dz);
      if (dist > RADAR_RANGE_M + 4) continue;
      traffic = true;
      const bx = C + b.dx * scale;
      const by = C + b.dz * scale;
      const close = dist < 11;
      const caution = !close && dist < 19;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(b.relYaw);
      drawCarSilhouette(
        7.0,
        14.0,
        close ? '#ef333b' : caution ? '#f5a623' : (b.color || '#d8dee8'),
        'rgba(8, 10, 14, 0.9)',
        'rgba(8, 10, 14, 0.55)',
      );
      ctx.restore();
    }

    // Player GT3 silhouette: high-contrast titanium white with motorsport crimson visor/nose
    ctx.save();
    ctx.translate(C, C);
    drawCarSilhouette(7.8, 15.6, '#f4f6f9', 'rgba(8, 10, 14, 0.9)', this.accentColor);
    ctx.restore();
    ctx.restore();

    // Crisp outer hairline frame
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.roundRect(C - R, C - R, 2 * R, 2 * R, 12);
    ctx.stroke();
    ctx.restore();
    this.canvas.classList.toggle('is-clear', !traffic);

    const alert = radarProximityAlert(blips);
    const warning = (intensity: number, x: number, y: number, dx: number, dy: number) => {
      if (intensity <= .02) return;
      ctx.save();
      ctx.strokeStyle = intensity > .55 ? '#ff4356' : '#ffb844';
      ctx.globalAlpha = .55 + .45 * intensity;
      ctx.lineWidth = 5 + 5 * intensity;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - dx, y - dy);
      ctx.lineTo(x + dx, y + dy);
      ctx.stroke();
      ctx.restore();
    };
    warning(alert.left, C - R, C, 0, R / 2);
    warning(alert.right, C + R, C, 0, R / 2);
    warning(alert.rear, C, C + R, R / 2, 0);
  }
}

/**
 * Reusable MFD carousel (< Radar | Tyres | Splits | Fuel >) used in the GT3 HUD.
 */
export interface MfdController {
  root: HTMLElement;
  setPage: (page: MfdPage) => void;
  getPage: () => MfdPage;
  update: (snap: SimUiSnapshot, peakPowerKw: number) => void;
}

const MFD_LABELS: Record<MfdPage, string> = {
  radar: 'Radar',
  tyres: 'Tyres',
  splits: 'Splits',
  pace: 'Fuel',
};

export function createMfdWidget(track: TrackSpline, initialPage: MfdPage = 'radar'): MfdController {
  const radar = new ProximityRadar(track);
  let page: MfdPage = initialPage;
  let lastLapKey = '';

  const root = document.createElement('section');
  root.className = 'hud-mfd';
  root.setAttribute('aria-label', 'Multi-function display');
  root.innerHTML = `
    <div class="mfd-stage">
      <div class="mfd-pane mfd-pane-radar" data-mfd-pane="radar"></div>
      <div class="mfd-pane mfd-pane-tyres" data-mfd-pane="tyres" hidden>
        <div class="mfd-tyre-grid">
          ${['FL', 'FR', 'RL', 'RR'].map((id, i) => `
            <div class="mfd-tyre-cell" data-mfd-wheel="${i}">
              <div class="mfd-tyre-head"><span>${id}</span><b data-mfd-life>100%</b></div>
              <div class="mfd-tyre-temp" data-mfd-temp>—°</div>
              <div class="mfd-tyre-sub"><span data-mfd-brake>—°</span><span data-mfd-psi>— psi</span></div>
              <div class="mfd-tyre-bar"><i></i></div>
            </div>`).join('')}
        </div>
      </div>
      <div class="mfd-pane mfd-pane-splits" data-mfd-pane="splits" hidden>
        <div class="mfd-splits-box">
          <div class="mfd-stat-row"><span>BEST</span><strong data-mfd-best>--:--.---</strong></div>
          <div class="mfd-stat-row"><span>DELTA</span><strong data-mfd-delta>---</strong></div>
          <div class="mfd-sector-list">
            <span data-mfd-s="1">S1 --.---</span>
            <span data-mfd-s="2">S2 --.---</span>
            <span data-mfd-s="3">S3 --.---</span>
          </div>
          <div class="mfd-recent-laps" data-mfd-laps></div>
        </div>
      </div>
      <div class="mfd-pane mfd-pane-pace" data-mfd-pane="pace" hidden></div>
    </div>
    <div class="mfd-nav interactive">
      <button type="button" class="mfd-arrow" data-mfd-step="-1" aria-label="Previous MFD page">${hudIcon('left')}</button>
      <button type="button" class="mfd-title" data-mfd-step="1" aria-live="polite">${MFD_LABELS[page]}</button>
      <button type="button" class="mfd-arrow" data-mfd-step="1" aria-label="Next MFD page">${hudIcon('right')}</button>
    </div>`;

  const radarPane = root.querySelector<HTMLElement>('.mfd-pane-radar')!;
  radarPane.append(radar.canvas);
  const pacePane = root.querySelector<HTMLElement>('.mfd-pane-pace')!;
  pacePane.innerHTML = `<div class="mfd-pace-box">
        <div class="mfd-stat-row"><span>FUEL</span><strong data-mfd-fuel>0.0 kg</strong></div>
        <div class="mfd-stat-row"><span>EST LAPS</span><strong data-mfd-laps-left>—</strong></div>
        <div class="mfd-stat-row"><span>POWER</span><strong data-mfd-power>0 kW</strong></div>
        <div class="mfd-stat-row"><span>G-LOAD</span><strong data-mfd-g>0.0 G</strong></div>
        <div class="mfd-stat-row"><span>DOWNFORCE</span><strong data-mfd-df>0 kgf</strong></div>
      </div>`;

  const titleBtn = root.querySelector<HTMLButtonElement>('.mfd-title')!;
  const panes = Array.from(root.querySelectorAll<HTMLElement>('[data-mfd-pane]'));
  const wheels = Array.from(root.querySelectorAll<HTMLElement>('[data-mfd-wheel]')).map(el => ({
    el,
    life: el.querySelector<HTMLElement>('[data-mfd-life]')!,
    temp: el.querySelector<HTMLElement>('[data-mfd-temp]')!,
    brake: el.querySelector<HTMLElement>('[data-mfd-brake]')!,
    psi: el.querySelector<HTMLElement>('[data-mfd-psi]')!,
    bar: el.querySelector<HTMLElement>('.mfd-tyre-bar i')!,
  }));
  const bestEl = root.querySelector<HTMLElement>('[data-mfd-best]')!;
  const deltaEl = root.querySelector<HTMLElement>('[data-mfd-delta]')!;
  const sectorEls = [1, 2, 3].map(s => root.querySelector<HTMLElement>(`[data-mfd-s="${s}"]`)!);
  const lapsEl = root.querySelector<HTMLElement>('[data-mfd-laps]')!;
  const fuelEl = root.querySelector<HTMLElement>('[data-mfd-fuel]')!;
  const lapsLeftEl = root.querySelector<HTMLElement>('[data-mfd-laps-left]');
  const powerEl = root.querySelector<HTMLElement>('[data-mfd-power]');
  const gEl = root.querySelector<HTMLElement>('[data-mfd-g]');
  const dfEl = root.querySelector<HTMLElement>('[data-mfd-df]');

  function setPage(next: MfdPage): void {
    page = next;
    titleBtn.textContent = MFD_LABELS[page];
    for (const p of panes) p.hidden = p.dataset.mfdPane !== page;
  }

  root.addEventListener('click', event => {
    const btn = (event.target as Element).closest<HTMLButtonElement>('[data-mfd-step]');
    if (!btn) return;
    event.stopPropagation();
    const step = Number(btn.dataset.mfdStep);
    const idx = MFD_PAGES.indexOf(page);
    setPage(MFD_PAGES[(idx + step + MFD_PAGES.length) % MFD_PAGES.length]);
  });

  setPage(initialPage);

  return {
    root,
    setPage,
    getPage: () => page,
    update(snap, _peakPowerKw) {
      const t = snap.telemetry;
      if (page === 'radar') {
        radar.draw(t, snap.rivals ?? []);
        return;
      }
      if (page === 'tyres') {
        for (let i = 0; i < 4; i++) {
          const w = t.wheels[i];
          const life = Math.round(clamp(1 - w.wear, 0, 1) * 100);
          wheels[i].life.textContent = `${life}%`;
          wheels[i].temp.textContent = `${Math.round(w.surfaceTempC)}°`;
          wheels[i].brake.textContent = `B ${Math.round(w.brakeTempC)}°`;
          wheels[i].psi.textContent = `${w.pressurePsi.toFixed(1)}`;
          wheels[i].bar.style.width = `${life}%`;
          wheels[i].el.dataset.state = w.surfaceTempC < 72 ? 'cold' : w.surfaceTempC <= 112 ? 'ready' : w.surfaceTempC <= 128 ? 'warm' : 'hot';
          wheels[i].el.dataset.low = String(life <= 25);
        }
        return;
      }
      if (page === 'splits') {
        const tm = snap.timing;
        bestEl.textContent = tm.bestLap ? formatLapTime(tm.bestLap.lapTimeMs) : '--:--.---';
        deltaEl.textContent = tm.bestLap && tm.lapStarted && tm.lapValid ? formatDelta(tm.liveDeltaMs) : '---';
        deltaEl.dataset.trend = tm.liveDeltaMs <= 0 ? 'gain' : 'loss';
        const sTimes = [tm.sector1Ms, tm.sector2Ms, tm.sector3Ms];
        const ref = [tm.bestLap?.sector1Ms, tm.bestLap?.sector2Ms, tm.bestLap?.sector3Ms];
        for (let i = 0; i < 3; i++) {
          const val = sTimes[i];
          const r = ref[i];
          sectorEls[i].textContent = `S${i + 1} ${val ? formatLapTime(val) : '--.---'}`;
          sectorEls[i].dataset.split = val && r ? (val - r < -0.5 ? 'gain' : val - r > 0.5 ? 'loss' : 'equal') : '';
        }
        const recent = tm.completedLaps.slice(-3).reverse();
        const lapKey = recent.map(l => `${l.lapNumber}:${l.lapTimeMs}:${l.valid}`).join('|');
        if (lastLapKey !== lapKey) {
          lastLapKey = lapKey;
          lapsEl.innerHTML = recent.map(l =>
            `<div class="mfd-lap-row${tm.bestLap?.id === l.id ? ' is-best' : ''}${l.valid ? '' : ' is-invalid'}"><span>L${l.lapNumber}</span><b>${formatLapTime(l.lapTimeMs)}</b></div>`
          ).join('');
        }
        return;
      }
      // Fuel & Pace
      fuelEl.textContent = `${t.fuelKg.toFixed(1)} kg`;
      const used = Math.max(0, (snap.fuelStartKg ?? t.fuelKg) - t.fuelKg);
      const completed = snap.timing.completedLaps.length;
      const est = completed >= 1 && used > 0.2 ? (t.fuelKg / (used / completed)).toFixed(1) : '—';
      if (lapsLeftEl) lapsLeftEl.textContent = est;
      if (powerEl) powerEl.textContent = `${Math.round(Math.max(0, t.enginePowerKw))} kW`;
      if (gEl) gEl.textContent = `${Math.hypot(t.latG, t.longG).toFixed(1)} G`;
      if (dfEl) dfEl.textContent = `${Math.round((t.downforceFrontN + t.downforceRearN) / 9.81)} kgf`;
    },
  };
}

/** Rising shift lights aligned to the slant of the gear marker. */
export function buildShiftLights(): string {
  const steps = 24;
  const bars = Array.from({ length: steps }, (_, i) => {
    const height = 5 + 8 * (i / (steps - 1)) ** 2;
    const zone = i >= 21 ? 'red' : i >= 17 ? 'amber' : 'base';
    return `<rect class="gt-rpm-seg ${zone}" x="${6 + i * 10}" y="${14 - height}" width="7.5" height="${height}" rx="0.8"/>`;
  });
  return `<svg class="shift-lights" viewBox="0 0 244 15" preserveAspectRatio="none" aria-hidden="true"><g transform="skewX(-18)">${bars.join('')}</g></svg>`;
}

/**
 * Minimal top-down GT chassis silhouette with 4 vertical wheel wear indicators.
 */
export function buildChassisTyreSvg(): string {
  return `<svg class="gt-chassis-svg" viewBox="0 0 46 66" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" aria-hidden="true">
    <path d="M14 9Q23 4.5 32 9L34.5 19V51L31.5 57.5Q23 60 14.5 57.5L11.5 51V19Z"/>
    <path d="M15.5 22Q23 18.5 30.5 22L28.5 29.5H17.5Z" opacity="0.8"/>
    <path d="M17.5 41H28.5L30.2 48.5Q23 50.5 15.8 48.5Z" opacity="0.8"/>
    <path d="M14 29.5V41M32 29.5V41" opacity="0.55"/>
    <path d="M11.5 55.5H34.5" stroke-width="1.6"/>
  </svg>`;
}

/**
 * Render condition label and drawn icon from real session wetness [0..1].
 */
export function conditionMeta(wetness: number): { icon: 'dry' | 'damp' | 'wet'; label: string } {
  if (wetness >= 0.56) return { icon: 'wet', label: `WET ${Math.round(wetness * 100)}%` };
  if (wetness >= 0.17) return { icon: 'damp', label: `DAMP ${Math.round(wetness * 100)}%` };
  return { icon: 'dry', label: 'DRY' };
}
