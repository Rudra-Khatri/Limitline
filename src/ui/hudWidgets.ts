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

/**
 * Circular GT7-style proximity radar showing the live road ribbon,
 * concentric range rings, player arrow, oriented rivals, and side blind-spot arcs.
 */
export class ProximityRadar {
  public readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly heading = vec3();
  private readonly leftPts: [number, number][] = [];
  private readonly rightPts: [number, number][] = [];

  constructor(private readonly track: TrackSpline, private readonly accentColor = '#ff3846') {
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
    ctx.arc(C, C, R, 0, Math.PI * 2);
    ctx.clip();

    // Subtle dark vignette base.
    const bg = ctx.createRadialGradient(C, C, R * 0.1, C, C, R);
    bg.addColorStop(0, 'rgba(12, 18, 28, 0.56)');
    bg.addColorStop(0.75, 'rgba(10, 15, 24, 0.68)');
    bg.addColorStop(1, 'rgba(6, 10, 16, 0.80)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, S, S);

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
      roadGrad.addColorStop(0, 'rgba(220, 232, 248, 0.04)');
      roadGrad.addColorStop(0.28, 'rgba(220, 232, 248, 0.24)');
      roadGrad.addColorStop(0.72, 'rgba(220, 232, 248, 0.24)');
      roadGrad.addColorStop(1, 'rgba(220, 232, 248, 0.04)');
      ctx.fillStyle = roadGrad;
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.lineWidth = 1.6;
      for (const pts of [this.leftPts, this.rightPts]) {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.stroke();
      }
    }

    // Concentric range rings & crosshairs.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    for (const meters of [12, 24, 34]) {
      ctx.beginPath();
      ctx.arc(C, C, meters * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(C, C - R);
    ctx.lineTo(C, C + R);
    ctx.moveTo(C - R, C);
    ctx.lineTo(C + R, C);
    ctx.stroke();

    // Diagonal bearing lines (GT7 radar signature geometry).
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    const d = R * 0.707;
    ctx.beginPath();
    ctx.moveTo(C - d, C - d);
    ctx.lineTo(C + d, C + d);
    ctx.moveTo(C + d, C - d);
    ctx.lineTo(C - d, C + d);
    ctx.stroke();

    // Rival vehicle silhouettes / chevrons.
    for (const b of blips) {
      const dist = Math.hypot(b.dx, b.dz);
      if (dist > RADAR_RANGE_M + 4) continue;
      const bx = C + b.dx * scale;
      const by = C + b.dz * scale;
      const close = dist < 11;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(b.relYaw);
      ctx.fillStyle = close ? '#ff555c' : (b.color || '#eaf2fc');
      ctx.strokeStyle = 'rgba(8, 12, 20, 0.85)';
      ctx.lineWidth = 1.4;
      const hw = 6.2;
      const hl = 12.2;
      ctx.beginPath();
      ctx.roundRect(-hw, -hl, hw * 2, hl * 2, 3);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Player chevron centered.
    ctx.save();
    ctx.translate(C, C);
    ctx.beginPath();
    ctx.moveTo(0, -10.5);
    ctx.lineTo(6.8, 8.2);
    ctx.lineTo(0, 4.4);
    ctx.lineTo(-6.8, 8.2);
    ctx.closePath();
    ctx.fillStyle = this.accentColor;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    // Outer hairline ring + side blind-spot proximity arcs.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(C, C, R, 0, Math.PI * 2);
    ctx.stroke();

    const alert = radarProximityAlert(blips);
    const drawAlertArc = (start: number, end: number, intensity: number) => {
      if (intensity <= 0.02) return;
      ctx.save();
      ctx.strokeStyle = intensity > 0.55
        ? `rgba(255, 58, 72, ${(0.35 + intensity * 0.65).toFixed(2)})`
        : `rgba(255, 184, 68, ${(0.3 + intensity * 0.65).toFixed(2)})`;
      ctx.lineWidth = 4 + intensity * 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(C, C, R - 1, start, end);
      ctx.stroke();
      ctx.restore();
    };
    drawAlertArc(Math.PI * 0.72, Math.PI * 1.28, alert.left);
    drawAlertArc(-Math.PI * 0.28, Math.PI * 0.28, alert.right);
    drawAlertArc(Math.PI * 0.34, Math.PI * 0.66, alert.rear);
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
  const radar = new ProximityRadar(track, '#ff3a48');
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

/**
 * SVG semicircle dial gauge (used for GT3 Fuel E—F and Boost/Power).
 */
export function buildArcGaugeSvg(idPrefix: string, radius = 32, stroke = 4.2, startDeg = -135, endDeg = 135): string {
  const polar = (deg: number, r = radius) => {
    const a = (deg - 90) * Math.PI / 180;
    return [44 + Math.cos(a) * r, 44 + Math.sin(a) * r];
  };
  const [sx, sy] = polar(startDeg);
  const [ex, ey] = polar(endDeg);
  const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  const d = `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${radius} ${radius} 0 ${large} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`;
  const arcLen = Math.PI * radius * Math.abs(endDeg - startDeg) / 180;
  const ticks: string[] = [];
  for (let i = 0; i <= 8; i++) {
    const deg = startDeg + (endDeg - startDeg) * (i / 8);
    const major = i % 2 === 0;
    const [x1, y1] = polar(deg, radius - (major ? 6.5 : 4));
    const [x2, y2] = polar(deg, radius - 1.5);
    ticks.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="${major ? 'arc-tick-major' : 'arc-tick'}"/>`);
  }
  return `<svg class="hud-arc-svg" viewBox="0 0 88 78" aria-hidden="true">
    <path class="arc-track" d="${d}" stroke-width="${stroke}" stroke-linecap="butt" fill="none"/>
    <path class="arc-fill" data-arc="${idPrefix}" d="${d}" stroke-width="${stroke}" stroke-linecap="butt" fill="none"
      stroke-dasharray="${arcLen.toFixed(2)}" stroke-dashoffset="${arcLen.toFixed(2)}" data-arc-len="${arcLen.toFixed(2)}"/>
    ${ticks.join('')}
  </svg>`;
}

export function setArcGaugeFraction(svgHost: Element, idPrefix: string, frac: number): void {
  const path = svgHost.querySelector<SVGPathElement>(`[data-arc="${idPrefix}"]`);
  if (!path) return;
  const len = Number(path.dataset.arcLen || 0);
  const clamped = clamp(frac, 0, 1);
  path.style.strokeDashoffset = (len * (1 - clamped)).toFixed(2);
}

/**
 * Curved GT7-style contoured RPM bar arching along the top of the speed/gear pod.
 */
export function buildGtRpmArchSvg(): string {
  const segs = 28;
  const rects: string[] = [];
  for (let i = 0; i < segs; i++) {
    const t = i / (segs - 1);
    const x = 8 + t * 224;
    // Gentle arch curving higher in the middle.
    const y = 11 - Math.sin(t * Math.PI) * 6.5;
    const h = 4.6 + (t > 0.72 ? (t - 0.72) * 5.2 : 0);
    const zone = t >= 0.88 ? 'red' : t >= 0.74 ? 'amber' : 'base';
    rects.push(`<rect class="gt-rpm-seg ${zone}" x="${x.toFixed(1)}" y="${(y - h * 0.5).toFixed(1)}" width="5.6" height="${h.toFixed(1)}" rx="0.8"/>`);
  }
  return `<svg class="gt-rpm-arch" viewBox="0 0 240 20" preserveAspectRatio="none" aria-hidden="true">${rects.join('')}</svg>`;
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
