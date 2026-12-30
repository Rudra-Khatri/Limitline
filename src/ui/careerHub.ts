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
  formatDriverFullName,
  formatDriverShortName,
  NATIONALITIES,
  nationalityMeta,
  POPULAR_RACE_NUMBERS,
  sanitizeDriverCode,
  type DriverArchetypeId,
  type DriverProfile,
  type NationalityCode,
} from '../career/driverProfile';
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
import { carPortrait, drawCircuitTiles } from './components/racePicker';
import { escapeHtml } from './html';
import { raceStrategy } from './tyrePlan';

type HubTab = 'paddock' | 'calendar' | 'standings' | 'team' | 'comms' | 'profile';
type WizardStep = 0 | 1 | 2 | 3;

export interface CareerHubCallbacks {
  root: HTMLElement;
  currentEvent: RaceEvent;
  onClose: () => void;
  onDriveSession: (state: CareerState, config: SessionConfig, eventId: string) => void;
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

// Subtle faceted carbon-obsidian & surgical crimson geometric studio backdrop (F1 broadcast stage)
const CAREER_BG_SVG = `
<div class="career-bg-art" aria-hidden="true">
  <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice">
    <polygon points="0,0 520,0 260,340 0,210" fill="#0d0f14"/>
    <polygon points="520,0 1080,0 820,260 260,340" fill="#090b0f"/>
    <polygon points="1080,0 1600,0 1600,360 1190,290 820,260" fill="#18090b"/>
    <polygon points="1600,0 1600,520 1280,440 1190,290" fill="#2a0a0d" opacity="0.72"/>
    <polygon points="0,210 260,340 120,660 0,580" fill="#080a0d"/>
    <polygon points="260,340 820,260 660,590 120,660" fill="#0c0e13"/>
    <polygon points="820,260 1190,290 1280,440 940,680 660,590" fill="#0b0c10"/>
    <polygon points="1280,440 1600,520 1600,900 1180,900 940,680" fill="#13080a" opacity="0.88"/>
    <polygon points="0,580 120,660 660,590 540,900 0,900" fill="#060709"/>
    <polygon points="660,590 940,680 1180,900 540,900" fill="#08090c"/>
    <polyline points="260,340 820,260 1190,290 1600,360" fill="none" stroke="rgba(255,255,255,0.035)" stroke-width="1"/>
    <polyline points="820,260 660,590 940,680 1280,440" fill="none" stroke="rgba(255,255,255,0.03)" stroke-width="1"/>
    <polyline points="1190,290 1600,520" fill="none" stroke="rgba(225,6,0,0.22)" stroke-width="1.2"/>
  </svg>
</div>
<div class="career-bg-wash" aria-hidden="true"></div>`;

// Subtle vector racing-line ribbon sweeping behind car/track heroes
const RACING_RIBBON_SVG = `
<svg viewBox="0 0 900 420" preserveAspectRatio="xMidYMid meet" aria-hidden="true" style="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:0.42;">
  <path d="M-40,390 C140,310 210,120 390,150 C540,175 560,305 740,210 C820,165 880,95 940,70" fill="none" stroke="rgba(225,6,0,0.55)" stroke-width="16" stroke-linecap="round"/>
  <path d="M-20,355 C160,280 230,90 410,120 C560,145 580,275 760,180 C840,135 890,65 945,42" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="2" stroke-linecap="round"/>
  <path d="M-50,415 C120,335 190,150 370,180 C520,205 540,335 720,240 C800,195 865,125 935,100" fill="none" stroke="rgba(225,6,0,0.25)" stroke-width="3" stroke-linecap="round"/>
</svg>`;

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

function weatherDotClass(wetness: number): string {
  return wetness >= 0.55 ? 'is-wet' : wetness > 0 ? 'is-damp' : 'is-dry';
}

function renderIdentityEditor(
  d: DriverProfile,
  teamName: string,
  idPrefix: 'wi' | 'pi',
): string {
  const nat = nationalityMeta(d.nationality);
  const arch = archetypeMeta(d.archetype);
  return `
    <div class="id-stage">
      <div style="display:flex;flex-direction:column;gap:26px;">
        <div>
          <div class="career-kicker" style="margin-bottom:10px;">Driver Identity</div>
          <h2 class="career-h2">Your Grid Credentials</h2>
        </div>
        <div class="id-form-grid">
          <label class="c-field">First Name
            <input type="text" id="${idPrefix}-first" maxlength="20" value="${escapeHtml(d.firstName)}">
          </label>
          <label class="c-field">Last Name
            <input type="text" id="${idPrefix}-last" maxlength="20" value="${escapeHtml(d.lastName)}">
          </label>
          <label class="c-field">Broadcast Code
            <input type="text" id="${idPrefix}-code" maxlength="3" value="${escapeHtml(d.code)}" style="text-transform:uppercase;font-family:var(--font-mono);">
          </label>
          <label class="c-field">Country / Region
            <select id="${idPrefix}-nat">
              ${NATIONALITIES.map(n => `<option value="${n.code}" ${n.code === d.nationality ? 'selected' : ''}>${n.flag} ${n.label}</option>`).join('')}
            </select>
          </label>
        </div>
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div class="career-kicker">Driving Archetype</div>
          <div class="id-arch-grid">
            ${DRIVER_ARCHETYPES.map(a => `
              <button type="button" class="id-arch-tile" data-${idPrefix}-arch="${a.id}" aria-pressed="${d.archetype === a.id}">
                <strong>${escapeHtml(a.label)}</strong>
                <small>${escapeHtml(a.bonus)}</small>
              </button>`).join('')}
          </div>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:18px;">
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;">
          <span class="career-kicker">Choose Race Number</span>
          <label class="c-field" style="flex-direction:row;align-items:center;gap:10px;">
            <span>Custom</span>
            <input type="number" id="${idPrefix}-num" min="1" max="99" value="${d.number}" style="width:62px;text-align:center;font-family:var(--font-mono);padding:4px 2px;">
          </label>
        </div>
        <div class="id-num-grid" role="group" aria-label="Race numbers">
          ${POPULAR_RACE_NUMBERS.map(num => `
            <button type="button" class="id-num-tile" data-${idPrefix}-num="${num}" aria-pressed="${d.number === num}">${num}</button>`).join('')}
        </div>
        <div class="id-card-preview">
          <div style="display:flex;flex-direction:column;gap:4px;">
            <span class="career-kicker">${nat.flag} ${escapeHtml(d.code)} · ${escapeHtml(teamName)}</span>
            <strong style="font:900 24px/1 var(--font-display);text-transform:uppercase;color:#fff;">${escapeHtml(formatDriverFullName(d))}</strong>
            <span class="career-muted" style="font-size:11.5px;">${escapeHtml(arch.label)} — ${escapeHtml(arch.tagline)}</span>
          </div>
          <span class="id-card-preview-num">#${d.number}</span>
        </div>
      </div>
    </div>`;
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
  let radioFilter: RadioCategory | 'all' = 'all';
  let radioQuery = '';
  let nextSeasonTeam: number | null = null;
  let nextSeasonCar: string | null = null;
  let wizardStep: WizardStep = 0;
  let wizard: {
    format: ChampionshipFormatId;
    carId: string;
    teamIndex: number;
    difficulty: number;
    baseLaps: number;
    fullDuration: boolean;
    seed: number;
    driver: DriverProfile;
  } = {
    format: 'world',
    carId: cb.currentEvent.car.id,
    teamIndex: DEFAULT_TEAM,
    difficulty: 0.96,
    baseLaps: 6,
    fullDuration: false,
    seed: generateSeed(),
    driver: createDefaultDriverProfile(),
  };

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
    cb.onClose();
  };

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);

  const persist = async (next: CareerState, rerender = true) => {
    state = next;
    await storage.setKV(CAREER_STORAGE_KEY, next);
    if (!closed && rerender) render();
  };

  const applyTeamTheme = (teamIndex: number) => {
    const team = TEAMS[teamIndex] ?? TEAMS[DEFAULT_TEAM];
    backdrop.style.setProperty('--c-team', hex(team.color));
  };

  const bindIdentityControls = (
    prefix: 'wi' | 'pi',
    mutate: (fn: (d: DriverProfile) => void, rerender?: boolean) => void,
  ) => {
    backdrop.querySelector(`#${prefix}-first`)?.addEventListener('change', e =>
      mutate(d => { d.firstName = (e.target as HTMLInputElement).value.trim() || 'Driver'; }, true));
    backdrop.querySelector(`#${prefix}-last`)?.addEventListener('change', e =>
      mutate(d => { d.lastName = (e.target as HTMLInputElement).value.trim() || 'One'; }, true));
    backdrop.querySelector(`#${prefix}-code`)?.addEventListener('change', e =>
      mutate(d => { d.code = sanitizeDriverCode((e.target as HTMLInputElement).value, d.lastName); }, true));
    backdrop.querySelector(`#${prefix}-nat`)?.addEventListener('change', e =>
      mutate(d => { d.nationality = (e.target as HTMLSelectElement).value as NationalityCode; }, true));
    backdrop.querySelector(`#${prefix}-num`)?.addEventListener('change', e =>
      mutate(d => { d.number = Math.min(99, Math.max(1, Math.round(Number((e.target as HTMLInputElement).value) || 27))); }, true));
    backdrop.querySelectorAll<HTMLButtonElement>(`[data-${prefix}-num]`).forEach(btn => {
      btn.addEventListener('click', () =>
        mutate(d => { d.number = Number(btn.getAttribute(`data-${prefix}-num`)); }, true));
    });
    backdrop.querySelectorAll<HTMLButtonElement>(`[data-${prefix}-arch]`).forEach(btn => {
      btn.addEventListener('click', () =>
        mutate(d => { d.archetype = btn.getAttribute(`data-${prefix}-arch`) as DriverArchetypeId; }, true));
    });
  };

  const renderWizard = () => {
    applyTeamTheme(wizard.teamIndex);
    const chosenCar = cars.find(e => e.car.id === wizard.carId)?.car ?? cars[0].car;
    const team = TEAMS[wizard.teamIndex];
    const meta = TEAM_META[wizard.teamIndex];
    const stepLabels = ['01 Format', '02 Car', '03 Team', '04 Driver'];
    const base = import.meta.env.BASE_URL;

    let stepHtml = '';
    if (wizardStep === 0) {
      stepHtml = `
        <img class="wiz-hero-photo" src="${base}assets/menu/driver-career.webp" alt="" aria-hidden="true">
        <div class="wiz-hero-banner">
          <span class="career-kicker is-tag">New GT3 Career</span>
          <h1 class="career-display">Select Championship</h1>
          <p class="career-muted" style="max-width:520px;">Every season seed generates a unique calendar order, weather forecast, rival form curve, and principal target.</p>
        </div>
        <div class="wiz-format-grid" role="group" aria-label="Championship format">
          ${CHAMPIONSHIP_FORMATS.map(f => `
            <button type="button" class="wiz-format-card" data-format="${f.id}" aria-pressed="${wizard.format === f.id}">
              <div class="wiz-format-num">${f.rounds}<span>ROUNDS</span></div>
              <div>
                <strong>${escapeHtml(f.label)}</strong>
                <small>${escapeHtml(f.tagline)}</small>
              </div>
            </button>`).join('')}
        </div>
        <div class="wiz-inline-controls">
          <label class="c-field">AI Difficulty
            <select id="cw-diff">
              ${DIFFICULTY_PRESETS.map(p => `<option value="${p.skill}" ${Math.abs(p.skill - wizard.difficulty) < 0.005 ? 'selected' : ''}>${p.label}</option>`).join('')}
            </select>
          </label>
          <label class="c-field">Base Race Laps
            <input type="number" id="cw-laps" min="2" max="44" value="${wizard.baseLaps}">
          </label>
          <label class="c-field">Practice / Quali
            <select id="cw-duration">
              <option value="short" ${!wizard.fullDuration ? 'selected' : ''}>Short (5–6 min)</option>
              <option value="full" ${wizard.fullDuration ? 'selected' : ''}>Full (12–60 min)</option>
            </select>
          </label>
        </div>`;
    } else if (wizardStep === 1) {
      stepHtml = `
        <div class="wiz-car-stage">
          <div class="wiz-car-specs">
            <span class="career-kicker is-tag">GT3 Class · ${cars.length} Machines</span>
            <h1 class="career-display">${escapeHtml(chosenCar.displayName)}</h1>
            <div class="wiz-spec-row">
              <div class="wiz-spec"><small>Powertrain</small><strong>${escapeHtml(chosenCar.engineLabel)}</strong></div>
              <div class="wiz-spec"><small>Dry Mass</small><strong>${chosenCar.dryMassKg.toLocaleString()} kg</strong></div>
              <div class="wiz-spec"><small>Category</small><strong>FIA GT3</strong></div>
              <div class="wiz-spec"><small>Format</small><strong>${escapeHtml(CHAMPIONSHIP_FORMATS.find(f => f.id === wizard.format)?.label ?? 'World')}</strong></div>
            </div>
          </div>
          <div class="wiz-car-hero">
            ${RACING_RIBBON_SVG}
            ${carPortrait(chosenCar, '(max-width: 900px) 92vw, 720px')}
          </div>
        </div>
        <div class="wiz-bottom-rail" role="group" aria-label="Choose your GT3 car">
          ${cars.map(({ car }) => `
            <button type="button" class="wiz-car-tile" data-car="${car.id}" aria-pressed="${car.id === wizard.carId}">
              ${carPortrait(car, '162px', true)}
              <span>${escapeHtml(car.displayName)}</span>
            </button>`).join('')}
        </div>`;
    } else if (wizardStep === 2) {
      stepHtml = `
        <div class="wiz-team-hero">
          <span class="career-kicker is-tag" style="background:${hex(team.color)};">Target P${meta.targetPosition} · ${escapeHtml(meta.sponsor)}</span>
          <h1 class="career-display">${escapeHtml(team.name)}</h1>
          <p class="wiz-team-quote">“${escapeHtml(meta.philosophy)}”</p>
          <div class="wiz-team-stats">
            <div class="wiz-spec"><small>Team Principal</small><strong>${escapeHtml(meta.principal)}</strong></div>
            <div class="wiz-spec"><small>Race Engineer</small><strong>${escapeHtml(meta.engineer)}</strong></div>
            <div class="wiz-spec"><small>Teammate</small><strong>${escapeHtml(DRIVERS[wizard.teamIndex * 2].name)}</strong></div>
            <div class="wiz-spec"><small>Season Target</small><strong>P${meta.targetPosition}</strong></div>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div class="career-kicker">Choose Your Seat · 10 GT3 Teams</div>
          <div class="wiz-team-grid" role="group" aria-label="Choose your team">
            ${TEAMS.map((t, i) => `
              <button type="button" class="wiz-team-tile" data-team="${i}" aria-pressed="${wizard.teamIndex === i}" style="--tc:${hex(t.color)};">
                <strong>${escapeHtml(t.name)}</strong>
                <small>TARGET P${TEAM_META[i].targetPosition} · ${escapeHtml(TEAM_META[i].sponsor.toUpperCase())}</small>
              </button>`).join('')}
          </div>
        </div>`;
    } else {
      stepHtml = renderIdentityEditor(wizard.driver, team.name, 'wi');
    }

    backdrop.innerHTML = `
      ${CAREER_BG_SVG}
      <div class="career-shell is-wizard">
        <header class="career-topbar">
          <div class="career-nav-left">
            <div class="career-wordmark"><span class="career-wordmark-bar"></span><strong>Limitline</strong></div>
            <nav class="career-tabs" aria-label="Career setup steps">
              ${stepLabels.map((lbl, idx) => `
                <button type="button" class="career-tab ${wizardStep === idx ? 'is-active' : ''}" data-wstep="${idx}" aria-selected="${wizardStep === idx}">${lbl}</button>`).join('')}
            </nav>
          </div>
          <div class="career-top-right">
            <button type="button" class="career-seed-btn" id="cw-reroll" title="Roll a unique season seed">${formatSeedCode(wizard.seed)} ↻</button>
            <button type="button" class="career-close-btn" id="cw-close">Close</button>
          </div>
        </header>
        <main class="career-body is-wizard-stage">${stepHtml}</main>
        <footer class="career-footer">
          <button type="button" class="c-btn is-sm" id="cw-back" ${wizardStep === 0 ? 'disabled' : ''}>← Back</button>
          <div class="wiz-dots" aria-hidden="true">
            ${[0, 1, 2, 3].map(i => `<i class="${i === wizardStep ? 'is-on' : i < wizardStep ? 'is-done' : ''}"></i>`).join('')}
          </div>
          ${wizardStep < 3
            ? `<button type="button" class="c-btn is-white is-sm" id="cw-next">Next Step →</button>`
            : `<button type="button" class="c-btn is-primary is-sm" id="cw-start">Sign Contract &amp; Enter Paddock →</button>`}
        </footer>
      </div>`;

    backdrop.querySelector('#cw-close')?.addEventListener('click', close);
    backdrop.querySelector('#cw-reroll')?.addEventListener('click', () => {
      wizard.seed = generateSeed();
      renderWizard();
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-wstep]').forEach(btn => {
      btn.addEventListener('click', () => {
        wizardStep = Number(btn.dataset.wstep) as WizardStep;
        renderWizard();
      });
    });
    backdrop.querySelector('#cw-back')?.addEventListener('click', () => {
      if (wizardStep > 0) {
        wizardStep = (wizardStep - 1) as WizardStep;
        renderWizard();
      }
    });
    backdrop.querySelector('#cw-next')?.addEventListener('click', () => {
      if (wizardStep < 3) {
        wizardStep = (wizardStep + 1) as WizardStep;
        renderWizard();
      }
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
    bindIdentityControls('wi', (fn, rerender) => {
      fn(wizard.driver);
      if (rerender) renderWizard();
    });
    backdrop.querySelector('#cw-start')?.addEventListener('click', () => {
      const created = createCareerState({
        ...wizard,
        driver: { ...wizard.driver },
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

    return `
      <section class="pad-hero">
        <div class="pad-hero-copy">
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <span class="career-kicker is-tag">Round ${s.roundIndex + 1} / ${s.calendar.length}</span>
            <span class="career-kicker">${escapeHtml(round.format)} · Season ${s.season}</span>
          </div>
          <h1 class="career-display">${escapeHtml(round.shortName)}</h1>
          <div class="pad-spec-strip">
            <div class="pad-spec"><small>Country</small><strong>${escapeHtml(round.country)}</strong></div>
            <div class="pad-spec"><small>Length</small><strong>${(round.lengthM / 1000).toFixed(3)} km</strong></div>
            <div class="pad-spec"><small>Distance</small><strong>${round.laps} Laps</strong></div>
            <div class="pad-spec"><small>Conditions</small><strong><i class="c-dot ${weatherDotClass(round.wetness)}"></i>${round.weatherLabel} · ${TIMES[round.timeOfDay]}</strong></div>
            <div class="pad-spec"><small>Team</small><strong>${escapeHtml(team.name)}</strong></div>
          </div>
          <div class="pad-actions">
            <button type="button" class="c-btn is-primary" id="cp-primary">${primaryLabel}</button>
            ${s.phase < 7 ? `<button type="button" class="c-btn" id="cp-sim-round">Simulate Round</button>` : ''}
            <button type="button" class="c-btn" id="cp-open-profile">Driver Profile</button>
          </div>
        </div>
        <div class="pad-map">
          ${RACING_RIBBON_SVG}
          <canvas width="720" height="400" data-circuit-map="${round.circuitId}" data-map-detail aria-label="${escapeHtml(round.shortName)} circuit layout"></canvas>
        </div>
      </section>

      <ol class="pad-stepper" aria-label="Weekend schedule">
        ${SESSIONS.map((ses, idx) => `<li class="${idx < s.phase ? 'is-done' : idx === s.phase ? 'is-active' : ''}">${ses.label.replace('Free Practice ', 'FP').replace('Qualifying · ', '')}</li>`).join('')}
      </ol>

      ${s.phase === 6 ? `<div><div class="career-section-head"><h3>Race Tyre Strategy</h3><small>${round.laps} laps · ${round.weatherLabel}</small></div><div id="cp-strategy" style="padding-top:12px;"></div></div>` : ''}

      ${s.results.length && s.previousLabel ? `
        <div>
          <div class="career-section-head"><h3>${escapeHtml(s.previousLabel)} Classification</h3><small>Top 10</small></div>
          <table class="tower-table" style="margin-top:8px;">
            <thead><tr><th>Pos</th><th>Driver</th><th>Team</th><th style="text-align:right;">Time</th></tr></thead>
            <tbody>
              ${s.results.slice(0, 10).map((row, idx) => {
                const d = DRIVERS[row.driverId];
                const isMe = row.driverId === getPlayerDriverId(s);
                return `<tr class="${isMe ? 'is-player' : ''}">
                  <td>${idx + 1}</td>
                  <td class="is-name"><span class="team-tick" style="background:${hex(TEAMS[d.team].color)};"></span>${isMe ? escapeHtml(formatDriverShortName(s.driver)) : escapeHtml(d.name)}</td>
                  <td>${escapeHtml(TEAMS[d.team].name)}</td>
                  <td class="is-pts">${row.disqualified ? 'DSQ' : row.timeMs === undefined ? 'DNF' : formatLapTime(row.timeMs)}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>` : ''}

      <div class="pad-dock">
        <div class="pad-dock-col">
          <div class="pad-dock-label">Championship</div>
          <div class="pad-big-stats">
            <div class="pad-big-stat"><strong>P${playerRank}</strong><small>Standing</small></div>
            <div class="pad-big-stat"><strong>${playerStats?.points ?? 0}</strong><small>Points</small></div>
            <div class="pad-big-stat"><strong>${playerStats?.wins ?? 0}</strong><small>Wins</small></div>
          </div>
          <div class="c-meter">
            <div class="c-meter-head"><span>Principal Trust</span><span>${s.trust}%</span></div>
            <div class="c-bar"><i style="width:${s.trust}%;"></i></div>
          </div>
        </div>

        <div class="pad-dock-col">
          <div class="pad-dock-label">Objectives · Target P${s.sponsorTarget}</div>
          ${s.objectives.map(obj => `
            <div class="c-meter">
              <div class="c-meter-head">
                <span>${escapeHtml(obj.label)}</span>
                <span>${obj.completed ? 'DONE' : `${obj.progress}/${obj.target}`}</span>
              </div>
              <div class="c-bar ${obj.completed ? 'is-red' : ''}"><i style="width:${Math.min(100, (obj.progress / Math.max(1, obj.target)) * 100)}%;"></i></div>
            </div>`).join('')}
        </div>

        <div class="pad-dock-col">
          <div class="pad-dock-label">Rivalry &amp; H2H</div>
          <div class="pad-big-stats">
            <div class="pad-big-stat"><strong>${s.teammateH2H.player}–${s.teammateH2H.teammate}</strong><small>vs ${escapeHtml(mate.name)}</small></div>
          </div>
          <span class="career-muted" style="font-size:12px;">Season rival: <strong style="color:#fff;">${escapeHtml(rival.name)}</strong> (${s.stats[rival.id]?.points ?? 0} pts)</span>
        </div>

        <div class="pad-dock-col">
          <div class="pad-dock-label">Pit Wall · ${escapeHtml(s.seedCode)}</div>
          <span class="career-muted" style="font-size:12px;">Engineer: <strong style="color:#fff;">${escapeHtml(meta.engineer)}</strong></span>
          <span class="career-muted" style="font-size:12px;">${countRadioMessages()} radio calls · VHF ${s.radioSfx ? 'ON' : 'OFF'} · Voice ${s.voiceRadio ? 'ON' : 'OFF'}</span>
          <div class="c-meter" style="margin-top:auto;">
            <div class="c-meter-head"><span>Team Morale</span><span>${s.morale}%</span></div>
            <div class="c-bar is-red"><i style="width:${s.morale}%;"></i></div>
          </div>
        </div>
      </div>`;
  };

  const renderCalendarTab = (s: CareerState): string => `
    <div class="career-section-head">
      <h3>Season ${s.season} Calendar</h3>
      <small>${s.calendar.filter(r => r.completed).length} / ${s.calendar.length} Completed · ${s.seedCode}</small>
    </div>
    <div class="cal-grid">
      ${s.calendar.map(r => {
        const isCurrent = r.index === s.roundIndex;
        const winner = r.winnerDriverId !== undefined ? DRIVERS[r.winnerDriverId] : undefined;
        return `
          <article class="cal-tile ${isCurrent ? 'is-current' : ''} ${r.completed ? 'is-done' : ''}">
            <div class="cal-tile-head">
              <span>R${String(r.index + 1).padStart(2, '0')} · ${r.format}</span>
              <span><i class="c-dot ${weatherDotClass(r.wetness)}"></i>${r.weatherLabel}</span>
            </div>
            <canvas width="320" height="120" data-circuit-map="${r.circuitId}" aria-hidden="true"></canvas>
            <strong>${escapeHtml(r.shortName)}</strong>
            <span class="career-muted" style="font-size:11.5px;">${escapeHtml(r.country)} · ${r.laps} laps · ${TIMES[r.timeOfDay]}</span>
            <div class="cal-tile-foot">
              ${r.completed
                ? `<span>${r.playerFinish ? `P${r.playerFinish} (+${r.playerPoints ?? 0})` : 'DNF'}</span><span>${winner ? escapeHtml(winner.name) : ''}</span>`
                : isCurrent
                  ? `<span>CURRENT</span><span>${escapeHtml(SESSIONS[s.phase]?.label ?? 'DEBRIEF')}</span>`
                  : `<span>${(r.lengthM / 1000).toFixed(2)} km</span><span></span>`}
            </div>
          </article>`;
      }).join('')}
    </div>`;

  const renderStandingsTab = (s: CareerState): string => {
    const drivers = careerDriverStandings(s);
    const teams = careerConstructorStandings(s);
    const mate = DRIVERS[getTeammateDriverId(s)];
    const total = Math.max(1, s.teammateH2H.player + s.teammateH2H.teammate);
    const pct = (s.teammateH2H.player / total) * 100;
    return `
      <div class="h2h-strip">
        <div>
          <span class="career-kicker" style="display:block;margin-bottom:6px;">You</span>
          <strong style="font:900 22px/1 var(--font-display);text-transform:uppercase;color:#fff;">${escapeHtml(formatDriverShortName(s.driver))}</strong>
          <div class="c-bar is-red" style="margin-top:10px;"><i style="width:${pct}%;"></i></div>
        </div>
        <span class="h2h-score">${s.teammateH2H.player} : ${s.teammateH2H.teammate}</span>
        <div style="text-align:right;">
          <span class="career-kicker" style="display:block;margin-bottom:6px;">Teammate</span>
          <strong style="font:900 22px/1 var(--font-display);text-transform:uppercase;color:#fff;">${escapeHtml(mate.name)}</strong>
          <div class="c-bar" style="margin-top:10px;"><i style="width:${100 - pct}%;margin-left:auto;"></i></div>
        </div>
      </div>
      <div class="tower-split">
        <section>
          <div class="career-section-head"><h3>Drivers Championship</h3><small>25–18–15–12–10–8–6–4–2–1 + FL</small></div>
          <div style="overflow-x:auto;margin-top:10px;">
            <table class="tower-table">
              <thead><tr><th>Pos</th><th>Driver</th><th>W</th><th>Pod</th><th>Pole</th><th style="text-align:right;">Pts</th></tr></thead>
              <tbody>
                ${drivers.map((d, i) => `
                  <tr class="${d.isPlayer ? 'is-player' : ''}">
                    <td>${i + 1}</td>
                    <td class="is-name"><span class="team-tick" style="background:${hex(d.color)};"></span>${escapeHtml(d.displayName)}</td>
                    <td>${d.stats.wins}</td>
                    <td>${d.stats.podiums}</td>
                    <td>${d.stats.poles}</td>
                    <td class="is-pts">${d.stats.points}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </section>
        <section>
          <div class="career-section-head"><h3>Constructors Championship</h3><small>10 Teams</small></div>
          <table class="tower-table" style="margin-top:10px;">
            <thead><tr><th>Pos</th><th>Team</th><th>W</th><th>Pod</th><th style="text-align:right;">Pts</th></tr></thead>
            <tbody>
              ${teams.map((t, i) => `
                <tr class="${t.isPlayerTeam ? 'is-player' : ''}">
                  <td>${i + 1}</td>
                  <td class="is-name"><span class="team-tick" style="background:${hex(t.color)};"></span>${escapeHtml(t.name)}</td>
                  <td>${t.wins}</td>
                  <td>${t.podiums}</td>
                  <td class="is-pts">${t.points}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </section>
      </div>`;
  };

  const renderTeamTab = (s: CareerState): string => {
    const team = TEAMS[s.teamIndex];
    const meta = TEAM_META[s.teamIndex];
    const devLvl = getCareerDevelopmentLevel(s);
    const chosenCar = cars.find(e => e.car.id === (nextSeasonCar ?? s.carId))?.car ?? cars[0].car;
    return `
      <section class="wiz-car-stage" style="min-height:220px;">
        <div class="wiz-car-specs">
          <span class="career-kicker is-tag" style="background:${hex(team.color)};">${escapeHtml(meta.sponsor)}</span>
          <h1 class="career-display">${escapeHtml(team.name)}</h1>
          <p class="career-muted">“${escapeHtml(meta.philosophy)}”</p>
          <div class="wiz-spec-row">
            <div class="wiz-spec"><small>Principal</small><strong>${escapeHtml(meta.principal)}</strong></div>
            <div class="wiz-spec"><small>Engineer</small><strong>${escapeHtml(meta.engineer)}</strong></div>
            <div class="wiz-spec"><small>RP Bank</small><strong>${s.researchPoints} RP</strong></div>
            <div class="wiz-spec"><small>Dev Spec</small><strong>${devLvl}/3 (+${(devLvl * 0.65).toFixed(2)}°)</strong></div>
          </div>
        </div>
        <div class="wiz-car-hero">
          ${RACING_RIBBON_SVG}
          ${carPortrait(chosenCar, '(max-width: 900px) 92vw, 600px')}
        </div>
      </section>

      <section>
        <div class="career-section-head"><h3>GT3 R&amp;D Engineering</h3><small>${s.researchPoints} RP Available</small></div>
        <div class="rd-strip">
          ${RD_BRANCHES.map(branch => {
            const st = s.rd[branch.id];
            const cost = getRdUpgradeCost(st);
            const maxed = st.level >= 3;
            const afford = s.researchPoints >= cost;
            return `
              <div class="rd-col ${maxed ? 'is-max' : ''}">
                <div style="display:flex;justify-content:space-between;align-items:baseline;">
                  <strong style="font:900 18px/1 var(--font-display);text-transform:uppercase;color:#fff;">${escapeHtml(branch.label)}</strong>
                  <span style="font:700 10.5px/1 var(--font-mono);color:var(--c-faint);">LVL ${st.level}/3</span>
                </div>
                <p class="career-muted" style="font-size:12px;">${escapeHtml(branch.effect)}</p>
                <div class="rd-pips">${[0, 1, 2].map(i => `<i class="${i < st.level ? 'is-on' : ''}"></i>`).join('')}</div>
                <button type="button" class="c-btn is-sm ${afford && !maxed ? 'is-white' : ''}" data-rd="${branch.id}" ${maxed || !afford ? 'disabled' : ''}>
                  ${maxed ? 'Maxed Out' : `Spec ${st.level + 1} · ${cost} RP`}
                </button>
              </div>`;
          }).join('')}
        </div>
      </section>

      ${s.offers.length ? `
        <section style="display:flex;flex-direction:column;gap:14px;">
          <div class="career-section-head"><h3>Season ${s.season + 1} Contract Offers</h3><small>Select seat &amp; launch next season</small></div>
          <div class="offer-grid">
            ${s.offers.map(o => {
              const ot = TEAMS[o.teamIndex];
              const selected = (nextSeasonTeam ?? s.teamIndex) === o.teamIndex;
              return `
                <div class="offer-tile ${selected ? 'is-selected' : ''}" style="--tc:${hex(ot.color)};">
                  <span class="career-kicker">${escapeHtml(o.role)} · Target P${o.targetPosition} · +${o.bonusRp} RP</span>
                  <strong style="font:900 22px/1 var(--font-display);text-transform:uppercase;color:#fff;">${escapeHtml(ot.name)}</strong>
                  <p class="career-muted" style="font-size:12px;">${escapeHtml(o.reason)}</p>
                  <button type="button" class="c-btn is-sm ${selected ? 'is-white' : ''}" data-offer="${o.teamIndex}">
                    ${selected ? 'Selected' : 'Select Seat'}
                  </button>
                </div>`;
            }).join('')}
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:16px;align-items:flex-end;">
            <label class="c-field" style="min-width:220px;">Next Season Car
              <select id="co-car">
                ${cars.map(({ car }) => `<option value="${car.id}" ${car.id === (nextSeasonCar ?? s.carId) ? 'selected' : ''}>${escapeHtml(car.displayName)}</option>`).join('')}
              </select>
            </label>
            <button type="button" class="c-btn is-primary" id="co-sign">Sign Contract &amp; Start Season ${s.season + 1} →</button>
          </div>
        </section>` : ''}`;
  };

  const renderCommsTab = (s: CareerState): string => {
    const q = radioQuery.trim().toLowerCase();
    const filtered = RADIO_LIBRARY.filter(msg =>
      (radioFilter === 'all' || msg.category === radioFilter)
      && (!q || msg.text.toLowerCase().includes(q) || msg.category.includes(q)),
    );
    return `
      <div class="legacy-strip">
        <div class="legacy-cell"><strong>${s.careerTotals.seasons}</strong><small>Seasons</small></div>
        <div class="legacy-cell"><strong>${s.careerTotals.titles}</strong><small>Titles</small></div>
        <div class="legacy-cell"><strong>${s.careerTotals.wins}</strong><small>Wins</small></div>
        <div class="legacy-cell"><strong>${s.careerTotals.podiums}</strong><small>Podiums</small></div>
        <div class="legacy-cell"><strong>${s.careerTotals.poles}</strong><small>Poles</small></div>
        <div class="legacy-cell"><strong>${s.careerTotals.starts}</strong><small>Starts</small></div>
        <div class="legacy-cell"><strong>${s.careerTotals.points}</strong><small>Points</small></div>
      </div>

      <div class="comms-split">
        <section style="display:flex;flex-direction:column;gap:14px;">
          <div class="career-section-head"><h3>Paddock Journal</h3><small>${s.journal.length} Entries</small></div>
          <div class="journal-list">
            ${s.journal.map(entry => `
              <div class="journal-entry">
                <small>S${entry.season} R${entry.round} · ${entry.type.toUpperCase()}</small>
                <strong>${escapeHtml(entry.headline)}</strong>
                <p>${escapeHtml(entry.detail)}</p>
              </div>`).join('')}
          </div>
        </section>

        <section style="display:flex;flex-direction:column;gap:14px;">
          <div class="career-section-head"><h3>GT3 Engineer Radio Bank</h3><small>${countRadioMessages()} Calls</small></div>
          <div class="radio-controls">
            <select id="cr-cat" aria-label="Radio category">
              <option value="all" ${radioFilter === 'all' ? 'selected' : ''}>All Categories (${countRadioMessages()})</option>
              ${(Object.keys(RADIO_CATEGORY_LABELS) as RadioCategory[]).map(cat =>
                `<option value="${cat}" ${radioFilter === cat ? 'selected' : ''}>${RADIO_CATEGORY_LABELS[cat]}</option>`).join('')}
            </select>
            <input type="search" id="cr-search" placeholder="Search radio…" value="${escapeHtml(radioQuery)}" style="flex:1;min-width:130px;">
            <label style="font:700 10.5px/1 var(--font-mono);color:var(--c-dim);display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input type="checkbox" id="cr-sfx" ${s.radioSfx ? 'checked' : ''}> VHF
            </label>
            <label style="font:700 10.5px/1 var(--font-mono);color:var(--c-dim);display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input type="checkbox" id="cr-voice" ${s.voiceRadio ? 'checked' : ''}> VOICE
            </label>
          </div>
          <div class="radio-list">
            ${filtered.slice(0, 80).map(msg => `
              <div class="radio-row">
                <span class="radio-cat">${msg.category}</span>
                <span>${escapeHtml(formatRadioText(msg.text, { pos: 3, gap: '0.7s', lap: 4, lapsLeft: 2, driver: DRIVERS[s.rivalDriverId].name, compound: 'mediums', penalty: 5 }))}</span>
                <button type="button" class="radio-play" data-play-radio="${msg.id}" aria-label="Preview radio line">▶</button>
              </div>`).join('')}
            ${filtered.length > 80 ? `<p class="career-muted" style="padding-top:10px;font-size:11.5px;">Showing 80 of ${filtered.length} matching messages — filter by category or keyword.</p>` : ''}
          </div>
        </section>
      </div>`;
  };

  const renderProfileTab = (s: CareerState): string => `
    ${renderIdentityEditor(s.driver, TEAMS[s.teamIndex].name, 'pi')}
    <div style="display:flex;justify-content:flex-end;padding-top:18px;border-top:1px solid var(--c-line);">
      <button type="button" class="c-btn is-sm" id="ch-reset">Reset &amp; Start New Career</button>
    </div>`;

  const render = () => {
    if (!state) {
      renderWizard();
      return;
    }
    const s = state;
    const round = getCurrentRound(s);
    applyTeamTheme(s.teamIndex);

    const tabs: [HubTab, string][] = [
      ['paddock', 'Paddock'],
      ['calendar', 'Calendar'],
      ['standings', 'Standings'],
      ['team', 'Team & R&D'],
      ['comms', 'Comms'],
      ['profile', 'Driver'],
    ];

    const bodyHtml = activeTab === 'paddock' ? renderPaddockTab(s)
      : activeTab === 'calendar' ? renderCalendarTab(s)
        : activeTab === 'standings' ? renderStandingsTab(s)
          : activeTab === 'team' ? renderTeamTab(s)
            : activeTab === 'comms' ? renderCommsTab(s)
              : renderProfileTab(s);

    backdrop.innerHTML = `
      ${CAREER_BG_SVG}
      <div class="career-shell">
        <header class="career-topbar">
          <div class="career-nav-left">
            <div class="career-wordmark"><span class="career-wordmark-bar"></span><strong>Limitline</strong></div>
            <nav class="career-tabs" role="tablist" aria-label="Career hub sections">
              ${tabs.map(([id, label]) => `<button type="button" class="career-tab" role="tab" data-tab="${id}" aria-selected="${activeTab === id}">${label}</button>`).join('')}
            </nav>
          </div>
          <div class="career-top-right">
            <div class="career-meta-line">
              <span>R${s.roundIndex + 1}/${s.calendar.length} ${escapeHtml(round.shortName.toUpperCase())}</span>
              <span class="career-meta-sep">|</span>
              <strong>${s.researchPoints} RP</strong>
              <span class="career-meta-sep">|</span>
              <span>${nationalityMeta(s.driver.nationality).flag} ${escapeHtml(s.driver.code)} #${s.driver.number}</span>
            </div>
            <button type="button" class="career-close-btn" id="ch-close">Close</button>
          </div>
        </header>
        <main class="career-body">${bodyHtml}</main>
      </div>`;

    drawCircuitTiles(backdrop);

    const strategy = activeTab === 'paddock' && s.phase === 6
      ? raceStrategy(round.wetness, round.laps, backdrop.querySelector<HTMLElement>('#cp-strategy'))
      : undefined;

    backdrop.querySelector('#ch-close')?.addEventListener('click', close);
    backdrop.querySelector('#ch-reset')?.addEventListener('click', () => {
      if (typeof window !== 'undefined' && !window.confirm('Start a new unique GT3 Career? Your current career save will be replaced.')) return;
      state = null;
      wizardStep = 0;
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
    backdrop.querySelector('#cp-open-profile')?.addEventListener('click', () => {
      activeTab = 'profile';
      render();
    });
    backdrop.querySelector('#cp-sim-round')?.addEventListener('click', () => {
      const cur = state ?? s;
      const results = simulateRoundResults(cur);
      const completed = completeCareerSession({ ...cur, phase: 6 }, results);
      void persist(completed);
    });
    backdrop.querySelector('#cp-primary')?.addEventListener('click', () => {
      const cur = state ?? s;
      if (cur.phase < 7) {
        const config = getCareerSessionConfig(cur);
        if (!config) return;
        const meta = TEAM_META[cur.teamIndex];
        config.tyrePlan = strategy;
        config.radioSpeaker = meta.engineer;
        config.voiceRadio = cur.voiceRadio;
        config.radioSfx = cur.radioSfx;
        const eventId = getCareerEventId(cur);
        close();
        cb.onDriveSession(cur, config, eventId);
      } else if (cur.roundIndex >= cur.calendar.length - 1) {
        activeTab = 'team';
        render();
      } else {
        void persist(advanceCareer(cur));
      }
    });

    // Profile identity events
    bindIdentityControls('pi', (fn, rerender) => {
      const current = state ?? s;
      const nextDriver: DriverProfile = { ...current.driver };
      fn(nextDriver);
      const nextState: CareerState = { ...current, driver: nextDriver };
      state = nextState;
      void storage.setKV(CAREER_STORAGE_KEY, nextState);
      if (rerender && !closed) render();
    });

    // Team & R&D events
    backdrop.querySelectorAll<HTMLButtonElement>('[data-rd]').forEach(btn => {
      btn.addEventListener('click', () => void persist(purchaseRdUpgrade(state ?? s, btn.dataset.rd as RdBranchId)));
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
      const cur = state ?? s;
      const next = advanceCareer(cur, nextSeasonTeam ?? cur.teamIndex, nextSeasonCar ?? cur.carId);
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
        const cur = state ?? s;
        const msg = RADIO_LIBRARY.find(m => m.id === btn.dataset.playRadio);
        if (!msg) return;
        const text = formatRadioText(msg.text, {
          pos: 3, gap: '0.7s', lap: 4, lapsLeft: 2,
          driver: DRIVERS[cur.rivalDriverId].name, compound: 'mediums', penalty: 5,
        });
        if (cur.radioSfx) playVhfBeep(msg.priority === 'critical' ? 'alert' : 'open');
        if (cur.voiceRadio) speakRadioLine(text);
      });
    });
  };

  render();
  backdrop.focus({ preventScroll: true });
  return close;
}
