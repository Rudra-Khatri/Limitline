import { renderLimitlineLogo } from './components/logo';
import type { LoadingStep } from '../core/types';

function paintLoadingScreen(): Promise<void> {
  return new Promise(resolve => {
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(done); });
    const fallback = window.setTimeout(done, 100);
    function done() {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      window.clearTimeout(fallback);
      resolve();
    }
  });
}

export class LoadingScreen {
  private readonly panel = document.createElement('section');
  private readonly title: HTMLElement;
  private readonly subtitle: HTMLElement;
  private readonly status: HTMLElement;
  private readonly bar: HTMLProgressElement;
  private readonly action: HTMLButtonElement;
  private readonly disabled = new Set<HTMLElement>();
  public get busy(): boolean { return !this.panel.hidden; }

  constructor(private readonly root: HTMLElement) {
    this.panel.className = 'menu-loading';
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'true');
    this.panel.setAttribute('aria-labelledby', 'loading-title');
    this.panel.tabIndex = -1;
    this.panel.hidden = true;
    this.panel.innerHTML = `${renderLimitlineLogo()}
      <h1 id="loading-title"></h1>
      <p class="loading-subtitle" hidden></p>
      <progress aria-label="Loading progress"></progress>
      <p role="status"></p>
      <button type="button" class="btn crimson" hidden></button>`;
    this.title = this.panel.querySelector('h1')!;
    this.subtitle = this.panel.querySelector('.loading-subtitle')!;
    this.status = this.panel.querySelector('[role="status"]')!;
    this.bar = this.panel.querySelector('progress')!;
    this.action = this.panel.querySelector('button')!;
    root.appendChild(this.panel);
    root.querySelector('#boot-loading')?.remove();
  }

  private show(title: string, subtitle?: string): void {
    this.title.textContent = title;
    this.subtitle.textContent = subtitle ?? '';
    this.subtitle.hidden = !subtitle;
    this.panel.hidden = false;
    this.disableSiblings();
    this.panel.focus({ preventScroll: true });
  }

  private disableSiblings(): void {
    for (const item of this.root.children) {
      if (item instanceof HTMLElement && item !== this.panel && !item.inert) {
        item.inert = true;
        this.disabled.add(item);
      }
    }
  }

  private hide(): void {
    this.panel.hidden = true;
    for (const item of this.disabled) item.inert = false;
    this.disabled.clear();
  }

  public async run<T>(title: string, steps: number, load: (next: LoadingStep) => Promise<T>, subtitle?: string): Promise<T> {
    this.show(title, subtitle);
    this.bar.hidden = this.action.hidden = true;
    this.bar.max = steps;
    this.status.textContent = '';
    let completed = 0;
    try {
      return await load(async (message) => {
        this.disableSiblings();
        this.status.textContent = message;
        this.bar.value = completed++;
        this.bar.hidden = false;
        await paintLoadingScreen();
      });
    } finally {
      this.hide();
    }
  }

  public showError(title: string, error: unknown, action: string, recover?: () => void): void {
    this.show(title);
    this.bar.hidden = true;
    this.status.textContent = error instanceof Error ? error.message : String(error);
    this.action.hidden = false;
    this.action.textContent = action;
    this.action.onclick = () => {
      this.hide();
      recover?.();
    };
    this.action.focus();
  }
}
