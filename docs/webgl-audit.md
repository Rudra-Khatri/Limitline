# WebGL2 baseline

Red Bull Ring Formula, dry solo practice, Medium, pixel ratio 1, headless Chromium with SwiftShader. Frame 65 recorded 293 calls and 945,417 triangles in renderer.info.render, including shadows and post. Visible lights with nonzero intensity were one hemisphere and one directional light. Counts vary with camera and session. Software rendering cannot predict integrated GPU frame rates.

The unmodified source failed loading. The measurement used browser-only no-ops for the missing setExhaustPlumes, setRainVisor and setLensAberration methods. The Medium path uses HDR, five bloom draws (extract, two down, two up) and one output draw for edge smoothing, sharpening and tone mapping. Peripheral blur depends on speed. TAA was dormant. No active planar, dual-paraboloid, SSR, object velocity or chromatic aberration passes were present. Photo shutter sampling is separate.

## Original shader hook assignments

These are registration sites across all scenes and presets. A particular frame uses a subset. Color and depth variants are counted separately.

```text
src/graphics/carFlexShader.ts:134:  material.onBeforeCompile = function (this: THREE.Material, shader, renderer) {
src/graphics/carFlexShader.ts:81:  material.onBeforeCompile = function (this: THREE.Material, shader, renderer) {
src/graphics/formulaPro/materials.ts:263:  livery.onBeforeCompile = (shader) => {
src/graphics/importedCar.ts:177:    material.onBeforeCompile = shader => {
src/graphics/livery.ts:72:  paint.onBeforeCompile = shader => {
src/graphics/matcapClearcoat.ts:165:  material.onBeforeCompile = function (this: THREE.Material, shader, renderer) {
src/graphics/specularAntialiasing.ts:12:  material.onBeforeCompile = function (shader, renderer) {
src/graphics/tyreEffects.ts:24:  material.onBeforeCompile = shader => {
src/graphics/vertexAo.ts:256:  material.onBeforeCompile = function (this: THREE.Material, shader, renderer) {
src/track/circuitEnvironment.ts:81:  mat.onBeforeCompile = shader => {
src/track/circuitWoodland.ts:113:  material.onBeforeCompile = shader => patch(shader, false);
src/track/circuitWoodland.ts:114:  depth.onBeforeCompile = shader => patch(shader, true);
src/track/forestCards.ts:100:  material.onBeforeCompile = shader => useCards(shader, true);
src/track/forestCards.ts:101:  depth.onBeforeCompile = shader => useCards(shader, false);
src/track/groundMaterial.ts:7:  material.onBeforeCompile = (shader) => {
src/track/roadWear.ts:194:  material.onBeforeCompile = shader => {
src/track/spaTerrain.ts:95:  material.onBeforeCompile = shader => {
src/track/trackBuilder.ts:182:  edgeMaterial.onBeforeCompile = shader => {
src/track/venueRunoff.ts:98:  material.onBeforeCompile = shader => {
```

## Cleanup check

The same practice setup at ratio 1 recorded 280 calls, 945,453 triangles and the same two lights after batching and pass cleanup. This is one camera sample. Nearby instances can enter the frustum together, so the triangle count can rise slightly even as submissions fall. The second run needed no pass stubs. The measurement preceded the final CPU buffer reuse changes.

The nine graphics assignments cover body and wheel materials, deformation, specular filtering and AO. The ten track assignments include the color and depth hooks for each foliage system. Native MSAA remains available. Medium defaults to no MSAA. Screen-space radial blur is controlled by the motion slider and does not use velocity buffers.

The 30-frame sliding mean targets 60 FPS unless a lower cap is selected. A ratio change resets the window. Recovery requires 120 stable samples after warm-up. Driving is clamped to 0.65–1.0, with photo export and editor rendering capped at 1.25. This cannot force 60 FPS during CPU stalls or at the resolution floor.

Wheel contact uses the prior spline station for coherent road samples. Missing hints and grade-separated sections use a vertical ray against a BVH of the banked road, selecting the deck closest to the reference height. Runoff keeps the spatial grid. Analytic contact evaluation preserves kerbs, pit transitions and grip.

Frame timing, wheel interpolation, traffic lists and audio scene data reuse storage. Wheel telemetry has two buffers, so consumers keeping more than one previous physics tick must copy their data. Ground sample results, some physics inputs and UI snapshots still allocate. A zero-allocation frame and sustained 60 FPS on physical integrated graphics have not been verified.
