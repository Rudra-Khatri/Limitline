# LIMITLINE Physics Architecture

## 1. Fixed-Timestep Simulation Loop (`src/sim/simulator.ts`, `src/physics/vehiclePhysics.ts`)
- Rendering interpolates the player pose between fixed physics steps. After a long stall, the accumulator processes up to 120 ms of physics in one frame.
- Vehicle dynamics accumulate frame delta and execute fixed **`300 Hz`** steps (`PHYSICS_DT = 1/300 s`), ensuring identical trajectories, lap times, and tyre stability at 30 FPS, 60 FPS, or 144+ FPS.

## 2. Coordinate Conventions
- Right-handed Y-up world space: `+Y` up, `-Z` vehicle forward, `+X` vehicle right.
- The chassis integrates world position, linear velocity, and quaternion orientation. Euler's rigid-body equations couple pitch, yaw, and roll using each car's principal moments of inertia. [MIT rigid-body dynamics](https://ocw.mit.edu/courses/16-07-dynamics-fall-2009/5e1d8699338146e5127080b880b906d6_MIT16_07F09_Lec28.pdf#page=3)

## 3. Tyre Dynamics (`src/physics/tyreModel.ts`)
- One **Magic Formula** curve acts on the length of the normalized longitudinal and lateral slip vector. Each axis contributes to the curve shape according to its fraction of squared demand. Projecting the result onto the two axes keeps the forces inside the ellipse with radii `1.05 μ Fz` and `1.03 μ Fz`. The model removes the old separate cross-slip losses and extra sliding penalty. [Chalmers Vehicle Dynamics Compendium, §2.2.5](https://research.chalmers.se/publication/520229/file/520229_Fulltext.pdf#page=142)
- The **load-sensitive tyre model** scales peak friction by `(Fz / FzRef)^(-0.14)` and the lateral curve's slip stiffness parameter by `(Fz / FzRef)^(-0.10)`. More heavily loaded tyres reach peak lateral force at larger slip angles. The front-tyre reference load is 3.2 kN for Formula and 4.5 kN for GT, with a wider rear contact patch. The coefficients are simulator estimates informed by the published tyre curves. [2017 Indy Lights front-tyre load curves](https://www.racecar-engineering.com/articles/tech-explained-ackermann-steering-geometry/)
- Lateral relaxation models the buildup of cornering force over 0.40 m for Formula and about 0.525 m for GT at the reference vertical load. The GT calibration increases relaxation distance on heavily loaded tyres. The longitudinal solve accounts for the torque that can change wheel speed within the step.
- A locking tyre transitions to sliding friction opposing the contact patch's motion, with reduced steering force and aligning torque. Brake scrub builds before lockup, followed by a sharper squeal and wheel-specific smoke in dry conditions. [Chalmers locked-axle braking](https://publications.lib.chalmers.se/records/fulltext/244369/244369.pdf#page=119)
- **Thermals & Degradation**: slip dissipation power heats tyre surface (`surfaceTempC`) and conducts into `coreTempC`; grip peaks within each compound's temperature window (`Soft`, `Medium`, `Hard`, `Intermediate`, `Wet`) and degrades smoothly with wear.

## 4. Suspension & Track Surface (`src/physics/suspension.ts`, `src/track/trackSpline.ts`)
- 4-wheel independent suspension with preload calibrated to target ride height, asymmetric bump/rebound damping, anti-roll bars, and progressive bump stops.
- `TrackSpline.queryGround(x, z, hintS)` provides O(1) surface elevation, banking normal, tapered kerb ripple, and surface friction modifiers (`rubbered`, `asphalt`, `pitlane`, `concrete`, `painted`, `kerb`, `grass`, `gravel`).
- Wheel forces act at the sampled road contact. Its distance from the centre of gravity changes with suspension travel and kerb height. Camber thrust includes body roll relative to the local road plane.
- Front steering uses wheelbase and track width with estimated partial Ackermann geometry for each class. The difference between the inside and outside steering angles grows in tighter turns. [Racecar Engineering steering geometry](https://www.racecar-engineering.com/articles/tech-explained-ackermann-steering-geometry/)

## 5. Aerodynamics & Powertrain (`src/physics/aerodynamics.ts`, `src/physics/powertrain.ts`)
- Dynamic pressure `0.5 * rho * A * v^2` scales downforce. Formula underfloor suction falls with very low diffuser clearance and large yaw angles. Rake shifts floor balance, and DRS reduces rear wing downforce and drag. [Formula 1 underfloor and stall analysis](https://www.formula1.com/en/latest/article/tech-tuesday-why-ripples-and-curls-adorn-the-floors-of-the-2022-cars.1OHf3EXwhbt521IpbXUtVt)
- The Formula X1 uses a 1.6L V6 turbo hybrid, an eight-speed sequential gearbox with a 45 ms ignition cut, and a limited-slip differential. The MGU-K is limited to 120 kW and 200 N·m at the crankshaft, with a 4 MJ deployment budget and 2 MJ recovery budget per lap. Harvest through the rear axle requires an engaged clutch. [2024 FIA technical regulations, article 5.3.3](https://api.fia.com/sites/default/files/fia_2024_formula_1_technical_regulations_-_issue_7_-_2024-07-31.pdf#page=53)
- The Formula race brake pedal requests torque independently of aerodynamic load and moves brake bias forward as pedal pressure rises. The rear brake-by-wire model subtracts net power-unit braking at the axle from hydraulic demand, so a full battery calls for more rear hydraulic braking for the same pedal input. Available grip falls with downforce, so the driver has to release pressure during the braking zone when ABS is off. The pedal curve and amount of bias migration are simulator calibration values. [Mercedes-AMG on brake migration and brake-by-wire](https://www.mercedesamgf1.com/news/formula-one-brake-systems-explained)
- GT brake pressure follows the garage's front/rear bias, with the same hydraulic demand on both sides of each axle. ABS can reduce pressure at individual wheels and lowers its slip target as lateral grip is used during trail braking. Rear engine drag acts alongside the hydraulic brakes. [Porsche 911 GT3 R technical data](https://newsroom.porsche.com/en_US/2022/motorsport/porsche-911-gt3-r-generation-992-customer-racing-car-premiere-29222.html) · [Bosch Motorsport ABS M5](https://www.bosch-motorsport.de/products/brake/antilock-braking-systems-abs/abs-m5-kit/)
- The GT clutch-pack differential has a 36 N·m preload in the model. The on-power and off-power settings scale the extra locking torque under drive and overrun. GT traction control combines the load-weighted slip and peak slip of each driven axle and reduces engine torque before the differential. It restores torque gradually as grip returns. The intervention rates and thresholds are simulator calibration values. [Porsche Motorsport differential and TC documentation](https://www.manualslib.com/manual/882094/Porsche-911-Gt3-R-2012.html)


## 6. Calibration references

- Brembo reports 353 to 88 km/h over 135 m in 2.66 s at Monza Turn 1, with a 5.5 g peak. On dry, flat asphalt with ABS off and the default setup, the Formula X1 covered 143 m in 2.73 s with a 5.69 g peak and zero lockups using a scripted brake release. Keeping full pedal in the same run locked a wheel near 221 km/h. The simulation uses a straight line and an estimated pedal trace. [Brembo 2021 Monza brake circuit data](https://www.mediakit.brembo.com/component/phocadownload/category/359-english?download=1666%3Agp-italy-autodromo-nazionale-monza#page=1)
- Mercedes reports over 5 g at Suzuka Turn 1 above 260 km/h. That is a fast-corner reference for steering and aero grip. The Formula X1's lateral load varies with speed, steering input, tyre condition, and the grip used by braking or throttle. [Mercedes-AMG F1 cornering loads](https://www.mercedesamgf1.com/news/g-force-and-formula-one-explained)
- Off-track resistance depends on surface, slip, and whether the tyre is rolling. Grass and gravel coefficients are simulator estimates. [SAE off-road deceleration tests](https://saemobilus.sae.org/papers/deceleration-factors-off-road-surfaces-applicable-accident-reconstruction-950139)

## 7. Handling and road conditions

The original steering limit applied the same speed schedule during a slide as during a normal turn. At 35 m/s this could leave both front tyres pointing across their velocity even with full countersteer. The controller now calculates the front and rear axle velocities using chassis sideslip, yaw rate and distance from the centre of gravity. A driver steering against the rotation can use enough travel to cross the front velocity vector. The rack still has a mechanical stop and a finite response time. The contact forces generate the correcting yaw moment. The optional line assist, per-corner suspension and rigid-body collision impulses remain separate.

A car’s `frontDriveShare` splits the engine torque before the two axle differentials. The same split weights the axle speeds for engine RPM. Each driven axle transfers torque between its left and right wheels using its own wheel speed difference. Stock cars retain their original RWD layout. GT Free Practice offers FWD and a fixed 40/60 split for comparison. Gear ratios, mass distribution and suspension stay fixed when comparing layouts. These experiments do not enter the stock lap history.

The steady-state water film uses session wetness, surface material, rubber and the local road normal at each wheel. A grade or bank drains faster than level tarmac. Water lift depends on speed, pressure and tread drainage. Air and road temperatures default to estimates based on wetness and can be supplied separately through `EnvironmentState`. Heat from the brakes reaches the core through the rim. This approximation omits evolving puddles and drying from traffic.

## 8. Guidance and validation

The 3D ribbon and the minimap share the same 180 m preview. The expected speed includes the gravitational energy change to the upcoming sample. The map projects the racing offset at each station and takes the colour of the leading arrow row in the direction of travel. The renderer caches coordinates and batches consecutive segments of one colour. The map updates with the HUD at up to 25 Hz, independently of the 300 Hz physics loop.

Press **F8** for the [contact force display and GT test procedure](GT_CONTACT.md). Press **T** to inspect steering, yaw rate, wheel slip, temperatures, wear, estimated friction and water depth. Run `npm test` for the handling, steering recovery, load transfer, drivetrain, mixed-surface, collision, AI lap and guidance tests. The tests in `tests/racingPreview.test.ts` compare the actual arrow vertex colours and map strokes in both directions across the finish line. Run `npm run benchmark:cars` to regenerate garage measurements after changing vehicle dynamics.

### Comparison with the v96 baseline

The audit covered keyboard and controller filtering, per-wheel suspension loads and contact planes, aero forces, gearbox and brake torque, barrier and car impulses, and the WebGL2 render loop. The live GT-R reference was driven in Chromium at Red Bull Ring with keyboard acceleration and a right-left correction. The comparison below uses identical scripted initial conditions on a flat surface to isolate handling changes.

| GT-R scenario | v96 | Revised |
| --- | ---: | ---: |
| Absolute sideslip after 0.75 s, starting at 14° with a 0.22 s corrective input | 20.73° | 0.34° |
| Speed after 1.5 s from 90 km/h at full throttle and 75% steering with TC 2 | 115.0 km/h | 116.1 km/h |
| Lateral acceleration at the end of that same turn | 1.54 g | 1.61 g |

The slide starts at 35 m/s forward speed, 0.85 rad/s yaw, 28% throttle and 80% countersteer with traction control and steering assist off. These are simulator regression scenarios. They do not establish real-car accuracy.

Browser checks also covered a deliberate slide on the circuit, a wet turn and braking, a gravel excursion, overheated tyres with 90% wear, and the uphill approach to Turn 3. The browser used software WebGL with selected frames rendered for inspection. It cannot establish sustained frame rate on a desktop GPU.
