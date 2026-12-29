import type { Vec3 } from '../core/types';
import type { TrackSpline } from '../track/trackSpline';
import type { StudioPit } from './pitLane';
import type { StudioProject } from './project';
import type { PitControl } from './pitRoute';

export type PitAnchor = 'entry' | 'exit';
export type PitNumberField = Exclude<
  keyof StudioPit,
  'route' | 'garageStyle' | 'points' | 'joinStyle' | 'entryT' | 'exitT' | 'lateralOffset' | 'pitWidth'
>;

export const pitFields: Record<PitNumberField, { label: string; min: number; max: number; step: number }> = {
  entryBefore: { label: 'Entry before finish (m)', min: 0, max: 14000, step: 0.1 },
  exitAfter: { label: 'Exit after finish (m)', min: 0, max: 14000, step: 0.1 },
  gap: { label: 'Gap from main road (m)', min: 2.5, max: 14, step: 0.1 },
  width: { label: 'Lane width (m)', min: 6.8, max: 12, step: 0.1 },
  speedKmh: { label: 'Speed limit (km/h)', min: 40, max: 100, step: 1 },
  boxSpacing: { label: 'Box spacing (m)', min: 13, max: 30, step: 0.5 },
  servicePosition: { label: 'Position along service area (%)', min: 0, max: 100, step: 1 },
  garageDepth: { label: 'Building depth (m)', min: 8.5, max: 18, step: 0.1 },
};

export const pitPointName = (at: number, index: number) =>
  at === 0 ? 'Pit entry' : at === 1 ? 'Pit exit' : `Pit point ${index}`;

export function pitEditorSidebar(project: StudioProject, pit: StudioPit | undefined, track: TrackSpline | undefined,
  points: readonly PitControl[], selected: number | undefined, adding: boolean): string {
  return `<div class="studio-list-heading"><span>Pit facilities</span></div>
    ${track ? `<div class="studio-list-heading"><span>Auto-fit ${pit ? "replacement" : "lane"}</span></div><div class="studio-anchor-actions"><button data-fit-pit="open">Open</button><button data-fit-pit="club">Club</button><button data-fit-pit="grand-prix">GP</button></div>` : ""}
    ${pit ? `<dl class="studio-pit-stats">
      <div><dt>Route</dt><dd>${pit.route === 'venue' ? 'Venue layout' : 'Parallel to main road'}</dd></div>
      <div><dt>Lane length</dt><dd>${track?.pitLength ? `${Math.round(track.pitLength)} m` : '—'}</dd></div>
      <div><dt>Speed limit</dt><dd>${pit.speedKmh} km/h</dd></div>
      <div><dt>Team boxes</dt><dd>${track?.pitLane.boxes ? '10' : '—'}</dd></div>
    </dl><button class="studio-import" data-action="inspect-pits" ${track?.pitLane.boxes ? '' : 'disabled'}>Inspect pits in 3D</button>
    <button class="studio-import" data-action="test-pits">Test pit stop ↗</button>` :
    '<p class="studio-empty">Build a lane along a straight to add tyre service to your circuit.</p>'}
    ${project.source && pit?.route !== 'venue' ? '<button class="studio-import" data-action="venue-pit">Restore venue pit lane</button>' : ''}
    ${pit?.route !== 'parallel' ? `<button class="studio-import" data-action="parallel-pit" ${track ? '' : 'disabled'}>
      ${pit ? 'Build a parallel lane' : '＋ Add pit lane'}</button>` : ''}
    ${points.length ? `<div class="studio-list-heading"><span>Pit lane points</span><span>${points.length}</span></div>
      <div class="studio-anchor-actions">
        <button data-action="add-pit-point" aria-pressed="${adding}">Add point</button>
        <button data-action="frame-pit">Frame lane on map</button>
        ${pit?.points ? '<button data-action="reset-pit-points">Reset points</button>' : ''}
      </div>
      <details><summary>Browse pit points</summary><div class="studio-list">${points.map(({ at }, index) =>
        `<button data-pit-point="${at}" aria-pressed="${at === selected}"><i class="studio-pit-point-icon"></i>
          <span>${pitPointName(at, index)}</span></button>`).join('')}</div></details>` : ''}`;
}

export interface PitPointDetails { at: number; name: string; position: Vec3; along?: number; lateral?: number; limit: number }

export function pitEditorInspector(pit: StudioPit | undefined, anchor: PitAnchor | undefined,
  point?: PitPointDetails): string {
  const heading = `<div class="studio-panel-label">Inspector</div><h2>${point?.name ?? 'Pit lane'}</h2>`;
  if (!pit) return `${heading}<p class="studio-empty">Add a lane to configure the entry, exit, speed limit, team boxes and garage buildings.</p>`;
  const field = (key: PitNumberField, labelOverride?: string) => {
    const { label, min, max, step } = pitFields[key];
    return `<label class="studio-field"><span>${labelOverride ?? label}</span>
      <input type="number" data-pit-field="${key}" min="${min}" max="${max}" step="${step}" value="${pit[key]}"></label>`;
  };
  const baseLabel = (key: 'entryBefore' | 'exitAfter') => {
    const endpoint = key === 'entryBefore' ? pit.points?.[0] : pit.points?.at(-1);
    return endpoint && (endpoint.x || endpoint.z) ? 'Generated ' + pitFields[key].label.toLowerCase() : undefined;
  };
  const coordinate = (key: keyof Vec3, label: string, min: number, max: number) =>
    `<label class="studio-field"><span>${label}</span><input type="number" data-pit-coordinate="${key}"
      min="${min}" max="${max}" step="0.1" value="${point?.position[key].toFixed(1)}"></label>`;
  return `${heading}${point ? `<div class="studio-group-title">Point position</div>
    ${point.along === undefined ? `<div class="studio-fields">
      ${coordinate('x', 'X (m)', -4000, 4000)}${coordinate('z', 'Z (m)', -4000, 4000)}
      ${coordinate('y', 'Elevation (m)', -100, 200)}</div>` :
      `<div class="studio-fields"><label class="studio-field"><span>Distance ${point.at === 0 ? 'before' : 'after'} finish (m)</span>
        <input type="number" data-pit-coordinate="along" min="0" max="${point.limit}" step="0.1"
          value="${point.along.toFixed(1)}"></label>
        <label class="studio-field" title="Negative is left, positive is right"><span>Offset from center (m)</span>
          <input type="number" data-pit-coordinate="lateral" min="-24" max="24" step="0.1"
            value="${point.lateral?.toFixed(1)}"></label></div>`}
    <p class="studio-empty">On the map, turn the gold handle to change heading. Pull it farther out for a longer bend.</p>
    <div class="studio-inspector-actions"><button data-action="reset-tangent">Reset bend</button>
    <button data-action="inspect-pit-point">Inspect point in 3D</button>
      ${point.along === undefined ? '<button data-action="delete-pit-point" class="studio-danger">Delete point</button>' : ''}
    </div>` : ''}
    <div class="studio-group-title">Lane layout</div>
    <div class="studio-anchor-actions">
        <button data-action="pick-pit-entry" aria-pressed="${anchor === 'entry'}">Pick entry</button>
        <button data-action="pick-pit-exit" aria-pressed="${anchor === 'exit'}">Pick exit</button>
    </div>
    ${pit.route === 'parallel' ? `
      <div class="studio-fields">
        ${point?.at === 0 ? '' : field('entryBefore', baseLabel('entryBefore'))}
        ${point?.at === 1 ? '' : field('exitAfter', baseLabel('exitAfter'))}
        <label class="studio-field">Pit side<select id="studio-pit-side">
          <option value="1">Right</option><option value="-1" ${(pit.lateralOffset ?? 1)<0?'selected':''}>Left</option>
        </select></label>
        ${field('gap')}${field('width')}${field('speedKmh')}</div>
      <div class="studio-group-title">Service area</div>
      <div class="studio-fields">${field('boxSpacing')}${field('servicePosition')}</div>` :
    `<div class="studio-fields">${field('width')}${field('speedKmh')}</div>`}
    <label class="studio-field"><span>Entry and exit treatment</span><select id="studio-pit-joins">
      ${pit.route === 'venue' ? `<option value="" ${!pit.joinStyle ? 'selected' : ''}>Venue layout</option>` : ''}
      <option value="chevrons" ${pit.joinStyle === 'chevrons' ? 'selected' : ''}>Auto taper with chevrons</option>
      <option value="lines" ${pit.joinStyle === 'lines' ? 'selected' : ''}>Auto taper with white lines</option>
    </select></label>
    ${pit.route === 'parallel' || pit.joinStyle ?
      '<button class="studio-import studio-preview-merge" data-action="inspect-pit-merge">Inspect merge in 3D</button>' : ''}
    <div class="studio-group-title">Pit building</div>
    <label class="studio-field"><span>Building style</span>
      <select id="studio-garage-style">
        <option value="club" ${pit.garageStyle === 'club' ? 'selected' : ''}>Single-storey garages</option>
        <option value="grand-prix" ${pit.garageStyle === 'grand-prix' ? 'selected' : ''}>Garages with pit suites</option>
        <option value="open" ${pit.garageStyle === 'open' ? 'selected' : ''}>Open pit boxes</option>
      </select></label>
    ${pit.garageStyle === 'open' ? '' : `<div class="studio-fields studio-garage-depth">${field('garageDepth')}</div>`}
    <div class="studio-inspector-actions"><button data-action="remove-pits" class="studio-danger">Remove pit lane</button></div>`;
}
