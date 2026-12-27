# LIMITLINE Asset Status & Performance Architecture

To keep the initial download ultra-lightweight (~3.1 MB total bundled CC0 `.glb` assets, well under the 40 MB budget) with zero trademark or copyright ambiguity (full attribution in `public/assets/CREDITS.md`), LIMITLINE pairs a modular TypeScript 2026 open-wheel F1 chassis with GPU-instanced CC0 Quaternius props, shader-driven grass/foliage illusions, and a sculpted alpine mountain backdrop.

## Current Asset & Illusion Stack
| System | Implementation | License / Source |
| :--- | :--- | :--- |
| **Formula X1 · 2026 Chassis** | Multi-assembly sculpted 2026 FIA-style single-seater (`src/graphics/formulaPro/`) wrapped in `DetailedVehicleVisual` (`src/graphics/carConceptVisual.ts`) with carbon-weave PBR maps, Venturi tunnels & diffuser, Halo, driver helmet & HANS yoke, articulated wishbones/pushrods, LCD steering wheel, active DRS wings, rain/brake lights, and compound-colored slicks | ISC License — adapted from `bddicken/formula1` (team-free generic F1 spec) |
| **Grandstands, Pit Complex & Trackside** | Modular GPU-instanced straight & curve-hugging corner grandstands (tiers, crowd silhouettes, steel roof trusses, banners), illuminated 12-bay F1 Pit Complex & Paddock Club gallery, Race Control tower, TV camera towers, digital corner light panels, and fluttering banners (`src/track/trackSideArchitecture.ts`) | Procedural LIMITLINE original |
| **Stylized Grass Illusion** | Zero-geometry world-space meadow brush-stroke & breeze-wave shader on terrain (`src/track/valleyTerrain.ts`) paired with ~4,300 wind-swaying 3-plane crossed alpha-cutout grass & wildflower tufts batched into 2 GPU draw calls (`src/track/stylizedGrass.ts`) | Procedural LIMITLINE original |
| **Hillside Forests & Near-Track 3D Nature** | 1,250+ mid/distant hillside trees rendered via crossed painterly tree cards in 4 draw calls (`src/track/valleyFoliage.ts`), blended seamlessly with 22 GPU-instanced Quaternius GLBs (white birches, autumn oaks, pines, mossy rocks, wildflowers, lake lilypads & alpine chalets in `src/track/glbNatureLoader.ts`) | CC0 1.0 Public Domain — Quaternius (`public/assets/`) |
| **Alpine Valley Mountains & Skyline Illusion** | Painterly 2048×1024 zenith sky dome with prismatic light shafts, 3 concentric 360° 4096×512 painted alpine skyline rings, and 6 displaced ridged-multifractal Dolomite 3D mountain massifs (`src/graphics/skyAndBackdrop.ts`) | Procedural LIMITLINE original |
| **Powertrain Audio** | Multi-oscillator waveshaped Web Audio synthesizer (`src/audio/soundEngine.ts`) | Procedural LIMITLINE original |
