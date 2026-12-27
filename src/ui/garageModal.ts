import type { TyreCompoundId, VehicleSetup } from '../core/types';
import {
  SETUP_PARAMETER_INFO,
  TYRE_COMPOUNDS,
} from '../physics/vehicleConfig';
import type { Simulator } from '../sim/simulator';

export function openGarageModal(
  root: HTMLElement,
  sim: Simulator,
  onClose: () => void
): void {
  let draft: VehicleSetup = { ...sim.activeSetup };
  let activeCategory: 'Aero' | 'Suspension' | 'Geometry' | 'Brakes & Diff' | 'Powertrain' = 'Aero';

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop garage-screen';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'garage-title');
  backdrop.tabIndex = -1;
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const siblings = Array.from(root.children).filter((item): item is HTMLElement =>
    item instanceof HTMLElement && !item.inert && !item.classList.contains('menu-loading'));
  for (const item of siblings) item.inert = true;
  root.appendChild(backdrop);
  let savedNotice = false;

  const close = () => {
    backdrop.remove();
    for (const item of siblings) item.inert = false;
    onClose();
    const focus = previousFocus?.isConnected ? previousFocus
      : previousFocus?.id ? document.getElementById(previousFocus.id) : null;
    focus?.focus({ preventScroll: true });
  };

  backdrop.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });

  const render = () => {
    const categories = ['Aero', 'Suspension', 'Geometry', 'Brakes & Diff', 'Powertrain'] as const;
    const params = SETUP_PARAMETER_INFO.filter((parameter) => parameter.category === activeCategory);
    const allPresets = [sim.event.defaultSetup, ...sim.savedSetups];

    backdrop.innerHTML = `
      <div class="modal-panel">
        <div class="modal-header">
          <div>
            <div style="font-size:10px;color:#e10600;letter-spacing:0.2em;">GARAGE · RACE ENGINEERING</div>
            <div id="garage-title" class="modal-title">${sim.event.car.name.toUpperCase()} SETUP</div>
          </div>
          <div class="garage-header-actions">
            <select id="setup-preset-select">
              <option value="">Load Preset / Saved Setup...</option>
              ${allPresets.map((p, i) => `<option value="${i}">${p.name}</option>`).join('')}
            </select>
            <button id="garage-close-x" class="btn">Close</button>
          </div>
        </div>

        <div class="modal-body">
          <div class="garage-basics">
            <div class="param-card">
              <div class="param-label">Setup Name</div>
              <input id="setup-name-input" type="text" value="${draft.name}" />
            </div>
            <div class="param-card">
              <div class="param-label">Tyre Compound</div>
              <select id="setup-compound">
                ${(Object.keys(TYRE_COMPOUNDS) as TyreCompoundId[])
                  .map(
                    (id) =>
                      `<option value="${id}" ${draft.tyreCompound === id ? 'selected' : ''}>${TYRE_COMPOUNDS[id].name}</option>`
                  )
                  .join('')}
              </select>
            </div>
          </div>

          <div class="tab-row">
            ${categories
              .map(
                (c) =>
                  `<button class="tab-btn ${c === activeCategory ? 'active' : ''}" data-cat="${c}">${c}</button>`
              )
              .join('')}
          </div>

          <div class="grid-2">
            ${params
              .map((p) => {
                const val = Number(draft[p.key]);
                return `
                  <div class="param-card">
                    <div class="param-head">
                      <span class="param-label">${p.label}</span>
                      <span class="param-val" id="val-${p.key}">${val} ${p.unit}</span>
                    </div>
                    <input type="range" data-key="${p.key}" min="${p.min}" max="${p.max}" step="${p.step}" value="${val}" />
                    <div class="param-desc">${p.description}</div>
                  </div>`;
              })
              .join('')}
          </div>
        </div>

        <div class="modal-footer">
          <button id="setup-reset" class="btn">Reset Default</button>
          <button id="setup-save" class="btn">Save Preset</button>
          <button id="setup-apply" class="btn crimson">Apply Setup</button>
        </div>
      </div>
    `;

    backdrop.querySelector('#garage-close-x')?.addEventListener('click', close);

    backdrop.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeCategory = btn.getAttribute('data-cat') as typeof activeCategory;
        render();
      });
    });

    backdrop.querySelector('#setup-preset-select')?.addEventListener('change', (e) => {
      const idx = Number((e.target as HTMLSelectElement).value);
      if (!Number.isNaN(idx) && allPresets[idx]) {
        draft = { ...allPresets[idx] };
        render();
      }
    });

    backdrop.querySelector('#setup-name-input')?.addEventListener('input', (e) => {
      draft.name = (e.target as HTMLInputElement).value;
    });

    backdrop.querySelector('#setup-compound')?.addEventListener('change', (e) => {
      draft.tyreCompound = (e.target as HTMLSelectElement).value as TyreCompoundId;
    });

    backdrop.querySelectorAll('input[type="range"]').forEach((slider) => {
      slider.addEventListener('input', (e) => {
        const inp = e.target as HTMLInputElement;
        const key = inp.getAttribute('data-key') as keyof VehicleSetup;
        const num = Number(inp.value);
        (draft[key] as number) = num;
        const info = SETUP_PARAMETER_INFO.find((i) => i.key === key);
        const span = backdrop.querySelector(`#val-${key}`);
        if (span && info) span.textContent = `${num} ${info.unit}`;
      });
    });

    backdrop.querySelector('#setup-reset')?.addEventListener('click', () => {
      draft = { ...sim.event.defaultSetup };
      render();
    });

    backdrop.querySelector('#setup-save')?.addEventListener('click', () => {
      sim.saveSetupPreset(draft);
      savedNotice = true;
      render();
    });
    if (savedNotice) {
      const saveBtn = backdrop.querySelector('#setup-save');
      if (saveBtn) saveBtn.textContent = 'Preset Saved';
      savedNotice = false;
    }

    backdrop.querySelector('#setup-apply')?.addEventListener('click', () => {
      sim.applyVehicleSetup(draft, true);
      close();
    });
  };

  render();
  backdrop.focus({ preventScroll: true });
}
