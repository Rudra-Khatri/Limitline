/**
 * Original geometric LIMITLINE emblem & wordmark inspired by apex geometry and racing lines.
 */
export function renderLimitlineLogo(): string {
  return `
    <div class="menu-logo">
      <svg width="32" height="32" viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <path d="M4 33L16 7H24L13 33H4Z" fill="currentColor"/>
        <path class="menu-logo-apex" d="M18 33L27 14H36L28 33H18Z" fill="currentColor"/>
      </svg>
      <span>LIMITLINE</span>
    </div>
  `;
}
