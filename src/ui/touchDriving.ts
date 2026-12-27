import { touchAxis } from '../input/inputConditioner';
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
            <i aria-hidden="true"></i>
          </button>
        </div>
        <button type="button" class="touch-tilt-center" data-hud-item="touch:tiltCenter" aria-label="Recenter tilt steering" title="Recenter tilt steering" hidden>
          ${controlIcon('center')}<span>Recenter</span><i aria-hidden="true"></i>
        </button>
      </div>

      <div class="touch-bank touch-right">
        <div class="touch-pedals" aria-label="Pedals">
          ${inputButton('brake', 'brake', 'Brake or reverse')}
          ${inputButton('throttle', 'throttle', 'Accelerate')}
        </div>
      </div>`;
    this.manual = this.panel.querySelector('.touch-manual')!;
    this.steering = this.panel.querySelector('.touch-steering')!;
    this.tilt = this.panel.querySelector('.touch-tilt-center')!;
    this.tiltFallback = this.panel.querySelector('.touch-tilt-fallback')!;
    this.limiter = this.panel.querySelector('[data-touch=pitLimiter]')!;
    for (const pedal of this.panel.querySelectorAll('.touch-pedals button')) {
      pedal.setAttribute('role', 'slider');
      pedal.setAttribute('aria-orientation', 'vertical');
      pedal.setAttribute('aria-valuenow', '0');
    }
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
      let value = 0;
      if (event) {
        const rect = button.getBoundingClientRect();
        value = touchAxis(axis, axis === 'steer'
          ? (event.clientX - rect.left) / rect.width
          : (event.clientY - rect.top) / rect.height);
        this.input.setTouchAxis(axis, value);
      } else this.input.releaseTouchAxis(axis);
      button.style.setProperty('--level', (axis === 'steer' ? 50 + value * 50 : value * 100) + '%');
      button.setAttribute('aria-valuenow', String(Math.round(value * 100)));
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
