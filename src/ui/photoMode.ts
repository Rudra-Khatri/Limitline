import { clamp } from '../core/math';
import { storage } from '../core/storage';
import { DEFAULT_PHOTO, PHOTO_PRESETS, type PhotoSettings } from '../graphics/photoSettings';
import type { Simulator } from '../sim/simulator';
import { controlIcon } from './components/controlIcon';

type Category = 'Camera' | 'Lens' | 'Color';
type Choice<T> = readonly [T, string];
type NumberKey = { [K in keyof PhotoSettings]: PhotoSettings[K] extends number ? K : never }[keyof PhotoSettings];

const LOCAL_PRESET = 'photo-preset';
const percent = (value: number) => `${value}%`;
const degree = (value: number) => `${value}°`;
const distance = (value: number) => `${value} m`;
const shutterValues = [2000, 1000, 500, 250, 125, 60, 30, 15].map(n => [n, `1/${n} s`] as const);
const apertures = [1.8, 2.8, 4, 5.6, 8, 11, 16, 22].map(n => [n, `ƒ/${n}`] as const);

export function openPhotoMode(root: HTMLElement, sim: Simulator, onClose: () => void): () => void {
  let settings = { ...DEFAULT_PHOTO };
  let category: Category = 'Camera';
  let preset = 'Trackside';
  let saved: PhotoSettings | null = null;
  let saving = false;
  let presetSaving = false;
  const choices = new Map<string, (direction: number) => void>();
  const ranges = new Map<string, (value: number) => void>();
  const thumbs = new Map<string, (value: number) => void>();
  const panel = document.createElement('section');
  panel.className = 'modal-backdrop photo-mode';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'photo-title');
  const siblings = Array.from(root.children).filter((item): item is HTMLElement =>
    item instanceof HTMLElement && !item.inert && !item.classList.contains('menu-loading'));
  for (const item of siblings) item.inert = true;
  root.classList.add('photo-mode-active');
  root.appendChild(panel);
  panel.innerHTML = `
    <div class="photo-view" aria-hidden="true"></div>
    <div class="photo-reticle" aria-hidden="true" hidden></div>
    <div class="photo-tools">
      <header class="photo-masthead">${controlIcon('camera')}<h2 id="photo-title">Photo Mode</h2></header>
      <nav class="photo-tabs" aria-label="Photo controls">
        ${(['Camera', 'Lens', 'Color'] as const).map(tab =>
          `<button id="photo-tab-${tab}" class="tab-btn" type="button" data-photo-tab="${tab}" aria-controls="photo-rows">${tab}</button>`).join('')}
      </nav>
      <div class="photo-rows" id="photo-rows"></div>
    </div>
    <div class="photo-footer">
      <p class="photo-status" role="status"></p>
      <div class="photo-actions">
        <button id="photo-back" type="button" data-close>${controlIcon('left')}<span>Back</span></button>
        <button type="button" data-reset title="Reset photo settings">${controlIcon('center')}<span>Reset</span></button>
        <button type="button" data-preview aria-pressed="false">${controlIcon('camera')}<span>Preview</span></button>
        <button type="button" data-save class="photo-shutter">${controlIcon('camera')}<span>Take photo</span></button>
      </div>
    </div>`;

  const view = panel.querySelector<HTMLElement>('.photo-view')!;
  const rows = panel.querySelector<HTMLElement>('.photo-rows')!;
  const status = panel.querySelector<HTMLElement>('.photo-status')!;
  const save = panel.querySelector<HTMLButtonElement>('[data-save]')!;
  const preview = panel.querySelector<HTMLButtonElement>('[data-preview]')!;
  const reticle = panel.querySelector<HTMLElement>('.photo-reticle')!;

  function row(id: string, label: string, control: string): string {
    return `<div class="photo-row" data-photo-row="${id}"><span id="photo-label-${id}">${label}</span>${control}</div>`;
  }

  function stepChoice<T>(id: string, label: string, value: T, options: readonly Choice<T>[], apply: (next: T) => void,
    current = () => value): string {
    const index = Math.max(0, options.findIndex(([candidate]) => candidate === value));
    choices.set(id, direction => {
      const position = Math.max(0, options.findIndex(([candidate]) => candidate === current()));
      const next = options[(position + direction + options.length) % options.length][0];
      apply(next);
      renderRows(`photo-${id}`);
    });
    return row(id, label, `<div class="photo-selector">
      <button type="button" data-photo-step="-1" tabindex="-1" aria-label="Previous ${label}">${controlIcon('left')}</button>
      <button id="photo-${id}" class="photo-value" type="button" data-photo-choice
        aria-labelledby="photo-label-${id} photo-value-${id}"><span id="photo-value-${id}">${options[index][1]}</span></button>
      <button type="button" data-photo-step="1" tabindex="-1" aria-label="Next ${label}">${controlIcon('right')}</button>
    </div>`);
  }

  function choice<K extends keyof PhotoSettings>(id: K, label: string, options: readonly Choice<PhotoSettings[K]>[]): string {
    return stepChoice(id, label, settings[id], options, value => {
      settings[id] = value;
      changed();
    });
  }

  function range(id: NumberKey, label: string, min: number, max: number, step = 1,
    format: (value: number) => string = String, disabled = false): string {
    const value = settings[id];
    thumbs.set(id, next => {
      const input = panel.querySelector<HTMLInputElement>(`#photo-${id}`);
      if (!input) return;
      input.valueAsNumber = next;
      input.setAttribute('aria-valuetext', format(next));
      input.style.setProperty('--photo-fill', percent(100 * (next - min) / (max - min)));
      panel.querySelector(`#photo-output-${id}`)!.textContent = format(next);
    });
    ranges.set(id, next => {
      settings[id] = next;
      thumbs.get(id)?.(next);
      changed();
    });
    return row(id, label, `<div class="photo-range">
      <input type="range" id="photo-${id}" min="${min}" max="${max}" step="${step}" value="${value}"
        style="--photo-fill:${percent(100 * (value - min) / (max - min))}" aria-labelledby="photo-label-${id}"
        aria-valuetext="${format(value)}" ${disabled ? 'disabled' : ''}>
      <output id="photo-output-${id}" for="photo-${id}" aria-hidden="true">${format(value)}</output>
    </div>`);
  }

  function changed(): void {
    preset = 'Custom';
    const label = panel.querySelector('#photo-value-preset');
    if (label) label.textContent = preset;
    sim.setPhotoSettings(settings);
  }

  function renderRows(focusId?: string): void {
    const scroll = rows.scrollTop;
    choices.clear();
    ranges.clear();
    thumbs.clear();
    for (const tab of panel.querySelectorAll<HTMLButtonElement>('[data-photo-tab]')) {
      const active = category === tab.dataset.photoTab;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-pressed', String(active));
    }
    reticle.hidden = category !== 'Lens';
    rows.setAttribute('aria-label', `${category} settings`);
    if (category === 'Camera') {
      const presetOptions = ['Custom', ...Object.keys(PHOTO_PRESETS), ...(saved ? ['Saved preset'] : [])].map(name => [name, name] as const);
      rows.innerHTML = `
        ${stepChoice('preset', 'Preset', preset, presetOptions, name => {
          preset = name;
          const look = name === 'Saved preset' ? saved : PHOTO_PRESETS[name as keyof typeof PHOTO_PRESETS];
          if (look) {
            settings = { ...look };
            sim.setPhotoSettings(settings);
          }
        }, () => preset)}
        ${range('angle', 'Orbit', -180, 180, 1, degree)}
        ${range('elevation', 'Elevation', -6, 75, 1, degree)}
        ${range('distance', 'Distance', 3, 25, 0.25, distance)}
        ${range('fov', 'Field of view', 24, 85, 1, degree)}
        ${range('roll', 'Roll', -30, 30, 1, degree)}
        ${range('framing', 'Framing', -0.8, 0.8, 0.05, n => n.toFixed(2))}
        ${choice('resolution', 'Resolution', [[1920, '1080p'], [2560, '1440p'], [3840, '4K']])}
        ${choice('sampling', 'Sampling', [['standard', 'Standard · 4×'], ['quality', 'Quality · 16×']])}
        ${row('save-preset', 'My preset', '<button class="photo-row-action" type="button" id="photo-save-preset">Save current setup</button>')}
      `;
    } else if (category === 'Lens') {
      rows.innerHTML = `
        ${choice('shutter', 'Shutter speed', shutterValues)}
        ${choice('focusMode', 'Focus mode', [['tracking', 'Track car'], ['manual', 'Manual'], ['infinity', 'Infinity']])}
        ${range('focusDistance', 'Focus distance', 2, 80, 1, distance, settings.focusMode !== 'manual')}
        ${choice('aperture', 'Aperture', apertures)}
        ${choice('bokeh', 'Bokeh shape', [['round', 'Round'], ['pentagon', 'Pentagon'], ['hexagon', 'Hexagon']])}
        ${range('exposure', 'Exposure', -2, 2, 0.05, n => `${n.toFixed(2)} EV`)}
        ${range('bloom', 'Bloom', 0, 100, 1, percent)}
      `;
    } else {
      rows.innerHTML = `
        ${range('contrast', 'Contrast', -100, 100, 1, percent)}
        ${range('color', 'Saturation', -100, 100, 1, percent)}
        ${range('brightness', 'Brightness', -100, 100, 1, percent)}
        ${range('sepia', 'Sepia', 0, 100, 1, percent)}
        ${range('vignette', 'Vignette', 0, 100, 1, percent)}
        ${choice('vignetteStyle', 'Vignette shape', [['round', 'Round'], ['wide', 'Wide']])}
        ${range('temperature', 'Temperature', -100, 100, 1, percent)}
        ${sim.sessionConfig.timeOfDay === 'night' ? '' : choice('lighting', 'Time of day', [['session', 'Session'], ['daylight', 'Daylight'], ['golden-hour', 'Golden hour']])}
      `;
    }
    rows.scrollTop = scroll;
    if (focusId) panel.querySelector<HTMLElement>(`#${focusId}`)?.focus({ preventScroll: true });
  }

  function close(): void {
    if (!panel.isConnected) return;
    document.removeEventListener('keydown', onKey, true);
    panel.remove();
    root.classList.remove('photo-mode-active');
    for (const item of siblings) item.inert = false;
    sim.endPhotoMode();
    onClose();
  }

  async function takePhoto(): Promise<void> {
    if (saving) return;
    saving = save.disabled = true;
    status.textContent = 'Rendering PNG…';
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    if (!panel.isConnected) return;
    try {
      const png = await sim.capturePhoto();
      if (!panel.isConnected) return;
      const url = URL.createObjectURL(png);
      const link = document.createElement('a');
      link.href = url;
      link.download = `limitline-${sim.event.circuit.id}-${new Date().toISOString().replaceAll(':', '-')}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      status.textContent = 'PNG ready.';
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not save the photo.';
    } finally {
      saving = save.disabled = false;
    }
  }

  function onKey(event: KeyboardEvent): void {
    const target = event.target;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (panel.classList.contains('photo-preview')) preview.click();
      else close();
      return;
    }
    if (!(target instanceof HTMLElement) || !panel.contains(target)) return;
    const item = target.closest<HTMLElement>('[data-photo-row]')?.dataset.photoRow;
    if (target.hasAttribute('data-photo-choice') && item && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      event.stopPropagation();
      choices.get(item)?.(event.key === 'ArrowLeft' ? -1 : 1);
    } else if (item && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const list = Array.from(rows.querySelectorAll('[data-photo-row]'));
      const index = list.indexOf(target.closest('[data-photo-row]')!);
      const direction = event.key === 'ArrowUp' ? -1 : 1;
      for (let i = index + direction; i >= 0 && i < list.length; i += direction) {
        const next = list[i].querySelector<HTMLElement>('input:not(:disabled), button:not([tabindex="-1"])');
        if (!next) continue;
        next.focus();
        break;
      }
      event.preventDefault();
      event.stopPropagation();
    } else if (event.key === 'Tab') {
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)'))
        .filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0);
      if (target === (event.shiftKey ? focusable[0] : focusable.at(-1))) {
        event.preventDefault();
        (event.shiftKey ? focusable.at(-1) : focusable[0])?.focus();
      }
    }
  }

  document.addEventListener('keydown', onKey, true);
  panel.addEventListener('input', event => {
    const input = event.target;
    if (input instanceof HTMLInputElement) ranges.get(input.id.slice(6))?.(input.valueAsNumber);
  });
  panel.addEventListener('click', async event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || button.disabled) return;
    const id = button.closest<HTMLElement>('[data-photo-row]')?.dataset.photoRow;
    if (button.dataset.photoTab) {
      category = button.dataset.photoTab as Category;
      rows.scrollTop = 0;
      renderRows(button.id);
    } else if (id && (button.dataset.photoStep || button.hasAttribute('data-photo-choice'))) {
      choices.get(id)?.(button.dataset.photoStep === '-1' ? -1 : 1);
    } else if (button.hasAttribute('data-close')) {
      close();
    } else if (button.hasAttribute('data-preview')) {
      const hidden = panel.classList.toggle('photo-preview');
      button.setAttribute('aria-pressed', String(hidden));
      button.querySelector('span')!.textContent = hidden ? 'Show controls' : 'Preview';
    } else if (button.hasAttribute('data-reset')) {
      settings = { ...DEFAULT_PHOTO };
      preset = 'Trackside';
      sim.setPhotoSettings(settings);
      renderRows();
      status.textContent = 'Photo settings reset.';
    } else if (button.hasAttribute('data-save')) {
      void takePhoto();
    } else if (button.id === 'photo-save-preset' && !presetSaving) {
      presetSaving = true;
      try {
        const snapshot = { ...settings };
        await storage.setKV(LOCAL_PRESET, snapshot);
        saved = snapshot;
        if (!panel.isConnected) return;
        if (Object.keys(snapshot).every(key => snapshot[key as keyof PhotoSettings] === settings[key as keyof PhotoSettings])) preset = 'Saved preset';
        if (category === 'Camera') renderRows('photo-save-preset');
        status.textContent = 'Preset saved.';
      } finally {
        presetSaving = false;
      }
    }
  });

  let drag: { pointer: number; x: number; y: number } | undefined;
  view.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    view.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY };
  });
  view.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const angle = settings.angle - (event.clientX - drag.x) * 0.32;
    settings.angle = ((angle % 360) + 540) % 360 - 180;
    settings.elevation = clamp(settings.elevation + (event.clientY - drag.y) * 0.20, -6, 75);
    drag.x = event.clientX;
    drag.y = event.clientY;
    thumbs.get('angle')?.(Math.round(settings.angle));
    thumbs.get('elevation')?.(Math.round(settings.elevation));
    changed();
  });
  view.addEventListener('lostpointercapture', () => { drag = undefined; });
  view.addEventListener('wheel', event => {
    event.preventDefault();
    settings.distance = clamp(settings.distance * Math.exp(event.deltaY * 0.0012), 3, 25);
    thumbs.get('distance')?.(Math.round(settings.distance * 4) / 4);
    changed();
  }, { passive: false });

  renderRows();
  save.focus({ preventScroll: true });
  void storage.getKV<PhotoSettings>(LOCAL_PRESET).then(value => {
    if (!value || !panel.isConnected) return;
    saved = { ...DEFAULT_PHOTO, ...value };
    if (category === 'Camera') renderRows(document.activeElement?.id);
  });
  return close;
}
