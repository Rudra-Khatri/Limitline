# Track Editor

Open **Projects**, choose a built-in circuit and select **Edit** to start a copy. The venue list comes from the racing catalogue. Keep a JSON copy of your work before exchanging road data. **Road CSV** contains only the centreline and its cross sections.

## Working on a corner

1. Select **Road** to see the elevation profile. Select a point to edit its height, banking, width and left or right runoff. Positive Y is up. The runoff measurement starts at the asphalt edge and extends to the barrier. The paved portion uses part of that width.
2. Select **Kerbs** for the start and end of a kerb, its shape and any strip of gravel behind it. Set the strip width in metres. Raised ribs affect wheel contact. Flat paint has no rib height.
3. Select **Paint** for individual lines. Inspect the joins in 3D. Use **Grass** to paint local changes and **Forest** to generate stands of trees.
4. Select **Pits**. Move the entry or exit along the road, add control points between them and drag the gold tangent handle to shape the transition. Inspect the pits in 3D, then run a pit stop test.
5. **Focus** hides the side panels. Escape restores them. Use F to frame the circuit, the wheel to zoom and Space with drag to pan. Hold Shift to bypass optional snapping.

## Reading the map

Expand **Layout estimates** in Map view to toggle corner difficulty. The centre stripe follows the smoothed bend radius. Green marks open bends from 140 to 420 m, orange marks bends from 55 to 140 m, and red marks tighter turns. Straights and very gentle curves have no stripe.

Compare the three estimates out of 100 as you edit a layout.

- **Cornering** rewards a mix of bend radii and gradual changes of curvature over 12 m.
- **Overtaking** rewards wide approaches over 100 m long that lead into tighter corners. Longer circuits need more such opportunities for the same score.
- **Raceability** combines road width (45%), overtaking (35%) and cornering (20%).

Use these as geometry checks. A test drive is still needed to judge grip, visibility, braking distances and how two cars fit through a particular corner.

On custom layouts, leave the paved width on **Auto** to widen the apron on the outside of a bend. Increase the runoff distance to leave more space before the barrier. Enter a paved width to override the automatic profile, including zero for an unpaved verge.

## Woodland

Built-in tracks use their saved tree positions. **Forest → Generate forest** replaces those stands with a seeded layout. Choose a tree mix, then adjust the density, depth and setback. **Restore venue woodland** brings back the original positions. The Alpine, Australian parkland and Tropical options use separate sets of tree silhouettes.

## Measured road data

Select **Projects → Road CSV** for a sample. **Import JSON or CSV** opens a new project. Supply a plain numeric CSV in driving order, beginning at the timing line. The last point joins back to the first automatically. Use a local coordinate system in metres with X east, Y elevation relative to a local datum and Z south. Convert geographic coordinates and point clouds to centreline stations before import.

```csv
x,y,z,width,bankingDeg,runoffLeft,runoffRight,pavedLeft,pavedRight,gravelLeft,gravelRight
```

The first four columns are required. Optional columns may be blank or omitted from the right end of the header and every row. Use 1 or 0 for gravel and a decimal point for fractional values. Width is the full road surface. Left and right follow the direction of travel.

| Parameter | Accepted range |
| --- | --- |
| Stations | 4–1,200, at least 5 m apart horizontally |
| Lap length | 240 m–14 km |
| X and Z | −4,000 to 4,000 m |
| Y | −100 to 200 m |
| Width | 6–32 m |
| Banking | −22 to 22 degrees |
| Runoff on either side | 4–150 m |
| Paved portion | 0–150 m, clipped at the barrier |

CSV imports create a new custom track with interpolated geometry between stations. JSON carries additional editor layers and the built-in venue link. A built-in venue may have closer station spacing than the custom import permits.

## Accuracy

Lap distance is a consistency check. It cannot establish corner-by-corner accuracy. The mapped circuits use a mix of map geometry, sampled relief, authored dimensions and procedural details. Kerb ends, braking boards, barriers, garage facades and runoff layouts can differ from a given race weekend. See [asset credits](../public/assets/CREDITS.md) for sources. Keep the date, usage rights, coordinate system and source of any survey with the project.
