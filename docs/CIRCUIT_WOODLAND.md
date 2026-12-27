# Circuit woodland

The three stock circuits use regional tree silhouettes. These are visual approximations of local species, not surveyed trees. Track Studio retains its own editable woodland and atlas so existing tree edits resolve to the same IDs.

| Circuit | Foreground pair | Reference |
| --- | --- | --- |
| Red Bull Ring | Norway spruce and silver fir | [Austrian Research Centre for Forests](https://www.bfw.gv.at/die-forstlichen-wuchsgebiete-oesterreichs/) |
| Albert Park | River red gum and Moreton Bay fig | [Parks Victoria](https://www.parks.vic.gov.au/things-to-do/Conservation/hidden-wildlife-in-urban-parks) and [Victorian Heritage Database](https://vhdstaging.heritagecouncil.vic.gov.au/places/216859) |
| Buddh | Neem and jamun | [Greater Noida planting programme](https://www.hindustantimes.com/cities/noida-news/gr-noida-admin-hikes-target-will-plant-190-000-saplings-this-year-101783967303732.html) |

## Placement

Run `python3 scripts/bake-woodland.py` from the repository root after changing stock road, pit, lake, or elevation data. It creates `public/assets/circuits/{red-bull-ring,albert-park,buddh}-groves.bin` without loading the game. Each placement costs 20 bytes. At circuit load, the renderer checks the whole rotating crown against building footprints with three metres of clearance. The data budget caps positions at each previous woodland file's record count.

The foreground uses a convex, camera-facing crown with a narrow trunk. A light-facing version supplies its shadow. The second belt has individual roots and uses a single plane per tree. Farther away, each stand uses a window from a panorama. The renderer picks windows between treetops and computes world width from the actual crop ratio. It checks this width against garages, grandstands, and other buildings.

Static tiles use one interleaved buffer of eleven floats per placement. Both the main camera and the mirror use the same batches. The shader applies a small mip bias with a single texture lookup. Distance limits are unchanged. The placement and upload budgets fall, while the higher resolution atlas increases memory per active circuit by about 2.7 MiB including mipmaps. Only timing on the target device can establish the net effect.

## Textures

The built-in imagegen tool made three transparent sheets. Each 1254 × 1254 WebP contains eight individual trees and two tree lines. Only one sheet loads per race. Coordinates in `src/track/circuitWoodland.ts` are in source pixels.

- `public/assets/terrain/red-bull-ring-trees.webp`
- `public/assets/terrain/albert-park-trees.webp`
- `public/assets/terrain/buddh-trees.webp`

### Generation prompts

Each prompt used this common text followed by the circuit paragraph.

Make a single square transparent RGBA texture atlas of real photographed trees for a high-end photorealistic racing simulator. Professional architectural tree photomontage cutouts, detailed and tack sharp. Exact layout, four clearly separated horizontal rows of equal height, with NO lines, text or grid visible. Top half contains TWO ROWS OF FOUR separate full-height trees each, each tree rooted at the bottom of its own invisible square cell. Bottom half contains TWO long horizontal forest panoramas, one per row, each 4 times wider than tall, each a continuous interconnected dense woodland skyline of 12 to 18 trees, dissimilar heights and irregular outlines, fully leafy shadowed bases with occasional trunks visible, dark understory bushes. ALL rows must be separated by clear horizontal transparent gaps. All 8 individual trees above MUST have clear margins and must not touch each other or the two forest strips. Each of the 8 specimens shows its entire natural silhouette, from full crown tip to base of trunk. Straight side view, long telephoto lens, no perspective. Fine twig detail with air gaps among branches, vivid naturally green summer foliage with much darker shadowed interior and irregular highlights, neutral daylight from high left. Strong realistic microcontrast. No blur, no painting, no illustration, no outlines, no stylization, no fog, no shadows on ground, no ground, no soil, no sky, no background. Transparent background including negative spaces between branches.

#### red-bull-ring

Austrian alpine forest outside Spielberg. Individual trees, first row four Norway spruces with different character and age and height, asymmetrical boughs, dark olive to pine green, slim and tall. Second row four different European silver firs, bluish dark green to verdant, a mix of tall and broader silhouettes with visible dark trunks. First panorama is a deep forest of dark spruces with numerous staggered spires, second panorama a sunlit mixed spruce fir and European beech stand.

#### albert-park

Australian summer in Melbourne, Australia. Individual trees, first row four different mature eucalyptus river red gum trees, irregular tall pale forks and twisting branches, open clusters of sage-green gum leaves. Second row four distinct Moreton Bay figs with naturally rounded, wide rich green crowns and strong trunks. First panorama a natural layered grove of tall river red gums with mid-level understory. Second panorama a windswept treeline of eucalyptus and dense fig tree clumps against one another.

#### buddh

Late summer northern Indian avenue and farmland woodland of Greater Noida. Individual trees, first row four distinct neem trees with irregular spreading feathery warm yellow green canopies and natural branching, each a different silhouette. Second row four Indian jamun trees with deep jade green dense leaf masses, clear trunks and varied crowns, taller and different from neem. First panorama a loose interlocking belt of neem and shisham with understory, second panorama a dense grove of dark jamun and olive neem with layered leafy canopy.
