import { districtRoutes } from '../../track/districtRoutes';
import layouts from '../../../public/assets/circuits/layouts.json';
import type { CircuitInfo, RaceEvent } from '../../sim/raceEvents';
import { escapeHtml } from '../html';
import { controlIcon } from './controlIcon';

export function carPortrait(car: RaceEvent['car'], sizes: string, lazy = false): string {
  const dir = `${import.meta.env.BASE_URL}assets/showroom`;
  const file = `${car.id}.webp?v=2`;
  return `<img src="${dir}/medium/${file}" srcset="${dir}/small/${file} 360w, ${dir}/medium/${file} 800w, ${dir}/${file} 1440w"
    sizes="${sizes}" width="1440" height="720" alt="" decoding="async" draggable="false"${lazy ? ' loading="lazy"' : ''}>`;
}

export function carTitle(car: RaceEvent['car'], tag: 'h1' | 'h3', id?: string): string {
  return `<${tag}${id ? ` id="${id}"` : ''}${car.displayName.length > 22 ? ' class="car-title-long"' : ''}>${escapeHtml(car.displayName)}</${tag}>`;
}

export function circuitPreview(circuit: CircuitInfo): string {
  return `<section class="circuit-stage" aria-labelledby="selected-circuit">
    <div class="circuit-stage-copy">
      <p class="race-meta">${controlIcon('circuit')}${escapeHtml(circuit.country)}</p>
      <h3 id="selected-circuit" class="${circuit.shortName.length > 22 ? 'circuit-name-long' : ''}">${escapeHtml(circuit.shortName)}</h3>
      <p>${escapeHtml(circuit.description)}</p>
      <dl class="circuit-specs">
        <div><dt>Circuit length</dt><dd>${(circuit.lengthM / 1000).toFixed(3)} <small>km</small></dd></div>
        <div><dt>Pit speed limit</dt><dd>${circuit.pitLimitKmh} <small>km/h</small></dd></div>
      </dl>
    </div>
    <div class="circuit-stage-map" data-circuit="${circuit.id}">
      <canvas width="960" height="520" data-circuit-map="${circuit.id}" data-map-detail role="img" aria-label="${escapeHtml(circuit.shortName)} circuit map"></canvas>
    </div>
  </section>`;
}

export function carGrid(events: readonly RaceEvent[], selected: RaceEvent): string {
  return `
    <div class="car-deck" role="group" aria-label="Cars">
      ${events.map(({ car }) => `
        <button class="car-tile" type="button" data-car="${car.id}" aria-pressed="${car.id === selected.car.id}">
          ${carPortrait(car, '(max-width: 940px) 112px, (max-width: 1400px) 12vw, 168px', true)}
          <span>${car.displayName}</span>
        </button>`).join('')}
    </div>`;
}

export function circuitGrid(events: readonly RaceEvent[], selected: string): string {
  return `<div class="circuit-deck" role="group" aria-label="Circuits">${events.map(({ circuit }) => `
    <button class="circuit-tile" type="button" data-track="${circuit.id}" aria-pressed="${circuit.id === selected}">
      <canvas width="300" height="146" data-circuit-map="${circuit.id}" aria-hidden="true"></canvas>
      <span class="circuit-tile-caption">
        <span class="race-meta">${circuit.country}</span>
        <strong class="${circuit.shortName.length > 22 ? 'circuit-tile-name-long' : ''}">${escapeHtml(circuit.shortName)}</strong>
        <span>${(circuit.lengthM / 1000).toFixed(3)} km</span>
      </span>
      <span class="circuit-tile-arrow">${controlIcon('right')}</span>
    </button>`).join('')}</div>`;
}

export function drawCircuitTiles(root: ParentNode): void {
  for (const canvas of root.querySelectorAll<HTMLCanvasElement>('canvas[data-circuit-map]')) {
    const id = canvas.dataset.circuitMap ?? '';
    const layout = layouts[id as keyof typeof layouts] ?? districtRoutes.find(route => route.id === id);
    const road = layout?.road;
    const ctx = canvas.getContext('2d');
    if (!road?.length || !ctx) continue;
    const detailed = canvas.hasAttribute('data-map-detail');
    if (detailed && canvas.clientWidth && canvas.clientHeight) {
      const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(canvas.clientWidth * pixelRatio);
      canvas.height = Math.round(canvas.clientHeight * pixelRatio);
    }
    const feature = canvas.width > 500;
    const detailWidth = Math.max(3, Math.min(canvas.width, canvas.height) * 0.016);
    const strokeWidth = detailed ? detailWidth : feature ? 10 : 4;
    const fit = detailed ? 0.74 : 0.79;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const x = road.map(p => p[0]), z = road.map(p => p[2]);
    const minX = Math.min(...x), minZ = Math.min(...z);
    const width = Math.max(...x) - minX, height = Math.max(...z) - minZ;
    const scale = Math.min(canvas.width * fit / width, canvas.height * fit / height);
    const ox = (canvas.width - width * scale) / 2, oy = (canvas.height - height * scale) / 2;
    const point = (p: readonly number[]) => [ox + (p[0] - minX) * scale, oy + (p[2] - minZ) * scale] as const;
    ctx.beginPath();
    ctx.moveTo(...point(road[0]));
    for (const p of road) ctx.lineTo(...point(p));
    ctx.closePath();
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = feature ? '#172c4b' : '#0b182c';
    ctx.lineWidth = strokeWidth * 2.25;
    ctx.stroke();
    ctx.strokeStyle = feature ? '#f7fbff' : '#cee1f6';
    ctx.lineWidth = strokeWidth;
    ctx.stroke();
    if (detailed && layout.pit.length) {
      ctx.beginPath();
      ctx.moveTo(...point(layout.pit[0]));
      for (const p of layout.pit) ctx.lineTo(...point(p));
      ctx.strokeStyle = '#88cfff';
      ctx.lineWidth = Math.max(1.25, strokeWidth * 0.42);
      ctx.setLineDash([strokeWidth, strokeWidth * 0.8]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.beginPath();
    ctx.arc(...point(road[0]), strokeWidth, 0, 2 * Math.PI);
    ctx.fillStyle = '#c8fb68';
    ctx.fill();
  }
}
