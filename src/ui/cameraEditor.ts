import { clamp } from '../core/math';
import { adjustments, isDrivingView, type AdjustableView, type Axis } from '../graphics/cameraProfiles';
import { getCameraLabel, type CameraSystem } from '../graphics/cameraSystem';
import type { Simulator } from '../sim/simulator';
import { controlIcon } from './components/controlIcon';

export function openCameraEditor(root: HTMLElement, sim: Simulator, preview: CameraSystem, onClose: () => void): () => void {
  const views: AdjustableView[] = preview.order.filter(isDrivingView);
  let view: AdjustableView = isDrivingView(preview.mode) ? preview.mode : 'chase';
  const overlay = document.createElement('div');
  overlay.className = 'modal-backdrop camera-editor';
  overlay.tabIndex = -1;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Adjust camera');
  overlay.innerHTML = `
    <div class="cam-surface"></div>
    <section class="cam-panel">
      <header>
        ${controlIcon('camera')}<h2>Adjust view</h2>
        <button id="cam-toggle" aria-expanded="true">Hide</button>
      </header>
      <div class="cam-picker">
        <button data-game-step id="cam-prev" aria-label="Previous view">${controlIcon('left')}</button>
        <button id="cam-view" data-game-choice aria-live="polite"></button>
        <button data-game-step id="cam-next" aria-label="Next view">${controlIcon('right')}</button>
      </div>
      <div class="cam-axes"></div>
      <footer>
        <button data-game-back>Cancel</button>
        <button id="cam-reset">Reset view</button>
        <button id="cam-apply">Apply</button>
      </footer>
    </section>
    <span class="cam-hint">${controlIcon('center')} Drag to aim</span>`;
  root.append(overlay);
  root.classList.add('camera-editing');
  const picker = overlay.querySelector<HTMLButtonElement>('#cam-view')!;
  const axes = overlay.querySelector<HTMLElement>('.cam-axes')!;
  const surface = overlay.querySelector<HTMLElement>('.cam-surface')!;
  const toggle = overlay.querySelector<HTMLButtonElement>('#cam-toggle')!;
  const close = (apply = false) => {
    if (!overlay.isConnected) return;
    sim.endCameraPreview(apply);
    overlay.remove();
    root.classList.remove('camera-editing');
    onClose();
  };
  function updateRow(input: HTMLInputElement) {
    const key = input.dataset.axis as Axis;
    const unit = key === 'pitch' || key === 'yaw' || key === 'fov' ? '°' : ' cm';
    const value = input.valueAsNumber;
    const label = (value > 0 ? '+' : '') + value + unit;
    input.setAttribute('aria-valuetext', label);
    input.parentElement!.querySelector('output')!.textContent = label;
    input.style.setProperty('--fill', (value - Number(input.min)) * 100 / (Number(input.max) - Number(input.min)) + '%');
  }
  function change(input: HTMLInputElement) {
    const trim = preview.profiles[view] ??= { ...preview.defaultOffsets(view) };
    trim[input.dataset.axis as Axis] = input.valueAsNumber;
    updateRow(input);
    sim.refreshCameraPreview(preview.mode);
  }
  function showView(direction: number) {
    view = views[(views.indexOf(view) + direction + views.length) % views.length];
    picker.textContent = getCameraLabel(view);
    const trim = preview.profiles[view] ?? preview.defaultOffsets(view);
    axes.innerHTML = adjustments(view).map(([key, label, min, max, step]) => `
      <div class="cam-row">
        <label for="cam-${key}">${label}</label>
        <button data-game-step="-1" aria-label="Decrease ${label}">${controlIcon('minus')}</button>
        <input id="cam-${key}" type="range" data-axis="${key}" data-fine-step min="${min}" max="${max}" step="${step}" value="${trim[key]}">
        <button data-game-step="1" aria-label="Increase ${label}">${controlIcon('plus')}</button>
        <output for="cam-${key}"></output>
      </div>`).join('');
    axes.querySelectorAll('input').forEach(updateRow);
    sim.refreshCameraPreview(view);
  }
  axes.oninput = event => change(event.target as HTMLInputElement);
  axes.onclick = event => {
    const button = (event.target as Element).closest('button');
    if (!button) return;
    const input = button.parentElement!.querySelector('input')!;
    input.stepUp(Number(button.dataset.gameStep));
    change(input);
  };
  overlay.querySelector<HTMLButtonElement>('#cam-prev')!.onclick = () => showView(-1);
  overlay.querySelector<HTMLButtonElement>('#cam-next')!.onclick = picker.onclick = () => showView(1);
  overlay.querySelector<HTMLButtonElement>('#cam-reset')!.onclick = () => {
    delete preview.profiles[view];
    showView(0);
  };
  overlay.querySelector<HTMLButtonElement>('#cam-apply')!.onclick = () => close(true);
  overlay.querySelector<HTMLButtonElement>('[data-game-back]')!.onclick = () => close();
  toggle.onclick = () => {
    const compact = overlay.classList.toggle('cam-hidden');
    toggle.setAttribute('aria-expanded', String(!compact));
    toggle.textContent = compact ? 'Adjust view' : 'Hide';
    toggle.focus({ preventScroll: true });
  };
  overlay.addEventListener('pointerdown', event => {
    if (!(event.target as Element).closest('input,button,label')) {
      event.preventDefault();
      overlay.focus({ preventScroll: true });
    }
  });
  overlay.onkeydown = event => {
    event.stopPropagation();
    if (event.key === 'Tab') {
      const items = Array.from(overlay.querySelectorAll<HTMLElement>('button,input')).filter(el => el.getClientRects().length);
      const next = items.indexOf(document.activeElement as HTMLElement) + (event.shiftKey ? -1 : 1);
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (!event.repeat) close();
    } else if (event.target === picker && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      showView(event.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  let drag: { id: number; x: number; y: number; pitch: number; yaw: number; view: AdjustableView } | undefined;
  surface.onpointerdown = event => {
    if (event.button !== 0 || drag) return;
    const { pitch, yaw } = preview.profiles[view] ?? preview.defaultOffsets(view);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, pitch, yaw, view };
    surface.setPointerCapture(event.pointerId);
  };
  surface.onlostpointercapture = () => { drag = undefined; };
  surface.onpointermove = event => {
    if (!drag || drag.id !== event.pointerId || drag.view !== view) return;
    const sensitivity = (event.shiftKey ? 12 : 50) / Math.max(300, surface.clientHeight);
    const aim = (key: Axis, value: number) => {
      const input = axes.querySelector<HTMLInputElement>('#cam-' + key)!;
      input.value = clamp(value, Number(input.min), Number(input.max)).toFixed(1);
      change(input);
    };
    aim('yaw', drag.yaw + (event.clientX - drag.x) * sensitivity);
    aim('pitch', drag.pitch - (event.clientY - drag.y) * sensitivity);
  };
  showView(0);
  picker.focus({ preventScroll: true });
  return () => close();
}
