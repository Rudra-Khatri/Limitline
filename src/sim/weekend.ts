import { DRIVERS, TEAMS } from './grid';
import { eventFor, resolveRaceEvent } from './raceEvents';
import type { EventResult, SessionConfig } from './simulator';

export const SESSIONS = [
  { label: 'Free Practice 1', short: 300, full: 3600 },
  { label: 'Free Practice 2', short: 300, full: 3600 },
  { label: 'Free Practice 3', short: 300, full: 3600 },
  { label: 'Qualifying · Q1', short: 360, full: 1080 },
  { label: 'Qualifying · Q2', short: 300, full: 900 },
  { label: 'Qualifying · Q3', short: 300, full: 720 },
  { label: 'Grand Prix', short: 0, full: 0 },
] as const;

const CALENDAR = [
  { circuit: 'red-bull-ring', wetness: 0 },
  { circuit: 'albert-park', wetness: 0.35 },
  { circuit: 'buddh', wetness: 0.64 },
];
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

function calendarEvent(event: string, round: number): string {
  const { car } = resolveRaceEvent(event);
  return eventFor(CALENDAR[round].circuit, car.id)!.id;
}

export interface Weekend {
  career: boolean;
  team: number;
  season: number;
  round: number;
  phase: number;
  event: string;
  wetness: number;
  timeOfDay?: SessionConfig['timeOfDay'];
  distance: number;
  difficulty: number;
  fullDuration: boolean;
  grid: number[];
  results: EventResult[];
  previousLabel?: string;
  points: number[];
  research: number;
  development: number;
}

export function createWeekend(career: boolean, team: number, event: string, distance: number, difficulty: number,
  fullDuration: boolean): Weekend {
  return {
    career, team, season: 1, round: 0, phase: 0, event: career ? calendarEvent(event, 0) : event, wetness: 0,
    distance, difficulty, fullDuration, grid: DRIVERS.map(driver => driver.id), results: [],
    points: DRIVERS.map(() => 0), research: 0, development: 0,
  };
}

export function getWeekendSession(weekend: Weekend): SessionConfig | undefined {
  const phase = SESSIONS[weekend.phase];
  if (!phase) return;
  const qualifying = weekend.phase >= 3 && weekend.phase <= 5;
  const race = weekend.phase === 6;
  const grid = weekend.grid.slice(0, weekend.phase === 4 ? 15 : weekend.phase === 5 ? 10 : 20);
  return {
    mode: race ? 'race' : qualifying ? 'qualifying' : 'practice',
    team: weekend.team,
    aiCount: grid.length - 1,
    aiDifficulty: weekend.difficulty,
    wetness: weekend.wetness,
    timeOfDay: weekend.timeOfDay ?? 'daylight',
    raceLaps: weekend.distance,
    startingGrid: grid,
    timed: race ? undefined : { label: phase.label, seconds: weekend.fullDuration ? phase.full : phase.short },
    programme: true,
    development: weekend.development,
  };
}

export function completeWeekendSession(weekend: Weekend, results: EventResult[]): Weekend {
  const player = weekend.team * 2 + 1;
  const previousLabel = SESSIONS[weekend.phase].label;
  let phase = weekend.phase + 1;
  let grid = weekend.grid;
  const points = [...weekend.points];
  let research = weekend.research;
  if (weekend.phase < 3) {
    if (results.some(row => row.driverId === player && row.timeMs !== undefined)) research += 25;
  } else if (weekend.phase < 6) {
    const active = results.map(row => row.driverId);
    grid = [...active, ...grid.filter(id => !active.includes(id))];
    const cutoff = weekend.phase === 3 ? 15 : 10;
    const hasTime = results.some(row => row.driverId === player && row.timeMs !== undefined);
    if (weekend.phase < 5 && (!hasTime || !grid.slice(0, cutoff).includes(player))) phase = 6;
    if (hasTime) research += 15;
  } else {
    const classified = results.filter(row => row.timeMs !== undefined && !row.disqualified);
    classified.forEach((row, index) => { points[row.driverId] += POINTS[index] ?? 0; });
    const playerPosition = classified.findIndex(row => row.driverId === player);
    if (playerPosition >= 0) research += 25 + (POINTS[playerPosition] ?? 0) * 2;
  }
  return { ...weekend, phase, grid, results, previousLabel, points, research };
}

export function nextCareerRound(weekend: Weekend, team = weekend.team): Weekend {
  const round = (weekend.round + 1) % CALENDAR.length;
  const season = weekend.season + Number(round === 0);
  return {
    ...weekend, team, season, round, phase: 0, event: calendarEvent(weekend.event, round), wetness: CALENDAR[round].wetness,
    grid: DRIVERS.map(driver => driver.id), results: [], previousLabel: undefined,
    points: round === 0 ? DRIVERS.map(() => 0) : weekend.points,
    development: team === weekend.team ? weekend.development : 0,
  };
}

export function constructorStandings(weekend: Weekend) {
  return TEAMS.map((team, index) => ({ name: team.name, points: weekend.points[index * 2] + weekend.points[index * 2 + 1] }))
    .sort((a, b) => b.points - a.points);
}

export const CAREER_ROUNDS = CALENDAR.length;
