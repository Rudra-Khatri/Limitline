export type DriverArchetypeId =
  | 'qualifier'
  | 'tyre-whisperer'
  | 'late-braker'
  | 'rain-master'
  | 'ironman';

export interface DriverArchetypeSpec {
  id: DriverArchetypeId;
  label: string;
  tagline: string;
  bonus: string;
}

export const DRIVER_ARCHETYPES: readonly DriverArchetypeSpec[] = [
  { id: 'qualifier', label: 'Qualifier', tagline: 'Single-lap killer', bonus: '+10% RP from Q1–Q3 sessions' },
  { id: 'tyre-whisperer', label: 'Tyre Whisperer', tagline: 'Long-stint tactician', bonus: '+10% RP on races ≥ 6 laps' },
  { id: 'late-braker', label: 'Late Braker', tagline: 'Apex hunter', bonus: '+10% bonus points morale on overtakes' },
  { id: 'rain-master', label: 'Rain Master', tagline: 'Fearless in spray', bonus: '+15% RP in damp or wet rounds' },
  { id: 'ironman', label: 'Ironman', tagline: 'Consistent finisher', bonus: '+10% principal trust on classified finishes' },
] as const;

export const NATIONALITIES = [
  { code: 'GBR', flag: '🇬🇧', label: 'United Kingdom' },
  { code: 'DEU', flag: '🇩🇪', label: 'Germany' },
  { code: 'ITA', flag: '🇮🇹', label: 'Italy' },
  { code: 'FRA', flag: '🇫🇷', label: 'France' },
  { code: 'ESP', flag: '🇪🇸', label: 'Spain' },
  { code: 'BEL', flag: '🇧🇪', label: 'Belgium' },
  { code: 'NLD', flag: '🇳🇱', label: 'Netherlands' },
  { code: 'AUT', flag: '🇦🇹', label: 'Austria' },
  { code: 'CHE', flag: '🇨🇭', label: 'Switzerland' },
  { code: 'SWE', flag: '🇸🇪', label: 'Sweden' },
  { code: 'FIN', flag: '🇫🇮', label: 'Finland' },
  { code: 'IND', flag: '🇮🇳', label: 'India' },
  { code: 'JPN', flag: '🇯🇵', label: 'Japan' },
  { code: 'AUS', flag: '🇦🇺', label: 'Australia' },
  { code: 'NZL', flag: '🇳🇿', label: 'New Zealand' },
  { code: 'USA', flag: '🇺🇸', label: 'United States' },
  { code: 'CAN', flag: '🇨🇦', label: 'Canada' },
  { code: 'BRA', flag: '🇧🇷', label: 'Brazil' },
  { code: 'MEX', flag: '🇲🇽', label: 'Mexico' },
  { code: 'PRT', flag: '🇵🇹', label: 'Portugal' },
  { code: 'KOR', flag: '🇰🇷', label: 'South Korea' },
  { code: 'ZAF', flag: '🇿🇦', label: 'South Africa' },
] as const;

export type NationalityCode = typeof NATIONALITIES[number]['code'];

export const POPULAR_RACE_NUMBERS = [2, 6, 7, 9, 12, 13, 14, 15, 19, 21, 27, 44] as const;

export interface DriverProfile {
  firstName: string;
  lastName: string;
  code: string;
  number: number;
  nationality: NationalityCode;
  archetype: DriverArchetypeId;
}

export function createDefaultDriverProfile(): DriverProfile {
  return {
    firstName: 'Alex',
    lastName: 'Mercer',
    code: 'MRC',
    number: 27,
    nationality: 'GBR',
    archetype: 'late-braker',
  };
}

export function sanitizeDriverCode(code: string, lastName: string): string {
  const cleaned = code.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  if (cleaned.length === 3) return cleaned;
  const fallback = lastName.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);
  return (cleaned + fallback + 'DRV').slice(0, 3);
}

export function formatDriverFullName(profile: DriverProfile): string {
  const name = `${profile.firstName.trim()} ${profile.lastName.trim()}`.trim();
  return name || 'Driver';
}

export function formatDriverShortName(profile: DriverProfile): string {
  const first = profile.firstName.trim();
  const last = profile.lastName.trim();
  if (first && last) return `${first[0].toUpperCase()}. ${last}`;
  return last || first || 'Driver';
}

export function nationalityMeta(code: NationalityCode) {
  return NATIONALITIES.find(item => item.code === code) ?? NATIONALITIES[0];
}

export function archetypeMeta(id: DriverArchetypeId): DriverArchetypeSpec {
  return DRIVER_ARCHETYPES.find(item => item.id === id) ?? DRIVER_ARCHETYPES[0];
}
