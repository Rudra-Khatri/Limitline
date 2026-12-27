# LIMITLINE — Motorsport Simulation

**LIMITLINE** is a browser-based 3D motorsport simulator built with TypeScript, Three.js (WebGL 2), Web Audio API, Gamepad API, and IndexedDB.

## Quick Start

### Prerequisites
- Node.js 20+ and npm

### Installation & Development
```bash
npm install
npm run dev
```
Open the local Vite URL printed in the terminal (default `http://localhost:5173`).

### Production Build & Verification
```bash
npm run typecheck
npm test
npm run build
npm run preview
```

## Track Editor

Open **Track Editor** from the showroom. Start from a blank map or one of the original starter layouts. **Draw road** adds spline points. Select a point to edit its elevation, banking, width and runoff, or make it the start/finish line. The direction arrows show which way the lap runs.

Select Red Bull Ring, Albert Park or Buddh and choose **Edit copy** to start from the built-in circuit. The copy reuses the venue terrain and scenery and saves as its own project.

Open **Pits** to add a lane or edit one on a venue copy. Drag the blue points in **Map**, or select one in **3D** and use the move handles. Drag either join along and across the main road, or enter its distance and offset from the road center. **Pick entry** and **Pick exit** place joins on the road in either view. **Add point** inserts a point where you click the pit lane. Set the lane width, speed limit, service box position, and garage style in the inspector. **Test pit stop** starts practice just before pit entry with a tyre change queued.

Open **Kerbs** to draw or select a section. Drag along a road edge in Map, or click the start and end in 3D. Use **Pick new position**, **Pick start**, or **Pick end** in either view. Set side, width, profile, paint and stripe length in the inspector. **Regenerate automatic kerbs** restores the course defaults.

Open **Grass** or press **B** to paint and erase in Map or 3D. Adjust radius, strength, blade height and density, or start from the **Mown verge** and **Meadow** brush presets. Turn off **Automatic coverage** for brush-only placement, or choose **Remove all grass** to start fresh. Each stroke can be undone. The brush respects roads, pit pavement, gravel and kerbs.

Use **Scenery** to place the built-in assets or import static GLB, glTF, OBJ, FBX, STL or PLY models. Drop files anywhere in the editor or use **Import models**. Select models together with any separate buffers, materials and textures. Search the library to find an asset by name. The mesh slider and target-triangle field change an instance’s detail. The inspector shows the resulting triangle count, which can exceed an aggressive target to preserve the mesh. Set detail to 100% to restore the source geometry. Project files and uploaded assets are saved in the current browser.

Use **Grid** for a fixed step or **Auto** to adapt the step as you zoom. **Road snap** can magnetize placement to the center or edges. Auto lets pit joins slide across the road surface, aligns moved road points with neighbours, and finds nearby edges or centerlines for scenery. Hold Shift to bypass snapping. In 3D, click a road point and drag an axis or plane handle, including the vertical handle to change elevation. **Frame selection** (F) zooms in on a point or object. **Move** (G), **Rotate** (E), and **Scale** (S) work on scenery in both views. Click a pit building to edit its pit facilities.

Switch to **3D** to inspect the layout and the same terrain used in practice. **Test drive** opens a solo dry practice session in the currently selected car. Pause and choose **Back to Track Editor** to continue editing. Custom tracks use the simulator’s generated road, runoff and barriers. Placed assets are scenery.

Open **Reference** to upload an overhead image or choose a circuit outline. **Pick two points** calibrates the layer from a known real distance. Adjust the image's center, rotation and opacity, then use **Trace in Map** to place road points over it. The reference stays with the project.

Open **Forest** and choose **Generate forest** to surround the circuit with dense woodland made of layered foliage images. Adjust the tree mix, density, depth and setback in the inspector. The editor fits generated trees around the road, pit lane and placed scenery. Use **Road** to set the full course width, and **Pits** to change lane width and choose the entry and exit treatment.

## Multiplayer

Multiplayer supports private races for 2–8 human drivers across all three circuits. The host selects weather and race distance, and each driver picks a GT3 car. The race uses a synchronized starting grid, live standings, and pit stops.

Standard rooms use the same rules for every driver. A host can explicitly choose **Allow owner boost** when creating an assisted room. The lobby shows the rule and marks a driver with an active boost. The server checks sector order, distance changes and finish crossings. It still relies on client car positions. Update the room server, room catalog and game client together.

On the host computer, run:

```bash
npm run build
npm run multiplayer
```

Open the address printed by the server. Have everyone open the same server address in a browser. On a home network, use the printed **LAN** address. Then select **Multiplayer**, create a room, and share its five-character code or use **Copy Invite**. The host starts the race when everyone has joined. Players connecting from a different network need an address that reaches the same server.

In the Windows package, **Host Multiplayer.bat** starts the server and requires Node.js 20 or later on the host computer. **Play Limitline.bat** opens the offline modes. Drivers who join through the host address only need a browser.

## Simulation and Game Modes
- **Vehicles (17 active)**: GT-R GT, Mercedes-AMG GT3, BMW M4 GT3 Evo, BMW Z4 GT3, Lexus RC F GT3, Audi R8 LMS Evo, Bentley Continental GT3, Corvette C8.R TF Sport, Ferrari 296 GT3, Ferrari 488 GT3, Ferrari 812 Superfast GT, Ford Mustang GT3 #77, Lamborghini Huracán GT3 EVO2, McLaren 720S GT3, Porsche 911 GT3 R (992), Porsche 911 GT3 RS, and Subaru BRZ GT300. Each has separate setup, livery, and lap records. [Vehicle model credits](public/assets/CREDITS.md#6-vehicle-models)
- **Circuits**: Race at **Red Bull Ring** (4.318 km), **Albert Park** (5.278 km), and **Buddh International Circuit** (5.125 km), built from mapped Grand Prix layouts, pit lanes, relief grids, and trackside scenery. [Circuit credits](public/assets/CREDITS.md#8-red-bull-ring-albert-park-and-buddh-international-circuit)
- **Physics Engine**: Fixed **300 Hz** (`dt = 1/300 s`) 6-DOF rigid-body dynamics independent of rendering FPS:
  - A combined-slip tyre model shares available grip between cornering, braking and drive. Load, tyre construction, temperature, wear, surface material and local standing water affect the result. Countersteering opens extra steering travel during a slide.
  - GT Free Practice offers stock rear-wheel drive, 40/60 all-wheel drive and front-wheel drive. The two experimental layouts keep their laps in the current session.
  - 4-wheel independent springs, asymmetric bump/rebound dampers, anti-roll bars, ride height, and bump-stop bottoming.
  - Speed-dependent aerodynamics with ride-height balance and slipstream/dirty-air effects.
  - 6-speed naturally aspirated & turbocharged GT3 powertrains, limited-slip differential, and fuel consumption.
- **Game Modes**: Free Practice, Time Trial with a personal-best ghost, online Multiplayer, and offline races with up to 20 drivers across ten fictional teams.
- **Race Weekend** runs FP1–FP3, knockout Q1–Q3, and a Grand Prix. **Driver Career** saves a seven-round calendar with driver and constructor points, aero development and an off-season team choice. Every car can run all seven venues.
- **Pit stops** use the HUD tyre selector and **Box** or **B**. Drive through the marked entrance, use the pit limiter, and stop on your team’s box marks. Wait for the green release light and stay on the pit side of the blend line until it ends. The crew serves pending time penalties before changing tyres. Keep two different dry compounds in the race strategy, including Medium or Hard, unless you run a wet-weather tyre.
- **Racing line** shows the next 180 m on the minimap using the track arrows’ speed colours. The guide uses the line through the corner, braking and elevation. The racing-line assist switches both views together.
- **2D Practice** starts automatically when WebGL2 is unavailable. This dry solo mode uses the same car physics, controls, track contacts and racing guide. WebGL2 is required for the showroom and full race modes.
- **Race controls** model pit speed limits and offline track-limits warnings and penalties. Qualifying and Time Trial retain lap invalidation. The pit radio uses archived Formula 1 recordings. Race-control notices appear in the HUD. [2024 Spa event notes](https://www.fia.com/sites/default/files/decision-document/2024%20Belgian%20Grand%20Prix%20-%20Event%20Notes%20-%20Circuit%20Map%2C%20Pit%20Lane%20Drawing%20and%20Red%20Zones%20V2.pdf)
- **Car Workshop** in the showroom has Performance, Livery, and Tyres & Rims. Orbit the 3D car by dragging with a mouse or finger. Scroll, pinch, or use the zoom buttons to inspect the build. Preview paint, side decals, tyre and rim designs, and rim finishes. GT parts are cosmetic and saved per car on the current device. Other multiplayer clients use the stock model appearance. [Part model credits](public/assets/CREDITS.md#garage-parts)
- **GT race trim** uses model-specific engine curves, gearing and aero adjustments informed by manufacturer specifications and published Balance of Performance data. The Workshop shows Limitline figures measured on a flat, dry surface with the default setup, automatic shifts and launch assist. Run `npm run benchmark:cars` after changing the physics. [Porsche technical data](https://racing.porsche.com/en-US/cars/911-gt3-r-992) · [BMW technical data](https://www.press.bmwgroup.com/usa/article/detail/T0442653EN_US/presentation-of-the-bmw-m4-gt3-evo-at-the-nuerburgring%3A-bmw-m-motorsport-makes-the-successful-model-even-better) · [IMSA technical bulletin](https://www.imsa.com/wp-content/uploads/sites/32/2024/07/03/TB-IWSC-24-55-CTMP-Event-BoP-07032024.pdf)
- **Engineering, Telemetry & Audio**: Interactive Garage Setup Editor, 20 Hz Telemetry Analyzer (with PB overlay & CSV/JSON export), Live Developer Physics Telemetry (`[T]`), layered engine recordings with RPM- and throttle-driven mixing, and Hardware Benchmark (`Settings -> Graphics`).

## Driving cameras

GT3 cars start in Chase Cam. Driving views start at 42° vertical FOV (with stock Chase and Cockpit calibration) and widen smoothly with speed. In chase view the camera turns with the chassis and swings slightly outwards as the car rotates. The camera leans forward under braking, moves outwards in corners and looks into the turn while keeping the horizon level.

Use **Settings → Graphics → Camera** to adjust the field of view or camera motion. Set **Camera motion** to zero to disable the acceleration, steering, gearshift and impact effects. The chase camera still follows the car smoothly. The camera editor saves individual view offsets per car.

## Controls
- `W / S` or `Up / Space`: Throttle / Brake
- Auto gears: hold the brake briefly after stopping to reverse. Use throttle to stop reversing and select first gear.
- Manual gears: at a stop, tap `Q` from first to neutral, then `Q` again for reverse. Use throttle to reverse. Tap `E` twice at a stop to return to first.
- `A / D`: Progressive speed-sensitive steering (or gamepad / optional mouse steering). Steering sensitivity defaults to 1.2×.
- `Q / E`: Shift Down / Shift Up (when Manual Gearbox enabled)
- `P`: Pit Limiter
- `C` cycles cameras: `Chase Cam`, `TV Trackside`, `Free Orbit`, `Cockpit`, `T-Cam`, and `Nose Cam`.
- `Arrow Left / Right / Down`: Look Left / Right / Back
- `H`: Toggle HUD · `T`: Toggle Live Developer Physics Telemetry · `Backspace`: Reset to Track · `Esc`: Pause

Standard Xbox and PlayStation controller mappings are listed in **Settings → Controls & Input**. Button Prompts can follow the last input used or stay on keyboard or controller labels.
