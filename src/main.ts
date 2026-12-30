import { raceStrategy } from './ui/tyrePlan';
import './styles/main.css';
import './styles/showroom.css';
import './styles/raceFlow.css';
import './styles/mobileMenus.css';
import './styles/garageWorkshop.css';
import './styles/touchDriving.css';
import './styles/mobileHud.css';
import './styles/settings.css';
import './styles/photoMode.css';
import './styles/gameTools.css';
import './styles/raceBriefing.css';
import './styles/tyreHud.css';
import './styles/cameraEditor.css';
import './styles/gtHud.css';
import './styles/hudLayout.css';
import './styles/careerHub.css';
import { storage } from './core/storage';
import { CAREER_STORAGE_KEY, getCareerEventId, getCareerSessionConfig, TEAM_META, type CareerState } from './career/careerState';
import { GamepadUiNavigator } from './input/uiGamepadNav';
import { CIRCUIT_LOADING_STEPS, SESSION_LOADING_STEPS, Simulator, type SessionConfig } from './sim/simulator';
import { getRaceEvent, resolveRaceEvent, vehicleStorageKey, type RaceEvent } from './sim/raceEvents';
import { getWeekendSession, type Weekend } from './sim/weekend';
import { LoadingScreen } from './ui/loadingScreen';
import { RacingHud } from './ui/hud';
import { TouchDriving } from './ui/touchDriving';
import { MainMenuUi } from './ui/mainMenu';
import type { MultiplayerClient } from './multiplayer/client';

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}limitline-sw.js`).catch(error => {
    console.warn('Could not start the Limitline service worker.', error);
  });
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('sim-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  if (!canvas || !uiRoot) {
    throw new Error('Missing #sim-canvas or #ui-root');
  }

  const url = new URL(location.href);
  const baseEvent = getRaceEvent(url.search);
  const testId = url.searchParams.get('track-test');
  let event = baseEvent;
  if (testId) {
    const { loadStudioLibrary, buildStudioTrack, trackIssue, studioRaceEvent } = await import('./studio/project');
    const { library } = await loadStudioLibrary();
    const project = library.projects.find(item => item.id === testId);
    if (project && project.points.length >= 4) {
      const track = buildStudioTrack(project);
      if (!trackIssue(project, track)) event = studioRaceEvent(baseEvent, project, library.assets, track);
    }
    if (event === baseEvent) {
      url.searchParams.delete('track-test');
      url.searchParams.delete('track-pits');
      url.searchParams.set('studio', '1');
      history.replaceState(null, '', url);
    }
  }
  const playtest = Boolean(event.circuit.studio);
  const programme = url.searchParams.get('programme');
  const autoDrive = url.searchParams.get('drive') === '1' && (programme === 'career' || programme === 'weekend');
  const pitTest = playtest && url.searchParams.get('track-pits') === '1';
  const title = pitTest ? 'Pit stop practice' : playtest ? 'Test drive' :
    autoDrive ? programme === 'career' ? 'Driver Career' : 'Race Weekend' : event.circuit.shortName;
  const steps = autoDrive || playtest ? 2 + CIRCUIT_LOADING_STEPS + SESSION_LOADING_STEPS : 4;
  const loader = new LoadingScreen(uiRoot);

  // Match Three's context attributes so it can reuse this context directly.
  if (!canvas.getContext('webgl2', { alpha: true, stencil: false, antialias: true, powerPreference: 'high-performance' })) {
    try {
      const { canvasPractice } = await import('./graphics/canvasPractice');
      await canvasPractice(canvas, uiRoot, event);
    } catch (error) {
      loader.showError('Could not load 2D practice', error, 'Retry', () => location.reload());
    }
    return;
  }
  const uiGamepadNav = new GamepadUiNavigator(uiRoot);
  let active: { sim: Simulator; hud: RacingHud; menu: MainMenuUi; touch: TouchDriving } | undefined;
  const unlockAudio = () => { void active?.sim.sound.resume(); };
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio, { passive: true });

  const bind = (sim: Simulator) => {
    const hud = new RacingHud(uiRoot, sim.track, sim.event.car);
    const menu = new MainMenuUi(uiRoot, sim, loader, (next, config, room) => void changeEvent(next, config, room));
    const touch = new TouchDriving(uiRoot, sim.input);
    hud.onPauseClick = () => sim.setPaused(true);
    hud.onCameraClick = () => sim.cycleCamera();
    hud.onSettingsClick = () => menu.openRaceSettings();
    hud.onPitRequest = compound => sim.requestPitStop(compound);
    hud.onSessionResults = () => void menu.finishProgrammeSession();
    hud.applyPreferences(sim.hudPreferences);
    hud.applyLayout(sim.hudLayout);
    touch.applyLayout(sim.hudLayout);
    menu.setHudBridge({
      applyPreferences: prefs => hud.applyPreferences(prefs),
      applyLayout: layout => {
        hud.applyLayout(layout);
        touch.applyLayout(layout);
      },
      setEditing: editing => {
        hud.setLayoutEditing(editing);
        touch.setLayoutEditing(editing);
      },
    });
    sim.setCallbacks(
      snap => {
        hud.update(snap, sim.graphicsSettings.showPerfOverlay, sim.assists);
        touch.update(snap, !sim.assists.autoGears);
      },
      paused => {
        menu.setPauseVisible(paused);
        if (paused) touch.setActive(false);
        if (paused) uiGamepadNav.syncFocus(sim.input.isUsingGamepad());
      },
      signals => uiGamepadNav.update(signals),
    );
    return (active = { sim, hud, menu, touch });
  };

  const changeEvent = async (next: RaceEvent, config?: SessionConfig, room?: MultiplayerClient) => {
    const previous = active;
    if (!previous || loader.busy) { room?.leave(); return; }
    const previousCanvas = document.getElementById('sim-canvas') as HTMLCanvasElement;
    const nextCanvas = previousCanvas.cloneNode(false) as HTMLCanvasElement;
    let nextSim: Simulator | undefined;
    previous.sim.stopLoop();
    previous.touch.setActive(false);
    try {
      const title = room ? 'Multiplayer' : config ? 'Loading session' : 'Showroom';
      const steps = config ? 2 + CIRCUIT_LOADING_STEPS + SESSION_LOADING_STEPS + Number(Boolean(room)) : 4;
      await loader.run(title, steps, async step => {
        nextSim = await Simulator.create(nextCanvas, step, next);
        if (config) await nextSim.startSession(config, step, room);
        else await nextSim.prepareShowroom(step);
        // Update the canvas, circuit and HUD together once this room is ready.
        previousCanvas.replaceWith(nextCanvas);
        const race = bind(nextSim);
        if (config) race.menu.setMenuVisible(false);
        const address = new URL(location.href);
        address.searchParams.set('event', next.id);
        history.replaceState(null, '', address);
        race.sim.startLoop();
        uiGamepadNav.syncFocus(race.sim.input.isUsingGamepad());
        previous.hud.dispose();
        previous.touch.dispose();
        previous.menu.dispose();
        previous.sim.dispose();
      }, next.circuit.shortName);
    } catch (error) {
      room?.leave();
      nextSim?.dispose();
      previous.sim.startLoop();
      loader.showError('Could not load the selection', error, 'Return to showroom');
    }
  };

  try {
    const sim = await loader.run(title, steps, async (step) => {
      const [sim, savedCareer, savedProgramme] = await Promise.all([
        Simulator.create(canvas, step, event),
        autoDrive && programme === 'career' ? storage.getKV<CareerState>(CAREER_STORAGE_KEY) : null,
        autoDrive && programme === 'weekend' ? storage.getKV<Weekend>(vehicleStorageKey('weekend', event)) : null,
      ]);
      const careerSession = savedCareer && getCareerEventId(savedCareer) === event.id
        ? getCareerSessionConfig(savedCareer) : undefined;
      if (careerSession && savedCareer) {
        const meta = TEAM_META[savedCareer.teamIndex];
        careerSession.radioSpeaker = meta.engineer;
        careerSession.voiceRadio = savedCareer.voiceRadio;
        careerSession.radioSfx = savedCareer.radioSfx;
        if (careerSession.mode === 'race') careerSession.tyrePlan = raceStrategy(careerSession.wetness, careerSession.raceLaps);
      }
      if (savedProgramme) savedProgramme.event = resolveRaceEvent(savedProgramme.event).id;
      const session = savedProgramme?.event === event.id ? getWeekendSession(savedProgramme) : undefined;
      if (session?.mode==='race') session.tyrePlan=raceStrategy(session.wetness,session.raceLaps);
      if (autoDrive && !session && !careerSession) {
        url.searchParams.delete('drive');
        history.replaceState(null, '', url);
      }
      const { menu } = bind(sim);
      uiGamepadNav.syncFocus(sim.input.isUsingGamepad());
      if (playtest) {
        menu.setMenuVisible(false);
        await sim.startSession({ mode: 'practice', aiCount: 0, aiDifficulty: 0.9, wetness: 0, raceLaps: 3, studioPitTest: pitTest }, step);
      } else if (savedCareer && careerSession) {
        await Promise.all([menu.startCareerSession(savedCareer, careerSession, step), document.fonts.ready]);
        url.searchParams.delete('drive');
        url.searchParams.delete('programme');
        history.replaceState(null, '', url);
      } else if (savedProgramme && session) {
        await Promise.all([menu.startProgrammeSession(savedProgramme, session, step), document.fonts.ready]);
        url.searchParams.delete('drive');
        url.searchParams.delete('programme');
        history.replaceState(null, '', url);
      } else {
        await Promise.all([sim.prepareShowroom(step), document.fonts.ready]);
      }
      return sim;
    }, autoDrive || playtest ? event.circuit.shortName : undefined);

    sim.startLoop();
    const openEditor = url.searchParams.get('studio');
    if (!playtest && (openEditor === '1' || openEditor === 'pits')) {
      url.searchParams.delete('studio');
      history.replaceState(null, '', url);
      void active?.menu.openTrackEditor(openEditor === 'pits');
    }
  } catch (err) {
    loader.showError(`Could not load ${event.circuit.shortName}`, err, 'Retry', () => location.reload());
  }
}

void bootstrap();

if (import.meta.env.DEV && new URLSearchParams(location.search).has('gtTune')) {
  void import('./ui/gtWorkbench');
}
