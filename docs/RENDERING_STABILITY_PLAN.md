# Limitline rendering stability and temporal upscaling

**Status** · The WebGL stability pass is implemented. Temporal AA is an opt-in experiment.

## Goal

Make Limitline look stable while driving on a low-end laptop and on phones. Reduce visible shimmer on track paint, kerbs, fences, shadows, glossy car surfaces, and the rear-view mirror. Keep the car, road, and distant braking markers readable in motion. Use frame time and moving footage to judge changes.

The work covers Formula and GT3 race views, including chase, cockpit, and the reflected rear view. Treat the workshop's interactive and settled render quality as a regression check.

## Starting point

| Area | Verified baseline | Where to start |
| --- | --- | --- |
| Renderer and version | The installed Three.js version is **0.170.0 (r170)**. Racing uses `WebGLRenderer`. The installed package contains an older `TRAAPassNode.js`. Modern `TRAANode.js` and `TAAUNode.js` require a version check before prototyping. | [Dependencies](../package.json), [renderer](../src/graphics/renderer.ts) |
| Main view | The renderer can multisample a linear HDR target on phones. The existing post-tonemap edge filter skips edge smoothing when MSAA has resolved the frame. Presets already control resolution, filtering, and shadows. | [Renderer](../src/graphics/renderer.ts), [HDR render pass](../src/graphics/trackRenderPass.ts), [edge filter](../src/graphics/antialiasing.ts) |
| Car and camera timing | Physics runs at **300 Hz**. The player car and camera already share an interpolated player pose, which also drives the mirror. AI, wheel motion, and the remaining camera inputs warrant separate inspection. | [Simulator](../src/sim/simulator.ts), [camera system](../src/graphics/cameraSystem.ts), [fixed timestep](../src/physics/vehiclePhysics.ts) |
| Depth and shadows | The primary camera starts with a **0.15 m** near plane and **1,650 m** far plane. The directional shadow target already snaps to light-space texels when casting shadows. | [Renderer](../src/graphics/renderer.ts), [track builder](../src/track/trackBuilder.ts), [tyre marks](../src/graphics/tyreMarks.ts) |
| Materials and cutouts | Three.js r170 already adds a geometry-normal derivative term to roughness and clearcoat roughness. The safety fence uses filtered alpha blending. The woodland cutout material asks for alpha-to-coverage. Both need targeted tests against the actual material and render path. | [Car importer](../src/graphics/importedCar.ts), [livery shader](../src/graphics/livery.ts), [Formula materials](../src/graphics/formulaPro/materials.ts), [trackside materials](../src/track/spaTrackside.ts) |
| Mirror and workshop | The mirror renders into its own target with different sample and size limits. The workshop lowers its render cost during orbit and zoom, then draws a sharper settled frame. | [Renderer](../src/graphics/renderer.ts) |

## 1. Capture a repeatable baseline

Use the same track, car, weather, grid, camera, speed, and route for each comparison. A recorded input sequence or scripted camera pass is preferable when repeatable. Keep the output size and device pixel ratio fixed. Compare at fixed internal resolution first, then repeat with the normal adaptive preset. Let shaders and assets warm up first and record loading or shader compilation separately.

| Scene | What to inspect |
| --- | --- |
| GT3 chase on a sunny straight, then through a fast corner | Car paint and wheel highlights, dark wing against bright sky, kerb and paint shimmer |
| Formula cockpit following traffic | Halo, wheel spokes, opponent edges, safety fences, and windshield or visor where visible |
| Low sun beside barriers and grandstands | Contact-shadow stability, sun-shadow crawling, and popping near the shadow frustum |
| Straight, corner, and close traffic in the rear-view mirror | Readable cars, fence shimmer, delay, ghost trails, and mirror render cost |
| Camera change, reset, resize, pause and resume | Whole-frame jumps, clipping, stale frame history, and recovery time |

Start with a low-end laptop and a phone at their usual presets. Add a desktop reference and a High or Cinematic run to expose effects that persist at higher resolutions. Check phone portrait and landscape. Record device, GPU, browser, backend, device pixel ratio, output and internal resolutions, settings, and mirror state. Browser emulation can exercise layout and capability fallbacks. Real hardware is needed for performance conclusions.

## 2. Fix verified sources on the existing WebGL path

Work through the following checks as independent experiments. Keep each change small enough to rerun the relevant baseline scene and attribute the result.

| Symptom | Change to evaluate | Verification |
| --- | --- | --- |
| Whole view or car rocks by a pixel | Trace player pose, camera pose, and wheel transforms through the render loop. Check reset and camera-cut handling, cap or clamp behavior on uneven frame pacing, and whether visible opponent motion needs interpolation. | Compare stationary and moving captures at multiple refresh rates. Keep gameplay physics and timing on the fixed timestep. |
| Glossy bevels, wing edges, or carbon fibre sparkle | Compare the existing normal-derivative term with a bounded filter driven by the final perturbed normal on problem materials. Give clearcoat its own normal where present. Compose with existing `onBeforeCompile` hooks and program cache keys. | Check shader compilation and steady gloss on broad panels, then inspect the same surfaces in motion. Measure the added cost before widening coverage. |
| White fringe or broken dark silhouettes against bright skies | Compare the existing post-tonemap smoother enabled on MSAA frames with a dedicated SMAA test only if warranted. Use a bright-edge comparison with bloom and motion blur off first, then turn them back on. | Inspect the halo, wing, white lines, and fine lettering. Apply tone mapping and output color conversion once each. Run the filter before compositing the HUD and mirror. |
| Painted lines, kerbs, or skid marks buzz | Identify actual depth overlap before tuning sampling. Fix conflicting surfaces and validate decal bias. Test a larger near plane by camera mode, starting with chase, and compare grazing-angle filtering separately. | Preserve cockpit clearance, pit markings, terrain transitions, camera cuts, and Photo Mode. Run a reverse-Z trial only after confirming `EXT_clip_control` and correct depth behavior in custom shaders, render targets, the mirror, and photo focus. The local r170 constructor uses `reverseDepthBuffer`. Newer docs use `reversedDepthBuffer`. [Three.js WebGLRenderer options](https://threejs.org/docs/pages/WebGLRenderer.html) |
| Shadows crawl along tarmac | Confirm texel snapping for both sun directions. Isolate map bias, resolution, frustum movement, and caster LOD transitions. Evaluate cascaded shadow maps if the remaining issue is uneven resolution over distance. | Sweep through the same low-sun sequence. Measure extra shadow passes before making cascades available on lower presets. |
| Fences, foliage, or thin details pop | Verify alpha-to-coverage on the actual multisampled target. Check mip coverage and transition to simpler fence geometry or material where thin detail falls below a pixel. Retain or add wheel-spoke disc substitution where high-speed spokes flicker. | Compare native AA on and off, inspect distance transitions, and check that AI silhouettes remain readable. |
| Mirror shimmers more than the main view | Repeat the diagnosis on the mirror target. Compare target resolution and sampling, filtering at final displayed size, and rear-view culling. Profile with the mirror enabled and disabled. | Maintain the existing rear-view pose and visibility rules. Keep the mirror's cost and any history separate from the main view. |

## 3. Prototype temporal AA and upscaling on a separate experimental path

1. **Confirm the version and renderer fit.** Pin a candidate Three.js revision after checking its exports and examples. Test WebGPU and force the WebGL2 backend for comparison. The WebGPU renderer's WebGL2 fallback is a different path from Limitline's current `WebGLRenderer`. Inventory custom GLSL, livery hooks, reflections, shadows, alpha materials, mirror, render targets, and photo capture before estimating migration. [Three.js WebGPU guide](https://threejs.org/manual/pages/webgpurenderer.html) · [Three.js post-processing guide](https://threejs.org/manual/pages/webgpu-postprocessing.html)
2. **Build the smallest useful comparison.** Use one track sector with the player car, an opponent, fencing, and a rear wing against the sky. Export scene color, depth, and velocity. Reproject from previous **rendered** transforms and camera matrices. Compare native spatial AA, native-resolution temporal reprojection, and temporal upscaling at **0.75×** and **0.65×** internal dimensions. Treat these as starting points. Disable MSAA for the temporal paths. [Three.js TRAA API](https://threejs.org/docs/pages/TRAANode.html) · [Three.js TAAU API](https://threejs.org/docs/pages/TAAUNode.html) · [Official TAAU example](https://github.com/mrdoob/three.js/blob/dev/examples/webgpu_upscaling_taau.html)
3. **Inspect history failures.** Test fast wheels, transparent glass, ghost cars, spray, nearby opponents passing, sharp steering, and disocclusion behind the wing. Treat transparency and overlays explicitly. Reset history on camera cuts, vehicle resets, session or viewport changes, and render-scale changes. Use the same unjittered pose for the HUD and mirror. Evaluate a mirror-specific history only if the separate render budget allows it.
4. **Keep a working fallback.** Enable the experimental mode only where the renderer initializes and the required passes work. Compare fallback graphics and controls on unsupported hardware. Ship a temporal mode only if the evidence beats the improved WebGL baseline for the target hardware.

## Acceptance and handoff

| Check | Evidence to record |
| --- | --- |
| Motion is cleaner | Side-by-side clips at equal output scale and comparable playback cadence. Inspect the named regions frame by frame and at normal speed. Report any remaining shimmer and where it occurs. |
| Frame pacing holds up | Compare warmed runs using median and 95th-percentile frame time, with slow-frame spikes noted. Record internal resolution, GPU timing where exposed, and mirror-on versus mirror-off cost. Run each candidate more than once. The **16.7 ms** and **33.3 ms** marks are reference points for 60 and 30 FPS. |
| Temporal quality is usable | Check moving opponents, fine lettering, fast wheels, glass, and disocclusion. Record ghost duration across cuts and resets. Compare against native spatial AA before calling the result an improvement. |
| Core views still work | Verify chase and cockpit, mirror visibility through menus and camera changes, Photo Mode, the workshop's sharp frame after orbit stops, and normal entry into a race. Run the production build and relevant tests. |

For each experiment, record **device and backend**, **scene and settings**, **baseline**, **candidate**, **frame-time result**, **visual result**, and **decision**. Mark unavailable hardware or timing data explicitly. Keep implementation and rollout decisions with the evidence that justified them.

## Implementation and verification

The standard WebGL path now uses stronger anisotropic filtering for the track surface and fence on AA-enabled settings. Chase and trackside cameras use near planes of 0.32 m and 0.26 m. The player camera samples vibration time at the interpolated pose, and the existing snapped sun shadow target also uses that pose. The HDR path applies display-space edge filtering after the resolve. Car normal and clearcoat maps get bounded roughness filtering on top of Three.js's geometric term. The mirror gets its own tone mapping and a render resolution based on its display size.

**Settings → Graphics → Temporal AA · Experimental** offers 65%, 75%, and 100% of the configured output buffer. The WebGL2 implementation shades the race view at that scale, reconstructs camera motion from depth, and generates object motion for visible car meshes from their previous rendered transforms. It rejects history on depth and color discontinuities and on translucent car surfaces. Camera cuts, large pose changes, resets, menu changes, long stalls and resizing invalidate history. The mirror and Photo Mode have their own render paths. The normal path takes over if the floating-point targets are unavailable. [Temporal resolve](../src/graphics/temporalResolve.ts), [graphics settings UI](../src/ui/settingsModal.ts)

| Configuration | Median frame time | 95th percentile |
| --- | ---: | ---: |
| Before this pass, Medium spatial AA | 33.2 ms | 50.0 ms |
| Updated Medium spatial AA | 33.2 ms | 33.4 ms |
| Updated Medium, experimental AA at 65% | 33.2 ms | 33.4 ms |

These are representative short Chrome race captures on an Intel HD Graphics 5500 laptop at a 1280 × 720 viewport and a 1024 × 576 output buffer, with a Porsche GT3 R at Red Bull Ring and Compact mirror enabled. The 65% path shaded the main scene at 666 × 374. Capture overhead, background activity, and variation between race runs make these timing samples unsuitable as a benchmark for other devices.

A short repeat with the mirror off recorded a 31.9 ms median and 65.4 ms 95th percentile. The variability in these browser frame timings leaves the mirror's isolated GPU cost unmeasured.

A paired 60-frame replay used matching poses, lighting, output sizes, and a 30 FPS playback rate. The 65% mode softens distant grandstand and road texture detail, and the thin right track boundary still breaks into visible segments in some frames. Separate replay frames covered low sun, a curve, close traffic, and the mirror. The timing and image trade-off support keeping temporal AA opt-in.

The 65% path, camera change, reset, HDR-disabled fallback, PNG export, and return to the workshop were exercised in Chrome. Formula cockpit and GT3 chase were also checked at a mobile viewport on the laptop. The deployed Modal build ran the GT3 race at an emulated 844 × 390 viewport with DPR 2, with the Compact mirror and 65% temporal mode active. Across 201 recorded frames, the median was 33.3 ms and the 95th percentile was 33.4 ms. The browser reported zero graphics errors. Physical phone performance remains unmeasured. The production build passed. The unit suite passed 155 of 156 tests. The existing Formula wet-grip threshold test still reports 0.09084 rad against a 0.09 rad threshold.

Reverse-Z stays off. In the installed r170 build, the laptop reported `EXT_clip_control`, but a controlled reverse-depth render lost the conventional directional shadow on a test plane. Shadow cascades and a Three.js renderer migration remain separate experiments. The existing WebGL2 path supports the shipped custom materials and effects. Three.js's WebGPU renderer would require porting those shader hooks before a like-for-like test. [Three.js WebGPU migration notes](https://threejs.org/manual/pages/webgpurenderer.html)
