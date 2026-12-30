import { setHudText } from './hudWidgets';
import { clamp, formatDelta, formatLapTime, RAD_TO_DEG } from '../core/math';
import { getCameraLabel } from '../graphics/cameraSystem';
import type { ControlPrompts } from '../input/controlPrompts';
import type { SimUiSnapshot } from '../sim/simulator';
import { DRIVERS, TEAMS } from '../sim/grid';
import type { TrackSpline } from '../track/trackSpline';
import { GT_R_SPEC, TYRE_COMPOUNDS } from '../physics/vehicleConfig';
import type { DriverAssists, HudLayoutData, HudPreferences, TyreCompoundId } from '../core/types';
import { mountGtHud } from './gtHud';
import {
  applyHudLayoutToRoot,
  createEmptyHudLayout,
  DEFAULT_HUD_PREFERENCES,
} from './hudLayout';
import { RaceMap } from './raceMap';
import { controlIcon } from './components/controlIcon';
import { escapeHtml } from './html';
import { PHONE_VIEWPORT } from './viewport';

interface HudRefs {
  hiddenNotice: HTMLElement;
  onlineStatus: HTMLElement;
  pitControls: HTMLElement;
  pitTyres: HTMLSelectElement;
  pitButton: HTMLButtonElement;
  pitButtonLabel: HTMLElement;
  pitShortcut: HTMLElement;
  pitStatus: HTMLElement;
  radio: HTMLElement;
  tyreStatus: HTMLElement;
  resultsButton: HTMLButtonElement;
  mainWrapper: HTMLElement;
  position: HTMLElement;
  mobilePosition: HTMLElement;
  mobilePositionTotal: HTMLElement;
  mobileLap: HTMLElement;
  mobileLapTotal: HTMLElement;
  mobileSpeed: HTMLElement;
  mobileGear: HTMLElement;
  mobileTach: HTMLElement;
  mobileRpm: HTMLElement;
  mobileAbs: HTMLElement;
  mobileTcs: HTMLElement;
  lapLabel: HTMLElement;
  lapTime: HTMLElement;
  delta: HTMLElement;
  bestTime: HTMLElement;
  s1: HTMLElement;
  s2: HTMLElement;
  s3: HTMLElement;
  invalidBadge: HTMLElement;
  standingsCard: HTMLElement;
  standingsTitle: HTMLElement;
  standingsList: HTMLElement;
  flagBadge: HTMLElement;
  camLabel: HTMLElement;
  camPrompt: HTMLElement;
  pausePrompt: HTMLElement;
  controlsHint: HTMLElement;
  perfOverlay: HTMLElement;
  lightsWrap: HTMLElement;
  lightPods: HTMLElement[];
  finishedWrap: HTMLElement;
  finishedPos: HTMLElement;
  devPanel: HTMLElement;
  tyreCells: {
    cell: HTMLElement;
    temp: HTMLElement;
    wear: HTMLElement;
    brake: HTMLElement;
  }[];
  speedDial: HTMLElement;
  rpmFill: HTMLElement;
  gearBox: HTMLElement;
  speedNum: HTMLElement;
  rpmSub: HTMLElement;
  throttleFill: HTMLElement;
  brakeFill: HTMLElement;
  pillPit: HTMLElement;
  pillDmg: HTMLElement;
  pillFuel: HTMLElement;
}

const SPEED_SWEEP = 264;
const SPEED_LIMIT = 360;

function showSector(node: HTMLElement, sector: number, time: number | null, reference: number | undefined, valid: boolean) {
  const delta = time && reference && valid ? time - reference : null;
  const label = 'S' + sector + ' ' + (time ? formatLapTime(time) : '--.---');
  if (node.textContent !== label) node.textContent = label;
  const state = delta === null ? '' : delta < -0.5 ? 'gain' : delta > 0.5 ? 'loss' : 'equal';
  if (node.dataset.split !== state) node.dataset.split = state;
  const title = delta === null ? '' : formatDelta(delta) + ' vs best lap';
  if (node.title !== title) node.title = title;
}

function speedScale(limit: number, interval: number): string {
  const major = 60;
  let marks = '';
  for (let speed = 0; speed <= limit; speed += interval) {
    const angle = -SPEED_SWEEP / 2 + SPEED_SWEEP * speed / limit;
    const rad = angle * Math.PI / 180;
    const labelled = speed % major === 0;
    marks += `<span class="speed-tick${labelled ? ' speed-tick-major' : ''}" style="--tick:${angle}deg"></span>`;
    if (labelled) {
      marks += `<span class="speed-mark" style="left:${50 + Math.sin(rad) * 37}%;top:${50 - Math.cos(rad) * 37}%">${speed}</span>`;
    }
  }
  return marks;
}

/**
 * Racing HUD driven by the simulator's UI snapshots.
 */
export class RacingHud {
  private standingsKey = '';
  private readonly container: HTMLElement;
  private readonly listeners = new AbortController();
  private readonly map: RaceMap;
  private readonly gtHud: ReturnType<typeof mountGtHud>;
  private readonly phone = window.matchMedia(PHONE_VIEWPORT);
  private refs: HudRefs | null = null;
  private lastPrompts: ControlPrompts | null = null;
  private lastRadioKey = '';
  private prefs: HudPreferences = { ...DEFAULT_HUD_PREFERENCES };
  private layout: HudLayoutData = createEmptyHudLayout();
  private layoutEditing = false;
  private layoutDirty = true;
  private lastSnap: SimUiSnapshot | null = null;
  private lastAssists: DriverAssists | undefined;
  private lastShowPerf = false;

  public onPauseClick?: () => void;
  public onCameraClick?: () => void;
  public onSettingsClick?: () => void;
  public onPitRequest?: (compound: TyreCompoundId) => void;
  public onSessionResults?: () => void;

  constructor(parent: HTMLElement, track: TrackSpline, private readonly spec = GT_R_SPEC) {
    this.container = document.createElement('div');
    this.container.className = 'hud-root';
    this.container.style.display = 'none';
    parent.appendChild(this.container);

    this.map = new RaceMap(track);
    this.mountDom();
    this.gtHud = mountGtHud(this.container, track, this.spec);
    this.applyPreferences(this.prefs);
    window.addEventListener('resize', () => {
      this.layoutDirty = true;
      if (this.container.style.display !== 'none') applyHudLayoutToRoot(this.container, this.layout, this.layoutEditing);
    }, { signal: this.listeners.signal });
  }

  public applyPreferences(prefs: HudPreferences): void {
    const prevMfd = this.prefs.defaultMfd;
    this.prefs = { ...prefs };
    const c = this.container;
    c.classList.remove('gt-style-broadcast', 'gt-style-minimal', 'gt-style-classic');
    c.classList.add(`gt-style-${prefs.gtStyle}`);
    this.gtHud.setClassicMode(prefs.gtStyle === 'classic');
    c.style.setProperty('--hud-opacity', String(prefs.hudOpacity));
    c.style.setProperty('--hud-global-scale', String(prefs.hudScale));
    c.dataset.hideRadar = String(!prefs.showRadar);
    c.dataset.hideMap = String(!prefs.showMap);
    c.dataset.hideStandings = String(!prefs.showStandings);
    c.dataset.hideLapHistory = String(!prefs.showLapHistory);
    c.dataset.hideDelta = String(!prefs.showDelta);
    c.dataset.hideAssists = String(!prefs.showAssistIcons);
    c.dataset.hidePedals = String(!prefs.showPedalBars);
    if (prevMfd !== prefs.defaultMfd) {
      this.gtHud.setMfdPage(prefs.defaultMfd);
    }
    this.layoutDirty = true;
    if (c.style.display !== 'none') applyHudLayoutToRoot(c, this.layout, this.layoutEditing);
  }

  public applyLayout(layout: HudLayoutData): void {
    this.layout = layout;
    this.layoutDirty = true;
    if (this.container.style.display !== 'none') applyHudLayoutToRoot(this.container, this.layout, this.layoutEditing);
  }

  public setLayoutEditing(editing: boolean): void {
    this.layoutEditing = editing;
    this.container.classList.toggle('hud-editing-active', editing);
    if (editing && this.refs) {
      this.container.style.display = 'block';
      this.refs.mainWrapper.style.display = 'block';
    }
    this.layoutDirty = true;
    applyHudLayoutToRoot(this.container, this.layout, editing);
    if (!editing && this.lastSnap) {
      this.update(this.lastSnap, this.lastShowPerf, this.lastAssists);
    }
  }

  private mountDom(): void {
    this.container.innerHTML = `
      <div id="hud-hidden-msg" style="display:none;position:fixed;top:16px;right:20px;font-size:11px;color:rgba(242,244,248,0.5);"></div>
      <p id="h-online-status" class="hud-online-status" hidden>Multiplayer connection lost</p>
      <div class="starting-lights-gantry" id="h-lights" style="display:none;">
        <div class="start-pod"></div>
        <div class="start-pod"></div>
        <div class="start-pod"></div>
        <div class="start-pod"></div>
        <div class="start-pod"></div>
      </div>
      <div class="starting-lights-gantry" id="h-finished" style="display:none;flex-direction:column;align-items:center;gap:6px;">
        <div style="font-size:12px;letter-spacing:0.2em;color:#e10600;font-weight:700;">CHECKERED FLAG</div>
        <div id="h-finished-pos" style="font-size:20px;font-weight:800;">FINISHED P1</div>
        <button id="h-results" class="btn crimson interactive" hidden>Session results</button>
      </div>
      <div id="hud-main">
        <div class="hud-top-left">
          <div class="mobile-race-summary" aria-label="Race progress">
            <div id="h-mobile-position-group"><span>POS</span><strong id="h-mobile-position">1</strong><small id="h-mobile-position-total"></small></div>
            <div><span>LAP</span><strong id="h-mobile-lap">1</strong><small id="h-mobile-lap-total"></small></div>
          </div>
          <div class="hud-card hud-timing">
            <div class="hud-timing-row">
              <div>
                <div class="hud-label" id="h-lap-lbl">LAP 1</div>
                <div class="hud-time" id="h-lap-time">0:00.000</div>
              </div>
              <div>
                <div class="hud-label">DELTA</div>
                <div class="hud-delta ahead" id="h-delta">---</div>
              </div>
              <div>
                <div class="hud-label">BEST</div>
                <div class="hud-best" id="h-best">--:--.---</div>
              </div>
            </div>
            <div class="hud-sectors">
              <span id="h-s1">S1 --.---</span>
              <span id="h-s2">S2 --.---</span>
              <span id="h-s3">S3 --.---</span>
            </div>
            <span id="h-invalid" class="hud-invalid" style="display:none;">Lap invalidated</span>
          </div>
          <div class="hud-card hud-standings" id="h-standings-card" style="display:none;">
            <div class="hud-label" id="h-standings-title">RACE</div>
            <div id="h-standings-list"></div>
          </div>
        </div>

        <div class="hud-top-right">
          <div class="mobile-instruments" aria-label="Digital speedometer">
            <div class="mobile-speed-gear">
              <div><strong id="h-mobile-speed">0</strong><span>km/h</span></div>
              <div><strong id="h-mobile-gear">1</strong><span>GEAR</span></div>
            </div>
            <div class="mobile-tach" id="h-mobile-tach" aria-hidden="true"><div id="h-mobile-rpm"></div></div>
            <div class="mobile-assists" aria-label="Enabled driving assists">
              <span id="h-mobile-tcs" hidden>${controlIcon('wheel')}TCS</span>
              <span id="h-mobile-abs" hidden>${controlIcon('brake')}ABS</span>
            </div>
          </div>
          <div id="h-pit-controls" class="hud-card hud-pit-controls interactive" hidden>
            <select id="h-pit-tyres" aria-label="Pit stop tyre compound">
              ${Object.entries(TYRE_COMPOUNDS).map(([id, compound]) =>
                `<option value="${id}" ${id === 'medium' ? 'selected' : ''}>${compound.name}</option>`).join('')}
            </select>
            <button id="h-box" class="btn" type="button" title="Request pit stop (B)"><span id="h-box-label">Box</span> <span id="h-box-key" class="hud-key">· B</span></button>
          </div>
          <p id="h-pit-status" class="hud-card hud-pit-status" hidden></p>
          <p id="h-radio" class="hud-card hud-radio" role="status" hidden></p>
          <div id="h-flag" class="hud-flag-badge" hidden>YELLOW FLAG</div>
          <div class="perf-overlay" id="h-perf" style="display:none;"></div>
        </div>

        <div class="dev-telemetry-panel" id="h-dev" style="display:none;"></div>

        <div class="hud-bottom-left">
          <div id="h-minimap-slot"></div>
        </div>

        <div class="hud-tyre-board" role="group" aria-label="Tyre and brake telemetry">
          <div class="hud-tyre-title">Tyre &amp; brake temps</div>
          <table class="tyre-grid" aria-label="Wheel temperatures and remaining tyre life">
            <thead><tr><th scope="col">Wheel</th><th scope="col">Tyre</th><th scope="col">Brake</th><th scope="col">Life</th></tr></thead>
            <tbody>
            ${['FL', 'FR', 'RL', 'RR']
              .map((id, idx) => `<tr class="tyre-cell" id="h-tyre-${idx}">
                <th scope="row"><i aria-hidden="true"></i>${id}</th>
                <td id="h-tyre-t-${idx}">—</td>
                <td id="h-tyre-b-${idx}">—</td>
                <td class="tyre-life"><span id="h-tyre-w-${idx}">—</span><i aria-hidden="true"></i></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>

        <div class="hud-instruments">
          <div class="speed-dial" id="h-tach" aria-label="Speedometer">
            <div class="speed-scale" aria-hidden="true">${speedScale(SPEED_LIMIT, 20)}</div>
            <div class="speed-needle" aria-hidden="true"></div>
            <div class="speed-readout">
              <div class="gear-box" id="h-gear" aria-label="Gear">1</div>
              <div class="speed-num" id="h-speed">0</div>
              <div class="hud-label speed-unit">km/h</div>
            </div>
            <div class="rpm-strip">
              <div class="rpm-strip-track"><div id="h-rpm-fill"></div></div>
              <div id="h-rpm-sub" class="hud-label">0 RPM</div>
            </div>
          </div>
          <div class="pedal-bars">
            <div>
              <div class="hud-label">Throttle</div>
              <div class="bar-track"><div class="bar-fill-throttle" id="h-thr" style="width:0%;"></div></div>
            </div>
            <div>
              <div class="hud-label">Brake</div>
              <div class="bar-track"><div class="bar-fill-brake" id="h-brk" style="width:0%;"></div></div>
            </div>
          </div>
          <div class="status-pills">
            <span class="pill" id="h-p-pit">PIT</span>
            <span class="pill" id="h-tyre-compound"></span>
            <span class="pill" id="h-p-dmg">DMG 0%</span>
            <span class="pill" id="h-p-fuel">FUEL 28.0kg</span>
          </div>
        </div>

        <div class="controls-hint" id="h-controls-hint"></div>
      </div>
      <nav class="hud-actions interactive" aria-label="Race controls">
        <button type="button" class="hud-camera" aria-label="Change camera" title="Change camera">
          ${controlIcon('camera')}<strong id="h-cam">${getCameraLabel('chase')}</strong><span id="h-cam-prompt" class="hud-key"></span>
        </button>
        <button id="hud-settings-btn" type="button" aria-label="Settings" title="Settings">${controlIcon('settings')}</button>
        <button id="hud-pause-btn" type="button" aria-label="Pause race" title="Pause race">
          ${controlIcon('pause')}<span id="h-pause-prompt" class="hud-key"></span>
        </button>
      </nav>
    `;

    const q = <T extends HTMLElement>(sel: string) => this.container.querySelector(sel) as T;
    const minimapSlot = q('#h-minimap-slot');
    minimapSlot.appendChild(this.map.canvas);

    q('#hud-pause-btn').addEventListener('click', () => {
      this.onPauseClick?.();
    });
    q('.hud-camera').addEventListener('click', () => this.onCameraClick?.());
    q('#hud-settings-btn').addEventListener('click', () => this.onSettingsClick?.());
    const pitButton = q<HTMLButtonElement>('#h-box');
    const pitControls = q('#h-pit-controls');
    const pitTyres = q<HTMLSelectElement>('#h-pit-tyres');
    const request = () => this.onPitRequest?.(pitTyres.value as TyreCompoundId);
    pitButton.addEventListener('click', request);
    const resultsButton = q<HTMLButtonElement>('#h-results');
    resultsButton.addEventListener('click', () => this.onSessionResults?.());
    window.addEventListener('keydown', event => {
      if (event.code === 'KeyB' && !event.repeat && !pitControls.hidden && !pitButton.disabled &&
        !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ||
          event.target instanceof HTMLSelectElement)) request();
    }, { signal: this.listeners.signal });

    this.refs = {
      onlineStatus: q('#h-online-status'),
      pitControls, pitButton, pitTyres, pitButtonLabel: q('#h-box-label'), pitShortcut: q('#h-box-key'),
      pitStatus: q('#h-pit-status'),
      radio: q('#h-radio'),
      tyreStatus: q('#h-tyre-compound'),
      resultsButton,
      hiddenNotice: q('#hud-hidden-msg'),
      mainWrapper: q('#hud-main'),
      position: q('#h-mobile-position-group'),
      mobilePosition: q('#h-mobile-position'),
      mobilePositionTotal: q('#h-mobile-position-total'),
      mobileLap: q('#h-mobile-lap'),
      mobileLapTotal: q('#h-mobile-lap-total'),
      mobileSpeed: q('#h-mobile-speed'),
      mobileGear: q('#h-mobile-gear'),
      mobileTach: q('#h-mobile-tach'),
      mobileRpm: q('#h-mobile-rpm'),
      mobileAbs: q('#h-mobile-abs'),
      mobileTcs: q('#h-mobile-tcs'),
      lapLabel: q('#h-lap-lbl'),
      lapTime: q('#h-lap-time'),
      delta: q('#h-delta'),
      bestTime: q('#h-best'),
      s1: q('#h-s1'),
      s2: q('#h-s2'),
      s3: q('#h-s3'),
      invalidBadge: q('#h-invalid'),
      standingsCard: q('#h-standings-card'),
      standingsTitle: q('#h-standings-title'),
      standingsList: q('#h-standings-list'),
      flagBadge: q('#h-flag'),
      camLabel: q('#h-cam'),
      camPrompt: q('#h-cam-prompt'),
      pausePrompt: q('#h-pause-prompt'),
      controlsHint: q('#h-controls-hint'),
      perfOverlay: q('#h-perf'),
      lightsWrap: q('#h-lights'),
      lightPods: Array.from(this.container.querySelectorAll('#h-lights .start-pod')),
      finishedWrap: q('#h-finished'),
      finishedPos: q('#h-finished-pos'),
      devPanel: q('#h-dev'),
      tyreCells: [0, 1, 2, 3].map((i) => ({
        cell: q(`#h-tyre-${i}`),
        temp: q(`#h-tyre-t-${i}`),
        wear: q(`#h-tyre-w-${i}`),
        brake: q(`#h-tyre-b-${i}`),
      })),
      speedDial: q('#h-tach'),
      rpmFill: q('#h-rpm-fill'),
      gearBox: q('#h-gear'),
      speedNum: q('#h-speed'),
      rpmSub: q('#h-rpm-sub'),
      throttleFill: q('#h-thr'),
      brakeFill: q('#h-brk'),
      pillPit: q('#h-p-pit'),
      pillDmg: q('#h-p-dmg'),
      pillFuel: q('#h-p-fuel'),
    };
  }

  public dispose(): void {
    this.gtHud.dispose();
    this.listeners.abort();
    this.container.remove();
  }

  public update(snap: SimUiSnapshot, showPerf: boolean, assists?: DriverAssists): void {
    this.lastSnap = snap;
    this.lastShowPerf = showPerf;
    this.lastAssists = assists;
    if (snap.mode === 'menu') {
      this.container.style.display = 'none';
      return;
    }

    const visible = snap.hudVisible || this.layoutEditing;
    this.container.style.display = 'block';
    this.container.classList.toggle('hud-gt-chase', snap.cameraMode === 'chase' || snap.cameraMode === 'chase-far');
    this.container.classList.toggle('hud-session-paused', snap.paused && !this.layoutEditing);
    this.container.classList.toggle('hud-is-hidden', !visible);
    const r = this.refs;
    if (!r) return;

    const prompts = snap.controlPrompts;
    if (this.lastPrompts !== prompts) {
      this.lastPrompts = prompts;
      r.hiddenNotice.textContent = `HUD Hidden · ${prompts.hudToggle} to show`;
      r.camPrompt.textContent = `[${prompts.cameraCycle}]`;
      r.pausePrompt.textContent = `[${prompts.pause}]`;
      r.pillPit.textContent = `PIT [${prompts.pitLimiter}]`;
      r.controlsHint.textContent = [
        `${prompts.throttle} Accelerate`, `${prompts.brake} Brake/Reverse`, `${prompts.steer} Steer`,
        `${prompts.shiftDown.split(' / ')[0]} / ${prompts.shiftUp.split(' / ')[0]} Shift`,
        `${prompts.clutch} Clutch`, `${prompts.look} Look`, `${prompts.resetCar} Reset`, `${prompts.hudToggle} HUD`, `${prompts.devTelemetry} Telemetry`,
      ].join(' · ');
    }

    r.hiddenNotice.style.display = visible ? 'none' : 'block';
    r.mainWrapper.style.display = visible ? 'block' : 'none';
    r.onlineStatus.hidden = !snap.onlineConnectionLost;
    r.resultsButton.hidden = !snap.resultsReady;
    r.lightsWrap.style.display = snap.raceStartPhase === 'lights' ? 'flex' : 'none';
    if (snap.raceStartPhase === 'lights') {
      for (let i = 0; i < r.lightPods.length; i++) {
        r.lightPods[i].classList.toggle('lit', i < snap.lightsLit);
      }
    }
    r.finishedWrap.style.display = snap.raceStartPhase === 'finished' ? 'flex' : 'none';
    if (snap.raceStartPhase === 'finished') {
      const result = snap.standings.find(s => s.isPlayer);
      r.finishedPos.textContent = snap.sessionLabel ? 'SESSION COMPLETE' : result?.disqualified ? 'DISQUALIFIED' :
        result?.notClassified ? 'NOT CLASSIFIED' : `FINISHED P${result?.position ?? 1}`;
    }
    if (!visible) return;

    const t = snap.telemetry;
    const tm = snap.timing;
    r.pitControls.hidden = !snap.pitAvailable || snap.paused;
    const pitActive = ['approach', 'service', 'exit'].includes(snap.pitPhase);
    r.pitButton.disabled = r.pitTyres.disabled = pitActive;
    r.pitShortcut.hidden = snap.pitPhase !== 'idle';
    setHudText(r.pitButtonLabel, {
      idle: 'Box', requested: 'Box this lap', approach: 'Drive to box', service: 'In the box', exit: 'Pit exit',
    }[snap.pitPhase]);
    r.pitStatus.hidden = !snap.pitAvailable || snap.paused || !snap.pitStatus;
    if (r.pitStatus.textContent !== snap.pitStatus) r.pitStatus.textContent = snap.pitStatus;
    r.radio.hidden = !snap.radio;
    if (snap.radio) {
      const priority = snap.radioMeta?.priority ?? 'normal';
      const speaker = snap.radioMeta?.speaker ?? 'Race Engineer';
      const radioKey = `${priority}|${speaker}|${snap.radio}`;
      if (this.lastRadioKey !== radioKey) {
        this.lastRadioKey = radioKey;
        r.radio.dataset.priority = priority;
        r.radio.innerHTML = `<span class="hud-radio-head"><span>${escapeHtml(speaker)}</span><span class="hud-radio-wave" aria-hidden="true"><i></i><i></i><i></i></span></span><span class="hud-radio-text">${escapeHtml(snap.radio)}</span>`;
      }
    } else if (this.lastRadioKey) {
      this.lastRadioKey = '';
      delete r.radio.dataset.priority;
      r.radio.textContent = '';
    }
    if (snap.blueFlag || snap.yellowFlag) {
      r.flagBadge.hidden = false;
      r.flagBadge.textContent = snap.blueFlag ? 'BLUE FLAG' : 'YELLOW FLAG';
      r.flagBadge.className = `hud-flag-badge ${snap.blueFlag ? 'blue' : 'yellow'}`;
    } else {
      r.flagBadge.hidden = true;
    }
    setHudText(r.tyreStatus, TYRE_COMPOUNDS[snap.tyreCompound].name.split(' (')[0].toUpperCase() +
      (snap.timePenalty ? ` · +${snap.timePenalty}s` : ''));

    const remaining = Math.ceil(snap.sessionSeconds ?? 0);
    const raceSession = snap.mode === 'race' || snap.mode === 'multiplayer';
    const finishedLap = raceSession && snap.raceStartPhase === 'finished' ? tm.lastLap : null;
    const lapNumber = finishedLap?.lapNumber ?? (raceSession ? Math.min(tm.currentLap, snap.raceLaps) : tm.currentLap);
    const lapTitle = !raceSession && !tm.lapStarted ? 'OUT LAP' : `LAP ${lapNumber}`;
    setHudText(r.lapLabel, snap.sessionLabel
      ? `${snap.sessionLabel.toUpperCase()} · ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`
      : `${lapTitle} · ${snap.mode.toUpperCase()}`);
    r.lapTime.textContent = formatLapTime(finishedLap?.lapTimeMs ?? tm.currentLapTimeMs);
    r.lapTime.style.color = tm.lapValid ? '#f2f4f8' : '#ef4444';
    r.delta.textContent = tm.bestLap && tm.lapStarted && tm.lapValid && !finishedLap ? formatDelta(tm.liveDeltaMs) : '---';
    r.delta.className = `hud-delta ${tm.liveDeltaMs <= 0 ? 'ahead' : 'behind'}`;
    setHudText(r.bestTime, tm.bestLap ? formatLapTime(tm.bestLap.lapTimeMs) : '--:--.---');
    const s1 = finishedLap?.sector1Ms ?? tm.sector1Ms;
    const s2 = finishedLap?.sector2Ms ?? tm.sector2Ms;
    const last = finishedLap ?? (tm.sector3Ms !== null && !s1 ? tm.lastLap : null);
    const valid = last?.valid ?? tm.lapValid;
    showSector(r.s1, 1, last?.sector1Ms ?? s1, tm.bestLap?.sector1Ms, valid);
    showSector(r.s2, 2, last?.sector2Ms ?? s2, tm.bestLap?.sector2Ms, valid);
    showSector(r.s3, 3, last?.sector3Ms ?? tm.sector3Ms, tm.bestLap?.sector3Ms, valid);
    r.invalidBadge.style.display = tm.lapValid ? 'none' : 'inline';
    if (!tm.lapValid) r.invalidBadge.textContent = tm.invalidationReason ?? 'Lap invalidated';

    if (snap.standings.length > 0) {
      r.standingsCard.style.display = 'block';
      const playerIndex = snap.standings.findIndex(s => s.isPlayer);
      const player = snap.standings[playerIndex];
      r.standingsTitle.textContent = snap.sessionLabel ? `P${player?.position ?? 1} · Session timing` :
        `P${player?.position ?? 1} · Lap ${Math.min(player?.lap ?? 1, snap.raceLaps)} / ${snap.raceLaps}`;
      // Centre the tower on the cars fighting for the player's position.
      const count = this.phone.matches ? 3 : 5;
      const start = Math.max(0, Math.min(playerIndex - Math.floor(count / 2), snap.standings.length - count));
      const visibleRows = snap.standings.slice(start, start + count);
      const rowsKey = visibleRows.map(s =>
        `${s.position}|${s.name}|${s.isPlayer}|${s.team}|${s.gapSec.toFixed(1)}|${s.bestLapMs}|${s.disqualified}|${s.notClassified}`).join(';');
      const standingsKey = `${Boolean(snap.sessionLabel)}|${snap.tyreCompound}|${rowsKey}`;
      if (this.standingsKey !== standingsKey) {
        this.standingsKey = standingsKey;
        const nodes: HTMLElement[] = [];
        for (const entry of visibleRows) {
          const row = document.createElement('div');
          row.className = entry.isPlayer ? 'standing-row standing-player' : 'standing-row';
          const team = entry.driverId === undefined ? undefined : TEAMS[DRIVERS[entry.driverId]?.team];
          if (team) {
            row.style.setProperty('--team-stripe', `#${team.accent.toString(16).padStart(6, '0')}`);
            row.style.setProperty('--driver-accent', `#${team.color.toString(16).padStart(6, '0')}`);
          }
          const place = document.createElement('span');
          place.className = 'standing-place';
          place.textContent = entry.disqualified ? 'DSQ' : entry.notClassified ? 'NC' : String(entry.position);
          const driver = document.createElement('span');
          driver.className = 'standing-driver';
          driver.textContent = entry.isPlayer ? 'You' : entry.name;
          if (entry.team) driver.title = entry.team;
          const badge = document.createElement('span');
          badge.className = 'standing-livery';
          const timing = document.createElement('span');
          timing.className = 'standing-time';
          timing.textContent = snap.sessionLabel
            ? entry.bestLapMs === undefined ? '—' : formatLapTime(entry.bestLapMs)
            : entry.position === 1 ? 'LDR' : `+${entry.gapSec.toFixed(1)}s`;
          row.append(place, driver, badge, timing);
          nodes.push(row);
        }
        r.standingsList.replaceChildren(...nodes);
      }
    } else {
      r.standingsCard.style.display = 'none';
    }

    setHudText(r.camLabel, getCameraLabel(snap.cameraMode));
    if (showPerf) {
      r.perfOverlay.style.display = 'block';
      const gpu = snap.perf.gpuTimeMs;
      const path = snap.perf.renderWidth ? `<br/>${snap.perf.renderWidth}×${snap.perf.renderHeight} · ${snap.perf.renderPath}` : '';
      r.perfOverlay.innerHTML = `${snap.perf.fps} FPS (${snap.perf.frameTimeMs}ms · 1%L ${snap.perf.onePercentLowFps}) · Phys ${snap.perf.physicsTimeMs}ms${gpu === undefined ? '' : ` · GPU ${gpu.toFixed(1)}ms`}${path}<br/>Draws ${snap.perf.drawCalls} · Tris ${Math.round(snap.perf.triangles / 1000)}k · Scale ${snap.perf.resolutionScale}x${snap.perf.memoryMb ? ` · ${snap.perf.memoryMb} MB` : ''}`;
    } else {
      r.perfOverlay.style.display = 'none';
    }

    if (snap.devTelemetryVisible) {
      r.devPanel.style.display = 'block';
      r.devPanel.innerHTML = `<div style="color:var(--interface-accent);font-weight:700;margin-bottom:4px;">LIVE PHYSICS TELEMETRY</div>
        <div>${Math.round(t.speedKmh)} km/h · Steer ${(t.steerAngleRad * RAD_TO_DEG).toFixed(1)}° · Yaw ${(t.angularVelocity.y * RAD_TO_DEG).toFixed(1)}°/s</div>
        <div>DF F/R: ${Math.round(t.downforceFrontN)} / ${Math.round(t.downforceRearN)} N · Drag: ${Math.round(t.dragN)} N</div>
        <div>RideH F/R: ${t.rideHeightFrontMm.toFixed(1)} / ${t.rideHeightRearMm.toFixed(1)} mm ${t.bottomingOut ? '<span style="color:#ef4444">BOTTOM</span>' : ''}</div>
        <div>G Long/Lat: ${t.longG.toFixed(2)} / ${t.latG.toFixed(2)} G</div>
        <div>Power: ${Math.round(t.enginePowerKw)} kW · Mass: ${t.totalMassKg.toFixed(1)} kg</div>
        <div>Wheel · Slip / Spin · Load · °C · Wear · μ</div>
        ${t.wheels.map(w => `<div>${w.id} · ${(w.slipAngleRad * RAD_TO_DEG).toFixed(1)}° / ${(w.slipRatio * 100).toFixed(0)}% · ${Math.round(w.normalLoadN)}N · ${Math.round(w.surfaceTempC)}°C · ${Math.round(w.wear * 100)}% · ${w.effectiveMu.toFixed(2)}
          <br/>${w.surface} · water ${w.waterDepthMm.toFixed(2)} mm</div>`).join('')}`;
    } else {
      r.devPanel.style.display = 'none';
    }

    if (this.prefs.gtStyle === 'classic') this.map.draw(t, snap.standings, snap.cameraMode, snap.pitPhase !== 'idle', this.phone.matches, snap.racingPreview, 'local');

    const { optimalTempC, tempWindowC } = TYRE_COMPOUNDS[snap.tyreCompound];
    for (let i = 0; i < 4; i++) {
      const w = t.wheels[i];
      const { cell, temp, wear, brake } = r.tyreCells[i];
      const delta = w.surfaceTempC - optimalTempC;
      const state = delta < -tempWindowC ? 'cold' : delta <= tempWindowC ? 'ready'
        : delta <= tempWindowC * 1.5 ? 'warm' : 'hot';
      if (cell.dataset.tyreState !== state) cell.dataset.tyreState = state;
      const brakeHot = String(w.brakeTempC >= 900);
      if (cell.dataset.brakeHot !== brakeHot) cell.dataset.brakeHot = brakeHot;
      const liveTemp = `${Math.round(w.surfaceTempC)}°C`;
      const liveBrake = `${Math.round(w.brakeTempC)}°C`;
      const life = Math.round(clamp(1 - w.wear, 0, 1) * 100);
      if (temp.textContent !== liveTemp) temp.textContent = liveTemp;
      if (brake.textContent !== liveBrake) brake.textContent = liveBrake;
      if (wear.textContent !== `${life}%`) {
        wear.textContent = `${life}%`;
        cell.style.setProperty('--tyre-life', `${life}%`);
        cell.dataset.tyreLow = String(life <= 25);
      }
    }

    const rpmFrac = clamp(t.rpm / this.spec.limiterRpm, 0, 1);
    const speedAngle = clamp(t.speedKmh / SPEED_LIMIT, 0, 1) * SPEED_SWEEP;
    r.speedDial.style.setProperty('--speed-angle', `${speedAngle.toFixed(1)}deg`);
    r.speedDial.classList.toggle('tach-shift', t.rpm >= this.spec.shiftUpRpm);
    r.rpmFill.style.width = `${Math.round(rpmFrac * 100)}%`;

    const gear = t.gear === 0 ? 'N' : t.gear < 0 ? 'R' : String(t.gear);
    const speed = String(Math.round(t.speedKmh));
    setHudText(r.gearBox, gear);
    setHudText(r.speedNum, speed);
    const player = snap.standings.find(item => item.isPlayer);
    const race = snap.mode === 'race' || snap.mode === 'multiplayer';
    r.position.hidden = !player;
    setHudText(r.mobilePosition, player ? String(player.position) : '');
    setHudText(r.mobilePositionTotal, `/${snap.standings.length}`);
    setHudText(r.mobileLap, String(lapNumber));
    setHudText(r.mobileLapTotal, race ? `/${snap.raceLaps}` : '');
    setHudText(r.mobileSpeed, speed);
    setHudText(r.mobileGear, gear);
    r.mobileRpm.style.width = `${Math.round(rpmFrac * 100)}%`;
    r.mobileTach.classList.toggle('at-shift', t.rpm >= this.spec.shiftUpRpm);
    r.mobileAbs.hidden = !assists?.abs;
    r.mobileTcs.hidden = !assists?.tractionControl;
    setHudText(r.rpmSub, `${Math.round(t.rpm)} RPM`);
    r.throttleFill.style.width = `${Math.round(t.throttle * 100)}%`;
    r.brakeFill.style.width = `${Math.round(t.brake * 100)}%`;

    r.pillPit.className = `pill ${t.pitLimiterActive ? 'active-amber' : ''}`;
    const dmgMax = Math.max(t.damage.frontWing, t.damage.rearWing, t.damage.floor, ...t.damage.suspension);
    const dmgPct = Math.round(dmgMax * 100);
    r.pillDmg.className = `pill ${dmgMax > 0.1 ? 'active-red' : ''}`;
    setHudText(r.pillDmg, `DMG ${dmgPct}%`);
    this.gtHud.update(snap, assists);
    setHudText(r.pillFuel, `FUEL ${t.fuelKg.toFixed(1)}kg`);
    if (this.layoutDirty) {
      this.layoutDirty = false;
      applyHudLayoutToRoot(this.container, this.layout, this.layoutEditing);
    }
  }
}
