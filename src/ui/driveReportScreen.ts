import type { Simulator } from '../sim/simulator';
import { controlIcon } from './components/controlIcon';
import { openGameScreen } from './components/gameScreen';

export function openDriveReport(root: HTMLElement, sim: Simulator): void {
  const { body, close } = openGameScreen(root, 'Drive report', sim.event.circuit.shortName, 'report-back');
  function render() {
    const report = sim.driveReport;
    const stats = report?.summary();
    const frame = stats?.frameMs;
    const ready = !!stats && !!frame;
    const metrics = stats && frame ? [
      ['Median', frame.median, 'ms'], ['95th percentile', frame.p95, 'ms'], ['99th percentile', frame.p99, 'ms'],
      ['Over 50 ms', stats.over50, 'frames'], ['Over 100 ms', stats.over100, 'frames'], ['Simulation lost', stats.droppedMs, 'ms'],
    ] : [];
    body.innerHTML = `
      <section class="drive-report">
        <h3>${ready ? `${stats.frames} frames · ${(stats.elapsedMs / 1000).toFixed(1)} seconds` : 'Record a drive'}</h3>
        ${ready ? `<dl>${metrics.map(([key, value, unit]) =>
          `<div><dt>${key}</dt><dd>${value} <small>${unit}</small></dd></div>`).join('')}</dl>
          <p>Save this run before changing events or starting another recording.</p>` :
          '<p>Resume and drive normally. Pause to stop early. Recording ends after 60 seconds or 12,000 frames. Return here to save a local JSON file.</p>'}
        <div class="report-actions">
          ${ready ? `<button class="game-action game-action-primary" id="report-export">${controlIcon('export')}Save report</button>` : ''}
          <button class="game-action ${ready ? '' : 'game-action-primary'}" id="report-start">
            ${controlIcon('timer')}${ready ? 'Replace & record' : 'Record & resume'}
          </button>
          ${ready ? '<button class="game-action" id="report-reset">Reset</button>' : ''}
        </div>
      </section>`;
    body.querySelector('#report-start')!.addEventListener('click', () => {
      close();
      sim.startDriveReport();
    });
    body.querySelector('#report-export')?.addEventListener('click', () => {
      if (!report) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([report.exportJson()], { type: 'application/json' }));
      link.download = 'limitline-drive-' + report.started.replace(/[:.]/g, '-') + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
    });
    body.querySelector('#report-reset')?.addEventListener('click', () => {
      sim.driveReport = undefined;
      render();
    });
    body.querySelector<HTMLButtonElement>('button')!.focus({ preventScroll: true });
  }
  render();
}
