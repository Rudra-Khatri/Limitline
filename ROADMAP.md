# LIMITLINE — Next Steps & Development Roadmap

> Start with the [Formula X1 and GT3 development plan](docs/LIMITLINE_DEVELOPMENT_PLAN.md) for the release order, performance requirements and first implementation queue.
> This older checklist retains issue history. Some entries predate the current code and need confirmation.

---

## Priority Overview

1. **Stabilize core gameplay & UX first** — telemetry recording/plotting, out-lap timing & kerb limits, AI corner/wet/overtake logic, modal `Escape`/gamepad traps, and persistence fallbacks.
2. **Harden Multiplayer & Modal hosting** — reconnection, 1-player start guard, steward/penalty sync, server validation, and ephemeral container resilience.
3. **Complete half-wired systems** — working mirrors, pit damage repair, GT3 camera/aero/sound parity, and Race Steward flags.
4. **Expand gameplay depth & polish** — full flag/safety-car rules, dynamic weather, deeper Career, FFB/rebinding, and visual/performance upgrades.

---

## 1. Bug Fixes — Major

### Simulation, Physics & Timing
- [x] **Telemetry stops recording after Lap 1 in Race, Multiplayer, Practice, and Qualifying** — Fixed (`src/sim/simulator.ts` now snapshots/resets `telemetryRecorder` per lap across all sessions into `sessionLaps`).
- [x] **Out-laps invalidated on pit exit & two-wheels-on-track** — Fixed (`src/track/lapTiming.ts` exempts `inPitLane` and uses `sample.halfWidth + 2.05` so two wheels on kerb/track stay legal).
- [x] **Race Steward penalizes legal kerb & concrete riding** — Fixed (`src/sim/simulator.ts` includes `'kerb'` and `'concrete'` as legal surfaces for player & AI `RaceSteward` checks).
- [x] **Gear shifting locked while rolling in Neutral or Reverse** — Fixed (`src/physics/vehiclePhysics.ts` allows upshifting out of Reverse/Neutral at any speed).
- [x] **Car-vs-car collisions can push cars past track walls** — Fixed (`src/physics/vehiclePhysics.ts` `enforceBarrierBounds` re-runs after `resolveCarPair` in `src/sim/simulator.ts`).
- [ ] **Damage is hidden beyond Front Wing and never repaired in pits** — HUD damage pill updated (`src/ui/hud.ts` now shows max of front/rear/floor/suspension); pit repair toggle + added repair time in `src/sim/pitStop.ts` remains open.

### AI & Race Modes
- [x] **AI difficulty capped in corners & GT3 wet pace severely undertuned** — Fixed (`src/ai/aiDriver.ts` scales corner pace smoothly with skill & aligns GT3 rain pace/braking to wet tyre grip; `src/sim/simulator.ts` gives AI `defaultSetup` instead of player `activeSetup`).
- [x] **AI overtaking aborts on curves & cancels when matching speed** — Fixed (`src/ai/aiDriver.ts` keeps passing commitment through faster curves & while matching traffic speed).
- [x] **AI pit entry abruptly overrides steering without pre-positioning** — Fixed (`src/ai/aiDriver.ts` & `src/sim/simulator.ts` pre-align pitting AI cars toward the pit-entry lane before `entryS`).
- [x] **Timed Qualifying exploitable by ending early & early Career retirement forces real-time waiting** — Fixed (`src/sim/simulator.ts` synthesizes realistic benchmark times on early timed finish and simulates remaining classification when retiring early).

### Multiplayer & Hosting
- [ ] **No room reconnection; page refreshes or brief drops lock players out** — Join tokens exist only in memory (`src/multiplayer/client.ts`), `scripts/multiplayer.mjs` rejects `'join'` with `409` as soon as `room.preparing` starts, and `prune()` deletes players after 12s/45s inactivity (though `readyForStart()` no longer aborts on brief 4.5s drops). Full `sessionStorage` rejoin token flow remains open.
- [x] **Loading timeout can launch a 1-player multiplayer race** — Fixed (`scripts/multiplayer.mjs` cancels `preparing` cleanly if pruning leaves `< 2` players).
- [x] **Multiplayer skips Race Stewarding, pit penalties, exit-line cuts & mandatory tyre rules** — Fixed (`src/sim/simulator.ts` runs track-limit & pit penalties in multiplayer, `capturePose` / `scripts/multiplayer.mjs` sync `penalty` seconds across clients into live/final standings).
- [ ] **Server trusts client laps, sector progress, and finish timestamps** — `validatePose` / `updatePose` (`scripts/multiplayer.mjs`) only range-check `lap` and `trackS`, accepting client-reported finish times with no sector gate validation or anti-teleport checks.
- [ ] **Modal hosting wipes rooms on 60s idle & runs inside tight memory limits** — Bumped container `memory=256` MB (`--max-old-space-size=192`), `cpu=0.25`, and `scaledown_window=300` in `scripts/modal_app.py`; persistent external room store / node supervisor remains open.

### UI, Telemetry Display & Persistence
- [x] **Telemetry modal never plots Brake trace & draws lap-wrap lines across charts** — Fixed (`src/ui/telemetryModal.ts` plots both Throttle & Brake traces, breaks wraparound lines across Start/Finish, and disables empty exports).
- [x] **Assists sliders destroy DOM mid-drag & Audio % labels never update live** — Fixed (`src/ui/settingsModal.ts` updates `#v-a-*` and `#v-au-*` labels in-place without rebuilding DOM).
- [x] **Garage & Telemetry modals leak `Escape`/Menu unpause & Save Preset fails to update dropdown** — Fixed (`src/ui/garageModal.ts`, `src/ui/telemetryModal.ts`, `src/input/inputManager.ts` isolate modals cleanly with `Escape` handling, sibling `inert`, focus restoration, gamepad pause guard, and Save Preset dropdown refresh).
- [x] **IndexedDB 800 ms timeout silently disables lap & ghost saving** — Fixed (`src/core/storage.ts` retries `openDb()` and persists laps/compact backups to `localStorage` if IDB times out).
- [x] **Event-switch error recovery can restart a disposed simulator** — Fixed (`src/main.ts` disposes `previous` only after `nextSim` mounts cleanly).

### Controller / Gamepad UI Navigation
- [x] **Error overlay unreachable on gamepad** — Fixed (`src/input/uiGamepadNav.ts` prioritizes `.menu-loading` and skips `.inert` containers).
- [ ] **Missing focus sync on boot, menu returns & modal close** — Added initial boot & `changeEvent` sync in `src/main.ts`; post-async `openProgramme` / `returnToShowroom` sync refinement remains open.
- [x] **`RaceFlow` advances drop focus onto sticky footer buttons** — Fixed (`src/input/uiGamepadNav.ts` extracts semantic `data-*` keys and prefers content controls over `.race-footer`).
- [ ] **Controls incompatible with gamepad** — Fixed `<select>` horizontal trap and added `<input type="number">` D-pad stepping in `src/input/uiGamepadNav.ts`; Livery color swatches / virtual keyboard / HUD Pit gamepad shortcut remain open.

### Audio, Graphics & Track Rendering
- [x] **Master WaveShaper ceiling boosts quiet audio & clips early** — Fixed (`src/audio/soundEngine.ts` uses 1:1 unity curve below `0.78` and un-clamped headroom).
- [x] **Inverted shadow filter quality (`Crisp` vs `Soft`)** — Fixed (`src/graphics/renderer.ts` aligns `PCFShadowMap` -> `2` Crisp, `PCFSoftShadowMap` -> `3` Soft).
- [x] **Opponent & imported car lighting parity broken** — Fixed (`src/graphics/importedCar.ts` enables brake lights on opponents, rain/ERS/pit flash patterns on Formula, and preserves GT3 opponent emissives).
- [x] **Pit crew & braking boards hardcoded** — Fixed (`src/graphics/pitCrew.ts` scales wheel/jack coordinates per car spec; `src/track/trackBuilder.ts` places mapped braking boards on the outside approach side).
- [x] **`mirrorQuality` setting is completely unused** — Fixed (`src/graphics/renderer.ts` renders a horizontally mirrored rear-view feed scaled by `mirrorQuality` and exposed in `src/ui/settingsModal.ts`).

---

## 2. Bug Fixes — Minor

### Physics & Vehicles
- [x] **Dead `0.71..0.85` clutch engagement range** — Fixed (`src/physics/powertrain.ts` removes the `0.85` floor on `state.clutchEngagement`).
- [x] **Tyre thermal & GT3 pressure ref edge cases** — Fixed (`src/physics/tyreModel.ts` guards longitudinal slip power, scales GT3 cornering stiffness vs `pressureOpt`, and models physical `flatSpot` grip loss).
- [x] **GT3 aerodynamics ignore ride height & rake** — Fixed (`src/physics/aerodynamics.ts` includes GT splitter ride-height & rake efficiency).
- [ ] **Stale collision telemetry & default shape** — `telemetry.impact` expiry (`> 0.25s`) fixed (`src/physics/vehiclePhysics.ts`); `IMPORTED_FORMULA_COLLISION_SHAPE` default check remains open.
- [ ] **GT3 roster & camera mount inconsistencies** — `ferrari-296-gt3` and `ferrari-488-gt3` share identical 7-decimal transforms/wheelCenters (`src/physics/gtRoster.ts`); `mercedes-amg-gt3` and `corvette-c8r-gt3` omit `steeringCenter`; all 16 GT3 roster cars reuse `GT_R_MOUNTS` (`src/graphics/cameraSystem.ts`), clipping longer noses or taller roofs.
- [ ] **Minor visual wheel/rotor mismatches** — Formula per-wheel steering (`status.steerAngleRad`) fixed (`src/graphics/importedCar.ts`); `gt` wheel camber & `brakeGlow.ts` fallback ring size remain open.

### Tracks, Scenery & Effects
- [ ] **Kerb, barrier & racing-line geometry artifacts** — Fixed `appendKerbSegment(..., n)` wraparound (`src/track/trackBuilder.ts`) and raised `RacingLine` braking decel ceiling to `38 m/s²` (`src/track/racingLine.ts`); kerb skirts/barrier endcaps/`tightRunoff` bounds remain open.
- [ ] **Tyre marks & particles edge cases** — Fixed front-wheel wet spray, car-height floor sparks (`src/graphics/particles.ts`), and `customProgramCacheKey` (`src/graphics/tyreEffects.ts`); `TyreMarks` `Uint16`/kerb marks remain open.
- [x] **GPU resource leak across event switches** — Fixed (`src/graphics/renderer.ts` `dispose()` cleans `trackRootGroup`, `showroomGroup`, geometries, materials & textures).

### HUD, Input & UI Styling
- [ ] **HUD delta, sector & layout glitches** — Cleared stale `sector3Ms` across lap wrap (`src/track/lapTiming.ts`), kept start lights / checkered flag / results / disconnect alert outside HUD toggle (`src/ui/hud.ts`), and moved `.dev-telemetry-panel` / short-viewport `.controls-hint` off overlaps (`src/styles/main.css`); per-class race delta reference & mobile `<=650px` polish remain open.
- [ ] **UI polish & dead controls** — Guarded empty CSV exports (`src/telemetry/telemetryRecorder.ts`), added global `:disabled` styling & `user-select: text` on inputs (`src/styles/main.css`), stripped non-digits on `#paint-num` input, and reset `"Invite copied"` timer (`src/ui/raceFlow.ts`); Paint lobby timer stop / Livery swatches remain open.
- [x] **Input edge quirks** — Fixed (`src/sim/simulator.ts` gates kerb/gravel vibration on speed & pause; `src/input/inputManager.ts` ignores mouse steer inside open modals and fixes `L3`/`R3` mapping on non-standard gamepads).

### Audio & Multiplayer Minor Bugs
- [x] **Audio state & routing bugs** — Fixed (`src/audio/soundEngine.ts` clears `exhaustState` on pause & opponent eviction, routes impacts & pit radio cleanly through `cameraFilter` with higher hit caps, and enables tyre/spray synthesis on all 5 opponent voices).
- [ ] **Multiplayer sync edge cases** — Initial clock sync, faster loading poll, `RemoteCar` `blend >= 0.5` discrete interpolation + `setup.tyreCompound` sync (`src/multiplayer/remoteCar.ts`, `src/multiplayer/client.ts`) fixed; `RemotePoseBuffer` blend/stale polish & WS `lastLiveSequence` edge remain open.
- [ ] **Simulation & pit text quirks** — Fixed MP pause braking (`brake: 0.7`), AI timed standings `lap: ai.lap`, and AI `sound.identifyOpponent`; `PitStop` wraparound, exit limiter wording, `DrsRaceControl` prune, and `createWeekend` weather remain open.

---

## 3. Features to Add

### Race Rules, Flags & Pit Strategy
- [ ] **Complete Flag System** — Yellow Flags (stopped/slow cars ahead) & Blue Flags (lapping alerts) now wired on HUD (`src/sim/raceControl.ts`, `src/ui/hud.ts`); AI blue-flag yielding, yellow no-overtake enforcement, and VSC/Safety Car remain open.
- [ ] **True Jump-Start & Corner-Cut Stewarding** — Replace `gridHold` lock with live clutch/brake launch control where jumping lights triggers a drive-through or 5s/10s penalty; scale corner-cut penalties by time gained.
- [ ] **Mechanical, Tyre & Visual Damage + Pit Repairs** — Add tyre punctures, suspension toe/steering pull on wall hits, radiator/engine overheating, optional terminal DNFs, front/rear wing & suspension repair time in pits, and visual wing/debris damage (`src/physics/`, `src/graphics/`).
- [ ] **Pit Strategy & Fuel Management** — Pre-race tyre/fuel strategy selector, optional GT refuelling during pit stops, visual pit stop countdown bar, and stop-box lateral/longitudinal alignment guide (`src/ui/hud.ts`, `src/sim/pitStop.ts`).
- [ ] **Clutch Stalling & Launch Control** — Allow engines to stall in manual gears when stopped without clutch (plus anti-stall/starter or realistic clutch slip curve).

### Dynamic Weather & Lighting
- [ ] **Dynamic Track Weather & Drying Line** — Time-varying rain intensity transitions during races, standing-water puddles, progressive drying along the rubbered line, and forcing slick ↔ inter ↔ wet pit decisions (`src/sim/simulator.ts`, `src/physics/tyreModel.ts`).
- [ ] **Hydroplaning & Aquaplaning Physics** — Speed-dependent water-film lift and hydrodynamic drag on wet pavement plus wet brake-cooling modulation.
- [ ] **Functional GT3 Headlights** — Toggleable / auto-wet headlight beams and emissive clusters for GT3 cars (`src/graphics/importedCar.ts`).

### Multiplayer & Online Features
- [ ] **Seamless Reconnect & Lobby Controls** — Persist session tokens (`sessionStorage`) for mid-race reconnects, host kick / transfer host, configurable lobby rules (damage, flags/penalties, assists restrictions, collisions toggle), and optional AI backfill for small grids (`scripts/multiplayer.mjs`, `src/multiplayer/`).
- [ ] **Synced Liveries, Pit Stops & Penalties** — Transmit player livery colors/numbers, pit-box service state (render remote pit crews & tyre swaps), and live time penalties across `RoomDriver`/`CarPose`.
- [ ] **Spectator / Broadcast Cameras & Online Leaderboards** — Let finished or retired drivers cycle live onboard/TV cameras of active cars; add server-validated Time Trial leaderboards and downloadable ghosts.
- [ ] **Durable Serverless Room Store** — Back multiplayer rooms with shared/persistent state (`scripts/modal_app.py`) if keeping serverless auto-scaling, or prevent scale-down while rooms are active.

### HUD, Telemetry, Controls & Career
- [x] **Virtual Rear-View Mirror** — `src/graphics/renderer.ts` renders a horizontally mirrored rear view controlled by `mirrorQuality`.
- [ ] **Per-Lap Telemetry & Pro Channels** — Save separate lap buffers across Race/Qualifying/MP; add rear brake temps, tyre core temps/pressures/wear, slip ratios/angles, ERS/DRS state, and `trackOffset` channels (`src/telemetry/telemetryRecorder.ts`, `src/ui/telemetryModal.ts`).
- [ ] **Custom Input Rebinding, Steering Wheel FFB & Pit Shortcut** — Interactive keyboard & gamepad button rebinding UI, per-axis trigger/right-stick deadzones, steering wheel Force Feedback support + `ffbStrength` slider, and controller shortcut to request/cycle pit stops (`src/input/`, `src/ui/settingsModal.ts`).
- [ ] **Expanded Career Mode** — Longer customizable championship calendar with weather variation, team tiers & contract offers, meaningful multi-branch R&D upgrades (powertrain, aero efficiency, chassis mass, tyre wear, pit crew speed), fastest-lap bonus points, season reset ("Abandon Career"), and simulated skipped qualifying sessions (`src/sim/weekend.ts`, `src/ui/mainMenu.ts`).

---

## 4. Systems & Experiences to Improve

### Physics, GT3 Roster & Realism
- [ ] **Per-Car GT3 Powertrains & Setups** — Differentiate `GT_ROSTER` beyond 3 shared torque curves (`gt-r`, `veloce-gt`, `arden-gt` in `src/physics/gtRoster.ts` & `powertrain.ts`) so V8, V10, V12, flat-6, and turbo-6 GT3 cars feel and gear authentically; add GT3 setup presets (`PRESET_SETUPS`) and GT-specific Garage descriptions (`src/physics/vehicleConfig.ts`, `src/ui/garageModal.ts`).
- [ ] **Per-Model Camera Mounts** — Define nose, hood, T-cam, and cockpit mounts per GT3 GLB instead of sharing `GT_R_MOUNTS` (`src/graphics/cameraSystem.ts`).
- [ ] **Physical Flat-Spotting** — Translate `state.flatSpot` (`src/physics/tyreModel.ts`) into cyclic steering/suspension vibration, FFB/rumble oscillation, and slight grip degradation instead of sound-only thumping.
- [x] **Wet Rubbered Line Grip** — Fixed (`src/physics/tyreModel.ts` scales `rubbered` grip below clean `asphalt` as `wetness` rises).

### AI Craft & Balance
- [ ] **Competitive AI Racecraft** — Fix corner skill curve scaling, align AI wet grip with tyre physics, give AI drivers varied setups, add braking-zone overtaking, defensive inside-line coverage, and smart ERS deploy/harvest management (`src/ai/aiDriver.ts`).

### Audio Immersion
- [ ] **Use Per-Car Engine `.wav` Assets & Preload Buffers** — Wire the 8 unused recordings in `public/assets/audio/engines/*.wav` in `src/audio/engineSamples.ts` (instead of loading 4 generic `.ogg` clips for all 18 cars) and await/preload driver samples during loading screens so audio doesn't pop mid-drive.
- [ ] **Full Opponent Audio Fidelity** — Give all 5 `MAX_OPPONENT_VOICES` (`src/audio/soundEngine.ts`) tyre scrub audio (not just slots 0–1), call `identifyOpponent()` for AI cars, and synthesize close-range exhaust/growl/turbo character.
- [ ] **Richer Surface, Wind & Cockpit Cues** — Add ambient rain/cockpit rain-patter, audible airflow below `180 km/h` (`src/audio/drivingAcoustics.ts`), gravel stone impacts, mechanical gearshift/ABS/TC tactile cues, and race cues (start countdown beeps, pit-limiter tone, DRS chirp).

### Graphics, Livery, Trackside & Performance
- [ ] **Full Wet-Track Reflections & RainFX** — Extended `setWetness()` (`src/track/trackBuilder.ts`) to pit lane, apron, kerbs & S/F strip + added front-wheel spray (`src/graphics/particles.ts`); windshield screen raindrops remain open.
- [ ] **Trackside Visual Polish** — Add spectators to mapped-circuit grandstands, biome-match grass colors (e.g. Buddh dust/dry grass in `src/track/trackGrass.ts`), make braking boards/gantries two-sided, add banking profiles to RBR/Albert Park/Buddh and gravel runoff to Albert Park (`src/track/mappedCircuits.ts`).
- [ ] **Side-Flank GT3 Livery Decals & Material Options** — Project race numbers and team stickers onto vertical GT3 doors/flanks (not only `paintNormal.y > 0.25` top surfaces in `src/graphics/livery.ts`), and add gloss/matte/metallic finish controls.
- [ ] **Rendering & Memory Optimization** — Skipped invisible `opponentLod` updates (`src/graphics/importedCar.ts`) and added `trackRootGroup`/`showroomGroup` GPU disposal (`src/graphics/renderer.ts`); GLB `CarVisualFactory` workshop caching & cascaded shadows remain open.

### Settings, Tooling & Code Cleanup
- [ ] **Complete Graphics & Session Persistence** — Expose `antialiasing`, `tracksideDetail`, `mirrorQuality`, `cameraShake`, and `ffbStrength` in `src/ui/settingsModal.ts`, and persist `sessionConfig` & `cameraMode` in `storage` (avoid full `location.assign()` reloads when switching Career/Weekend circuits in `src/ui/mainMenu.ts`).
- [ ] **Gamepad-First Polish** — Add D-pad/thumbstick `<input type="number">` stepping, preset color swatches + virtual keyboard/preset names in Livery/Garage/MP, and global focus styling.
- [ ] **Cleanup Unused Code & Sync Docs** — Updated `README.md` with all 18 active cars and GT powertrains; pruning unused legacy circuits/procedural cars/CSS remains open.
