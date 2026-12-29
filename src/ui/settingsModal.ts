import type { AudioSettings, ControlSettings, DriverAssists, GraphicsPreset, GraphicsSettings, GtHudStyle, HudLayoutData, HudPreferences, MfdPage } from '../core/types';
import {
  bloomStrength,
  graphicsPreset,
  resolveBloomEnabled,
  resolveGrassQuality,
  resolveRainEnabled,
  resolveSmokeEnabled,
  resolveSparksEnabled,
  resolveSunGlareEnabled,
  resolveTreesEnabled,
  resolveTyreMarksEnabled,
  resolveVenueDetailsEnabled,
  resolveWetReflectionsEnabled,
  usesDynamicResolution,
  useCompactPost,
  samplingPreset,
} from '../graphics/graphicsSettings';
import { CONTROL_ACTIONS, type ControlAction, type ControlPrompts } from '../input/controlPrompts';
import { touchPedalMode } from '../input/inputConditioner';
import { DEFAULT_TILT_RANGE } from '../input/tiltSteering';
import { CIRCUIT_LOADING_STEPS, type Simulator } from '../sim/simulator';
import { controlIcon } from './components/controlIcon';
import { escapeHtml } from './html';
import type { LoadingScreen } from './loadingScreen';
import { isPhoneViewport } from './viewport';

const SECTIONS = {
  graphics: 'Graphics',
  controls: 'Controls',
  assists: 'Assists',
  hud: 'HUD',
  audio: 'Audio',
} as const;

type Section = keyof typeof SECTIONS;
type Options<T> = ReadonlyArray<readonly [T, string]>;

type Impact = 'high' | 'med' | 'low';

const QUALITY = [[0, 'Off'], [1, 'Medium'], [2, 'High']] as const;
const ON_OFF = [[false, 'Off'], [true, 'On']] as const;
const PRESETS: Options<Exclude<GraphicsPreset, 'custom'>> = [
  ['low', 'Low'], ['medium', 'Mid'], ['high', 'High'],
];
const IMPACT_META: Record<Impact, { short: string; label: string }> = {
  high: { short: 'HIGH', label: 'High GPU impact' },
  med: { short: 'MED', label: 'Medium GPU impact' },
  low: { short: 'LOW', label: 'Low GPU impact' },
};
const percent = (value: number) => `${Math.round(value * 100)}%`;
const decimal = (value: number) => value.toFixed(2);
const degrees = (value: number) => `${value}°`;
const group = (title: string) => `<h4 class="setting-group">${title}</h4>`;

function settingRow(id: string, label: string, detail: string, control: string, impact?: Impact): string {
  const safeDetail = escapeHtml(detail);
  const badge = impact
    ? `<span class="setting-impact is-${impact}" aria-label="${IMPACT_META[impact].label}">${IMPACT_META[impact].short}</span>`
    : '';
  return `<div class="setting-row" data-setting-row="${id}"${impact ? ` data-impact="${impact}"` : ''}>
    <div class="setting-label-wrap">
      <span class="setting-label" id="label-${id}" title="${safeDetail}">${label}</span>
      ${badge}
      <button type="button" class="setting-tip" data-setting-tip="${id}" tabindex="-1"
        aria-label="Details about ${escapeHtml(label)}" title="${safeDetail}">?</button>
    </div>
    ${control}
    <span id="detail-${id}" hidden data-setting-detail>${safeDetail}</span>
  </div>`;
}

function stepArrow(direction: -1 | 1, label: string): string {
  const side = direction < 0 ? 'left' : 'right';
  return `<button type="button" class="setting-arrow" data-setting-step="${direction}" tabindex="-1"
    aria-label="${direction < 0 ? 'Decrease' : 'Increase'} ${escapeHtml(label)}">${controlIcon(side)}</button>`;
}

export interface SettingsModalHooks {
  onHudChange?: (prefs: HudPreferences, layout: HudLayoutData) => void;
  onEditHud?: () => void;
}

export function openSettingsModal(
  root: HTMLElement,
  sim: Simulator,
  loading: LoadingScreen,
  onClose: () => void,
  initialTab: Section = 'graphics',
  hooks?: SettingsModalHooks,
): void {
  let tab = initialTab;
  let g: GraphicsSettings = { ...sim.graphicsSettings, dynamicResolution: usesDynamicResolution(sim.graphicsSettings, isPhoneViewport()) };
  const c: ControlSettings = { ...sim.controlSettings, bindings: { ...sim.controlSettings.bindings } };
  const a: DriverAssists = { ...sim.assists };
  const h: HudPreferences = { ...sim.hudPreferences };
  const au: AudioSettings = { ...sim.audioSettings };
  let hudResetMsg = '';
  let benchmarkMsg = '';
  let benchmarking = false;
  let motionMessage = '';
  let requestingMotion = false;
  let controllerStatusTimer: number | undefined;
  let scrollTop = 0;
  let helpRow = '';
  let pinnedTipId = '';
  const stepHandlers = new Map<string, (direction: -1 | 1) => void>();
  const rangeHandlers = new Map<string, (input: HTMLInputElement) => void>();

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop settings-screen';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'settings-title');
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const siblings = Array.from(root.children).filter((item): item is HTMLElement =>
    item instanceof HTMLElement && !item.inert && !item.classList.contains('menu-loading'));
  for (const item of siblings) item.inert = true;
  root.appendChild(backdrop);

  function close(): void {
    if (benchmarking) return;
    hideTooltip();
    window.clearInterval(controllerStatusTimer);
    sim.input.tilt.setEnabled(sim.controlSettings.touchSteering === 'tilt');
    backdrop.remove();
    for (const item of siblings) item.inert = false;
    onClose();
    const focus = previousFocus?.isConnected ? previousFocus
      : previousFocus?.id ? document.getElementById(previousFocus.id) : null;
    focus?.focus({ preventScroll: true });
  }

  function updateHelp(row: HTMLElement): void {
    helpRow = row.dataset.settingRow ?? '';
    backdrop.querySelector('.setting-row.is-current')?.classList.remove('is-current');
    row.classList.add('is-current');
    const title = backdrop.querySelector('#setting-help-title');
    const detail = backdrop.querySelector('#setting-help-detail');
    if (title) title.textContent = row.querySelector('.setting-label')?.textContent ?? '';
    if (detail) detail.textContent = row.querySelector('[data-setting-detail]')?.textContent ?? '';
  }

  function showTooltip(row: HTMLElement, anchor: HTMLElement): void {
    const tip = backdrop.querySelector<HTMLElement>('#setting-tooltip');
    if (!tip) return;
    const title = row.querySelector('.setting-label')?.textContent ?? '';
    const detail = row.querySelector('[data-setting-detail]')?.textContent ?? '';
    const impact = row.dataset.impact as Impact | undefined;
    if (!detail) {
      hideTooltip();
      return;
    }
    const impactEl = tip.querySelector<HTMLElement>('.setting-tooltip-impact')!;
    if (impact && IMPACT_META[impact]) {
      impactEl.hidden = false;
      impactEl.className = `setting-tooltip-impact is-${impact}`;
      impactEl.textContent = IMPACT_META[impact].label;
    } else {
      impactEl.hidden = true;
    }
    tip.querySelector('.setting-tooltip-title')!.textContent = title;
    tip.querySelector('.setting-tooltip-body')!.textContent = detail;
    tip.hidden = false;

    const frame = backdrop.getBoundingClientRect();
    const rect = anchor.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    const pad = 10;
    const gap = 9;
    let left = rect.left + rect.width * 0.5 - tipRect.width * 0.5 - frame.left;
    left = Math.max(pad, Math.min(frame.width - tipRect.width - pad, left));
    const roomBelow = frame.height - (rect.bottom - frame.top) - pad;
    const placeAbove = roomBelow < tipRect.height + gap && (rect.top - frame.top) > tipRect.height + gap;
    const top = placeAbove
      ? rect.top - frame.top - tipRect.height - gap
      : rect.bottom - frame.top + gap;
    const arrowX = Math.max(12, Math.min(tipRect.width - 12, rect.left + rect.width * 0.5 - frame.left - left));
    tip.dataset.side = placeAbove ? 'top' : 'bottom';
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(Math.max(pad, top))}px`;
    tip.style.setProperty('--tip-arrow-x', `${Math.round(arrowX)}px`);
  }

  function hideTooltip(): void {
    pinnedTipId = '';
    const tip = backdrop.querySelector<HTMLElement>('#setting-tooltip');
    if (tip) tip.hidden = true;
  }

  function choose<T>(
    id: string, label: string, detail: string, value: T, options: Options<T>, set: (next: T) => void,
    readValue = () => value, impact?: Impact,
  ): string {
    const selected = options.find(option => option[0] === value);
    stepHandlers.set(id, direction => {
      const current = readValue();
      const index = options.findIndex(option => option[0] === current);
      const next = index < 0 ? (direction === 1 ? 0 : options.length - 1)
        : (index + direction + options.length) % options.length;
      const list = backdrop.querySelector('.settings-options');
      scrollTop = list?.scrollTop ?? 0;
      helpRow = id;
      set(options[next][0]);
      render(id);
    });
    return settingRow(id, label, detail, `<div class="setting-control setting-choice">
      ${stepArrow(-1, label)}
      <button id="${id}" type="button" class="setting-value" data-setting-choice
        aria-labelledby="label-${id} value-${id}" aria-describedby="detail-${id}">
        <span id="value-${id}">${escapeHtml(selected?.[1] ?? 'Custom')}</span></button>
      ${stepArrow(1, label)}
    </div>`, impact);
  }

  function toggle(id: string, label: string, detail: string, value: boolean, set: (next: boolean) => void, impact?: Impact): string {
    return choose(id, label, detail, value, ON_OFF, set, () => value, impact);
  }

  function slider(
    id: string, label: string, detail: string, value: number, limits: readonly [number, number, number],
    format: (next: number) => string, set: (next: number) => void, impact?: Impact,
  ): string {
    const [min, max, step] = limits;
    // Range inputs supply touch dragging and keyboard and controller increments.
    rangeHandlers.set(id, input => {
      const next = input.valueAsNumber;
      set(next);
      input.style.setProperty('--setting-fill', percent((next - min) / (max - min)));
      input.setAttribute('aria-valuetext', format(next));
      const output = backdrop.querySelector(`#value-${id}`);
      if (output) output.textContent = format(next);
      if (id === 'g-resscale') updatePresetReadout();
    });
    return settingRow(id, label, detail, `<div class="setting-control setting-range">
      <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"
        style="--setting-fill:${percent((value - min) / (max - min))}" aria-labelledby="label-${id}"
        aria-describedby="detail-${id}" aria-valuetext="${format(value)}">
      <output id="value-${id}" for="${id}" aria-hidden="true">${format(value)}</output>
    </div>`, impact);
  }

  function updatePresetReadout(): void {
    const output = backdrop.querySelector('#value-g-preset');
    if (output) output.textContent = PRESETS.find(([value]) => value === g.preset)?.[1] ?? 'Custom';
  }

  function graphicsRows(): string {
    const custom = () => {
      if (g.preset !== 'custom') g.basePreset = g.preset;
      g.preset = 'custom';
    };
    const bloomOn = resolveBloomEnabled(g);
    return `
      ${group('Display & performance')}
      ${choose('g-preset', 'Graphics preset', 'Applies a balanced quality tier and resets individual overrides. High enables HDR bloom, 2048px shadows and cinematic lighting.',
        g.preset, PRESETS, preset => {
          if (preset === 'custom') return;
          const settings = graphicsPreset(preset);
          g = { ...settings, dynamicResolution: usesDynamicResolution(settings, isPhoneViewport()), showPerfOverlay: g.showPerfOverlay,
            exposure: g.exposure };
        }, () => g.preset, 'high')}
      ${slider('g-resscale', 'Resolution scale', 'Directly scales rendered pixel count. Dropping from 1.00× to 0.75× cuts GPU fragment load by nearly half.',
        g.resolutionScale, [0.65, 1, 0.05], n => `${decimal(n)}×`, n => { g.resolutionScale = n; custom(); }, 'high')}
      ${toggle('g-dynres', 'Dynamic resolution', 'Adjusts internal resolution under sustained load toward the selected frame limit, up to 60 FPS. Turn off to lock the selected scale.',
        usesDynamicResolution(g, isPhoneViewport()), on => {
          g.dynamicResolution = on;
          custom();
        }, 'high')}
      ${samplingPreset(g) === 'high' ? choose('g-post', 'High post-processing',
        'Compact keeps 4× antialiasing, HDR lighting and bloom with fewer passes. Full adds SMAA edge smoothing and a wider bloom filter. Devices without 4× HDR support use Full when available.',
        useCompactPost(g, isPhoneViewport()), [[true, 'Compact'], [false, 'Full']] as const,
        on => { g.compactPost = on; custom(); }, undefined, 'high') : ''}
      ${choose('g-fps', 'Frame rate limit', 'Caps maximum FPS to reduce GPU heat, fan noise and battery drain.',
        g.fpsLimit, [[0, 'Uncapped (VSync)'], [30, '30 FPS'], [60, '60 FPS'], [120, '120 FPS'], [144, '144 FPS']], n => { g.fpsLimit = n; custom(); }, undefined, 'med')}
      ${choose('g-aniso', 'Texture filtering', 'Controls anisotropic filtering sharpness on grazing asphalt and kerbs. Lower values save memory bandwidth on integrated GPUs and phones.',
        g.anisotropy ?? 0, [[0, 'Auto'], [1, '1×'], [2, '2×'], [4, '4×'], [8, '8×'], [16, '16×']] as const,
        n => { g.anisotropy = n; }, undefined, 'med')}
      ${toggle('g-perf', 'Performance telemetry', 'Shows live FPS, actual render dimensions, effects mode, physics time and GPU time where supported.',
        g.showPerfOverlay, on => { g.showPerfOverlay = on; }, 'low')}
      ${settingRow('run-bench-btn', 'Hardware benchmark', sim.isMultiplayer ? 'Available from the showroom or an offline session.'
        : benchmarkMsg || `Runs a camera sweep over ${sim.event.circuit.shortName} and applies the recommended preset.`,
        `<button id="run-bench-btn" type="button" class="setting-action" ${sim.isMultiplayer ? 'disabled' : ''}>Run benchmark ${controlIcon('right')}</button>`)}

      ${group('Environment & foliage')}
      ${choose('g-grass', '3D verge grass', 'Controls volumetric 3D turf shell layers and white-line grass fringe along kerbs. Turning this Off gives a major fill-rate boost on lower-end GPUs.',
        resolveGrassQuality(g), [[0, 'Off'], [1, 'Medium'], [2, 'High']] as const,
        n => { g.grassQuality = n; }, undefined, 'high')}
      ${toggle('g-trees', 'Trees & woodland', 'Toggles distant forest canopy shells and instanced alpha-cutout trees around the circuit. Turning Off cuts heavy overdraw on wooded venues.',
        resolveTreesEnabled(g), on => { g.treesEnabled = on; }, 'high')}
      ${toggle('g-venue', 'Grandstands', 'Shows or hides spectator stands. Safety barriers always stay visible.',
        resolveVenueDetailsEnabled(g), on => { g.venueDetailsEnabled = on; }, 'med')}
      ${choose('g-trackside', 'Trackside detail LOD', 'Sets the geometric detail and draw distance along the circuit. Also updates 3D grass and grandstands to match.',
        g.tracksideDetail, QUALITY, n => {
          g.tracksideDetail = n;
          g.grassQuality = n;
          g.venueDetailsEnabled = n > 0;
          custom();
        }, undefined, 'med')}

      ${group('Lighting & reflections')}
      ${choose('g-shadows', 'Shadow quality', 'Sets directional shadow map resolution and softness. Contact only skips full-scene shadow maps for the largest CPU and GPU saving.',
        g.shadowQuality, [[0, 'Contact only'], [1, 'Low · 512'], [2, 'Crisp · 1024'], [3, 'Soft · 1024'], [4, 'Cinematic · 2048']] as const,
        n => { g.shadowQuality = n; custom(); }, undefined, 'high')}
      ${toggle('g-cinematic-lighting', 'Cinematic lighting', 'Enables full filmic tone mapping and richer trackside contrast.',
        !!g.cinematicLighting, on => { g.cinematicLighting = on; custom(); }, 'high')}
      ${choose('g-refl', 'Reflection quality', 'Controls environment map contribution on glossy car paint, glass and metallic bodywork.',
        g.reflectionQuality, [[0, 'Low'], [1, 'Medium'], [2, 'High']] as const, n => { g.reflectionQuality = n; custom(); }, undefined, 'high')}
      ${toggle('g-wet-refl', 'Wet track reflections', 'Enables glossy light-streak reflections on damp asphalt. Disabling speeds up wet races on mobile and integrated GPUs.',
        resolveWetReflectionsEnabled(g), on => { g.wetReflections = on; }, 'med')}
      ${toggle('g-bloom-on', 'Bloom', 'Adds subtle HDR glow around headlights, brake lights and bright sun highlights.',
        bloomOn, on => { g.bloomEnabled = on; }, 'med')}
      ${bloomOn ? slider('g-bloom', 'Bloom strength', 'Adjusts the intensity of glow around bright highlights.',
        bloomStrength(g), [0, 1, 0.01], percent, n => { g.bloom = n; }, 'low') : ''}
      ${toggle('g-sunglare', 'Sun glare', 'Enables sun glare and rays through foliage on High or with cinematic lighting.',
        resolveSunGlareEnabled(g), on => { g.sunGlareEnabled = on; }, 'low')}
      ${slider('g-exposure', 'Exposure', 'Adjusts overall brightness in exposure stops (EV). No performance cost.',
        g.exposure ?? 0, [-1.5, 1.5, 0.05], n => `${decimal(n)} EV`, n => { g.exposure = n; }, 'low')}

      ${group('Effects & particles')}
      ${choose('g-fx', 'Effects quality', 'Master tier for dynamic track effects and particle counts. Updates smoke, rain, tyre marks and sparks toggles together.',
        g.effectsQuality, [[0, 'Off'], [1, 'Medium'], [2, 'High']] as const, n => {
          g.effectsQuality = n;
          const on = n > 0;
          g.smokeEnabled = on;
          g.rainEnabled = on;
          g.tyreMarksEnabled = on;
          g.sparksEnabled = on;
          custom();
        }, undefined, 'med')}
      ${toggle('g-smoke', 'Tyre smoke & spray', 'Toggles translucent tyre smoke, lockup puffs, runoff dust and wet spray clouds. Turning Off eliminates heavy overdraw during slides.',
        resolveSmokeEnabled(g), on => { g.smokeEnabled = on; }, 'med')}
      ${toggle('g-rain', 'Rain streaks', 'Toggles the falling rain volume around the camera during wet sessions.',
        resolveRainEnabled(g), on => { g.rainEnabled = on; }, 'med')}
      ${toggle('g-tyremarks', 'Tyre marks & rubber', 'Toggles persistent skid marks, off-track dirt trails and rubber build-up on tarmac.',
        resolveTyreMarksEnabled(g), on => { g.tyreMarksEnabled = on; }, 'low')}
      ${toggle('g-sparks', 'Sparks & exhaust flames', 'Toggles titanium underbody sparks and upshift/overrun exhaust flame cones.',
        resolveSparksEnabled(g), on => { g.sparksEnabled = on; }, 'low')}

      ${group('Camera')}
      ${slider('g-fov', 'Field of view', 'Vertical camera angle at rest. Driving views widen gently with speed.',
        g.fov, [30, 85, 1], degrees, n => { g.fov = n; g.customFov = true; }, 'low')}
      ${slider('g-blur', 'Motion blur', 'Adds subtle radial speed blur at high velocity. Set to 0% for maximum sharpness and lower post-processing cost.',
        g.motionBlur ?? 0, [0, 1, 0.05], percent, n => { g.motionBlur = n; g.customMotionBlur = true; }, 'med')}
      ${slider('g-shake', 'Camera motion', 'Scales acceleration, braking, cornering, gearshift and kerb impact movement.',
        g.cameraShake, [0, 1.5, 0.05], percent, n => { g.cameraShake = n; }, 'low')}`;
  }

  function controlRows(): string {
    return `
      ${isPhoneViewport() ? `
        ${group('Phone steering')}
        ${settingRow('c-touch-buttons', 'Steering mode', motionMessage || 'Slide to steer or tilt your phone.',
          `<div class="setting-touch setting-control" role="group" aria-labelledby="label-c-touch-buttons">
            <button type="button" id="c-touch-buttons" aria-pressed="${c.touchSteering !== 'tilt'}" ${requestingMotion ? 'disabled' : ''}>
              ${controlIcon('wheel')}Touch</button>
            <button type="button" id="c-touch-tilt" aria-pressed="${c.touchSteering === 'tilt'}" ${requestingMotion ? 'disabled' : ''}>
              ${controlIcon('tilt')}Tilt</button>
          </div>`)}
        <p class="setting-status" id="c-motion-status" role="status"></p>
        ${choose('c-touch-pedals', 'Pedal mode', 'Classic applies full throttle or brake anywhere you press. Progressive lets you slide up for more pressure.',
          touchPedalMode(c), [['progressive', 'Progressive'], ['classic', 'Classic']] as const,
          value => { c.touchPedals = value; })}
        ${c.touchSteering === 'tilt' ? `
          ${slider('c-tilt-range', 'Tilt for full steering', 'Sets how far you need to tilt the phone to reach full steering lock.',
            c.tiltRangeDeg ?? DEFAULT_TILT_RANGE, [15, 50, 1], degrees, n => { c.tiltRangeDeg = n; })}
          ${settingRow('c-center-tilt', 'Steering centre', 'Hold the phone in your straight-ahead position and press Recenter.',
            `<button type="button" class="setting-action" id="c-center-tilt">${controlIcon('center')}Recenter</button>`)}
        ` : ''}
      ` : ''}
      ${group('Input')}
      ${choose('c-prompts', 'Button prompts', 'Choose which button labels to show. Auto follows the last input you used.',
        c.promptMode ?? 'auto', [['auto', 'Auto'], ['keyboard', 'Keyboard'], ['controller', 'Controller']] as const, value => { c.promptMode = value; })}
      ${isPhoneViewport() ? '' : choose('c-gt-keys', 'GT keyboard steering',
        'Progressive softens fast taps and eases steering back during short gaps in a turn.',
        c.gtKeyboardSteering ?? 'progressive', [['progressive', 'Progressive'], ['classic', 'Classic']] as const,
        value => { c.gtKeyboardSteering = value; })}
      ${slider('c-sens', 'Steering sensitivity', 'Adjusts how strongly the car responds to steering input.',
        c.steerSensitivity, [0.4, 2, 0.05], decimal, n => { c.steerSensitivity = n; c.customSteerSensitivity = true; })}
      ${slider('c-lin', 'Steering linearity', 'Higher values allow finer control near the centre of a stick or wheel.',
        c.steerLinearity, [1, 2.5, 0.05], decimal, n => { c.steerLinearity = n; })}
      ${slider('c-dz', 'Controller dead zone', 'Ignores small stick movements around the centre.',
        c.deadZone, [0, 0.25, 0.01], percent, n => { c.deadZone = n; })}
      ${slider('c-sm', 'Keyboard smoothing', 'Smooths steering transitions when using digital keys.',
        c.inputSmoothing, [0, 0.9, 0.05], percent, n => { c.inputSmoothing = n; })}
      ${toggle('c-mouse', 'Mouse steering', 'Use the mouse to steer.',
        c.mouseSteering, on => { c.mouseSteering = on; })}
      ${toggle('c-vib', 'Vibration & haptics', 'Enables haptic feedback on supported controllers and touch controls.',
        c.vibration, on => { c.vibration = on; })}
      ${slider('c-ffb', 'Vibration strength', 'Sets the intensity of controller vibration.',
        c.ffbStrength, [0, 1, 0.05], percent, n => { c.ffbStrength = n; })}
      ${group('Controller & bindings')}
      <p class="setting-status" id="controller-status" role="status"></p>
      <dl class="settings-bindings">
        ${(Object.entries(CONTROL_ACTIONS) as [ControlAction, string][]).map(([action, label]) =>
          `<div class="setting-row"><dt class="setting-label">${label}</dt><dd data-control-action="${action}"></dd></div>`).join('')}
      </dl>`;
  }

  function assistsRows(): string {
    const brake = typeof a.brakeAssist === 'number' ? a.brakeAssist : a.brakeAssist ? 2 : 0;
    return `
      ${group('Vehicle')}
      ${toggle('a-damage', 'Car damage', 'Saves immediately. Hard hits can break panels and bend wheels. Off repairs your car and AI cars. Collisions stay active.',
        a.carDamage ?? false, on => { a.carDamage = on; sim.setCarDamage(on); })}
      ${group('Driver aids')}
      ${choose('a-auto', 'Gearbox', 'In Automatic, hold the brake after stopping to reverse. In Manual, shift down through neutral to reverse.',
        a.autoGears, [[false, 'Manual'], [true, 'Automatic']], on => { a.autoGears = on; })}
      ${toggle('a-abs', 'Anti-lock braking (ABS)', 'Releases pressure at wheels approaching lockup. Braking assist controls automatic corner braking.',
        a.abs, on => { a.abs = on; })}
      ${toggle('a-traffic', 'Traffic braking', 'With ABS on, adds pressure when you brake while closing on a car directly ahead. Collisions are still possible.',
        a.trafficBraking ?? true, on => { a.trafficBraking = on; })}
      ${choose('a-brake', 'Braking assist', 'Off leaves corner braking to you. Low helps on clear overshoots. High eases the throttle first and brakes for faster approaches.',
        brake, [[0, 'Off'], [1, 'Low'], [2, 'High']], n => { a.brakeAssist = n; })}
      ${choose('a-tc', 'Traction control', 'Higher levels reduce engine torque sooner when the driven tyres spin.',
        a.tractionControl, [[0, 'Off'], [1, 'Level 1'], [2, 'Level 2'], [3, 'Level 3']], n => { a.tractionControl = n; })}
      ${slider('a-steer', 'Steering assist', 'Ease excess steering near front tyre saturation, especially under braking.',
        a.steeringAssist, [0, 1, 0.1], percent, n => { a.steeringAssist = n; })}
      ${toggle('a-line', 'Racing line', 'The guide responds to your speed. Green for throttle, amber to ease off, and red to brake.',
        a.racingLine, on => { a.racingLine = on; })}
      ${toggle('a-pit', 'Automatic pit limiter', 'Applies the circuit speed limit in the pit lane. The manual toggle also works.',
        a.pitLimiterAssist, on => { a.pitLimiterAssist = on; })}`;
  }

  function audioRows(): string {
    const levels = [0, 1, 0.05] as const;
    return `
      ${group('Mix')}
      ${slider('au-master', 'Master volume', 'Sets the overall volume of the game.',
        au.masterVolume, levels, percent, n => { au.masterVolume = n; })}
      ${slider('au-engine', 'Powertrain & exhaust', 'Adjusts engine, transmission and exhaust sound.',
        au.engineVolume, levels, percent, n => { au.engineVolume = n; })}
      ${slider('au-tyres', 'Tyres & surface rumble', 'Adjusts tyre noise, kerb strikes and road texture.',
        au.tyresVolume, levels, percent, n => { au.tyresVolume = n; })}
      ${slider('au-amb', 'Wind & ambience', 'Adjusts wind and environmental sound.',
        au.ambienceVolume, levels, percent, n => { au.ambienceVolume = n; })}
      ${toggle('au-mute', 'Mute all audio', 'Silences game audio while keeping your volume levels saved.',
        au.muted, on => { au.muted = on; })}`;
  }

  function hudRows(): string {
    const gtStyles: Options<GtHudStyle> = [['broadcast', 'Limitline'], ['minimal', 'Minimal'], ['classic', 'Classic Dial']];
    const mfdOptions: Options<MfdPage> = [
      ['radar', 'Radar'],
      ['tyres', 'Tyres'],
      ['splits', 'Splits'],
      ['pace', 'Fuel & Pace'],
    ];
    return `
      ${group('Layout & style')}
      ${choose('h-style', 'GT3 HUD style', 'Limitline uses the full instrument bar, lap history rail, and radar. Minimal keeps only essential gauges.',
        h.gtStyle, gtStyles, next => { h.gtStyle = next; })}
      ${choose('h-mfd', 'Default MFD page', 'Select which multi-function display page appears first at session start.',
        h.defaultMfd, mfdOptions, next => { h.defaultMfd = next; })}
      ${slider('h-scale', 'HUD scale', 'Adjusts the overall size of in-race instruments and typography.',
        h.hudScale, [0.75, 1.25, 0.05], percent, n => { h.hudScale = n; })}
      ${slider('h-opacity', 'HUD opacity', 'Softens the in-race overlay for brighter daylight tracks or immersion.',
        h.hudOpacity, [0.4, 1, 0.05], percent, n => { h.hudOpacity = n; })}
      ${settingRow('h-edit-layout', 'Customize element positions',
        hooks?.onEditHud
          ? 'Open the drag-and-drop editor over the car to move and resize HUD items freely.'
          : 'Pause during a session and choose Customize HUD to drag and resize elements live over the car.',
        `<button id="h-edit-layout" type="button" class="setting-action" ${hooks?.onEditHud ? '' : 'disabled'}>Customize HUD ${controlIcon('right')}</button>`)}
      ${settingRow('h-reset-layout', 'Reset custom positions',
        hudResetMsg || 'Restores all desktop and phone HUD widgets and touch controls to their default layout.',
        `<button id="h-reset-layout" type="button" class="setting-action">Reset layout</button>`)}
      ${group('Visible elements')}
      ${toggle('h-radar', 'Proximity radar & MFD', 'Shows the circular proximity radar and multi-function display carousel.',
        h.showRadar, on => { h.showRadar = on; })}
      ${toggle('h-map', 'Circuit overview map', 'Shows the full-circuit track outline and live car positions.',
        h.showMap, on => { h.showMap = on; })}
      ${toggle('h-standings', 'Leaderboard / timing tower', 'Shows race positions, gaps, and driver list.',
        h.showStandings, on => { h.showStandings = on; })}
      ${toggle('h-history', 'Lap history rail', 'Shows recent completed lap times along the right edge.',
        h.showLapHistory, on => { h.showLapHistory = on; })}
      ${toggle('h-delta', 'Live lap delta', 'Shows real-time time gain or loss beneath the lap clock.',
        h.showDelta, on => { h.showDelta = on; })}
      ${toggle('h-assists', 'Assist indicator icons', 'Shows ABS, TCS, pit limiter, and brake assist lamps.',
        h.showAssistIcons, on => { h.showAssistIcons = on; })}
      ${toggle('h-pedals', 'Brake & throttle bars', 'Shows vertical live brake and throttle input bars beside the speedometer.',
        h.showPedalBars, on => { h.showPedalBars = on; })}`;
  }

  const content = { graphics: graphicsRows, controls: controlRows, assists: assistsRows, hud: hudRows, audio: audioRows };

  function render(focusId?: string): void {
    window.clearInterval(controllerStatusTimer);
    stepHandlers.clear();
    rangeHandlers.clear();
    backdrop.innerHTML = `
      <div class="modal-panel settings-console">
        <header class="settings-header">
          <h2 id="settings-title">Settings</h2>
        </header>
        <div class="settings-layout">
          <nav class="settings-nav" aria-label="Settings categories">
            ${(Object.entries(SECTIONS) as [Section, string][]).map(([id, title]) => `
              <button type="button" class="settings-nav-btn ${tab === id ? 'active' : ''}" id="settings-tab-${id}"
                data-tab="${id}" aria-pressed="${tab === id}" aria-controls="settings-options">
                ${title}${controlIcon('right')}
              </button>`).join('')}
          </nav>
          <section class="settings-options" id="settings-options" aria-label="${SECTIONS[tab]} settings">
            ${content[tab]()}
          </section>
          <aside class="settings-help" aria-labelledby="setting-help-title">
            <h3 id="setting-help-title"></h3>
            <p id="setting-help-detail"></p>
          </aside>
        </div>
        <footer class="settings-footer">
          <button id="set-close" type="button" class="settings-back">${controlIcon('left')}Back</button>
          <button id="set-apply" type="button" class="settings-save">Apply &amp; Save</button>
        </footer>
      </div>
      <div id="setting-tooltip" class="setting-tooltip" role="tooltip" hidden>
        <div class="setting-tooltip-head">
          <strong class="setting-tooltip-title"></strong>
          <span class="setting-tooltip-impact" hidden></span>
        </div>
        <p class="setting-tooltip-body"></p>
      </div>`;

    const list = backdrop.querySelector('.settings-options')!;
    list.scrollTop = scrollTop;
    list.addEventListener('scroll', hideTooltip, { passive: true });
    pinnedTipId = '';
    const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-setting-row]'));
    const firstRow = rows.find(row => row.dataset.settingRow === helpRow) ?? rows[0];
    if (firstRow) updateHelp(firstRow);
    if (tab === 'controls') monitorControls();
    backdrop.querySelector<HTMLElement>(`#${focusId ?? `settings-tab-${tab}`}`)?.focus({ preventScroll: true });
  }

  function monitorControls(): void {
    const status = backdrop.querySelector('#controller-status')!;
    const motionStatus = backdrop.querySelector('#c-motion-status');
    const labels = backdrop.querySelectorAll<HTMLElement>('[data-control-action]');
    let lastPrompts: ControlPrompts | undefined;
    function update(): void {
      if (!backdrop.isConnected) {
        window.clearInterval(controllerStatusTimer);
        return;
      }
      if (motionStatus) {
        const state = sim.input.tilt.status;
        const message = motionMessage || (c.touchSteering !== 'tilt' ? 'Drag left or right to steer.'
          : state === 'ready' ? 'Tilt ready. Recenter from your driving position.'
          : state === 'waiting' ? 'Hold the phone comfortably and tilt it slightly.'
          : 'Motion data is unavailable. Touch steering is available.');
        if (motionStatus.textContent !== message) motionStatus.textContent = message;
      }
      const pad = sim.input.getDebugPadState();
      const name = pad?.name ?? sim.input.getConnectedGamepadName();
      const message = pad
        ? `${pad.name} · Throttle ${percent(pad.throttle)} · Brake ${percent(pad.brake)} · Steer ${percent(pad.steer)}`
        : name ?? 'Connect a controller or wheel and press any button.';
      if (status.textContent !== message) status.textContent = message;
      const prompts = sim.input.getPrompts(c.promptMode ?? 'auto');
      if (lastPrompts === prompts) return;
      lastPrompts = prompts;
      for (const label of labels) label.textContent = prompts[label.dataset.controlAction as ControlAction];
    }
    update();
    controllerStatusTimer = window.setInterval(update, 150);
  }

  async function selectTilt(): Promise<void> {
    if (requestingMotion) return;
    requestingMotion = true;
    for (const button of backdrop.querySelectorAll<HTMLButtonElement>('.setting-touch button')) button.disabled = true;
    try {
      const permission = await sim.input.tilt.requestPermission();
      if (!backdrop.isConnected) return;
      if (permission === 'granted') {
        sim.input.tilt.setEnabled(true);
        sim.input.tilt.center();
        c.touchSteering = 'tilt';
        motionMessage = '';
      } else {
        motionMessage = permission === 'denied'
          ? 'Motion access was blocked. Allow motion sensors in your browser to use Tilt.'
          : 'Motion sensors are unavailable here.';
      }
    } finally {
      requestingMotion = false;
      if (backdrop.isConnected && tab === 'controls') render('c-touch-tilt');
    }
  }

  async function runBenchmark(): Promise<void> {
    if (benchmarking || sim.isMultiplayer) return;
    benchmarking = true;
    const button = backdrop.querySelector<HTMLButtonElement>('#run-bench-btn');
    if (button) button.disabled = true;
    try {
      const steps = 2 + (sim.circuitLoaded ? 0 : CIRCUIT_LOADING_STEPS);
      await loading.run('Hardware Benchmark', steps, step => sim.prepareBenchmark(step));
      backdrop.style.opacity = '0.15';
      backdrop.inert = true;
      const result = await sim.runHardwareBenchmark();
      g = { ...graphicsPreset(result.recommendedPreset), showPerfOverlay: g.showPerfOverlay,
        exposure: g.exposure, bloom: g.bloom };
      const presetLabel = PRESETS.find(([value]) => value === g.preset)?.[1] ?? g.preset;
      benchmarkMsg = `${result.avgFps} FPS average · ${result.avgFrameMs} ms per frame · ${result.onePercentLowFps} FPS at the 1% low. Applied ${presetLabel}.`;
      sim.applyGraphics(g);
    } catch (error) {
      backdrop.inert = false;
      loading.showError('Could not run the benchmark', error, 'Close', () => render('run-bench-btn'));
    } finally {
      benchmarking = false;
      backdrop.style.opacity = '';
      if (!loading.busy) {
        backdrop.inert = false;
        if (backdrop.isConnected && tab === 'graphics') render('run-bench-btn');
      }
    }
  }

  backdrop.addEventListener('pointerover', event => {
    const target = event.target as Element;
    const row = target.closest<HTMLElement>('[data-setting-row]');
    if (row && row.dataset.settingRow !== helpRow) updateHelp(row);
    const tipTrigger = target.closest<HTMLElement>('.setting-label-wrap');
    if (row && tipTrigger) {
      const anchor = target.closest<HTMLElement>('.setting-tip') ?? tipTrigger.querySelector<HTMLElement>('.setting-label') ?? tipTrigger;
      showTooltip(row, anchor);
    }
  });
  backdrop.addEventListener('pointerout', event => {
    const target = event.target as Element;
    const fromWrap = target.closest<HTMLElement>('.setting-label-wrap');
    if (!fromWrap) return;
    const related = event.relatedTarget instanceof Element ? event.relatedTarget : null;
    if (related && fromWrap.contains(related)) return;
    if (!pinnedTipId) hideTooltip();
  });
  backdrop.addEventListener('focusin', event => {
    const row = (event.target as Element).closest<HTMLElement>('[data-setting-row]');
    if (row) updateHelp(row);
    const tipBtn = (event.target as Element).closest<HTMLElement>('.setting-tip');
    if (row && tipBtn) showTooltip(row, tipBtn);
  });
  backdrop.addEventListener('focusout', () => {
    if (!pinnedTipId) hideTooltip();
  });
  backdrop.addEventListener('input', event => {
    const input = event.target;
    if (input instanceof HTMLInputElement) rangeHandlers.get(input.id)?.(input);
  });
  backdrop.addEventListener('click', event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || button.disabled || benchmarking) {
      if (pinnedTipId && !(event.target as Element).closest('.setting-tooltip')) hideTooltip();
      return;
    }
    const row = button.closest<HTMLElement>('[data-setting-row]');
    if (row) updateHelp(row);
    if (button.dataset.settingTip) {
      const tipId = button.dataset.settingTip;
      if (pinnedTipId === tipId) {
        hideTooltip();
      } else if (row) {
        pinnedTipId = tipId;
        showTooltip(row, button);
      }
      return;
    }
    hideTooltip();
    if (button.dataset.tab) {
      const next = button.dataset.tab as Section;
      if (next === tab) return;
      tab = next;
      scrollTop = 0;
      helpRow = '';
      render();
    } else if (row && (button.hasAttribute('data-setting-choice') || button.dataset.settingStep)) {
      const id = row.dataset.settingRow!;
      stepHandlers.get(id)?.(button.dataset.settingStep === '-1' ? -1 : 1);
    } else if (button.id === 'set-close') {
      close();
    } else if (button.id === 'set-apply') {
      sim.applyGraphics(g);
      sim.applyControls(c);
      sim.applyAssists(a);
      sim.applyHudPreferences(h);
      sim.applyAudio(au);
      hooks?.onHudChange?.(sim.hudPreferences, sim.hudLayout);
      close();
    } else if (button.id === 'h-edit-layout' && hooks?.onEditHud) {
      sim.applyHudPreferences(h);
      hooks.onHudChange?.(sim.hudPreferences, sim.hudLayout);
      const edit = hooks.onEditHud;
      close();
      edit();
    } else if (button.id === 'h-reset-layout') {
      void sim.resetAllHudLayouts().then(() => {
        hudResetMsg = 'All desktop and phone HUD positions reset to default.';
        hooks?.onHudChange?.(h, sim.hudLayout);
        if (backdrop.isConnected && tab === 'hud') render('h-reset-layout');
      });
    } else if (button.id === 'run-bench-btn') {
      scrollTop = backdrop.querySelector('.settings-options')?.scrollTop ?? 0;
      void runBenchmark();
    } else if (button.id === 'c-touch-tilt' || button.id === 'c-touch-buttons') {
      scrollTop = backdrop.querySelector('.settings-options')?.scrollTop ?? 0;
      if (button.id === 'c-touch-tilt') {
        void selectTilt();
      } else {
        c.touchSteering = 'buttons';
        motionMessage = '';
        sim.input.tilt.setEnabled(sim.controlSettings.touchSteering === 'tilt');
        render(button.id);
      }
    } else if (button.id === 'c-center-tilt') {
      sim.input.tilt.center();
      motionMessage = sim.input.tilt.status === 'ready' ? 'Steering centered.' : '';
    }
  });
  backdrop.addEventListener('keydown', event => {
    const target = event.target as HTMLElement;
    const category = target.closest<HTMLButtonElement>('.settings-nav-btn');
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Tab') {
      const focusable = Array.from(backdrop.querySelectorAll<HTMLElement>('button:not(:disabled), input'))
        .filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0);
      const boundary = event.shiftKey ? focusable[0] : focusable.at(-1);
      if (target !== boundary) return;
      event.preventDefault();
      (event.shiftKey ? focusable.at(-1) : focusable[0])?.focus();
    } else if (category && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      const tabs = Array.from(backdrop.querySelectorAll<HTMLButtonElement>('.settings-nav-btn'));
      const index = tabs.indexOf(category);
      const horizontal = getComputedStyle(category.parentElement!).display === 'grid';
      const direction = event.key === 'ArrowUp' || (horizontal && event.key === 'ArrowLeft') ? -1
        : event.key === 'ArrowDown' || (horizontal && event.key === 'ArrowRight') ? 1 : 0;
      if (direction) {
        hideTooltip();
        tabs[(index + direction + tabs.length) % tabs.length].click();
      }
      else if (event.key === 'ArrowRight') backdrop.querySelector<HTMLElement>('.settings-options [data-setting-choice], .settings-options input, .setting-touch button')?.focus();
      event.preventDefault();
      event.stopPropagation();
    } else if (target.hasAttribute('data-setting-choice') && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      event.stopPropagation();
      if (!benchmarking) stepHandlers.get(target.id)?.(event.key === 'ArrowLeft' ? -1 : 1);
    } else if (target.closest('.settings-options') && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const rows = Array.from(backdrop.querySelectorAll<HTMLElement>('.settings-options [data-setting-row]'));
      const index = rows.indexOf(target.closest('.setting-row')!);
      if (index < 0) return;
      const direction = event.key === 'ArrowUp' ? -1 : 1;
      const next = rows[index + direction]?.querySelector<HTMLElement>('input, button:not([tabindex="-1"]):not(:disabled)');
      event.preventDefault();
      event.stopPropagation();
      hideTooltip();
      next?.focus();
    }
  });

  render();
}
