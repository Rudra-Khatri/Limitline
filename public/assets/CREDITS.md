# Asset & Geometry Credits

## 1. Archived Nature & Village Architecture (`public/assets/nature/`, `public/assets/buildings/`)
- **Creator:** Quaternius (`https://quaternius.com`)
- **Pack:** Ultimate Nature Pack & Buildings Pack 2 (via `trebeljahr/quaternius-showcase`)
- **License:** CC0 1.0 Universal (Public Domain) — free for personal and commercial use without restriction.

## 2. Previous Alpine Moraine Texture (`public/assets/terrain/alpine-moraine.webp`)

Generated with the built-in ImageGen tool. Originally used for exposed ground and circuit runoff.

> Use case: photorealistic-natural. Asset type: seamless 1:1 PBR albedo / base-color texture for the bare roadside terrain in a 3D racing sim. Generate one full-bleed orthographic surface scan of about 5 meters square of natural weathered alpine moraine: matte warm-gray and beige compacted mineral soil with muted slate-gray embedded gravel, occasional small flat limestone fragments, fine natural erosion and subtle natural variation. Low contrast and soft medium-scale texture; fine gravel should merge into a quiet even base from a distance. Diffuse overcast lighting, even exposure across the entire square, color-only photographic material scan. The texture must wrap seamlessly in both directions, with no compositional center, large dark patches, distinct repeated arrangements, or directional lighting. No grass, vegetation, moss, leaves, wood, asphalt, snow, road markings, shadows, objects, text, borders, or perspective.

## 3. Previous Dolomite Cliff Texture (`public/assets/terrain/dolomite-cliff.webp`)

Generated with the built-in ImageGen tool. Originally projected onto exposed 3D cliff faces.

> Use case: photorealistic-natural. Asset type: seamless square PBR albedo texture for distant 3D alpine rock faces in a motorsport game. Orthographic, full-frame material scan representing a 65-meter square of exposed pale slate-gray and warm gray dolomitic limestone. Show real-looking weathered sedimentary strata, uneven broken beds, intermittent pale limestone bands, darker blue-gray erosion gullies, broad mineral discoloration and fractured blocks of varied scales. Soft neutral overcast exposure with surface detail, no baked cast shadows or highlights. Reduce high-frequency noise and avoid any simple stripes or geometric checkerboard. Color-only surface, edge-to-edge seamless in both axes, no sky, horizon, objects, moss, lichens, plants, dirt paths, people, snow, text, watermark, or perspective.


## 4. Valdoro Terrain Materials

- [Ground 02](https://freestylized.com/material/ground_02/) by FreeStylized supplies the soil detail.
- [Grass 07](https://freestylized.com/material/grass_07/) by FreeStylized supplies the meadow and verge detail.
- [Grass 08](https://freestylized.com/material/grass_08/) by FreeStylized supplies the mossy ground detail.
- [Cliff Rocks 05](https://freestylized.com/material/cliff_rocks_05/) by FreeStylized. The color map was graded and repurposed for the circuit’s projected cliff material, and exported as `terrain/freestylized-cliff-rocks-05.webp`.

The three ground materials were converted to luminance, balanced, and packed into the red, green, and blue channels of the 256 × 256 lossless `terrain/freestylized-ground-cover.webp`. The cliff map uses the 512 × 512 color-graded WebP. [FreeStylized license terms](https://freestylized.com/disclaimer/).


## 5. Valdoro Grass and Woodland References

Valdoro's blade and tussock meshes are original procedural geometry. Grass and archived woodland style references on Sketchfab were [Anime Stylized Grass Summer](https://sketchfab.com/3d-models/anime-stylized-grass-summer-c8682861f8bb4b19bded54fcb24ee635), [Stylized Grass](https://sketchfab.com/3d-models/stylized-grass-6c7086bfe8fd4119a9b90eabf488a868), [Stylized Ghibli Trees Bush & Grass Collection](https://sketchfab.com/3d-models/stylized-ghibli-trees-bush-grass-collection-d5f919b64334437c90fbe47eb263a1ec), and [Stylized Fantasy Oak Trees and Bush Pack](https://sketchfab.com/3d-models/stylized-fantasy-oak-trees-and-bush-pack-d62f023255ee452281cb50a9627b2c37).


## 6. Vehicle Models

- **GT-R GT** uses [2011 Nissan GT-R GT1 Sumo Power GT 21](https://sketchfab.com/3d-models/2011-nissan-gt-r-gt1-sumo-power-gt-21-716989511228413d92d30301da144f24) by [Ddiaz Design](https://sketchfab.com/ddiaz-design), licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The same license applies to the adapted GT-R model.

Limitline adapts the GLBs at runtime with vehicle alignment, wheel and steering animation, customizable paint, and lower-detail race meshes.

The following user-supplied downloads retain their embedded Sketchfab credits and license terms. Limitline adapted them with geometry compression, wheel pivots, and lower-detail opponent meshes. NonCommercial and ShareAlike terms remain attached to the corresponding model adaptations.

- **Mercedes-AMG GT3** by [Ddiaz Design](https://sketchfab.com/3d-models/2020-mercedes-benz-amg-gt3-758daf8084624e8faefa509e845607bd), listed as [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The listing credits CSR2 and ZD 3D Modelling and Design.
- **BMW M4 GT3 Evo** by [Ddiaz Design](https://sketchfab.com/3d-models/2025-bmw-m4-gt3-evo-g82-113f83dd87064697a5ec2511d280b9d5), listed as [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The listing credits Need for Speed Mobile and Vertex Warehouse.
- **Lamborghini Huracán GT3 EVO2** by [VTX](https://sketchfab.com/3d-models/lamborghini-huracan-gt3-dc0b6a339a244a0cbed1e201975695f0), listed as [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
- **McLaren 720S GT3** by [toddeppe](https://sketchfab.com/3d-models/mclaren-gt3-de76e210eb574320997ba4b35e69e16e), based on a Ddiaz Design model and listed as [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Porsche 911 GT3 R (992)** by [vecarz](https://sketchfab.com/3d-models/porsche-992-gt3-r-wwwvecarzcom-e9ca2851f3e140dc85c3d50e6f746211), with credit to MattDoesBlender, listed as [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
- **Porsche 911 GT3 RS** by [Black Snow](https://sketchfab.com/3d-models/porsche-gt3-rs-e738eae819c34d19a31dd066c45e0f3d), listed as [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

- **BMW Z4 GT3** by [Dave Love SketchFab](https://sketchfab.com/3d-models/2011-bmw-z4-gt3-crowne-plaza-b0bd4892203c4a159fa8813ab0b46806), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Lexus RC F GT3** by [Dave Love SketchFab](https://sketchfab.com/3d-models/2018-lexus-rc-f-gt3-fabc1118765741c895f0ef50478706c8), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Audi R8 LMS Evo** by [Dave Love SketchFab](https://sketchfab.com/3d-models/2020-audi-r8-lms-evo-2fc189e4e2594af89d7f8d5e1c290513), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Bentley Continental GT3** by [vecarz](https://sketchfab.com/3d-models/bentley-continental-gt3-2020-vuckyz-vecarz-307f699c20344fa594a758527bb7979c), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Corvette C8.R TF Sport** by [toddeppe](https://sketchfab.com/3d-models/corvette-c8r-gt3-tf-sport-4f351ff764c74a398e15b648c3b7928c), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Ferrari 296 GT3** by [vecarz](https://sketchfab.com/3d-models/ferrari-296-gt3-wwwvecarzcom-a463226115184535928ec75660c6571f), licensed under [CC BY NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).
- **Ferrari 488 GT3** by [VTX](https://sketchfab.com/3d-models/ferrari-488-gt3-89519ac7ff4843a1a4dcdf057ccac9df), licensed under [CC BY NC SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
- **Ferrari 812 Superfast GT** by [toddeppe](https://sketchfab.com/3d-models/ferrari-812-super-fast-gt3-8fce17080c2142b5910c09d7e180bd1e), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Ford Mustang GT3 #77** by [toddeppe](https://sketchfab.com/3d-models/mustang-gt3-77-00d3930b7f384859bef0ec32eacd74fe), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Subaru BRZ GT300** by [vecarz](https://sketchfab.com/3d-models/subaru-brz-gt3-300-2021-wwwvecarzcom-2036561eb728405c803b2c57303b961d), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## 7. Valdoro Sky and Skylight

[Kloofendal 38d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_38d_partly_cloudy_puresky) by Greg Zaal and Jarod Guest, via Poly Haven, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
The panorama was exposure-graded, rotated to align the sun with the scene lighting, and exported as an upper-hemisphere WebP and a smaller HDR map for skylight and reflections.

## 8. Red Bull Ring, Albert Park, and Buddh International Circuit

- The paddock buildings, temporary hospitality, marshal posts, footbridge and spectators are original Limitline geometry. Their styles and roles draw from the [Red Bull Ring site plan](https://api.fia.com/sites/default/files/spg2024_0060_f1_mediakit_2024_eng_a4_300dpi_240625_view_tisc_0.pdf#page=7), [Australian Grand Prix visitor map](https://www.grandprix.com.au/uploads/images/Visitor-Map_A3_2-1.pdf), and [Tilke’s Buddh project portfolio](https://tilke.de/wp-content/uploads/2024/12/2024-Portfolio.pdf#page=37). Facility placement is approximate.

- Grand Prix and pit routes, lake shoreline, woodland areas and mapped grandstand footprints use [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via OpenStreetMap and [OpenTrackData 0.1.0](https://github.com/chendo/opentrackdata/releases/tag/v0.1.0). The derived map database in [circuits/layouts.json](circuits/layouts.json), the woodland positions and the relief grids are available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The modern Albert Park main centreline also incorporates [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits), under the [MIT license](circuits/albert-park-source-license.md).
- Elevation comes from [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), including [USGS/NASA SRTM-derived elevation sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). Coordinates were projected to local metres, smoothed and aligned to the timing line. Relief was resampled and graded around the driving surfaces, with Spielberg scaled to the [venue’s documented elevation range](https://www.redbullring.com/en/events-tickets/formula-1/formula-1-circuit/). Ground textures represent mapped land cover. Road widths, kerbs, barriers, pit works and some venue structures are authored approximations.
- Approximate sectors reference the [2024 Austrian GP circuit map](https://www.fia.com/sites/default/files/decision-document/2024%20Austrian%20Grand%20Prix%20-%20Event%20Notes%20-%20Circuit%20Map%2C%20Pit%20Lane%20Drawing%20and%20Red%20Zones.pdf), [2024 Australian GP circuit map](https://www.fia.com/sites/default/files/decision-document/2024%20Melbourne%20Event%20-%20Circuit%20Map%20-%20Melbourne%202024.pdf) and [2013 Indian GP preview](https://www.fia.com/news/2013-indian-grand-prix-preview).
- Each relief file contains a 461 × 461 row-major array of little-endian signed 16-bit elevations in 0.025 m units, followed by two equally sized byte arrays for land-cover blend and grass tone. The grid starts at the minimum x/z bounds in the layout file and advances 12 m per sample. Woodland files contain little-endian float32 records of x, y, z, tree height and atlas index.

## Pit audio

- **Box call** — Peter Bonnington on Lewis Hamilton’s radio, 2019 German Grand Prix. Trimmed from the [Formula 1 timing recording](https://livetiming.formula1.com/static/2019/2019-07-28_German_Grand_Prix/2019-07-28_Race/TeamRadio/LEWHAM01_44_20190728_142404.mp3).
- **Pit limiter** — Nico Hülkenberg’s team radio, 2023 Miami Grand Prix. Trimmed from the [Formula 1 timing recording](https://livetiming.formula1.com/static/2023/2023-05-07_Miami_Grand_Prix/2023-05-07_Race/TeamRadio/NICHUL01_27_20230507_202946.mp3).
- **Pit exit** — Carlos Sainz’s team radio, 2023 Miami Grand Prix. Trimmed from the [Formula 1 timing recording](https://livetiming.formula1.com/static/2023/2023-05-07_Miami_Grand_Prix/2023-05-07_Race/TeamRadio/CARSAI01_55_20230507_194521.mp3).
- **Wheel gun** — [Air Tool SFX](https://freesound.org/people/MamickaBeeGames/sounds/801592/) by MamickaBeeGames, CC0.
- **Jack clack** — [Turnstile_RX.wav](https://freesound.org/people/strikingtwice/sounds/260208/) by strikingtwice, CC0.

## Engine recordings

The engine files are mono banks of short RPM loops. Limitline selected excerpts, trimmed and looped them, adjusted levels and resampled them for playback under acceleration and lift-off. Some banks use related production cars or a shared engine family. See the source links for the exact vehicles and recordings.

- **GT-R GT** uses the [Nissan GT-R R35 with Fi Exhaust recording](https://commons.wikimedia.org/wiki/File:Nissan_GT-R_with_Fi_Exhaust_-_engine_and_exhaust_sound_(YouTube_FC-YlgfD7sc).opus) by FiExhaust. [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- **Mercedes-AMG GT3** uses the [Mercedes-Benz C63 with iPE exhaust recording](https://commons.wikimedia.org/wiki/File:Mercedes-Benz_C63_with_iPE_exhaust_-_engine_and_exhaust_sound_(YouTube_Y94HruXpYRY).opus) by Luxury Cars Videos. [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- **BMW M4 GT3 Evo** uses the [BMW M4 Competition recording](https://commons.wikimedia.org/wiki/File:BMW_M4_Competition_-_engine_and_exhaust_sound_(YouTube_cURoZmhp53c).opus) by LA VLOGS. [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- **McLaren 720S GT3** uses excerpts from the McLaren 720S, 765LT and 600LT recorded by Supercars67, Hungarian Supercar Spotters and FiExhaust. [Original credits and links](https://github.com/justinagaudelli-eng/supercar-engine-sound/blob/main/public/samples/CREDITS.md#765lt). [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- **Lamborghini Huracán GT3 EVO2** uses Huracán Performante excerpts recorded by NewsTechCars and FiExhaust. [Original credits and links](https://github.com/justinagaudelli-eng/supercar-engine-sound/blob/main/public/samples/CREDITS.md#sto). [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- **Porsche 911 GT3 RS and GT3 R (992)** use separate banks and mixes of GT3 RS excerpts recorded by Supercars67, NEW CARS 2015 Official and Automotion Media. [Original credits and links](https://github.com/justinagaudelli-eng/supercar-engine-sound/blob/main/public/samples/CREDITS.md#gt3rs). [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

## Garage parts

- [Alloy Wheel Rim](https://mint.gg/free-3d-models/alloy-wheel-rim) and [Car Wheel and Tire](https://mint.gg/free-3d-models/car-wheel-and-tire) from the Mint free 3D model library. Both are [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Limitline resized their textures and fits the geometry to its vehicle rigs.
- The rest of the accessory wheels are generated by Limitline.

## 9. Additional Grand Prix venues

[Track map comparison](../circuits.html) · [Derived road and pit coordinates](circuits/districts.json)

The 27 additional driving routes use Tomislav Bacinger's [Formula 1 circuits](https://github.com/bacinger/f1-circuits) under the [MIT licence](circuits/albert-park-source-license.md). A local east/south projection, smoothed bends, lap-distance scaling and timing line adjustments convert each geographic route into game coordinates. Monaco, Silverstone and several other tracks have a shifted start, and Marina Bay's point sequence is reversed to follow race traffic. Pit paths, corner speed profiles, timing, race aids, kerbs, widths, garage positions and scenery are approximations. They are not survey or homologation data.

Land cover, water, roads, woodland and simplified building footprints use © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) via [OpenFreeMap](https://openfreemap.org/) and [OpenMapTiles](https://openmaptiles.org/). Relief is derived from [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) with [source credits](https://github.com/tilezen/joerd/blob/master/docs/attribution.md), smoothed and graded to the driving surfaces. Monaco's height profile and the separation of the two levels at Suzuka were manually adjusted. Building heights and tree distribution are illustrative.

The derived map database is available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). For each id in [districts.json](circuits/districts.json), append `-buildings.json`, `-ground.webp`, `-relief.bin` or `-woodland.bin` to the id under `assets/circuits/`. The binary formats are described above. Building records contain x, z, width, depth, height and yaw in radians. Relief covers a 5,520 m square centred on the rounded midpoint of the route's bounding box.

## Circuit measurements

The Red Bull Ring model uses the 2.5 m gravel-strip width behind the exit kerbs at Turns 9 and 10 described in the [FIA's 2024 circuit update](https://www.fia.com/news/f1-ringing-changes-how-fia-finding-limit-red-bull-ring-thanks-key-circuit-updates). The model follows the simulated kerb endpoints. No survey, photography or LiDAR from the FIA is included.

## 10. Career Driver & Helmet Assets (`public/assets/characters/`)

- **Realistic Full-Body Human Driver (`driver_full.glb`)**: Generated via headless cloud **Blender 4.3.2** + **MPFB2 v2.0.18** using the **MakeHuman System Assets CC0** pack (`makehuman_system_assets_cc0.zip`) — skin, eyes, eyebrows, eyelashes, hair, long-sleeve suit, boots, base anatomy, rig, and 10 bilateral facial Shape Key morph targets are **CC0 1.0 Universal (Public Domain)**, free for personal and commercial use without attribution requirement. Exported GLB meshes are unencumbered by MPFB2's GPLv3 add-on code.
- **Full-Face Base Racing Helmet (`helmet.glb`)**: [Black Motorcycle Helmet](https://mint.gg/free-3d-models/black-motorcycle-helmet) from the Mint free 3D model library, licensed under **CC0 1.0 Universal (Public Domain)** — free for commercial use. Limitline normalized scale/grounding and added a clean cylindrical `LiveryUV` (`TEXCOORD_1`) map for live custom liveries and visor tinting.
