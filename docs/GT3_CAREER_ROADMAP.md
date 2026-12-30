# LIMITLINE: GT3 World Series — "THE PADDOCK" Career Roadmap

> Living engineering roadmap for LIMITLINE's flagship single-player GT3 Driver Career Mode — targeting EA F1 24/25 broadcast presentation tailored authentically to GT3 racing, unique seeded seasons, crisp editorial UI, and deep multi-season longevity.
>
> **Status Policy:** Only genuinely built, wired, and verified items may be marked `[x]`. Items awaiting real CC0/permissive 3D assets, voice recordings, or multi-system integration stay `[ ]` honestly.

---

## Non-Negotiable Asset & Design Standards

1. **UI Identity:** Crisp modern motorsport broadcast UI — deep carbon obsidian surfaces (`#060709`–`#12141a`), stark inverted white active blocks (`#ffffff`), neutral slate metadata, and surgical GT3 racing red (`#e10600`). Open negative space, hairline dividers, bold condensed display typography, and tabular timing numerals — zero nested card soup, zero rainbow pill badges.
2. **Uniqueness & Replayability:** Every career save generates a deterministic seed that shapes calendar order/conditions, rival form ratings, teammate archetype, sponsor objectives, rivalry pairing, and team principal expectations.
3. **Commercial-Free Assets:** Pit props, garage equipment, marshals, and Safety Car `.glb` models added in later phases must be CC0 1.0 or verified permissive license with attribution in `public/assets/CREDITS.md`.
4. **Performance Budget:** Zero regressions to Low/Medium/High driving FPS. Heavy paddock/garage scenes lazy-load cleanly outside the active driving frame loop.

---

## Phase 0 — Architecture & Asset Audit

- [x] Map existing integration surface: 29 circuits (`src/track/mappedCircuits.ts`), 17 GT3 cars (`src/physics/vehicleConfig.ts` + `src/physics/gtRoster.ts`), 10 teams / 20 drivers (`src/sim/grid.ts`), Race Events (`src/sim/raceEvents.ts`), and `IndexedDB`/`localStorage` persistence (`src/core/storage.ts`).
- [x] Define persistent decoupled Career save key (`career:paddock:v1`) independent of per-vehicle `vehicleStorageKey` so Race Weekend stays untouched.
- [ ] Audit exact asset inventory for CC0/CC-BY **pit equipment**, **garage props**, and **GT3 Safety Car** `.glb` models (verify license per file before adding to `public/assets/`).
- [ ] Measure baseline asset sizes and define meshopt/KTX2 compression targets (`cars/` ~176 MB, `circuits/` ~61 MB, main JS bundle ~2.0 MB).

---

## Phase 1 — "The Paddock" Career Core, Broadcast UI & Radio System

### 1.1 Unique Seeded Career Engine (`src/career/careerState.ts`)
- [x] Deterministic PRNG (`mulberry32`) seed generated per career (displayable seed code, e.g. `GT3-8F4A-91C2`).
- [x] Selectable championship formats: **Sprint Series (6 rounds)**, **GT3 World Series (12 rounds)**, and **Grand Tour (18 rounds)** built from real `CIRCUIT_CATALOG` venues.
- [x] Unique season generation per seed: rotated round order (preserving iconic finale), per-round time-of-day (`daylight` / `golden-hour` / `night`), wetness forecast, sprint vs. endurance distance multiplier, rival driver form ratings, teammate profile, sponsor contract & team principal targets, and designated season rival.
- [x] Full 20-driver / 10-team championship tracking: points (`25-18-15-12-10-8-6-4-2-1` + fastest-lap bonus point in top 10), wins, podiums, poles, fastest laps, DNFs, points history, teammate head-to-head comparison.
- [x] Multi-round weekend progression: `FP1 → FP2 → FP3 → Q1 → Q2 → Q3 → Grand Prix` with round debrief, realistic AI race-result simulation for non-player/retired outcomes, and seamless transition to next round & next season.
- [x] 4-branch GT3 R&D engineering tree (**Aero**, **Powertrain**, **Tyre & Chassis**, **Pit Crew**), funded by session Research Points (`RP`). *(Note: `Aero` + `Powertrain` + `Chassis` currently feed `SessionConfig.development` front-wing spec; per-branch tyre-wear/pit-gun physics modifiers queued with Phase 2/4.)*
- [x] Season contract evaluation & next-season seat offers (retain seat, move up to rival works team, or rebuild at midfield team) based on points, objectives, and team principal trust.
- [x] Career timeline/journal log capturing signings, poles, podiums, wins, rivalries, R&D breakthroughs, and championship outcomes.
- [x] Full persistence via `src/core/storage.ts` + cross-circuit launch URL handoff (`?programme=career&drive=1&event=...`) without disturbing Race Weekend (`src/sim/weekend.ts`).

### 1.2 Lightweight Driver Identity (`src/career/driverProfile.ts`)
- [x] Concise driver identity schema: first name, last name, 3-letter broadcast code, racing number (`1–99`), nationality, and driving archetype (`Qualifier`, `Tyre Whisperer`, `Late Braker`, `Rain Master`, `Ironman`) with real gameplay RP/trust modifiers.

### 1.3 Authentic GT3 Race-Engineer Radio System (`src/career/radioLibrary.ts`, `src/audio/raceRadio.ts`)
- [x] **270 unique, authentic GT3 race-engineer radio messages** spanning 18 categories: race start & lights out, Turn 1 / lap 1, overtakes, defensive driving, gap deltas, sector/fastest lap, yellow flags & debris, blue flags, weather/rain/crossover, tyre temp/wear/cliff, fuel/lift-and-coast, pit window/box-box/stop complete/pit exit, brake overheat, track limits & penalties, team orders & rivalry, final lap, checkered/podium/win/DNF, and title clincher.
- [x] Smart radio scheduler: priority levels (`low` / `normal` / `high` / `critical`), category cooldowns, per-session message deduplication, and dynamic token templating (`{gap}`, `{pos}`, `{lap}`, `{lapsLeft}`, `{driver}`, `{compound}`, `{penalty}`).
- [x] Web Audio VHF radio fx engine (`src/audio/raceRadio.ts`): bandpass-filtered mic squelch/beep burst on open & close, subtle static tail, optional Web Speech API engineer voice toggle (off/on, non-blocking, safe fallback when unsupported).
- [x] Upgraded F1-style on-screen race-radio subtitle card (`#h-radio`) with engineer badge, animated audio bar, and priority accent (compact on mobile).
- [x] Live `Simulator` radio hooks covering lights out, pit request/assist/missed/stop/exit/penalty, tyre/fuel warnings, stewards notices, last lap, checkered/podium/win/DSQ, and retirement. *(Note: overtakes/defense/sector-purple/yellow-blue flag automatic triggers queued next.)*

### 1.4 Broadcast-Grade GT3 Career Hub & Onboarding (`src/ui/careerHub.ts`, `src/styles/careerHub.css`)
- [x] Full-screen broadcast-grade Career Hub triggered from `#m-career` on the Main Menu (leaves `#m-weekend` Race Weekend intact).
- [x] **4-Step Full-Bleed New Career Wizard:**
  - `01 FORMAT` — atmospheric motorsport backdrop, bold Championship Format cards (6/12/18 rounds), minimal inline AI/Laps/Session length row, seed reroll.
  - `02 CAR` — full-bleed GT3 car showcase with sweeping vector racing-line accent, floating spec readout, bottom horizontal selector rail (`2px` crisp white active frame).
  - `03 TEAM` — full-viewport dynamic team-livery tint, Principal/Engineer/Target showcase, sharp 10-team selector grid.
  - `04 IDENTITY` — Name/Code/Flag/Archetype + bold F1-style Race Number tile grid (`1–99` + custom).
- [x] **6 Crisp Single-Bar Navigation Tabs** (`PADDOCK` · `CALENDAR` · `STANDINGS` · `TEAM & R&D` · `COMMS` · `PROFILE`):
  - **Paddock** — open hero Next Round stage with luminous white circuit vector map, 7-segment weekend progress rail, bold Drive CTA, and flat 4-column bottom broadcast dock.
  - **Calendar** — clean hairline venue grid with circuit silhouettes, round tags, weather dot indicators, and white-framed active round.
  - **Standings** — broadcast timing tower for Drivers & Constructors + teammate head-to-head comparison bar.
  - **Team & R&D** — open car/team showcase, 4-branch R&D upgrade rail, end-of-season contract offers.
  - **Comms** — monochrome legacy KPI strip, timeline journal, searchable 270-line GT3 Radio Bank audition console (with VHF beep + optional TTS preview).
  - **Profile** — clean driver identity & bold race number selector.
- [x] Unit tests in `tests/career.test.ts` validating seeded uniqueness, calendar generation, standings math, R&D/contract transitions, driver identity persistence, and 270 unique radio lines + cooldown/deduplication rules.

---

## Phase 2 — Pit Equipment, Garage Props & Circuit Atmosphere

- [ ] Upgrade `src/graphics/pitCrew.ts` and pit equipment with higher-detail CC0 **Pit Equipment & Garage Props** GLBs: overhead pneumatic gantry & coiled air hoses, impact wheel guns, quick-lift jacks, tyre racks & blankets, pit-wall timing stand with emissive telemetry monitors, fuel rigs, fire extinguishers.
- [ ] Upgrade pit garage bays along all 29 circuits with realistic interior lighting, toolboxes, telemetry walls, and parked team equipment.

---

## Phase 3 — Broadcast Cameras, Race Ceremony, Safety Car, Commentary & Music

- [ ] **TV Broadcast Camera Director:** automated multi-angle director cutting between trackside telephoto pans, helicopter follow, onboard T-cam, pedal/rear-wing cam, and live overtake battle-framing (usable in replay, spectate, and post-race highlights).
- [ ] **Full Season-Opening & Race-Start Ceremony:** grid walk camera sweep, formation lap, double-file GT3 rolling start (and optional standing start), animated gantry lights, live grid info graphics.
- [ ] **Safety Car & Virtual Safety Car (VSC):** source/verify realistic CC0 GT3-spec Safety Car GLB with flashing LED roof lightbar, physical track deployment on major incidents, delta-gated VSC mode, pack bunching, wave-by logic, and restart radio sequence.
- [ ] **Checkered Flag & Podium Celebration:** cool-down lap radio, parc fermé arrival, trophies, confetti/champagne particles, national anthem cue, and team celebration.
- [ ] **Dynamic Race Commentary Engine:** dual-commentator (play-by-play + analyst) line bank synced to starts, overtakes, pit undercuts/overcuts, weather switches, incidents, fastest laps, and title deciders (with audio voice-pack/TTS integration).
- [ ] **Original / CC0 Motorsport Soundtrack:** adaptive stems for Showroom Lounge, Career Paddock, Grid Build-Up Tension, and Podium/Victory Fanfare with automatic ducking behind radio/commentary and dedicated Music volume slider.
- [ ] **Voice-Acted Engineer Radio Pack (optional upgrade):** swap/augment Web Speech engineer audio with pre-recorded or locally synthesized low-latency VHF radio audio clips for high-frequency calls.

---

## Phase 4 — Deep Multi-Season Simulation, Drama & Longevity

- [ ] **Silly Season & Driver Market:** AI contract renewals, promotions, retirements, rookie graduates, and mid-season driver swaps across all 10 teams between seasons.
- [ ] **Powertrain & Gearbox Reliability Allocations:** per-season engine/turbo/gearbox pools, thermal/over-rev wear carryover across rounds, mechanical failures (with authentic radio calls), and grid-drop penalties for extra components.
- [ ] **Stewards Room & Incident Justice:** automated collision fault attribution, warning strikes, track-limits black-and-white flags, drive-through/stop-and-go penalties, post-race protests, and repair cost deductions.
- [ ] **Rivalries & Paddock Press Interviews:** dynamic post-race press questions with branching choices shifting team principal trust, teammate morale, sponsor bonuses, rivalry heat, and media reputation.
- [ ] **Dynamic Mid-Race Weather Evolution:** live cloud/track-temp/rain-rate transitions across a race (dry → drizzle → full wet → drying groove), AI crossover pit strategy battles, and live puddles.
- [ ] **Endurance Specials & Classic Invitationals:** compressed day-to-dusk-to-night-to-dawn GT3 endurance rounds (driver stint fatigue/target windows), historic car guest shoots, and manufacturer license/sector challenges.
- [ ] **Legacy Trophy Room & Sharing:** multi-season Hall of Fame, Championship rings/trophies, career stats charts, JSON save export/import, ghost sharing, and leaderboards.

---

## Phase 5 — Performance, Polish & Test Hygiene

- [ ] Compress `public/assets/cars/` (~176 MB) and `public/assets/circuits/` (~61 MB) via `meshopt` + KTX2 Basis textures while preserving showroom & cockpit crispness.
- [ ] Code-split Career Hub / Studio / Telemetry / heavy views to trim the main JS bundle (~2.0 MB) and accelerate cold mobile loads.
- [ ] Add per-biome PMREM environment probes & contact-shadow grounding for paddock/garage/grid views.
- [ ] Reconcile pre-existing stale grass-tint expectations in `tests/gt7Graphics.test.ts` (post-`176c9a4` GT7 palette).
- [ ] Audit mobile landscape/portrait touch ergonomics across all Career Hub tabs and live radio subtitle cards.

---

## Completed Milestones Log

| Date | Commit | Milestone |
| :--- | :--- | :--- |
| 2026-12-30 | `6b8a180` | Pre-career baseline locked: smooth curved pit walls, cleared pit corridors, gigantic volumetric forests, Rayleigh alpine haze, baked world/track shadow & AO maps, tamed kerbs & bump stops. |
| 2026-12-30 | Phase 1 | Shipped **The Paddock** Phase 1 foundation: unique seeded 6/12/18-round GT3 Career engine, 17-car / 10-team selection, Career Hub UI, 270-line GT3 race-engineer radio bank + VHF beep/TTS engine + live HUD radio card. |
| 2026-12-30 | UI Overhaul | Removed custom 3D driver/helmet creator & assets cleanly per product direction; rebuilt **The Paddock** onboarding & hub with a monochrome carbon-obsidian + inverted-white + surgical-red broadcast design system and 4-step full-bleed New Career wizard. |
