import { formatLapTime } from '../core/math';
import { storage } from '../core/storage';
import type { Simulator } from '../sim/simulator';
import { controlIcon } from './components/controlIcon';
import { openGameScreen } from './components/gameScreen';
import { drawCircuitTiles } from './components/racePicker';
import { escapeHtml } from './html';

export function openRecordsScreen(
  root: HTMLElement, sim: Simulator, onClose: () => void, onAnalyze: (id: string) => void,
  onDrive: () => void, onClear: () => void,
): void {
  const { circuit, car } = sim.event;
  const { screen, body, back, close } = openGameScreen(root, 'Lap Records', `${circuit.shortName} / ${car.displayName}`, 'lb-close', () => {
    if (!leaving) onClose();
  });
  let leaving = false;
  let confirmClear = false;
  let clearing = false;

  function render(): void {
    const laps = sim.lapHistory;
    const best = laps.find(lap => lap.valid);
    const sectors = best ? [best.sector1Ms, best.sector2Ms, best.sector3Ms] : [];
    body.innerHTML = `
      <div class="records-layout">
        <section class="records-hero">
          <canvas width="540" height="320" data-circuit-map="${escapeHtml(circuit.id)}" aria-hidden="true"></canvas>
          <div class="records-best">
            <span class="game-caption">${controlIcon('timer')}Personal best</span>
            <strong>${best ? formatLapTime(best.lapTimeMs) : '—'}</strong>
            <span>${best ? `${escapeHtml(best.compound)} tyres` : 'No valid lap recorded'}</span>
          </div>
          ${sectors.length ? `<dl class="records-splits">${sectors.map((time, i) =>
            `<div><dt>Sector ${i + 1}</dt><dd>${formatLapTime(time)}</dd></div>`).join('')}</dl>` : ''}
        </section>
        ${laps.length === 0 ? `
          <section class="game-empty">
            ${controlIcon('flag')}
            <h3>Your first flying lap</h3>
            <p>Set a clean lap in Free Practice or Time Trial to start your record book.</p>
            <button id="lb-drive" class="game-action game-action-primary" type="button">Start Free Practice ${controlIcon('right')}</button>
          </section>` : `
          <section class="records-ledger" aria-label="Recorded laps">
            <div class="records-ledger-head"><h3>Recorded laps</h3><span>${laps.length} saved</span></div>
            <ol>
              ${laps.slice(0, 20).map((lap, index) => `
                <li class="record-row${lap === best ? ' record-best' : ''}">
                  <span class="record-position">${String(index + 1).padStart(2, '0')}</span>
                  <div class="record-lap"><strong>${formatLapTime(lap.lapTimeMs)}</strong>
                    <span>${escapeHtml(lap.compound)} · ${lap.valid ? 'Valid' : '<b>Invalid</b>'}</span>
                  </div>
                  <dl class="record-sectors">${[lap.sector1Ms, lap.sector2Ms, lap.sector3Ms].map((time, sector) =>
                    `<div><dt>S${sector + 1}</dt><dd>${formatLapTime(time)}</dd></div>`).join('')}</dl>
                  ${(lap.samples?.length ?? 0) > 2 ? `<button class="game-action" type="button" data-analyze="${index}"
                    aria-label="Analyze lap ${lap.lapNumber}, ${formatLapTime(lap.lapTimeMs)}">${controlIcon('data')}<span>Analyze</span></button>` : ''}
                </li>`).join('')}
            </ol>
            <div class="records-actions">
              ${confirmClear
                ? `<p role="status">Clear every saved lap for this car and circuit?</p>
                  <button id="lb-cancel" class="game-action" type="button" ${clearing ? 'disabled' : ''}>Cancel</button>
                  <button id="lb-confirm" class="game-action game-action-danger" type="button" ${clearing ? 'disabled' : ''}>${clearing ? 'Clearing…' : 'Clear all'}</button>`
                : '<button id="lb-clear" class="game-action" type="button">Clear records</button>'}
            </div>
          </section>`}
      </div>`;
    drawCircuitTiles(body);
  }

  body.addEventListener('click', async event => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || clearing) return;
    if (button.dataset.analyze !== undefined) {
      const lap = sim.lapHistory[Number(button.dataset.analyze)];
      if (!lap) return;
      leaving = true;
      close();
      onAnalyze(lap.id);
    } else if (button.id === 'lb-drive') {
      leaving = true;
      close();
      onDrive();
    } else if (button.id === 'lb-clear' || button.id === 'lb-cancel') {
      confirmClear = !confirmClear;
      render();
      body.querySelector<HTMLElement>(confirmClear ? '#lb-cancel' : '#lb-clear')?.focus();
    } else if (button.id === 'lb-confirm') {
      clearing = true;
      render();
      back.focus();
      await storage.clearLaps(circuit.lapRecordId ?? circuit.id, car.id);
      sim.lapHistory = [];
      sim.timing.setBestLap(null);
      onClear();
      if (screen.isConnected) {
        render();
        back.focus();
      }
    }
  });
  render();
}
