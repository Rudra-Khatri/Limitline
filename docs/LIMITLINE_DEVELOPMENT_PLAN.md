# Limitline development plan

**Formula X1 and GT3 · 12 December 2026 · Proposed release order**

Start with two races that should make the improvement unmistakable. A Formula X1 driver at Red Bull Ring should feel the car settle under braking, see the apex through the halo and choose when to deploy energy. A GT driver at the same corner should be able to trail brake alongside a different make of car, feel the load build in the front tyres and anticipate traction control on exit. Both races must run at least as smoothly as the current release.

The first implementation covers the local drive report in R0, timing and input fixes in R1, and the camera editor in R2. These changes await player testing. No performance measurements or driving sessions were run. All numerical goals below are proposed acceptance criteria.

[Evidence](#2-what-the-code-changes-about-the-priorities) · [Performance](#3-r0--make-performance-a-release-requirement) · [Reliability](#4-r1--fix-the-race-before-adding-work) · [Cars and circuits](#5-r2--build-one-reference-race-for-each-class) · [Racing](#6-r3--give-the-player-a-race-worth-repeating) · [Expansion](#7-r4--extend-the-reference-standard) · [Career and online](#8-r5--give-every-session-consequences) · [First eight tickets](#9-first-implementation-queue)

## 1. Release order

| Order | Playable outcome | Dependency and decision |
| --- | --- | --- |
| R0 · Baseline | A short, optional report from a normal drive identifies where the slow frames occur. | Establish a baseline on the laptop and physical phone before accepting a visual or physics change. |
| R1 · Reliability and speed | Race starts, battles, pit stops and restarts stay responsive and give correct results. | Fix a reproducible defect first. Optimize the most expensive measured workload. Record the improvement as the next baseline. |
| R2 · Two classes on one finished circuit | Formula X1 and three representative GT cars feel and sound different at a rebuilt Red Bull Ring. Drivers can [adjust camera angles](#manually-adjustable-driving-cameras) for each car and view. | Approve the driving reference, camera framing, circuit geometry and asset budgets before expanding the pass. |
| R3 · Racing against a field | A mixed-make GT race and a Formula race with energy strategy, credible rivals, flags and working pit repairs. | Require stable race starts and physically consistent AI. Keep the existing single-make option. |
| R4 · Full roster and venues | All 17 GT entries, Albert Park and Buddh meet the reference standard. Mobile, workshop and photo mode share those improvements. | Expand one car family and one circuit at a time. Recheck both classes after each circuit change. |
| R5 · Race weekends and online | Class-specific weekends, reliable reconnects, consistent results and staged weather transitions. | Online fairness fixes start in R1. Longer sessions and dynamic conditions wait for dependable timing and saving. |

Each release is independently reversible. A defect that loses progress, corrupts results, crashes the browser or leaves controls stuck takes priority over this order.

## 2. What the code changes about the priorities

| Evidence in the current project | Decision |
| --- | --- |
| The [benchmark sweep](../src/sim/simulator.ts) lasts 4.2 seconds and passes zero physics time. [Renderer statistics](../src/graphics/renderer.ts) summarize the last 120 samples. | Retain the quick preset recommendation. Add a separate report for traffic, collisions, rendering and sustained mobile play. |
| The [300 Hz physics loop](../src/physics/vehiclePhysics.ts) allows up to 36 catch-up steps. In the [session loop](../src/sim/simulator.ts), AI decisions and vehicle simulation can both run on each step for up to 19 rivals. | Measure decision cost separately from tyre and chassis cost. Protect vehicle integration and responsiveness. |
| [GT performance](../src/physics/gtPerformance.ts) already varies power, gearing and aero. The [roster](../src/physics/gtRoster.ts) derives several other parameters from three families. Offline AI currently receives the selected event car, its visual factory and the player's collision shape. | Build mixed grids with matching physics, body, sound and collision data for each rival. Tune the remaining shared characteristics. |
| The [mapped layouts](../src/track/mappedCircuits.ts) use zero banking. [Track Studio](../src/studio/preview.ts) and stock races can load different woodland data. | Improve the actual road profile and make editor-to-race differences explicit. Preserve user edits. |
| [Pit service](../src/sim/pitStop.ts) fits tyres after a fixed 2.65 seconds plus penalties. Vehicle physics has a repair method. [Weekend progression](../src/sim/weekend.ts) uses one GP-style session list. | Separate class rules, service choices and weekend formats while reusing the driving simulation. |
| The [room server](../scripts/multiplayer.mjs) now derives laps from ordered station updates and limits owner exceptions to explicitly assisted GT3 rooms. It still relies on reported positions. | Verify pit timing and short network gaps. Check race positions against circuit geometry before introducing competitive online records. |

The [older roadmap](../ROADMAP.md) is a useful issue inventory. Reproduce each unchecked item before scheduling it. Some entries predate individual GT power curves, projected side decals and the current scenery. The [rendering notes](RENDERING_STABILITY_PLAN.md) contain historical captures from an older build and an emulated phone viewport. Neither establishes today's device baseline.

## 3. R0 · Make performance a release requirement

In an offline session, choose **Pause → Drive Report → Record & resume**. Capture starts after the resume frame and stops when you pause, after 60 seconds or at 12,000 frames, whichever comes first. Return to **Drive Report → Save report** to download JSON. Reset clears the current recording. Save before replacing a run, changing events or closing the game. Capture is off by default and stays local.

The JSON includes a build ID, a hash of the physics sources and the run settings. Use the `labels` arrays to decode the camera, input and AA indices in `frames`. Compare raw frame intervals with clamped time and simulation time lost to both the frame clamp and the physics backlog limit. Physics excludes separately timed AI decisions and car-to-car collisions. Scene time includes timing, audio and visual updates. HUD time includes standings. Render submission is CPU time. GPU samples are sparse and unavailable results are null.

Output and internal pixel dimensions track adaptive resolution and temporal scaling. The report counts draw calls, triangles and target allocations for the mirror, temporal buffers, track pass and display filter. These counts cannot establish graphics memory use. Compare runs with capture enabled on both builds because the timers add work.

### Manual comparison card

Use the last accepted build as A and one candidate as B. Keep the scene, car, inputs, assist settings, weather, starting slot and output resolution matched. Start with a short solo run on hardware the player considers safe. Increase load only when comfortable. A browser warning, context loss or severe stutter ends that run. No automatic retry.

| Scene | What to compare |
| --- | --- |
| Red Bull Ring, Formula cockpit, dry, start through Turn 1 | Steering response, brake release, kerbs, halo edge, mirror, timing and the start of a race with traffic. |
| Red Bull Ring, GT chase, hairpin and final sector | Trail braking, rotation, countersteer, shadow movement, distant crowns and wing shimmer. |
| Albert Park, damp, two cars alongside | Lake edge, trees and fences in motion, reflected highlights, spray, side clearance and AI awareness. |
| Buddh, late light, back straight through heavy braking | Speed and gearing, boards, shadow stability, tyre load and model transitions in the mirror. |
| Physical phone, familiar safe preset, Chrome and installed PWA | Simultaneous steering and pedals, tilt neutral, orientation, pause/resume and frame pacing after warming up. |
| Workshop → race → photo → menu → another car | Loading delay, camera framing, restored lighting, texture lifetime, controls and saved progress. |

For comparable runs, warm assets first and alternate A/B order. Aim for three matched samples of 30–60 seconds when safe. Compare the median of each run's median, p95 and p99 frame times, plus stalls over 50 and 100 ms per minute. Record cold loading separately. On phone, compare early and late samples at similar temperatures. Use recorded inputs for handling and a fixed camera path for rendering so driving changes do not hide graphical regressions.

### Comparison log

Use one row per build, scenario and device. Record actual units and flag any difference in effective resolution.

| Build and device | Scene and settings | Internal pixels | Median / p95 / p99 ms | Stalls >50 / >100 ms per min | Simulation time lost | Image and input notes | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Accepted | Pending | — | — | — | — | — | Baseline needed |
| Candidate | Pending | — | — | — | — | — | Hold |

### Release decision

- **Pass** when frame times, long stalls and control response hold or improve on each target device at matched quality. Check both fixed internal resolution and normal adaptive settings. A lower resolution, shorter view distance, smaller grid or disabled mirror cannot count as a speed gain.
- **Hold** when a device is unmeasured, results conflict or the change falls inside noisy baseline variation. Leave the accepted default in place. Never average away a phone regression with a desktop gain.
- **Revert** a repeatable slowdown, newly lost simulation time, progress loss, broken input or context failure. Revert the smallest independent change and record the failing scene.
- **Improvement target** for R1 is 10% lower p95 frame time in the worst repeatable traffic scene. At a frame cap, compare missed deadlines and available CPU/GPU time. Treat 16.7 and 33.3 ms as 60 and 30 FPS reference intervals.

## 4. R1 · Fix the race before adding work

### Triage and correctness

**Implemented in source, awaiting manual verification**

- [Lap progress](../src/track/lapProgress.ts) tracks signed distance and ordered sectors for the player and AI. Compare a reversing recross, a normal flying lap and a pit crossing. Sector times should sum to the completed lap. A reset or setup change invalidates the current attempt. A saved preset alone leaves the active setup unchanged.
- Pause and tab suspension clear held controls. Offline races pause on suspension. Online races continue with local braking. Check for a carried shift, steering input or throttle after returning.
- Standard GT3 rooms disallow owner boost. Assisted rooms show their rules in the lobby. Verify the flag once per finish with both the HTTP and live transports. The game client, server and room catalog need the same revision.

| Priority | Work item | Acceptance evidence |
| --- | --- | --- |
| P0 | Trace an entire lap across start/finish, pit entry, pit exit, invalidation, reset, pause and retirement. Use the same progress and timing rules for HUD, ghost, records and results. | One crossing counts once. No free lap after a reset. A legal out-lap starts the next timed lap. A penalty is served once. |
| P0 | Protect saves and controls during event switching, tab suspension, context loss, touch cancellation, gamepad disconnect and gyro permission refusal. | No stuck throttle or steering, duplicate loops, lost best lap or partially overwritten career. A failed load returns to a usable menu. |
| P0 | Separate assisted private sessions from standard multiplayer. Validate ordered progress, pit routes and finish eligibility on the server before accepting a result. | Equal rules for all drivers in standard rooms. Late or repeated updates cannot produce duplicate finishes. |
| P1 | Check wall contacts, wheel penetration, pit joins, rollover recovery and kerb seams from both sides. Revisit the historical [Formula wet-grip threshold](../tests/vehiclePhysics.test.ts) with a saved trace. | Identify the first divergent wheel or timing event. Fix the cause or document a physically justified calibration change before changing tolerances. |
| P1 | Check UI focus and safe areas in every race transition. Preserve the stable horizon, GT chase framing and separate phone/desktop instruments. | Pause, settings, pits and results remain reachable with touch and pad. Mirror and race controls disappear in menus. |

Each issue gets a short reproduction, device and build, expected and actual behavior, severity, smallest fix, relevant existing test file, and before/after evidence. Mark unconfirmed issues as hypotheses.

### Optimize the measured bottleneck

| If the report shows… | First experiment | Reject if… |
| --- | --- | --- |
| CPU spikes on the grid | Cache track lookahead and local traffic. Stagger slower strategic decisions across rivals. Keep steering, immediate hazard response, tyre forces and collision resolution at full fidelity. | A driver misses a braking point, overlaps another car, or changes pace with display refresh. |
| Intermittent garbage collection | Reuse traffic lists, wheel and pose scratch storage. Update standings and unchanged HUD text only when needed. | Input, warning lights, telemetry samples or timing become stale. |
| GPU load rising with resolution | Measure mirror, shadows, foliage and full-screen passes separately. Try cheaper mirror-only scenery, tighter culling, and combining compatible colour operations. | Opponents vanish in mirrors, edges shimmer, the sky clips or wet track cues disappear. |
| Loading and event-switch spikes | Precompute opponent detail meshes offline, share geometry and textures, bound the car cache and free unused resources on exit. | A second visit grows memory without a plateau or the first corner triggers a new model decode. |

Change one variable per comparison. Maintain the existing 300 Hz physics step and limit catch-up work. Investigate simulation time lost during stalls before changing the accumulator policy.

## 5. R2 · Build one reference race for each class

Start with Formula X1, BMW M4 GT3 Evo, Ferrari 296 GT3 and Porsche 911 GT3 R at Red Bull Ring. These cover a single-seater and front-, mid- and rear-engine GT layouts. The three GTs are a development sample. The existing roster stays available.

### Driving feel and physics

| Area | Formula X1 | GT3 |
| --- | --- | --- |
| Steering | Crisp small corrections, consistent front-tyre feedback, controllable low-speed rotation. | Loaded turn-in, progressive weight transfer and prompt countersteer. Audit the existing 1.40 yaw inertia multiplier together with tyre relaxation and steering filters before adding any damping. |
| Braking | Validate downforce loss during braking, wheel lock onset, brake migration and how regeneration blends into rear braking. | Give ABS and traction control readable intervention and recovery. Tune trail braking, brake temperatures and differential coast behavior per car. |
| Cornering | Sweep ride height, rake, yaw, floor contact and wake loss. Check that high-speed grip drops progressively behind another car. | Calibrate axle loading, roll, bump stops, kerb compliance and power-on rotation. Use measured mass properties or labelled estimates for each layout. |
| Power and strategy | Verify ERS accounting, harvest, deployment and DRS detection, activation and cancellation. Keep a coherent fictional Formula ruleset. | Give each car a gearbox, torque delivery, shift logic and baseline setup suited to its model. Separate visual identity, engine audio and physics family. |
| Tyres | Check load sensitivity, pressure growth, lockup damage and wet crossover. | Check cold-to-hot pressure, sustained slip, compound wear and grip recovery on long runs. |

Extend the [garage measurement script](../scripts/measure-garage.ts) with a fresh input state per car, fixed fuel and tyre conditions, a braking trace, constant-radius corner, steering step, left-right transition, kerb pass and wet repeat. Log steering command, road-wheel angle, yaw rate, axle loads, slip, brake pressure, intervention, speed and energy. Compare keyboard, gamepad and gyro inputs separately. Keep steering weight distinct from input delay.

Maintain a calibration sheet per vehicle with units, source, setup, uncertainty and whether each value is measured, estimated or chosen for game balance. Show simulated garage results with explicit units. Separate 0–60 mph from 0–100 km/h. Reissue benchmarks and version ghosts when physics materially changes.

For acceptance, replay the same fixed-step commands with 30, 60 and 120 Hz presentation schedules. Compare traces at physics ticks and report differences in lap timing, tyre state and energy. Require matching results within a recorded numerical tolerance in the same runtime. A faster lap alone does not validate a change.

### Red Bull Ring as the reference track

1. At Turn 1, the uphill hairpin and the final two corners, review braking markers, sightlines, road camber, elevation changes, runoff, kerb profile and barrier ends. Record the source and confidence of any new survey values.
2. Drive visible asphalt, tyre contact, legal track edges, AI line and pit merges from the same versioned surface profile. Blend changes across sample boundaries and the lap seam. Preserve a flat fallback wherever banking lacks reliable evidence.
3. Make the racing groove, patched asphalt, paint, gravel and wet sections readable at speed. Bake broad wear and drainage into existing masks. Keep fine grain subtle and filtered at grazing angles.
4. Use trackside landmarks to explain the corner ahead. Keep boards, marshal posts and sightlines clear. Inspect the forest at speed from both classes, especially where a distant tree line crosses a crest.

Accept the track when smooth joins produce no unexplained suspension impulse, wheels stay planted on kerbs, legal pit routes preserve timing and braking markers remain visible.

### Manually adjustable driving cameras

Open **Pause → Adjust Camera** in an offline session. Choose a view with the arrows, then drag the frozen scene to aim. Hold Shift while dragging for finer movement. Use the sliders, plus and minus buttons or controller for precise adjustments. **Hide** clears the panel while keeping drag controls available. Values are offsets from the car’s original mount. Positive pitch looks up, positive yaw looks right and positive distance moves the lens back. The mirror appears in the list when enabled in graphics settings.

| View | Manual controls |
| --- | --- |
| Chase | Aim up or down (pitch) and left or right (yaw) in degrees. Adjust follow distance, height, lateral offset and field of view independently. |
| Cockpit and other onboard mounts | Adjust pitch, yaw, height, fore/aft position, lateral offset and field of view. Show only the mounts available on the selected car. Limit travel to keep the lens clear of bodywork, glass and the halo. |
| Rear-view mirror | Aim independently in pitch and yaw. Preserve the existing reflection, quality and off settings. |

- **Apply** saves locally by car and view. **Cancel** restores the exact pre-edit view. **Reset view** clears only that override. Retain the existing global field of view and factory framing, including the GT3 chase distance and height, for untouched views.
- Keep the horizon stable with no steering-induced roll or bob. Temporary side and rear looks return to the saved angle. Keep Free Orbit, TV Trackside and Photo Mode independent.
- Reuse the active race camera. Update the paused preview on changes, reset temporal history on camera cuts and avoid any extra render pass while driving.

**Manual acceptance.** On phone and PC, adjust the Formula cockpit and GT3 chase view at the same corner. Switch views, switch cars and reload. Confirm each framing returns independently, Cancel and Reset behave as labelled, and the controls fit a short landscape screen. Check clearance through steering and suspension travel and apply the R0 performance gate.

### Models, cameras, graphics and sound

- **Model contract.** Give every GLB a versioned record for scale, origin, axles, tyre radii, steering pivot, eye point, mirror, body envelope, lights, paint masks, sound profile, source and licence. Derive defaults from landmarks, flag ambiguous fits and allow exceptions. Preserve attribution and check redistribution rights before shipping new assets.
- **Camera pass.** Review the shared GT mount fallbacks, both Ferrari wheel-centre records, Formula halo clearance, helmet position, suspension motion, brake rotors and tyre contact. Check cockpit, bonnet, chase, mirror and free camera. Keep turning-induced camera roll off.
- **Lighting.** Match sky, sunlight, haze and probe direction. Tune readable cockpit shadows, clearcoat highlights, window reflections and tyre rubber together at noon, low sun and in rain. Check identical views with exposure locked. Keep bright clouds and dark liveries distinguishable.
- **Clarity and efficiency.** Compare the current spatial and experimental temporal paths in motion. Address wing, kerb, leaf and fence shimmer at the material and geometry level first. Inspect disocclusion and moving foliage. Keep temporal AA optional until tested. Maintain a lightweight racing path and reserve accumulated high-sample stills for Photo Mode.
- **Audio.** Retain the existing engine-specific synthesis. Layer licensed samples selectively around load and overrun, improve drivetrain shifts, lockup, ABS, TC, kerb and rain cues, and compare cockpit with chase at matched loudness. Keep the existing voice budget and a procedural fallback.

The reference set passes when the three GT cars are distinguishable by handling and sound with the HUD hidden. No wheel or lens clips the cockpit during full steering and suspension travel. No new render pass becomes mandatory without meeting the R0 gate.

## 6. R3 · Give the player a race worth repeating

### Mixed GT grids

1. Add a stable vehicle ID to each grid slot. Resolve its physics, default setup, collision shape, tyre widths, visual factory, sound, camera and scoring entry from the same record. Key reused opponent visuals by driver **and** vehicle. Preserve one-make events.
2. Introduce three makes first. Prepare lightweight opponent-only meshes and materials before the start. Share each make's resources across liveries. Do not load the complete player-quality garage to create a grid.
3. Compare a fixed field of drivers in each car, swapping driver and grid slot across runs. Use matched tyres, fuel, weather and clean laps. Separate straight-line, braking and cornering deltas. Recalibrate the AI's car-specific braking model before applying power or ballast adjustments.
4. Use a **provisional 1.5% spread** between fastest and slowest median dry pace across the three-circuit average of the competitive GT group. Publish the per-track exceptions. Use the current three layouts for the first comparison and repeat it after each R4 track change. Retain genuine differences in acceleration, tyre use and corner speed. Keep road specials and other categories available as clearly labelled invitational entries in appropriate playlists.

### Racecraft, rules and pits

- Give rivals a stable passing commitment, room when overlapped, a fallback when boxed in and a sensible rejoin after a spin. Test side-by-side braking, a slower lapped car, a blocked apex, wet starts and a queued pit box. Track avoidable contacts, abandoned passes, stranded cars and clean overtakes per race.
- Make difficulty alter pace, consistency and decisions. Simulate the same grip and available power for comparable cars. Check Formula AI use of ABS and TC against the selected rules and surface the player's assists in the results.
- Connect local yellow and blue flags to AI behavior. Distinguish yielding, passing under caution and positions gained by leaving the track. Give the player an opportunity to return a place. Show the reason and time of each decision in results.
- Add a pit request panel for tyre selection, estimated stationary time, queued penalties and optional repairs. Apply chosen work exactly once at completion. Account for time separately from waiting for safe release. Let AI make the same service choices. Keep refuelling conditional on the event rules.

To complete R3, finish a dry Formula race and a damp multi-make GT race with consistent positions, penalties and results. A car's appearance, engine, handling and contact envelope agree through grid entry, pit service, distance changes and restart.

## 7. R4 · Extend the reference standard

| Area | Next delivery | Completion check |
| --- | --- | --- |
| Albert Park | Preserve open lake views, improve eucalyptus and fig depth, refine fencing, street-surface joins, drainage, stand clearance and pit exit. | Two cars can run alongside through the lakeside section. Trees stay grounded and clear of water, structures and braking markers. |
| Buddh | Emphasize elevation, dust-toned verges, neem and jamun belts, the back straight, hard braking and sustained load through the long right-hand complex. | The intended line, banking and tyre loads agree. Distant trees remain legible under haze without flickering or repeating as a wall. |
| Remaining GT entries | Process in small batches by engine and layout. Use shared rig checks, then tune individual cameras, gearing, suspension, materials, audio and setup guidance. | Each roster entry has a vehicle sheet, model fit review, benchmark results, opponent asset and clear event eligibility. |
| Workshop and Photo Mode | Keep cosmetic changes to wheels, tyres and liveries. Stream the selected model, cancel stale requests, restore the crisp idle view and isolate export settings. | Switching cars repeatedly leaves the correct model, paint and wheels in the race. Photo export restores exposure, camera, controls and memory. |
| Mobile, pad and wheel | Keep race-critical actions within thumb reach. Add adjustable pedal zones, gyro recenter, fallback steering, dead zones, remapping, focus restoration and accessible labels. Offer wheel feedback only on supported hardware. | Driving works with two simultaneous contacts. Pause clears held inputs. A short landscape screen can start a race and access the pits without page scrolling. |
| Telemetry and learning | Compare laps by track distance. Highlight brake onset, minimum speed, throttle return and time gained per corner. Add class-specific practice challenges. | A player can explain where a tenth was lost, compare a second attempt and export both laps without gaps at the finish line. |
| Content tools | Add a versioned import checklist for centreline, elevation, collision, pits, timing, AI, credits, foliage exclusions and asset budgets. Keep Studio tree IDs stable and offer a stock scenery preview. | A Studio copy survives save, edit and reload. A new circuit ships only after it passes the same three-venue checks. |

## 8. R5 · Give every session consequences

**Weekends and career.** Keep short and full Formula qualifying. Add a GT sprint format with practice, qualifying and adjustable race duration. Introduce optional longer stints only after pit service works. Persist setup, weather seed, grid, points, penalties and results atomically at session boundaries. Restore an interrupted weekend without awarding points twice. Version saves and keep a readable backup during migration.

**Weather.** Start with a deterministic dry → damp → wet → drying session. Use one shared weather clock for visuals, grip, AI, audio, spray and strategy. First model a drying racing line and standing water through coarse track sectors and existing masks. Introduce a different line choice for wet AI. Validate both classes before adding variable forecasts or online synchronization.

**Private multiplayer.** Start with reconnect and ordered race events on the existing single-container service. Restore the same slot, lap, penalties and pit state after a short drop. Define what happens when a room expires. Keep snapshot interpolation separate from official progress. Avoid client-side contact impulses between cars running on different clocks. Add persistent room recovery only after measuring reconnect failures and hosting cost.

R5 passes when two drivers agree on standings and penalties following a disconnect, pit stop and finish. An interrupted weekend resumes correctly. Given the same weather seed, the player and AI see the same track conditions.

## 9. First implementation queue

Work down this list. Keep each change small enough to compare independently. The file links are starting points.

| Ticket | Deliverable | Primary code | Ready to move on when |
| --- | --- | --- | --- |
| 01 | Local drive report, reset and export. Implemented, awaiting manual comparison. | [Recorder](../src/telemetry/driveReport.ts), [simulator](../src/sim/simulator.ts), [renderer](../src/graphics/renderer.ts) | Raw and clamped time are distinct. Capture disabled has negligible cost. Player can stop at any moment. |
| 02 | Preserve a last-known-good build and record the two reference runs. | [Graphics presets](../src/graphics/graphicsSettings.ts), [rendering history](RENDERING_STABILITY_PLAN.md) | Each result has matching settings and a build ID. Unavailable devices remain explicitly pending. |
| 03 | Reproduce the most damaging confirmed race, save or input defect. Isolate competitive rule exceptions. | [Timing](../src/track/lapTiming.ts), [storage](../src/core/storage.ts), [controls](../src/input/inputManager.ts), [rooms](../scripts/multiplayer.mjs) | A small regression case captures the failure and the candidate fixes it without changing unrelated behavior. |
| 04 | Address the largest measured frame-time cost. | [AI](../src/ai/aiDriver.ts), [render passes](../src/graphics/trackRenderPass.ts), [forest](../src/track/circuitWoodland.ts), [vehicle loading](../src/graphics/importedCar.ts) | The same scene is faster or smoother at the same quality. Record the actual change. |
| 05 | Capture Formula and GT driving signatures and repair any timing dependence. | [Vehicle physics](../src/physics/vehiclePhysics.ts), [tyres](../src/physics/tyreModel.ts), [aero](../src/physics/aerodynamics.ts) | A change in steering, tyre or brake behavior can be traced to its cause. |
| 06 | Finish Turn 1 and the uphill hairpin as a small playable preview. | [Track data](../src/track/mappedCircuits.ts), [road contact](../src/track/trackSpline.ts), [road materials](../src/track/roadWear.ts) | Both classes pass the same visual, driving and performance checks. |
| 07 | Finish the four reference cars and [adjustable cameras](#manually-adjustable-driving-cameras), then integrate a three-make GT grid. | [Roster](../src/physics/gtRoster.ts), [cameras](../src/graphics/cameraSystem.ts), [settings](../src/ui/settingsModal.ts), [grid](../src/sim/grid.ts), [audio](../src/audio/soundEngine.ts) | Approve each car and its saved views individually before increasing traffic. |
| 08 | Complete a short race with pit repair and class-specific rival decisions. | [Pits](../src/sim/pitStop.ts), [race control](../src/sim/raceControl.ts), [weekend](../src/sim/weekend.ts) | Complete the R3 exit criteria before expanding to the full roster. |

### Evidence and release discipline

- **Existing checks to extend.** Use [vehicle](../tests/vehiclePhysics.test.ts), [tyre](../tests/tyreModel.test.ts), [powertrain](../tests/powertrainAero.test.ts), [AI](../tests/assistsAndAi.test.ts), [circuits](../tests/mappedCircuits.test.ts), [timing](../tests/trackAndTiming.test.ts), [models](../tests/importedCar.test.ts), [camera](../tests/cameraSystem.test.ts), [input](../tests/inputManager.test.ts), [weekend](../tests/raceWeekend.test.ts) and [room](../tests/rooms.test.mjs) cases. Add missing report, repair, save-migration and mixed-grid cases. Keep execution under the player's control.
- **Evidence per change.** Save build IDs, device, scenario, settings, before/after timings, quality comparison, unresolved issues and a ship/hold/revert decision. Mark missing evidence as pending.
- **Rollout.** Keep candidate and accepted builds separately identifiable. Use a preview for manual approval. Retain the previous packaged build and compatible saves for rollback. Publish to the established Modal endpoint only after the relevant gates pass.
- **Deferred work.** Revisit a new graphics backend, real-time scene reflections, cascaded shadows, universal higher-resolution assets, larger grids and extra circuits only when a measured limitation justifies them. Keep the current WebGL2 fallback and the three active venues throughout the first releases.
