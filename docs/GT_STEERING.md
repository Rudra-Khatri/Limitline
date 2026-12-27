# GT keyboard steering experiment

20 December 2026 · Limitline GT-R · build `CM8DmHZs`

In a GT session, open **Settings → Controls → Input → GT keyboard steering**. Progressive is the default. Classic restores the previous keyboard response. Compare both using the same car, setup, steering sensitivity and smoothing. Touch buttons use Classic. Analogue devices and Formula steering retain their existing paths.

## What breaks the arc?

A key-up in a loaded 140 km/h bend made the Classic steering target drop first. Using a 5% change from the sample just before release, the target crossed that threshold after 3 ms, the front road wheels after 13 ms, front lateral force after 47 ms, path curvature after 67 ms and body yaw rate after 87 ms. The input changed before the car's path did. With a fixed 0.745° front angle at the same speed, the GT-R sustained about 0.56 g and retained over 99.9% of curvature in the comparison window.

There was also a separate effect when accelerating with the steering key held. In Progressive, 15 m after applying full throttle the car was doing 143.5 km/h, the average front wheel angle had moved from 3.57° to 3.40°, front load was down 16% and curvature was down 13%. Coasting instead gave 136.1 km/h and about 5% more curvature. Classic behaved similarly. This test leaves the throttle response and front load transfer intact.

## Results

| Controlled test | Classic | Progressive |
|---|---:|---:|
| 240 km/h, 100 ms right tap, peak average front angle | 0.740° | 0.205° |
| Signed angle integral | 0.105° s | 0.028° s |
| Peak yaw rate | 8.19°/s | 2.11°/s |
| Heading change at 2.5 s | 1.355° | 0.366° |
| Lateral offset at 2.5 s | 3.09 m | 0.83 m |
| 140 km/h, 100 ms gap after sustained steering, wheel angle retained | 36.4% | 74.8% |
| Minimum path curvature retained over the next 400 ms | 81.1% | 94.8% |
| 140 km/h, repeated 100 ms on/off taps, yaw-rate range | 9.18–12.52°/s | 8.54–11.35°/s |
| 140 km/h, repeated taps, mean lateral acceleration | 0.76 g | 0.69 g |
| 140 km/h, final release from a hold, time to 5% wheel angle | 183 ms | 267 ms |
| 180 km/h, direct reversal to first opposite yaw sample | 167 ms | 163 ms |
| 50 km/h, sustained front angle | 14.50° | 14.50° |

A full release takes about 83 ms longer to unwind from a loaded bend. A deliberate reversal starts clearing the previous command immediately. Repeated short taps trace a slightly wider, smoother curve. A longer press still reaches the original steering range. The high-load gap test reached about 2.05 g, so the repeated-tap test is the better comparison for gentle sweepers.

## Implementation

- `InputManager.poll` samples held keys. `Simulator` passes current vehicle speed to `InputManager.stepGtControls` each physics tick. That step replaces the render-frame steering value for digital GT driving.
- `DigitalDrive.step` in `src/input/gtSteering.ts` adapts the supplied GT3Keyboard controller. A single virtual axis handles progressive attack, release and reversal. The release depends on the current input magnitude and speed, without sensing the track. The previous digital brake-release logic still uses the steering axis.
- `VehiclePhysics.step` passes the request through the existing `getSteeringLockRad`, `gtRoadWheelRequest`, slip assistance, rack rate and wheel geometry. The recorder averages the final two front wheel angles. Tyre forces provide the yaw moment. No changes were made to the vehicle solver, tyres, grip, camera or racing line.
- The supplied kit's original tuning in this car took 240 ms to reverse yaw at 180 km/h. The game profile shortens that transition and unwinds sooner after long holds. The lab's built-in reference model has its own settings. Use the exported traces to see actual Limitline results.

## Reproduce

Run `npm run benchmark:steering`. The development script writes 40 JSON files under the system temporary directory in `limitline-steering`. Set `GT_TRACE_DIR` to choose another folder. Open GT3-Steering-Lab.html and import one JSON file at a time. Start with `gap-classic-right.json` and `gap-progressive-right.json`. Compare their `hold` counterparts and the `sweep` pair. The supplied lab estimates curvature from three positions. The benchmark uses the change in travel direction divided by distance, so rounding and sampling differ slightly.

The script runs mirrored left/right tests on a dry flat surface at 300 Hz, stock GT-R setup, ABS on, TC 2, steering assist zero, sensitivity 1.2 and smoothing 0.25. Time zero includes 300 ms before the first key press. The test stand rescales horizontal speed without changing travel direction. In coast, power and braking runs it releases speed control at 1.6 s and lets the normal drivetrain and brakes act. The fixed-angle run bypasses keyboard shaping. The tests use synthetic bends because no specific track or corner was identified. They do not measure a human lap, camera response or GT7 parity.

The full test suite includes keyboard replay at 30, 60, 120 and 144 FPS, a blur reset, touch and Classic comparisons, and high-speed tap and gap regression checks.
