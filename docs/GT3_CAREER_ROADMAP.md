# LIMITLINE: GT3 World Series — "THE PADDOCK" Career Roadmap

> Living engineering roadmap for LIMITLINE's flagship single-player GT3 Driver Career Mode — targeting EA F1 24/25 broadcast presentation tailored authentically to GT3 racing, unique seeded seasons, realistic commercially-free non-procedural human assets, and deep multi-season longevity.
>
> **Status Policy:** Only genuinely built, wired, and verified items may be marked `[x]`. Items awaiting real CC0/permissive 3D assets, voice recordings, or multi-system integration stay `[ ]` honestly.

---

## Non-Negotiable Asset & Design Standards

1. **Human Realism & Commercial Licensing:** Driver, pit crew, team principals, race engineers, and marshals **must be realistic, detailed, rigged, non-procedural 3D models**, free for commercial use (**CC0 1.0 Public Domain** or verified permissive license with attribution in `public/assets/CREDITS.md`). Procedural sphere/capsule/lathe blob characters are **not** acceptable as finished humans.
   - **Verified Pipeline:** **MPFB2** (MakeHuman Plugin for Blender 4.2+ Extensions) produces realistic base meshes, skins, eyes, hair, rigs, and facial Shape Keys (blendshapes) — all **CC0 1.0 Public Domain** (exported `.glb` files are unencumbered by MPFB2's GPLv3 add-on code). Host machine has **Blender 4.3.2** installed (`/usr/bin/blender`).
   - **Props & Textures:** Poly Haven (CC0 HDRIs, PBR textures, pit props), carefully license-checked Sketchfab CC0/CC-BY entries.
2. **UI Identity:** EA F1 24/25-inspired GT3 broadcast UI — carbon-obsidian surfaces, crisp titanium typography, motorsport crimson & championship gold accents, tabular timing numerals, responsive desktop/tablet/mobile layouts without phone clutter.
3. **Uniqueness & Replayability:** Every career save generates a deterministic seed that shapes calendar order/conditions, rival form ratings, teammate archetype, sponsor objectives, rivalry pairing, and team principal expectations.
4. **Performance Budget:** Zero regressions to Low/Medium/High driving FPS. Heavy 3D paddock/career scenes lazy-load cleanly outside the active driving frame loop.

---

## Phase 0 — Asset Licensing, Tooling & Architecture Audit

- [x] Audit host Blender toolchain for MPFB2 CC0 export compatibility (`Blender 4.3.2` verified locally).
- [x] Verify commercial-free licensing path for realistic non-procedural humans (MPFB2 core assets CC0 1.0; exported GLB unencumbered).
- [x] Map existing integration surface: 29 circuits (`src/track/mappedCircuits.ts`), 17 GT3 cars (`src/physics/vehicleConfig.ts` + `src/physics/gtRoster.ts`), 10 teams / 20 drivers (`src/sim/grid.ts`), Race Events (`src/sim/raceEvents.ts`), and `IndexedDB`/`localStorage` persistence (`src/core/storage.ts`).
- [x] Define persistent decoupled Career save key (`career:paddock:v1`) independent of per-vehicle `vehicleStorageKey` so Race Weekend stays untouched.
- [ ] Audit exact asset inventory for CC0/CC-BY **helmet**, **pit equipment**, **garage props**, and **GT3 Safety Car** `.glb` models (verify license per file before adding to `public/assets/`).
- [ ] Measure baseline asset sizes and define meshopt/KTX2 compression targets (`cars/` ~176 MB, `circuits/` ~61 MB, main JS bundle ~2.0 MB).

---

## Phase 1 — "The Paddock" Career Core, UI, Driver/Helmet Designer & Radio System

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

### 1.2 Driver Maker Data Model & Helmet Livery Designer (`src/career/driverProfile.ts`)
- [x] Complete driver identity schema: first name, last name, 3-letter broadcast code, racing number (`1–99`), nationality, driving archetype (`Qualifier`, `Tire Whisperer`, `Late Braker`, `Rain Master`, `Ironman`), racing suit primary/accent palette.
- [x] **MPFB2-ready facial feature morph schema** (`faceMorphs`: skin tone, age, jaw width, chin length, cheek fullness, nose bridge/width, brow ridge/angle, eye spacing/tilt, lip fullness, hair style/color) mapped explicitly to future MPFB2/MakeHuman CC0 blendshape names *(honestly labeled in UI as prepared for Phase 2 real CC0 GLB head binding)*.
- [x] Interactive **Customizable Helmet Livery Designer** with live 2D HTML5 Canvas helmet shell preview (6 classic motorsport patterns: Aero V, Heritage Stripe, Split Carbon, Apex Chevron, Rising Wave, Works Block; metallic/gloss/matte/chrome finishes; primary/secondary/accent colors; visor tint; race number & driver name strip).
- [x] Exportable helmet UV/texture canvas generator (`renderHelmetTexture()` / `renderHelmetUvTexture()`) ready to bind directly onto the Phase 2 3D helmet GLB material.

### 1.3 Authentic GT3 Race-Engineer Radio System (`src/career/radioLibrary.ts`, `src/audio/raceRadio.ts`)
- [x] **270 unique, authentic GT3 race-engineer radio messages** spanning 18 categories: race start & lights out, Turn 1 / lap 1, overtakes, defensive driving, gap deltas, sector/fastest lap, yellow flags & debris, blue flags, weather/rain/crossover, tyre temp/wear/cliff, fuel/lift-and-coast, pit window/box-box/stop complete/pit exit, brake overheat, track limits & penalties, team orders & rivalry, final lap, checkered/podium/win/DNF, and title clincher.
- [x] Smart radio scheduler: priority levels (`low` / `normal` / `high` / `critical`), category cooldowns, per-session message deduplication, and dynamic token templating (`{gap}`, `{pos}`, `{lap}`, `{lapsLeft}`, `{driver}`, `{compound}`, `{penalty}`).
- [x] Web Audio VHF radio fx engine (`src/audio/raceRadio.ts`): bandpass-filtered mic squelch/beep burst on open & close, subtle static tail, optional Web Speech API engineer voice toggle (off/on, non-blocking, safe fallback when unsupported).
- [x] Upgraded F1-style on-screen race-radio subtitle card (`#h-radio`) with engineer badge, animated audio bar, and priority accent (compact on mobile).
- [x] Live `Simulator` radio hooks covering lights out, pit request/assist/missed/stop/exit/penalty, tyre/fuel warnings, stewards notices, last lap, checkered/podium/win/DSQ, and retirement. *(Note: overtakes/defense/sector-purple/yellow-blue flag automatic triggers queued next.)*

### 1.4 EA F1 24/25-Style GT3 Paddock UI (`src/ui/careerHub.ts`, `src/styles/careerHub.css`)
- [x] Full-screen broadcast-grade Career Hub triggered from `#m-career` on the Main Menu (leaves `#m-weekend` Race Weekend intact).
- [x] **New Career Wizard:** pick Championship Format (6/12/18 rounds), select any of **17 GT3 cars**, pick any of **10 GT3 teams** (principal persona, livery swatches, teammate, target), difficulty, race length, and custom career seed preview (with reroll button).
- [x] **6 Responsive Tabs** (desktop sidebar/top-rail, clean horizontal tab rail on mobile):
  - **Paddock** — Next Weekend hero card, circuit preview canvas, weather/time badges, session stepper (`FP1–Race`), active sponsor & principal objectives, morale/trust meters, rivalry card, live Drive/Advance CTA.
  - **Calendar** — Full season round grid with circuit maps, format tags, time/weather badges, winner/player finish badges.
  - **Standings** — Drivers & Constructors broadcast towers with team color stripes, points/wins/podiums/poles/FL, teammate head-to-head comparison bar.
  - **Driver & Helmet** — Driver identity editor, MPFB2-ready facial morph sliders (clearly marked pending Phase 2 GLB head), live interactive Helmet Livery Designer canvas + preset gallery.
  - **Team & R&D** — Contract summary, principal trust gauge, 4-branch R&D upgrade cards with RP costs and tangible pace/reliability/pit-time labels, end-of-season contract offer selector.
  - **Comms & History** — Career timeline journal, seed & stats snapshot, searchable 270-line GT3 Radio Bank audition console (with VHF beep + optional TTS preview).
- [x] Unit tests in `tests/career.test.ts` validating seeded uniqueness, calendar generation, standings math, R&D/contract transitions, driver/helmet persistence, and 270 unique radio lines + cooldown/deduplication rules.

---

## Phase 2 — Realistic Non-Procedural CC0 Human Characters & Pit Equipment

> **Strict Gate:** No procedural capsule/sphere humans. All characters must be exported as rigged, textured `.glb` assets from CC0/permissive sources and visually verified in Blender renders + in-game views.

- [x] Build headless **Modal cloud forge** (`scripts/modal_forge_humans.py` running **Blender 4.3.2 + MPFB2 v2.0.18 + CC0 MakeHuman System Assets** on 8 CPU / 16 GiB RAM — **0% local PC load!**) with 2×2 Cycles CPU studio render verification (`docs/previews/characters/*.png`).
- [x] Generate & export CC0 **Driver** GLBs (`public/assets/characters/driver_head.glb` portrait bust with 10 real bilateral facial Shape Keys mapped via `morph_map.json`, plus full rigged `driver_full.glb` with `game_engine` skeleton, hair, eyes, brows, lashes, charcoal worksuit & boots). *(Note: cockpit/podium pose animations & team-colored Nomex racing-suit decal livery queued next.)*
- [x] Build original picture-grade **FIA 8860-2018 GT3 Racing Helmet** GLB (`public/assets/characters/helmet.glb`, 685.9 KB, 26,184 tris, 12 sculpted parts: carbon-weave spoiler, low-profile crown ducts, curved visor, machined pivot discs, wide-flank tear-off posts, titanium HANS spools, EPDM gaskets) and bind live `renderHelmetUvTexture()` + visor tint + finish dynamically.
- [x] Build interactive **3D Driver & Helmet Studio Viewport** (`src/career/driverStage3d.ts`) inside Career Hub `Driver & Helmet` tab (orbit 360°, auto-turntable, instant Helmet ↔ Driver Face toggle, live facial morph sliders, live helmet livery & finish painting, clean WebGL disposal, 2D fallback).
- [ ] Replace procedural `src/graphics/pitCrew.ts` spheres/lathe/capsules with rigged CC0 **Pit Crew** GLB characters (4 wheel-gunners, 4 tyre carriers, front/rear jack operators, lollipop/release technician) + blended pit-stop animations (run in, jack up, gun zap, wheel swap, jack drop, release wave).
- [ ] Source/author CC0 **Pit Equipment & Garage Props** GLBs: overhead pneumatic gantry & coiled air hoses, impact wheel guns, quick-lift jacks, tyre racks & blankets, pit-wall timing stand with emissive telemetry monitors, fuel rigs, fire extinguishers.
- [ ] Generate CC0 **Team Principals, Race Engineers & Track Marshals** GLBs with team-colored polo/headset textures and idle/react/flag-wave animations (pit wall, paddock, grid walk, podium).
- [ ] Upgrade pit garage bays along all 29 circuits with realistic interior lighting, toolboxes, telemetry walls, and parked team equipment.

---

## Phase 3 — Broadcast Cameras, Race Ceremony, Safety Car, Commentary & Music

- [ ] **TV Broadcast Camera Director:** automated multi-angle director cutting between trackside telephoto pans, helicopter follow, onboard T-cam, pedal/rear-wing cam, and live overtake battle-framing (usable in replay, spectate, and post-race highlights).
- [ ] **Full Season-Opening & Race-Start Ceremony:** grid walk camera sweep with marshals/engineers/drivers, formation lap, double-file GT3 rolling start (and optional standing start), animated gantry lights, live grid info graphics.
- [ ] **Safety Car & Virtual Safety Car (VSC):** source/verify realistic CC0 GT3-spec Safety Car GLB with flashing LED roof lightbar, physical track deployment on major incidents, delta-gated VSC mode, pack bunching, wave-by logic, and restart radio sequence.
- [ ] **Checkered Flag & Podium Celebration:** cool-down lap radio, parc fermé arrival, top-3 podium staging with custom driver/helmet models, trophies, confetti/champagne particles, national anthem cue, and team celebration.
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
| 2026-12-30 | Phase 1 | Shipped **The Paddock** Phase 1 foundation: unique seeded 6/12/18-round GT3 Career engine, 17-car / 10-team selection wizard, 6-tab EA F1 24/25-inspired responsive Career Hub UI, Driver Maker & MPFB2-ready facial morph schema, live Helmet Livery Designer + UV exporter, 270-line GT3 race-engineer radio bank + VHF beep/TTS engine + live HUD radio card. Phase 2 realistic CC0 GLB human models queued next. |
| 2026-12-30 | Phase 2A | Shipped **zero-local-CPU Modal cloud forge** (`scripts/modal_forge_humans.py`), picture-grade CC0 **Full-Body Driver GLB** (`driver_full.glb`, long-sleeve suit + boots + 10 bilateral facial Shape Keys, animation-safe A-pose), real **CC0 `mint.gg` Base Helmet GLB** (`helmet.glb`, 19,262 tris, `LiveryUV` live livery wrap), and split Career Hub into dedicated clean **`Driver`** (full-body turntable + Face Zoom) and **`Helmet`** (livery studio) tabs. |
