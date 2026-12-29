import { touchAxis, touchPedalMode, touchSteerCurve } from '../input/inputConditioner';
import type { HudLayoutData } from '../core/types';
import type { InputManager, TouchControl } from '../input/inputManager';
import type { SimUiSnapshot } from '../sim/simulator';
import { controlIcon, type ControlIcon } from './components/controlIcon';
import { applyHudLayoutToRoot, createEmptyHudLayout } from './hudLayout';
import { PHONE_VIEWPORT } from './viewport';

function inputButton(control: TouchControl, icon: ControlIcon, label: string, caption = ''): string {
  return `<button type="button" data-touch="${control}" data-hud-item="touch:${control}" aria-label="${label}" title="${label}">
    ${controlIcon(icon)}${caption ? `<span>${caption}</span>` : ''}</button>`;
}

function pedalButton(control: 'brake' | 'throttle', label: string, caption: 'BRK' | 'THR'): string {
  const glyph = control === 'brake'
    ? '<path d="M7 8h10M6 12h12M7 16h10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>'
    : '<path d="M9.5 6v12M14.5 6v12" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>';
  return `<button type="button" class="touch-pedal touch-pedal-${control}" data-touch="${control}" data-hud-item="touch:${control}" aria-label="${label}" title="${label}">
    <span class="touch-pedal-fill" aria-hidden="true"></span>
    <span class="touch-pedal-ticks" aria-hidden="true"></span>
    <svg class="touch-pedal-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none">${glyph}</svg>
    <span class="touch-pedal-label" aria-hidden="true"><b>${caption}</b><em class="touch-pedal-pct"></em></span>
  </button>`;
}

export class TouchDriving {
  private readonly panel = document.createElement('div');
  private readonly viewport = window.matchMedia(PHONE_VIEWPORT);
  private readonly listeners = new AbortController();
  private readonly pressed = new Map<number, HTMLButtonElement>();
  private readonly manual: HTMLElement;
  private readonly steering: HTMLElement;
  private readonly tilt: HTMLButtonElement;
  private readonly tiltFallback: HTMLElement;
  private readonly limiter: HTMLButtonElement;
  private pedalMode?: 'classic' | 'progressive';
  private active = false;
  private layoutEditing = false;
  private lastManual = false;
  private layout: HudLayoutData = createEmptyHudLayout();

  constructor(root: HTMLElement, private readonly input: InputManager) {
    this.panel.className = 'touch-driving';
    this.panel.hidden = true;
    this.panel.setAttribute('role', 'group');
    this.panel.setAttribute('aria-label', 'Touch driving controls');
    this.panel.innerHTML = `
      <div class="touch-bank touch-left">
        <p class="touch-tilt-fallback" hidden>Touch fallback</p>
        <div class="touch-rail touch-manual" aria-label="Manual transmission" hidden>
          ${inputButton('shiftDown', 'minus', 'Downshift')}
          ${inputButton('shiftUp', 'plus', 'Upshift')}
          ${inputButton('clutch', 'clutch', 'Clutch')}
        </div>
        <div class="touch-rail touch-aux" aria-label="Driver controls">
          ${inputButton('lookBack', 'rear', 'Look back')}
          ${inputButton('pitLimiter', 'limiter', 'Pit limiter')}
        </div>
        <div class="touch-steering">
          <button type="button" data-touch="steer" data-hud-item="touch:steerLeft" role="slider"
            aria-label="Steering" aria-valuemin="-100" aria-valuemax="100" aria-valuenow="0">
            <span class="touch-steer-track" aria-hidden="true">
              <span class="touch-steer-span"></span>
              <svg class="touch-steer-scale" viewBox="0 0 220 44" preserveAspectRatio="none" aria-hidden="true">
                <path d="M12 17l-5 5 5 5m196-10 5 5-5 5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".68"/>
                <path d="M22 22H198" stroke="currentColor" stroke-width="1" opacity=".30"/>
                <path d="M22 14v16m22-11v6m22-13v10m22-11v6m44-6v6m22-13v10m22-11v6m22-11v16" stroke="currentColor" stroke-width="1" opacity=".48"/>
                <path d="M110 8v28" stroke="#e02830" stroke-width="1.75" opacity=".92"/>
              </svg>
            </span>
            <i class="touch-steer-thumb" aria-hidden="true">
              <svg class="touch-steer-wheel" viewBox="0 0 32 32" aria-hidden="true" focusable="false" fill="none">
                <circle cx="16" cy="16" r="11" stroke="currentColor" stroke-width="2.1"/>
                <path d="M16 4.2v4.6" stroke="#e02830" stroke-width="2.4" stroke-linecap="round"/>
                <path d="M5.6 15.5h6.6m7.6 0h6.6M16 18.8v7.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
                <circle cx="16" cy="16" r="2.8" fill="currentColor"/>
              </svg>
            </i>
          </button>
        </div>
        <button type="button" class="touch-tilt-center" data-hud-item="touch:tiltCenter" aria-label="Recenter tilt steering" title="Recenter tilt steering" hidden>
          ${controlIcon('center')}<span>Recenter</span><i aria-hidden="true"></i>
        </button>
      </div>

      <div class="touch-bank touch-right">
        <div class="touch-pedals" aria-label="Pedals">
          ${pedalButton('brake', 'Brake or reverse', 'BRK')}
          ${pedalButton('throttle', 'Accelerate', 'THR')}
        </div>
      </div>`;
    this.manual = this.panel.querySelector('.touch-manual')!;
    this.steering = this.panel.querySelector('.touch-steering')!;
    this.tilt = this.panel.querySelector('.touch-tilt-center')!;
    this.tiltFallback = this.panel.querySelector('.touch-tilt-fallback')!;
    this.limiter = this.panel.querySelector('[data-touch=pitLimiter]')!;
    this.syncPedals();
    root.append(this.panel);

    const { signal } = this.listeners;
    this.tilt.addEventListener('click', () => this.input.tilt.center(), { signal });

    this.panel.addEventListener('pointerdown', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button[data-touch]');
      if (!button || event.button !== 0 || this.panel.hidden || this.layoutEditing) return;
      event.preventDefault();
      for (const active of this.pressed.values()) if (active === button) return;
      this.panel.setPointerCapture(event.pointerId);
      this.pressed.set(event.pointerId, button);
      this.setPressed(button, event);
    }, { signal });
    this.panel.addEventListener('pointermove', event => {
      if (this.layoutEditing) return;
      const button = this.pressed.get(event.pointerId);
      if (button?.getAttribute('role') === 'slider') this.setPressed(button, event);
    }, { signal });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.panel.addEventListener(name, event => this.release(event.pointerId), { signal });
    }
    this.panel.addEventListener('contextmenu', event => event.preventDefault(), { signal });
    window.addEventListener('blur', () => this.releaseAll(), { signal });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    }, { signal });
    this.viewport.addEventListener('change', () => this.syncVisibility(), { signal });
    window.addEventListener('resize', () => {
      if (!this.panel.hidden) applyHudLayoutToRoot(this.panel, this.layout, this.layoutEditing);
    }, { signal });
  }

  private syncPedals(): void {
    const mode = touchPedalMode(this.input.settings);
    if (this.pedalMode === mode) return;
    if (this.pedalMode) this.releaseAll();
    this.pedalMode = mode;
    this.panel.dataset.pedals = mode;
    for (const pedal of this.panel.querySelectorAll('.touch-pedals button')) {
      if (mode === 'classic') {
        pedal.removeAttribute('role');
        pedal.removeAttribute('aria-orientation');
        pedal.removeAttribute('aria-valuenow');
        pedal.setAttribute('aria-pressed', 'false');
      } else {
        pedal.removeAttribute('aria-pressed');
        pedal.setAttribute('role', 'slider');
        pedal.setAttribute('aria-orientation', 'vertical');
        pedal.setAttribute('aria-valuenow', '0');
      }
      const pct = pedal.querySelector<HTMLElement>('.touch-pedal-pct');
      if (pct) pct.textContent = '';
    }
  }

  public applyLayout(layout: HudLayoutData): void {
    this.layout = layout;
    if (!this.panel.hidden) applyHudLayoutToRoot(this.panel, this.layout, this.layoutEditing);
  }

  public setLayoutEditing(editing: boolean): void {
    this.layoutEditing = editing;
    this.panel.classList.toggle('touch-layout-editing', editing);
    if (editing) {
      this.releaseAll();
      // Reveal all phone controls during layout editing so every button can be positioned freely.
      this.manual.hidden = false;
      this.steering.hidden = false;
      this.tilt.hidden = this.input.settings.touchSteering !== 'tilt';
    } else {
      this.syncControlVisibility(this.lastManual);
    }
    this.syncVisibility();
    if (!this.panel.hidden) applyHudLayoutToRoot(this.panel, this.layout, editing);
  }

  private setPressed(button: HTMLButtonElement, event?: PointerEvent): void {
    const axis = button.dataset.touch;
    if (axis === 'steer' || axis === 'brake' || axis === 'throttle') {
      let raw = 0;
      let value = 0;
      if (event) {
        const rect = button.getBoundingClientRect();
        raw = touchAxis(axis, axis === 'steer'
          ? (event.clientX - rect.left) / rect.width
          : (event.clientY - rect.top) / rect.height, this.pedalMode);
        value = axis === 'steer' ? touchSteerCurve(raw, this.input.settings.steerLinearity ?? 1.55) : raw;
        this.input.setTouchAxis(axis, value);
      } else this.input.releaseTouchAxis(axis);
      if (axis === 'steer') {
        // Keep the wheel puck anchored 1:1 under the thumb while rendering real curved lock on the bar & ring.
        button.style.setProperty('--level', `${50 + raw * 50}%`);
        button.style.setProperty('--steer-from', `${value < 0 ? 50 + value * 50 : 50}%`);
        button.style.setProperty('--steer-width', `${Math.abs(value) * 50}%`);
        button.style.setProperty('--steer-deg', (value * 110).toFixed(1));
      } else {
        const pct = Math.round(value * 100);
        button.style.setProperty('--level', `${pct}%`);
        button.style.setProperty('--pressure', value.toFixed(3));
        const pctEl = button.querySelector<HTMLElement>('.touch-pedal-pct');
        if (pctEl) pctEl.textContent = event && this.pedalMode === 'progressive' && pct > 0 ? `${pct}%` : '';
      }
      if (axis !== 'steer' && this.pedalMode === 'classic') button.setAttribute('aria-pressed', String(!!event));
      else button.setAttribute('aria-valuenow', String(Math.round(value * 100)));
    } else this.input.setTouchControl(axis as TouchControl, !!event);
    button.classList.toggle('touch-pressed', !!event);
  }

  private release(pointerId: number): void {
    const button = this.pressed.get(pointerId);
    if (!button) return;
    this.pressed.delete(pointerId);
    this.setPressed(button);
  }

  private releaseAll(): void {
    for (const id of this.pressed.keys()) {
      this.release(id);
      if (this.panel.hasPointerCapture(id)) this.panel.releasePointerCapture(id);
    }
    this.input.clearTouchControls();
  }

  private isHidden(button: HTMLButtonElement): boolean {
    return Boolean(button.closest('[hidden]'));
  }

  private syncControlVisibility(manual: boolean): void {
    const wantsTilt = this.input.settings.touchSteering === 'tilt';
    const tiltReady = wantsTilt && this.input.tilt.status === 'ready';
    this.manual.hidden = !manual;
    this.steering.hidden = tiltReady;
    this.tilt.hidden = !tiltReady;
  }

  private syncVisibility(): void {
    const hidden = this.layoutEditing ? !this.viewport.matches : (!this.active || !this.viewport.matches);
    if (this.panel.hidden !== hidden) {
      this.panel.hidden = hidden;
      if (hidden) this.releaseAll();
      else applyHudLayoutToRoot(this.panel, this.layout, this.layoutEditing);
    }
  }

  public setActive(active: boolean): void {
    this.active = active;
    this.syncVisibility();
  }

  public update(snap: Pick<SimUiSnapshot, 'mode' | 'paused' | 'resultsReady' | 'onlineConnectionLost' | 'telemetry'>, manual: boolean): void {
    this.syncPedals();
    this.lastManual = manual;
    this.setActive(snap.mode !== 'menu' && !snap.paused && !snap.resultsReady && !snap.onlineConnectionLost);
    if (this.panel.hidden || this.layoutEditing) return;

    const wantsTilt = this.input.settings.touchSteering === 'tilt';
    const status = wantsTilt ? this.input.tilt.status : null;
    const tiltReady = status === 'ready';
    if (this.manual.hidden === manual || this.steering.hidden !== tiltReady) {
      this.syncControlVisibility(manual);
      for (const [id, button] of this.pressed) {
        if (this.isHidden(button)) this.release(id);
      }
      applyHudLayoutToRoot(this.panel, this.layout, false);
    }

    this.tiltFallback.hidden = status !== 'unavailable';
    if (tiltReady) this.tilt.style.setProperty('--tilt', String(snap.telemetry.steerInput));
    this.limiter.setAttribute('aria-pressed', String(snap.telemetry.pitLimiterActive));
  }

  public dispose(): void {
    this.releaseAll();
    this.listeners.abort();
    this.panel.remove();
  }
}
