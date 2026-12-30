import { describe, expect, it } from 'vitest';
import { RaceRadioDirector } from '../src/audio/raceRadio';
import {
  advanceCareer,
  buildSeededCalendar,
  careerConstructorStandings,
  careerDriverStandings,
  CAREER_POINTS,
  CAREER_STORAGE_KEY,
  CHAMPIONSHIP_FORMATS,
  completeCareerSession,
  createCareerState,
  formatSeedCode,
  getCareerDevelopmentLevel,
  getCareerEventId,
  getCareerSessionConfig,
  getPlayerDriverId,
  getRdUpgradeCost,
  purchaseRdUpgrade,
  simulateRoundResults,
} from '../src/career/careerState';
import {
  createDefaultDriverProfile,
  formatDriverFullName,
  formatDriverShortName,
  HELMET_PATTERNS,
  HELMET_PRESETS,
  MPFB2_MORPH_SPECS,
  sanitizeDriverCode,
} from '../src/career/driverProfile';
import {
  countRadioMessages,
  formatRadioText,
  getRadioByCategory,
  RADIO_CATEGORY_LABELS,
  RADIO_LIBRARY,
  type RadioCategory,
} from '../src/career/radioLibrary';
import { storage } from '../src/core/storage';
import { DRIVERS, TEAMS } from '../src/sim/grid';
import { RACE_EVENTS, resolveRaceEvent } from '../src/sim/raceEvents';
import { CIRCUIT_CATALOG } from '../src/track/mappedCircuits';

describe('GT3 Driver Career — The Paddock', () => {
  it('generates deterministic unique seeded calendars across 6/12/18-round formats', () => {
    const validIds = new Set<string>(CIRCUIT_CATALOG.map(c => c.id));
    for (const fmt of CHAMPIONSHIP_FORMATS) {
      const a = buildSeededCalendar(fmt.id, 6, 0x1234abcd);
      const b = buildSeededCalendar(fmt.id, 6, 0x1234abcd);
      const c = buildSeededCalendar(fmt.id, 6, 0x9876fedc);
      expect(a).toHaveLength(fmt.rounds);
      expect(a.map(r => r.circuitId)).toEqual(b.map(r => r.circuitId));
      expect(a.map(r => r.circuitId)).not.toEqual(c.map(r => r.circuitId));
      for (const round of a) {
        expect(validIds.has(round.circuitId)).toBe(true);
        expect(round.laps).toBeGreaterThanOrEqual(2);
        expect(round.laps).toBeLessThanOrEqual(44);
      }
      // Every round resolves cleanly to a real RaceEvent
      const state = createCareerState({ carId: 'mercedes-amg-gt3', teamIndex: 2, format: fmt.id, seed: 42 });
      for (const round of state.calendar) {
        const eventId = getCareerEventId(state, round);
        expect(resolveRaceEvent(eventId).id).toBe(eventId);
      }
    }
    expect(formatSeedCode(0x00ab12cd)).toBe('GT3-00AB-12CD');
  });

  it('supports every GT3 vehicle in the roster at season start', () => {
    const carIds = [...new Set(RACE_EVENTS.map(ev => ev.car.id))];
    expect(carIds.length).toBeGreaterThanOrEqual(17);
    for (const carId of carIds) {
      const career = createCareerState({ carId, teamIndex: 0, format: 'sprint', seed: 101 });
      const evId = getCareerEventId(career);
      expect(resolveRaceEvent(evId).car.id).toBe(carId);
    }
  });

  it('runs a full weekend progression with Q1/Q2/Q3 cutoffs, points, stats & fastest-lap bonus', () => {
    let state = createCareerState({ carId: 'porsche-992-gt3-r', teamIndex: 9, format: 'sprint', baseLaps: 6, seed: 777 });
    const playerId = getPlayerDriverId(state);

    // FP1..FP3 timed practice award RP
    const startRp = state.researchPoints;
    for (let p = 0; p < 3; p++) {
      const cfg = getCareerSessionConfig(state)!;
      expect(cfg.mode).toBe('practice');
      expect(cfg.programme).toBe(true);
      state = completeCareerSession(state, [{ driverId: playerId, timeMs: 88_500 }]);
    }
    expect(state.researchPoints).toBeGreaterThan(startRp);
    expect(state.phase).toBe(3);

    // Q1 -> Q2 -> Q3 advancing player to pole
    const fullGrid = DRIVERS.map(d => d.id).filter(id => id !== playerId);
    state = completeCareerSession(state, [playerId, ...fullGrid].map((id, i) => ({ driverId: id, timeMs: 87_000 + i * 120 })));
    expect(state.phase).toBe(4);
    expect(getCareerSessionConfig(state)!.aiCount).toBe(14);
    state = completeCareerSession(state, [playerId, ...fullGrid.slice(0, 14)].map((id, i) => ({ driverId: id, timeMs: 86_500 + i * 110 })));
    expect(state.phase).toBe(5);
    expect(getCareerSessionConfig(state)!.aiCount).toBe(9);
    state = completeCareerSession(state, [playerId, ...fullGrid.slice(0, 9)].map((id, i) => ({ driverId: id, timeMs: 86_000 + i * 100 })));
    expect(state.phase).toBe(6);
    expect(state.stats[playerId].poles).toBe(1);
    expect(state.careerTotals.poles).toBe(1);

    // Grand Prix finish P1
    const raceResults = [playerId, ...fullGrid].map((id, i) => ({ driverId: id, timeMs: 520_000 + i * 1500 }));
    state = completeCareerSession(state, raceResults);
    expect(state.phase).toBe(7);
    expect(state.stats[playerId].wins).toBe(1);
    expect(state.stats[playerId].podiums).toBe(1);
    expect(state.stats[playerId].points).toBeGreaterThanOrEqual(CAREER_POINTS[0]);
    expect(state.stats[playerId].points).toBeLessThanOrEqual(CAREER_POINTS[0] + 1);
    expect(state.teammateH2H.player).toBe(1);
    expect(state.calendar[0].completed).toBe(true);
    expect(state.calendar[0].playerFinish).toBe(1);

    const ds = careerDriverStandings(state);
    const cs = careerConstructorStandings(state);
    expect(ds[0].isPlayer).toBe(true);
    expect(cs.length).toBe(TEAMS.length);
  });

  it('skips directly to the race when knocked out in Q1', () => {
    let state = createCareerState({ carId: 'bmw-m4-gt3-evo', teamIndex: 4, format: 'sprint', seed: 55 });
    const playerId = getPlayerDriverId(state);
    state = { ...state, phase: 3 };
    const others = DRIVERS.map(d => d.id).filter(id => id !== playerId);
    // Player finishes P18 in Q1
    const q1Order = [...others.slice(0, 17), playerId, ...others.slice(17)];
    state = completeCareerSession(state, q1Order.map((id, i) => ({ driverId: id, timeMs: 90_000 + i * 200 })));
    expect(state.phase).toBe(6);
  });

  it('upgrades the 4-branch R&D tree and feeds Simulator development level', () => {
    let state = createCareerState({ carId: 'gt-r', teamIndex: 3, format: 'sprint', seed: 9 });
    state = { ...state, researchPoints: 500 };
    const cost0 = getRdUpgradeCost(state.rd.aero);
    state = purchaseRdUpgrade(state, 'aero');
    expect(state.rd.aero.level).toBe(1);
    expect(state.researchPoints).toBe(500 - cost0);
    state = purchaseRdUpgrade(state, 'powertrain');
    expect(getCareerDevelopmentLevel(state)).toBe(1);
    state = purchaseRdUpgrade(state, 'aero');
    state = purchaseRdUpgrade(state, 'aero');
    expect(state.rd.aero.level).toBe(3);
    // Cannot exceed level 3
    const rpAfterMax = state.researchPoints;
    state = purchaseRdUpgrade(state, 'aero');
    expect(state.researchPoints).toBe(rpAfterMax);
  });

  it('completes a full season, produces contract offers, and advances cleanly into Season 2', () => {
    let state = createCareerState({ carId: 'audi-r8-lms-evo', teamIndex: 9, format: 'sprint', seed: 2026 });
    const prevSeedCode = state.seedCode;
    for (let r = 0; r < state.calendar.length; r++) {
      const results = simulateRoundResults(state, 0.08);
      state = completeCareerSession({ ...state, phase: 6 }, results);
      if (r < state.calendar.length - 1) state = advanceCareer(state);
    }
    expect(state.offers.length).toBeGreaterThanOrEqual(2);
    const chosenTeam = state.offers.find(o => o.teamIndex !== state.teamIndex)?.teamIndex ?? state.teamIndex;
    const season2 = advanceCareer(state, chosenTeam, 'ferrari-296-gt3');
    expect(season2.season).toBe(2);
    expect(season2.seedCode).not.toBe(prevSeedCode);
    expect(season2.roundIndex).toBe(0);
    expect(season2.phase).toBe(0);
    expect(season2.carId).toBe('ferrari-296-gt3');
    expect(season2.careerTotals.seasons).toBe(1);
    expect(season2.stats.every(s => s.points === 0)).toBe(true);
    if (chosenTeam !== state.teamIndex) expect(season2.rd.aero.level).toBe(0);
  });

  it('persists Driver Maker profile, MPFB2 morph mappings, and helmet design via storage', async () => {
    const profile = createDefaultDriverProfile();
    expect(sanitizeDriverCode('a1b', 'Verstappen')).toBe('ABV');
    expect(formatDriverFullName(profile)).toBe('Alex Mercer');
    expect(formatDriverShortName(profile)).toBe('A. Mercer');
    expect(MPFB2_MORPH_SPECS.length).toBe(12);
    for (const spec of MPFB2_MORPH_SPECS) {
      expect(spec.mpfb2Target.length).toBeGreaterThan(3);
      expect(spec.key in profile.faceMorphs).toBe(true);
    }
    expect(HELMET_PATTERNS.length).toBe(6);
    expect(HELMET_PRESETS.length).toBe(6);

    const saved = createCareerState({ carId: 'mclaren-720s-gt3', teamIndex: 1, driver: { ...profile, number: 88 } });
    await storage.setKV(CAREER_STORAGE_KEY, saved);
    const loaded = await storage.getKV<typeof saved>(CAREER_STORAGE_KEY);
    expect(loaded?.driver.number).toBe(88);
    expect(loaded?.seedCode).toBe(saved.seedCode);
  });

  it('ships 250+ unique authentic GT3 radio messages across all 18 categories', () => {
    const total = countRadioMessages();
    expect(total).toBeGreaterThanOrEqual(250);
    expect(total).toBe(RADIO_LIBRARY.length);
    const ids = new Set(RADIO_LIBRARY.map(m => m.id));
    const texts = new Set(RADIO_LIBRARY.map(m => m.text));
    expect(ids.size).toBe(total);
    expect(texts.size).toBe(total);
    for (const cat of Object.keys(RADIO_CATEGORY_LABELS) as RadioCategory[]) {
      expect(getRadioByCategory(cat).length).toBeGreaterThanOrEqual(12);
    }
    const formatted = formatRadioText('P{pos} gap {gap} behind {driver} on {compound}', {
      pos: 2, gap: '0.4s', driver: 'L. Bellini', compound: 'softs',
    });
    expect(formatted).toBe('P2 gap 0.4s behind L. Bellini on softs');
  });

  it('gates race radio with cooldowns, priority preemption, and session deduplication', () => {
    const dir = new RaceRadioDirector('Marcus Cole');
    dir.setOptions({ audioEnabled: false, voiceEnabled: false });

    const first = dir.trigger('gap', 10, { gap: '1.2s', pos: 4 }, { rand: 0 });
    expect(first).not.toBeNull();
    expect(first?.speaker).toBe('Marcus Cole');

    // Same category blocked during cooldown
    expect(dir.trigger('gap', 12, { gap: '1.0s', pos: 4 }, { rand: 0 })).toBeNull();

    // High priority preempts active low-priority call
    const high = dir.trigger('yellow', 12, undefined, { rand: 0 });
    expect(high?.priority).toBe('high');

    // Normal priority cannot preempt active high-priority call
    expect(dir.trigger('overtake', 13, { pos: 3 }, { rand: 0 })).toBeNull();

    // Deduplication returns distinct IDs once cooldown expires
    const second = dir.trigger('gap', 60, { gap: '0.8s', pos: 4 }, { rand: 0 });
    expect(second).not.toBeNull();
    expect(second?.id).not.toBe(first?.id);

    dir.resetSession();
    expect(dir.usedCount).toBe(0);
    expect(dir.getActive(61)).toBeNull();
  });
});
