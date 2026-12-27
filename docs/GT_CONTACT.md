# GT contact and steering

## Driving and diagnosis

Press **F8** during a session for a read-only live panel. Press it again to close. The ordinary **T** telemetry remains available. In GT cars the Steering assist slider now limits excessive front slip. Zero leaves that limiter off. A higher value backs off the requested lock as the front tyres use more traction for braking. It cannot initiate a turn or follow the racing line. The separate braking aid can still anticipate corners when explicitly enabled. TC and ABS retain their individual settings.

Each circle shows combined force as a fraction of that tyre's current capacity. Right means lateral force toward the wheel's right, up means drive and down means braking. The ellipse is normalized by 1.05 μFz longitudinally and 1.03 μFz laterally. Check the load too. An unloaded inside wheel can reach high utilization while contributing little to the turn. Increasing slip with falling utilization can indicate post-peak sliding. The panel shows instantaneous contact angle and the solver's regularized longitudinal slip ratio. Forces follow the relaxed lateral angle. Body heading and travel are measured clockwise from world −Z.

The front scrub tone rises and the rear tone falls as loaded tread dissipates lateral energy. The effect fades on recovery. Kerb pulses follow individual suspension inputs and decay across render frames. Vibration requires a compatible controller and browser.

## Findings and calibration

The original chassis already integrated forces and moments from four independently sampled patches. Each patch uses the velocity at its lever arm projected into the wheel's road tangent basis. Steering does not assign heading or interpolate velocity. Damping below 0.15 m/s is limited to parking. Suspension preload, bump/rebound, bump stops, anti-roll bars, ride-height-sensitive aero and local ground relief participate in the force balance. The camera follows the interpolated chassis, changes of heading and measured acceleration. Wheel graphics interpolate suspension travel. These paths and the lens are retained.

The old key ramp, steering rack, carcass delay and elevated yaw inertia compounded. There was also a minimum countersteer correction with steering assist set to zero, plus line attraction and extra yaw damping at higher assistance. GT now uses a driver-requested correction with extra travel during a slide. A partial correction can reach the front contact's direction before adding opposing slip. GT yaw receives no assist damping.

Tune the shared response in `src/physics/gtResponse.ts`, per-model geometry and inertias in `vehicleConfig.ts` and `gtRoster.ts`, surface and compound response in `tyreModel.ts` and `vehicleConfig.ts`. Rates are exponential coefficients per second. Inertias are kg m². Nominal GT lateral relaxation moved from 0.67 to 0.525 m, the lateral stiffness coefficient from 11 to 12.1 and the yaw inertia multiplier from 1.40 to 1.14. The 0.089 rad steering budget is an estimate, reduced under longitudinal demand. Peak friction still depends on compound, surface, load, pressure, water, temperature and wear. Wheel audio and rumble use dissipative work after the wheel reaction. Wear and temperature retain the calibrated predictor. Using the implicit slip estimate for heat and wear caused a 2.47 s off-track regression in the Veloce Moorland lap.

## v113 measurements

Run `GT_REPORT=1 npx vitest run tests/gtContact.test.ts tests/handling.test.ts`. The reference is the GT-R on dry level asphalt with 300 Hz integration. The 100 m test driver regulates speed and yaw using steering and pedals only. The increasing-speed case is approximate because the controller lags acceleration.

| Scenario | Measured result |
| --- | --- |
| Constant radius, 25.88 m/s | 0.69 g, 0.10° body slip, highest wheel utilization 45% |
| Rising speed, 35.23 m/s final | 1.19 g, −0.49° body slip, highest wheel utilization 66% |
| Brake and turn, 70% pedal, full steering assistance | 1.51 g lateral and −1.07 g longitudinal after 0.5 s |
| Unwind with 85% throttle | Speed rose from 19.76 to 29.88 m/s in 1.5 s |
| Left 12 mm kerb at 32 m/s | Front and rear hits 26 ticks apart, 86.7 ms. No right-wheel pulse |
| Digital step, slalom, release and braking | Identical 100 ms samples at 30, 60 and 144 FPS for key transitions aligned to all three rates |

A separate comparison used the same legacy filtered steering signal on both builds, 30 m/s initial speed, 90 settling ticks, 23% throttle, TC 2, steering assistance off and a one-second right input. After 100 ms lateral acceleration rose from 0.21 to 0.26 g. At one second the front left slip angle fell from 5.08° to 3.79°. At 200 ms after release the yaw rate fell from 10.02 to 2.58°/s. This isolates the rack and vehicle changes from the new digital ramp.

These are simulator estimates. No measured GT3 tyre rig or GT7 internal calibration was available. The suspension uses a compliant road contact approximation without separate unsprung rigid bodies. The test suite does not verify input device latency, subjective sound balance, physical controller vibration or every vehicle and setup combination. Browser input is still sampled per frame, so events between frames can reach the next simulation tick later.

## v114 cornering calibration

The sensitivity control adjusts the digital response around centre. A sustained key previously ran into a speed-dependent steering ceiling even with spare lateral capacity. The new GT digital curve is monotone through 2× sensitivity. A held key can request up to 18.5% extra travel, progressively dropping that allowance from 0.042 to 0.065 rad of outside-front slip. This is part of the digital lock schedule. The separate optional Steering assist still limits front slip under combined load.

The GT tyre calibration eases the grip loss on loaded slicks by up to 5% on dry paved surfaces. The adjustment fades with wetness and leaves grass, gravel and kerbs unchanged. The engine map reduces negative torque by up to 73% as lateral acceleration rises from 0.55 to 1.45 g at closed throttle. It returns to the original map by 25% pedal. Downforce, hydraulic brake demand and camera settings are unchanged. The calibration values are estimates.

Run `GT_REPORT=1 npx vitest run tests/gtContact.test.ts`. The two held-key cases use 2× sensitivity, TC 2, ABS, no steering assistance and a 300 ms approach at 23% throttle. Both use dry level asphalt and 1.1 s of right steering.

| Measurement | v113 | v114 |
| --- | ---: | ---: |
| GT-R, 45 m/s initial speed, full throttle, final lateral acceleration | 1.60 g | 1.73 g |
| GT-R, final speed | 48.70 m/s | 48.54 m/s |
| GT-R, displacement into turn | 6.68 m | 7.60 m |
| Porsche 992 GT3 R, 35 m/s initial speed, closed throttle, peak absolute sideslip | 13.43° | 3.97° |

A separate sweep covered 17 cars at ten starting speeds with zero, quarter and full throttle. At 45 m/s and full throttle all 17 gained lateral acceleration. The change does not reduce slip in every case. At 35 m/s with full throttle and lock the Audi R8 reached 5.57° of body slip. These are open-loop tests, so they do not establish safe corner entry speeds or lap time improvements.

### GT corner exit and steering reversals

The power differential increases torque transfer as wheel speed separation rises from 6 to 22 rad/s. TC accounts for loaded driven tyres already producing lateral force. During a bend above 0.5 g in second gear or higher, automatic upshifts require rolling RPM within 6.5% of the upshift threshold or higher. These are gameplay calibrations. Roster centre-of-gravity heights use estimated bounds based on roof height and track width, without measured corner weights.

The Audi R8 keyboard regressions in `tests/gtContact.test.ts` start at 35 m/s in third, settle for 0.30 s, then run for 1.70 s on dry level asphalt with TC 2, automatic gears and steering assist off.

| Open-loop measurement | v114 | Revised |
| --- | ---: | ---: |
| Full throttle and held steering, peak absolute body sideslip | 6.61° | 2.62° |
| Same run, final speed | 37.17 m/s | 41.62 m/s |
| Quarter throttle, opposite key after 0.60 s, time to reverse lateral acceleration | 260 ms | 230 ms |

The driver holds the same inputs across builds. The resulting paths can differ, so final speed alone cannot establish a faster lap.

### Steering effort and tyre load feedback

Keyboard steering uses the previous physics tick's summed front aligning torque. At 260 N·m the rack moves up to 16% slower against the torque or 24% faster with it. A command across centre retains the existing reversal rate. These are estimates for digital steering. They change the time to reach steering lock and preserve the requested angle.

The GT chase camera, tyre sound and gamepad rumble share a signed projection of grounded tyre forces into the chassis frame. The reference force is 1.35 times total normal load with a 12 kN load floor. This estimates effort independently of the tyre model's grip limit. At full motion, lateral translation is limited to 8.5 cm and additional braking travel to 10.5 cm. The feedback fades below 8 m/s and vanishes below 1 m/s. Audio levels and motion limits are subjective calibrations.
