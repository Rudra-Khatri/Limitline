const ICONS = {
  left: '<path d="m15 5-7 7 7 7"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  throttle: '<path d="m4 18 8-6 8 6M4 10l8-6 8 6" stroke-width="3"/>',
  brake: '<path d="M4 6h16v12H4z" stroke-width="2" stroke-linejoin="round"/><path d="M8 10h8m-8 4h8" stroke-width="2.4"/>',
  camera: '<path d="M3 7h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="12.5" r="3.6"/>',
  rear: '<path d="M4 7h16l2 8-3 2H5l-3-2zM12 7V4M8 4h8M6 13h12"/><path d="m10 13 2-3 2 3"/>',
  pause: '<rect x="5" y="4" width="5" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="5" height="16" rx="1" fill="currentColor" stroke="none"/>',
  settings: '<path d="m10 2-.5 2.5-2 .9-2.2-1.4-2.2 2.2 1.4 2.2-.9 2L1 11v2l2.6.6.9 2-1.4 2.2 2.2 2.2 2.2-1.4 2 .9.5 2.5h4l.5-2.5 2-.9 2.2 1.4 2.2-2.2-1.4-2.2.9-2 2.6-.6v-2l-2.6-.6-.9-2 1.4-2.2-2.2-2.2-2.2 1.4-2-.9L14 2z"/><circle cx="12" cy="12" r="3.25"/>',
  limiter: '<path d="M4 17a8 8 0 1 1 16 0M12 12l4-4M6.5 14H8m8 0h1.5"/><circle cx="12" cy="13" r="1.4"/><path d="M8 19h8"/>',
  plus: '<path d="M6 12h12m-6-6v12"/>',
  minus: '<path d="M6 12h12"/>',
  clutch: '<path d="M9 4h6l2 2v11l-3 3H9l-2-2V6Z"/><path d="M10 8h4m-4 4h4m-4 4h2"/>',
  wheel: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><path d="m4.5 10 5.5 1m4 0 5.5-1M12 14v6"/>',
  tilt: '<rect x="7" y="5" width="10" height="14" rx="2" transform="rotate(24 12 12)"/><path d="M3 8a10 10 0 0 1 3-4m15 12a10 10 0 0 1-3 4"/>',
  center: '<circle cx="12" cy="12" r="6"/><path d="M12 3v4m0 10v4M3 12h4m10 0h4"/><circle cx="12" cy="12" r="1"/>',
  circuit: '<path d="M7 4h10l4 4v4l-4 4h-4l-4 4H5l-2-2v-5l4-4z"/><path d="m14 14 3 3"/>',
  hub: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6m3 4 2-2"/>',
  data: '<path d="M3 18h18M3 14l4-4 4 3 4-7 3 3 3-3"/>',
  edit: '<path d="M13 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8m-8 1 6-6 3 3-6 6-4 1zM17 7l2 2"/>',
  credits: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2z"/>',
  export: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  flag: '<path d="M5 21V4m0 1c5-4 9 4 15 0v10c-6 4-10-4-15 0m5-10v8m5-6v8M5 9c5-4 9 4 15 0"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  damp: '<path d="M12 3c-2 3-5 6-5 9a5 5 0 0 0 10 0c0-3-3-6-5-9zM7 21h10"/>',
  rain: '<path d="M5 13a3.5 3.5 0 0 1 0-7 5 5 0 0 1 9-2 4.5 4.5 0 1 1 4.5 9H5m3 3-2 4m7-4-2 4m7-4-2 4"/>',
} as const;

export type ControlIcon = keyof typeof ICONS;

export function controlIcon(icon: ControlIcon): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor"
    stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${ICONS[icon]}</svg>`;
}
