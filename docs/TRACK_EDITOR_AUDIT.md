# Limitline Track Editor and procedural circuit audit

**27 December 2026 · Source review · Overall assessment 5.5/10**

Creators can build and drive a circuit. They cannot reliably reproduce the same circuit across the editor preview, physical simulation and community export. The highest priority is to make the entire Save → Export → Import → Play sequence preserve the creator's work.

| System | Engineering assessment out of 10 |
|---|---:|
| Editor UI and authoring | 7 |
| Spline and road generation | 6 |
| Pit lanes and junctions | 6 |
| Kerbs and markings | 7 |
| Barriers and runoffs | 6 |
| Physics integration | 7 |
| Community sharing | 3 |
| Performance architecture | 5 |

**Evidence limits.** These scores are judgments from static inspection. The audit ran no game, build, tests or GPU profiling. Visual flickering, frame rate, actual draw calls and sustained memory leaks remain unverified. Line numbers refer to the reviewed source.

## 1. Inventory

### Editor files

All paths in this table are relative to `src/studio/`.

| Files | Responsibilities |
|---|---|
| `editor.ts`, `studio.css` | UI, commands, history, shortcuts, projects and styling |
| `map.ts`, `mapGizmo.ts`, `preview.ts` | Top-down canvas, transform handles, Three.js preview and object manipulation |
| `project.ts`, `trackJson.ts` | Local schema, templates, construction, validation and community serialization |
| `snapping.ts`, `reference.ts` | Grid and road snapping, reference image calibration and tracing |
| `surfaceTools.ts` | Kerb and paint inspectors |
| `pitEditor.ts`, `pitLane.ts`, `pitRoute.ts` | Pit UI, parametric layout, validation, control points and tangents |
| `clearance.ts` | Pavement intersection checks |
| `assets.ts`, `placement.ts` | Model import, simplification, instancing, disposal and ground placement |
| `sceneryLayout.ts`, `sceneryRows.ts` | Occupancy, conflicts and repeated placement |
| `grassBrush.ts`, `forestPanel.ts`, `verge.ts` | Grass painting, forest controls and road-to-terrain fill |

### Generation and gameplay files

Principal paths under `src/track/` follow.

| System | Files |
|---|---|
| Road math and layouts | trackSpline.ts, mappedCircuits.ts, trackLayout.ts, circuitProfiles.ts |
| Mesh generation | trackBuilder.ts, clipSurface.ts, circuitSurface.ts |
| Kerbs and paint | kerbs.ts, editedKerbMesh.ts, trackLines.ts, circuitPaint.ts, roadWear.ts |
| Pits | pitMerges.ts, pitMarkings.ts, trackPitStructures.ts |
| Barriers | trackWalls.ts, trackBarriers.ts, barrierPlanner.ts, debrisBarrier.ts, barrierTextures.ts |
| Terrain and runoff | valleyTerrain.ts, spaTerrain.ts, venueRunoff.ts, groundMaterial.ts, terrainSurfaceShader.ts, trackSurfaceShader.ts |
| Scenery | circuitAssets.ts, buildingSites.ts, spaTrackside.ts, venueFacilities.ts, trackGrandstands.ts, grandstandKit.ts, circuitEnvironment.ts, circuitHorizon.ts |
| Vegetation | trackGrass.ts, foliagePlacement.ts, forest.ts, forestCards.ts, forestShells.ts, circuitWoodland.ts, vergeShellGrass.ts |
| Optimization | staticBatches.ts, sectorDetail.ts |
| Gameplay | wheelSurface.ts, racingLine.ts, lapTiming.ts, lapProgress.ts |

Other integration points, relative to the repository root, include

- `src/main.ts`, `src/ui/mainMenu.ts`, `src/core/storage.ts`
- `src/sim/simulator.ts`, `src/sim/raceEvents.ts`, `src/sim/grid.ts`, `src/sim/pitStop.ts`
- `src/physics/vehiclePhysics.ts`, `src/physics/carCollision.ts`, `src/ai/aiDriver.ts`
- `public/assets/circuits/layouts.json` and `scripts/roomCatalog.json` for mapped layouts and timing
- Tests under `tests/` include trackStudio.test.ts, studioConstruction.test.ts, trackGeometryUpgrade.test.ts, circuitAssets.test.ts and districts.test.ts.

### Controls and tools

| Panel | Controls |
|---|---|
| Road | Draw points, edit position, elevation, width, bank, left/right runoff and gravel, set start, reverse, apply profile, choose asphalt finish |
| Kerbs | Side, span, width, uniform/taper/arch shape, offset, height, flat/bevel/raised profile, paint and stripe length |
| Lines | Solid, dashed, double, blend and chevron paint, colour, width, dash spacing, closed paths and road following |
| Pits | Venue or parallel lane, entry/exit picks, editable route, width, gap, limit, garage style and depth, box spacing, service position, merge inspection and pit testing |
| Grass | Paint, erase, brush settings and automatic coverage |
| Forest | Generation, regeneration and distribution settings |
| Scenery | Built-in and imported assets, transforms, cloning, detail reduction, rows and road-following placement |
| Reference | Image upload, tracing, scaling, two-point calibration, rotation and opacity |

- Templates include Blank, Club, Technical, Banked Speedway and Coastal Ridge. Editable venue copies cover Red Bull Ring, Albert Park and Buddh International Circuit.
- Projects support new, duplicate, delete, undo/redo, save, JSON import/export and Test Drive.
- Map and 3D views support select (V), road (R), scenery (A), grass (B), move (G), rotate (E), scale (S), frame selection (F), fit and zoom. Grid snap supports off, automatic, 0.25, 1, 5, 10 and 25 m. Road snap supports automatic, centre, edge and off.
- Model imports support GLB, GLTF, OBJ, MTL, FBX, PLY and STL.

### Storage and sharing

Local IndexedDB key `track-studio` holds the V1 project library and imported files. See `src/studio/project.ts:15–56`. Normal projects allow 180 road points and 350 props. Asset imports have an 80 MiB limit.

```ts
type StudioLibrary = {
  version: 1
  activeId: string
  projects: StudioProject[]
  assets: StudioAsset[]
}
type StudioAsset = {
  id: string
  name: string
  fileName: string
  files: {name: string, data: Blob}[]
}
type StudioProject = {
  id: string
  name: string
  points: TrackControlPoint[]
  props: StudioProp[]
  source?: MappedCircuitId
  pit?: StudioPit | null
  venueScenery?: Record<string, SceneryTransform | null>
  kerbs?: StudioKerb[]
  lines?: StudioLine[]
  grass?: GrassPaint
  reference?: StudioReference
  forest?: StudioForest
  roadWidth?: number
  finish?: 'fresh' | 'race' | 'weathered'
}
```

The portable `.limitline-track.json` V1 schema is summarized below. See `src/studio/trackJson.ts:13–52,153–198,303–407`. T values represent lap fractions. Export rounds most dimensions to two decimals and stations to four.

```text
format: "limitline-track"
version: 1
name: string
source?: mapped circuit ID
roadWidth?: number
finish?: fresh | race | weathered
points: [{x, y, z, width, bankingDeg, runoffLeft, runoffRight,
          gravelLeft?, gravelRight?}]
kerbs?: [{startT, endT, side, width?, startWidth?, endWidth?, shape?,
          offset?, heightScale?, profile?, paint?, stripe?}]
lines?: [{id, kind, color, width, dash?, closed?, followTrack?,
          points: [{x, z}]}]
pit?: null | {entryT, exitT, lateralOffset, pitWidth, speedKmh?,
              boxSpacing?, servicePosition?, garageStyle?, garageDepth?,
              joinStyle?, points?: [{at, x, y, z, tangent?}]}
```

**Manual sharing is wired through.** The editor downloads a JSON file, imports it as a new project, saves locally and launches Test Drive by local project ID. The game rebuilds and validates the circuit. A Test Drive link alone cannot transfer a project to another browser.

| Content | Local save | Community round trip |
|---|---|---|
| Road, elevation, banking, runoffs and gravel | Yes | Yes, rounded |
| Kerbs and custom paint | Yes | Yes, automatic kerbs become authored snapshots |
| Pit configuration | Yes | Partial, venue paths become parallel routes |
| Props and imported models | Yes | No, import initializes an empty prop list |
| Venue scenery edits, grass, forest and reference | Yes | No |

Import silently truncates beyond 240 kerbs and 180 lines. Individual paint lines lack an equivalent point-count limit. Imported line IDs pass into HTML attributes in `surfaceTools.ts:134`. Generate safe local IDs or assign attributes through DOM APIs before accepting public uploads. Export can also produce incomplete layouts that fail import or driving validation.

No hosted community catalogue, publishing service or multiplayer package distribution was found.

## 2. What works well

- Keep the shared TrackSpline foundation, elevation, banked frames, variable widths and independent runoff controls.
- Keep spatially indexed pavement checks. They catch folded strips, road overlaps and several pit conflicts.
- Preserve individual wheel queries, surface-dependent grip, suspension contact and lap timing.
- Preserve shaped kerb authoring, merge geometry, garage infrastructure, pit markings, speed zones and splitter islands.
- Keep model simplification, reusable assets, placement checks and road-following scenery rows.

These are substantial working components. A rewrite would discard useful engineering.

## 3. Defects and limitations

### Spline and road math

`trackSpline.ts:115–126` implements **uniform Catmull–Rom**. The comment describing centripetal-like tension is misleading. The 0.5 coefficient does not supply distance-based knots. Uneven point spacing can cause overshoot and distorted hairpins.

Custom spans receive 24 initial subdivisions and mapped spans four. Resampling at approximately 2 m of 3D arc length improves lookup consistency but preserves existing spline distortions. There is no adaptive curvature tessellation.

Elevation, banking and variable widths work. Validation checks at least four points, adjacent spacing of 5 m for custom roads or 2 m for mapped copies, length of 240 m to 14 km and excessive vertical tangent. The horizontal pavement validator can reject legitimate overpasses and cannot prove every generated mesh is free of intersections.

### Pits and junctions

`pitLane.ts` samples the road, offsets a parallel route and smoothly separates and rejoins it. `pitRoute.ts` supports editable path displacements and tangents. The generator adds service pavement, garages and ten team boxes.

**The seam uses overlapping meshes.** In `trackBuilder.ts:1149–1184`, clipping leaves about 35 mm of overlap and lowers the seam by up to 22 mm to reduce flicker. There are no shared junction vertices. Steep or heavily banked transitions need visual testing.

**V-shaped islands exist.** `pitMerges.ts` computes apex tips and builds beveled splitter kerbs, white blend lines, optional chevrons, bollards and attenuators where clearance permits. No matching dedicated physical splitter height or impact logic was identified.

- Left-side support is incomplete. Signed lane offsets coexist with positive-side apron, garage, clearance, paint-mask and pit-entry assumptions. Compare `pitLane.ts:159–176,304`, `clearance.ts:66`, `trackBuilder.ts:1155` and `trackSpline.ts:1197`.
- `pitLane.ts:267` rejects entry stations at or before exit, requiring the lane to cross start/finish despite broader generator support.
- Preview and gameplay build separate seams. Venue pit paths can change during JSON reconstruction.

### Kerbs and markings

`editedKerbMesh.ts` builds real 3D cross-sections, bevels, skirts, end caps and tapered transitions. In `trackSpline.ts:1108–1132`, explicit profile height applies to authored kerbs. Automatic kerbs use side flags and rumble. Exporting automatic kerbs as authored zones can therefore change tyre response.

Physical height and mesh end ramps differ. A negative kerb offset can visually extend over asphalt where the ground query still returns a road surface.

White limits, start/finish paint, grid boxes, pit markings, chevrons and custom lines exist. The renderer uses clipping and depth offsets. The preview omits the dedicated gameplay finish mesh. Custom lines do not change grip or establish timing gates. Visual sharpness and flicker require a running renderer.

### Barriers and runoffs

Hand-drawn roads default to 12 m width and 8 m runoff per side. Configurable runoff ranges from 4 to 45 m. On tight inside bends, local fitting can reduce barrier clearance to roughly 1.15 m beyond the road edge.

Variable setbacks, pit openings, corridor clearance, mitered joints and instanced components exist. Local corrections cannot guarantee globally intersection-free barriers on arbitrary hairpins. The preview omits the complete gameplay perimeter barriers. There is no dedicated freeform barrier layer or full independent control over pavement, gravel, grass and wall boundaries.

### Physics and gameplay

`vehiclePhysics.ts:110,513,607` runs at 240 Hz and queries the chassis and each wheel. `simulator.ts:372` connects those queries to TrackSpline. Asphalt, rubbered pavement, painted edges, kerbs, concrete, gravel, grass and pit pavement have surface classifications. Main barriers, pit walls and selected advertising barriers have collision support. Arbitrary imported props do not automatically receive physical colliders.

Lap and sector timing work through track progress. Custom splits default to 34% and 68% of lap distance. Mapped copies inherit catalogue split distances that can become inappropriate after edits. There are no authored timing gates.

The spline computes racing offsets and target speeds. `src/main.ts:177` starts practice with `aiCount: 0`. Editors cannot verify AI overtaking, pit usage or race completion through Test Drive. Custom AI line authoring is absent.

## 4. Placeholder features and silently ignored settings

| Severity | Feature | Finding |
|---|---|---|
| Critical | Forest | Map sites exist. The preview clears forest objects without rebuilding them in the reviewed path. Gameplay passes forest as undefined. |
| Critical | Trees and buildings | The simulator explicitly excludes pine, oak, birch, house and building props. |
| Critical | Community export | Scenery, asset blobs and environmental layers disappear. |
| High | Imported objects | Placement checks do not create vehicle collision geometry. |
| High | Pit protection | Visible splitter hardware lacks corresponding dedicated impact behaviour. |
| High | AI readiness | Test Drive disables opponents. |
| High | Preview | Separate geometry builders omit or change gameplay details. |
| Medium | Asphalt finish | Fresh, race and weathered change materials without corresponding authored tyre-grip profiles. |
| Medium | Custom paint | Decorative lines lack separate surface friction and timing semantics. |

The most direct evidence comes from `src/studio/preview.ts:984–995` and `src/sim/simulator.ts:776–785`. Grass paint does pass into gameplay.

## 5. Performance and draw calls

| Component | Rendering approach |
|---|---|
| Road, runoff, edited kerbs and grid | Combined buffer geometry by surface or material |
| Barrier posts and preview pit wall | Instanced |
| Grass | Dedicated renderer |
| Compatible repeated assets | Conditional instancing by asset variant and mesh |
| Other imported objects, pit details and preview scenery | Separate meshes, wrappers or clones |

**Draw-call risk.** `trackBuilder.ts:577` skips the general trackside batching pass for studio circuits. `assets.ts:378–420` groups compatible repeats but excludes stands, World Circuits assets, certain buildings, transparent materials and unsuitable transforms. At 350 props, hundreds of calls are plausible. Multi-mesh assets can increase that substantially.

**Rebuild cost.** `preview.ts:927–977` can rebuild pavement, kerbs, pits, terrain, grass, verge and venue scenery whenever track identity changes. Revision guards and incremental grass and paint updates help. Small edits can still invalidate large sections of the scene.

**Memory ownership.** `assets.ts:182–197` deduplicates and disposes geometry, textures and materials. Preview shutdown also releases renderer resources. The generic helper does not explicitly dispose InstancedMesh objects, whose instance buffers have a separate Three.js disposal path. Replaced scenery wrappers rely on model-cache ownership. This warrants profiling for retention and allocation spikes.

No enforced overall triangle or draw-call budget was identified. Existing geometry tests check selected layouts, finite vertices, merge features, barrier clearance and partial JSON round trips. They do not establish a measured GPU budget, sustained memory stability, full visual parity or 60 FPS on integrated graphics.

## 6. Five highest-impact upgrades, ranked

### 1. Share circuit construction across preview, gameplay and physics

Build render geometry, surface profiles, collision boundaries and gameplay metadata from one circuit definition. Restore excluded scenery and forest rendering. Match tyre contact to kerb ramps and splitters. Give relevant props collision definitions and expose the same barriers in preview.

**Files** — src/studio/{preview,project}.ts, src/track/{trackBuilder,trackSpline,editedKerbMesh,trackWalls,wheelSurface}.ts, src/sim/simulator.ts.

### 2. Upgrade the spline and road geometry

Use centripetal knots, curvature-adaptive sampling, controlled elevation and banking transitions, safe offsets and independent runoff boundaries. Add grade-aware crossing checks and highlight invalid regions during editing.

**Files** — src/track/{trackSpline,trackBarriers,barrierPlanner,trackWalls}.ts, src/studio/{project,clearance,map}.ts.

### 3. Build shared pit-junction topology

Preserve the existing gore work. Share pavement edges, grade and banking. Mirror all left/right calculations, allow arbitrary pit placement, separate service and fast lanes, validate barrier clearance and preserve exact routes during export.

**Files** — src/studio/{pitLane,pitRoute,pitEditor,clearance,trackJson}.ts, src/track/{trackBuilder,pitMerges,clipSurface,trackPitStructures,pitMarkings,trackSpline}.ts, src/sim/pitStop.ts.

### 4. Deliver portable, race-ready community circuits

Introduce a V2 package with scenery, grass, forests, venue overrides, portable model assets, stable references and licence metadata. Validate limits explicitly, handle identifiers safely and test full round trips. Add editable gates, grid positions, AI lines, opponent testing and publishing/download support.

**Files** — src/studio/{trackJson,project,assets,editor}.ts, src/core/storage.ts, src/main.ts, src/sim/{raceEvents,grid}.ts, src/track/{lapTiming,racingLine}.ts, src/ai/aiDriver.ts and community service integration.

### 5. Make rendering incremental and measurable

Chunk geometry spatially, batch by material, share instancing rules and rebuild only affected sections. Define GPU resource ownership, add draw-call and triangle budgets, expose editor diagnostics and run repeated-rebuild memory tests.

**Files** — src/studio/{preview,assets,editor}.ts, src/track/{staticBatches,sectorDetail,trackBuilder,pitMerges}.ts.

---

**Release criterion for a community builder.** A creator should be able to design a circuit, save it, export it, import it in another browser and drive it with the same geometry, scenery, tyre response, collision and timing. Verify this workflow before expanding the asset catalogue.
