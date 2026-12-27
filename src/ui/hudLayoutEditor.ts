import { clamp } from '../core/math';
import type { GtHudStyle, HudLayoutData, HudPreferences } from '../core/types';
import {
  applyHudItemPlacement,
  applyHudLayoutToRoot,
  canHideHudItem,
  clampCenterToViewport,
  cloneHudLayout,
  createEmptyHudLayout,
  getHudItemSpec,
  placementToNormalized,
  snapCenter,
  type HudPlatform,
} from './hudLayout';
import { hudIcon } from './hudWidgets';

export interface HudLayoutEditorOptions {
  root: HTMLElement;
  platform: HudPlatform;
  initialLayout: HudLayoutData;
  initialPrefs: HudPreferences;
  setEditing: (editing: boolean) => void;
  onStyleChange: (prefs: HudPreferences) => void;
  onSave: (layout: HudLayoutData, prefs: HudPreferences) => void;
  onCancel: (originalLayout: HudLayoutData, originalPrefs: HudPreferences) => void;
}

const GT_STYLES: ReadonlyArray<readonly [GtHudStyle, string]> = [
  ['broadcast', 'GT Broadcast'],
  ['minimal', 'Minimal'],
  ['classic', 'Classic'],
];

export function openHudLayoutEditor(options: HudLayoutEditorOptions): () => void {
  const { root, platform, setEditing, onStyleChange, onSave, onCancel } = options;
  const originalLayout = cloneHudLayout(options.initialLayout);
  const originalPrefs: HudPreferences = { ...options.initialPrefs };
  let draft = cloneHudLayout(options.initialLayout);
  let draftPrefs: HudPreferences = { ...options.initialPrefs };
  let selectedId: string | null = null;
  let closed = false;

  setEditing(true);
  root.classList.add('hud-layout-editing');
  if (platform === 'phone') root.classList.add('hud-layout-phone');

  const overlay = document.createElement('div');
  overlay.className = 'hud-editor-overlay';
  overlay.tabIndex = -1;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Customize HUD layout');

  const styles = GT_STYLES;
  const activeStyle = draftPrefs.gtStyle;

  overlay.innerHTML = `
    <div class="hud-guide-x" hidden></div>
    <div class="hud-guide-y" hidden></div>
    <div class="hud-editor-toolbar interactive" data-toolbar-pos="top">
      <div class="hud-ed-row hud-ed-head">
        <span class="hud-ed-badge">${hudIcon('layout')}<strong>${platform === 'phone' ? 'Phone HUD' : 'HUD Layout'}</strong></span>
        <span class="hud-ed-selected" id="hud-ed-name">Tap or drag any element</span>
        <div class="hud-ed-actions">
          <button type="button" class="hud-ed-btn" id="hud-ed-snap" aria-pressed="${draft.snap}" title="Snap to grid & center">${hudIcon('snap')}<span>Snap</span></button>
          <button type="button" class="hud-ed-btn" id="hud-ed-reset-all" title="Reset all positions">${hudIcon('reset')}<span>Reset all</span></button>
          <button type="button" class="hud-ed-btn" id="hud-ed-dock" title="Move toolbar">${hudIcon('right')}<span>Move bar</span></button>
        </div>
      </div>
      <div class="hud-ed-row hud-ed-controls">
        <div class="hud-ed-styles" role="group" aria-label="HUD style">
          ${styles.map(([id, label]) =>
            `<button type="button" class="hud-ed-chip" data-hud-style="${id}" aria-pressed="${id === activeStyle}">${label}</button>`).join('')}
        </div>
        <label class="hud-ed-scale" for="hud-ed-scale-input">
          <span>Scale</span>
          <input id="hud-ed-scale-input" type="range" min="0.6" max="1.5" step="0.05" value="1" disabled>
          <output id="hud-ed-scale-out">100%</output>
        </label>
        <button type="button" class="hud-ed-btn" id="hud-ed-vis" disabled>${hudIcon('eye')}<span>Show</span></button>
        <button type="button" class="hud-ed-btn" id="hud-ed-reset-one" disabled>${hudIcon('reset')}<span>Reset</span></button>
        <div class="hud-ed-commit">
          <button type="button" class="hud-ed-btn" id="hud-ed-cancel">Cancel</button>
          <button type="button" class="hud-ed-btn hud-ed-save" id="hud-ed-save">Save</button>
        </div>
      </div>
    </div>`;

  root.append(overlay);

  const guideX = overlay.querySelector<HTMLElement>('.hud-guide-x')!;
  const guideY = overlay.querySelector<HTMLElement>('.hud-guide-y')!;
  const toolbar = overlay.querySelector<HTMLElement>('.hud-editor-toolbar')!;
  const nameEl = overlay.querySelector<HTMLElement>('#hud-ed-name')!;
  const snapBtn = overlay.querySelector<HTMLButtonElement>('#hud-ed-snap')!;
  const scaleInput = overlay.querySelector<HTMLInputElement>('#hud-ed-scale-input')!;
  const scaleOut = overlay.querySelector<HTMLElement>('#hud-ed-scale-out')!;
  const visBtn = overlay.querySelector<HTMLButtonElement>('#hud-ed-vis')!;
  const resetOneBtn = overlay.querySelector<HTMLButtonElement>('#hud-ed-reset-one')!;

  const getMovableElements = () => Array.from(root.querySelectorAll<HTMLElement>('[data-hud-item]'))
    .filter(el => {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width > 4 && r.height > 4;
    });

  // Render crisp interactive drag handles directly above each visible HUD element.
  const handleMap = new Map<string, HTMLElement>();
  const handlesLayer = document.createElement('div');
  handlesLayer.className = 'hud-editor-handles';
  overlay.append(handlesLayer);

  function syncHandleRect(id: string, el: HTMLElement): void {
    let handle = handleMap.get(id);
    if (!handle) {
      handle = document.createElement('div');
      handle.className = 'hud-drag-handle interactive';
      handle.dataset.handleFor = id;
      handle.setAttribute('role', 'button');
      handle.tabIndex = 0;
      const spec = getHudItemSpec(id);
      handle.setAttribute('aria-label', `Move ${spec.label}`);
      const tag = document.createElement('span');
      tag.className = 'hud-drag-tag';
      tag.textContent = spec.label;
      handle.append(tag);
      handlesLayer.append(handle);
      handleMap.set(id, handle);
    }
    const r = el.getBoundingClientRect();
    handle.style.left = `${r.left}px`;
    handle.style.top = `${r.top}px`;
    handle.style.width = `${Math.max(24, r.width)}px`;
    handle.style.height = `${Math.max(24, r.height)}px`;
    handle.classList.toggle('is-selected', selectedId === id);
    handle.classList.toggle('is-hidden', Boolean(draft.items[id]?.hidden && canHideHudItem(id)));
  }

  function rebuildHandles(): void {
    applyHudLayoutToRoot(root, draft, true);
    const activeIds = new Set<string>();
    const items = getMovableElements();
    for (const el of items) {
      const id = el.dataset.hudItem;
      if (!id) continue;
      // Avoid duplicate handles if the same item id appears twice (e.g. alerts).
      if (activeIds.has(id)) continue;
      activeIds.add(id);
      syncHandleRect(id, el);
    }
    for (const [id, handle] of handleMap) {
      if (!activeIds.has(id)) {
        handle.remove();
        handleMap.delete(id);
      }
    }
    syncSelectionUi();
  }

  function syncSelectionUi(): void {
    for (const [id, handle] of handleMap) {
      handle.classList.toggle('is-selected', id === selectedId);
    }
    if (!selectedId) {
      nameEl.textContent = 'Tap or drag any element';
      scaleInput.disabled = true;
      scaleInput.value = '1';
      scaleOut.textContent = '100%';
      visBtn.disabled = true;
      resetOneBtn.disabled = true;
      return;
    }
    const spec = getHudItemSpec(selectedId);
    const placement = draft.items[selectedId];
    const scale = placement?.scale ?? 1;
    nameEl.textContent = spec.label;
    scaleInput.disabled = false;
    scaleInput.value = String(scale);
    scaleOut.textContent = `${Math.round(scale * 100)}%`;
    resetOneBtn.disabled = !placement;

    const allowHide = canHideHudItem(selectedId);
    visBtn.disabled = !allowHide;
    const isHidden = Boolean(placement?.hidden && allowHide);
    visBtn.innerHTML = `${hudIcon(isHidden ? 'eye' : 'eyeOff')}<span>${isHidden ? 'Show' : 'Hide'}</span>`;
  }

  function targetsFor(id: string): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>(`[data-hud-item="${id}"]`));
  }

  function ensurePlacement(id: string): { nx: number; ny: number; scale?: number; hidden?: boolean } {
    if (draft.items[id]) return draft.items[id];
    const el = targetsFor(id)[0];
    const r = el ? el.getBoundingClientRect() : { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 40, height: 40 };
    const norm = placementToNormalized(r.left + r.width / 2, r.top + r.height / 2, window.innerWidth, window.innerHeight);
    draft.items[id] = { nx: norm.nx, ny: norm.ny };
    return draft.items[id];
  }

  function moveElementByCenter(id: string, cx: number, cy: number): void {
    const els = targetsFor(id);
    const el = els[0];
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const snapped = snapCenter(cx, cy, vw, vh, draft.snap, 10);
    const clamped = clampCenterToViewport(snapped.x, snapped.y, r.width / 2, r.height / 2, vw, vh);
    const norm = placementToNormalized(clamped.x, clamped.y, vw, vh);
    const prev = draft.items[id];
    draft.items[id] = {
      ...prev,
      nx: norm.nx,
      ny: norm.ny,
    };
    for (const node of els) {
      applyHudItemPlacement(node, draft.items[id], true, vw, vh);
    }
    syncHandleRect(id, el);
    guideX.hidden = snapped.guideX === undefined;
    if (snapped.guideX !== undefined) guideX.style.left = `${snapped.guideX}px`;
    guideY.hidden = snapped.guideY === undefined;
    if (snapped.guideY !== undefined) guideY.style.top = `${snapped.guideY}px`;
  }

  function hideGuides(): void {
    guideX.hidden = true;
    guideY.hidden = true;
  }

  let drag: { id: string; pointerId: number; offsetX: number; offsetY: number } | null = null;

  handlesLayer.addEventListener('pointerdown', event => {
    const handle = (event.target as Element).closest<HTMLElement>('.hud-drag-handle');
    if (!handle || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const id = handle.dataset.handleFor!;
    selectedId = id;
    const el = targetsFor(id)[0];
    if (!el) return;
    const r = el.getBoundingClientRect();
    drag = {
      id,
      pointerId: event.pointerId,
      offsetX: event.clientX - (r.left + r.width / 2),
      offsetY: event.clientY - (r.top + r.height / 2),
    };
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('is-dragging');
    syncSelectionUi();
  });

  handlesLayer.addEventListener('pointermove', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    moveElementByCenter(drag.id, event.clientX - drag.offsetX, event.clientY - drag.offsetY);
  });

  const endDrag = (event: PointerEvent) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    handleMap.get(drag.id)?.classList.remove('is-dragging');
    drag = null;
    hideGuides();
    syncSelectionUi();
  };
  handlesLayer.addEventListener('pointerup', endDrag);
  handlesLayer.addEventListener('pointercancel', endDrag);
  handlesLayer.addEventListener('lostpointercapture', endDrag);

  overlay.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
      return;
    }
    if (!selectedId) return;
    const step = event.shiftKey ? 10 : 2;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;
    if (dx !== 0 || dy !== 0) {
      event.preventDefault();
      const el = targetsFor(selectedId)[0];
      if (!el) return;
      const r = el.getBoundingClientRect();
      const prevSnap = draft.snap;
      draft.snap = false;
      moveElementByCenter(selectedId, r.left + r.width / 2 + dx, r.top + r.height / 2 + dy);
      draft.snap = prevSnap;
      hideGuides();
      syncSelectionUi();
    }
  });

  scaleInput.addEventListener('input', () => {
    if (!selectedId) return;
    const scale = clamp(scaleInput.valueAsNumber, 0.6, 1.5);
    const p = ensurePlacement(selectedId);
    p.scale = Math.round(scale * 20) / 20;
    scaleOut.textContent = `${Math.round(p.scale * 100)}%`;
    for (const el of targetsFor(selectedId)) {
      applyHudItemPlacement(el, p, true);
    }
    const primary = targetsFor(selectedId)[0];
    if (primary) syncHandleRect(selectedId, primary);
  });

  toolbar.addEventListener('click', event => {
    const btn = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!btn) return;
    const style = btn.dataset.hudStyle;
    if (style) {
      draftPrefs.gtStyle = style as GtHudStyle;
      for (const chip of toolbar.querySelectorAll<HTMLButtonElement>('[data-hud-style]')) {
        chip.setAttribute('aria-pressed', String(chip.dataset.hudStyle === style));
      }
      onStyleChange({ ...draftPrefs });
      requestAnimationFrame(() => rebuildHandles());
      return;
    }
    switch (btn.id) {
      case 'hud-ed-snap':
        draft.snap = !draft.snap;
        snapBtn.setAttribute('aria-pressed', String(draft.snap));
        break;
      case 'hud-ed-dock':
        toolbar.dataset.toolbarPos = toolbar.dataset.toolbarPos === 'top' ? 'bottom' : 'top';
        break;
      case 'hud-ed-vis': {
        if (!selectedId || !canHideHudItem(selectedId)) break;
        const p = ensurePlacement(selectedId);
        p.hidden = !p.hidden;
        for (const el of targetsFor(selectedId)) {
          applyHudItemPlacement(el, p, true);
        }
        handleMap.get(selectedId)?.classList.toggle('is-hidden', Boolean(p.hidden));
        syncSelectionUi();
        break;
      }
      case 'hud-ed-reset-one': {
        if (!selectedId) break;
        delete draft.items[selectedId];
        for (const el of targetsFor(selectedId)) {
          applyHudItemPlacement(el, undefined, true);
        }
        requestAnimationFrame(() => rebuildHandles());
        break;
      }
      case 'hud-ed-reset-all': {
        draft = createEmptyHudLayout();
        draft.snap = snapBtn.getAttribute('aria-pressed') === 'true';
        selectedId = null;
        requestAnimationFrame(() => rebuildHandles());
        break;
      }
      case 'hud-ed-cancel':
        finish(false);
        break;
      case 'hud-ed-save':
        finish(true);
        break;
    }
  });

  const onResize = () => rebuildHandles();
  window.addEventListener('resize', onResize);

  function finish(save: boolean): void {
    if (closed) return;
    closed = true;
    window.removeEventListener('resize', onResize);
    overlay.remove();
    root.classList.remove('hud-layout-editing', 'hud-layout-phone');
    setEditing(false);
    if (save) {
      onSave(cloneHudLayout(draft), { ...draftPrefs });
    } else {
      onCancel(cloneHudLayout(originalLayout), { ...originalPrefs });
    }
  }

  requestAnimationFrame(() => {
    rebuildHandles();
    overlay.focus({ preventScroll: true });
  });

  return () => finish(false);
}
