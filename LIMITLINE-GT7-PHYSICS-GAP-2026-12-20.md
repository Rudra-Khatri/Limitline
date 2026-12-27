# Limitline driving physics and the GT7 benchmark

**Assessment date** 20 December 2026  
**Limitline build** `1E6hPLcl`  
**Scope** GT vehicle physics, driving inputs and assists. Graphics, audio and content are outside this assessment.

## Recommendation

Start with the GT-R and measure one continuous corner from initial braking to full throttle. Prioritize how tyre forces respond to suspension movement and weight transfer. Use the results to decide which systems need rebuilding before tuning the rest of the garage.

Limitline already runs a 300 Hz simulation with individual wheel forces, rigid-body motion, combined tyre slip, temperature, wear, ABS and traction control. The main uncertainty is how closely these systems reproduce the timing and magnitude of a reference car's responses. We have no matched GT7 telemetry yet.

## What the last two releases established

These are controlled Limitline simulations. The comparisons use different baselines, as indicated below.

| Test | Earlier result | Updated result |
|---|---:|---:|
| Dry GT-R, 200–100 km/h, before and after the braking update | 61.2 m | 53.6 m |
| Same braking run, elapsed time | 1.48 s | 1.30 s |
| GT-R, repeated 80 ms steering taps, peak-to-peak yaw rate | 0.086 rad/s | 0.066 rad/s |
| GT-R, dry throttle step during corner exit, peak rate of change in longitudinal acceleration | 10.96 g/s | 5.70 g/s |
| 16 GT cars, median dry peak driven-wheel slip ratio | 0.213 | 0.194 |
| Same 16 cars, median dry exit speed | 132.00 km/h | 131.97 km/h |

The last four rows compare the handling update with braking build `BE13mkq3`. Peak dry wheelspin fell for all 16 cars. Wet results were mixed. Median peak sideslip on slicks at simulated wetness 0.35 stayed near 7.6 degrees.

The braking distance implies about **2.2 g average deceleration** over the measured distance. Check it against a comparable vehicle, tyre and surface before adding more brake force. Shorter stopping distances alone cannot establish accuracy.

The latest build passed 440 automated tests. The two-car test also demonstrated that Traffic braking can avoid a collision from a 14 m starting separation while contact remains possible from 8 m. This is a driver aid. Disable it when measuring baseline vehicle dynamics.

## Initial assessment of model maturity

The original review gave a subjective overall estimate of **55–65%** toward the intended driving experience. These numbers capture engineering judgment about where to investigate. They have no calibrated scoring scale and cannot establish a percentage of GT7 parity.

| System | Subjective estimate |
|---|---:|
| Acceleration and gearing | 80% |
| Straight-line braking | 75% |
| Aerodynamics | 70% |
| Traction control and ABS | 70% |
| Momentum and weight transfer | 60% |
| Cornering behaviour | 55% |
| Suspension dynamics | 50% |
| Tyre behaviour | 50% |
| Loss of grip and recovery | 45% |
| Wet-weather physics | 45% |
| Individual car characteristics | 40% |

## Six priorities

### 1. Establish reference measurements

Record car specification, mass, fuel, tyre compound, temperature, wear, surface, weather, controller, setup and assists for every run. Match the GT7 car and conditions as closely as practical. Document unavoidable differences. Repeat each manoeuvre to establish normal variation before setting tolerances.

Record speed, distance, yaw rate, lateral and longitudinal acceleration, steering, throttle and brake. In Limitline, also log wheel loads, suspension travel, slip angles, slip ratios, tyre forces and assist interventions. Compare only channels available or reliably derivable on both sides. Keep the additional wheel data for diagnosis.

Start with [the motion benchmark](scripts/gt-motion.ts), [GT contact tests](tests/gtContact.test.ts) and [vehicle physics tests](tests/vehiclePhysics.test.ts). Preserve baseline traces and rerun the same inputs after each change.

### 2. Improve tyre force buildup and recovery

[The tyre model](src/physics/tyreModel.ts) already includes load sensitivity, delayed lateral force buildup, combined slip, temperature, pressure, wear and water effects. Investigate how quickly longitudinal and lateral forces build and recover together, especially after lifting the brake near the grip limit.

Evaluate sidewall compliance, contact patch deformation, compound-specific stiffness and recovery after sliding. Compare steady skidpad grip with transient steering and brake-release tests. Increasing peak grip can hide a timing problem.

### 3. Model suspension geometry and wheel motion

[The suspension model](src/physics/suspension.ts) uses spring preload, separate bump and rebound damping, anti-roll bars and progressive bump stops. [Vehicle physics](src/physics/vehiclePhysics.ts) computes wheel steering and camber using simplified geometry.

Investigate independent wheel motion and unsprung mass, tyre vertical compliance, camber and toe changes through suspension travel, roll centres, anti-dive, anti-squat and nonlinear dampers. Validate one-wheel kerb strikes, braking over bumps and cornering on uneven surfaces. Check wheel-load spikes, time off the road and settling time.

### 4. Validate the full weight-transfer sequence

Use one continuous corner to expose discontinuities that isolated braking or skidpad tests can miss.

| Phase | What to check |
|---|---|
| Initial braking | Front load and pitch build progressively without premature lockup. |
| Turn-in | Yaw responds predictably as the front tyres divide grip between braking and turning. |
| Trail braking | The car keeps rotating while slowing, with a controllable rear axle. |
| Brake release | Load settles without a sudden change of heading or radius. |
| Apex | Small steering corrections hold a predictable arc. |
| Exit | Rear tyres accept power progressively as steering unwinds. |

Compare wheel loads, pitch, roll, yaw rate and sideslip over time. Separate changes in [digital steering](src/input/gtSteering.ts) from chassis changes by replaying identical road-wheel angles where possible. Test with assists off and again with the normal GT settings.

### 5. Refine the differential and driveline

[The powertrain](src/physics/powertrain.ts) already transfers torque according to wheel-speed difference, preload and power or coast locking. Evaluate drivetrain rotational inertia, clutch take-up, downshift engine braking, coast-to-power transitions and differential response when the inside tyre unloads.

Measure tight-corner exits, mid-corner lifts and downshifts at the same entry speed. Check wheel-speed differences and yaw response alongside exit speed. Repeat with traction control disabled to isolate the mechanical response.

### 6. Calibrate individual cars

[The GT roster](src/physics/gtRoster.ts) derives many cars from three chassis and setup families. Dimensions, mass, estimated inertia and powertrain vary. More independent measurements are needed for centre of gravity, inertia, suspension, tyre construction, differential and aerodynamic balance.

Use the following as hypotheses to test, then revise them against measured behaviour.

| Car | Behaviour to investigate |
|---|---|
| Nissan GT-R | Braking stability and predictable turn-in |
| Porsche 911 GT3 R | Rear traction and rotation on lift |
| Mercedes-AMG GT3 | Balance through sustained front loading |
| Audi R8 LMS | Rotation and sensitivity to throttle changes |
| Ferrari 296 GT3 | Direction changes and progressive power delivery |
| Bentley Continental GT3 | Inertia and settling during transitions |

## Estimated engineering effort

These are rough person-day estimates for a substantial overhaul of the existing GT roster. They assume access to comparable reference data and time for repeated driving tests. Reference-data collection delays, major solver changes and broader vehicle coverage could extend the schedule.

| Work | Person-days |
|---|---:|
| Telemetry and reference benchmarks | 2–4 |
| Tyre model improvements | 5–10 |
| Suspension geometry and wheel dynamics | 7–14 |
| Weight transfer and inertia calibration | 3–6 |
| Differential and drivetrain | 3–6 |
| Braking and combined-slip refinement | 3–5 |
| Individual vehicle calibration | 7–15 |
| Integration and regression testing | 5–10 |
| **Total** | **35–70** |

The estimate covers the work described here. A credible schedule for matching GT7 requires matched runs, agreed tolerances and evidence of which differences remain.

## If only one day is available

Keep the scope to the GT-R. Capture a baseline first and repeat the same manoeuvres throughout the day.

| Focus | Time allocation |
|---|---:|
| Tyre deformation and grip recovery | 30% |
| Suspension and weight transfer | 25% |
| Trail braking and corner entry | 20% |
| Differential and throttle transitions | 15% |
| Testing and calibration | 10% |

Finish with before-and-after traces for straight braking, a constant-radius turn, a braking-to-power transition, a slalom and recovery after exceeding grip. Check dry and wet conditions. Retain changes only when the intended improvement survives repeated runs without compromising braking stability, race starts or exit control.

## Public GT7 references

Polyphony Digital describes changes to suspension geometry, damping, tyre behaviour, wet grip and assists in [the 1.31 physics notice](https://www.gran-turismo.com/sg/gt7/news/00_1462138.html). Its [1.49 update details](https://us.gran-turismo.com/gb/gt7/news/00_3114934.html) also discuss steering geometry, kerb response, rolling resistance, heat and wear. These notes identify useful areas for comparison. They do not disclose enough implementation detail to establish model equivalence.
