import { escapeHtml } from '../html';
import { controlIcon } from './controlIcon';

export function openGameScreen(root: HTMLElement, title: string, context: string, backId: string, onClose?: () => void) {
  const screen = document.createElement('section');
  screen.className = 'modal-backdrop game-screen';
  screen.setAttribute('role', 'dialog');
  screen.setAttribute('aria-modal', 'true');
  screen.setAttribute('aria-labelledby', `${backId}-title`);
  screen.innerHTML = `
    <div class="game-screen-shell">
      <header class="game-screen-head">
        <div><h2 id="${backId}-title">${escapeHtml(title)}</h2>${context ? `<p>${escapeHtml(context)}</p>` : ''}</div>
        <button class="game-action game-screen-back" id="${backId}" data-game-back type="button">${controlIcon('left')}Back</button>
      </header>
      <div class="game-screen-body"></div>
    </div>`;
  const body = screen.querySelector<HTMLElement>('.game-screen-body')!;
  const back = screen.querySelector<HTMLButtonElement>('[data-game-back]')!;
  const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const siblings = Array.from(root.children).filter((item): item is HTMLElement =>
    item instanceof HTMLElement && !item.inert && !item.classList.contains('menu-loading'));
  for (const item of siblings) item.inert = true;
  root.append(screen);

  function close(): void {
    if (!screen.isConnected) return;
    screen.remove();
    for (const item of siblings) item.inert = false;
    const focus = previous?.isConnected ? previous : previous?.id ? document.getElementById(previous.id) : null;
    focus?.focus({ preventScroll: true });
    onClose?.();
  }

  back.addEventListener('click', close);
  screen.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
    if (event.key !== 'Tab') return;
    const actions = Array.from(screen.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled)'))
      .filter(item => item.tabIndex >= 0 && item.getClientRects().length > 0);
    const boundary = event.shiftKey ? actions[0] : actions.at(-1);
    if (event.target !== boundary) return;
    event.preventDefault();
    (event.shiftKey ? actions.at(-1) : actions[0])?.focus();
  });
  back.focus({ preventScroll: true });
  return { screen, body, back, close };
}
