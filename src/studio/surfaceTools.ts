import { KERB_PAINT, kerbWidthAt, lapFraction, type StudioKerb } from '../track/kerbs';
import { LINE_COLORS, type StudioLine } from '../track/trackLines';
import type { TrackSpline } from '../track/trackSpline';
import type { GrassBrush, GrassPaint } from './grassBrush';

export function kerbStation(track: TrackSpline, kerb: StudioKerb, progress: number) {
  const sample = track.getInterpolatedAtS((kerb.start + kerb.span * progress) * track.totalLength);
  const w = kerbWidthAt(kerb, progress);
  const offset = (kerb.side === 'left' ? -1 : 1) * (sample.sample.halfWidth + (kerb.offset ?? 0) + w * 0.5);
  return { x: sample.pos.x + sample.right.x * offset, y: sample.pos.y, z: sample.pos.z + sample.right.z * offset };
}

export function kerbAt(track: TrackSpline, kerbs: StudioKerb[], x: number, z: number, tolerance: number): StudioKerb | undefined {
  const sample = track.queryGround(x, z);
  const progress = sample.trackS / track.totalLength;
  const side = sample.trackOffset < 0 ? 'left' : 'right';
  const edge = Math.abs(sample.trackOffset) - sample.trackHalfWidth;
  return [...kerbs].reverse().find(kerb => {
    const along = lapFraction(progress - kerb.start);
    if (kerb.side !== side || along >= kerb.span) return false;
    const shift = kerb.offset ?? 0;
    const localW = kerbWidthAt(kerb, along / Math.max(1e-5, kerb.span));
    return edge >= shift - tolerance && edge <= shift + localW + tolerance;
  });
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
      ${number('width', 'Peak width (m)', kerb.width, 0.25, 3.5, 0.05)}
      <label class="studio-field"><span>Road side</span><select data-kerb-field="side">
        <option value="left" ${kerb.side === 'left' ? 'selected' : ''}>Left</option>
        <option value="right" ${kerb.side === 'right' ? 'selected' : ''}>Right</option>
      </select></label>
    </div>
    <div class="studio-group-title">Shape presets</div>
    <div class="studio-anchor-actions">
      <button data-kerb-preset="uniform">Flat edge</button>
      <button data-kerb-preset="arch">Apex arch</button>
      <button data-kerb-preset="taper-in">Taper in</button>
      <button data-kerb-preset="taper-out">Taper out</button>
      <button data-kerb-preset="sausage">Sausage</button>
    </div>
    <div class="studio-fields">
      <label class="studio-field"><span>Plan shape</span><select data-kerb-field="shape">
        <option value="uniform" ${(kerb.shape ?? 'uniform') === 'uniform' ? 'selected' : ''}>Uniform width</option>
        <option value="arch" ${kerb.shape === 'arch' ? 'selected' : ''}>Apex arch (bulge)</option>
        <option value="taper" ${kerb.shape === 'taper' ? 'selected' : ''}>Tapered wedge</option>
      </select></label>
      ${number('offset', 'Edge offset (m)', kerb.offset ?? 0, -1.5, 2.5, 0.05)}
      ${(kerb.shape ?? 'uniform') !== 'uniform' ? number('startWidth', 'Start width (m)', kerb.startWidth ?? kerb.width * 0.45, 0.15, 3.5, 0.05) : ''}
      ${(kerb.shape ?? 'uniform') !== 'uniform' ? number('endWidth', 'End width (m)', kerb.endWidth ?? kerb.width * 0.45, 0.15, 3.5, 0.05) : ''}
      ${number('gravelWidth', 'Gravel strip (m)', kerb.gravelWidth ?? 0, 0, 20, 0.1)}
      ${number('heightScale', 'Height ×', kerb.heightScale ?? 1, 0.2, 2.5, 0.1)}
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

export function renderLineList(lines: StudioLine[], selected?: string): string {
  return `<button class="studio-import" data-tool="line">＋ Draw paint line</button>
    <div class="studio-anchor-actions">
      <button data-line-preset="solid">Solid</button>
      <button data-line-preset="blend">Blend</button>
      <button data-line-preset="dashed">Dash</button>
      <button data-line-preset="chevron">Hatch</button>
    </div>
    <div class="studio-list-heading"><span>Painted lines</span><span>${lines.length}</span></div>
    <div class="studio-list">${lines.map((line, index) => `<button data-line="${line.id.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;')}" aria-pressed="${selected === line.id}">
      <i class="studio-asset-icon" style="--asset-color:${'#' + LINE_COLORS[line.color].toString(16).padStart(6, '0')}"></i>
      <span>${line.kind[0].toUpperCase() + line.kind.slice(1)} line ${index + 1}</span><small>${line.points.length} pts</small>
    </button>`).join('')}</div>
    ${lines.length ? '<div class="studio-inspector-actions"><button data-action="clear-lines">Clear all lines</button></div>' :
      '<p class="studio-empty">Click to place snapped points along the road edge, pit lane, or any runoff triangle. Lines auto-curve along the track.</p>'}`;
}

export function renderLineInspector(line: StudioLine | undefined, index = 0, drawing = false): string {
  if (!line) return `<div class="studio-panel-label">Inspector</div><h2>Paint lines</h2>
    <p class="studio-empty">Choose Draw paint line, then click snapped points on the map or 3D scene. Press Enter or click Finish line to complete.</p>`;
  const num = (key: string, label: string, value: number, min: number, max: number, step: number) =>
    `<label class="studio-field"><span>${label}</span><input data-line-field="${key}" type="number" value="${+value.toFixed(2)}" min="${min}" max="${max}" step="${step}"></label>`;
  const point = line.points[index] ?? line.points[0];
  const minimum = line.kind === 'chevron' ? 3 : 2;
  const next = index + 1 < line.points.length || line.closed;
  return `<div class="studio-panel-label">Inspector</div><h2>${line.kind === 'chevron' ? 'Chevron hatch' : 'Paint line'}</h2>
    ${drawing ? `<p class="studio-empty">${line.points.length} points · Click to add. Hold Shift for free placement.</p>
    <div class="studio-inspector-actions"><button data-action="finish-line" ${line.points.length < minimum ? 'disabled' : ''}>Finish · Enter</button>
    <button data-action="undo-vertex">Undo point</button><button data-action="cancel-line">Cancel · Esc</button></div>` :
    `<div class="studio-group-title">Control points</div>
    <label class="studio-field"><span>Point</span><select id="studio-line-index">
    ${line.points.map((_,i) => `<option value="${i}" ${i === index ? 'selected' : ''}>${i+1} of ${line.points.length}</option>`).join('')}</select></label>
    <div class="studio-fields">${num('x','X (m)',point.x,-4000,4000,0.01)}${num('z','Z (m)',point.z,-4000,4000,0.01)}</div>
    <div class="studio-inspector-actions">
      <button data-action="insert-vertex" ${!next || line.points.length>=512 ? 'disabled' : ''}>Insert after</button>
      <button data-action="remove-vertex" ${line.points.length<=minimum ? 'disabled' : ''}>Delete point</button>
      <button data-action="extend-line" ${line.points.length>=512 ? 'disabled' : ''}>Extend end</button>
    </div>
    <p class="studio-empty">Drag a point on the map or use the 3D handles. Hold Shift to bypass snapping.</p>`}
    <div class="studio-group-title">Style</div>
    <div class="studio-fields">
      <label class="studio-field"><span>Kind</span><select data-line-field="kind">
        <option value="solid" ${line.kind === 'solid' ? 'selected' : ''}>Solid line</option>
        <option value="blend" ${line.kind === 'blend' ? 'selected' : ''}>Pit blend line</option>
        <option value="dashed" ${line.kind === 'dashed' ? 'selected' : ''}>Dashed line</option>
        <option value="double" ${line.kind === 'double' ? 'selected' : ''}>Double line</option>
        <option value="chevron" ${line.kind === 'chevron' ? 'selected' : ''}>Chevron hatch area</option>
      </select></label>
      <label class="studio-field"><span>Color</span><select data-line-field="color">
        ${Object.keys(LINE_COLORS).map(c => `<option value="${c}" ${line.color === c ? 'selected' : ''}>${c[0].toUpperCase() + c.slice(1)}</option>`).join('')}
      </select></label>
      ${num('width', line.kind === 'chevron' ? 'Stripe width (m)' : 'Width (m)', line.width, 0.08, 1.2, 0.02)}
      ${line.kind === 'dashed' || line.kind === 'chevron' ? num('dash', line.kind === 'chevron' ? 'Spacing (m)' : 'Dash length (m)', line.dash ?? (line.kind === 'chevron' ? 1.5 : 3.0), 0.4, 20, 0.1) : ''}
    </div>
    <label class="studio-field studio-check"><input type="checkbox" data-line-field="followTrack" ${line.followTrack !== false ? 'checked' : ''}><span>Auto-follow track curve</span></label>
    <div class="studio-inspector-actions">
      ${line.kind !== 'chevron' && line.points.length >= 3 ? `<label class="studio-field studio-check"><input type="checkbox" data-line-field="closed" ${line.closed ? 'checked' : ''}>Closed loop</label>` : ''}
      ${drawing ? '' : '<button data-action="delete" class="studio-danger">Remove line</button>'}
    </div>`;
}
