# Medium rendering audit

## Medium anti-aliasing check

In Red Bull Ring Formula practice, the previous controller reached 0.65 when replaying slow SwiftShader frame timings. A fresh run with a fixed cockpit camera and live frame intervals gave the following results. This software test verifies the pressure response. It cannot predict an integrated GPU's frame rate.

| Frame | Canvas pixel ratio | Player shadow | Calls | Triangles | Canvas samples |
|---|---:|---:|---:|---:|---:|
| 0 | 1.00 | 1024² | 114 | 282,976 | 4 |
| 30 | 1.00 | 512² | 114 | 282,976 | 4 |
| 60–65 | 0.90 | 512² | 114 | 282,976 | 4 |

The only offscreen submission in each sampled frame was the player shadow. The canvas recovers before the shadow map can return to 1024². The light target is snapped in both light-space axes after choosing the map size. Three's PCFSoft shader uses fixed texel offsets even with the radius property set to 2.5.

All 15 scanned JPGs use trilinear mipmaps. The environment and sky share a panorama with peak RGB below 8 after the sun direction is measured. Normal detail fades over 25–35 m, while grass colour retains its 50 m variation.

## Scanned surfaces and player shadow

Dry Red Bull Ring Formula practice used one directional light, direct WebGL2 canvas output with four samples, one adaptive player shadow target and zero post-processing targets. The table includes the shadow pass. The browser reported no shader link failures or WebGL errors. These are individual SwiftShader captures, so camera position, traffic, browser capabilities and GPU performance still matter.

| View | Draw calls | Triangles |
|---|---:|---:|
| Previous cockpit | 110 | 277,260 |
| [Cockpit](previews/spielberg-scanned-track.jpg) | 114 | 282,976 |
| [Exterior](previews/spielberg-player-shadow.jpg) | 104 | 258,350 |
| [Trackside](previews/spielberg-scanned-terrain.jpg) | 38 | 84,683 |

The shadow frustum spans 12 m and snaps to the light's texel grid. The player uses one reduced chassis and wing mesh plus four instanced wheel cylinders. The depth proxies also submit two canvas draws with colour and depth writes disabled. Analytical tyre and floor contact remains active for the player and AI. High retains scene shadows. Daylight uses an HDR panorama with an environment prefiltered once at setup. ACES exposure is 1.04, Medium environment intensity is 0.92, and the dry fog density is 0.00025.

### Source files

The CC0 assets in `public/textures/real` total 20,850,880 bytes. The HDR is Poly Haven's `kloofendal_48d_partly_cloudy_puresky_2k.hdr`. For the four Poly Haven scans, the downloaded archives contained EXR normals. The OpenGL JPGs came from `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/{asset}/{asset}_nor_gl_1k.jpg`. All other JPGs came from the supplied archives. Diffuse maps use sRGB. Normal and roughness maps use linear data. Three reads roughness from the green channel of ARM.

| Prefix | Source | Repeat | Diffuse bytes | NormalGL bytes | ARM or roughness bytes |
|---|---|---:|---:|---:|---:|
| asphalt_track | Poly Haven asphalt_track | 5 m | 858925 | 832851 | 529896 |
| asphalt_pit | Poly Haven asphalt_pit_lane | 5–5.88 m | 1015369 | 1066208 | 654703 |
| grass | ambientCG Grass005 | 8 m | 1875015 | 2137845 | 851896 |
| rock | Poly Haven rocks_ground_04 | 12 m | 588987 | 1075639 | 255480 |
| gravel | Poly Haven gravel_floor_03 | 5 m | 929643 | 1545702 | 1181228 |

## Earlier optimisation audit

### Method

Red Bull Ring Formula X1 in dry solo practice. Headless Chromium used WebGL2 through SwiftShader at pixel ratio 1. Both samples used the initial cockpit camera at (13.6975, 1.1852, −3.4740), 50° vertical FOV and an 800 × 513 drawing buffer. Counts are deltas of renderer.info.render around renderBufferDirect, grouped by scene subtree and including shadow and fullscreen submissions. The camera, visibility, weather and multi-draw support affect these results. They do not establish hardware frame rate.

## Original hot spots

| Rank | Draw contributor | Calls | Triangle contributor | Triangles |
|---|---|---:|---|---:|
| 1 | Formula X1 | 66 | Buildings and grandstands | 353,448 |
| 2 | Mapped terrain | 65 | Safety barriers | 164,734 |
| 3 | Buildings and grandstands | 61 | Mapped terrain | 139,600 |
| 4 | Circuit woodland | 33 | Formula X1 | 112,014 |
| 5 | Safety barriers | 15 | Garages and pit signals | 40,036 |

Within those totals, the shadow map accounted for 26 calls and 111,367 triangles. At this stage Medium used the car contact shadow patches. High retains shadow maps. The original canvas had zero samples.

## Original onBeforeCompile inventory

Paths are relative to src. These 19 assignments include optional, inactive and depth-only paths. Their original line numbers refer to the baseline.

| File and line | Material | Original purpose | Disposition |
|---|---|---|---|
| graphics/matcapClearcoat.ts 165 | Body and rim clearcoat | Add view-space reflection highlights | Removed unused overlay |
| graphics/formulaPro/materials.ts 263 | Procedural Formula livery | Project patterns and artwork | Shared surface compiler |
| graphics/livery.ts 72 | Imported car paint | Apply artwork, decals and grazing tint | Shared surface compiler, tint removed |
| graphics/carFlexShader.ts 81 | Aero surfaces | Bend wings with speed | Removed unused deformation |
| graphics/carFlexShader.ts 134 | Tyres | Compress loaded tyre vertices | Removed unused deformation |
| graphics/importedCar.ts 177 | GT paint | Bias roughness and read packed metalness | Native maps with shared roughness floor |
| graphics/specularAntialiasing.ts 12 | Normal-mapped car parts | Filter specular detail | Extended to geometric normals and clearcoat |
| graphics/tyreEffects.ts 24 | Smoke and tyre marks | Per-instance or vertex alpha | Shared coverage compiler |
| graphics/vertexAo.ts 256 | Track materials | Add indirect specular occlusion | Removed extra shader layer, preserved baked vertex colors |
| track/trackBuilder.ts 183 | Track edge paint | Filter stripe coverage | Shared surface compiler with derivative smoothing |
| track/groundMaterial.ts 7 | Terrain and runoff | Blend soil, grass, cliffs and haze | Shared surface compiler |
| track/forestCards.ts 100 | Forest color | Atlas UVs and canopy tint | Shared foliage compiler |
| track/forestCards.ts 101 | Forest depth | Match card cutout in shadows | Shared foliage compiler |
| track/spaTerrain.ts 95 | Mapped terrain | Blend aerial and local ground textures | Shared surface compiler |
| track/circuitEnvironment.ts 81 | Water | Procedural ripple tint | Removed cosmetic ripple |
| track/circuitWoodland.ts 113 | Regional crown color | Orient tree cards and shade crowns | Shared foliage compiler |
| track/circuitWoodland.ts 114 | Regional crown depth | Orient shadow cards and select atlas | Shared foliage compiler |
| track/venueRunoff.ts 98 | Painted runoff | Procedural grain and scuffs | Removed |

## Remaining hooks

- graphics/specularAntialiasing.ts — compileSurface prepares Standard and Physical materials including car artwork, terrain, asphalt and stripe inputs. It filters the final normal before Three.js evaluates the physical lighting model. No stacked vertex AO or reflection callback.
- track/foliageShader.ts — compileFoliage selects the card layout for atlas coordinates and color or depth output.
- graphics/tyreEffects.ts — compileCoverage supplies particle and skid-mark alpha.

Three distinct callback functions are shared by many materials. Input layouts and shader cache keys remain distinct where uniforms and vertex attributes differ. The callback count is not the number of shader programs.

## Earlier result

| Medium practice | Before | After |
|---|---:|---:|
| Draw calls | 280 | 115 |
| Submitted triangles | 945,453 | 279,915 |
| Canvas samples | 0 | 4 |
| Active lights | 2 | 2 |

Low and Medium sent no offscreen targets to WebGLRenderer.setRenderTarget during the driving frame at 80 m/s. Both used the default framebuffer with four samples. The renderer reported zero failed programs, zero GL errors and no visible material texture below the device anisotropy limit in the Medium sample. An isolated WebGL2 check confirmed four samples, HalfFloatType and 0.20 bloom gain on the High render path. It falls back to the canvas if unsupported. Photo mode has separate output settings.

Terrain grids sharing a material are merged per sector. Smaller cells retain locked borders during simplification and are culled against a padded camera frustum. Trackside props use instancing, wheel submeshes use BatchedMesh, and the Spielberg stands and opponent cars switch detail at 40 and 120 metres. The measured browser supported WEBGL_multi_draw. A fallback browser can submit additional wheel draws.

Track edge paint uses fwidth and smoothstep. Kerb stripes on this circuit are authored mesh colors and receive native multisampling. MSAA and normal filtering reduce aliasing but cannot guarantee that every subpixel detail stays stable at all distances.
