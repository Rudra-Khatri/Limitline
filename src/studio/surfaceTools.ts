import { KERB_PAINT, lapFraction, type StudioKerb } from '../track/kerbs';
import type { TrackSpline } from '../track/trackSpline';
import type { GrassBrush, GrassPaint } from './grassBrush';

export function kerbStation(track: TrackSpline, kerb: StudioKerb, progress: number) {
  const sample = track.getInterpolatedAtS((kerb.start + kerb.span * progress) * track.totalLength);
  const offset = (kerb.side === 'left' ? -1 : 1) * (sample.sample.halfWidth + kerb.width * 0.5);
  return { x: sample.pos.x + sample.right.x * offset, y: sample.pos.y, z: sample.pos.z + sample.right.z * offset };
}

export function kerbAt(track: TrackSpline, kerbs: StudioKerb[], x: number, z: number, tolerance: number): StudioKerb | undefined {
  const sample = track.queryGround(x, z);
  const progress = sample.trackS / track.totalLength;
  const side = sample.trackOffset < 0 ? 'left' : 'right';
  const edge = Math.abs(sample.trackOffset) - sample.trackHalfWidth;
  return [...kerbs].reverse().find(kerb => kerb.side === side && edge >= -tolerance &&
    edge <= kerb.width + tolerance && lapFraction(progress - kerb.start) < kerb.span);
}

export function renderKerbList(kerbs: StudioKerb[], length: number, selected?: string): string {
  return `<button class="studio-import" data-tool="kerb">＋ Draw kerb</button>
    <div class="studio-list-heading"><span>Kerb sections</span><span>${kerbs.length}</span></div>
    <div class="studio-list">${kerbs.map((kerb, index) => `<button data-kerb="${kerb.id}" aria-pressed="${selected === kerb.id}">
      <i class="studio-asset-icon" style="--asset-color:${'#' + KERB_PAINT[kerb.paint].toString(16).padStart(6, '0')}"></i>
      <span>${kerb.side === 'left' ? 'Left' : 'Right'} kerb ${index + 1}</span><small>${Math.round(kerb.span * length)} m</small>
    </button>`).join('')}</div>
    <div class="studio-inspector-actions">
      <button data-action="auto-kerbs">Regenerate automatic kerbs</button>
      <button data-action="clear-kerbs">Clear all kerbs</button>
    </div>`;
}

export function renderKerbInspector(kerb: StudioKerb | undefined, length: number): string {
  if (!kerb) return `<div class="studio-panel-label">Inspector</div><h2>Kerbs</h2>
    <p class="studio-empty">Drag along a road edge in Map, or click the start and end in 3D. Select a kerb to move or resize it.</p>`;
  const number = (key: string, label: string, value: number, min: number, max: number, step: number) =>
    `<label class="studio-field"><span>${label}</span><input data-kerb-field="${key}" type="number" value="${+value.toFixed(2)}" min="${min}" max="${max}" step="${step}"></label>`;
  return `<div class="studio-panel-label">Inspector</div><h2>Kerb section</h2>
    <div class="studio-group-title">Placement</div>
    <div class="studio-anchor-actions">
      <button data-action="pick-kerb-move">Pick new position</button>
      <button data-action="pick-kerb-start">Pick start</button>
      <button data-action="pick-kerb-end">Pick end</button>
    </div>
    <div class="studio-fields">
      ${number('start', 'Start distance (m)', lapFraction(kerb.start) * length, 0, Math.max(0, Math.floor(length)), 0.5)}
      ${number('span', 'Length (m)', kerb.span * length, 2, Math.max(2, Math.floor(length * 0.95)), 0.5)}
      ${number('width', 'Width (m)', kerb.width, 0.35, 3.5, 0.05)}
      <label class="studio-field"><span>Road side</span><select data-kerb-field="side">
        <option value="left" ${kerb.side === 'left' ? 'selected' : ''}>Left</option>
        <option value="right" ${kerb.side === 'right' ? 'selected' : ''}>Right</option>
      </select></label>
    </div>
    <div class="studio-group-title">Surface</div>
    <div class="studio-fields">
      <label class="studio-field"><span>Profile</span><select data-kerb-field="profile">
        <option value="flat" ${kerb.profile === 'flat' ? 'selected' : ''}>Flat painted</option>
        <option value="bevel" ${kerb.profile === 'bevel' ? 'selected' : ''}>Bevelled</option>
        <option value="raised" ${kerb.profile === 'raised' ? 'selected' : ''}>Raised</option>
      </select></label>
      <label class="studio-field"><span>Paint</span><select data-kerb-field="paint">
        ${Object.keys(KERB_PAINT).map(paint => `<option value="${paint}" ${kerb.paint === paint ? 'selected' : ''}>${paint[0].toUpperCase() + paint.slice(1)}${paint !== 'white' ? ' / white' : ''}</option>`).join('')}
      </select></label>
      ${number('stripe', 'Stripe length (m)', kerb.stripe, 0.65, 8, 0.1)}
    </div>
    <div class="studio-inspector-actions">
      <button data-action="clone-kerb">Duplicate kerb</button>
      <button data-action="delete" class="studio-danger">Remove kerb</button>
    </div>`;
}

export function renderGrassInspector(brush: GrassBrush, paint?: GrassPaint): string {
  const range = (key: 'radius' | 'strength' | 'height' | 'density', label: string, min: number, max: number, step: number) => {
    const unit = key === 'height' || key === 'radius' ? ' m' : '%';
    const scale = unit === '%' ? 100 : 1;
    return `<label class="studio-range"><span>${label}</span><output>${Math.round(brush[key] * scale * 100) / 100}${unit}</output>
      <input type="range" aria-label="${label}" data-brush="${key}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${brush[key] * scale}"></label>`;
  };
  return `<div class="studio-panel-label">Inspector</div><h2>Grass brush</h2>
    <div class="studio-anchor-actions">
      <button data-action="grass-paint" aria-pressed="${brush.mode === 'paint'}">Paint</button>
      <button data-action="grass-erase" aria-pressed="${brush.mode === 'erase'}">Erase</button>
    </div>
    <div class="studio-group-title">Brush</div>
    ${range('radius', 'Radius', 2, 65, 1)}
    ${range('strength', 'Strength', 5, 100, 5)}
    ${range('density', 'Density', 5, 100, 5)}
    ${range('height', 'Blade height', 0.06, 0.65, 0.01)}
    <div class="studio-anchor-actions">
      <button data-action="grass-short">Mown verge</button><button data-action="grass-tall">Meadow</button>
    </div>
    <button class="studio-import" data-action="frame-brush">Inspect in 3D</button>
    <div class="studio-group-title">Coverage</div>
    <label class="studio-field studio-check"><input type="checkbox" id="studio-auto-grass" ${paint?.automatic !== false ? 'checked' : ''}><span>Automatic coverage</span></label>
    <div class="studio-inspector-actions"><button data-action="clear-grass">Clear painted areas</button>
      <button data-action="remove-grass" class="studio-danger">Remove all grass</button></div>`;
}
