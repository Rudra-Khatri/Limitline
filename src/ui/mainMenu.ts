import { isTimeOfDay, TIMES } from '../core/timeOfDay';
import { DIFFICULTY_PRESETS } from '../ai/config';
import { raceStrategy } from './tyrePlan';
import { bindWorkshopOrbit } from './components/workshopOrbit';
import { formatLapTime } from '../core/math';
import { storage } from '../core/storage';
import { type MultiplayerClient, ROOM_CODE } from '../multiplayer/client';
import { DEFAULT_TEAM, DRIVERS, TEAMS } from '../sim/grid';
import { RACE_EVENTS, resolveRaceEvent, vehicleStorageKey, type RaceEvent } from '../sim/raceEvents';
import { CIRCUIT_LOADING_STEPS, SESSION_LOADING_STEPS, type SessionConfig, type Simulator } from '../sim/simulator';
import type { HudLayoutData, HudPreferences, LoadingStep } from '../core/types';
import { openHudLayoutEditor } from './hudLayoutEditor';
import {
  CAREER_ROUNDS, completeWeekendSession, constructorStandings, createWeekend, getWeekendSession, nextCareerRound,
  SESSIONS, type Weekend,
} from '../sim/weekend';
import { CAREER_STORAGE_KEY, completeCareerSession, TEAM_META, type CareerState } from '../career/careerState';
import { openCareerHub } from './careerHub';
import { RaceFlow, type RaceFlowEntry } from './raceFlow';
import { renderLimitlineLogo } from './components/logo';
import { carPortrait, carTitle } from './components/racePicker';
import { openGarageModal } from './garageModal';
import { escapeHtml } from './html';
import type { LoadingScreen } from './loadingScreen';
import { openSettingsModal } from './settingsModal';
import { openVideoMode } from './videoMode';
import { openPhotoMode } from './photoMode';
import { openCameraEditor } from './cameraEditor';
import { openDriveReport } from './driveReportScreen';
import { openTelemetryModal } from './telemetryModal';
import { PHONE_VIEWPORT } from './viewport';
import { controlIcon } from './components/controlIcon';
import { openGameScreen } from './components/gameScreen';
import { hasWorkshopModifications, type Livery } from '../graphics/livery';
import { openRecordsScreen } from './recordsScreen';

const artworkBlobIds = new WeakMap<Blob, number>();
let nextArtworkBlobId = 1;

function artworkBlobId(blob: Blob): number {
  let id = artworkBlobIds.get(blob);
  if (id === undefined) {
    id = nextArtworkBlobId++;
    artworkBlobIds.set(blob, id);
  }
  return id;
}

export function carPortraitCacheKey(carId: string, livery: Livery | null | undefined): string {
  if (!hasWorkshopModifications(livery) || !livery) return `${carId}:factory`;
  const art = livery.artwork;
  return JSON.stringify([
    carId,
    Boolean(livery.factoryPaint),
    livery.finish ?? 'metallic',
    livery.primary,
    livery.accent,
    livery.lettering,
    livery.pattern,
    livery.number,
    livery.leftSticker,
    livery.rightSticker,
    livery.parts?.wheel ?? 'oem',
    livery.parts?.finish ?? 0,
    art ? [artworkBlobId(art.image), art.width, art.height, art.zoom, art.x, art.y, art.opacity, art.badge, art.hideDecals] : null,
  ]);
}

export class MainMenuUi {
  private readonly root: HTMLElement;
  private readonly sim: Simulator;
  private menuEl: HTMLElement;
  private pauseEl: HTMLElement;
  private showroomView: HTMLElement | null = null;
  private readonly showroomObserver = new ResizeObserver(() => this.updateShowroomFrame());
  private readonly phoneViewport = window.matchMedia(PHONE_VIEWPORT);
  private programme?: Weekend;
  private activeCareer?: CareerState;
  private endingProgramme = false;
  private closeStudio?: () => void;
  private closePhoto?: () => void;
  private closeCamera?: () => void;
  private closeHudEditor?: () => void;
  private portraitKey: string | null = null;
  private portraitUrl: string | null = null;
  private portraitRequest = 0;
  private hudBridge?: {
    applyPreferences: (prefs: HudPreferences) => void;
    applyLayout: (layout: HudLayoutData) => void;
    setEditing: (editing: boolean) => void;
  };

  constructor(root: HTMLElement, sim: Simulator, private readonly loading: LoadingScreen,
    private readonly changeEvent: (event: RaceEvent, config?: SessionConfig, room?: MultiplayerClient) => void) {
    this.root = root;
    this.sim = sim;

    this.menuEl = document.createElement('div');
    this.menuEl.className = 'menu-shell';
    this.menuEl.addEventListener('scroll', () => this.updateShowroomFrame(), { passive: true });
    this.root.appendChild(this.menuEl);

    this.pauseEl = document.createElement('div');
    this.pauseEl.className = 'modal-backdrop pause-screen';
    this.pauseEl.style.display = 'none';
    this.root.appendChild(this.pauseEl);

    this.renderMenu();
    this.renderPauseOverlay();
    const url = new URL(location.href);
    if (sim.event.circuit.studio) return;
    const invite = url.searchParams.get('room')?.toUpperCase();
    if (invite && ROOM_CODE.test(invite)) {
      url.searchParams.delete('room');
      history.replaceState(null, '', url);
      this.openRaceFlow('online', 'm-multiplayer', invite);
    }
    const programme = url.searchParams.get('programme');
    if ((programme === 'career' || programme === 'weekend') && url.searchParams.get('drive') !== '1') {
      url.searchParams.delete('programme');
      history.replaceState(null, '', url);
      if (programme === 'career') void this.openCareer();
      else void this.openProgramme(false);
    }
  }

  public dispose(): void {
    this.closeHudEditor?.();
    this.closePhoto?.();
    this.closeCamera?.();
    this.closeStudio?.();
    this.invalidateCarPortrait();
    this.showroomObserver.disconnect();
    this.menuEl.remove();
    this.pauseEl.remove();
  }

  public setHudBridge(bridge: NonNullable<MainMenuUi['hudBridge']>): void {
    this.hudBridge = bridge;
  }

  public openHudEditor(): void {
    if (!this.hudBridge || this.closeHudEditor || this.loading.busy) return;
    const bridge = this.hudBridge;
    const platform = this.phoneViewport.matches ? 'phone' : 'desktop';
    this.pauseEl.style.display = 'none';
    this.closeHudEditor = openHudLayoutEditor({
      root: this.root,
      platform,
      initialLayout: this.sim.hudLayout,
      initialPrefs: this.sim.hudPreferences,
      setEditing: editing => bridge.setEditing(editing),
      onStyleChange: prefs => bridge.applyPreferences(prefs),
      onSave: (layout, prefs) => {
        this.closeHudEditor = undefined;
        this.sim.applyHudPreferences(prefs);
        this.sim.applyHudLayout(layout, true);
        bridge.applyPreferences(this.sim.hudPreferences);
        bridge.applyLayout(this.sim.hudLayout);
        this.pauseEl.style.display = 'flex';
      },
      onCancel: (originalLayout, originalPrefs) => {
        this.closeHudEditor = undefined;
        bridge.applyPreferences(originalPrefs);
        bridge.applyLayout(originalLayout);
        this.pauseEl.style.display = 'flex';
      },
    });
  }

  public setMenuVisible(visible: boolean): void {
    this.menuEl.style.display = visible ? 'grid' : 'none';
    if (visible) this.renderMenu();
  }

  private async launchSession(config: SessionConfig, room?: MultiplayerClient): Promise<void> {
    if (this.loading.busy) return;
    const mode = config.timed?.label ?? {
      practice: 'Free Practice', timetrial: 'Time Trial', race: config.programme ? 'Grand Prix' : 'Quick Race',
      qualifying: 'Qualifying', multiplayer: 'Multiplayer', menu: 'Showroom',
    }[config.mode];
    const title = config.programme
      ? `${this.activeCareer || this.programme?.career ? 'Driver Career' : 'Race Weekend'} · ${mode}`
      : mode;
    const steps = SESSION_LOADING_STEPS + (this.sim.circuitLoaded ? 0 : CIRCUIT_LOADING_STEPS) + Number(Boolean(room));
    try {
      await this.loading.run(title, steps, step => this.beginSession(config, step, room), this.sim.event.circuit.shortName);
    } catch (error) {
      room?.leave();
      this.sim.setPaused(false);
      this.sim.enterShowroom();
      this.setMenuVisible(true);
      this.loading.showError(`Could not load ${title}`, error, 'Return to showroom');
    }
  }

  private beginSession(config: SessionConfig, step: LoadingStep, room?: MultiplayerClient): Promise<void> {
    this.setMenuVisible(false);
    return this.sim.startSession(config, step, room);
  }

  public startProgrammeSession(programme: Weekend, config: SessionConfig, step: LoadingStep): Promise<void> {
    this.activeCareer = undefined;
    this.programme = programme;
    return this.beginSession(config, step);
  }

  public startCareerSession(career: CareerState, config: SessionConfig, step: LoadingStep): Promise<void> {
    this.programme = undefined;
    this.activeCareer = career;
    return this.beginSession(config, step);
  }

  private async returnToShowroom(): Promise<void> {
    if (this.loading.busy) return;
    try {
      await this.loading.run('Showroom', 2, step => this.sim.prepareShowroom(step, () => {
        this.sim.setPaused(false);
        this.sim.enterShowroom();
        this.setMenuVisible(true);
      }));
    } catch (error) {
      this.loading.showError('Could not load the showroom', error, 'Retry', () => location.reload());
    }
  }

  private updateShowroomFrame(): void {
    const frame = this.showroomView?.getBoundingClientRect();
    if (frame?.width && frame.height) this.sim.renderer.setShowroomFrame(frame);
  }

  private observeShowroom(view: HTMLElement | null): void {
    this.showroomObserver.disconnect();
    this.showroomView = view;
    if (view) this.showroomObserver.observe(view);
    this.updateShowroomFrame();
  }

  public setPauseVisible(visible: boolean): void {
    if (!visible) this.closeHudEditor?.();
    if (!visible) this.closePhoto?.();
    if (!visible) this.closeCamera?.();
    this.pauseEl.style.display = visible ? 'flex' : 'none';
    if (visible) this.renderPauseOverlay();
  }

  public openRaceSettings(): void {
    if (this.loading.busy) return;
    this.sim.setPaused(true);
    openSettingsModal(this.root, this.sim, this.loading, () => this.sim.setPaused(false), this.phoneViewport.matches ? 'controls' : 'graphics', {
      onHudChange: (prefs, layout) => {
        this.hudBridge?.applyPreferences(prefs);
        this.hudBridge?.applyLayout(layout);
      },
      onEditHud: this.hudBridge ? () => this.openHudEditor() : undefined,
    });
  }

  private invalidateCarPortrait(): void {
    this.portraitRequest++;
    this.portraitKey = null;
    if (this.portraitUrl) {
      URL.revokeObjectURL(this.portraitUrl);
      this.portraitUrl = null;
    }
  }

  private applyPortraitImg(url: string | null): void {
    const container = this.menuEl.querySelector<HTMLElement>('.game-car-portrait');
    if (!container) return;
    if (!url) {
      container.innerHTML = carPortrait(this.sim.event.car, '(max-width: 540px) 90vw, (max-width: 800px) 42vw, (max-width: 1500px) 34vw, 520px');
      return;
    }
    const img = document.createElement('img');
    img.src = url;
    img.width = 1200;
    img.height = 600;
    img.alt = '';
    img.decoding = 'async';
    img.draggable = false;
    img.setAttribute('data-portrait-pending', '');
    container.replaceChildren(img);
    const reveal = () => img.removeAttribute('data-portrait-pending');
    void img.decode().then(reveal, reveal);
  }

  private async refreshCarPortrait(): Promise<void> {
    const livery = this.sim.livery;
    const key = carPortraitCacheKey(this.sim.event.car.id, livery);
    if (!hasWorkshopModifications(livery)) {
      this.invalidateCarPortrait();
      this.portraitKey = key;
      this.applyPortraitImg(null);
      return;
    }
    if (this.portraitKey === key && this.portraitUrl) {
      this.applyPortraitImg(this.portraitUrl);
      return;
    }
    const request = ++this.portraitRequest;
    const blob = await this.sim.captureCarPortrait().catch(() => null);
    if (request !== this.portraitRequest || !this.menuEl.isConnected) return;
    if (carPortraitCacheKey(this.sim.event.car.id, this.sim.livery) !== key) return;
    if (!blob) {
      this.menuEl.querySelector('.game-car-portrait img')?.removeAttribute('data-portrait-pending');
      return;
    }
    if (this.portraitUrl) URL.revokeObjectURL(this.portraitUrl);
    this.portraitUrl = URL.createObjectURL(blob);
    this.portraitKey = key;
    this.applyPortraitImg(this.portraitUrl);
  }

  private renderMenu(): void {
    const { circuit, car } = this.sim.event;
    const circuitName = escapeHtml(circuit.shortName);
    const bestLap = this.sim.lapHistory.find(lap => lap.valid);
    const modified = hasWorkshopModifications(this.sim.livery);
    const key = carPortraitCacheKey(car.id, this.sim.livery);
    const cachedUrl = modified && this.portraitKey === key ? this.portraitUrl : null;
    const portraitHtml = cachedUrl
      ? `<img src="${cachedUrl}" width="1200" height="600" alt="" decoding="async" draggable="false">`
      : carPortrait(car, '(max-width: 540px) 90vw, (max-width: 800px) 42vw, (max-width: 1500px) 34vw, 520px')
          .replace('<img ', modified ? '<img data-portrait-pending ' : '<img ');
    this.menuEl.innerHTML = `
      <header class="game-masthead">
        ${renderLimitlineLogo()}
        <nav class="game-header-actions" aria-label="Showroom controls">
          <button class="game-command game-circuit" id="m-circuits" type="button" aria-haspopup="dialog" aria-label="Change circuit, ${circuitName}">
            <span class="command-icon">${controlIcon('circuit')}</span>
            <span class="command-copy"><small>Circuit</small><strong>${circuitName}</strong></span>
            ${controlIcon('right')}
          </button>
          <button class="game-command game-tools" id="m-tools" type="button" aria-haspopup="dialog" aria-label="Tools">
            ${controlIcon('hub')}<span>Tools</span>
          </button>
          <button class="game-command game-settings" id="m-settings" type="button" aria-haspopup="dialog" aria-label="Settings">
            ${controlIcon('settings')}<span>Settings</span>
          </button>
        </nav>
      </header>

      <main class="game-home">
        <section class="game-drive" aria-label="Single-player driving modes">
          <button id="m-race" class="game-feature primary" aria-haspopup="dialog">
            <span class="game-feature-copy"><strong>Quick Race</strong><span>Race the AI</span></span>
            <span class="game-tile-arrow" aria-hidden="true">↗</span>
          </button>
          <div class="game-quick-sessions">
            <button id="m-drive" class="game-tile" aria-haspopup="dialog"><strong>Free Practice</strong><span>Open track</span></button>
            <button id="m-timetrial" class="game-tile" aria-haspopup="dialog"><strong>Time Trial</strong><span>${bestLap ? `Best · ${formatLapTime(bestLap.lapTimeMs)}` : 'Chase your best lap'}</span></button>
          </div>
        </section>
        <section class="game-car" aria-labelledby="menu-car-name">
          <div class="game-car-title">
            <p class="game-car-class">GT3</p>
            ${carTitle(car, 'h1', 'menu-car-name')}
            <p>${car.engineLabel}</p>
          </div>
          <div class="game-car-portrait" aria-hidden="true">
            ${portraitHtml}
          </div>
          <div class="game-car-actions">
            <button id="m-car" class="btn" aria-haspopup="dialog">Choose car <span aria-hidden="true">↗</span></button>
            <button id="m-workshop" class="btn game-workshop" aria-haspopup="dialog">Workshop</button>
            <button id="m-garage" class="btn" aria-haspopup="dialog">Car setup</button>
          </div>
        </section>
        <section class="game-programmes" aria-label="Championships and multiplayer">
          <button id="m-career" class="game-tile game-career" aria-haspopup="dialog"><strong>Driver Career</strong><span>Race a full season</span></button>
          <button id="m-weekend" class="game-tile game-weekend" aria-haspopup="dialog"><strong>Race Weekend</strong><span>Practice, qualify, race</span></button>
          <button id="m-multiplayer" class="game-tile game-multiplayer" aria-haspopup="dialog"><strong>Multiplayer</strong><span>Host or join a room</span></button>
        </section>
      </main>

    `;
    this.sim.setShowroomRendering(false);
    if (modified && !cachedUrl) void this.refreshCarPortrait();
    const on = (id: string, action: () => void) => this.menuEl.querySelector(id)?.addEventListener('click', action);
    on('#m-race', () => this.openRaceFlow('race', 'm-race'));
    on('#m-drive', () => this.openRaceFlow('practice', 'm-drive'));
    on('#m-timetrial', () => this.openRaceFlow('timetrial', 'm-timetrial'));
    on('#m-multiplayer', () => this.openRaceFlow('online', 'm-multiplayer'));
    on('#m-car', () => this.openRaceFlow('garage', 'm-car'));
    on('#m-workshop', () => this.openRaceFlow('workshop', 'm-workshop'));
    on('#m-circuits', () => this.openRaceFlow('tracks', 'm-circuits'));
    on('#m-weekend', () => void this.openProgramme(false));
    on('#m-career', () => void this.openCareer());
    on('#m-garage', () => openGarageModal(this.root, this.sim, () => this.renderMenu()));
    on('#m-tools', () => this.openTools());
    on('#m-settings', () => openSettingsModal(this.root, this.sim, this.loading, () => this.renderMenu()));
  }

  public async openTrackEditor(openPits = false, onClose?: () => void): Promise<void> {
    if (this.closeStudio || this.loading.busy) return;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.tabIndex = -1;
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', 'Track Editor');
    const pending = document.createElement('p');
    pending.setAttribute('role', 'status');
    pending.textContent = 'Opening Track Editor…';
    backdrop.append(pending);
    this.root.append(backdrop);
    this.menuEl.inert = true;
    let dispose: (() => void) | undefined;
    const close = this.closeStudio = () => {
      this.closeStudio = undefined;
      dispose?.();
      backdrop.remove();
      this.menuEl.inert = false;
      if (onClose) onClose();
      else this.menuEl.querySelector<HTMLButtonElement>('#m-tools')?.focus();
    };
    backdrop.focus();
    try {
      const { openStudioEditor } = await import('../studio/editor');
      dispose = await openStudioEditor(backdrop, {
        close,
        openPits,
        play(projectId, pitTest) {
          const url = new URL(location.href);
          url.searchParams.delete('studio');
          url.searchParams.set('track-test', projectId);
          if (pitTest) url.searchParams.set('track-pits', '1');
          else url.searchParams.delete('track-pits');
          location.assign(url);
        },
      });
    } catch (error) {
      close();
      this.loading.showError('Could not open Track Editor', error, 'Return to showroom');
    }
  }

  private exitPlaytest(openEditor: boolean): void {
    const url = new URL(location.href);
    const pitTest = url.searchParams.get('track-pits') === '1';
    url.searchParams.delete('track-test');
    url.searchParams.delete('track-pits');
    if (openEditor) url.searchParams.set('studio', pitTest ? 'pits' : '1');
    location.assign(url);
  }

  private readonly refreshWorkshopFrame = () => this.updateShowroomFrame();

  private openRaceFlow(entry: RaceFlowEntry, trigger: string, invite?: string): void {
    let flow: RaceFlow;
    let unbindOrbit: (() => void) | undefined;
    const { backdrop, close } = this.createMenuDialog(trigger, 'race-flow-title', () => flow.dispose());
    this.sim.setShowroomRendering(false);
    flow = new RaceFlow({
      backdrop, close, current: this.sim.event, defaults: this.sim.sessionConfig, entry, invite,
      updateLivery: livery => {
        this.sim.applySavedLivery(livery);
        this.invalidateCarPortrait();
      },
      workshop: {
        open: async (event, frame, paint) => {
          this.menuEl.style.visibility = 'hidden';
          this.observeShowroom(frame);
          backdrop.addEventListener('scroll', this.refreshWorkshopFrame, { passive: true, capture: true });
          const live = await this.sim.showWorkshopCar(event, paint);
          if (live && frame.isConnected) {
            this.sim.renderer.setWorkshopActive(true);
            unbindOrbit = bindWorkshopOrbit(frame, this.sim.renderer);
            this.sim.setShowroomRendering(true);
          }
          return live;
        },
        paint: (event, paint) => this.sim.paintWorkshopCar(event, paint),
        resetView: () => this.sim.renderer.resetShowroomView(),
        zoomView: amount => this.sim.renderer.zoomShowroom(amount),
        close: () => {
          unbindOrbit?.();
          this.sim.renderer.setWorkshopActive(false);
          this.sim.closeWorkshop();
          this.sim.setShowroomRendering(false);
          backdrop.removeEventListener('scroll', this.refreshWorkshopFrame, true);
          this.menuEl.style.visibility = '';
          this.observeShowroom(null);
          void this.refreshCarPortrait();
        },
      },
      drive: (event, config, room) => {
        if (event.id !== this.sim.event.id) this.changeEvent(event, config, room);
        else if (config) void this.launchSession(config, room);
      },
    });
  }

  private createMenuDialog(triggerId: string, titleId: string, onClose?: () => void): { backdrop: HTMLElement; close: () => void } {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop menu-dialog';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', titleId);
    backdrop.tabIndex = -1;
    const close = () => {
      backdrop.remove();
      this.menuEl.inert = false;
      onClose?.();
      this.menuEl.querySelector<HTMLElement>(`#${triggerId}`)?.focus({ preventScroll: true });
    };
    backdrop.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') close();
    });
    this.menuEl.inert = true;
    this.root.appendChild(backdrop);
    return { backdrop, close };
  }

  private loadCircuit(event: string, programme?: 'career' | 'weekend'): void {
    const url = new URL(location.href);
    url.searchParams.set('event', event);
    if (programme) {
      url.searchParams.set('programme', programme);
      url.searchParams.set('drive', '1');
    }
    location.assign(url);
  }

  public async finishProgrammeSession(endTimed = false): Promise<void> {
    if (this.activeCareer && !this.endingProgramme) {
      const career = this.activeCareer;
      const result = this.sim.getEventResults(endTimed);
      if (!result) return;
      this.endingProgramme = true;
      const next = completeCareerSession(career, result);
      this.activeCareer = undefined;
      await storage.setKV(CAREER_STORAGE_KEY, next);
      await this.returnToShowroom();
      this.endingProgramme = false;
      void this.openCareer();
      return;
    }
    const programme = this.programme;
    if (!programme || this.endingProgramme) return;
    const result = this.sim.getEventResults(endTimed);
    if (!result) return;
    this.endingProgramme = true;
    const next = completeWeekendSession(programme, result);
    this.programme = undefined;
    await storage.setKV(vehicleStorageKey(programme.career ? 'career' : 'weekend', this.sim.event), next);
    await this.returnToShowroom();
    this.endingProgramme = false;
    await this.openProgramme(programme.career);
  }

  private async openCareer(): Promise<void> {
    if (this.loading.busy) return;
    this.menuEl.inert = true;
    await openCareerHub({
      root: this.root,
      currentEvent: this.sim.event,
      onClose: () => {
        this.menuEl.inert = false;
        this.menuEl.querySelector<HTMLElement>('#m-career')?.focus({ preventScroll: true });
      },
      onDriveSession: (state, config, eventId) => {
        if (eventId !== this.sim.event.id) {
          this.loadCircuit(eventId, 'career');
          return;
        }
        this.programme = undefined;
        this.activeCareer = state;
        const meta = TEAM_META[state.teamIndex];
        config.radioSpeaker = meta.engineer;
        config.voiceRadio = state.voiceRadio;
        config.radioSfx = state.radioSfx;
        void this.launchSession(config);
      },
    });
  }

  private async openProgramme(career: boolean): Promise<void> {
    const key = career ? 'career' : 'weekend';
    const saveKey = vehicleStorageKey(key, this.sim.event);
    const { backdrop, close } = this.createMenuDialog(`m-${key}`, 'programme-title');
    let save = await storage.getKV<Weekend>(saveKey);
    if (save) save.event = resolveRaceEvent(save.event).id;
    if (!backdrop.isConnected) return;
    const persist = async (next: Weekend) => {
      save = next;
      await storage.setKV(saveKey, next);
      if (backdrop.isConnected) render();
    };
    const render = () => {
      const state = save;
      const heading = career ? 'Driver Career' : 'Race Weekend';
      const event = RACE_EVENTS.find(item => item.id === state?.event) ?? this.sim.event;
      const next = state && SESSIONS[state.phase];
      const driverId = (state?.team ?? DEFAULT_TEAM) * 2 + 1;
      const endSeason = career && !next && state?.round === CAREER_ROUNDS - 1;
      const teams = TEAMS.map((team, index) => `<option value="${index}" ${index === (state?.team ?? DEFAULT_TEAM) ? 'selected' : ''}>${team.name}</option>`).join('');
      backdrop.innerHTML = `
        <div class="modal-panel programme-panel">
          <div class="modal-header">
            <div><h2 class="modal-title" id="programme-title">${heading}</h2>
            <p>${state ? `${event.circuit.shortName} · ${TEAMS[state.team].name}` : event.circuit.shortName}</p></div>
            <button class="btn" id="programme-close">Close</button>
          </div>
          <div class="modal-body">
            ${state ? `
              <div class="programme-status">
                <strong>${career ? `Season ${state.season} · Round ${state.round + 1}/${CAREER_ROUNDS}` : 'Grand Prix weekend'}</strong>
                <span>${TIMES[state.timeOfDay ?? 'daylight']} · ${state.wetness >= 0.6 ? 'Heavy rain' : state.wetness ? 'Light rain' : 'Dry'} · ${state.distance} laps</span>
              </div>
              ${state.phase===6?'<div class="tyre-strategy"></div>':''}
              <ol class="programme-sessions" aria-label="Weekend schedule">
                ${SESSIONS.map((session, index) =>
                  `<li ${state.phase === index ? 'aria-current="step"' : ''}>${session.label}</li>`).join('')}
              </ol>
              ${career ? `
                <div class="grid-2">
                  <div class="param-card"><h3>Driver standings</h3>
                    <ol>${DRIVERS.slice().sort((a, b) => state.points[b.id] - state.points[a.id])
                      .slice(0, 10).map(driver => `<li>${driver.id === driverId ? 'You' : driver.name} <strong>${state.points[driver.id]}</strong></li>`).join('')}</ol>
                  </div>
                  <div class="param-card"><h3>Constructor standings</h3>
                    <ol>${constructorStandings(state).map(team => `<li>${team.name} <strong>${team.points}</strong></li>`).join('')}</ol>
                  </div>
                </div>
                <div class="param-card">
                  <strong>Aero development · ${state.development}/3</strong> · ${state.research} research points
                  <button class="btn" id="programme-upgrade" ${state.development >= 3 || state.research < 85 ? 'disabled' : ''}>Develop front wing · 85 RP</button>
                </div>
              ` : ''}
              ${state.results.length ? `
                <div class="param-card">
                  <h3>${state.previousLabel} classification</h3>
                  <ol class="programme-results">${state.results.map(row => `<li><span>${row.driverId === driverId ? 'You' : DRIVERS[row.driverId].name}</span><strong>${row.disqualified ? 'DSQ' : row.timeMs === undefined ? '—' : formatLapTime(row.timeMs)}</strong></li>`).join('')}</ol>
                </div>
              ` : ''}
              ${endSeason ? `<label class="param-card">Next season contract <select id="programme-team">${teams}</select></label>` : ''}
            ` : `
              <div class="grid-2">
                <label class="param-card">Team <select id="programme-team">${teams}</select></label>
                <label class="param-card">Session length <select id="programme-duration"><option value="short">Short</option><option value="full">Full</option></select></label>
                <label class="param-card">Race laps <input type="number" id="programme-laps" value="6" min="2" max="44"></label>
                <label class="param-card">Time of day <select id="programme-time">
                  ${Object.entries(TIMES).map(([id,label]) => `<option value="${id}">${label}</option>`).join('')}
                </select></label>
                <label class="param-card">AI pace <select id="programme-difficulty">
                  ${DIFFICULTY_PRESETS.map(p => `<option value="${p.skill}" ${p.skill === 0.96 ? 'selected' : ''}>${p.label}</option>`).join('')}
                </select></label>
              </div>
            `}
          </div>
          <div class="modal-footer">
            ${!state ? '<button class="btn crimson" id="programme-create">Start</button>' :
              next ? `<button class="btn crimson" id="programme-drive">Drive ${next.label}</button>` :
              career ? `<button class="btn crimson" id="programme-next">${endSeason ? 'Start next season' : 'Next round'}</button>` :
              '<button class="btn" id="programme-new">New weekend</button>'}
          </div>
        </div>`;
      const strategy = state?.phase===6 ? raceStrategy(state.wetness,state.distance,
        backdrop.querySelector<HTMLElement>('.tyre-strategy')) : undefined;
      backdrop.querySelector('#programme-close')?.addEventListener('click', close);
      const read = (id: string) => backdrop.querySelector<HTMLInputElement | HTMLSelectElement>(`#programme-${id}`)?.value;
      backdrop.querySelector('#programme-create')?.addEventListener('click', () => {
        const distance = Math.min(44, Math.max(2, Math.round(Number(read('laps')) || 6)));
        const weekend = createWeekend(career, Number(read('team')), this.sim.event.id, distance, Number(read('difficulty')), read('duration') === 'full');
        const time = read('time');
        if (isTimeOfDay(time)) weekend.timeOfDay = time;
        void persist(weekend);
      });
      backdrop.querySelector('#programme-upgrade')?.addEventListener('click', () => {
        if (!state || state.research < 85 || state.development >= 3) return;
        void persist({ ...state, research: state.research - 85, development: state.development + 1 });
      });
      backdrop.querySelector('#programme-next')?.addEventListener('click', () => {
        if (state) void persist(nextCareerRound(state, endSeason ? Number(read('team')) : state.team));
      });
      backdrop.querySelector('#programme-new')?.addEventListener('click', () => {
        save = null;
        render();
      });
      backdrop.querySelector('#programme-drive')?.addEventListener('click', () => {
        if (!state) return;
        if (state.event !== this.sim.event.id) {
          this.loadCircuit(state.event, key);
          return;
        }
        const config = getWeekendSession(state);
        if (!config) return;
        config.tyrePlan=strategy;
        this.programme = state;
        close();
        void this.launchSession(config);
      });
    };
    render();
    backdrop.focus({ preventScroll: true });
  }

  private openTools(focusId = 'm-leaderboards'): void {
    const { body, close } = openGameScreen(this.root, 'Tools', '', 'tools-back', () => {
      this.menuEl.querySelector<HTMLElement>('#m-tools')?.focus({ preventScroll: true });
    });
    const entries = [
      { id: 'm-leaderboards', icon: 'timer', title: 'Lap Records', detail: 'Personal bests and sector splits', tone: 'lime' },
      { id: 'm-telemetry', icon: 'data', title: 'Telemetry', detail: 'Compare laps and export driving data', tone: 'blue' },
      { id: 'm-studio', icon: 'edit', title: 'Track Editor', detail: 'Build and test your own circuits', tone: 'amber' },
      { id: 'm-credits', icon: 'credits', title: 'Credits', detail: 'Creators, assets and licenses', tone: 'slate' },
    ] as const;
    body.innerHTML = `<div class="tools-deck">${entries.map(item => `
      <button class="tool-tile tool-${item.tone}" id="${item.id}" type="button" aria-haspopup="dialog">
        <span class="tool-icon">${controlIcon(item.icon)}</span>
        <span class="tool-copy"><strong>${item.title}</strong><span>${item.detail}</span></span>
        <span class="tool-arrow">${controlIcon('right')}</span>
      </button>`).join('')}</div>`;
    body.querySelector<HTMLElement>(`#${focusId}`)?.focus({ preventScroll: true });

    const startPractice = () => this.openRaceFlow('practice', 'm-drive');
    const openRecords = () => openRecordsScreen(this.root, this.sim,
      () => this.openTools('m-leaderboards'),
      id => openTelemetryModal(this.root, this.sim, id, openRecords, startPractice),
      startPractice, () => this.renderMenu());
    const actions = {
      'm-leaderboards': openRecords,
      'm-telemetry': () => openTelemetryModal(this.root, this.sim, null, () => this.openTools('m-telemetry'), startPractice),
      'm-studio': () => void this.openTrackEditor(false, () => this.openTools('m-studio')),
      'm-credits': () => this.openCredits(),
    };
    for (const [id, action] of Object.entries(actions)) {
      body.querySelector(`#${id}`)?.addEventListener('click', () => { close(); action(); });
    }
  }

  private openCredits(): void {
    const { body } = openGameScreen(this.root, 'Credits', '', 'credits-back', () => this.openTools('m-credits'));
    const { car, model } = this.sim.event;
    const creator = model?.credit ?? 'Ddiaz Design';
    body.innerHTML = `
      <section class="credits-feature">
        <div class="credits-copy">
          <p class="game-caption">${controlIcon('credits')}Vehicle model</p>
          ${carTitle(car, 'h3')}
          <p class="credits-creator">${escapeHtml(creator)}</p>
          <a class="game-action game-action-primary" href="${import.meta.env.BASE_URL}assets/CREDITS.md" target="_blank" rel="noopener noreferrer">
            Full credits &amp; licenses ${controlIcon('right')}
          </a>
        </div>
        <div class="credits-portrait">${carPortrait(car, '(max-width: 620px) 90vw, 50vw')}</div>
      </section>`;
  }

  private renderPauseOverlay(): void {
    const online = this.sim.isMultiplayer;
    this.pauseEl.innerHTML = `
      <div class="modal-panel pause-panel">
        <div class="modal-header">
          <div>
            <div style="font-size:10px;color:#e10600;letter-spacing:0.2em;">${online ? 'RACE IN PROGRESS' : 'SESSION PAUSED'}</div>
            <div class="modal-title">${escapeHtml(this.sim.event.circuit.shortName.toUpperCase())}</div>
          </div>
        </div>
        <div class="modal-body pause-actions">
          <button id="p-resume" class="btn crimson">Resume Driving</button>
          <button id="p-damage" class="btn" role="switch" aria-checked="${!!this.sim.assists.carDamage}">Car damage · ${this.sim.assists.carDamage ? 'On' : 'Off'}</button>
          ${this.phoneViewport.matches ? '<button id="p-reset" class="btn">Reset Car to Track</button>' : ''}
          ${online ? '' : '<button id="p-restart" class="btn">Restart Session</button>'}
          ${online ? '' : '<button id="p-camera" class="btn">Adjust Camera</button><button id="p-photo" class="btn">Photo Mode</button><button id="p-video" class="btn">Video Mode</button>'}
          <button id="p-hud" class="btn">Customize HUD</button>
          ${(this.programme || this.activeCareer) && this.sim.sessionConfig.timed ? '<button id="p-finish" class="btn">End timed session</button>' : ''}
          ${(this.programme || this.activeCareer) && this.sim.sessionConfig.mode === 'race' ? '<button id="p-retire" class="btn">Retire car</button>' : ''}
          ${!this.sim.isRaceSession && this.sim.sessionConfig.mode !== 'qualifying' ? '<button id="p-garage" class="btn">Car Setup (Garage)</button>' : ''}
          <button id="p-telemetry" class="btn">Telemetry Analyzer</button>
          ${online ? '' : '<button id="p-report" class="btn">Drive Report</button>'}
          <button id="p-settings" class="btn">Settings & Benchmark</button>
          ${this.sim.event.circuit.studio ? '<button id="p-editor" class="btn">Back to Track Editor</button>' : ''}
          <button id="p-menu" class="btn">${online ? 'Leave Race' : 'Return to Showroom Menu'}</button>
        </div>
      </div>
    `;

    this.pauseEl.querySelector('#p-resume')?.addEventListener('click', () => this.sim.setPaused(false));
    const damage = this.pauseEl.querySelector<HTMLButtonElement>('#p-damage')!;
    const suspension = this.sim.playerPhysics.damage.suspension;
    const worst = Math.max(...suspension);
    if (this.sim.assists.carDamage && worst > .15) {
      const corner = ['FL', 'FR', 'RL', 'RR'][suspension.indexOf(worst)];
      damage.textContent += ` · ${corner} suspension ${Math.round(worst * 100)}%`;
    }
    damage.addEventListener('click', () => {
      const enabled = !this.sim.assists.carDamage;
      this.sim.setCarDamage(enabled);
      damage.setAttribute('aria-checked', String(enabled));
      damage.textContent = enabled ? 'Car damage · On' : 'Car damage · Off';
    });
    this.pauseEl.querySelector('#p-reset')?.addEventListener('click', () => {
      this.sim.setPaused(false);
      this.sim.resetCarToTrack();
    });
    this.pauseEl.querySelector('#p-finish')?.addEventListener('click', () => void this.finishProgrammeSession(true));
    this.pauseEl.querySelector('#p-retire')?.addEventListener('click', () => this.sim.retireFromProgrammeRace());
    this.pauseEl.querySelector('#p-restart')?.addEventListener('click', () => {
      void this.launchSession(this.sim.sessionConfig);
    });
    const cameraButton = this.pauseEl.querySelector<HTMLButtonElement>('#p-camera');
    cameraButton?.addEventListener('click', () => {
      const preview = this.sim.beginCameraPreview();
      if (!preview) return;
      this.pauseEl.style.display = 'none';
      this.closeCamera = openCameraEditor(this.root, this.sim, preview, () => {
        this.closeCamera = undefined;
        this.pauseEl.style.display = 'flex';
        cameraButton.focus({ preventScroll: true });
      });
    });
    const videoButton = this.pauseEl.querySelector<HTMLButtonElement>('#p-video');
    if (videoButton && this.sim.replayDuration < 0.1) {
      videoButton.disabled = true;
      videoButton.title = 'Drive for a moment to record a replay.';
    }
    videoButton?.addEventListener('click', () => {
      if (!this.sim.beginVideoMode()) return;
      this.pauseEl.style.display = 'none';
      this.closePhoto = openVideoMode(this.root, this.sim, () => {
        this.closePhoto = undefined;
        this.pauseEl.style.display = 'flex';
        videoButton.focus({ preventScroll: true });
      });
    });
    const photoButton = this.pauseEl.querySelector<HTMLButtonElement>('#p-photo');
    photoButton?.addEventListener('click', () => {
      if (!this.sim.beginPhotoMode()) return;
      this.pauseEl.style.display = 'none';
      this.closePhoto = openPhotoMode(this.root, this.sim, () => {
        this.closePhoto = undefined;
        this.pauseEl.style.display = 'flex';
        photoButton.focus({ preventScroll: true });
      });
    });
    this.pauseEl.querySelector('#p-garage')?.addEventListener('click', () => {
      openGarageModal(this.root, this.sim, () => {});
    });
    this.pauseEl.querySelector('#p-report')?.addEventListener('click', () => openDriveReport(this.root, this.sim));
    this.pauseEl.querySelector('#p-telemetry')?.addEventListener('click', () => {
      openTelemetryModal(this.root, this.sim, null, () => {});
    });
    this.pauseEl.querySelector('#p-hud')?.addEventListener('click', () => this.openHudEditor());
    this.pauseEl.querySelector('#p-settings')?.addEventListener('click', () => {
      openSettingsModal(this.root, this.sim, this.loading, () => this.renderPauseOverlay(), 'graphics', {
        onHudChange: (prefs, layout) => {
          this.hudBridge?.applyPreferences(prefs);
          this.hudBridge?.applyLayout(layout);
        },
        onEditHud: this.hudBridge ? () => this.openHudEditor() : undefined,
      });
    });
    this.pauseEl.querySelector('#p-menu')?.addEventListener('click', () => {
      if (this.sim.event.circuit.studio) { this.exitPlaytest(false); return; }
      this.programme = undefined;
      this.activeCareer = undefined;
      void this.returnToShowroom();
    });
    this.pauseEl.querySelector('#p-editor')?.addEventListener('click', () => this.exitPlaytest(true));
  }
}
