export const PHONE_VIEWPORT = '(any-pointer: coarse) and (max-width: 720px), (any-pointer: coarse) and (max-height: 540px)';
let phoneViewport: MediaQueryList | undefined;

export function isPhoneViewport(): boolean {
  return typeof window !== 'undefined' && (phoneViewport ??= window.matchMedia(PHONE_VIEWPORT)).matches;
}
