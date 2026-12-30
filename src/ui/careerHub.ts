import { DIFFICULTY_PRESETS } from '../ai/config';
import { playVhfBeep, speakRadioLine } from '../audio/raceRadio';
import {
  advanceCareer,
  careerConstructorStandings,
  careerDriverStandings,
  CAREER_STORAGE_KEY,
  CHAMPIONSHIP_FORMATS,
  completeCareerSession,
  createCareerState,
  formatSeedCode,
  generateSeed,
  getCareerDevelopmentLevel,
  getCareerEventId,
  getCareerSessionConfig,
  getCurrentRound,
  getPlayerDriverId,
  getRdUpgradeCost,
  getTeammateDriverId,
  purchaseRdUpgrade,
  RD_BRANCHES,
  simulateRoundResults,
  TEAM_META,
  type CareerState,
  type ChampionshipFormatId,
  type RdBranchId,
} from '../career/careerState';
import {
  archetypeMeta,
  createDefaultDriverProfile,
  DRIVER_ARCHETYPES,
  exportHelmetTextureDataUrl,
  formatDriverFullName,
  formatDriverShortName,
  HAIR_STYLES,
  HELMET_FINISHES,
  HELMET_PATTERNS,
  HELMET_PRESETS,
  MPFB2_MORPH_SPECS,
  NATIONALITIES,
  nationalityMeta,
  renderHelmetPreview,
  sanitizeDriverCode,
  VISOR_TINTS,
  type DriverArchetypeId,
  type DriverProfile,
  type HairStyleId,
  type HelmetFinishId,
  type HelmetPatternId,
  type NationalityCode,
} from '../career/driverProfile';
import { DriverStage3D, type DriverCameraPreset, type StageSubject } from '../career/driverStage3d';
import {
  countRadioMessages,
  formatRadioText,
  RADIO_CATEGORY_LABELS,
  RADIO_LIBRARY,
  type RadioCategory,
} from '../career/radioLibrary';
import { formatLapTime } from '../core/math';
import { storage } from '../core/storage';
import { TIMES } from '../core/timeOfDay';
import { DEFAULT_TEAM, DRIVERS, TEAMS } from '../sim/grid';
import { RACE_EVENTS, type RaceEvent } from '../sim/raceEvents';
import type { SessionConfig } from '../sim/simulator';
import { SESSIONS } from '../sim/weekend';
import { carPortrait, carTitle, drawCircuitTiles } from './components/racePicker';
import { escapeHtml } from './html';
import { raceStrategy } from './tyrePlan';

type HubTab = 'paddock' | 'calendar' | 'standings' | 'driver' | 'helmet' | 'team' | 'comms';
type DriverSubTab = 'identity' | 'face';

export interface CareerHubCallbacks {
  root: HTMLElement;
  currentEvent: RaceEvent;
  onClose: () => void;
  onDriveSession: (state: CareerState, config: SessionConfig, eventId: string) => void;
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

function uniqueCars(): RaceEvent[] {
  const seen = new Set<string>();
  const out: RaceEvent[] = [];
  for (const ev of RACE_EVENTS) {
    if (!seen.has(ev.car.id)) {
      seen.add(ev.car.id);
      out.push(ev);
    }
  }
  return out;
}

export async function openCareerHub(cb: CareerHubCallbacks): Promise<() => void> {
  const backdrop = document.createElement('div');
  backdrop.className = 'career-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Driver Career — The Paddock');
  backdrop.tabIndex = -1;
  cb.root.appendChild(backdrop);

  const cars = uniqueCars();
  let state: CareerState | null = await storage.getKV<CareerState>(CAREER_STORAGE_KEY);
  let activeTab: HubTab = 'paddock';
  let driverSubTab: DriverSubTab = 'identity';
  let driverCamPreset: DriverCameraPreset = 'body';
  let stageSubject: StageSubject = 'driver';
  let stage3d: DriverStage3D | null = null;
  let stageHost: HTMLDivElement | null = null;
  let stageFallback = false;
  let stageStatusText = 'Loading 3D studio…';
  let radioFilter: RadioCategory | 'all' = 'all';
  let radioQuery = '';
  let nextSeasonTeam: number | null = null;
  let nextSeasonCar: string | null = null;
  let wizard: {
    format: ChampionshipFormatId;
    carId: string;
    teamIndex: number;
    difficulty: number;
    baseLaps: number;
    fullDuration: boolean;
    seed: number;
  } = {
    format: 'world',
    carId: cb.currentEvent.car.id,
    teamIndex: DEFAULT_TEAM,
    difficulty: 0.96,
    baseLaps: 6,
    fullDuration: false,
    seed: generateSeed(),
  };

  const disposeStage = () => {
    stage3d?.dispose();
    stage3d = null;
    stageHost?.remove();
    stageHost = null;
  };

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    disposeStage();
    window.removeEventListener('resize', onResize);
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
    cb.onClose();
  };

  const onResize = () => stage3d?.resize();
  window.addEventListener('resize', onResize);

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);

  const persist = async (next: CareerState, rerender = true) => {
    state = next;
    await storage.setKV(CAREER_STORAGE_KEY, next);
    if (!closed && rerender) render();
  };

  const syncStage = () => {
    if (!state || (activeTab !== 'driver' && activeTab !== 'helmet')) {
      disposeStage();
      return;
    }
    stageSubject = activeTab === 'helmet' ? 'helmet' : 'driver';
    const mount = backdrop.querySelector<HTMLElement>('#career-stage-mount');
    if (!mount) return;
    if (!stageFallback) {
      if (!stage3d || !stageHost) {
        stageHost = document.createElement('div');
        stageHost.className = 'career-stage-3d';
        mount.replaceChildren(stageHost);
        try {
          stage3d = new DriverStage3D(stageHost, state.driver, stageSubject, st => {
            if (closed) return;
            const statusEl = backdrop.querySelector<HTMLElement>('#career-stage-status');
            if (st.loading) {
              stageStatusText = st.label ?? 'Loading CC0 3D studio…';
            } else if (st.error) {
              stageFallback = true;
              disposeStage();
              render();
              return;
            } else {
              stageStatusText = st.label ?? 'Drag to orbit 360°';
            }
            if (statusEl) statusEl.textContent = stageStatusText;
          });
        } catch {
          stageFallback = true;
          disposeStage();
        }
      } else {
        if (stageHost.parentElement !== mount) mount.replaceChildren(stageHost);
        stage3d.resize();
        stage3d.setSubject(stageSubject);
        stage3d.setDriverCameraPreset(driverCamPreset);
        stage3d.applyProfile(state.driver);
      }
      const statusEl = backdrop.querySelector<HTMLElement>('#career-stage-status');
      if (statusEl) statusEl.textContent = stageStatusText;
    } else if (activeTab === 'helmet') {
      const canvas = backdrop.querySelector<HTMLCanvasElement>('#career-helmet-canvas');
      if (canvas) renderHelmetPreview(canvas, state.driver.helmet, state.driver);
    }
  };

  const updateHelmetCanvas = () => {
    if (!state) return;
    if (stage3d) stage3d.applyProfile(state.driver);
    else {
      const canvas = backdrop.querySelector<HTMLCanvasElement>('#career-helmet-canvas');
      if (canvas) renderHelmetPreview(canvas, state.driver.helmet, state.driver);
    }
  };

  const applyTeamTheme = (teamIndex: number) => {
    const team = TEAMS[teamIndex] ?? TEAMS[DEFAULT_TEAM];
    backdrop.style.setProperty('--career-team-color', hex(team.color));
    backdrop.style.setProperty('--career-team-accent', hex(team.accent));
  };

  const renderWizard = () => {
    applyTeamTheme(wizard.teamIndex);
    const chosenCar = cars.find(e => e.car.id === wizard.carId)?.car ?? cars[0].car;
    const team = TEAMS[wizard.teamIndex];
    const meta = TEAM_META[wizard.teamIndex];
    backdrop.innerHTML = `
      <div class="career-shell is-wizard">
        <header class="career-topbar">
          <div class="career-brand">
            <span class="career-crest"></span>
            <div class="career-brand-copy">
              <div class="career-kicker">Limitline GT3 World Series</div>
              <h2 class="career-title">The Paddock · New Driver Career</h2>
            </div>
          </div>
          <div class="career-top-meta">
            <button type="button" class="career-pill is-gold" id="cw-reroll" title="Generate a new unique season seed">
              SEED ${formatSeedCode(wizard.seed)} ↻
            </button>
            <button type="button" class="btn" id="cw-close">Close</button>
          </div>
        </header>
        <main class="career-body">
          <div class="career-wizard">
            <section class="career-panel career-wizard-car">
              <span class="career-pill is-crimson">Season 1 Entry · ${escapeHtml(team.name)}</span>
              ${carTitle(chosenCar, 'h3')}
              ${carPortrait(chosenCar, '(max-width: 900px) 86vw, 440px')}
              <p class="career-muted">${escapeHtml(chosenCar.engineLabel)} · ${chosenCar.dryMassKg.toLocaleString()} kg</p>
              <div class="career-kpi-row" style="width:100%;">
                <div class="career-kpi"><small>Principal</small><strong style="font-size:13px;">${escapeHtml(meta.principal)}</strong></div>
                <div class="career-kpi"><small>Engineer</small><strong style="font-size:13px;">${escapeHtml(meta.engineer)}</strong></div>
                <div class="career-kpi"><small>Target</small><strong>P${meta.targetPosition}</strong></div>
              </div>
              <p class="career-muted">“${escapeHtml(meta.philosophy)}”</p>
            </section>
            <div style="display:flex;flex-direction:column;gap:14px;">
              <section class="career-panel">
                <h3>1 · Championship Format <small>Each seed shuffles rounds, weather & rivalries</small></h3>
                <div class="career-grid-3">
                  ${CHAMPIONSHIP_FORMATS.map(f => `
                    <button type="button" class="career-team-card" data-format="${f.id}" aria-pressed="${wizard.format === f.id}" style="--tc:${wizard.format === f.id ? '#e02830' : '#475569'};">
                      <strong>${f.label} · ${f.rounds}R</strong>
                      <small>${f.tagline}</small>
                    </button>`).join('')}
                </div>
                <div class="career-field-grid">
                  <label class="career-field">AI Difficulty
                    <select id="cw-diff">
                      ${DIFFICULTY_PRESETS.map(p => `<option value="${p.skill}" ${Math.abs(p.skill - wizard.difficulty) < 0.005 ? 'selected' : ''}>${p.label}</option>`).join('')}
                    </select>
                  </label>
                  <label class="career-field">Base Race Laps
                    <input type="number" id="cw-laps" min="2" max="44" value="${wizard.baseLaps}">
                  </label>
                  <label class="career-field">Practice / Quali
                    <select id="cw-duration">
                      <option value="short" ${!wizard.fullDuration ? 'selected' : ''}>Short (5–6 min)</option>
                      <option value="full" ${wizard.fullDuration ? 'selected' : ''}>Full (12–60 min)</option>
                    </select>
                  </label>
                </div>
              </section>
              <section class="career-panel">
                <h3>2 · Choose Your GT3 Machine <small>${cars.length} eligible cars</small></h3>
                <div class="career-car-strip" role="group" aria-label="GT3 Cars">
                  ${cars.map(({ car }) => `
                    <button type="button" class="career-car-opt" data-car="${car.id}" aria-pressed="${car.id === wizard.carId}">
                      ${carPortrait(car, '140px', true)}
                      <span>${escapeHtml(car.displayName)}</span>
                    </button>`).join('')}
                </div>
              </section>
              <section class="career-panel">
                <h3>3 · Sign With a Team <small>Target sets trust & RP bonus</small></h3>
                <div class="career-team-grid">
                  ${TEAMS.map((t, i) => `
                    <button type="button" class="career-team-card" data-team="${i}" aria-pressed="${wizard.teamIndex === i}" style="--tc:${hex(t.color)};">
                      <strong>${escapeHtml(t.name)}</strong>
                      <small>Target P${TEAM_META[i].targetPosition} · ${escapeHtml(TEAM_META[i].sponsor)}</small>
                    </button>`).join('')}
                </div>
              </section>
            </div>
          </div>
        </main>
        <footer class="career-footer">
          <p class="career-muted">After signing you can customize driver identity, helmet livery & MPFB2-ready facial morphs before Round 1.</p>
          <button type="button" class="btn crimson" id="cw-start">Sign Contract &amp; Enter Paddock →</button>
        </footer>
      </div>`;

    backdrop.querySelector('#cw-close')?.addEventListener('click', close);
    backdrop.querySelector('#cw-reroll')?.addEventListener('click', () => {
      wizard.seed = generateSeed();
      renderWizard();
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-format]').forEach(btn => {
      btn.addEventListener('click', () => {
        wizard.format = btn.dataset.format as ChampionshipFormatId;
        renderWizard();
      });
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-car]').forEach(btn => {
      btn.addEventListener('click', () => {
        wizard.carId = btn.dataset.car!;
        renderWizard();
      });
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-team]').forEach(btn => {
      btn.addEventListener('click', () => {
        wizard.teamIndex = Number(btn.dataset.team);
        renderWizard();
      });
    });
    backdrop.querySelector('#cw-diff')?.addEventListener('change', e => {
      wizard.difficulty = Number((e.target as HTMLSelectElement).value);
    });
    backdrop.querySelector('#cw-laps')?.addEventListener('change', e => {
      wizard.baseLaps = Math.min(44, Math.max(2, Math.round(Number((e.target as HTMLInputElement).value) || 6)));
    });
    backdrop.querySelector('#cw-duration')?.addEventListener('change', e => {
      wizard.fullDuration = (e.target as HTMLSelectElement).value === 'full';
    });
    backdrop.querySelector('#cw-start')?.addEventListener('click', () => {
      const created = createCareerState({
        ...wizard,
        driver: createDefaultDriverProfile(),
      });
      activeTab = 'paddock';
      void persist(created);
    });
  };

  const renderPaddockTab = (s: CareerState): string => {
    const round = getCurrentRound(s);
    const meta = TEAM_META[s.teamIndex];
    const team = TEAMS[s.teamIndex];
    const driverStandings = careerDriverStandings(s);
    const playerRank = driverStandings.findIndex(d => d.isPlayer) + 1;
    const playerStats = driverStandings[playerRank - 1]?.stats;
    const rival = DRIVERS[s.rivalDriverId];
    const mate = DRIVERS[getTeammateDriverId(s)];
    const session = SESSIONS[s.phase];
    const isEndSeason = s.phase >= 7 && s.roundIndex >= s.calendar.length - 1;
    const primaryLabel = session
      ? `Drive ${session.label} →`
      : isEndSeason
        ? 'Review Contract Offers →'
        : `Advance to Round ${s.roundIndex + 2} →`;
    const formatClass = round.format === 'endurance' ? 'is-gold' : round.format === 'sprint' ? 'is-blue' : 'is-crimson';
    const weatherClass = round.wetness >= 0.55 ? 'is-blue' : round.wetness > 0 ? 'is-gold' : 'is-green';

    return `
      <section class="career-hero">
        <div class="career-hero-copy">
          <div class="career-hero-badges">
            <span class="career-pill is-gold">Season ${s.season} · Round ${s.roundIndex + 1}/${s.calendar.length}</span>
            <span class="career-pill ${formatClass}">${round.format.toUpperCase()} · ${round.laps} LAPS</span>
            <span class="career-pill ${weatherClass}">${round.weatherLabel.toUpperCase()} · ${TIMES[round.timeOfDay].toUpperCase()}</span>
          </div>
          <h1 class="career-hero-title">${escapeHtml(round.shortName)}</h1>
          <p class="career-hero-sub">${escapeHtml(round.country)} · ${(round.lengthM / 1000).toFixed(3)} km · ${escapeHtml(team.name)} · Eng. ${escapeHtml(meta.engineer)}</p>
          <div class="career-hero-actions">
            <button type="button" class="btn crimson" id="cp-primary">${primaryLabel}</button>
            ${s.phase < 7 ? `<button type="button" class="btn" id="cp-sim-round" title="Simulate classification and move directly to post-race debrief">Simulate Round</button>` : ''}
            <button type="button" class="btn" id="cp-open-driver">Edit Driver &amp; Helmet</button>
          </div>
        </div>
        <div class="career-hero-map">
          <canvas width="720" height="390" data-circuit-map="${round.circuitId}" data-map-detail aria-label="${escapeHtml(round.shortName)} circuit layout"></canvas>
        </div>
      </section>

      <ol class="career-stepper" aria-label="Weekend schedule">
        ${SESSIONS.map((ses, idx) => `<li class="${idx < s.phase ? 'is-done' : idx === s.phase ? 'is-active' : ''}">${ses.label.replace('Free Practice ', 'FP').replace('Qualifying · ', '')}</li>`).join('')}
      </ol>

      ${s.phase === 6 ? `<section class="career-panel"><h3>Race Tyre Strategy Preview</h3><div id="cp-strategy"></div></section>` : ''}

      ${s.results.length && s.previousLabel ? `
        <section class="career-panel">
          <h3>${escapeHtml(s.previousLabel)} Classification <small>Latest session</small></h3>
          <table class="career-table">
            <thead><tr><th>Pos</th><th>Driver</th><th>Team</th><th style="text-align:right;">Time / Status</th></tr></thead>
            <tbody>
              ${s.results.slice(0, 10).map((row, idx) => {
                const d = DRIVERS[row.driverId];
                const isMe = row.driverId === getPlayerDriverId(s);
                return `<tr class="${isMe ? 'is-player' : ''}">
                  <td>${idx + 1}</td>
                  <td><span class="career-team-bar" style="background:${hex(TEAMS[d.team].color)};"></span>${isMe ? escapeHtml(formatDriverShortName(s.driver)) : escapeHtml(d.name)}</td>
                  <td class="career-muted">${escapeHtml(TEAMS[d.team].name)}</td>
                  <td style="text-align:right;font-family:var(--font-mono);">${row.disqualified ? 'DSQ' : row.timeMs === undefined ? 'DNF' : formatLapTime(row.timeMs)}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </section>` : ''}

      <div class="career-grid-3">
        <section class="career-panel">
          <h3>Season Snapshot <small>${escapeHtml(formatDriverShortName(s.driver))} #${s.driver.number}</small></h3>
          <div class="career-kpi-row">
            <div class="career-kpi"><small>Champ Pos</small><strong>P${playerRank}</strong></div>
            <div class="career-kpi"><small>Points</small><strong>${playerStats?.points ?? 0}</strong></div>
            <div class="career-kpi"><small>Wins</small><strong>${playerStats?.wins ?? 0}</strong></div>
            <div class="career-kpi"><small>Podiums</small><strong>${playerStats?.podiums ?? 0}</strong></div>
          </div>
          <div class="career-objective">
            <div class="career-objective-head"><span>Principal Trust</span><span>${s.trust}%</span></div>
            <div class="career-bar is-green"><i style="width:${s.trust}%;"></i></div>
          </div>
          <div class="career-objective">
            <div class="career-objective-head"><span>Team Morale</span><span>${s.morale}%</span></div>
            <div class="career-bar is-gold"><i style="width:${s.morale}%;"></i></div>
          </div>
        </section>

        <section class="career-panel">
          <h3>Team Objectives <small>Sponsor target P${s.sponsorTarget}</small></h3>
          ${s.objectives.map(obj => `
            <div class="career-objective ${obj.completed ? 'is-done' : ''}">
              <div class="career-objective-head">
                <span>${escapeHtml(obj.label)}</span>
                <span>${obj.completed ? 'DONE' : `${obj.progress}/${obj.target} · +${obj.rewardRp} RP`}</span>
              </div>
              <div class="career-bar ${obj.completed ? 'is-green' : ''}"><i style="width:${Math.min(100, (obj.progress / Math.max(1, obj.target)) * 100)}%;"></i></div>
            </div>`).join('')}
        </section>

        <section class="career-panel">
          <h3>Rivalry &amp; Pit Wall <small>${s.seedCode}</small></h3>
          <div class="career-objective">
            <div class="career-objective-head"><span>Season Rival</span><span>${escapeHtml(rival.name)}</span></div>
            <span class="career-muted">${escapeHtml(TEAMS[rival.team].name)} · ${s.stats[rival.id]?.points ?? 0} pts</span>
          </div>
          <div class="career-objective">
            <div class="career-objective-head"><span>Teammate Battle</span><span>${s.teammateH2H.player} – ${s.teammateH2H.teammate}</span></div>
            <span class="career-muted">vs ${escapeHtml(mate.name)}</span>
          </div>
          <div class="career-objective">
            <div class="career-objective-head"><span>Race Engineer</span><span>${escapeHtml(meta.engineer)}</span></div>
            <span class="career-muted">${countRadioMessages()} GT3 radio calls active · SFX ${s.radioSfx ? 'ON' : 'OFF'} · Voice ${s.voiceRadio ? 'ON' : 'OFF'}</span>
          </div>
        </section>
      </div>`;
  };

  const renderCalendarTab = (s: CareerState): string => `
    <section class="career-panel">
      <h3>Season ${s.season} Calendar <small>${s.calendar.filter(r => r.completed).length}/${s.calendar.length} completed · Unique Seed ${s.seedCode}</small></h3>
      <div class="career-cal-grid">
        ${s.calendar.map(r => {
          const isCurrent = r.index === s.roundIndex;
          const winner = r.winnerDriverId !== undefined ? DRIVERS[r.winnerDriverId] : undefined;
          return `
            <article class="career-round-card ${isCurrent ? 'is-current' : ''} ${r.completed ? 'is-done' : ''}">
              <div class="career-round-head">
                <span class="career-round-num">R${String(r.index + 1).padStart(2, '0')} · ${r.format.toUpperCase()}</span>
                <span class="career-pill ${r.wetness >= 0.55 ? 'is-blue' : r.wetness > 0 ? 'is-gold' : 'is-green'}" style="padding:3px 7px;font-size:9.5px;">${r.weatherLabel}</span>
              </div>
              <canvas width="320" height="120" data-circuit-map="${r.circuitId}" aria-hidden="true"></canvas>
              <strong class="career-round-name">${escapeHtml(r.shortName)}</strong>
              <span class="career-muted">${escapeHtml(r.country)} · ${r.laps} laps · ${TIMES[r.timeOfDay]}</span>
              ${r.completed
                ? `<div class="career-pill is-gold" style="justify-content:space-between;">
                    <span>${r.playerFinish ? `YOU P${r.playerFinish} (+${r.playerPoints ?? 0})` : 'DNF'}</span>
                    <span>${winner ? escapeHtml(winner.name) : ''}</span>
                  </div>`
                : isCurrent
                  ? `<span class="career-pill is-crimson">CURRENT ROUND · ${SESSIONS[s.phase]?.label ?? 'DEBRIEF'}</span>`
                  : `<span class="career-muted">${(r.lengthM / 1000).toFixed(2)} km</span>`}
            </article>`;
        }).join('')}
      </div>
    </section>`;

  const renderStandingsTab = (s: CareerState): string => {
    const drivers = careerDriverStandings(s);
    const teams = careerConstructorStandings(s);
    const mate = DRIVERS[getTeammateDriverId(s)];
    const total = Math.max(1, s.teammateH2H.player + s.teammateH2H.teammate);
    const pct = (s.teammateH2H.player / total) * 100;
    return `
      <section class="career-panel">
        <h3>Teammate Head-to-Head <small>Race classification battles</small></h3>
        <div class="career-h2h">
          <div>
            <strong>${escapeHtml(formatDriverShortName(s.driver))}</strong>
            <div class="career-bar"><i style="width:${pct}%;"></i></div>
          </div>
          <span class="career-h2h-score">${s.teammateH2H.player} : ${s.teammateH2H.teammate}</span>
          <div style="text-align:right;">
            <strong>${escapeHtml(mate.name)}</strong>
            <div class="career-bar is-gold"><i style="width:${100 - pct}%;margin-left:auto;"></i></div>
          </div>
        </div>
      </section>
      <div class="career-grid-2">
        <section class="career-panel">
          <h3>Drivers Championship <small>25-18-15-12-10-8-6-4-2-1 + FL</small></h3>
          <div style="overflow-x:auto;">
            <table class="career-table">
              <thead><tr><th>Pos</th><th>Driver</th><th>W</th><th>Pod</th><th>Pole</th><th style="text-align:right;">Pts</th></tr></thead>
              <tbody>
                ${drivers.map((d, i) => `
                  <tr class="${d.isPlayer ? 'is-player' : ''}">
                    <td>${i + 1}</td>
                    <td><span class="career-team-bar" style="background:${hex(d.color)};"></span>${escapeHtml(d.displayName)}</td>
                    <td>${d.stats.wins}</td>
                    <td>${d.stats.podiums}</td>
                    <td>${d.stats.poles}</td>
                    <td style="text-align:right;font-family:var(--font-mono);font-weight:800;">${d.stats.points}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>
        <section class="career-panel">
          <h3>Constructors Championship <small>10 Teams</small></h3>
          <table class="career-table">
            <thead><tr><th>Pos</th><th>Team</th><th>W</th><th>Pod</th><th style="text-align:right;">Pts</th></tr></thead>
            <tbody>
              ${teams.map((t, i) => `
                <tr class="${t.isPlayerTeam ? 'is-player' : ''}">
                  <td>${i + 1}</td>
                  <td><span class="career-team-bar" style="background:${hex(t.color)};"></span>${escapeHtml(t.name)}</td>
                  <td>${t.wins}</td>
                  <td>${t.podiums}</td>
                  <td style="text-align:right;font-family:var(--font-mono);font-weight:800;">${t.points}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </section>
      </div>`;
  };

  const renderDriverTab = (s: CareerState): string => {
    const d = s.driver;
    const nat = nationalityMeta(d.nationality);
    const arch = archetypeMeta(d.archetype);
    return `
      <div class="career-driver-layout">
        <section class="career-panel career-helmet-stage">
          <h3><span>Full-Body Driver Studio</span><small>CC0 MPFB2</small></h3>
          <div id="career-stage-mount" class="career-stage-mount is-tall">
            ${stageFallback ? `<div class="career-muted" style="padding:24px;text-align:center;">3D WebGL preview unavailable on this device.</div>` : ''}
          </div>
          <div class="career-subtabs" style="justify-content:center;">
            <button type="button" class="career-chip-btn ${driverCamPreset === 'body' ? 'is-active' : ''}" data-dcam="body">Full Body</button>
            <button type="button" class="career-chip-btn ${driverCamPreset === 'face' ? 'is-active' : ''}" data-dcam="face">Face Zoom</button>
          </div>
          <div class="career-muted" id="career-stage-status" style="text-align:center;font-size:11px;">${escapeHtml(stageStatusText)}</div>
          <div class="career-driver-badge">
            <div>
              <strong style="font-size:15px;">${nat.flag} ${escapeHtml(formatDriverFullName(d))}</strong>
              <div class="career-muted">${escapeHtml(d.code)} · ${escapeHtml(arch.label)} (${escapeHtml(arch.tagline)})</div>
            </div>
            <span class="career-driver-num">#${d.number}</span>
          </div>
        </section>

        <section class="career-panel">
          <div class="career-subtabs" role="tablist">
            <button type="button" class="career-chip-btn ${driverSubTab === 'identity' ? 'is-active' : ''}" data-dsub="identity">Identity &amp; Suit</button>
            <button type="button" class="career-chip-btn ${driverSubTab === 'face' ? 'is-active' : ''}" data-dsub="face">Facial Morphs</button>
          </div>

          ${driverSubTab === 'identity' ? `
            <div class="career-field-grid">
              <label class="career-field">First Name <input type="text" id="di-first" maxlength="20" value="${escapeHtml(d.firstName)}"></label>
              <label class="career-field">Last Name <input type="text" id="di-last" maxlength="20" value="${escapeHtml(d.lastName)}"></label>
              <label class="career-field">Broadcast Code <input type="text" id="di-code" maxlength="3" value="${escapeHtml(d.code)}"></label>
              <label class="career-field">Race Number <input type="number" id="di-num" min="1" max="99" value="${d.number}"></label>
              <label class="career-field">Nationality
                <select id="di-nat">
                  ${NATIONALITIES.map(n => `<option value="${n.code}" ${n.code === d.nationality ? 'selected' : ''}>${n.flag} ${n.label}</option>`).join('')}
                </select>
              </label>
            </div>
            <div class="career-field">Driving Archetype</div>
            <div class="career-team-grid">
              ${DRIVER_ARCHETYPES.map(a => `
                <button type="button" class="career-team-card" data-arch="${a.id}" aria-pressed="${d.archetype === a.id}" style="--tc:${d.archetype === a.id ? '#e02830' : '#475569'};">
                  <strong>${escapeHtml(a.label)}</strong>
                  <small>${escapeHtml(a.bonus)}</small>
                </button>`).join('')}
            </div>
            <div class="career-field-grid">
              <label class="career-field">Race Suit Color <input type="color" id="di-suit1" value="${d.suitPrimary}"></label>
              <label class="career-field">Suit Accent <input type="color" id="di-suit2" value="${d.suitAccent}"></label>
            </div>
          ` : `
            <p class="career-muted">Real bilateral MakeHuman / MPFB2 CC0 Shape Keys applied live to the full-body driver. Switching here auto-zooms to the face.</p>
            <div class="career-field-grid">
              <label class="career-field">Hair Style
                <select id="fm-hair">
                  ${HAIR_STYLES.map(h => `<option value="${h.id}" ${h.id === d.faceMorphs.hairStyle ? 'selected' : ''}>${h.label}</option>`).join('')}
                </select>
              </label>
              <label class="career-field">Hair Color <input type="color" id="fm-haircolor" value="${d.faceMorphs.hairColor}"></label>
              <label class="career-field">Eye Color <input type="color" id="fm-eyecolor" value="${d.faceMorphs.eyeColor}"></label>
            </div>
            <div class="career-field-grid">
              ${MPFB2_MORPH_SPECS.map(spec => `
                <label class="career-field" title="MPFB2 target: ${spec.mpfb2Target}">
                  <span style="display:flex;justify-content:space-between;"><span>${spec.label}</span><span data-mv="${spec.key}" style="font-family:var(--font-mono);color:#e6b84c;">${d.faceMorphs[spec.key].toFixed(2)}</span></span>
                  <input type="range" data-morph="${spec.key}" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${d.faceMorphs[spec.key]}">
                </label>`).join('')}
            </div>
          `}
        </section>
      </div>`;
  };

  const renderHelmetTab = (s: CareerState): string => {
    const d = s.driver;
    return `
      <div class="career-driver-layout">
        <section class="career-panel career-helmet-stage">
          <h3><span>Helmet Livery Studio</span><small>CC0 BASE · ${escapeHtml(d.helmet.finish.toUpperCase())}</small></h3>
          <div id="career-stage-mount" class="career-stage-mount">
            ${stageFallback ? `<canvas id="career-helmet-canvas" class="career-helmet-canvas" width="640" height="480" aria-label="Custom helmet preview"></canvas>` : ''}
          </div>
          <div class="career-muted" id="career-stage-status" style="text-align:center;font-size:11px;">${escapeHtml(stageFallback ? '2D preview active' : stageStatusText)}</div>
          <button type="button" class="btn" id="cd-export-uv">Export Livery UV PNG</button>
        </section>

        <section class="career-panel">
          <h3>Customize Livery <small>#${d.number} · ${escapeHtml(d.code)}</small></h3>
          <div class="career-field">Presets</div>
          <div class="career-subtabs">
            ${HELMET_PRESETS.map((p, i) => `<button type="button" class="career-chip-btn" data-hpreset="${i}">${escapeHtml(p.label)}</button>`).join('')}
          </div>
          <div class="career-field">Pattern</div>
          <div class="career-subtabs">
            ${HELMET_PATTERNS.map(p => `<button type="button" class="career-chip-btn" data-hpat="${p.id}" aria-pressed="${d.helmet.pattern === p.id}">${p.label}</button>`).join('')}
          </div>
          <div class="career-field">Shell Finish</div>
          <div class="career-subtabs">
            ${HELMET_FINISHES.map(f => `<button type="button" class="career-chip-btn" data-hfin="${f.id}" aria-pressed="${d.helmet.finish === f.id}">${f.label}</button>`).join('')}
          </div>
          <div class="career-field-grid">
            <label class="career-field">Primary Color <input type="color" id="hd-primary" value="${d.helmet.primary}"></label>
            <label class="career-field">Secondary Color <input type="color" id="hd-secondary" value="${d.helmet.secondary}"></label>
            <label class="career-field">Accent Color <input type="color" id="hd-accent" value="${d.helmet.accent}"></label>
          </div>
          <div class="career-field">Visor Tint</div>
          <div class="career-swatches">
            ${VISOR_TINTS.map(v => `<button type="button" class="career-swatch" data-visor="${v.color}" title="${v.label}" aria-label="${v.label}" aria-pressed="${d.helmet.visorTint.toLowerCase() === v.color.toLowerCase()}" style="background:${v.color};"></button>`).join('')}
          </div>
          <div style="display:flex;gap:14px;flex-wrap:wrap;padding-top:6px;">
            <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
              <input type="checkbox" id="hd-num" ${d.helmet.showNumber ? 'checked' : ''}> Show race number #${d.number}
            </label>
            <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;">
              <input type="checkbox" id="hd-name" ${d.helmet.showNameStrip ? 'checked' : ''}> Show brow name strip
            </label>
          </div>
        </section>
      </div>`;
  };

  const renderTeamTab = (s: CareerState): string => {
    const team = TEAMS[s.teamIndex];
    const meta = TEAM_META[s.teamIndex];
    const devLvl = getCareerDevelopmentLevel(s);
    const chosenCar = cars.find(e => e.car.id === (nextSeasonCar ?? s.carId))?.car ?? cars[0].car;
    return `
      <div class="career-grid-2">
        <section class="career-panel">
          <h3>${escapeHtml(team.name)} <small>${escapeHtml(meta.sponsor)}</small></h3>
          <p class="career-muted">Team Principal: <strong>${escapeHtml(meta.principal)}</strong> · Race Engineer: <strong>${escapeHtml(meta.engineer)}</strong></p>
          <p class="career-muted">“${escapeHtml(meta.philosophy)}”</p>
          <div class="career-kpi-row">
            <div class="career-kpi"><small>RP Bank</small><strong>${s.researchPoints}</strong></div>
            <div class="career-kpi"><small>Car Dev</small><strong>${devLvl}/3</strong></div>
            <div class="career-kpi"><small>Target</small><strong>P${s.sponsorTarget}</strong></div>
            <div class="career-kpi"><small>Reputation</small><strong>${s.reputation}%</strong></div>
          </div>
        </section>
        <section class="career-panel">
          <h3>Driver Machine <small>Active Season Chassis</small></h3>
          <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
            <div style="flex:0 0 180px;">${carPortrait(chosenCar, '180px', true)}</div>
            <div>
              <strong>${escapeHtml(chosenCar.displayName)}</strong>
              <p class="career-muted">${escapeHtml(chosenCar.engineLabel)} · ${chosenCar.dryMassKg.toLocaleString()} kg</p>
              <span class="career-pill is-green" style="margin-top:6px;">Physics Front-Wing Spec +${(devLvl * 0.65).toFixed(2)}°</span>
            </div>
          </div>
        </section>
      </div>

      <section class="career-panel">
        <h3>GT3 R&amp;D Engineering Tree <small>Available: ${s.researchPoints} RP</small></h3>
        <div class="career-grid-2">
          ${RD_BRANCHES.map(branch => {
            const st = s.rd[branch.id];
            const cost = getRdUpgradeCost(st);
            const maxed = st.level >= 3;
            const afford = s.researchPoints >= cost;
            return `
              <div class="career-rd-card">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <strong>${escapeHtml(branch.label)}</strong>
                  <span class="career-pill ${maxed ? 'is-green' : 'is-gold'}">${maxed ? 'MAXED' : `LVL ${st.level}/3`}</span>
                </div>
                <p class="career-muted">${escapeHtml(branch.effect)}</p>
                <div class="career-pips">${[0, 1, 2].map(i => `<i class="${i < st.level ? 'is-on' : ''}"></i>`).join('')}</div>
                <button type="button" class="btn ${afford && !maxed ? 'crimson' : ''}" data-rd="${branch.id}" ${maxed || !afford ? 'disabled' : ''}>
                  ${maxed ? 'Fully Developed' : `Develop Spec ${st.level + 1} · ${cost} RP`}
                </button>
              </div>`;
          }).join('')}
        </div>
      </section>

      ${s.offers.length ? `
        <section class="career-panel">
          <h3>Season ${s.season + 1} Contract Offers <small>Choose your seat &amp; launch next season</small></h3>
          <div class="career-grid-3">
            ${s.offers.map(o => {
              const ot = TEAMS[o.teamIndex];
              const selected = (nextSeasonTeam ?? s.teamIndex) === o.teamIndex;
              return `
                <div class="career-offer-card" style="border-left:4px solid ${hex(ot.color)};${selected ? 'border-color:#e02830;' : ''}">
                  <strong>${escapeHtml(ot.name)} · ${o.role}</strong>
                  <span class="career-muted">${escapeHtml(o.reason)}</span>
                  <div class="career-pill is-gold">Target P${o.targetPosition} · +${o.bonusRp} RP</div>
                  <button type="button" class="btn ${selected ? 'crimson' : ''}" data-offer="${o.teamIndex}">
                    ${selected ? 'Selected Seat' : 'Select Offer'}
                  </button>
                </div>`;
            }).join('')}
          </div>
          <div class="career-field-grid" style="margin-top:6px;">
            <label class="career-field">Next Season GT3 Car
              <select id="co-car">
                ${cars.map(({ car }) => `<option value="${car.id}" ${car.id === (nextSeasonCar ?? s.carId) ? 'selected' : ''}>${escapeHtml(car.displayName)}</option>`).join('')}
              </select>
            </label>
          </div>
          <button type="button" class="btn crimson" id="co-sign">Sign Contract &amp; Start Season ${s.season + 1} →</button>
        </section>` : ''}`;
  };

  const renderCommsTab = (s: CareerState): string => {
    const q = radioQuery.trim().toLowerCase();
    const filtered = RADIO_LIBRARY.filter(msg =>
      (radioFilter === 'all' || msg.category === radioFilter)
      && (!q || msg.text.toLowerCase().includes(q) || msg.category.includes(q)),
    );
    return `
      <section class="career-panel">
        <h3>Legacy Career Record <small>Seed ${s.seedCode}</small></h3>
        <div class="career-kpi-row">
          <div class="career-kpi"><small>Seasons</small><strong>${s.careerTotals.seasons}</strong></div>
          <div class="career-kpi"><small>Titles</small><strong>${s.careerTotals.titles}</strong></div>
          <div class="career-kpi"><small>Wins</small><strong>${s.careerTotals.wins}</strong></div>
          <div class="career-kpi"><small>Podiums</small><strong>${s.careerTotals.podiums}</strong></div>
          <div class="career-kpi"><small>Poles</small><strong>${s.careerTotals.poles}</strong></div>
          <div class="career-kpi"><small>Starts</small><strong>${s.careerTotals.starts}</strong></div>
          <div class="career-kpi"><small>Career Pts</small><strong>${s.careerTotals.points}</strong></div>
        </div>
      </section>

      <div class="career-grid-2">
        <section class="career-panel">
          <h3>Paddock Journal <small>${s.journal.length} entries</small></h3>
          <div class="career-journal">
            ${s.journal.map(entry => `
              <div class="career-log-row is-${entry.type}">
                <strong>S${entry.season} R${entry.round} · ${escapeHtml(entry.headline)}</strong>
                <span>${escapeHtml(entry.detail)}</span>
              </div>`).join('')}
          </div>
        </section>

        <section class="career-panel">
          <h3>GT3 Race-Engineer Radio Bank <small>${countRadioMessages()} unique calls</small></h3>
          <div class="career-radio-controls">
            <select id="cr-cat" aria-label="Radio category">
              <option value="all" ${radioFilter === 'all' ? 'selected' : ''}>All Categories (${countRadioMessages()})</option>
              ${(Object.keys(RADIO_CATEGORY_LABELS) as RadioCategory[]).map(cat =>
                `<option value="${cat}" ${radioFilter === cat ? 'selected' : ''}>${RADIO_CATEGORY_LABELS[cat]}</option>`).join('')}
            </select>
            <input type="search" id="cr-search" placeholder="Search radio…" value="${escapeHtml(radioQuery)}" style="flex:1;min-width:130px;">
            <label style="font-size:11.5px;display:flex;align-items:center;gap:5px;cursor:pointer;">
              <input type="checkbox" id="cr-sfx" ${s.radioSfx ? 'checked' : ''}> VHF Beep
            </label>
            <label style="font-size:11.5px;display:flex;align-items:center;gap:5px;cursor:pointer;">
              <input type="checkbox" id="cr-voice" ${s.voiceRadio ? 'checked' : ''}> Voice TTS
            </label>
          </div>
          <div class="career-radio-list">
            ${filtered.slice(0, 80).map(msg => `
              <div class="career-radio-item">
                <span class="career-pill ${msg.priority === 'critical' ? 'is-crimson' : msg.priority === 'high' ? 'is-gold' : 'is-blue'}" style="padding:3px 6px;font-size:9px;">${msg.category.toUpperCase()}</span>
                <span>${escapeHtml(formatRadioText(msg.text, { pos: 3, gap: '0.7s', lap: 4, lapsLeft: 2, driver: DRIVERS[s.rivalDriverId].name, compound: 'mediums', penalty: 5 }))}</span>
                <button type="button" class="btn" data-play-radio="${msg.id}" style="padding:4px 8px;font-size:11px;">▶</button>
              </div>`).join('')}
            ${filtered.length > 80 ? `<p class="career-muted">Showing first 80 of ${filtered.length} matching messages — narrow filter or search to browse all ${countRadioMessages()}.</p>` : ''}
          </div>
        </section>
      </div>`;
  };

  const render = () => {
    if (!state) {
      renderWizard();
      return;
    }
    const s = state;
    const team = TEAMS[s.teamIndex];
    const round = getCurrentRound(s);
    applyTeamTheme(s.teamIndex);

    const tabs: [HubTab, string][] = [
      ['paddock', 'Paddock'],
      ['calendar', 'Calendar'],
      ['standings', 'Standings'],
      ['driver', 'Driver'],
      ['helmet', 'Helmet'],
      ['team', 'Team & R&D'],
      ['comms', 'Comms'],
    ];

    const bodyHtml = activeTab === 'paddock' ? renderPaddockTab(s)
      : activeTab === 'calendar' ? renderCalendarTab(s)
        : activeTab === 'standings' ? renderStandingsTab(s)
          : activeTab === 'driver' ? renderDriverTab(s)
            : activeTab === 'helmet' ? renderHelmetTab(s)
              : activeTab === 'team' ? renderTeamTab(s)
                : renderCommsTab(s);

    backdrop.innerHTML = `
      <div class="career-shell">
        <header class="career-topbar">
          <div class="career-brand">
            <span class="career-crest"></span>
            <div class="career-brand-copy">
              <div class="career-kicker">${escapeHtml(team.name)} · ${nationalityMeta(s.driver.nationality).flag} ${escapeHtml(s.driver.code)} #${s.driver.number}</div>
              <h2 class="career-title">The Paddock · Season ${s.season}</h2>
            </div>
          </div>
          <div class="career-top-meta">
            <span class="career-pill is-gold">R${s.roundIndex + 1}/${s.calendar.length} · ${escapeHtml(round.shortName)}</span>
            <span class="career-pill is-blue">${s.researchPoints} RP</span>
            <button type="button" class="btn" id="ch-close">Close</button>
          </div>
        </header>
        <nav class="career-tabs" role="tablist" aria-label="Career hub sections">
          ${tabs.map(([id, label]) => `<button type="button" class="career-tab" role="tab" data-tab="${id}" aria-selected="${activeTab === id}">${label}</button>`).join('')}
        </nav>
        <main class="career-body">${bodyHtml}</main>
        <footer class="career-footer">
          <span class="career-muted">Seed ${s.seedCode} · ${escapeHtml(formatDriverFullName(s.driver))}</span>
          <button type="button" class="btn" id="ch-reset" style="font-size:11px;opacity:0.8;">New Career</button>
        </footer>
      </div>`;

    drawCircuitTiles(backdrop);
    syncStage();

    const strategy = activeTab === 'paddock' && s.phase === 6
      ? raceStrategy(round.wetness, round.laps, backdrop.querySelector<HTMLElement>('#cp-strategy'))
      : undefined;

    backdrop.querySelector('#ch-close')?.addEventListener('click', close);
    backdrop.querySelector('#ch-reset')?.addEventListener('click', () => {
      if (typeof window !== 'undefined' && !window.confirm('Start a new unique GT3 Career? Your current career save will be replaced.')) return;
      state = null;
      wizard.seed = generateSeed();
      render();
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab as HubTab;
        render();
      });
    });

    // Paddock events
    backdrop.querySelector('#cp-open-driver')?.addEventListener('click', () => {
      activeTab = 'driver';
      render();
    });
    backdrop.querySelector('#cp-sim-round')?.addEventListener('click', () => {
      const results = simulateRoundResults(s);
      const completed = completeCareerSession({ ...s, phase: 6 }, results);
      void persist(completed);
    });
    backdrop.querySelector('#cp-primary')?.addEventListener('click', () => {
      if (s.phase < 7) {
        const config = getCareerSessionConfig(s);
        if (!config) return;
        const meta = TEAM_META[s.teamIndex];
        config.tyrePlan = strategy;
        config.radioSpeaker = meta.engineer;
        config.voiceRadio = s.voiceRadio;
        config.radioSfx = s.radioSfx;
        const eventId = getCareerEventId(s);
        close();
        cb.onDriveSession(s, config, eventId);
      } else if (s.roundIndex >= s.calendar.length - 1) {
        activeTab = 'team';
        render();
      } else {
        void persist(advanceCareer(s));
      }
    });

    // Driver & Helmet events
    backdrop.querySelectorAll<HTMLButtonElement>('[data-dcam]').forEach(btn => {
      btn.addEventListener('click', () => {
        driverCamPreset = btn.dataset.dcam as DriverCameraPreset;
        stage3d?.setDriverCameraPreset(driverCamPreset);
        render();
      });
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-dsub]').forEach(btn => {
      btn.addEventListener('click', () => {
        driverSubTab = btn.dataset.dsub as DriverSubTab;
        driverCamPreset = driverSubTab === 'face' ? 'face' : 'body';
        stage3d?.setDriverCameraPreset(driverCamPreset);
        render();
      });
    });
    const mutateDriver = (fn: (d: DriverProfile) => void, fullRender = false) => {
      const current = state ?? s;
      const nextDriver: DriverProfile = {
        ...current.driver,
        faceMorphs: { ...current.driver.faceMorphs },
        helmet: { ...current.driver.helmet },
      };
      fn(nextDriver);
      const nextState: CareerState = { ...current, driver: nextDriver };
      state = nextState;
      void storage.setKV(CAREER_STORAGE_KEY, nextState);
      if (fullRender && !closed) render();
      else updateHelmetCanvas();
    };
    backdrop.querySelector('#cd-export-uv')?.addEventListener('click', () => {
      const cur = state ?? s;
      const url = exportHelmetTextureDataUrl(cur.driver.helmet, cur.driver);
      if (!url) return;
      const a = document.createElement('a');
      a.href = url;
      a.download = `limitline-helmet-${cur.driver.code.toLowerCase()}-${cur.driver.number}.png`;
      a.click();
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-hpreset]').forEach(btn => {
      btn.addEventListener('click', () => {
        const preset = HELMET_PRESETS[Number(btn.dataset.hpreset)];
        if (preset) mutateDriver(d => { d.helmet = { ...preset.design }; }, true);
      });
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-hpat]').forEach(btn => {
      btn.addEventListener('click', () => mutateDriver(d => { d.helmet.pattern = btn.dataset.hpat as HelmetPatternId; }, true));
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-hfin]').forEach(btn => {
      btn.addEventListener('click', () => mutateDriver(d => { d.helmet.finish = btn.dataset.hfin as HelmetFinishId; }, true));
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-visor]').forEach(btn => {
      btn.addEventListener('click', () => mutateDriver(d => { d.helmet.visorTint = btn.dataset.visor!; }, true));
    });
    backdrop.querySelector('#hd-primary')?.addEventListener('input', e => mutateDriver(d => { d.helmet.primary = (e.target as HTMLInputElement).value; }));
    backdrop.querySelector('#hd-secondary')?.addEventListener('input', e => mutateDriver(d => { d.helmet.secondary = (e.target as HTMLInputElement).value; }));
    backdrop.querySelector('#hd-accent')?.addEventListener('input', e => mutateDriver(d => { d.helmet.accent = (e.target as HTMLInputElement).value; }));
    backdrop.querySelector('#hd-num')?.addEventListener('change', e => mutateDriver(d => { d.helmet.showNumber = (e.target as HTMLInputElement).checked; }, true));
    backdrop.querySelector('#hd-name')?.addEventListener('change', e => mutateDriver(d => { d.helmet.showNameStrip = (e.target as HTMLInputElement).checked; }, true));
    backdrop.querySelector('#di-first')?.addEventListener('change', e => mutateDriver(d => { d.firstName = (e.target as HTMLInputElement).value.trim() || 'Driver'; }, true));
    backdrop.querySelector('#di-last')?.addEventListener('change', e => mutateDriver(d => { d.lastName = (e.target as HTMLInputElement).value.trim() || 'One'; }, true));
    backdrop.querySelector('#di-code')?.addEventListener('change', e => mutateDriver(d => { d.code = sanitizeDriverCode((e.target as HTMLInputElement).value, d.lastName); }, true));
    backdrop.querySelector('#di-num')?.addEventListener('change', e => mutateDriver(d => { d.number = Math.min(99, Math.max(1, Math.round(Number((e.target as HTMLInputElement).value) || 27))); }, true));
    backdrop.querySelector('#di-nat')?.addEventListener('change', e => mutateDriver(d => { d.nationality = (e.target as HTMLSelectElement).value as NationalityCode; }, true));
    backdrop.querySelectorAll<HTMLButtonElement>('[data-arch]').forEach(btn => {
      btn.addEventListener('click', () => mutateDriver(d => { d.archetype = btn.dataset.arch as DriverArchetypeId; }, true));
    });
    backdrop.querySelector('#di-suit1')?.addEventListener('input', e => mutateDriver(d => { d.suitPrimary = (e.target as HTMLInputElement).value; }));
    backdrop.querySelector('#di-suit2')?.addEventListener('input', e => mutateDriver(d => { d.suitAccent = (e.target as HTMLInputElement).value; }));
    backdrop.querySelector('#fm-hair')?.addEventListener('change', e => mutateDriver(d => { d.faceMorphs.hairStyle = (e.target as HTMLSelectElement).value as HairStyleId; }, true));
    backdrop.querySelector('#fm-haircolor')?.addEventListener('input', e => mutateDriver(d => { d.faceMorphs.hairColor = (e.target as HTMLInputElement).value; }));
    backdrop.querySelector('#fm-eyecolor')?.addEventListener('input', e => mutateDriver(d => { d.faceMorphs.eyeColor = (e.target as HTMLInputElement).value; }));
    backdrop.querySelectorAll<HTMLInputElement>('[data-morph]').forEach(range => {
      range.addEventListener('input', () => {
        const key = range.dataset.morph as Exclude<keyof DriverProfile['faceMorphs'], 'hairStyle' | 'hairColor' | 'eyeColor'>;
        const val = Number(range.value);
        const label = backdrop.querySelector(`[data-mv="${key}"]`);
        if (label) label.textContent = val.toFixed(2);
        mutateDriver(d => { d.faceMorphs[key] = val; });
      });
    });

    // Team & R&D events
    backdrop.querySelectorAll<HTMLButtonElement>('[data-rd]').forEach(btn => {
      btn.addEventListener('click', () => void persist(purchaseRdUpgrade(s, btn.dataset.rd as RdBranchId)));
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-offer]').forEach(btn => {
      btn.addEventListener('click', () => {
        nextSeasonTeam = Number(btn.dataset.offer);
        render();
      });
    });
    backdrop.querySelector('#co-car')?.addEventListener('change', e => {
      nextSeasonCar = (e.target as HTMLSelectElement).value;
    });
    backdrop.querySelector('#co-sign')?.addEventListener('click', () => {
      const next = advanceCareer(s, nextSeasonTeam ?? s.teamIndex, nextSeasonCar ?? s.carId);
      nextSeasonTeam = null;
      nextSeasonCar = null;
      activeTab = 'paddock';
      void persist(next);
    });

    // Comms & Radio Bank events
    backdrop.querySelector('#cr-cat')?.addEventListener('change', e => {
      radioFilter = (e.target as HTMLSelectElement).value as RadioCategory | 'all';
      render();
    });
    backdrop.querySelector('#cr-search')?.addEventListener('input', e => {
      radioQuery = (e.target as HTMLInputElement).value;
      const caret = (e.target as HTMLInputElement).selectionStart ?? radioQuery.length;
      render();
      const input = backdrop.querySelector<HTMLInputElement>('#cr-search');
      if (input) {
        input.focus();
        input.setSelectionRange(caret, caret);
      }
    });
    backdrop.querySelector('#cr-sfx')?.addEventListener('change', e => void persist({ ...(state ?? s), radioSfx: (e.target as HTMLInputElement).checked }, false));
    backdrop.querySelector('#cr-voice')?.addEventListener('change', e => void persist({ ...(state ?? s), voiceRadio: (e.target as HTMLInputElement).checked }, false));
    backdrop.querySelectorAll<HTMLButtonElement>('[data-play-radio]').forEach(btn => {
      btn.addEventListener('click', () => {
        const msg = RADIO_LIBRARY.find(m => m.id === btn.dataset.playRadio);
        if (!msg) return;
        const text = formatRadioText(msg.text, {
          pos: 3, gap: '0.7s', lap: 4, lapsLeft: 2,
          driver: DRIVERS[s.rivalDriverId].name, compound: 'mediums', penalty: 5,
        });
        if (s.radioSfx) playVhfBeep(msg.priority === 'critical' ? 'alert' : 'open');
        if (s.voiceRadio) speakRadioLine(text);
      });
    });
  };

  render();
  backdrop.focus({ preventScroll: true });
  return close;
}
