# GT motion calibration

Run `npm run dev` and open `/?gtTune` on its local URL. Expand GT3 calibration in the upper right. B starts at the release preset. Drag controls during practice, switch to A for the previous calibration and back to B to restore edits. Reset B restores the release settings. Export downloads the selected values as JSON. Changes apply to all GT cars in the page and expire on reload. Use a solo session. Switching presets preserves existing vehicle and camera state, so allow a settling interval. Production excludes this panel.

## Response chain

At 300 Hz the digital demand feeds the sensitivity curve, speed and front slip limits, then the rack with trail feedback. The original key reversal and rack reversal rates were both above 39/s. Reducing both limits their compounded initial rate. Analogue rates are unchanged. Load-dependent lateral relaxation grows from 0.525 to 0.570 m at reference load, about 1.3 ms extra at 32 m/s. Axle-specific patch scales, yaw inertia and stiffness stay intact. Wheel inertia and the implicit longitudinal slip solve already constrain force buildup. A second lag there would delay braking and wheel recovery. Both axes share the existing resultant saturation curve.

Contact moments drive yaw and body attitude. GT-R dry corner masses from wheelbase distribution give approximate heave frequencies of 3.12 and 3.32 Hz front and rear, ignoring coupling, fuel and aero. The 126/136 N/mm springs and 39/35 N/mm bars are unchanged. Dampers gain 6% in both directions. The model has no independently integrated unsprung vertical degree of freedom. A distance-based tread response over fine relief now feeds compression, contact arm and bounded damper input. The 0.17 m setting is a response length, not an unsprung mass simulation.

The player pose already uses position interpolation and quaternion slerp before the visual and chase updates. Wheel velocities, contact forces, load, brake, speed, velocity and G cues now share that fraction. This shared render change also applies to Formula. Wheel spin still integrates rendered speeds. The 36-tick catch-up cap remains. No GPU or main-thread frame-time trace was captured.

Chase keeps the heading-relative boom, bounded slide influence, grade compensation, critically damped travel and yaw springs and exponential pitch and roll. FOV, mount and distance are unchanged. A slower yaw spring failed the 144 FPS swing check. Slower roll failed the half-second settling check. Both original rates were retained.

## Reproduction

Run `npm run benchmark:motion`. Set GT_MOTION_PATH to override /tmp/gt-motion.json. Each scenario starts with a GT-R at 32 m/s and 90 warm-up ticks. The before and after arrays contain samples every 1/300 s. Columns are yaw rate in rad/s, sideslip in rad, lateral acceleration in g, rack angle in rad and four compressions in metres (FL, FR, RL, RR), followed by their first differences per second. Row zero uses zero derivatives. The cameras arrays compare A and B on identical B telemetry sampled every fifth tick. Each pair stores angular speed and its signed rate of change. This isolates the rig from render pacing.

Peak absolute measurements follow, with A then B. Suspension speed is the largest displacement derivative across four wheels. Camera values measure changes in angular speed, so they omit directional changes at constant speed.

| Scenario | Yaw rad/s | Slip rad | Lateral g | Rack rad | Travel m | Yaw rad/s² | Slip rad/s | g/s | Rack rad/s | Travel m/s | Camera rad/s² |
|---|---|---|---|---|---|---|---|---|---|---|---|
| sweep | 0.2668 → 0.2668 | 0.003652 → 0.003655 | 0.8709 → 0.8709 | 0.02961 → 0.02961 | 0.03622 → 0.03622 | 1.688 → 1.694 | 0.03338 → 0.03315 | 3.622 → 3.616 | 0.4034 → 0.4034 | 0.0452 → 0.04333 | 1.474 → 1.488 |
| taps | 0.09432 → 0.09174 | 0.001839 → 0.001804 | 0.2789 → 0.2731 | 0.01641 → 0.01515 | 0.032 → 0.03188 | 1.56 → 1.414 | 0.04905 → 0.04465 | 3.836 → 3.459 | 0.3856 → 0.3523 | 0.04249 → 0.03741 | 0.8881 → 0.9046 |
| reversal | 0.6422 → 0.6256 | 0.02377 → 0.02284 | 1.658 → 1.633 | 0.08062 → 0.07968 | 0.04303 → 0.04278 | 6.964 → 6.665 | 0.2323 → 0.2031 | 14.18 → 13.96 | 2.438 → 1.999 | 0.1537 → 0.1344 | 6.073 → 6.103 |
| entry | 0.4208 → 0.4208 | 0.008676 → 0.008824 | 1.208 → 1.211 | 0.04429 → 0.04429 | 0.0461 → 0.04579 | 2.974 → 2.976 | 0.1084 → 0.1079 | 6.624 → 6.554 | 1.022 → 1.022 | 0.2001 → 0.1938 | 2.784 → 2.785 |
| exit | 0.4479 → 0.4472 | 0.01248 → 0.01249 | 1.293 → 1.295 | 0.0461 → 0.0461 | 0.04641 → 0.04628 | 2.608 → 2.617 | 0.07429 → 0.07396 | 5.624 → 5.607 | 0.6411 → 0.6411 | 0.08726 → 0.08566 | 7.9 → 7.975 |
| release | 0.6428 → 0.6396 | 0.03086 → 0.03018 | 1.926 → 1.919 | 0.07959 → 0.07907 | 0.04431 → 0.04427 | 4.316 → 4.185 | 0.218 → 0.2143 | 8.117 → 8.139 | 1.386 → 1.209 | 0.08414 → 0.08087 | 3.929 → 3.929 |
| kerb | 0.003151 → 0.004166 | 0.0001204 → 0.0001231 | 0.008819 → 0.009969 | 0 → 0 | 0.041 → 0.04024 | 0.2513 → 0.2772 | 0.01053 → 0.01297 | 0.8293 → 0.7432 | 0 → 0 | 3.696 → 1.74 | 0.185 → 0.1845 |

Taps and direction changes show lower peak yaw acceleration. Kerb travel speed drops while peak kerb yaw grows slightly. Camera peak speed change is slightly higher in six scenarios. The rig comparison does not establish a universal smoothness gain or measure perceived judder.
