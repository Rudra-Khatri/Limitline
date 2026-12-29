import type { StudioForest } from '../track/forest';

export function forestInspector(forest: StudioForest | undefined, venue: boolean): string {
  const heading = '<div class="studio-panel-label">Inspector</div><h2>Forest</h2>';
  if (!forest) return `${heading}<p class="studio-empty">${venue ?
    'Use the venue woodland or generate a denser forest around this layout.' :
    'Generate a mixed forest around the circuit. Trees stay clear of the road, pit lane and placed scenery.'}</p>`;
  const number = (key: keyof StudioForest, label: string, min: number, max: number) =>
    `<label class="studio-field"><span>${label}</span><input type="number" data-forest-field="${key}"
      min="${min}" max="${max}" step="1" value="${forest[key]}"></label>`;
  return `${heading}<div class="studio-group-title">Canopy</div>
    <label class="studio-field"><span>Tree mix</span><select data-forest-field="style">
      ${[['mixed', 'Mixed woodland'], ['conifer', 'Pine forest'], ['deciduous', 'Broadleaf woodland'], ['autumn', 'Autumn woodland'], ['alpine','Alpine forest'], ['eucalyptus','Australian parkland'], ['tropical','Tropical woodland']]
        .map(([value, label]) => `<option value="${value}" ${value === forest.style ? 'selected' : ''}>${label}</option>`).join('')}
    </select></label>
    <div class="studio-fields">${number('density', 'Density (%)', 5, 100)}
      ${number('depth', 'Forest depth (m)', 35, 360)}${number('setback', 'Setback (m)', 2, 70)}</div>
    <div class="studio-inspector-actions"><button data-action="shuffle-forest">Reseed forest</button>
      <button data-action="remove-forest" class="studio-danger">${venue ? 'Restore venue woodland' : 'Remove generated forest'}</button></div>`;
}
