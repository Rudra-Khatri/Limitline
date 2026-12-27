export const TEAMS = [
  { name: 'Rosso Veloce', color: 0xb91c1c, accent: 0xfef08a, drivers: ['L. Bellini', 'C. Leclercq'] },
  { name: 'Northstar Racing', color: 0x1d4ed8, accent: 0xf8fafc, drivers: ['K. Lindqvist', 'E. Nyström'] },
  { name: 'Mizuki Motorsport', color: 0x0f766e, accent: 0xfbbf24, drivers: ['M. Sato', 'T. Takahashi'] },
  { name: 'Orbe Grand Prix', color: 0x374151, accent: 0x38bdf8, drivers: ['A. Moreau', 'L. Marchand'] },
  { name: 'Vértice GP', color: 0x9333ea, accent: 0xf43f5e, drivers: ['R. Alvarez', 'D. Costa'] },
  { name: 'Kestrel Engineering', color: 0x0369a1, accent: 0xfde047, drivers: ['J. Vance', 'M. Campbell'] },
  { name: 'Apex Union', color: 0xea580c, accent: 0x18181b, drivers: ['P. Kovač', 'A. Meyer'] },
  { name: 'Grünwald Sport', color: 0x15803d, accent: 0xecfeff, drivers: ['N. Becker', 'S. Diallo'] },
  { name: 'Viola Corse', color: 0x4338ca, accent: 0xfbbf24, drivers: ['F. Rossi', 'G. Ricci'] },
  { name: 'Limitline Works', color: 0x5c1118, accent: 0xe10600, drivers: ['S. Hayes', 'I. Park'] },
] as const;

export const DEFAULT_TEAM = TEAMS.length - 1;
export const getGridOffset = (slot: number): number => slot % 2 === 0 ? -3 : 3;
export const DRIVERS = TEAMS.flatMap((team, index) =>
  team.drivers.map((name, seat) => ({ id: index * 2 + seat, team: index, name, color: team.color, accent: team.accent })));

export function buildGrid(opponents: number, team: number, orderedIds?: readonly number[]) {
  const playerId = team * 2 + 1;
  const ids = [...new Set([...(orderedIds ?? []), ...DRIVERS.map(d => d.id)])];
  const entries = ids.map(id => DRIVERS[id]).filter(driver => driver && driver.id !== playerId).slice(0, opponents);
  const grid = [...entries, DRIVERS[playerId]];
  if (orderedIds) grid.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  return grid;
}
