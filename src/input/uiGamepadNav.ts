import type { UiPadSignals } from './inputManager';

/**
 * Spatial gamepad navigator controlling the Showroom main menu, Pause overlay,
 * and every modal dialog (Quick Race, Garage, Circuits, Leaderboards, Telemetry, Settings).
 */
export class GamepadUiNavigator {
  private readonly uiRoot: HTMLElement;
  private focusedEl: HTMLElement | null = null;
  private lastFocusKey = '';
  private controllerUiActive = false;

  constructor(uiRoot: HTMLElement) {
    this.uiRoot = uiRoot;
    window.addEventListener('pointerdown', this.clearFocusRing);
  }

  private clearFocusRing = (): void => {
    this.controllerUiActive = false;
    if (this.focusedEl) {
      this.focusedEl.classList.remove('gp-focus');
      this.focusedEl = null;
    }
  };

  public syncFocus(forceActivate = false): void {
    if (forceActivate) this.controllerUiActive = true;
    if (!this.controllerUiActive) return;
    const container = this.getActiveContainer();
    if (!container) return;
    const list = this.getFocusables(container);
    this.ensureValidFocus(container, list);
  }

  private isVisibleElement(el: HTMLElement): boolean {
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
  }

  private getActiveContainer(): HTMLElement | null {
    const loading = this.uiRoot.querySelector<HTMLElement>('.menu-loading');
    if (loading && !loading.hidden && !loading.inert && this.isVisibleElement(loading)) {
      return loading;
    }
    // Note: .modal-backdrop and .menu-shell are `position: fixed`, so offsetParent is always null!
    const modals = Array.from(this.uiRoot.querySelectorAll<HTMLElement>('.modal-backdrop'));
    for (let i = modals.length - 1; i >= 0; i--) {
      const m = modals[i];
      if (!m.inert && this.isVisibleElement(m)) {
        return m;
      }
    }
    const menu = this.uiRoot.querySelector<HTMLElement>('.menu-shell');
    if (menu && !menu.inert && this.isVisibleElement(menu)) {
      return menu;
    }
    return null;
  }

  private getFocusables(container: HTMLElement): HTMLElement[] {
    const raw = Array.from(
      container.querySelectorAll<HTMLElement>('button, input, select, a[href]')
    );
    return raw.filter((el) => {
      if ((el as HTMLButtonElement).disabled) return false;
      if (el.hasAttribute('data-setting-step') || el.hasAttribute('data-photo-step') || el.hasAttribute('data-game-step')) return false;
      if (el instanceof HTMLInputElement && el.type === 'hidden') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
  }

  private getElementKey(el: HTMLElement): string {
    if (el.id) return `#${el.id}`;
    const keyAttr =
      el.getAttribute('data-car') ??
      el.getAttribute('data-track') ??
      el.getAttribute('data-class') ??
      el.getAttribute('data-weather') ??
      el.getAttribute('data-difficulty') ??
      el.getAttribute('data-team') ??
      el.getAttribute('data-action') ??
      el.getAttribute('data-key') ??
      el.getAttribute('data-tab') ??
      el.getAttribute('data-cat') ??
      el.getAttribute('data-id');
    if (keyAttr) return `${el.tagName}:${keyAttr}`;
    return `${el.tagName}:${el.textContent?.trim() ?? ''}`;
  }

  private setFocus(el: HTMLElement | null): void {
    if (this.focusedEl && this.focusedEl !== el) {
      this.focusedEl.classList.remove('gp-focus');
    }
    this.focusedEl = el;
    if (el) {
      el.classList.add('gp-focus');
      this.lastFocusKey = this.getElementKey(el);
      try {
        el.focus({ preventScroll: true });
      } catch {
        // ignore unfocusable element errors
      }
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  private ensureValidFocus(container: HTMLElement, list: HTMLElement[]): HTMLElement | null {
    if (list.length === 0) return null;
    if (this.focusedEl && container.contains(this.focusedEl) && list.includes(this.focusedEl)) {
      return this.focusedEl;
    }
    if (this.lastFocusKey) {
      const restored = list.find((el) => this.getElementKey(el) === this.lastFocusKey);
      if (restored) {
        this.setFocus(restored);
        return restored;
      }
    }
    const contentList = list.filter((el) => !el.closest('.race-footer'));
    const pool = contentList.length > 0 ? contentList : list;
    const preferred =
      pool.find((el) => el.getAttribute('aria-pressed') === 'true' || el.classList.contains('primary') || el.classList.contains('crimson')) ??
      pool[0];
    this.setFocus(preferred);
    return preferred;
  }

  private findNearestInDirection(
    current: HTMLElement,
    list: HTMLElement[],
    dir: 'up' | 'down' | 'left' | 'right'
  ): HTMLElement | null {
    const cur = current.getBoundingClientRect();
    const cx = cur.left + cur.width * 0.5;
    const cy = cur.top + cur.height * 0.5;

    let best: HTMLElement | null = null;
    let bestScore = Infinity;

    for (const candidate of list) {
      if (candidate === current) continue;
      const r = candidate.getBoundingClientRect();
      const tx = r.left + r.width * 0.5;
      const ty = r.top + r.height * 0.5;
      const dx = tx - cx;
      const dy = ty - cy;

      if (dir === 'up' && dy >= -6) continue;
      if (dir === 'down' && dy <= 6) continue;
      if (dir === 'left' && dx >= -6) continue;
      if (dir === 'right' && dx <= 6) continue;

      const primary = dir === 'up' || dir === 'down' ? Math.abs(dy) : Math.abs(dx);
      const perp = dir === 'up' || dir === 'down' ? Math.abs(dx) : Math.abs(dy);
      const score = primary + perp * 2.25;
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    }

    if (best) return best;

    // Linear fallback for vertical stacks
    const idx = list.indexOf(current);
    if (dir === 'down' || dir === 'right') return list[(idx + 1) % list.length];
    return list[(idx - 1 + list.length) % list.length];
  }

  private adjustSlider(input: HTMLInputElement, deltaSign: -1 | 1): void {
    const min = input.min !== '' ? Number(input.min) : 0;
    const max = input.max !== '' ? Number(input.max) : 100;
    const rawStep = input.step !== '' && input.step !== 'any' ? Number(input.step) : (max - min) / 20;
    const span = max - min;
    // Step faster if slider has tiny resolution (e.g. 0.01 across large ranges)
    const step = span / rawStep > 40 && !input.hasAttribute('data-fine-step') ? rawStep * 2 : rawStep;
    const next = Math.min(max, Math.max(min, Number(input.value) + deltaSign * step));
    const decimals = Math.max(0, (String(rawStep).split('.')[1] ?? '').length);
    input.value = next.toFixed(decimals);
    this.lastFocusKey = this.getElementKey(input);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  private cycleSelect(select: HTMLSelectElement, deltaSign: -1 | 1): void {
    if (select.options.length === 0) return;
    const nextIdx = (select.selectedIndex + deltaSign + select.options.length) % select.options.length;
    select.selectedIndex = nextIdx;
    this.lastFocusKey = this.getElementKey(select);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  private switchModalTab(container: HTMLElement, deltaSign: -1 | 1): void {
    const tabs = Array.from(container.querySelectorAll<HTMLElement>('.tab-btn, .settings-nav-btn'));
    if (tabs.length < 2) return;
    const curIdx = Math.max(0, tabs.findIndex((t) => t.classList.contains('active') || t.getAttribute('aria-selected') === 'true'));
    const nextTab = tabs[(curIdx + deltaSign + tabs.length) % tabs.length];
    this.lastFocusKey = this.getElementKey(nextTab);
    nextTab.click();
  }

  private handleBack(container: HTMLElement): void {
    // Pause overlay -> resume directly; Modal -> close/cancel button
    if (container.querySelector('#p-resume')) {
      container.querySelector<HTMLElement>('#p-resume')?.click();
      return;
    }
    const closeBtn =
      container.querySelector<HTMLElement>(
        '#mp-close, #qr-close, #garage-close-x, #cir-close, #tel-close, #lb-close, #set-cancel, #set-close, #photo-back, [data-game-back]'
      ) ??
      Array.from(container.querySelectorAll<HTMLElement>('button')).find((b) =>
        /close|cancel|resume/i.test(b.textContent ?? '')
      );
    closeBtn?.click();
  }

  public update(signals: UiPadSignals): void {
    if (!signals.active) return;
    this.controllerUiActive = true;
    const container = this.getActiveContainer();
    if (!container) return;

    const list = this.getFocusables(container);
    const current = this.ensureValidFocus(container, list);
    if (!current) return;

    if (signals.back) {
      this.handleBack(container);
      this.syncFocus();
      return;
    }

    if (signals.prevTab) {
      this.switchModalTab(container, -1);
      this.syncFocus();
      return;
    }
    if (signals.nextTab) {
      this.switchModalTab(container, 1);
      this.syncFocus();
      return;
    }

    if (signals.confirm) {
      if (current instanceof HTMLSelectElement) {
        this.cycleSelect(current, 1);
      } else if (current instanceof HTMLInputElement && current.type === 'checkbox') {
        current.checked = !current.checked;
        current.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        this.lastFocusKey = this.getElementKey(current);
        current.click();
      }
      this.syncFocus();
      return;
    }

    if (signals.left || signals.right) {
      const dirSign: -1 | 1 = signals.left ? -1 : 1;
      if (current.hasAttribute('data-setting-choice') || current.hasAttribute('data-photo-choice') || current.hasAttribute('data-game-choice')) {
        this.lastFocusKey = this.getElementKey(current);
        current.dispatchEvent(new KeyboardEvent('keydown', { key: signals.left ? 'ArrowLeft' : 'ArrowRight', bubbles: true }));
        this.syncFocus();
        return;
      }
      if (current instanceof HTMLInputElement && (current.type === 'range' || current.type === 'number')) {
        this.adjustSlider(current, dirSign);
        this.syncFocus();
        return;
      }
    }

    const dir: 'up' | 'down' | 'left' | 'right' | null = signals.up
      ? 'up'
      : signals.down
        ? 'down'
        : signals.left
          ? 'left'
          : signals.right
            ? 'right'
            : null;
    if (dir) {
      const next = this.findNearestInDirection(current, list, dir);
      if (next) this.setFocus(next);
    }
  }

  public dispose(): void {
    window.removeEventListener('pointerdown', this.clearFocusRing);
  }
}
