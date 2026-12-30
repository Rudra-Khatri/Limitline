import type { TimeOfDay } from '../core/timeOfDay';
import { DRIVERS, TEAMS } from '../sim/grid';
import { eventFor, type RaceEvent } from '../sim/raceEvents';
import type { EventResult, SessionConfig } from '../sim/simulator';
import { SESSIONS } from '../sim/weekend';
import { CIRCUIT_CATALOG } from '../track/mappedCircuits';
import {
  createDefaultDriverProfile,
  formatDriverFullName,
  formatDriverShortName,
  type DriverProfile,
} from './driverProfile';

export const CAREER_STORAGE_KEY = 'career:paddock:v1';
export const CAREER_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] as const;

export type ChampionshipFormatId = 'sprint' | 'world' | 'grand-tour';
export type RdBranchId = 'aero' | 'powertrain' | 'chassis' | 'pitcrew';

export interface ChampionshipFormatSpec {
  id: ChampionshipFormatId;
  label: string;
  rounds: number;
  tagline: string;
}

export const CHAMPIONSHIP_FORMATS: readonly ChampionshipFormatSpec[] = [
  { id: 'sprint', label: 'Sprint Series', rounds: 6, tagline: 'Fast European & South American dash' },
  { id: 'world', label: 'GT3 World Series', rounds: 12, tagline: 'Signature global championship calendar' },
  { id: 'grand-tour', label: 'Grand Tour', rounds: 18, tagline: 'Full endurance & night-race world tour' },
] as const;

export interface TeamPrincipalMeta {
  principal: string;
  engineer: string;
  sponsor: string;
  targetPosition: number;
  philosophy: string;
}

export const TEAM_META: readonly TeamPrincipalMeta[] = [
  { principal: 'Marco Conti', engineer: 'Lorenzo Ferri', sponsor: 'Scuderia Meridian', targetPosition: 2, philosophy: 'Title or bust in Maranello red' },
  { principal: 'Astrid Lind', engineer: 'Henrik Solberg', sponsor: 'Polaris Logistics', targetPosition: 3, philosophy: 'Precision execution across every stint' },
  { principal: 'Kenji Watanabe', engineer: 'Haruto Aoki', sponsor: 'Kurogane Tech', targetPosition: 4, philosophy: 'Long-stint reliability and surgical strategy' },
  { principal: 'Claire Beaumont', engineer: 'Julien Moreau', sponsor: 'Aéroline Group', targetPosition: 5, philosophy: 'Aero efficiency and clean qualifying laps' },
  { principal: 'Mateo Herrera', engineer: 'Sofia Navarro', sponsor: 'Vértice Energy', targetPosition: 5, philosophy: 'Aggressive pit calls and brave overtakes' },
  { principal: 'Gareth Reid', engineer: 'Callum Brooks', sponsor: 'Kestrel Bank', targetPosition: 6, philosophy: 'Punch above budget on technical circuits' },
  { principal: 'Lukas Novak', engineer: 'Elena Kovacs', sponsor: 'Union Freight', targetPosition: 6, philosophy: 'Consistent points every single weekend' },
  { principal: 'Hannah Weber', engineer: 'Tobias Klein', sponsor: 'Grünwald Bio', targetPosition: 4, philosophy: 'Tyre management and wet-weather pace' },
  { principal: 'Giulia De Luca', engineer: 'Davide Russo', sponsor: 'Viola Atelier', targetPosition: 7, philosophy: 'Develop fast, upset the factory giants' },
  { principal: 'David Mercer', engineer: 'Marcus Cole', sponsor: 'Limitline Factory', targetPosition: 3, philosophy: 'Build a homegrown GT3 dynasty' },
] as const;

export interface CareerRound {
  index: number;
  circuitId: string;
  name: string;
  shortName: string;
  country: string;
  lengthM: number;
  format: 'sprint' | 'feature' | 'endurance';
  laps: number;
  timeOfDay: TimeOfDay;
  wetness: number;
  weatherLabel: 'Dry' | 'Damp' | 'Wet';
  completed: boolean;
  winnerDriverId?: number;
  playerFinish?: number;
  playerPoints?: number;
  fastestLapDriverId?: number;
  poleDriverId?: number;
}

export interface DriverSeasonStats {
  points: number;
  wins: number;
  podiums: number;
  poles: number;
  fastestLaps: number;
  dnfs: number;
  starts: number;
  bestFinish: number;
}

export interface RdBranchState {
  level: number; // 0..3
  costBase: number;
}

export interface RdTreeState {
  aero: RdBranchState;
  powertrain: RdBranchState;
  chassis: RdBranchState;
  pitcrew: RdBranchState;
}

export interface RdBranchMeta {
  id: RdBranchId;
  label: string;
  effect: string;
  icon: 'wing' | 'bolt' | 'tyre' | 'clock';
}

export const RD_BRANCHES: readonly RdBranchMeta[] = [
  { id: 'aero', label: 'Aero Package', effect: 'Cornering downforce & front bite (+development)', icon: 'wing' },
  { id: 'powertrain', label: 'Powertrain Map', effect: 'Straight-line drive & shift sharpness (+development)', icon: 'bolt' },
  { id: 'chassis', label: 'Chassis & Tyres', effect: 'Reduced degradation & kerb stability', icon: 'tyre' },
  { id: 'pitcrew', label: 'Pit Crew Drills', effect: 'Faster wheel-gun cycles & fewer errors', icon: 'clock' },
] as const;

export interface CareerObjective {
  id: string;
  label: string;
  target: number;
  progress: number;
  rewardRp: number;
  completed: boolean;
}

export interface CareerLogEntry {
  id: string;
  season: number;
  round: number;
  type: 'signing' | 'race' | 'podium' | 'win' | 'rd' | 'rival' | 'season' | 'contract';
  headline: string;
  detail: string;
}

export interface ContractOffer {
  teamIndex: number;
  role: 'Lead Driver' | 'Factory Seat' | 'Development Seat';
  targetPosition: number;
  bonusRp: number;
  reason: string;
}

export interface CareerState {
  version: 1;
  seed: number;
  seedCode: string;
  format: ChampionshipFormatId;
  carId: string;
  teamIndex: number;
  season: number;
  roundIndex: number;
  phase: number; // 0..6 matching SESSIONS; 7 = round complete debrief
  baseLaps: number;
  difficulty: number;
  fullDuration: boolean;
  voiceRadio: boolean;
  radioSfx: boolean;
  driver: DriverProfile;
  calendar: CareerRound[];
  rivalDriverId: number;
  rivalForm: number[]; // per-driver form multiplier 0.92..1.07
  grid: number[];
  results: EventResult[];
  previousLabel?: string;
  stats: DriverSeasonStats[];
  researchPoints: number;
  rd: RdTreeState;
  trust: number; // 0..100
  morale: number; // 0..100
  reputation: number; // 0..100
  sponsorTarget: number;
  objectives: CareerObjective[];
  journal: CareerLogEntry[];
  teammateH2H: { player: number; teammate: number };
  careerTotals: { seasons: number; titles: number; wins: number; podiums: number; poles: number; starts: number; points: number };
  offers: ContractOffer[];
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateSeed(): number {
  return (Math.floor(Math.random() * 0xffffffff) ^ Date.now()) >>> 0;
}

export function formatSeedCode(seed: number): string {
  const hex = (seed >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `GT3-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

const SPRINT_POOL = ['red-bull-ring', 'district-10', 'district-07', 'district-09', 'district-26', 'district-22'];
const WORLD_CORE = [
  'red-bull-ring', 'district-11', 'district-25', 'district-07', 'district-09', 'district-10',
  'district-30', 'district-05', 'district-12', 'district-22', 'district-28',
];
const WORLD_WILDCARDS = ['district-26', 'district-24', 'district-06', 'district-23', 'district-27', 'district-29', 'albert-park', 'buddh'];
const NIGHT_PREFERRED = new Set(['district-12', 'district-13', 'district-14', 'district-15', 'district-18']);
const DUSK_PREFERRED = new Set(['district-08', 'district-13', 'district-22', 'district-26', 'district-28']);
const WET_LIKELY = new Set(['district-09', 'district-07', 'district-05', 'district-22', 'district-28', 'district-30', 'red-bull-ring']);

function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function buildSeededCalendar(format: ChampionshipFormatId, baseLaps: number, seed: number): CareerRound[] {
  const rng = mulberry32(seed ^ 0x2c1b3c6d);
  let ids: string[];
  if (format === 'sprint') {
    ids = [...shuffle(SPRINT_POOL.slice(0, -1), rng), SPRINT_POOL[SPRINT_POOL.length - 1]];
  } else if (format === 'world') {
    const base = [...WORLD_CORE];
    // Swap 2 core rounds with rotating wildcard venues so every career feels fresh.
    const swaps = shuffle(WORLD_WILDCARDS, rng).slice(0, 2);
    const swapSlots = shuffle([1, 2, 6, 10], rng).slice(0, 2);
    swapSlots.forEach((slot, i) => { base[slot] = swaps[i]; });
    ids = [...shuffle(base, rng), 'district-13'];
  } else {
    const others = CIRCUIT_CATALOG.map(c => c.id).filter(id => id !== 'district-13' && id !== 'red-bull-ring');
    ids = ['red-bull-ring', ...shuffle(others, rng).slice(0, 16), 'district-13'];
  }

  return ids.map((id, index) => {
    const info = CIRCUIT_CATALOG.find(c => c.id === id) ?? CIRCUIT_CATALOG[0];
    const roll = rng();
    const wetness = WET_LIKELY.has(id)
      ? (roll > 0.72 ? 0.68 : roll > 0.44 ? 0.34 : 0)
      : (roll > 0.88 ? 0.62 : roll > 0.74 ? 0.3 : 0);
    const timeOfDay: TimeOfDay = NIGHT_PREFERRED.has(id)
      ? (rng() > 0.15 ? 'night' : 'golden-hour')
      : DUSK_PREFERRED.has(id) && rng() > 0.35
        ? 'golden-hour'
        : (rng() > 0.82 ? 'golden-hour' : 'daylight');
    const isFinale = index === ids.length - 1;
    const isEndurance = isFinale || (index > 0 && (index + 1) % 4 === 0 && format !== 'sprint');
    const isSprint = !isEndurance && index % 3 === 1 && format !== 'sprint';
    const roundFormat: CareerRound['format'] = isEndurance ? 'endurance' : isSprint ? 'sprint' : 'feature';
    const laps = Math.min(44, Math.max(2, Math.round(
      baseLaps * (roundFormat === 'endurance' ? 1.5 : roundFormat === 'sprint' ? 0.75 : 1),
    )));
    return {
      index,
      circuitId: info.id,
      name: info.name,
      shortName: info.shortName,
      country: info.country,
      lengthM: info.lengthM,
      format: roundFormat,
      laps,
      timeOfDay,
      wetness,
      weatherLabel: wetness >= 0.55 ? 'Wet' : wetness > 0 ? 'Damp' : 'Dry',
      completed: false,
    };
  });
}

function emptyStats(): DriverSeasonStats {
  return { points: 0, wins: 0, podiums: 0, poles: 0, fastestLaps: 0, dnfs: 0, starts: 0, bestFinish: 20 };
}

function pickRival(teamIndex: number, rng: () => number): number {
  const candidates = DRIVERS.filter(d => d.team !== teamIndex).map(d => d.id);
  const biasTeam = Math.max(0, Math.min(TEAMS.length - 1, teamIndex + (rng() > 0.5 ? -1 : 1)));
  const neighbor = candidates.filter(id => DRIVERS[id].team === biasTeam);
  const pool = neighbor.length ? neighbor : candidates;
  return pool[Math.floor(rng() * pool.length)];
}

function buildObjectives(teamIndex: number, format: ChampionshipFormatId, rng: () => number): CareerObjective[] {
  const meta = TEAM_META[teamIndex];
  const scale = format === 'sprint' ? 0.55 : format === 'grand-tour' ? 1.45 : 1;
  const targetPts = Math.max(25, Math.round((20 - meta.targetPosition * 1.9) * 10 * scale));
  const targetPodiums = Math.max(1, Math.round((meta.targetPosition <= 3 ? 4 : meta.targetPosition <= 5 ? 2 : 1) * scale));
  const beatRival = Math.round(2 + rng() * 2);
  return [
    { id: 'points', label: `Score ${targetPts} championship points`, target: targetPts, progress: 0, rewardRp: 120, completed: false },
    { id: 'podiums', label: `Finish on the podium ${targetPodiums}×`, target: targetPodiums, progress: 0, rewardRp: 90, completed: false },
    { id: 'teammate', label: `Outfinish teammate in ${beatRival} rounds`, target: beatRival, progress: 0, rewardRp: 75, completed: false },
  ];
}

export interface CreateCareerOptions {
  carId: string;
  teamIndex: number;
  format?: ChampionshipFormatId;
  baseLaps?: number;
  difficulty?: number;
  fullDuration?: boolean;
  seed?: number;
  driver?: DriverProfile;
}

export function createCareerState(options: CreateCareerOptions): CareerState {
  const seed = (options.seed ?? generateSeed()) >>> 0;
  const rng = mulberry32(seed);
  const format = options.format ?? 'world';
  const teamIndex = Math.max(0, Math.min(TEAMS.length - 1, options.teamIndex));
  const baseLaps = Math.min(44, Math.max(2, Math.round(options.baseLaps ?? 6)));
  const driver = options.driver ?? createDefaultDriverProfile();
  const calendar = buildSeededCalendar(format, baseLaps, seed);
  const rivalDriverId = pickRival(teamIndex, rng);
  const rivalForm = DRIVERS.map((_, id) => {
    const teamTier = 1.03 - DRIVERS[id].team * 0.008;
    return Number((teamTier + (rng() - 0.5) * 0.06).toFixed(3));
  });
  const meta = TEAM_META[teamIndex];
  const seedCode = formatSeedCode(seed);
  return {
    version: 1,
    seed,
    seedCode,
    format,
    carId: options.carId,
    teamIndex,
    season: 1,
    roundIndex: 0,
    phase: 0,
    baseLaps,
    difficulty: options.difficulty ?? 0.96,
    fullDuration: Boolean(options.fullDuration),
    voiceRadio: false,
    radioSfx: true,
    driver,
    calendar,
    rivalDriverId,
    rivalForm,
    grid: DRIVERS.map(d => d.id),
    results: [],
    stats: DRIVERS.map(() => emptyStats()),
    researchPoints: 40,
    rd: {
      aero: { level: 0, costBase: 85 },
      powertrain: { level: 0, costBase: 90 },
      chassis: { level: 0, costBase: 80 },
      pitcrew: { level: 0, costBase: 70 },
    },
    trust: 62,
    morale: 70,
    reputation: 45,
    sponsorTarget: meta.targetPosition,
    objectives: buildObjectives(teamIndex, format, rng),
    journal: [
      {
        id: `s1-sign`,
        season: 1,
        round: 1,
        type: 'signing',
        headline: `${formatDriverFullName(driver)} signs for ${TEAMS[teamIndex].name}`,
        detail: `${meta.principal} names #${driver.number} alongside ${DRIVERS[teamIndex * 2].name}. Target: P${meta.targetPosition} or higher. Seed ${seedCode}.`,
      },
      {
        id: `s1-rival`,
        season: 1,
        round: 1,
        type: 'rival',
        headline: `Season rivalry: vs ${DRIVERS[rivalDriverId].name}`,
        detail: `${TEAMS[DRIVERS[rivalDriverId].team].name} emerges as your key benchmark across the ${calendar.length}-round campaign.`,
      },
    ],
    teammateH2H: { player: 0, teammate: 0 },
    careerTotals: { seasons: 0, titles: 0, wins: 0, podiums: 0, poles: 0, starts: 0, points: 0 },
    offers: [],
  };
}

export function getPlayerDriverId(state: Pick<CareerState, 'teamIndex'>): number {
  return state.teamIndex * 2 + 1;
}

export function getTeammateDriverId(state: Pick<CareerState, 'teamIndex'>): number {
  return state.teamIndex * 2;
}

export function getCurrentRound(state: CareerState): CareerRound {
  return state.calendar[Math.min(state.roundIndex, state.calendar.length - 1)];
}

export function getCareerEventId(state: CareerState, round = getCurrentRound(state)): string {
  return eventFor(round.circuitId, state.carId as RaceEvent['car']['id'])?.id ?? eventFor(round.circuitId, 'gt-r')!.id;
}

export function getCareerDevelopmentLevel(state: Pick<CareerState, 'rd'>): number {
  // Feeds existing Simulator SessionConfig.development (0..3 meaningful steps).
  return Math.min(3, Math.floor((state.rd.aero.level + state.rd.powertrain.level + state.rd.chassis.level) / 2));
}

export function getRdUpgradeCost(branch: RdBranchState): number {
  return branch.costBase + branch.level * 45;
}

export function purchaseRdUpgrade(state: CareerState, branchId: RdBranchId): CareerState {
  const branch = state.rd[branchId];
  if (branch.level >= 3) return state;
  const cost = getRdUpgradeCost(branch);
  if (state.researchPoints < cost) return state;
  const meta = RD_BRANCHES.find(b => b.id === branchId)!;
  const nextLevel = branch.level + 1;
  return {
    ...state,
    researchPoints: state.researchPoints - cost,
    morale: Math.min(100, state.morale + 4),
    rd: { ...state.rd, [branchId]: { ...branch, level: nextLevel } },
    journal: [
      {
        id: `s${state.season}-rd-${branchId}-${nextLevel}-${state.journal.length}`,
        season: state.season,
        round: state.roundIndex + 1,
        type: 'rd' as const,
        headline: `${meta.label} Spec ${nextLevel} fitted`,
        detail: `${TEAMS[state.teamIndex].name} unlocked ${meta.label} level ${nextLevel}/3 for ${cost} RP.`,
      },
      ...state.journal,
    ].slice(0, 60),
  };
}

export function getCareerSessionConfig(state: CareerState): SessionConfig | undefined {
  const session = SESSIONS[state.phase];
  const round = getCurrentRound(state);
  if (!session || !round) return undefined;
  const qualifying = state.phase >= 3 && state.phase <= 5;
  const race = state.phase === 6;
  const grid = state.grid.slice(0, state.phase === 4 ? 15 : state.phase === 5 ? 10 : 20);
  return {
    mode: race ? 'race' : qualifying ? 'qualifying' : 'practice',
    team: state.teamIndex,
    aiCount: grid.length - 1,
    aiDifficulty: state.difficulty,
    wetness: round.wetness,
    timeOfDay: round.timeOfDay,
    raceLaps: round.laps,
    startingGrid: grid,
    timed: race ? undefined : { label: session.label, seconds: state.fullDuration ? session.full : session.short },
    programme: true,
    development: getCareerDevelopmentLevel(state),
  };
}

export function careerDriverStandings(state: CareerState) {
  const playerId = getPlayerDriverId(state);
  return DRIVERS.map(driver => ({
    ...driver,
    displayName: driver.id === playerId ? formatDriverShortName(state.driver) : driver.name,
    isPlayer: driver.id === playerId,
    teamName: TEAMS[driver.team].name,
    stats: state.stats[driver.id] ?? emptyStats(),
  })).sort((a, b) =>
    b.stats.points - a.stats.points
    || b.stats.wins - a.stats.wins
    || b.stats.podiums - a.stats.podiums
    || a.stats.bestFinish - b.stats.bestFinish);
}

export function careerConstructorStandings(state: CareerState) {
  return TEAMS.map((team, index) => {
    const d0 = state.stats[index * 2] ?? emptyStats();
    const d1 = state.stats[index * 2 + 1] ?? emptyStats();
    return {
      teamIndex: index,
      name: team.name,
      color: team.color,
      accent: team.accent,
      points: d0.points + d1.points,
      wins: d0.wins + d1.wins,
      podiums: d0.podiums + d1.podiums,
      isPlayerTeam: index === state.teamIndex,
    };
  }).sort((a, b) => b.points - a.points || b.wins - a.wins || b.podiums - a.podiums);
}

export function completeCareerSession(state: CareerState, results: EventResult[]): CareerState {
  const playerId = getPlayerDriverId(state);
  const teammateId = getTeammateDriverId(state);
  const round = getCurrentRound(state);
  const previousLabel = SESSIONS[state.phase]?.label ?? 'Session';
  let phase = state.phase + 1;
  let grid = [...state.grid];
  let researchPoints = state.researchPoints;
  let trust = state.trust;
  let morale = state.morale;
  let reputation = state.reputation;
  const stats = state.stats.map(item => ({ ...item }));
  const calendar = state.calendar.map(item => ({ ...item }));
  const journal = [...state.journal];
  const teammateH2H = { ...state.teammateH2H };
  const careerTotals = { ...state.careerTotals };
  const isRain = round.wetness >= 0.3;
  const rainMult = state.driver.archetype === 'rain-master' && isRain ? 1.15 : 1;

  if (state.phase < 3) {
    if (results.some(row => row.driverId === playerId && row.timeMs !== undefined)) {
      researchPoints += Math.round(30 * rainMult);
    }
  } else if (state.phase < 6) {
    const active = results.map(row => row.driverId);
    grid = [...active, ...grid.filter(id => !active.includes(id))];
    const cutoff = state.phase === 3 ? 15 : 10;
    const hasTime = results.some(row => row.driverId === playerId && row.timeMs !== undefined);
    if (hasTime) {
      const qBonus = state.driver.archetype === 'qualifier' ? 1.1 : 1;
      researchPoints += Math.round(20 * qBonus * rainMult);
    }
    if (state.phase === 5 && active[0] !== undefined) {
      stats[active[0]].poles++;
      calendar[state.roundIndex].poleDriverId = active[0];
      if (active[0] === playerId) {
        careerTotals.poles++;
        trust = Math.min(100, trust + 6);
        reputation = Math.min(100, reputation + 5);
        journal.unshift({
          id: `s${state.season}-r${state.roundIndex + 1}-pole`,
          season: state.season,
          round: state.roundIndex + 1,
          type: 'race',
          headline: `Pole position at ${round.shortName}`,
          detail: `${formatDriverShortName(state.driver)} tops Q3 in ${round.weatherLabel.toLowerCase()} conditions.`,
        });
      }
    }
    if (state.phase < 5 && (!hasTime || !grid.slice(0, cutoff).includes(playerId))) phase = 6;
  } else {
    const classified = results.filter(row => row.timeMs !== undefined && !row.disqualified);
    const dnfIds = results.filter(row => row.timeMs === undefined || row.disqualified).map(r => r.driverId);
    const fastestIdx = Math.min(classified.length - 1, Math.floor(
      mulberry32(state.seed ^ (state.season * 997 + state.roundIndex * 31))() * Math.min(5, classified.length),
    ));
    const fastestDriverId = classified[fastestIdx]?.driverId;

    for (const row of results) {
      stats[row.driverId].starts++;
    }
    dnfIds.forEach(id => { stats[id].dnfs++; });
    classified.forEach((row, index) => {
      const st = stats[row.driverId];
      st.points += CAREER_POINTS[index] ?? 0;
      if (index === 0) st.wins++;
      if (index < 3) st.podiums++;
      if (index + 1 < st.bestFinish) st.bestFinish = index + 1;
      if (row.driverId === fastestDriverId && index < 10) {
        st.points += 1;
        st.fastestLaps++;
      }
    });

    const playerPos = classified.findIndex(row => row.driverId === playerId);
    const matePos = classified.findIndex(row => row.driverId === teammateId);
    if (playerPos >= 0 && (matePos < 0 || playerPos < matePos)) teammateH2H.player++;
    else teammateH2H.teammate++;

    const finishNum = playerPos >= 0 ? playerPos + 1 : 20;
    const ptsEarned = (playerPos >= 0 ? (CAREER_POINTS[playerPos] ?? 0) : 0)
      + (playerPos >= 0 && playerPos < 10 && fastestDriverId === playerId ? 1 : 0);

    const endBonus = state.driver.archetype === 'tyre-whisperer' && round.laps >= 6 ? 1.1 : 1;
    researchPoints += Math.round((30 + ptsEarned * 2.5) * endBonus * rainMult);
    careerTotals.starts++;
    careerTotals.points += ptsEarned;
    if (playerPos === 0) careerTotals.wins++;
    if (playerPos >= 0 && playerPos < 3) careerTotals.podiums++;

    const ironBonus = state.driver.archetype === 'ironman' && playerPos >= 0 ? 1.1 : 1;
    const deltaTrust = playerPos < 0 ? -7 : finishNum <= state.sponsorTarget ? Math.round(7 * ironBonus) : finishNum <= 10 ? 2 : -4;
    trust = Math.max(0, Math.min(100, trust + deltaTrust));
    morale = Math.max(0, Math.min(100, morale + (playerPos === 0 ? 10 : finishNum <= 3 ? 6 : finishNum <= 10 ? 2 : -5)));
    reputation = Math.max(0, Math.min(100, reputation + (playerPos === 0 ? 8 : finishNum <= 3 ? 5 : finishNum <= 10 ? 2 : -1)));

    calendar[state.roundIndex] = {
      ...round,
      completed: true,
      winnerDriverId: classified[0]?.driverId,
      playerFinish: playerPos >= 0 ? finishNum : undefined,
      playerPoints: ptsEarned,
      fastestLapDriverId: fastestDriverId,
    };

    const type: CareerLogEntry['type'] = playerPos === 0 ? 'win' : playerPos >= 0 && playerPos < 3 ? 'podium' : 'race';
    journal.unshift({
      id: `s${state.season}-r${state.roundIndex + 1}-gp`,
      season: state.season,
      round: state.roundIndex + 1,
      type,
      headline: playerPos < 0
        ? `DNF at ${round.shortName}`
        : playerPos === 0
          ? `Victory at ${round.shortName}!`
          : `P${finishNum} at ${round.shortName}`,
      detail: `${ptsEarned} pts · Winner: ${classified[0] ? (classified[0].driverId === playerId ? formatDriverShortName(state.driver) : DRIVERS[classified[0].driverId].name) : '—'}.`,
    });
    phase = 7;
  }

  let updated: CareerState = {
    ...state,
    phase,
    grid,
    results,
    previousLabel,
    stats,
    calendar,
    researchPoints,
    trust,
    morale,
    reputation,
    teammateH2H,
    careerTotals,
    journal: journal.slice(0, 60),
  };

  updated = refreshObjectives(updated);
  if (phase === 7 && state.roundIndex >= state.calendar.length - 1) {
    updated = { ...updated, offers: generateContractOffers(updated) };
  }
  return updated;
}

/**
 * Generates realistic classified results for a simulated round (used when skipping directly to the next round).
 */
export function simulateRoundResults(state: CareerState, playerBoost = 0): EventResult[] {
  const rng = mulberry32(state.seed ^ Math.imul(state.season * 131 + state.roundIndex + 1, 0x9e3779b1));
  const playerId = getPlayerDriverId(state);
  const devBonus = getCareerDevelopmentLevel(state) * 0.015;
  const scored = DRIVERS.map(driver => {
    const isPlayer = driver.id === playerId;
    const form = isPlayer ? (1.0 + devBonus + playerBoost + (state.difficulty - 0.96) * -0.15) : (state.rivalForm[driver.id] ?? 1);
    const dnf = rng() < (isPlayer ? 0.04 : 0.06);
    const pace = form + (rng() - 0.5) * 0.075;
    return { driverId: driver.id, dnf, pace };
  }).sort((a, b) => Number(a.dnf) - Number(b.dnf) || b.pace - a.pace);

  const baseMs = 92_000 + state.roundIndex * 1400;
  return scored.map((entry, idx) => (
    entry.dnf
      ? { driverId: entry.driverId }
      : { driverId: entry.driverId, timeMs: baseMs * state.calendar[state.roundIndex].laps + idx * 1420 + Math.round(rng() * 800) }
  ));
}

function refreshObjectives(state: CareerState): CareerState {
  const playerId = getPlayerDriverId(state);
  const pStats = state.stats[playerId] ?? emptyStats();
  let researchPoints = state.researchPoints;
  const objectives = state.objectives.map(obj => {
    if (obj.completed) return obj;
    const progress = obj.id === 'points' ? pStats.points
      : obj.id === 'podiums' ? pStats.podiums
        : state.teammateH2H.player;
    const done = progress >= obj.target;
    if (done) researchPoints += obj.rewardRp;
    return { ...obj, progress: Math.min(obj.target, progress), completed: done };
  });
  return { ...state, researchPoints, objectives };
}

export function generateContractOffers(state: CareerState): ContractOffer[] {
  const standing = careerDriverStandings(state);
  const playerRank = standing.findIndex(d => d.isPlayer) + 1;
  const offers: ContractOffer[] = [
    {
      teamIndex: state.teamIndex,
      role: playerRank <= 3 ? 'Lead Driver' : 'Factory Seat',
      targetPosition: Math.max(1, TEAM_META[state.teamIndex].targetPosition - (playerRank <= 3 ? 1 : 0)),
      bonusRp: state.trust >= 70 ? 80 : 40,
      reason: state.trust >= 70 ? 'Contract renewal with upgraded R&D budget' : 'Team extends seat for another campaign',
    },
  ];
  const candidateIdx = Math.max(0, Math.min(TEAMS.length - 1, playerRank <= 3 ? 0 : playerRank <= 6 ? 1 : Math.min(TEAMS.length - 1, state.teamIndex + 1)));
  if (candidateIdx !== state.teamIndex) {
    offers.push({
      teamIndex: candidateIdx,
      role: playerRank <= 3 ? 'Factory Seat' : 'Development Seat',
      targetPosition: TEAM_META[candidateIdx].targetPosition,
      bonusRp: playerRank <= 3 ? 110 : 50,
      reason: playerRank <= 3 ? 'Championship contender bids for your signature' : 'Fresh engineering reset with a rival outfit',
    });
  }
  const altIdx = (state.teamIndex + 3) % TEAMS.length;
  if (!offers.some(o => o.teamIndex === altIdx)) {
    offers.push({
      teamIndex: altIdx,
      role: 'Lead Driver',
      targetPosition: TEAM_META[altIdx].targetPosition,
      bonusRp: 65,
      reason: `${TEAM_META[altIdx].principal} wants you leading their GT3 project`,
    });
  }
  return offers;
}

export function advanceCareer(state: CareerState, nextTeamIndex = state.teamIndex, nextCarId = state.carId): CareerState {
  if (state.roundIndex < state.calendar.length - 1) {
    return {
      ...state,
      roundIndex: state.roundIndex + 1,
      phase: 0,
      grid: DRIVERS.map(d => d.id),
      results: [],
      previousLabel: undefined,
    };
  }
  // End of season -> promote to next season with fresh seeded calendar twist!
  const standings = careerDriverStandings(state);
  const wonTitle = standings[0]?.isPlayer ?? false;
  const finishPos = standings.findIndex(d => d.isPlayer) + 1;
  const nextSeason = state.season + 1;
  const newSeed = (state.seed + Math.imul(nextSeason, 0x45d9f3b)) >>> 0;
  const rng = mulberry32(newSeed);
  const teamChanged = nextTeamIndex !== state.teamIndex;
  const careerTotals = {
    ...state.careerTotals,
    seasons: state.careerTotals.seasons + 1,
    titles: state.careerTotals.titles + (wonTitle ? 1 : 0),
  };
  const chosenOffer = state.offers.find(o => o.teamIndex === nextTeamIndex);
  const meta = TEAM_META[nextTeamIndex];
  const calendar = buildSeededCalendar(state.format, state.baseLaps, newSeed);
  return {
    ...state,
    season: nextSeason,
    seedCode: formatSeedCode(newSeed),
    teamIndex: nextTeamIndex,
    carId: nextCarId,
    roundIndex: 0,
    phase: 0,
    calendar,
    rivalDriverId: pickRival(nextTeamIndex, rng),
    grid: DRIVERS.map(d => d.id),
    results: [],
    previousLabel: undefined,
    stats: DRIVERS.map(() => emptyStats()),
    researchPoints: state.researchPoints + (chosenOffer?.bonusRp ?? 50),
    rd: teamChanged ? {
      aero: { level: 0, costBase: 85 },
      powertrain: { level: 0, costBase: 90 },
      chassis: { level: 0, costBase: 80 },
      pitcrew: { level: 0, costBase: 70 },
    } : state.rd,
    trust: teamChanged ? 65 : Math.min(100, state.trust + (wonTitle ? 15 : 5)),
    sponsorTarget: chosenOffer?.targetPosition ?? meta.targetPosition,
    objectives: buildObjectives(nextTeamIndex, state.format, rng),
    teammateH2H: { player: 0, teammate: 0 },
    careerTotals,
    offers: [],
    journal: [
      {
        id: `s${nextSeason}-start`,
        season: nextSeason,
        round: 1,
        type: 'season' as const,
        headline: wonTitle ? `Season ${state.season} World Champion!` : `Season ${state.season} complete (P${finishPos})`,
        detail: `${teamChanged ? `Signed with ${TEAMS[nextTeamIndex].name}` : `Renewed with ${TEAMS[nextTeamIndex].name}`} for Season ${nextSeason}. Target: P${chosenOffer?.targetPosition ?? meta.targetPosition}.`,
      },
      ...state.journal,
    ].slice(0, 60),
  };
}
