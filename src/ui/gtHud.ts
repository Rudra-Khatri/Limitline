import { clamp, formatDelta, formatLapTime } from '../core/math';
import type { DriverAssists, MfdPage } from '../core/types';
import { GT_PERFORMANCE } from '../physics/gtPerformance';
import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';
import type { SimUiSnapshot } from '../sim/simulator';
import type { TrackSpline } from '../track/trackSpline';
import { shortCompoundCode } from './hudLayout';
import {
  buildArcGaugeSvg,
  buildChassisTyreSvg,
  buildGtRpmArchSvg,
  conditionMeta,
  createMfdWidget,
  hudIcon,
  setArcGaugeFraction,
  setHudText,
} from './hudWidgets';
import { RaceMap } from './raceMap';

export interface GtHudController {
  setMfdPage: (page: MfdPage) => void;
  setClassicMode: (classic: boolean) => void;
  update: (snap: SimUiSnapshot, assists?: DriverAssists) => void;
  dispose: () => void;
}

export function mountGtHud(root: HTMLElement, track: TrackSpline, spec: VehiclePhysicalSpec): GtHudController {
  root.classList.add('gt-hud');
  const find = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const main = find('#hud-main');
  const isTurbo = spec.engineLabel.toLowerCase().includes('turbo');
  const gtPerf = GT_PERFORMANCE[spec.id as keyof typeof GT_PERFORMANCE];
  let peakPowerKw = gtPerf?.peakKw ?? 405;

  const overview = new RaceMap(track);
  overview.canvas.className = 'gt-overview-canvas';
  overview.canvas.setAttribute('aria-label', 'Circuit overview map');
  find('#h-minimap-slot canvas').setAttribute('aria-label', 'Local course map');

  const mfd = createMfdWidget(track, 'radar');
  mfd.root.dataset.hudItem = 'mfd';

  main.insertAdjacentHTML('beforeend', `
    <div class="gt-clock" data-hud-item="clock" aria-label="Current lap time">
      <div class="gt-clock-pill"></div>
      <div class="gt-clock-meta">
        <span class="gt-clock-delta" hidden></span>
      </div>
    </div>

    <div class="gt-overview-wrap" data-hud-item="overview">
      <div class="gt-overview-slot"></div>
      <div class="gt-condition" aria-label="Track condition">
        <span class="gt-condition-icon">${hudIcon('dry')}</span>
        <span class="gt-condition-text">DRY</span>
      </div>
    </div>

    <div class="gt-lap-history" data-hud-item="lapHistory" aria-label="Lap history"></div>

    <div class="gt-elapsed-bar" data-hud-item="elapsed" aria-label="Elapsed time">
      <span class="gt-micro-label">TIME</span>
      <strong class="gt-elapsed-val">0:00.000</strong>
    </div>

    <div class="gt-splits" data-hud-item="splits" aria-label="Sector splits"></div>

    <div class="gt-car-status" data-hud-item="carStatus" aria-label="Car status">
      <div class="gt-wheel-module">
        <span class="gt-compound-tag gt-compound-front">S4</span>
        <button type="button" class="gt-wheels interactive" aria-expanded="false" aria-label="Tyre and brake details" title="Tyre and brake details">
          ${buildChassisTyreSvg()}
          <i class="gt-tyre-bar" data-w="0"></i>
          <i class="gt-tyre-bar" data-w="1"></i>
          <i class="gt-tyre-bar" data-w="2"></i>
          <i class="gt-tyre-bar" data-w="3"></i>
        </button>
        <span class="gt-compound-tag gt-compound-rear">S4</span>
      </div>
      <div class="gt-arc-module gt-fuel-arc" aria-label="Fuel level">
        ${buildArcGaugeSvg('gt-fuel', 31, 4.2, -125, 125)}
        <span class="gt-arc-glyph">${hudIcon('fuel')}</span>
        <span class="gt-arc-e">E</span>
        <span class="gt-arc-f">F</span>
        <strong class="gt-arc-val gt-fuel-val">35.0 kg</strong>
      </div>
      <div class="gt-assist-grid" aria-label="Vehicle systems">
        <span class="gt-ring-icon" data-sys="abs" title="ABS">${hudIcon('abs')}<b>ABS</b></span>
        <span class="gt-ring-icon" data-sys="tc" title="Traction Control">${hudIcon('tc')}<b>TCS</b></span>
        <span class="gt-ring-icon" data-sys="pit" title="Pit Limiter">${hudIcon('pit')}<b>PIT</b></span>
        <span class="gt-ring-icon" data-sys="dmg" title="Damage">${hudIcon('damage')}<b>DMG</b></span>
      </div>
    </div>

    <div class="gt-dash" data-hud-item="dash" aria-label="Speed, gear, and pedals">
      <div class="gt-pedal-wrap gt-pedal-brake" aria-label="Brake">
        <div class="gt-bracket-track"><i class="gt-pedal-fill-brk"></i></div>
        <span class="gt-pedal-icon">${hudIcon('brake')}</span>
      </div>
      <div class="gt-drive">
        <span class="gt-auto-brake" hidden>${hudIcon('autoBrake')}AUTO BRAKE</span>
        <div class="gt-rpm-wrap">${buildGtRpmArchSvg()}</div>
        <div class="gt-drive-readouts">
          <div class="gt-speed"><small>km/h</small></div>
          <div class="gt-gear-col">
            <div class="gt-gear"></div>
            <span class="gt-trans">AT</span>
          </div>
        </div>
        <div class="gt-drive-lamps">
          <span class="gt-lamp" data-lamp="tc">TCS</span>
          <span class="gt-lamp" data-lamp="abs">ABS</span>
          <span class="gt-lamp" data-lamp="pit">PIT</span>
        </div>
      </div>
      <div class="gt-pedal-wrap gt-pedal-gas" aria-label="Throttle">
        <div class="gt-bracket-track"><i class="gt-pedal-fill-thr"></i></div>
        <span class="gt-pedal-icon">${hudIcon('power')}</span>
      </div>
    </div>

    <div class="gt-right-cluster" data-hud-item="rightCluster" aria-label="G-load and power">
      <div class="gt-assist-grid gt-right-rings" aria-label="Electronic aids">
        <span class="gt-ring-icon" data-sys="autoBrk" title="Brake Assist">${hudIcon('autoBrake')}<b>BRK</b></span>
        <span class="gt-ring-icon" data-sys="shift" title="Shift Indicator">${hudIcon('power')}<b>RPM</b></span>
      </div>
      <div class="gt-arc-module gt-power-arc" aria-label="${isTurbo ? 'Turbo power output' : 'Engine power output'}">
        ${buildArcGaugeSvg('gt-power', 31, 4.2, -125, 125)}
        <span class="gt-arc-glyph">${hudIcon(isTurbo ? 'turbo' : 'power')}</span>
        <span class="gt-arc-e">0</span>
        <span class="gt-arc-f">${Math.round(peakPowerKw)}</span>
        <strong class="gt-arc-val gt-power-val">0 kW</strong>
      </div>
      <div class="gt-load" aria-label="G-force meter"><div><i></i></div><span>0.0 G</span></div>
    </div>

    <div class="gt-alerts" data-hud-item="alerts"></div>
  `);

  main.append(mfd.root);
  find('.gt-overview-slot').append(overview.canvas);

  const movedNodes: Array<{ el: HTMLElement; origParent: Node; origNext: Node | null; dest: HTMLElement }> = [];
  const move = (to: string, ...selectors: string[]) => {
    const dest = find(to);
    for (const sel of selectors) {
      const el = find(sel);
      movedNodes.push({ el, origParent: el.parentNode!, origNext: el.nextSibling, dest });
      dest.append(el);
    }
  };
  move('.gt-clock-pill', '#h-lap-time');
  move('.gt-clock-meta', '#h-invalid');
  move('.gt-splits', '#h-lap-lbl', '.hud-sectors');
  move('.gt-speed', '#h-speed');
  move('.gt-gear', '#h-gear');
  move('.gt-alerts', '#h-p-pit', '#h-p-dmg');

  find('.mobile-race-summary').dataset.hudItem = 'position';
  find('.hud-standings').dataset.hudItem = 'standings';
  find('.hud-top-right').dataset.hudItem = 'pitAlerts';
  find('.hud-bottom-left').dataset.hudItem = 'minimap';
  find('.hud-tyre-board').dataset.hudItem = 'tyreBoard';
  find('.hud-instruments').dataset.hudItem = 'classicDash';
  const actionsEl = find('.hud-actions');
  const isPhone = window.matchMedia('(any-pointer: coarse) and (max-width: 720px), (any-pointer: coarse) and (max-height: 540px)').matches;
  if (isPhone) {
    find('.hud-camera').dataset.hudItem = 'camera';
    find('#hud-settings-btn').dataset.hudItem = 'settings';
    find('#hud-pause-btn').dataset.hudItem = 'pause';
  } else {
    actionsEl.dataset.hudItem = 'actions';
  }
  find('#h-mobile-position-group span').textContent = 'POSITION';

  const board = find('.hud-tyre-board');
  board.hidden = true;
  const wheelToggle = find<HTMLButtonElement>('.gt-wheels');
  wheelToggle.addEventListener('click', () => {
    board.hidden = !board.hidden;
    wheelToggle.setAttribute('aria-expanded', String(!board.hidden));
  });

  const timing = find('.hud-timing');
  timing.dataset.gtHidden = '1';
  let inClassic = false;

  const setClassicMode = (classic: boolean) => {
    if (inClassic === classic) return;
    inClassic = classic;
    if (classic) {
      for (let i = movedNodes.length - 1; i >= 0; i--) {
        const { el, origParent, origNext } = movedNodes[i];
        origParent.insertBefore(el, origNext && origNext.parentNode === origParent ? origNext : null);
      }
      board.hidden = false;
      find('.hud-sectors').hidden = false;
    } else {
      for (const { el, dest } of movedNodes) dest.append(el);
      board.hidden = true;
      wheelToggle.setAttribute('aria-expanded', 'false');
    }
  };

  const clockDelta = find('.gt-clock-delta');
  const elapsedVal = find('.gt-elapsed-val');
  const conditionIcon = find('.gt-condition-icon');
  const conditionText = find('.gt-condition-text');
  const lapHistoryEl = find('.gt-lap-history');
  const sectors = find('.hud-sectors');
  const frontCode = find('.gt-compound-front');
  const rearCode = find('.gt-compound-rear');
  const fuelVal = find('.gt-fuel-val');
  const fuelModule = find('.gt-fuel-arc');
  const powerVal = find('.gt-power-val');
  const powerModule = find('.gt-power-arc');
  const powerMaxLabel = find('.gt-power-arc .gt-arc-f');
  const transLabel = find('.gt-trans');
  const autoBrake = find('.gt-auto-brake');
  const loadText = find('.gt-load span');
  const loadDot = find('.gt-load i');
  const brakeFill = find('.gt-pedal-fill-brk');
  const thrFill = find('.gt-pedal-fill-thr');
  const rpmSegs = Array.from(main.querySelectorAll<SVGRectElement>('.gt-rpm-seg'));
  const rpmWrap = find('.gt-rpm-wrap');
  const tyreBars = Array.from(wheelToggle.querySelectorAll<HTMLElement>('.gt-tyre-bar'));
  const cells = Array.from(root.querySelectorAll<HTMLElement>('.tyre-cell'));
  const rings = {
    abs: find('[data-sys="abs"]'),
    tc: find('[data-sys="tc"]'),
    pit: find('[data-sys="pit"]'),
    dmg: find('[data-sys="dmg"]'),
    autoBrk: find('[data-sys="autoBrk"]'),
    shift: find('[data-sys="shift"]'),
  };
  const damageLabel = rings.dmg.querySelector('b')!;
  const lamps = {
    tc: find('[data-lamp="tc"]'),
    abs: find('[data-lamp="abs"]'),
    pit: find('[data-lamp="pit"]'),
  };

  let lastCondKey = '';
  let lastLapHistoryKey = '';
  let lastCompound = '';

  const setRing = (el: HTMLElement, state: 'off' | 'armed' | 'active' | 'warn') => {
    if (el.dataset.state !== state) el.dataset.state = state;
  };

  return {
    setMfdPage(page) {
      mfd.setPage(page);
    },
    setClassicMode,
    update(snap, assists) {
      if (inClassic) return;
      const t = snap.telemetry;
      const tm = snap.timing;

      if (t.enginePowerKw > peakPowerKw) {
        peakPowerKw = Math.ceil(t.enginePowerKw / 10) * 10;
        powerMaxLabel.textContent = String(peakPowerKw);
      }

      elapsedVal.textContent = snap.elapsedMs ? formatLapTime(snap.elapsedMs) : '0:00.000';

      const showDelta = Boolean(tm.bestLap && tm.lapStarted && tm.lapValid && snap.raceStartPhase !== 'finished');
      clockDelta.hidden = !showDelta;
      if (showDelta) {
        clockDelta.textContent = formatDelta(tm.liveDeltaMs);
        clockDelta.dataset.trend = tm.liveDeltaMs <= 0 ? 'gain' : 'loss';
      }

      const cond = conditionMeta(snap.wetness ?? 0);
      if (cond.label !== lastCondKey) {
        lastCondKey = cond.label;
        conditionIcon.innerHTML = hudIcon(cond.icon);
        conditionText.textContent = cond.label;
        conditionText.dataset.cond = cond.icon;
      }

      const recent = tm.completedLaps.slice(-3);
      const historyKey = `${tm.currentLap}|${tm.bestLap?.id ?? ''}|` +
        recent.map(l => `${l.lapNumber}:${l.lapTimeMs}:${l.valid}`).join(';');
      if (historyKey !== lastLapHistoryKey) {
        lastLapHistoryKey = historyKey;
        if (recent.length === 0) {
          lapHistoryEl.innerHTML = `<div class="gt-hist-row"><b>${tm.currentLap}</b><span>--:--.---</span></div>`;
        } else {
          lapHistoryEl.innerHTML = recent.map(l => {
            const best = tm.bestLap?.id === l.id;
            return `<div class="gt-hist-row${best ? ' is-best' : ''}${l.valid ? '' : ' is-invalid'}"><b>${l.lapNumber}</b><span>${formatLapTime(l.lapTimeMs)}</span></div>`;
          }).join('');
        }
      }

      overview.draw(t, snap.standings, snap.cameraMode, snap.pitPhase !== 'idle', false, snap.racingPreview, 'overview');
      sectors.hidden = !tm.sector1Ms && !tm.sector2Ms && !tm.sector3Ms;

      if (snap.tyreCompound !== lastCompound) {
        lastCompound = snap.tyreCompound;
        const code = shortCompoundCode(snap.tyreCompound);
        frontCode.textContent = code;
        rearCode.textContent = code;
      }

      for (let i = 0; i < 4; i++) {
        const w = t.wheels[i];
        const life = clamp(1 - w.wear, 0, 1) * 100;
        tyreBars[i].dataset.temp = cells[i].dataset.tyreState ?? 'ready';
        tyreBars[i].style.setProperty('--life', `${life.toFixed(1)}%`);
        tyreBars[i].dataset.low = String(life <= 25);
      }

      const fuelCap = Math.max(10, snap.fuelStartKg ?? spec.dryMassKg * 0.05, t.fuelKg);
      const fuelFrac = clamp(t.fuelKg / fuelCap, 0, 1);
      setArcGaugeFraction(fuelModule, 'gt-fuel', fuelFrac);
      fuelModule.dataset.low = String(fuelFrac <= 0.18 || t.fuelKg <= 5);
      setHudText(fuelVal, `${t.fuelKg.toFixed(1)} kg`);

      const kw = Math.max(0, t.enginePowerKw);
      const powerFrac = clamp(kw / Math.max(1, peakPowerKw), 0, 1);
      setArcGaugeFraction(powerModule, 'gt-power', powerFrac);
      setHudText(powerVal, `${Math.round(kw)} kW`);

      const rpmFrac = clamp(t.rpm / spec.limiterRpm, 0, 1);
      const litCount = Math.round(rpmFrac * rpmSegs.length);
      const atShift = t.rpm >= spec.shiftUpRpm;
      rpmWrap.classList.toggle('is-shift', atShift);
      for (let i = 0; i < rpmSegs.length; i++) {
        rpmSegs[i].classList.toggle('is-on', i < litCount);
      }

      brakeFill.style.height = `${(clamp(t.brake, 0, 1) * 100).toFixed(1)}%`;
      thrFill.style.height = `${(clamp(t.throttle, 0, 1) * 100).toFixed(1)}%`;

      setHudText(transLabel, assists?.autoGears ? 'AT' : 'MT');

      const absEngaged = (t.absRelease ?? 0) > 0.01;
      const tcEngaged = (t.tractionControlCut ?? 0) > 0.01;
      const brkAssistEngaged = (t.brakeAssistAdded ?? 0) > 0.02;
      const dmgMax = Math.max(t.damage.frontWing, t.damage.rearWing, t.damage.floor, ...t.damage.suspension);

      setRing(rings.abs, absEngaged ? 'active' : assists?.abs ? 'armed' : 'off');
      setRing(rings.tc, tcEngaged ? 'active' : (assists?.tractionControl ?? 0) > 0 ? 'armed' : 'off');
      setRing(rings.pit, t.pitLimiterActive ? 'active' : 'off');
      setRing(rings.dmg, dmgMax > 0.15 ? 'warn' : 'off');
      setHudText(damageLabel, dmgMax > .15 ? Math.round(100 * dmgMax) + '%' : 'DMG');
      setRing(rings.autoBrk, brkAssistEngaged ? 'active' : assists?.brakeAssist ? 'armed' : 'off');
      setRing(rings.shift, atShift ? 'warn' : 'off');

      lamps.tc.classList.toggle('is-on', tcEngaged);
      lamps.abs.classList.toggle('is-on', absEngaged);
      lamps.pit.classList.toggle('is-on', t.pitLimiterActive);
      autoBrake.hidden = !brkAssistEngaged;

      const g = Math.hypot(t.latG, t.longG);
      const radius = 42 / Math.max(2.2, g);
      loadDot.style.left = `${(50 + t.latG * radius).toFixed(1)}%`;
      loadDot.style.top = `${(50 - t.longG * radius).toFixed(1)}%`;
      setHudText(loadText, `${g.toFixed(1)} G`);

      mfd.update(snap, peakPowerKw);
    },
    dispose() {
      mfd.root.remove();
    },
  };
}
