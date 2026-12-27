export const TIMES = { daylight: 'Daylight', 'golden-hour': 'Golden hour', night: 'Night' } as const;
export type TimeOfDay = keyof typeof TIMES;
export function isTimeOfDay(value: unknown): value is TimeOfDay {
  return typeof value === 'string' && Object.hasOwn(TIMES, value);
}
