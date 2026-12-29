import type { TrackSpline } from '../track/trackSpline';

const layers = [
  ['road','Road','M5 21 9 3m6 0 4 18M12 4v3m0 4v3m0 4v3'],
  ['kerb','Kerbs','M3 20C3 10 10 3 21 3v6C13 9 9 13 9 20ZM4 14l6 2M8 8l4 5m2-9 2 6'],
  ['line','Paint','M4 19 18 5m-7 14 3-3m3-3 3-3'],
  ['pit','Pits','M3 21V6l9-3 9 3v15M7 21V10h10v11M7 14h10M7 18h10'],
  ['grass','Grass','M3 20h18M8 20Q8 11 3 7q7 3 9 11Q11 8 16 3q-2 7-1 13 3-6 6-6-4 5-4 10'],
  ['forest','Forest','M9 3 3 12h3l-4 6h14l-4-6h3ZM9 18v3m6-13 2-3 5 9h-2l2 4h-4'],
  ['scenery','Objects','M12 2 3 7v10l9 5 9-5V7ZM3 7l9 5 9-5m-9 5v10'],
  ['reference','Trace','M3 4h18v16H3ZM3 16l6-6 5 5 3-3 4 4M16 8h1'],
];
export const layerRail = layers.map(([id,name,d]) =>
  `<button data-action="${id}-panel" title="${name}" aria-pressed="false">
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round"><path d="${d}"/></svg>
    ${name}</button>`).join('');

// A lap-distance profile, so a long straight and a tight chicane use the same scale.
export function elevationProfile(track: TrackSpline) {
  let min = Infinity, max = -Infinity;
  for (const {pos} of track.samples) { min = Math.min(min,pos.y); max = Math.max(max,pos.y); }
  const points = Array.from({length:241}, (_,i) => {
    const y = track.getSampleAtS(track.totalLength * i / 240).pos.y;
    return i + ',' + (43 - (y - min) * 38 / Math.max(1,max-min)).toFixed(1);
  }).join(' ');
  return `<div class="studio-list-heading"><span>Elevation change</span><span>${(max-min).toFixed(1)} m</span></div>
    <svg class="studio-profile" viewBox="0 0 240 48" role="img" aria-label="Elevation over one lap">
      <polygon points="0,48 ${points} 240,48" fill="currentColor" opacity=".12"/>
      <polyline points="${points}" fill="none" stroke="currentColor" stroke-width="1.4"/>
    </svg>`;
}
