import { treeCorridorBlocker, isBoard, circuitAsset, corridorBlocker, isStand } from '../track/circuitAssets';
import { buildingNear, buildingsOverlap, buildingSite, pitBuildingSites, rectangleOutline, type BuildingSite } from '../track/buildingSites';
import type { VenueSceneryItem } from '../track/spaTrackside';
import type { TrackSpline } from '../track/trackSpline';
import type { SceneryTransform } from './placement';
import type { StudioProp } from './project';

export interface AssetFootprint { width: number; depth: number; height: number }
type VenueEdits = Record<string, SceneryTransform | null>;
const trees = new Set(['pine', 'oak', 'birch']);
const decorations = new Set(['pine', 'oak', 'birch', 'bush', 'rock', 'barrier', 'tyre', 'cone']);

export function venueBuildingSite(item: VenueSceneryItem, transform?: SceneryTransform): BuildingSite | undefined {
  const kind = item.facility?.kind;
  if (kind === 'plaza' || kind === 'screen' || kind === 'bridge') return;
  const outline = item.modules ? rectangleOutline(item.width+0.3,item.depth+0.3) : item.tower ? rectangleOutline(item.width * 1.12, item.depth * 1.09) :
    item.plot?.outline.map(p => ({ x: p.x, z: p.y })) ?? rectangleOutline(item.width, item.depth);
  return buildingSite(`venue:${item.id}`, item.name, outline,
    transform ?? { x: item.x, z: item.z, lift: 0, yaw: item.yaw * 180 / Math.PI }, item.tower?.height ?? 12);
}

export function propBuildingSite(prop: StudioProp, footprint: AssetFootprint | undefined, name: string): BuildingSite | undefined {
  if (decorations.has(prop.assetId) || !footprint) return;
  const width = Math.max(0.02, footprint.width) * prop.height, depth = Math.max(0.02, footprint.depth) * prop.height;
  const margin = isStand(prop.assetId) || circuitAsset(prop.assetId) ? 0.35/Math.min(prop.scaleX ?? 1, prop.scaleZ ?? 1) : 0;
  return buildingSite(`prop:${prop.id}`, name, rectangleOutline(width+margin, depth+margin), prop, footprint.height * prop.height);
}

export function treeClearance(
  x: number, z: number, radius: number, buildings: readonly BuildingSite[], track?: TrackSpline,
): BuildingSite | undefined {
  return (track && treeCorridorBlocker(track,x,z,radius)) ?? buildings.find(site => buildingNear(site, x, z, radius + 0.6));
}

export function propTreeRadius(prop: StudioProp, size: AssetFootprint | undefined): number | undefined {
  if (!trees.has(prop.assetId)) return;
  // The bounding circle covers the crown under arbitrary heading and tilt.
  const tilt = Math.sin(Math.min(Math.PI / 2, Math.hypot(prop.pitch ?? 0, prop.roll ?? 0) * Math.PI / 180));
  return prop.height * (0.5 * Math.hypot((size?.width ?? 0.8) * (prop.scaleX ?? 1),
    (size?.depth ?? 0.8) * (prop.scaleZ ?? 1)) + tilt * (prop.scaleY ?? 1) * (size?.height ?? 1));
}

export interface SceneryLayout {
  buildings: BuildingSite[];
  blocked: Map<string, BuildingSite>;
}

export function sceneryLayout(track: TrackSpline | undefined, venueItems: readonly VenueSceneryItem[],
  edits: VenueEdits | undefined, props: readonly StudioProp[], sizes: ReadonlyMap<string, AssetFootprint>,
  assetName: (id: string) => string): SceneryLayout {
  const buildings = pitBuildingSites(track);
  const blocked = new Map<string, BuildingSite>();
  const reserve = (site?: BuildingSite, protect = false, board = false) => {
    if (!site) return;
    const existing = buildings.find(other => buildingsOverlap(site, other)) ?? (protect && corridorBlocker(track,site,board));
    if (existing) blocked.set(site.id, existing);
    else buildings.push(site);
  };
  for (const item of venueItems) {
    const edit = edits?.[item.id];
    if (edit !== null) reserve(venueBuildingSite(item, edit), !!item.modules || !!edit,item.modules?.board);
  }
  for (const prop of props) reserve(propBuildingSite(prop, sizes.get(prop.assetId), assetName(prop.assetId)), true,isBoard(prop.assetId));
  for (const prop of props) {
    const radius = propTreeRadius(prop, sizes.get(prop.assetId));
    if (radius === undefined) continue;
    const blocker = treeClearance(prop.x, prop.z, radius, buildings, track);
    if (blocker) blocked.set(`prop:${prop.id}`, blocker);
  }
  return { buildings, blocked };
}
