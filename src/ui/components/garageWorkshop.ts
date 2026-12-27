import { GARAGE_WHEELS, WHEEL_FINISHES, resolveGarageParts } from '../../graphics/garageParts';
import { getIceTorqueCurveNm } from '../../physics/powertrain';
import { controlIcon } from './controlIcon';
import { colorHex, LIVERY_PATTERNS, type Livery } from '../../graphics/livery';
import { PAINT_FINISHES } from '../../graphics/paint';
import results from '../../physics/garageBenchmarks.json';
import type { VehiclePhysicalSpec } from '../../physics/vehicleConfig';
import { carPortrait, carTitle } from './racePicker';
import { escapeHtml } from '../html';

export type GarageTab = 'performance' | 'livery' | 'parts';

const tabLabels: Record<GarageTab, string> = { performance: 'Performance', livery: 'Livery', parts: 'Tyres & rims' };
export const GARAGE_BENCHMARKS: Readonly<Record<string, (typeof results)['gt-r']>> = results;

function swatches(name: string, options: readonly (readonly [string, number | null])[], selected: number): string {
  return `<div class="workshop-swatches">${options.map(([label, color], index) => `
    <label title="${label}">
      <input type="radio" name="${name}" value="${index}" data-key="${name}-${index}" aria-label="${label}" ${index === selected ? 'checked' : ''}>
      <span style="--swatch:${color === null ? 'transparent' : colorHex(color)}"></span>
    </label>`).join('')}</div>`;
}

export function workshopPerformance(car: VehiclePhysicalSpec): string {
  const stats = GARAGE_BENCHMARKS[car.id];
  if (!stats) return '<p>No baseline benchmark for this car yet.</p>';
  const metrics = [
    ['Top speed', stats.maxKmh, 'km/h'],
    ['0–60 mph', stats.mph60.toFixed(2), 's'],
    ['0–100 km/h', stats.kmh100.toFixed(2), 's'],
    ['0–200 km/h', stats.kmh200.toFixed(2), 's'],
    ['Peak power', stats.powerKw, 'kW'],
    ['Peak torque', stats.torqueNm, 'Nm'],
    ['Dry weight', car.dryMassKg.toLocaleString(), 'kg'],
    ['Gearbox', car.gearRatios.length, 'speed'],
  ];
  return `<dl class="workshop-metrics">${metrics.map(([label, value, unit]) =>
    `<div><dt>${label}</dt><dd>${value}<small>${unit}</small></dd></div>`).join('')}</dl>
    <div class="workshop-dyno">
      <div class="workshop-dyno-title"><strong>Engine curve</strong><span>Power · kW</span><span>Torque · Nm</span></div>
      <canvas width="640" height="220" data-workshop-dyno role="img" aria-label="Engine power and torque plotted by engine speed"></canvas>
    </div>
    <p class="workshop-note">In-game baseline · Dry asphalt · GT race trim · Automatic shifts</p>`;
}

export function renderWorkshopDyno(root: ParentNode, car: VehiclePhysicalSpec): void {
  const ctx = root.querySelector<HTMLCanvasElement>('[data-workshop-dyno]')?.getContext('2d');
  if (!ctx) return;
  const x = (rpm: number) => 51 + (rpm / car.limiterRpm) * 566;
  const values = Array.from({ length: 101 }, (_, i) => {
    const rpm = car.idleRpm + (car.limiterRpm - car.idleRpm) * i / 100;
    const torque = getIceTorqueCurveNm(rpm, car);
    return { rpm, torque, power: torque * rpm * Math.PI / 30_000 };
  });
  const top = Math.ceil(Math.max(...values.map(point => Math.max(point.torque, point.power))) / 200) * 200;
  const y = (value: number) => 181 - value / top * 162;
  ctx.clearRect(0, 0, 640, 220);
  ctx.font = '17px system-ui';
  ctx.fillStyle = '#54657b';
  ctx.strokeStyle = '#cbd7e1';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const level = top * i / 4;
    ctx.beginPath();
    ctx.moveTo(48, y(level)); ctx.lineTo(620, y(level)); ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(String(level), 44, y(level) + 5);
  }
  for (let i = 0; i <= 4; i++) {
    const rpm = car.limiterRpm * i / 4;
    ctx.textAlign = i === 4 ? 'right' : 'center';
    ctx.fillText(rpm === 0 ? '0' : `${(rpm / 1000).toFixed(1)}k`, x(rpm), 205);
  }
  for (const [kind, color] of [['power', '#315be0'], ['torque', '#a44c20']] as const) {
    ctx.beginPath();
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = color;
    values.forEach((point, i) => {
      if (i === 0) ctx.moveTo(x(point.rpm), y(point[kind]));
      else ctx.lineTo(x(point.rpm), y(point[kind]));
    });
    ctx.stroke();
  }
}

export function garageWorkshop(car: VehiclePhysicalSpec, livery: Livery, tab: GarageTab): string {
  const parts = resolveGarageParts(livery.parts);
  return `<div class="race-workshop">
    <section class="workshop-car" aria-labelledby="workshop-car-name">
      <div class="workshop-car-info">
        <p class="race-meta">GT3</p>
        ${carTitle(car, 'h3', 'workshop-car-name')}
        <p>${escapeHtml(car.engineLabel)}</p>
      </div>
      <div class="workshop-frame" tabindex="0" role="region" aria-label="3D car viewer. Drag or use arrow keys to orbit. Scroll or use plus and minus to zoom.">
        ${carPortrait(car, '(max-width: 540px) 92vw, 67vw')}
      </div>
      <div class="workshop-view-tools" aria-label="View controls">
        <span class="workshop-orbit-hint">Drag to orbit</span>
        <button type="button" class="btn" data-action="zoom-out" title="Zoom out" aria-label="Zoom out">${controlIcon('minus')}</button>
        <button type="button" class="btn" data-action="zoom-in" title="Zoom in" aria-label="Zoom in">${controlIcon('plus')}</button>
        <button type="button" class="btn" data-action="reset-view" title="Reset view" aria-label="Reset view">${controlIcon('center')}</button>
      </div>
    </section>
    <section class="workshop-console" aria-label="Car editing">
      <nav class="workshop-tabs" aria-label="Workshop sections">
        ${(['performance', 'livery', 'parts'] as GarageTab[]).map(id => `
          <button type="button" class="btn tab-btn${tab === id ? ' active' : ''}" aria-pressed="${tab === id}" data-workshop-tab="${id}" data-key="workshop-${id}">${tabLabels[id]}</button>`).join('')}
      </nav>
      <form class="workshop-sections" id="race-paint">
        <section data-workshop-panel="performance" ${tab !== 'performance' ? 'hidden' : ''}>
          ${workshopPerformance(car)}
        </section>
        <section data-workshop-panel="livery" class="workshop-editor" ${tab !== 'livery' ? 'hidden' : ''}>
          <label class="workshop-factory"><input name="factoryPaint" type="checkbox" ${livery.factoryPaint ? 'checked' : ''}> Factory paint and decals</label>
          <fieldset class="workshop-paint-finish"><legend>Paint finish</legend>
            <div class="workshop-finish-row">${PAINT_FINISHES.map(({ id, label }) => `
              <label class="workshop-part-card">
                <input type="radio" name="paintFinish" value="${id}" ${(livery.finish ?? 'metallic') === id ? 'checked' : ''}>
                <span>${label}</span>
              </label>`).join('')}</div>
          </fieldset>
          <div class="workshop-art">
            <label>Upload artwork<input id="art-file" type="file" accept="image/*"></label>
            <small role="status" id="art-status"></small>
            <div id="art-controls" hidden>
              <label class="workshop-factory" style="display:flex"><input type="checkbox" name="hideDecals"> Hide race number and text</label>
              <div class="workshop-fields">
                <label>Placement<select name="placement"><option>Full wrap</option><option>Panel logos</option></select></label>
                <button type="button" class="btn" id="art-remove">Remove image</button>
                ${([['zoom','Zoom',20,400],['opacity','Opacity',0,100],['x','Horizontal',-200,200],['y','Vertical',-200,200]] as const)
                  .map(([key,label,min,max]) => `<label>${label}<input type="range" name="${key}" min="${min}" max="${max}"></label>`).join('')}
              </div>
            </div>
          </div>
          <div class="paint-swatches">${(['primary', 'accent', 'lettering'] as const).map((id, i) =>
            `<label>${['Body', 'Accent', 'Lettering'][i]}<input name="${id}" type="color" value="${colorHex(livery[id])}"></label>`).join('')}</div>
          <div class="workshop-fields">
            <label>Pattern <select name="pattern">${LIVERY_PATTERNS.map((name, i) =>
              `<option value="${i}" ${i === livery.pattern ? 'selected' : ''}>${name}</option>`).join('')}</select></label>
            <label>Race number <input name="number" value="${escapeHtml(livery.number)}" maxlength="3" inputmode="numeric"></label>
            <label>Left decal <input name="left" value="${escapeHtml(livery.leftSticker)}" maxlength="20"></label>
            <label>Right decal <input name="right" value="${escapeHtml(livery.rightSticker)}" maxlength="20"></label>
          </div>
        </section>
        <section data-workshop-panel="parts" class="workshop-editor" ${tab !== 'parts' ? 'hidden' : ''}>
          <fieldset><legend>Wheel design</legend>
            <div class="workshop-wheel-deck">
              ${GARAGE_WHEELS.map(wheel => `<label class="workshop-part-card">
                <input type="radio" name="wheel" value="${wheel.id}" data-key="wheel-${wheel.id}" ${wheel.id === parts.wheel ? 'checked' : ''}>
                <span aria-hidden="true" class="wheel-illustration" style="--spoke-angle:${360 / (wheel.spokes || 1)}deg; --spoke-width:${Math.max(4, wheel.width * 82)}deg"></span>
                <span>${wheel.name}</span>
              </label>`).join('')}
            </div>
          </fieldset>
          <fieldset class="workshop-wheel-finish" ${parts.wheel === 'oem' || parts.wheel === 'twin-wheel' ? 'disabled' : ''}>
            <legend>Rim finish</legend>${swatches('finish', WHEEL_FINISHES, parts.finish)}
          </fieldset>
          <p class="workshop-note">Cosmetic parts · Race balance stays fixed</p>
        </section>
      </form>
    </section>
  </div>`;
}
