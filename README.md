<div align="center">

<img src="docs/ads/hero-banner.jpg" alt="LIMITLINE — Zero Install. 300 Hz. Pure GT3." width="100%" />

<br />

# LIMITLINE

### *No download. No launcher. Pure 300 Hz GT3 motorsport straight in your browser.*

<p>
  <a href="https://discordian9639--limitline.ap-south.modal.run/">
    <img src="https://img.shields.io/badge/PLAY_LIVE-LAUNCH_NOW-d62838?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Play Live" />
  </a>
  <img src="https://img.shields.io/badge/PHYSICS-300_Hz_6--DOF-0b1019?style=for-the-badge&labelColor=182230&color=7ef2c8" alt="300 Hz 6-DOF Physics" />
  <img src="https://img.shields.io/badge/GRID-17_GT3_CARS-0b1019?style=for-the-badge&labelColor=182230&color=ffba52" alt="17 GT3 Cars" />
  <img src="https://img.shields.io/badge/CIRCUITS-30_MAPPED_GPs-0b1019?style=for-the-badge&labelColor=182230&color=83d8ff" alt="30 Mapped Circuits" />
  <img src="https://img.shields.io/badge/MULTIPLAYER-2--8_DRIVERS-0b1019?style=for-the-badge&labelColor=182230&color=d62838" alt="2-8 Player Multiplayer" />
</p>

<p>
  <img src="https://img.shields.io/badge/TypeScript-5.6-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Three.js-WebGL2-000000?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js WebGL2" />
  <img src="https://img.shields.io/badge/Vite-5.4-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Web_Audio_API-Layered_GT3-222?style=flat-square" alt="Web Audio API" />
  <img src="https://img.shields.io/badge/Gamepad_API-Xbox_%2F_PS-222?style=flat-square" alt="Gamepad API" />
  <img src="https://img.shields.io/badge/Tests-546_Passing-1ea672?style=flat-square" alt="Tests Passing" />
</p>

<p>
  <a href="#-physics-built-like-a-real-sim">Physics</a> ·
  <a href="#-the-grid-17-gt3-cars--30-circuits">Cars & Circuits</a> ·
  <a href="#-5-pro-gt3-cameras">Cameras</a> ·
  <a href="#-race-anywhere-multiplayer-editor--telemetry">Modes & Tools</a> ·
  <a href="#-quick-start">Quick Start</a> ·
  <a href="#-controls">Controls</a>
</p>

</div>

---

<p align="center">
  <em><strong>LIMITLINE</strong> packs fixed-timestep 300 Hz rigid-body vehicle dynamics, 17 GT3 race cars, 30 mapped Grand Prix circuits, live pit stops, weather, online multiplayer, a full 3D Track Editor, and 20 Hz telemetry analysis into a single zero-install web app. Built with TypeScript, Three.js (WebGL2), Web Audio API, Gamepad API, and IndexedDB.</em>
</p>

<table>
  <tr>
    <td align="center" width="25%"><h3><code>300 Hz</code></h3><sub>Fixed-step 6-DOF solver</sub></td>
    <td align="center" width="25%"><h3><code>17</code></h3><sub>Balanced GT3 machines</sub></td>
    <td align="center" width="25%"><h3><code>30</code></h3><sub>Mapped GP circuits</sub></td>
    <td align="center" width="25%"><h3><code>2–8</code></h3><sub>Online human racers</sub></td>
  </tr>
</table>

---

## 🔥 Physics Built Like a Real Sim

<img src="docs/ads/ad-physics.jpg" alt="300 Hz Rigid-Body Physics — Combined-Slip Tyres, 6-DOF Suspension, Active Aero" width="100%" />

> **Every corner is solved 300 times per second** (`dt = 1/300 s`) — completely decoupled from your display refresh rate.

| System | Under the Hood |
| :--- | :--- |
| **Combined-Slip Tyres** | Shares total grip between braking, drive, and cornering. Accounts for vertical load, tyre construction, surface/core temperature, wear, road surface material, and local standing water. Countersteering unlocks extra steering travel mid-slide. |
| **4-Corner Suspension** | Independent springs, asymmetric bump/rebound dampers, anti-roll bars, tunable ride height, and bump-stop bottoming physics with live kerb impulse modeling. |
| **Aero & Slipstream** | Speed-dependent downforce and drag with ride-height balance shifting and real dirty-air / slipstream drafting behind rivals. |
| **GT3 Powertrains** | Model-specific 6-speed naturally aspirated & turbocharged torque curves, limited-slip differentials, fuel burn, and BoP-calibrated race trim. Free Practice also lets you experiment with stock **RWD**, **40/60 AWD**, and **FWD**. |
| **Race Craft & Damage** | Pit speed limiters, blend-line enforcement, track-limits warnings & penalties, timed tyre-change pit stops (pending penalties served first!), mandatory compound rules, and bodywork/wing/floor/suspension damage. |
| **Layered Acoustics** | Real-time RPM- and throttle-driven Web Audio mixing of layered engine recordings, brake/tyre scrub, kerb hits, and archived pit radio calls. |

---

## 🏁 The Grid: 17 GT3 Cars · 30 Circuits

<img src="docs/ads/ad-grid.jpg" alt="17 GT3 Cars · 30 Circuits — Spa, Monaco, Suzuka, Silverstone, Monza, Spielberg" width="100%" />

Every car carries its own physics spec, BoP-informed torque curve, setup baseline, custom livery, rim/tyre Workshop config, and per-track lap records.

<details>
<summary><strong>🏎️ View all 17 active GT3 cars</strong></summary>

<br />

| Car | Engine |
| :--- | :--- |
| **GT-R GT** | 3.8 L twin-turbo V6 |
| **Mercedes-AMG GT3** | 6.2 L naturally aspirated V8 |
| **BMW M4 GT3 Evo** | 3.0 L twin-turbo inline-six |
| **BMW Z4 GT3** | 4.4 L naturally aspirated V8 |
| **Audi R8 LMS Evo** | 5.2 L naturally aspirated V10 |
| **Lexus RC F GT3** | 5.4 L naturally aspirated V8 |
| **Bentley Continental GT3** | 4.0 L twin-turbo V8 |
| **Corvette C8.R TF Sport** | 5.5 L naturally aspirated V8 |
| **Ferrari 296 GT3** | 3.0 L twin-turbo V6 |
| **Ferrari 488 GT3** | 3.9 L twin-turbo V8 |
| **Ferrari 812 Superfast GT** | 6.5 L naturally aspirated V12 |
| **Ford Mustang GT3 #77** | 5.4 L naturally aspirated V8 |
| **Lamborghini Huracán GT3 EVO2** | 5.2 L naturally aspirated V10 |
| **McLaren 720S GT3** | 4.0 L twin-turbo V8 |
| **Porsche 911 GT3 R (992)** | 4.2 L naturally aspirated flat-six |
| **Porsche 911 GT3 RS** | 4.0 L naturally aspirated flat-six |
| **Subaru BRZ GT300** | 2.0 L turbo flat-four |

*Model attributions: [public/assets/CREDITS.md](public/assets/CREDITS.md#6-vehicle-models)*

</details>

<details>
<summary><strong>🗺️ View all 30 mapped Grand Prix circuits</strong></summary>

<br />

| Circuit | Country | Length | Circuit | Country | Length |
| :--- | :--- | :---: | :--- | :--- | :---: |
| **Red Bull Ring** | Austria | `4.318 km` | **Shanghai** | China | `5.451 km` |
| **Albert Park** | Australia | `5.278 km` | **Baku** | Azerbaijan | `6.003 km` |
| **Buddh International** | India | `5.125 km` | **Las Vegas** | United States | `6.201 km` |
| **Monaco** | Monaco | `3.337 km` | **Miami** | United States | `5.412 km` |
| **Suzuka** | Japan | `5.807 km` | **Gilles-Villeneuve** | Canada | `4.361 km` |
| **COTA** | United States | `5.513 km` | **Mexico City** | Mexico | `4.304 km` |
| **Silverstone** | United Kingdom | `5.891 km` | **Interlagos** | Brazil | `4.309 km` |
| **Bahrain** | Bahrain | `5.412 km` | **Zandvoort** | Netherlands | `4.259 km` |
| **Spa-Francorchamps** | Belgium | `7.004 km` | **Hungaroring** | Hungary | `4.381 km` |
| **Monza** | Italy | `5.793 km` | **Barcelona** | Spain | `4.657 km` |
| **Imola** | Italy | `4.909 km` | **Portimão** | Portugal | `4.653 km` |
| **Marina Bay** | Singapore | `4.940 km` | **Istanbul Park** | Türkiye | `5.338 km` |
| **Yas Marina** | UAE | `5.281 km` | **Sepang** | Malaysia | `5.543 km` |
| **Jeddah** | Saudi Arabia | `6.174 km` | **Hockenheimring** | Germany | `4.574 km` |
| **Lusail** | Qatar | `5.419 km` | **Nürburgring GP** | Germany | `5.148 km` |

*Built from mapped GP layouts, pit lanes, elevation relief grids, braking markers, and tailored barrier systems. Credits: [public/assets/CREDITS.md](public/assets/CREDITS.md#8-red-bull-ring-albert-park-and-buddh-international-circuit)*

</details>

---

## 🎥 5 Pro GT3 Cameras

<img src="docs/ads/ad-cameras.jpg" alt="5 Pro GT3 Cameras — Chase Near, Chase Far, Hood, Cockpit, Bumper" width="100%" />

Press **`C`** (or tap the camera button) to cycle cleanly through five sim-calibrated GT3 presets. All chase offsets are measured from the car's center of mass; heights are above the road datum.

| # | Preset | Mount & LookAt | Vertical FOV | Feel |
| :-: | :--- | :--- | :---: | :--- |
| **1** | **Chase Near** *(Default)* | `6.0 m` behind · `2.05 m` high · target `18 m` ahead, `1.15 m` high | `48°` *(+4° speed)* | GT7 / Forza GT3 standard — planted yaw follow, rear bumper clears bottom HUD at 0 & 250 km/h |
| **2** | **Chase Far** | `7.2 m` behind · `2.55 m` high · target `20 m` ahead, `1.10 m` high | `50°` *(+3° speed)* | ACC endurance awareness — panoramic view of kerbs and wheel-to-wheel battles |
| **3** | **Hood** | `0.35 m` forward · `1.20 m` high (base of windshield) | `45°` | Rigidly locked, zero spring lag, horizon-locked roll |
| **4** | **Cockpit** | Driver eye inside cabin (per-car steering-wheel anchor) | `42°` | 1:1 depth perception, horizon-locked roll, subtle G-force head sway only |
| **5** | **Bumper** | `2.20 m` forward *(auto-cleared for longer noses)* · `0.58 m` high | `50°` | Pure speed splitter view, rigid pitch, horizon-locked roll |

Customize per-car seat/mount offsets anytime in the **Camera Editor**, or dial back motion via **Settings → Graphics → Camera motion**.

---

## 🌐 Race Anywhere: Multiplayer, Editor & Telemetry

<img src="docs/ads/ad-multiplayer.jpg" alt="Race Anywhere — 2-8 Online Multiplayer, Track Editor, 20 Hz Telemetry" width="100%" />

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🏆 Game Modes</h3>
      <ul>
        <li><strong>Online Multiplayer (2–8 players)</strong> — private rooms with 5-char invite codes, live standings, weather selection, synchronized grids & pit stops. Standard rooms enforce equal rules; hosts may opt into <em>Allow owner boost</em>.</li>
        <li><strong>Race Weekend</strong> — full FP1–FP3, knockout Q1–Q3, and Grand Prix.</li>
        <li><strong>Driver Career</strong> — 7-round calendar with driver/constructor points, aero development, and off-season team choice.</li>
        <li><strong>Offline Grid Races</strong> — up to 20 cars across 10 fictional teams.</li>
        <li><strong>Time Trial</strong> — chase your personal-best ghost with live deltas.</li>
        <li><strong>2D Practice Fallback</strong> — launches automatically without WebGL2 using the same car physics and racing guide.</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🛠️ Built-In Pro Tools</h3>
      <ul>
        <li><strong>3D Track Editor</strong> — draw splines, sculpt elevation/banking, edit pit lanes & garages, paint kerbs & grass, snap to grid/road, trace overhead reference images, and import <code>GLB / glTF / OBJ / FBX / STL / PLY</code> models with live triangle decimation.</li>
        <li><strong>Car Workshop</strong> — orbit in 3D to preview paint, side decals, tyre/rim designs, and finishes saved per car on-device.</li>
        <li><strong>Garage Setup Editor</strong> — tune wings, ride height, springs, dampers, ARBs, camber, toe, pressures, brake bias, diff lock, final drive & fuel.</li>
        <li><strong>20 Hz Telemetry Analyzer</strong> — inspect traces with PB overlays, CSV/JSON export, and live developer overlay (<code>T</code>).</li>
        <li><strong>Hardware Benchmark</strong> — run a circuit sweep in <em>Settings → Graphics</em> to auto-pick Low, Medium, or High.</li>
      </ul>
    </td>
  </tr>
</table>

---

## 📸 In-Engine Captures

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/previews/spielberg-turn-one.jpg" alt="Red Bull Ring Turn 1 in Limitline" width="100%" /><br />
      <sub><strong>Red Bull Ring</strong> — Daytime Turn 1 climb</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/previews/spielberg-night.jpg" alt="Red Bull Ring night racing in Limitline" width="100%" /><br />
      <sub><strong>Red Bull Ring</strong> — Floodlit night pit wall</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/previews/melbourne-night.jpg" alt="Albert Park night racing in Limitline" width="100%" /><br />
      <sub><strong>Albert Park</strong> — Melbourne under the lights</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/previews/buddh-night.jpg" alt="Buddh International Circuit night racing in Limitline" width="100%" /><br />
      <sub><strong>Buddh International</strong> — Night session</sub>
    </td>
  </tr>
</table>

<sub>*Captures from earlier rendering milestones prior to the clean-horizon foliage pass.*</sub>

---

## ⚡ Quick Start

**Option 1 — Play instantly in your browser (zero setup):**
> **[https://discordian9639--limitline.ap-south.modal.run/](https://discordian9639--limitline.ap-south.modal.run/)**

**Option 2 — Run locally (Node.js 20+ required):**
```bash
git clone https://github.com/Rudra-Khatri/Limitline.git
cd Limitline
npm install
npm run dev
```
Open the Vite URL printed in your terminal (default `http://localhost:5173`).

### Host Private Multiplayer
```bash
npm run build
npm run multiplayer
```
Share the printed server/LAN URL and five-character room code (or hit **Copy Invite**). Drivers joining need only a modern browser.

### Verification & Scripts
```bash
npm run typecheck          # TypeScript check
npm test                   # Vitest suite (54 test files, 546 tests)
npm run build              # Production bundle -> dist/
npm run preview            # Preview production build
npm run benchmark:cars     # Measure flat/dry GT3 car benchmarks
npm run benchmark:steering # GT steering response benchmark
npm run benchmark:motion   # GT camera/motion benchmark
```

---

## 🎮 Controls

| Action | Key |
| :--- | :--- |
| Throttle / Brake (Reverse) | `W` / `S` or `↑` / `Space` |
| Progressive Speed-Sensitive Steer | `A` / `D` *(or Gamepad / optional Mouse Steer)* |
| Shift Down / Up *(Manual Gearbox)* | `Q` / `E` |
| Cycle 5 GT3 Cameras | `C` |
| Look Left / Right / Back | `←` / `→` / `↓` |
| Pit Limiter | `P` |
| Request Pit Stop (*Box*) | `B` |
| Toggle HUD | `H` |
| Live Physics Telemetry | `T` |
| Reset to Track | `Backspace` |
| Pause | `Esc` |

> **Gearbox tips:** With **Auto gears**, hold brake briefly after stopping to shift into Reverse (tap throttle to return to 1st). With **Manual gears**, tap `Q` twice at a stop for Neutral → Reverse and `E` twice to return to 1st. Full Xbox and PlayStation controller bindings live in **Settings → Controls & Input**.

---

## 📚 Documentation & Credits

- **3D Models, Audio & Circuit Credits**: [public/assets/CREDITS.md](public/assets/CREDITS.md)
- **Engineering Docs**: [Physics Architecture](docs/PHYSICS_ARCHITECTURE.md) · [GT Contact](docs/GT_CONTACT.md) · [GT Motion](docs/GT_MOTION.md) · [GT Steering](docs/GT_STEERING.md) · [Rendering Stability Plan](docs/RENDERING_STABILITY_PLAN.md) · [WebGL Audit](docs/webgl-audit.md) · [Roadmap](ROADMAP.md)
- **Technical References**: [Porsche 911 GT3 R (992)](https://racing.porsche.com/en-US/cars/911-gt3-r-992) · [BMW M4 GT3 EVO](https://www.press.bmwgroup.com/usa/article/detail/T0442653EN_US/presentation-of-the-bmw-m4-gt3-evo-at-the-nuerburgring%3A-bmw-m-motorsport-makes-the-successful-model-even-better) · [IMSA BoP Bulletin](https://www.imsa.com/wp-content/uploads/sites/32/2024/07/03/TB-IWSC-24-55-CTMP-Event-BoP-07032024.pdf) · [2024 Spa Event Notes](https://www.fia.com/sites/default/files/decision-document/2024%20Belgian%20Grand%20Prix%20-%20Event%20Notes%20-%20Circuit%20Map%2C%20Pit%20Lane%20Drawing%20and%20Red%20Zones%20V2.pdf)

<div align="center">
  <sub>Built for pure grip, clean apexes, and zero-friction browser racing.</sub>
</div>
