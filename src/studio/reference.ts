import { escapeHtml } from '../ui/html';
import type { MapPoint } from './map';
import { clamp } from '../core/math';

export interface StudioReference {
  name: string;
  image?: Blob;
  preset?: string;
  width: number;
  height: number;
  x: number;
  z: number;
  angle: number;
  opacity: number;
  visible: boolean;
  snap?: boolean;
}

export interface ReferencePreset {
  id: string;
  name: string;
  current: boolean;
  points: [number, number][];
}

let catalog: Promise<ReferencePreset[]> | undefined;
export function referencePresets(): Promise<ReferencePreset[]> {
  return catalog ??= fetch(`${import.meta.env.BASE_URL}assets/reference/circuits.json`).then(response => {
    if (!response.ok) throw new Error('The reference maps could not be loaded.');
    return response.json() as Promise<ReferencePreset[]>;
  }).catch(error => { catalog = undefined; throw error; });
}

export function referencePoint(reference: StudioReference, x: number, z: number): MapPoint {
  const rad = reference.angle * Math.PI / 180;
  return { x: reference.x + x * Math.cos(rad) - z * Math.sin(rad), z: reference.z + x * Math.sin(rad) + z * Math.cos(rad) };
}

export function referenceBounds(ref: StudioReference): MapPoint[] {
  return [-1, 1].flatMap(x => [-1, 1].map(z => referencePoint(ref, x * ref.width / 2, z * ref.height / 2)));
}

export function presetSize(preset: ReferencePreset) {
  return {
    width: Math.max(...preset.points.map(([x]) => Math.abs(x))) * 2 + 120,
    height: Math.max(...preset.points.map(([, z]) => Math.abs(z))) * 2 + 120,
  };
}

export function referenceOutline(ref: StudioReference, preset: ReferencePreset): MapPoint[] {
  const size = presetSize(preset);
  return preset.points.map(([x, z]) => referencePoint(ref, x * ref.width / size.width, z * ref.height / size.height));
}

export function snapToReference(point: MapPoint, outline: readonly MapPoint[], tolerance: number): MapPoint | undefined {
  let distance = tolerance, nearest: MapPoint | undefined;
  for (const [i, a] of outline.entries()) {
    const b = outline[(i + 1) % outline.length];
    const dx = b.x - a.x, dz = b.z - a.z;
    const t = clamp(((point.x - a.x) * dx + (point.z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    const pos = { x: a.x + t * dx, z: a.z + t * dz };
    const gap = Math.hypot(point.x - pos.x, point.z - pos.z);
    if (gap >= distance) continue;
    nearest = pos;
    distance = gap;
  }
  return nearest;
}

export function calibrateReference(ref: StudioReference, first: MapPoint, second: MapPoint, metres: number): StudioReference {
  const factor = metres / Math.hypot(second.x - first.x, second.z - first.z);
  return { ...ref, width: ref.width * factor, height: ref.height * factor,
    x: first.x + (ref.x - first.x) * factor, z: first.z + (ref.z - first.z) * factor };
}

export async function readReferenceImage(file: File, width: number): Promise<StudioReference> {
  if (file.size > 30 * 1024 * 1024) throw new Error('Choose an image under 30 MB.');
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  try {
    const factor = Math.min(1, 3072 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * factor));
    canvas.height = Math.max(1, Math.round(bitmap.height * factor));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob =>
      blob ? resolve(blob) : reject(new Error('The reference image could not be saved.')), 'image/webp', 0.93));
    return { image, name: file.name, width, height: width * bitmap.height / bitmap.width,
      x: 0, z: 0, angle: 0, opacity: 0.65, visible: true };
  } finally { bitmap.close(); }
}

export function referencePanel(presets: ReferencePreset[] | undefined, reference?: StudioReference): string {
  const options = (current: boolean) => (presets ?? []).filter(p => p.current === current)
    .map(p => `<option value="${p.id}" ${reference?.preset === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('');
  return `<div class="studio-list-heading"><span>Tracing reference</span></div>
    <button class="studio-import" data-action="import-reference">Upload map image</button>
    <label class="studio-field"><span>Circuit outlines</span><select id="studio-reference-preset">
    <option value="">Choose a reference circuit</option><optgroup label="2026 announced calendar">${options(true)}</optgroup>
    <optgroup label="Historic circuits">${options(false)}</optgroup></select></label>
    ${reference ? `<div class="studio-inspector-actions"><button data-action="fit-reference">Fit reference</button>
    <button data-action="draw-reference">Trace in Map</button></div>` : ''}
    <p class="studio-empty"><a href="${import.meta.env.BASE_URL}assets/reference/LICENSE.md" target="_blank" rel="noopener">Circuit outline credits</a></p>`;
}

export function referenceInspector(ref: StudioReference | undefined, calibration: boolean): string {
  const header = '<div class="studio-panel-label">Inspector</div><h2>Reference</h2>';
  if (!ref) return `${header}<p class="studio-empty">Upload an overhead image or choose a circuit outline, then trace it with Draw road.</p>`;
  const number = (key: string, label: string, value: number, min: number, max: number, step = 1) =>
    `<label class="studio-field"><span>${label}</span><input type="number" data-reference-field="${key}"
      min="${min}" max="${max}" step="${step}" value="${+value.toFixed(2)}"></label>`;
  return `${header}<p class="studio-empty studio-reference-name">${escapeHtml(ref.name)}</p>
    <label class="studio-field studio-check"><input type="checkbox" id="studio-reference-visible" ${ref.visible ? 'checked' : ''}><span>Show on map</span></label>
    ${ref.preset ? `<label class="studio-field studio-check"><input type="checkbox" id="studio-reference-snap"
      ${ref.snap !== false ? 'checked' : ''}><span>Snap road points to outline</span></label>` : ''}
    <div class="studio-fields">${number('opacity', 'Opacity (%)', ref.opacity * 100, 5, 100)}
      ${number('width', 'Image width (m)', ref.width, 1, 20000)}${number('angle', 'Rotation (°)', ref.angle, -360, 360)}
      ${number('x', 'Center X (m)', ref.x, -8000, 8000)}${number('z', 'Center Z (m)', ref.z, -8000, 8000)}</div>
    <div class="studio-group-title">Calibrate scale</div>
    <label class="studio-field"><span>Known distance (m)</span><input type="number" id="studio-calibration-distance" value="100" min="1" max="14000"></label>
    <div class="studio-inspector-actions"><button data-action="calibrate-reference" aria-pressed="${calibration}">Pick two points</button>
      <button data-action="remove-reference" class="studio-danger">Remove reference</button></div>`;
}
