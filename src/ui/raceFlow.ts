import { importArtwork, type Artwork } from '../graphics/artwork';
import { isTimeOfDay, TIMES } from '../core/timeOfDay';
import { DIFFICULTY_PRESETS } from '../ai/config';
import { raceStrategy } from './tyrePlan';
import { DEFAULT_LIVERY, type Livery } from '../graphics/livery';
import { resolveGarageParts, type GarageParts } from '../graphics/garageParts';
import { garageWorkshop, renderWorkshopDyno, GARAGE_BENCHMARKS, type GarageTab } from './components/garageWorkshop';
import { storage } from '../core/storage';
import { MultiplayerClient, ROOM_CODE } from '../multiplayer/client';
import { DEFAULT_TEAM, TEAMS } from '../sim/grid';
import { eventFor, RACE_EVENTS, vehicleStorageKey, type RaceEvent } from '../sim/raceEvents';
import type { SessionConfig } from '../sim/simulator';
import { carPortrait, carTitle, carGrid, circuitGrid, circuitPreview, drawCircuitTiles } from './components/racePicker';
import { controlIcon } from './components/controlIcon';
import { escapeHtml } from './html';

type Screen = 'online' | 'join' | 'cars' | 'tracks' | 'rules' | 'lobby' | 'paint';
export type RaceFlowEntry = 'race' | 'practice' | 'timetrial' | 'online' | 'garage' | 'tracks' | 'workshop';
const CONDITIONS = [[0, 'Dry'], [0.34, 'Damp'], [0.78, 'Wet']] as const;
const WEATHER_ICONS = ['sun', 'damp', 'rain'] as const;
const WEATHER_DETAILS = ['Dry asphalt suits slick tyres.', 'Brake earlier where the track is damp.', 'Brake earlier and consider wet-weather tyres.'] as const;
const PRACTICE_DRIVES = [['stock', 'RWD'], ['awd', 'AWD'], ['fwd', 'FWD']] as const;
const DIFFICULTIES = DIFFICULTY_PRESETS.map(p => [p.skill, p.label] as const);

interface FlowOptions {
  backdrop: HTMLElement;
  close: () => void;
  current: RaceEvent;
  defaults: SessionConfig;
  entry: RaceFlowEntry;
  invite?: string;
  drive: (event: RaceEvent, config?: SessionConfig, room?: MultiplayerClient) => void;
  updateLivery: (livery: Livery | null) => void;
  workshop: {
    open: (event: RaceEvent, frame: HTMLElement, paint: Livery) => Promise<boolean>;
    paint: (event: RaceEvent, paint: Livery) => void;
    close: () => void;
    resetView: () => void;
    zoomView: (amount: number) => void;
  };
}

export class RaceFlow {
  private screen: Screen;
  private selected: RaceEvent;
  private track: string;
  private room?: MultiplayerClient;
  private timer?: number;
  private busy = false;
  private message = '';
  private name = '';
  private assisted = false;
  private code: string;
  private readonly config: SessionConfig;
  private readonly events: readonly RaceEvent[];
  private paintReturn: Screen = 'cars';
  private retainFocus = '';
  private readonly mapResizeObserver = new ResizeObserver(() => {
    const map = this.options.backdrop.querySelector('.circuit-stage-map');
    if (map) drawCircuitTiles(map);
  });

  constructor(private readonly options: FlowOptions) {
    const { current, entry, invite, defaults, backdrop } = options;
    this.selected = current;
    this.track = current.circuit.id;
    this.events = RACE_EVENTS.filter(event => event.circuit.id === current.circuit.id);
    this.screen = invite ? 'join' : entry === 'online' ? 'online' : entry === 'tracks' ? 'tracks' : 'cars';
    this.code = invite ?? '';
    this.config = {
      mode: entry === 'online' ? 'multiplayer' : entry === 'practice' || entry === 'timetrial' ? entry : 'race',
      aiCount: entry === 'race' ? defaults.aiCount || 5 : 0,
      aiDifficulty: defaults.aiDifficulty || 0.96,
      timeOfDay: entry === 'online' ? 'daylight' : defaults.timeOfDay ?? 'daylight',
      wetness: entry === 'online' ? 0 : defaults.wetness || 0,
      raceLaps: defaults.raceLaps >= 2 && defaults.raceLaps <= (entry === 'online' ? 6 : 44) ? defaults.raceLaps : 3,
      team: defaults.team ?? DEFAULT_TEAM,
    };
    backdrop.classList.add('race-flow');
    backdrop.addEventListener('click', this.click);
    backdrop.addEventListener('input', this.input);
    backdrop.addEventListener('change', event => {
      if (event.target instanceof HTMLSelectElement) this.input(event);
    });
    backdrop.addEventListener('keydown', event => {
      if (!(event.target instanceof HTMLButtonElement) || event.target.id !== 'race-team') return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      this.stepTeam(event.key === 'ArrowLeft' ? -1 : 1);
    });
    backdrop.addEventListener('submit', event => {
      event.preventDefault();
      if (event.target instanceof HTMLFormElement && event.target.id === 'mp-owner-unlock') {
        void this.changeOwnerAccess(event.target.querySelector<HTMLInputElement>('input')!);
      } else if (this.screen === 'join') void this.connect('join');
      else if (this.screen === 'rules' && this.online) void this.connect('host');
    });
    this.render();
    if (entry === 'workshop') void this.openPaint();
  }

  public dispose(): void {
    this.mapResizeObserver.disconnect();
    window.clearInterval(this.timer);
    this.room?.leave();
    if (this.screen === 'paint') this.options.workshop.close();
  }

  private get online(): boolean { return this.options.entry === 'online'; }

  private get event(): RaceEvent { return eventFor(this.track, this.selected.car.id) ?? this.selected; }

  private go(screen: Screen): void {
    if (this.screen === 'paint') {
      this.options.backdrop.classList.remove('workshop-live');
      this.options.workshop.close();
    }
    this.message = '';
    this.screen = screen;
    this.options.backdrop.scrollTop = 0;
    this.options.backdrop.querySelector('.race-body')?.scrollTo(0, 0);
    this.render();
  }

  private carStage(): string {
    const { car } = this.selected;
    const stats = GARAGE_BENCHMARKS[car.id];
    return `
      <div class="race-car-stage">
        <div class="race-car-details">
          <p class="race-meta">GT3</p>
          ${carTitle(car, 'h3')}
          <p>${car.engineLabel}</p>
          <p class="race-meta">${car.dryMassKg.toLocaleString()} kg · ${car.gearRatios.length}-speed</p>
          ${stats ? `<p class="race-meta race-car-metrics">${stats.powerKw} kW · ${stats.maxKmh} km/h</p>` : ''}
          <button type="button" class="btn" data-action="paint">Open workshop</button>
        </div>
        <div class="race-car-portrait">
          ${carPortrait(car, this.screen === 'lobby' ? '(max-width: 540px) 87vw, 530px' : '(max-width: 540px) 87vw, (max-width: 1450px) 61vw, 875px')}
        </div>
      </div>`;
  }

  private render(content?: string): void {
    const { backdrop, entry } = this.options;
    this.mapResizeObserver.disconnect();
    const carDeckScroll = backdrop.querySelector('.car-deck')?.scrollLeft ?? 0;
    const oldCircuitDeck = backdrop.querySelector('.circuit-deck');
    const circuitDeckScroll = { left: oldCircuitDeck?.scrollLeft ?? 0, top: oldCircuitDeck?.scrollTop ?? 0 };
    const bodyScroll = backdrop.querySelector('.race-body')?.scrollTop ?? 0;
    const names: Record<Screen, string> = {
      online: 'Multiplayer', join: 'Join a race', cars: 'Choose your car',
      tracks: 'Choose a circuit', rules: 'Race setup', lobby: 'Starting grid', paint: 'Car workshop',
    };
    const stage = this.screen;
    backdrop.dataset.raceStage = stage;
    const briefing = stage === 'tracks' || stage === 'rules';
    const current = entry === 'garage' || entry === 'tracks' || entry === 'workshop' ? 'Showroom' :
      this.online ? 'Multiplayer' : entry === 'race' ? 'Quick Race' : entry === 'practice' ? 'Free Practice' : 'Time Trial';
    const nav = entry === 'garage' || entry === 'tracks' || entry === 'workshop' || stage === 'online' || stage === 'join' || stage === 'paint' ? ''
      : `<nav class="race-progress" aria-label="Race setup">
        ${[['cars', 'Car'], ['tracks', 'Circuit'], ['rules', 'Setup'], ...(this.online ? [['lobby', 'Grid']] : [])]
          .map(([id, label]) => `<span ${stage === id ? 'aria-current="step"' : ''}>${label}</span>`).join('')}
      </nav>`;
    let advance = '';
    if (stage === 'cars') advance = entry === 'garage' || entry === 'workshop' ? 'Use car' : 'Next · Circuit';
    if (stage === 'tracks') advance = entry === 'tracks' ? 'Use circuit' : 'Continue to setup';
    if (stage === 'rules') advance = this.online ? 'Create lobby' : 'Go to track';
    if (stage === 'paint') advance = 'Save build';
    backdrop.innerHTML = `
      <section class="race-shell">
        <header class="race-head">
          <div><p class="race-meta">${current}</p><h2 id="race-flow-title" tabindex="-1">${stage === 'rules' && !this.online && entry !== 'race' ? 'Session setup' : names[stage]}</h2></div>
          ${nav}
          <button class="btn" type="button" data-action="close" id="${this.online ? 'mp-close' : 'qr-close'}">${briefing ? `${controlIcon('left')}Exit` : stage === 'lobby' ? 'Leave lobby' : 'Close'}</button>
        </header>
        <main class="race-body ${stage === 'cars' ? 'race-body-cars' : ''}" data-screen="${stage}">
          ${content ?? this.page()}
        </main>
        <footer class="race-footer">
          <button type="button" class="btn" data-action="back" ${this.busy || (stage === 'online' || stage === 'lobby' || (entry === 'tracks' && stage === 'tracks') || (stage === 'cars' && !this.online)) ? 'hidden' : ''}>${briefing ? controlIcon('left') : '←'} Back</button>
          <p class="race-status" role="status">${this.message}</p>
          ${advance ? `<button class="btn crimson" type="button" data-action="next" ${this.busy ? 'disabled' : ''}>${advance} ${briefing ? controlIcon('right') : '<span aria-hidden="true">→</span>'}</button>` : ''}
          ${stage === 'lobby' ? '<button class="btn crimson" type="button" data-action="start" id="mp-start" hidden>Start race →</button>' : ''}
        </footer>
      </section>`;
    this.mountStrategy();
    drawCircuitTiles(backdrop);
    const largeMap = backdrop.querySelector('.circuit-stage-map');
    if (largeMap) this.mapResizeObserver.observe(largeMap);
    backdrop.querySelector('.race-body')?.scrollTo(0, bodyScroll);
    if (stage === 'join' || stage === 'rules') {
      const name = backdrop.querySelector<HTMLInputElement>('#mp-name');
      if (name) name.value = this.name;
      const code = backdrop.querySelector<HTMLInputElement>('#mp-code');
      if (code) code.value = this.code;
    }
    if (stage === 'lobby') this.refreshLobby();
    if (this.retainFocus) {
      backdrop.querySelector<HTMLElement>(this.retainFocus)?.focus({ preventScroll: true });
      this.retainFocus = '';
    } else if (stage === 'join') backdrop.querySelector<HTMLInputElement>(this.code ? '#mp-name' : '#mp-code')?.focus();
    else backdrop.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });

    const carDeck = backdrop.querySelector<HTMLElement>('.car-deck');
    const selectedTile = carDeck?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (carDeck && selectedTile) {
      carDeck.scrollLeft = carDeckScroll;
      const deckBounds = carDeck.getBoundingClientRect();
      const tileBounds = selectedTile.getBoundingClientRect();
      carDeck.scrollLeft += Math.min(0, tileBounds.left - deckBounds.left - 4)
        + Math.max(0, tileBounds.right - deckBounds.right + 4);
    }
    const circuitDeck = backdrop.querySelector<HTMLElement>('.race-body[data-screen="tracks"] .circuit-deck');
    const selectedCircuit = circuitDeck?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (circuitDeck && selectedCircuit) {
      circuitDeck.addEventListener('wheel', event => {
        if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX)>=Math.abs(event.deltaY) ||
            circuitDeck.scrollWidth<=circuitDeck.clientWidth) return;
        event.preventDefault();
        circuitDeck.scrollLeft+=event.deltaY*(event.deltaMode===1?24:1);
      }, {passive:false});
      circuitDeck.scrollTo(circuitDeckScroll);
      const deck = circuitDeck.getBoundingClientRect();
      const tile = selectedCircuit.getBoundingClientRect();
      circuitDeck.scrollBy(
        Math.min(0, tile.left - deck.left) + Math.max(0, tile.right - deck.right),
        Math.min(0, tile.top - deck.top) + Math.max(0, tile.bottom - deck.top - circuitDeck.clientHeight),
      );
    }
  }

  private page(): string {
    switch (this.screen) {
      case 'online':
        return `<div class="online-modes">
          <button type="button" class="mode-choice" data-action="host"><span class="race-meta">Private lobby</span><strong>Host race</strong><span>Pick your car, circuit and rules</span><b>→</b></button>
          <button type="button" class="mode-choice" data-action="join"><span class="race-meta">Room code</span><strong>Join race</strong><span>Find a friend’s starting grid</span><b>→</b></button>
        </div>`;
      case 'join':
        return `<form class="race-join">
          <label>Room code <input type="text" id="mp-code" maxlength="5" autocapitalize="characters" autocomplete="off" spellcheck="false"></label>
          <label>Driver name <input type="text" id="mp-name" maxlength="20" autocomplete="off" placeholder="Driver"></label>
          <button type="submit" class="btn crimson" ${this.busy ? 'disabled' : ''}>Join lobby →</button>
        </form>`;
      case 'cars':
        return this.carStage() + carGrid(this.events, this.selected);
      case 'tracks':
        return circuitPreview(this.event.circuit) + circuitGrid(RACE_EVENTS.filter(e => e.car.id === this.selected.car.id), this.track);
      case 'rules':
        return this.rules();
      case 'lobby':
        return `<div class="race-lobby">
          <div class="lobby-track">${circuitGrid([this.event], this.track)}</div>
          <div>
            <div class="menu-room-summary"><strong class="menu-room-code"></strong><button type="button" class="btn" data-action="share">Copy invite</button></div>
            <p class="race-meta" id="race-lobby-rules"></p>
            <div class="tyre-strategy"></div>
            <ul class="menu-room-drivers" aria-label="Drivers"></ul>
            ${this.room?.state.assisted && location.hash === '#owner' ? `
              <form class="race-options" id="mp-owner-unlock" autocomplete="off">
                <label>Owner key <input type="password" maxlength="64" required spellcheck="false" autocomplete="off"></label>
                <button class="btn" type="submit">Unlock owner panel</button>
              </form>
              <section class="race-options" id="mp-owner-panel" aria-label="Owner panel" hidden>
                <h3>Owner panel</h3>
                <p>GT3 boost adds 28% engine power, 16% tire grip, 15% downforce, 10% lower drag, reduced tire wear and fuel burn, and track-limits immunity for this race.</p>
                <button class="btn" type="button" data-action="owner-boost" aria-pressed="false">GT3 boost</button>
              </section>` : ''}
          </div>
        </div>
        <div class="lobby-cars">${this.carStage()}${carGrid(this.events, this.selected)}</div>`;
      case 'paint':
        return '';
    }
  }

  private mountStrategy() {
    const host=this.options.backdrop.querySelector<HTMLElement>('.tyre-strategy');
    if (!host) return;
    const room=this.room?.state;
    this.config.tyrePlan=raceStrategy(room?.wetness ?? this.config.wetness,
      room?.laps ?? this.config.raceLaps,host);
  }

  private rules(): string {
    const max = this.online ? 6 : 44;
    const { car, circuit } = this.event;
    const team = TEAMS[this.config.team ?? DEFAULT_TEAM];
    const aiRace = !this.online && this.config.mode === 'race';
    const range = (id: string, label: string, output: string, min: number, limit: number, value: number, unit = '') =>
      `<div class="setup-row setup-range"><label for="${id}">${label}</label>
        <input id="${id}" type="range" min="${min}" max="${limit}" value="${value}">
        <output id="${output}" for="${id}">${value}${unit}</output></div>`;
    const weatherIndex = this.config.wetness < 0.17 ? 0 : this.config.wetness < 0.56 ? 1 : 2;
    return `<div class="setup-brief">
      <section class="setup-car" aria-label="Selected car and circuit">
        <div class="setup-car-title"><p class="race-meta">GT3</p>${carTitle(car, 'h3')}</div>
        <div class="setup-car-image">${carPortrait(car, '(max-width: 620px) 90vw, 46vw')}</div>
        <div class="setup-venue">
          <canvas width="300" height="146" data-circuit-map="${circuit.id}" aria-hidden="true"></canvas>
          <div><strong>${escapeHtml(circuit.shortName)}</strong>
            <span>${escapeHtml(circuit.country)} · ${(circuit.lengthM / 1000).toFixed(3)} km</span></div>
        </div>
      </section>
      <form class="setup-controls">
        <div class="setup-weather" role="group" aria-labelledby="setup-time-label">
          <h3 id="setup-time-label">Time of day</h3>
          <div class="setup-weather-choices setup-time">${Object.entries(TIMES).map(([id, label]) =>
            `<button type="button" data-time="${id}" aria-pressed="${this.config.timeOfDay === id}">${label}</button>`).join('')}</div>
        </div>
        <div class="setup-weather" role="group" aria-labelledby="setup-weather-label"><h3 id="setup-weather-label">Track conditions</h3>
          <div class="setup-weather-choices">${CONDITIONS.map(([value, label], i) => `<button type="button" data-weather="${value}"
            data-weather-index="${i}" aria-pressed="${i === weatherIndex}">${controlIcon(WEATHER_ICONS[i])}<span>${label}</span></button>`).join('')}</div>
          <p id="setup-weather-detail">${WEATHER_DETAILS[weatherIndex]}</p>
        </div>
        ${this.config.mode === 'practice' ? `
          <div class="setup-weather" role="group" aria-labelledby="setup-drive-label">
            <h3 id="setup-drive-label">Practice drivetrain</h3>
            <div class="setup-weather-choices setup-drives">${PRACTICE_DRIVES.map(([id, label]) =>
              `<button type="button" data-drive="${id}" aria-pressed="${(this.config.practiceDrive ?? 'stock') === id}">${label}</button>`).join('')}</div>
            <p id="setup-drive-detail">RWD is standard. AWD and FWD laps stay in this session.</p>
          </div>` : ''}
        ${this.online ? '<div class="setup-row setup-driver"><label for="mp-name">Driver name</label><input id="mp-name" type="text" maxlength="20" autocomplete="off" placeholder="Driver"></div>' : ''}
        ${this.online ? `
          <div class="setup-row setup-competition" role="group" aria-label="GT3 room rules">
            <h3>Room rules</h3>
            <button type="button" data-assisted="false" aria-pressed="${!this.assisted}">Standard</button>
            <button type="button" data-assisted="true" aria-pressed="${this.assisted}">Allow owner boost</button>
          </div>` : ''}
        ${this.online || aiRace ? range('race-laps', 'Race distance', 'race-distance', 2, max, this.config.raceLaps, ' laps') : ''}
        ${aiRace ? `<div class="tyre-strategy"></div>${range('race-ai', 'AI opponents', 'race-field', 1, 19, this.config.aiCount)}
          <div class="setup-difficulty" role="group" aria-labelledby="setup-difficulty-label"><h3 id="setup-difficulty-label">AI difficulty</h3><div class="race-chips">
            ${DIFFICULTIES.map(([value, label]) => `<button type="button" data-difficulty="${value}" aria-pressed="${value === this.config.aiDifficulty}">${label}</button>`).join('')}
          </div></div>
          <div class="setup-row setup-team"><span id="setup-team-label">Team</span><div class="setup-team-choices">
            <button type="button" data-game-step="-1" tabindex="-1" aria-label="Previous team">${controlIcon('left')}</button>
            <button type="button" id="race-team" data-game-choice aria-labelledby="setup-team-label race-team-name" style="--team-ink:#${team.color.toString(16).padStart(6, '0')}">
              <span id="race-team-name">${escapeHtml(team.name)}</span>
            </button>
            <button type="button" data-game-step="1" tabindex="-1" aria-label="Next team">${controlIcon('right')}</button>
          </div></div>` : ''}
      </form>
    </div>`;
  }

  private stepTeam(direction: number): void {
    const button = this.options.backdrop.querySelector<HTMLButtonElement>('#race-team');
    if (!button) return;
    this.config.team = ((this.config.team ?? DEFAULT_TEAM) + direction + TEAMS.length) % TEAMS.length;
    const team = TEAMS[this.config.team];
    button.querySelector('#race-team-name')!.textContent = team.name;
    button.style.setProperty('--team-ink', `#${team.color.toString(16).padStart(6, '0')}`);
    button.focus({ preventScroll: true });
  }

  private input = (event: Event): void => {
    const element = event.target;
    if (element instanceof HTMLInputElement && element.type === 'file') return;
    if (this.screen === 'paint' && element instanceof HTMLInputElement && element.type === 'radio' && !element.checked) return;
    if (this.screen === 'paint' && (element instanceof HTMLInputElement || element instanceof HTMLSelectElement)) {
      if (element instanceof HTMLInputElement && element.name === 'number') {
        element.value = element.value.replace(/\D/g, '').slice(0, 3);
      }
      if (element.closest('[data-workshop-panel="livery"]') && element.name !== 'factoryPaint' && element.name !== 'paintFinish') {
        const factory = this.options.backdrop.querySelector<HTMLInputElement>('[name="factoryPaint"]');
        if (factory) factory.checked = false;
      }
      const draft = this.paintDraft();
      const wheelFinish = this.options.backdrop.querySelector<HTMLFieldSetElement>('.workshop-wheel-finish');
      if (wheelFinish) wheelFinish.disabled = draft.parts?.wheel === 'oem' || draft.parts?.wheel === 'twin-wheel';
      this.options.workshop.paint(this.selected, draft);
      return;
    }
    if (!(element instanceof HTMLInputElement)) return;
    if (element.id === 'mp-name') this.name = element.value;
    if (element.id === 'mp-code') this.code = element.value;
    if (element.id === 'race-laps') {
      this.config.raceLaps = Number(element.value);
      this.mountStrategy();
      this.options.backdrop.querySelector('#race-distance')!.textContent = `${element.value} laps`;
    }
    if (element.id === 'race-ai') {
      this.config.aiCount = Number(element.value);
      this.options.backdrop.querySelector('#race-field')!.textContent = element.value;
    }
  };

  private click = (event: MouseEvent): void => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!button || button.disabled) return;
    const d = button.dataset;
    const focus = (selector: string) => { this.retainFocus = selector; };
    if (d.assisted !== undefined && !this.busy) {
      this.assisted = d.assisted === 'true';
      this.options.backdrop.querySelectorAll<HTMLButtonElement>('[data-assisted]').forEach(option =>
        option.setAttribute('aria-pressed', String(option === button)));
    } else if (d.car && !this.busy) {
      const next = this.events.find(e => e.car.id === d.car);
      if (!next) return;
      if (this.room) void this.selectLobbyCar(next);
      else {
        this.selected = next;
        focus(`[data-car="${d.car}"]`);
        this.render();
      }
    } else if (d.track && this.screen === 'tracks') {
      this.track = d.track;
      focus(`[data-track="${d.track}"]`);
      this.render();
    }
    if (button.closest('.setup-team-choices')) this.stepTeam(d.gameStep === '-1' ? -1 : 1);
    for (const [attr, key] of [['weather', 'wetness'], ['difficulty', 'aiDifficulty']] as const) {
      if (d[attr] === undefined) continue;
      this.config[key] = Number(d[attr]);
      if (key==='wetness') this.mountStrategy();
      for (const item of button.parentElement!.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === button));
    }
    if (isTimeOfDay(d.time)) {
      this.config.timeOfDay = d.time;
      for (const item of button.parentElement!.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === button));
    }
    if (d.drive === 'stock' || d.drive === 'awd' || d.drive === 'fwd') {
      this.config.practiceDrive = d.drive;
      for (const item of button.parentElement!.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item === button));
    }
    if (d.weatherIndex !== undefined) {
      this.options.backdrop.querySelector('#setup-weather-detail')!.textContent = WEATHER_DETAILS[Number(d.weatherIndex)];
    }
    if (d.workshopTab && this.screen === 'paint') {
      this.setWorkshopTab(d.workshopTab as GarageTab);
      return;
    }
    switch (d.action) {
      case 'close': this.options.close(); break;
      case 'host': this.go('cars'); break;
      case 'join': this.go('join'); break;
      case 'next': void this.next(); break;
      case 'back':
        if (this.screen === 'paint' && this.options.entry === 'workshop') this.options.close();
        else if (this.screen === 'paint') this.go(this.paintReturn);
        else if (this.screen === 'rules') this.go('tracks');
        else if (this.screen === 'tracks') this.go('cars');
        else this.go('online');
        break;
      case 'share': void this.copyInvite(button); break;
      case 'start': void this.startRoom(); break;
      case 'owner-boost': void this.changeOwnerAccess(); break;
      case 'paint': void this.openPaint(); break;
      case 'reset-view': this.options.workshop.resetView(); break;
      case 'zoom-in': this.options.workshop.zoomView(-.17); break;
      case 'zoom-out': this.options.workshop.zoomView(.17); break;
    }
  };

  private async next(): Promise<void> {
    if (this.busy) return;
    if (this.screen === 'cars' && this.options.entry !== 'garage' && this.options.entry !== 'workshop') this.go('tracks');
    else if (this.screen === 'tracks' && this.options.entry !== 'tracks') this.go('rules');
    else if (this.screen === 'paint') await this.savePaint(this.paintDraft());
    else if (this.online) await this.connect('host');
    else {
      const config = this.options.entry === 'garage' || this.options.entry === 'tracks' ? undefined : {
        ...this.config, raceLaps: this.config.mode === 'race' ? this.config.raceLaps : 99,
      };
      this.options.close();
      this.options.drive(this.event, config);
    }
  }

  private savedWorkshopParts?: GarageParts;

  private artwork?: Artwork;

  private setupArtwork(saved?: Artwork): void {
    const form = this.options.backdrop.querySelector<HTMLFormElement>('#race-paint')!;
    const file = form.querySelector<HTMLInputElement>('#art-file')!;
    const status = form.querySelector<HTMLElement>('#art-status')!;
    const placement = form.querySelector<HTMLSelectElement>('[name=placement]')!;
    const remove = form.querySelector<HTMLButtonElement>('#art-remove')!;
    const display = (art?: Artwork) => {
      this.artwork = art;
      form.querySelector<HTMLElement>('#art-controls')!.hidden = !art;
      status.textContent = art ? `${art.width} × ${art.height} · Stored locally when you save`
        : 'Up to 4096 px · Use a large image for fine detail';
      form.querySelector<HTMLInputElement>('[name=hideDecals]')!.checked = !!art?.hideDecals;
      placement.selectedIndex = art?.badge ? 1 : 0;
      if (art) for (const key of ['zoom','opacity','x','y'] as const) {
        form.querySelector<HTMLInputElement>(`[name="${key}"]`)!.value = String(art[key]);
      }
    };
    display(saved);
    const preview = (art?: Artwork) => {
      display(art);
      placement.dispatchEvent(new Event('input', { bubbles: true }));
    };
    remove.onclick = () => preview();
    file.onchange = async () => {
      const image = file.files?.[0];
      if (!image) return;
      file.value = '';
      file.disabled = remove.disabled = true;
      status.textContent = 'Preparing image…';
      try {
        const art = await importArtwork(image);
        if (form.isConnected) preview(art);
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : 'Could not load image.';
      } finally {
        file.disabled = remove.disabled = false;
      }
    };
  }

  private paintDraft(): Livery {
    const form = this.options.backdrop.querySelector<HTMLFormElement>('#race-paint')!;
    const data = new FormData(form);
    const wheel = data.get('wheel');
    const parts = wheel === null ? undefined : resolveGarageParts({
      wheel: String(wheel),
      finish: Number(form.querySelector<HTMLInputElement>('[name="finish"]:checked')?.value ?? 0),
    });
    return {
      artwork: this.artwork && {
        ...this.artwork, hideDecals: data.has('hideDecals'), zoom: Number(data.get('zoom')), opacity: Number(data.get('opacity')),
        x: Number(data.get('x')), y: Number(data.get('y')), badge: data.get('placement') === 'Panel logos',
      },
      factoryPaint: data.has('factoryPaint'),
      finish: (data.get('paintFinish') as Livery['finish']) ?? 'metallic',
      parts,
      primary: parseInt(String(data.get('primary')).slice(1), 16),
      accent: parseInt(String(data.get('accent')).slice(1), 16),
      lettering: parseInt(String(data.get('lettering')).slice(1), 16),
      pattern: Number(data.get('pattern')),
      number: String(data.get('number')).replace(/\D/g, '').slice(0, 3),
      leftSticker: String(data.get('left')).trim().slice(0, 20),
      rightSticker: String(data.get('right')).trim().slice(0, 20),
    };
  }

  private async openPaint(): Promise<void> {
    const source = this.screen;
    const carEvent = this.selected;
    const stored = await storage.getKV<Livery>(vehicleStorageKey('livery', carEvent));
    if (this.screen !== source || !this.options.backdrop.isConnected || this.selected !== carEvent) return;
    this.paintReturn = source;
    this.screen = 'paint';
    this.options.backdrop.scrollTop = 0;
    this.options.backdrop.querySelector('.race-body')?.scrollTo(0, 0);
    const livery = stored ?? { ...DEFAULT_LIVERY, primary: carEvent.car.paintColor ?? DEFAULT_LIVERY.primary,
      rightSticker: carEvent.car.displayName.slice(0, 20), factoryPaint: true };
    this.savedWorkshopParts = livery.parts;
    this.render(garageWorkshop(carEvent.car, livery, 'parts'));
    renderWorkshopDyno(this.options.backdrop, carEvent.car);
    this.setupArtwork(livery.artwork);
    const frame = this.options.backdrop.querySelector<HTMLElement>('.workshop-frame')!;
    try {
      const live = await this.options.workshop.open(carEvent, frame, livery);
      if (live && frame.isConnected) {
        this.options.backdrop.classList.add('workshop-live');
        this.options.workshop.paint(carEvent, this.paintDraft());
      }
    } catch {
      if (frame.isConnected) {
        this.message = 'Preview unavailable. You can still save the build.';
        this.showStatus();
      }
    }
  }

  private setWorkshopTab(tab: GarageTab): void {
    const { backdrop } = this.options;
    for (const button of backdrop.querySelectorAll<HTMLButtonElement>('[data-workshop-tab]')) {
      const active = button.dataset.workshopTab === tab;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('active', active);
    }
    for (const panel of backdrop.querySelectorAll<HTMLElement>('[data-workshop-panel]')) {
      panel.hidden = panel.dataset.workshopPanel !== tab;
    }
    backdrop.querySelector('.workshop-sections')?.scrollTo(0, 0);
    if (tab === 'performance') renderWorkshopDyno(backdrop, this.selected.car);
    if (tab === 'parts') {
      const deck = backdrop.querySelector<HTMLElement>('.workshop-wheel-deck');
      const selected = deck?.querySelector<HTMLInputElement>('input:checked')?.parentElement;
      if (deck && selected) {
        const viewport = deck.getBoundingClientRect();
        const tile = selected.getBoundingClientRect();
        deck.scrollLeft += Math.min(0, tile.left - viewport.left - 2) + Math.max(0, tile.right - viewport.right + 2);
      }
    }
  }

  private async savePaint(livery: Livery): Promise<void> {
    if (this.screen !== 'paint' || this.busy || this.options.backdrop.querySelector('#art-file:disabled')) return;
    this.busy = true;
    try {
      const parts = livery.parts && { ...this.savedWorkshopParts, ...livery.parts };
      livery = { ...livery, parts };
      await storage.setKV(vehicleStorageKey('livery', this.selected), livery, !!livery.artwork);
      if (!this.options.backdrop.isConnected) return;
      if (this.selected.car.id === this.options.current.car.id) this.options.updateLivery(livery);
      this.busy = false;
      if (this.options.entry === 'workshop') this.options.close();
      else this.go(this.paintReturn);
    } catch {
      this.busy = false;
      this.message = 'Could not save the build.';
      this.showStatus();
    }
  }

  private showStatus(): void {
    const status = this.options.backdrop.querySelector('.race-status');
    if (status && status.textContent !== this.message) status.textContent = this.message;
  }

  private async connect(action: 'host' | 'join'): Promise<void> {
    if (this.busy) return;
    const code = this.code.trim().toUpperCase();
    if (action === 'join' && !ROOM_CODE.test(code)) {
      this.message = 'Enter a five-character room code.';
      this.showStatus();
      return;
    }
    this.busy = true;
    this.message = 'Connecting…';
    this.render();
    try {
      const room = await MultiplayerClient.enter(action, this.name, code, this.selected.car.id, action === 'host' ? {
        laps: this.config.raceLaps, category: 'gt', circuitId: this.track, timeOfDay: this.config.timeOfDay, wetness: this.config.wetness,
        assisted: this.assisted,
      } : undefined);
      if (!this.options.backdrop.isConnected) { room.leave(); return; }
      this.room = room;
      const state = room.state;
      const car = state.players.find(player => player.id === state.self)?.carId;
      const next = eventFor(state.circuitId, car ?? 'gt-r');
      if (!next) {
        room.leave();
        this.room = undefined;
        throw new Error('This room requires a newer version of Limitline.');
      }
      this.track = state.circuitId;
      this.selected = next;
      this.busy = false;
      this.go('lobby');
      this.timer = window.setInterval(() => this.refreshLobby(), 120);
    } catch (error) {
      this.busy = false;
      this.message = error instanceof Error ? error.message : 'Unable to connect.';
      this.render();
    }
  }

  private lobbyRoster = '';

  private refreshLobby(): void {
    const room = this.room;
    if (!room) return;
    const { state } = room;
    const driver = state.players.find(player => player.id === state.self);
    const car = driver?.carId;
    const event = eventFor(state.circuitId, car ?? 'gt-r');
    if (state.preparing && event && room.connected) {
      this.room = undefined;
      this.options.close();
      this.options.drive(event, { ...this.config, mode: 'multiplayer', timeOfDay: state.timeOfDay, wetness: state.wetness, raceLaps: state.laps }, room);
      return;
    }
    if (this.screen !== 'lobby') return;
    const backdrop = this.options.backdrop;
    backdrop.querySelector('.menu-room-code')!.textContent = state.code;
    const rules = backdrop.querySelector('#race-lobby-rules')!;
    rules.textContent = `GT3 · ${state.laps} laps · ${TIMES[state.timeOfDay ?? 'daylight']} · ${state.wetness >= 0.6 ? 'Wet' : state.wetness > 0 ? 'Damp' : 'Dry'} · Non-contact`;
    rules.textContent += state.assisted ? ' · Assisted · Owner boost allowed' : ' · Standard';
    const list = backdrop.querySelector('.menu-room-drivers')!;
    const summary = state.players.map(driver => [
      driver.name + (driver.id === state.self ? ' (you)' : '') + (driver.id === state.host ? ' · Host' : ''),
      (eventFor(this.track, driver.carId ?? 'gt-r')?.car.displayName ?? '') + (driver.ownerBoost ? ' · Owner boost' : ''),
    ]);
    const key = JSON.stringify(summary);
    if (!list.children.length || this.lobbyRoster !== key) {
      this.lobbyRoster = key;
      list.replaceChildren(...summary.map(([driver, model]) => {
        const li = document.createElement('li');
        li.textContent = driver;
        const details = document.createElement('span');
        details.textContent = model;
        li.append(details);
        return li;
      }));
    }
    const host = state.self === state.host;
    const start = backdrop.querySelector<HTMLButtonElement>('#mp-start')!;
    start.hidden = !host;
    start.disabled = this.busy || !room.connected || state.players.length < 2;
    const unlock = backdrop.querySelector<HTMLFormElement>('#mp-owner-unlock');
    const panel = backdrop.querySelector<HTMLElement>('#mp-owner-panel');
    if (unlock && panel) {
      unlock.hidden = !!state.ownerAccess;
      panel.hidden = !state.ownerAccess;
      unlock.querySelector('button')!.disabled = this.busy || !room.connected;
      const boost = panel.querySelector('button')!;
      boost.disabled = this.busy || !room.connected;
      boost.setAttribute('aria-pressed', String(!!driver?.ownerBoost));
      boost.textContent = driver?.ownerBoost ? 'Disable GT3 boost' : 'Enable GT3 boost';
    }
    if (!this.message) {
      const status = backdrop.querySelector('.race-status')!;
      status.textContent = !room.connected ? 'Connection lost. Rejoin the room.' :
        host ? state.players.length < 2 ? 'Waiting for another driver.' : '' : 'Waiting for the host.';
    }
  }

  private async changeOwnerAccess(keyField?: HTMLInputElement): Promise<void> {
    const room = this.room;
    if (this.busy || !room?.connected) return;
    this.busy = true;
    this.message = '';
    this.refreshLobby();
    try {
      if (keyField) {
        const key = keyField.value.trim();
        keyField.value = '';
        await room.unlockOwner(key);
      } else {
        const driver = room.state.players.find(player => player.id === room.state.self);
        await room.setOwnerBoost(!driver?.ownerBoost);
      }
    } catch (error) {
      this.message = error instanceof Error ? error.message : 'Could not update owner access.';
    } finally {
      this.busy = false;
      this.showStatus();
      this.refreshLobby();
    }
    if (!this.message && keyField) this.options.backdrop.querySelector<HTMLElement>('[data-action="owner-boost"]')?.focus();
  }

  private async selectLobbyCar(next: RaceEvent): Promise<void> {
    if (!this.room || this.busy) return;
    this.busy = true;
    this.message = '';
    this.refreshLobby();
    try { await this.room.selectCar(next.car.id); this.selected = next; }
    catch (error) { this.message = error instanceof Error ? error.message : 'Unable to select car.'; }
    finally { this.busy = false; }
    if (this.options.backdrop.isConnected) {
      this.retainFocus = `[data-car="${next.car.id}"]`;
      this.render();
    }
  }

  private async startRoom(): Promise<void> {
    if (!this.room || this.busy) return;
    this.busy = true;
    this.message = '';
    this.refreshLobby();
    try { await this.room.start(); }
    catch (error) { this.message = error instanceof Error ? error.message : 'Unable to start.'; }
    finally { this.busy = false; this.showStatus(); this.refreshLobby(); }
  }

  private async copyInvite(button: HTMLButtonElement): Promise<void> {
    if (!this.room) return;
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('room', this.room.state.code);
    try { await navigator.clipboard.writeText(url.href); button.textContent = 'Invite copied'; }
    catch { button.textContent = 'Share the room code'; }
    window.setTimeout(() => { if (button.isConnected) button.textContent = 'Copy invite'; }, 2200);
  }
}
