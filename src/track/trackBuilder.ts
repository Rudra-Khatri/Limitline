import type { MarkSampler } from '../graphics/tyreMarks';
import { TrackLayout } from './trackLayout';
import { filterCarSpecular } from '../graphics/specularAntialiasing';
import { batchTrackside } from './staticBatches';
import { buildCircuitEnvironment } from './circuitEnvironment';
import { buildGradeStructures, districtApron, kerbApronWidth } from './districtDetails';
import { circuitLighting } from './nightLighting';
import { scans } from '../graphics/realSurfaces';
import * as THREE from 'three';
import { buildCircuitPaint, finishPaint, paintGrain } from './circuitPaint';
import { clamp, smoothstep } from '../core/math';
import { getProceduralTextures, studioAsphalt, type StudioFinish } from '../graphics/textureGenerator';
import { createFoliagePlacement } from './foliagePlacement';
import { createGroundMaterial } from './groundMaterial';
import { resolveTurfOptions, setTurfTime } from './scannedGround';
import { buildRacingLine } from './racingLine';
import { createTrackAsphalt } from './roadWear';
import { buildTrackBarriers } from './trackBarriers';
import { buildDebrisBarrierGroup, DEBRIS_UPRIGHT_BASE_Y, type DebrisPolylinePoint } from './debrisBarrier';
import { buildTrackGrass } from './trackGrass';
import { buildSpaTerrain, type SpaLandscape } from './spaTerrain';
import { districtMesh, sharedMarking, addBoardCollision, circuitCatalog, isBoard } from './circuitAssets';
import { buildMappedTrackside, createCircuitSign, venueSceneryItems } from './spaTrackside';
import { PIT_BOX_OFFSET, PIT_SHOULDER_M, TRACK_SURFACE_LIFTS, type TrackSpline } from './trackSpline';
import { buildValleyTerrain, type TerrainProfile, type ValleyTerrain } from './valleyTerrain';
import { buildTrackGrandstands } from './trackGrandstands';
import { buildVenueRunoffPaint, isPaintedApron } from './venueRunoff';
import { buildVergeShellGrass, vergeBankLift, type VergeShellSample } from './vergeShellGrass';
import { PIT_RETAINING_WIDTH, PIT_WALL_HEIGHT, PIT_WALL_WIDTH } from './trackWalls';
import { buildPitStructures, type ReleaseLight } from './trackPitStructures';
import { TEAMS } from '../sim/grid';
import { paintPitBoxes } from './pitMarkings';
import { PIT_BLEND_LINE_HALF_WIDTH, PIT_BLEND_LINE_OFFSET } from '../sim/pitStop';
import type { SceneryTransform } from '../studio/placement';
import { buildVergeFill } from '../studio/verge';
import { buildKerbGravel, editedKerbGeometry, getKerbSurfaceMaps } from './editedKerbMesh';
import type { GrassPaint } from '../studio/grassBrush';
import { buildForest, forestSites, type StudioForest } from './forest';
import { sceneryLayout, treeClearance, type AssetFootprint, type SceneryLayout } from '../studio/sceneryLayout';
import type { StudioProp } from '../studio/project';

export interface BuiltTrackObjects {
  root: THREE.Group;
  contacts: ReturnType<typeof createTrackAsphalt>['contacts'];
  lighting: ReturnType<typeof circuitLighting>;
  racingLineMesh: THREE.Mesh;
  setWetness: (wetness: number, reflectiveDry?: boolean) => void;
  updateRacingLine: ReturnType<typeof buildRacingLine>['update'];
  racingPreview: ReturnType<typeof buildRacingLine>['preview'];
  updateFoliageView: (camera: THREE.PerspectiveCamera, timeSec: number, detail: 0 | 1 | 2, compact?: boolean, grassDetail?: 0 | 1 | 2, skipStaticShadows?: boolean) => void;
  readonly bakedLighting: BakedLightingHandle;
  readonly layout: TrackLayout;
  dispose: () => void;
  setReleaseLight: (team: number, state: ReleaseLight) => void;
  tracksideGroup: THREE.Group;
  terrainHeight: ValleyTerrain['heightAt'];
  sampleMark: MarkSampler;
  scenery: SceneryLayout;
}

export interface ClubScenery {
  profile?: SpaLandscape['profile'];
  forest?: StudioForest;
  name: string;
  accent: string;
  terrain: TerrainProfile;
}

import { clipSurface } from './clipSurface';
import { buildPitMergePaint, pitMergeClearance } from './pitMerges';
import { applyBakedWorldLighting, bakeCircuitLighting, type BakedLightingHandle } from './bakedLighting';
import { extendSurface } from '../graphics/specularAntialiasing';
import { VALLEY_SUN_DIRECTION } from '../graphics/valleySky';
import { buildCustomLines, type StudioLine } from './trackLines';
import { getCircuitProfile } from './circuitProfiles';

/**
 * Builds the Spa-Francorchamps environment around the surveyed racing surface:
 * - Counter-clockwise (+Y upward) asphalt ribbon with white lines & rubbered groove
 * - Raised crimson/white apex & exit kerbs
 * - Concrete aprons, gravel traps, and sloped embankments
 * - Ardennes relief, orthophotography and woodland
 * - Pit lane and service boxes
 * - Safety barriers, grandstands, and optional dynamic racing line overlay
 * - Instanced grass blades on green ground
 */
export function buildSpaScene(track: TrackSpline, cover: THREE.Texture, landscape?: SpaLandscape, club?: ClubScenery,
  studio?: { name: string; finish?: StudioFinish; venueScenery?: Record<string, SceneryTransform | null>; grass?: GrassPaint;
    forest?: StudioForest; props?: readonly StudioProp[]; sizes?: ReadonlyMap<string, AssetFootprint>;
    assetName?: (id: string) => string; lines?: readonly StudioLine[] }, forestAtlas?: THREE.Texture, foliageLight?: THREE.Color): BuiltTrackObjects {
  const root = new THREE.Group();
  const {textures, roadMap, venue, samples, n, outsidePit, asphaltGeom, asphaltMesh, asphalt, edgeMaterial,
    gridPaint, sfStrip, kerbMat, shoulderPaint, runoffGeom, runoffMesh, turfOptions, pavedStreet,
    gravelWLeft, gravelWRight, bankL, bankR, edgeL, edgeR, VERGE_T, runCols} =
    buildRoadSurface(root,track,cover,landscape,club,studio);

  // Build real 3D volumetric grass shells + white-line blade fringe directly over the raised turf banks.
  let shellGrass: ReturnType<typeof buildVergeShellGrass> | undefined;
  const shellOffsets = [0.0, 0.45, 1.25, 2.8, 5.4, 9.2] as const;
  if (!pavedStreet) {
    const shellRows: VergeShellSample[][] = [];
    for (const side of [-1, 1] as const) {
      for (let i = 0; i <= n; i++) {
        const idx = i % n;
        const s = samples[idx];
        const hw = s.halfWidth;
        const bar = side < 0 ? -s.leftBarrier : s.rightBarrier;
        const apron = side < 0 ? edgeL[idx] : edgeR[idx];
        const maxSpan = Math.max(0.25, bar - hw - apron);
        const bankStrength = side < 0 ? bankL[idx] : bankR[idx];
        const gW = side < 0 ? gravelWLeft[idx] : gravelWRight[idx];
        const bank = Math.sin(s.bankingRad);
        const row: VergeShellSample[] = [];
        for (const d of shellOffsets) {
          const distFromGrass = Math.min(d, maxSpan);
          const off = side * (hw + apron + distFromGrass);
          const wx = s.pos.x + s.right.x * off;
          const wz = s.pos.z + s.right.z * off;
          const pitGap = outsidePit(wx, wz);
          const goreGap = pitMergeClearance(track, wx, wz);
          const pitFade = pitGap < PIT_SHOULDER_M || goreGap < 3.0 ? 0 : smoothstep(PIT_SHOULDER_M, PIT_SHOULDER_M + 4.0, pitGap);
          const outer = clamp(distFromGrass / Math.max(1.0, maxSpan), 0, 1);
          const lift = vergeBankLift(distFromGrass, Math.max(1.0, maxSpan), outer, wx, wz, bankStrength, pitFade);
          const wy = (pitGap < PIT_SHOULDER_M
            ? track.queryGround(wx, wz, s.s).groundY
            : s.pos.y + clamp(off, -hw - 2, hw + 2) * bank + lift) + TRACK_SURFACE_LIFTS.runoff;
          row.push({
            wx, wy, wz,
            nx: s.normal.x, ny: s.normal.y, nz: s.normal.z,
            distFromGrass,
            grassWeight: clamp((1 - gW) * pitFade, 0, 1),
            bankStrength,
            lapM: i === n ? track.totalLength : s.s,
            outX: s.right.x * side,
            outZ: s.right.z * side,
            side,
          });
        }
        shellRows.push(row);
      }
    }
    shellGrass = buildVergeShellGrass(shellRows, shellOffsets.length, turfOptions);
    root.add(shellGrass.group);
  }

  const terrain = landscape ? buildSpaTerrain(landscape, cover, track) :
    buildValleyTerrain(track, cover, undefined, studio ? 'studio' : club?.terrain);
  root.add(buildTrackBarriers(track, textures.barrierMap, textures.fenceMap, textures.barrierNormalMap, {
    venueId: venue?.id,
    terrainHeight: terrain.heightAt,
    brakingPoints: venue?.brakingPoints,
  }));
  const apronPaint = buildVenueRunoffPaint(track, venue?.id ?? 'studio', edgeL, edgeR, venue?.accent);
  if (apronPaint) {
    finishPaint(apronPaint.material);
    root.add(apronPaint);
  }
  const items = venue ? venueSceneryItems(track, venue, true) : [];
  const scenery = sceneryLayout(track, items, studio?.venueScenery,
    studio?.props ?? [], studio?.sizes ?? new Map(), studio?.assetName ?? (id => id));
  // Preserve explicitly placed editor assets and their collisions.
  for (const prop of studio?.props ?? []) {
    if (!isBoard(prop.assetId) || scenery.blocked.has('prop:'+prop.id)) continue;
    const model=circuitCatalog[prop.assetId];
    addBoardCollision(track,prop,model.width*prop.height/model.height,model.depth*prop.height/model.height,prop.height);
  }
  const mappedScenery = venue && buildMappedTrackside(track, terrain, venue, studio?.venueScenery, false, scenery.blocked, items);
  const tracksideGroup = mappedScenery?.group ?? (studio ? new THREE.Group() : buildTrackGrandstands(track, terrain, club));
  const structure = venue && buildGradeStructures(track,venue.id,terrain.heightAt);
  if (structure) root.add(structure);
  if (venue && !studio) root.add(buildCircuitEnvironment(track, venue, terrain.heightAt, false));
  const boxLines = venue && !studio && sharedMarking('PitBoxLines');
  if (boxLines && track.pitLane.boxes) {
    const marks = new THREE.InstancedMesh(boxLines.geometry,boxLines.material,TEAMS.length);
    marks.name='Pit stop guides';
    TEAMS.forEach((_,index)=>{
      const {position,yaw}=track.getPitBoxPose(index);
      const y=track.queryVisualGround(position.x,position.z).groundY;
      marks.setMatrixAt(index,new THREE.Matrix4().makeRotationY(yaw).setPosition(position.x,y+0.01,position.z));
    });
    root.add(marks);
  }
  const pits = buildPitStructures(track, true, venue?.id);
  const isOccupied = mappedScenery?.isOccupied;
  const occupied = (x: number, z: number) => pits.isOccupied(x, z) || (isOccupied?.(x, z) ?? false);
  const grass = buildTrackGrass(createFoliagePlacement(track, terrain, tracksideGroup, occupied), 1, studio?.grass);
  const planting = studio ? studio.forest : club?.forest;
  const sites = planting && forestAtlas ? forestSites(track, planting, studio?.props) : landscape?.trees;
  const forest = sites?.length && forestAtlas ? buildForest(sites, forestAtlas, {
    mapped: !planting, edits: planting ? undefined : studio?.venueScenery,
    heightAt: terrain.heightAt, isOccupied: occupied, foliageLight, track,
    canopyBlocked: (x, z, r) => Boolean(treeClearance(x, z, r, scenery.buildings, planting ? undefined : track)),
  }) : undefined;
  if (forest) root.add(forest.group);
  batchTrackside(tracksideGroup);
  root.add(terrain.group, tracksideGroup, grass.group);
  if (!pavedStreet) root.add(buildVergeFill(track, terrain.heightAt, runoffMesh.material, edgeL, edgeR));
  const pitMats = addPitLane(root, track, roadMap, textures.pitConcreteMap, textures.pitConcreteNormalMap, terrain, occupied, venue);
  if (track.pitLane.path && track.pitLane.path.length > 1) {
    root.add(buildPitMergePaint(track, false, venue?.id));
  }
  if (studio?.lines?.length) {
    root.add(buildCustomLines(track, studio.lines, false));
  }
  root.add(pits.group);

  const { mesh: racingLineMesh, update: updateRacingLine, preview: racingPreview } = buildRacingLine(track);
  root.add(racingLineMesh);

  asphalt.contacts.receive(edgeMaterial);
  asphalt.contacts.receive(gridPaint.material);
  if (shoulderPaint) asphalt.contacts.receive(shoulderPaint);
  if (apronPaint) asphalt.contacts.receive(apronPaint.material);
  asphalt.contacts.receive(sfStrip.material);
  if (kerbMat instanceof THREE.MeshStandardMaterial) {
    asphalt.contacts.receive(kerbMat);
    extendSurface(kerbMat, 'baked-world-v1', s => applyBakedWorldLighting(s, 'world'));
  }
  asphalt.contacts.receive(runoffMesh.material);
  if (pitMats) {
    asphalt.contacts.receive(pitMats.pitMat);
    asphalt.contacts.receive(pitMats.apronMat);
    extendSurface(pitMats.pitMat, 'baked-world-v1', s => applyBakedWorldLighting(s, 'world'));
    extendSurface(pitMats.apronMat, 'baked-world-v1', s => applyBakedWorldLighting(s, 'world'));
    extendSurface(pitMats.shoulderMat, 'baked-world-v1', s => applyBakedWorldLighting(s, 'world'));
    for (const mat of pitMats.paintMats) asphalt.contacts.receive(mat);
  }
  const bakedLighting = bakeCircuitLighting(
    track,
    terrain.heightAt,
    sites,
    [tracksideGroup, pits.group, structure],
    VALLEY_SUN_DIRECTION,
  );
  const lighting = circuitLighting(track, asphaltGeom.getAttribute('color') as THREE.BufferAttribute, terrain.heightAt);
  const baseSetNight = lighting.setNight;
  lighting.setNight = (active, gt) => {
    baseSetNight(active, gt);
    asphalt.setNight(active);
  };

  const layout = new TrackLayout(track, venue?.id);
  // Read the same vertices used by the renderer. Re-evaluating the analytic
  // mound at a wheel can put a mark above the tessellated bank or under it.
  const runoffVertices = runoffGeom.getAttribute('position');
  const markRowY = (row: number, left: boolean, distance: number, shells: boolean): number => {
    const idx = row % n;
    const s = samples[idx];
    const bar = left ? -s.leftBarrier : s.rightBarrier;
    const span = Math.max(0.20, bar - s.halfWidth - (left ? edgeL : edgeR)[idx]);
    const u = clamp(distance / span, 0, 1);
    let col = 0;
    while (col < VERGE_T.length - 2 && u > VERGE_T[col + 1]) col++;
    const f = (u - VERGE_T[col]) / (VERGE_T[col + 1] - VERGE_T[col]);
    const v = row * runCols + (left ? 6 - col : runCols - 7 + col);
    const base = THREE.MathUtils.lerp(runoffVertices.getY(v), runoffVertices.getY(v + (left ? -1 : 1)), f) + 0.021;
    if (!shells || !shellGrass || distance >= 9.2) return base;
    const strength = (left ? bankL : bankR)[idx] * (1 - smoothstep(6.2, 9.2, distance));
    if (strength < 0.04) return base;
    let c = 0;
    while (c < shellOffsets.length - 2 && distance > shellOffsets[c + 1]) c++;
    const t = clamp((distance - shellOffsets[c]) / Math.max(0.001, Math.min(span, shellOffsets[c + 1]) - shellOffsets[c]), 0, 1);
    const k = (row + (left ? 0 : n + 1)) * shellOffsets.length + c;
    const positions = shellGrass.basePositions;
    const turfY = THREE.MathUtils.lerp(positions.getY(k), positions.getY(k + 1), t);
    return Math.max(base, turfY + 0.021 + 0.047 * strength);
  };
  const sampleMark: MarkSampler = (x, z, hintS, shellActive, out) => {
    const ground = track.queryVisualGround(x, z, hintS);
    out.kind = 0;
    out.y = ground.groundY + 0.021;
    if (track.usesModelSurface) {
      if (ground.surface === 'grass' || ground.surface === 'dirt') out.kind = 1;
      if (ground.surface === 'gravel') out.kind = 2;
      return;
    }
    if (ground.surface === 'gravel') out.kind = 2;
    if (pavedStreet || ground.onTrack || outsidePit(x, z) < PIT_SHOULDER_M) return;
    const station = ground.trackS / track.totalLength * n;
    const i = Math.floor(station) % n;
    const j = (i + 1) % n;
    const t = station - Math.floor(station);
    const left = ground.trackOffset < 0;
    const edges = left ? edgeL : edgeR;
    const edge = THREE.MathUtils.lerp(samples[i].halfWidth + edges[i], samples[j].halfWidth + edges[j], t);
    const distance = Math.abs(ground.trackOffset) - edge;
    if (distance < 0) return;
    const gravel = left ? gravelWLeft : gravelWRight;
    out.kind = THREE.MathUtils.lerp(gravel[i], gravel[j], t) > 0.55 ? 2 : 1;
    const shells = shellActive && out.kind === 1;
    out.y = THREE.MathUtils.lerp(markRowY(i, left, distance, shells), markRowY(i + 1, left, distance, shells), t);
  };
  return {
    layout,
    root, contacts: asphalt.contacts,
    lighting,
    racingLineMesh,
    setWetness(wetness, reflectiveDry = false) {
      const { film, material } = asphalt.setWetness(wetness, reflectiveDry);
      asphaltMesh.material = material;
      sfStrip.material.roughness = 0.65 - 0.36 * film;
      gridPaint.material.roughness = 0.78 - 0.48 * film;
      if (shoulderPaint) shoulderPaint.roughness = 0.82 - 0.46 * film;
      if (apronPaint) apronPaint.material.roughness = 0.86 - 0.48 * film;
      edgeMaterial.roughness = 0.72 - 0.42 * film;
      if (kerbMat) {
        kerbMat.color.setScalar(1 - 0.24 * film);
        if (kerbMat instanceof THREE.MeshStandardMaterial) kerbMat.roughness = 0.64 - 0.20 * film;
      }
      if (pitMats) {
        for (const mat of pitMats.paintMats) mat.roughness = 0.76 - 0.45 * film;
        pitMats.pitMat.color.setHex(0xd0d4d8).multiplyScalar(1 - 0.28 * film);
        pitMats.apronMat.color.setHex(0xc6cacd).multiplyScalar(1 - 0.22 * film);
        pitMats.apronMat.roughness = 0.90 - 0.16 * film;
      }
    },
    updateRacingLine, racingPreview,
    updateFoliageView(camera, timeSec, detail, compact = false, grassDetail = detail, skipStaticShadows = false) {
      asphalt.update(timeSec);
      setTurfTime(timeSec);
      if (forest?.group.visible) forest.update(camera, detail, !compact && !skipStaticShadows, timeSec);
      grass.update(camera, timeSec, grassDetail, compact);
      shellGrass?.update(grassDetail, camera.position);
      mappedScenery?.updateDetail(camera, detail, compact);
    },
    bakedLighting,
    dispose() {
      bakedLighting.dispose();
      forest?.dispose();
      layout.dispose();
      shellGrass?.dispose();
      gridPaint.material.map?.dispose();
    },
    setReleaseLight: pits.setReleaseLight,
    tracksideGroup,
    terrainHeight: terrain.heightAt,
    sampleMark,
    scenery,
  };
}

// The editor uses the same banked road, filtered white lines, gravel,
// kerbs and verge geometry as driving. It skips race-only grass shells.
export function buildRoadSurface(root: THREE.Group, track: TrackSpline, cover: THREE.Texture, landscape?: SpaLandscape,
  club?: ClubScenery, studio?: {finish?: StudioFinish}) {
  const textures = getProceduralTextures();
  const roadScan = studio?.finish && studio.finish !== 'race' ? undefined : scans.asphalt_track;
  const roadMap = roadScan?.map ?? (studio ? studioAsphalt(studio.finish) : textures.asphaltMap);
  const roadRepeat = roadScan ? 5 : 2.4;
  const venue = landscape?.profile ?? club?.profile;
  const samples = track.samples;
  const n = samples.length;
  const outsidePit = (x: number, z: number) => track.getPitPavementEdge(x, z);

  // 1. Main Asphalt Ribbon (CCW wound so normals face +Y UP!)
  const asphaltPos: number[] = [];
  const asphaltUvs: number[] = [];
  const asphaltColors: number[] = [];
  const asphaltAo: number[] = [];
  const asphaltWear: number[] = [];
  const asphaltIdx: number[] = [];
  const edgePos: number[] = [];
  const edgeIdx: number[] = [];
  const edgeOffsets: number[] = [];
  const edgeHalfWidth = 0.11;
  const edgeFilterMargin = 0.24;
  const edgeExtent = edgeHalfWidth + edgeFilterMargin;

  const colsPerRow = 5;
  const asphaltRepeats = Math.round(track.totalLength / roadRepeat);
  for (let i = 0; i <= n; i++) {
    const s = samples[i % n];
    const vCoord = i * asphaltRepeats / n;
    const hw = s.halfWidth;
    const groove = clamp(s.racingOffset, -hw + 2.2, hw - 2.2);
    const cornering = clamp(Math.abs(s.curvature) * 130, 0, 1);
    const grooveWidth = 1.46 + 0.45 * cornering;
    const offsets = [-hw, groove - grooveWidth, groove, groove + grooveWidth, hw];
    const lapAngle = 2 * Math.PI * (i % n) / n;
    const wear = 1 + 0.068 * Math.sin(lapAngle * 23 + 0.7) + 0.036 * Math.cos(lapAngle * 67 - 1.1);
    // Bake varied paving sections into the ribbon instead of evaluating them per pixel.
    const patch = 0.11 * smoothstep(0.28, 0.58, Math.sin(lapAngle * 19 + 0.4) * 0.7 + Math.cos(lapAngle * 43) * 0.35);

    for (let c = 0; c < colsPerRow; c++) {
      const off = offsets[c];
      asphaltPos.push(
        s.pos.x + s.right.x * off,
        s.pos.y + off * Math.sin(s.bankingRad) + TRACK_SURFACE_LIFTS.asphalt,
        s.pos.z + s.right.z * off
      );
      asphaltUvs.push(off / roadRepeat, vCoord);
      // Let trackWear.r drive crisp multi-streak curved rubber organically instead of a rigid vertex strip.
      const rubber = c === 2 ? 0.015 + 0.03 * cornering : 0;
      // Deeper baked contact occlusion along the outer edges where kerbs and barriers meet tarmac.
      const edgeAo = c === 0 || c === colsPerRow - 1 ? 0.80 : (c === 1 || c === colsPerRow - 2 ? 0.96 : 1);
      const shade = (1 - rubber) * wear * (1 + patch) * edgeAo;
      asphaltColors.push(shade, shade, shade * (1 - patch * 0.35));
      asphaltAo.push(edgeAo);
      asphaltWear.push(0.5 + off / s.width, i / n, c === 2 ? 0.45 + 0.40 * cornering : 0);
    }

    for (const side of [-1, 1]) {
      const center = side * (hw - edgeHalfWidth);
      for (const offset of [-edgeExtent, edgeExtent]) {
        const off = center + offset;
        edgePos.push(s.pos.x + s.right.x * off,
          s.pos.y + off * Math.sin(s.bankingRad) + TRACK_SURFACE_LIFTS.painted,
          s.pos.z + s.right.z * off);
        edgeOffsets.push(offset);
      }
    }
  }

  // CCW winding when viewed from +Y above: (r0+c, r1+c+1, r1+c) and (r0+c, r0+c+1, r1+c+1)
  for (let i = 0; i < n; i++) {
    for (const side of [0, 2]) {
      const a = i * 4 + side;
      // Clip both triangles against the pit instead of dropping two-metre spans.
      edgeIdx.push(a, a + 5, a + 4, a, a + 1, a + 5);
    }
    const r0 = i * colsPerRow;
    const r1 = (i + 1) * colsPerRow;
    for (let c = 0; c < colsPerRow - 1; c++) {
      asphaltIdx.push(r0 + c, r1 + c + 1, r1 + c);
      asphaltIdx.push(r0 + c, r0 + c + 1, r1 + c + 1);
    }
  }

  const asphaltGeom = new THREE.BufferGeometry();
  asphaltGeom.setAttribute('position', new THREE.Float32BufferAttribute(asphaltPos, 3));
  asphaltGeom.setAttribute('uv', new THREE.Float32BufferAttribute(asphaltUvs, 2));
  asphaltGeom.setAttribute('color', new THREE.Float32BufferAttribute(asphaltColors, 3));
  asphaltGeom.setAttribute('ao', new THREE.Float32BufferAttribute(asphaltAo, 1));
  asphaltGeom.setIndex(asphaltIdx);
  asphaltGeom.computeVertexNormals();

  const asphalt = createTrackAsphalt(roadMap, track, venue?.brakingPoints, roadScan?.normalMap ?? textures.asphaltNormalMap, roadScan?.roughnessMap);
  const asphaltMesh = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(asphaltGeom, asphalt.dry);
  asphaltGeom.addEventListener('dispose', asphalt.dispose);
  asphaltGeom.setAttribute('roadWear', new THREE.Float32BufferAttribute(asphaltWear, 3));
  asphaltMesh.name = 'GP asphalt';
  asphaltMesh.receiveShadow = true;
  const visibleEdges = clipSurface(edgePos, edgeIdx, (x, z) => outsidePit(x, z) - 0.06,
    [{ values: edgeOffsets, size: 1 }]);
  const edgeGeom = new THREE.BufferGeometry();
  edgeGeom.setAttribute('position', new THREE.Float32BufferAttribute(edgePos, 3));
  edgeGeom.setAttribute('edgeOffset', new THREE.Float32BufferAttribute(edgeOffsets, 1));
  edgeGeom.setIndex(visibleEdges);
  const edgeMaterial = new THREE.MeshStandardMaterial({
    color: 0xf6f6f1, roughness: 0.72, metalness: 0, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  // Integrate the paint stripe across the pixel so it stays visible as it gets narrower in the distance.
  edgeMaterial.customProgramCacheKey = () => 'paint-stripe';
  filterCarSpecular(edgeMaterial, shader => {
    paintGrain(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float edgeOffset;\nvarying float vEdgeOffset;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdgeOffset = edgeOffset;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vEdgeOffset;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float footprint = clamp(fwidth(vEdgeOffset), 0.0001, ${edgeFilterMargin * 2});
        float left = smoothstep(-0.5 * footprint, 0.5 * footprint, vEdgeOffset + ${edgeHalfWidth});
        float right = smoothstep(-0.5 * footprint, 0.5 * footprint, vEdgeOffset - ${edgeHalfWidth});
        diffuseColor.a *= left - right;
      `);
  });
  edgeGeom.computeVertexNormals();
  const edgePaint = new THREE.Mesh(edgeGeom, edgeMaterial);
  edgePaint.name = 'Track edge paint';
  edgePaint.receiveShadow = true;
  root.add(asphaltMesh, edgePaint);

  const sfStrip = buildFinishPaint(track, textures.chequeredMap, !!venue && !studio);
  const gridPaint = buildCircuitPaint(track, studio ? undefined : venue?.id);
  root.add(sfStrip, gridPaint);

  // 3. Solid 3D Beveled Painted Kerbs (Left & Right, CCW +Y UP)
  const details = venue ? districtMesh(venue.id, 'Runoff8') : undefined;
  const kerbProfile = getCircuitProfile(venue?.id).kerbs;
  let kerbMat: THREE.MeshStandardMaterial | undefined;
  if (track.kerbZones.length) {
    const kerbGeom = editedKerbGeometry(track, {primary:kerbProfile.primary, secondary:kerbProfile.secondary});
    const kerbMaps = getKerbSurfaceMaps();
    kerbMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: kerbMaps.map,
      bumpMap: kerbMaps.bumpMap,
      bumpScale: 0.028,
      roughness: 0.64,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    finishPaint(kerbMat);
    const kerbMesh = new THREE.Mesh(kerbGeom, kerbMat);
    kerbMesh.name = 'GP kerbs';
    kerbMesh.receiveShadow = true;
    root.add(kerbMesh);
    const gravel = buildKerbGravel(track,scans.gravel);
    if (gravel) root.add(gravel);
  }

  // 4. Runoff Aprons (Concrete / Gravel / Verge) + Safety Barriers (CCW +Y UP)
  const runoffPos: number[] = [];
  const runoffUvs: number[] = [];
  const runoffColors: number[] = [];
  const runoffCover: number[] = [];
  const runoffTurf: number[] = [];
  const runoffDir: number[] = [];
  const apronColor = new THREE.Color(0x666c68);
  const gravelColor = new THREE.Color(0xaa9675);
  const vergeEdgeColor = new THREE.Color(0x4d8224);
  const vergeColor = new THREE.Color(0x2f5b18);
  const turf = new THREE.Color();
  const runoffIdx: number[] = [];

  // Smoothly feather binary gravelLeft/gravelRight flags along the track (~±20 m)
  // so gravel traps blend organically into grass instead of snapping across one quad.
  const gravelWLeft = new Float32Array(n);
  const gravelWRight = new Float32Array(n);
  const gravelRadius = Math.min(n-1, Math.max(2, Math.round(14*n/track.totalLength)));
  for (let i = 0; i < n; i++) {
    let sumL = 0, sumR = 0, wt = 0;
    for (let k = -gravelRadius; k <= gravelRadius; k++) {
      const w = gravelRadius + 1 - Math.abs(k);
      const nb = samples[(i + k + n) % n];
      sumL += (nb.gravelLeft ? 1 : 0) * w;
      sumR += (nb.gravelRight ? 1 : 0) * w;
      wt += w;
    }
    gravelWLeft[i] = sumL / wt;
    gravelWRight[i] = sumR / wt;
  }

  // Pull the visual turf edge right next to the white line / kerb on grass sections
  // (like Zandvoort / Silverstone / Spa), while preserving full aprons at pit lane and painted escapes.
  const pavedStreet = venue?.region === 'city' || venue?.id === 'district-14';
  const rawEdgeL = new Float32Array(n);
  const rawEdgeR = new Float32Array(n);
  const rawBankL = new Float32Array(n);
  const rawBankR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    const nearPit = track.inPitSpan(s.s, 16);
    const curvWiden = smoothstep(0.006, 0.018, Math.abs(s.curvature)) * 0.14;
    for (const side of [-1, 1] as const) {
      // Multi-frequency deterministic edge meander so grass hugs the white line naturally
      // with subtle worn earth pockets instead of running in a ruler-straight line.
      const phase = side * 2.13;
      const organicLip = clamp(
        0.13
        + 0.09 * Math.sin(s.pos.x * 0.071 + s.pos.z * 0.053 + phase)
        + 0.06 * Math.cos(s.pos.x * 0.19 - s.pos.z * 0.16 - phase * 0.7)
        + 0.04 * Math.sin(s.s * 0.37 + phase * 1.9)
        + curvWiden,
        0.04,
        0.44,
      );
      const phys = track.apronWidth(s, side);
      const hasKerb = side < 0 ? s.kerbLeft : s.kerbRight;
      const gW = side < 0 ? gravelWLeft[i] : gravelWRight[i];
      // Preserve full paved runoff strictly at authored painted corner braking zones
      // so lush grass covers entire track sides everywhere outside painted escapes, gravel, pit lane, and city streets.
      const paintedEscape = isPaintedApron(venue?.id, s.s, side) || (track.wideAprons && phys > 4.8);
      const maxEdge = Math.max(0.12, (side < 0 ? -s.leftBarrier : s.rightBarrier) - s.halfWidth - 0.12);
      const authored = (side < 0 ? s.pavedLeft : s.pavedRight) !== undefined;
      const target = authored || pavedStreet || paintedEscape || nearPit ? phys : hasKerb ? (details ? kerbApronWidth(track, s, side) : track.kerbWidth + .05) : organicLip;
      const edge = Math.min(maxEdge, target);
      const bank = authored || pavedStreet || paintedEscape || nearPit ? 0 : Math.max(0, 1 - gW * 1.15);
      if (side < 0) { rawEdgeL[i] = edge; rawBankL[i] = bank; }
      else { rawEdgeR[i] = edge; rawBankR[i] = bank; }
    }
  }
  const edgeL = new Float32Array(n);
  const edgeR = new Float32Array(n);
  const bankL = new Float32Array(n);
  const bankR = new Float32Array(n);
  const smoothR = Math.min(n-1, Math.max(3, Math.round(12*n/track.totalLength)));
  for (let i = 0; i < n; i++) {
    let eL = 0, eR = 0, bL = 0, bR = 0, wt = 0;
    for (let k = -smoothR; k <= smoothR; k++) {
      const w = smoothR + 1 - Math.abs(k);
      const j = (i + k + n) % n;
      eL += rawEdgeL[j] * w; eR += rawEdgeR[j] * w;
      bL += rawBankL[j] * w; bR += rawBankR[j] * w;
      wt += w;
    }
    edgeL[i] = samples[i].pavedLeft === undefined ? eL / wt : rawEdgeL[i];
    edgeR[i] = samples[i].pavedRight === undefined ? eR / wt : rawEdgeR[i];
    bankL[i] = bL / wt; bankR[i] = bR / wt;
  }

  let shoulderPaint: THREE.MeshStandardMaterial | undefined;
  if (details && venue) {
    const { apron, faces, uv } = districtApron(track, venue.id, edgeL, edgeR);
    const paint = new THREE.BufferGeometry();
    paint.setIndex(clipSurface(apron, faces, outsidePit, [{ values: uv, size: 2 }]));
    paint.setAttribute('position', new THREE.Float32BufferAttribute(apron, 3));
    paint.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    paint.computeVertexNormals();
    // The GLB material expects its original COLOR_0. Our curved replacement
    // has only UVs, so use the texture without the absent vertex multiplier.
    shoulderPaint = new THREE.MeshStandardMaterial({
      map: (details.material as THREE.MeshStandardMaterial).map, roughness: 0.82,
    });
    finishPaint(shoulderPaint);
    const strips = new THREE.Mesh(paint, shoulderPaint);
    strips.receiveShadow = true;
    strips.name = 'District runoff';
    root.add(strips);
  }

  // Non-uniform transverse spacing concentrates smooth vertices right at the curved grass lip.
  const VERGE_T = [0, 0.06, 0.16, 0.34, 0.58, 0.80, 1.0] as const;
  // Follow the same two metre banking limit as the wheel contact surface.
  const dust = new THREE.Color(0x6e5c40);
  const spans = [6, 2, 2, 6];
  const runCols = spans.reduce((sum, span) => sum + span + 1, 0);
  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const s = samples[idx];
    const hw = s.halfWidth;
    const lBar = s.leftBarrier;
    const rBar = s.rightBarrier;
    const leftApron = Math.max(lBar + 0.20, -hw - edgeL[idx]);
    const rightApron = Math.min(rBar - 0.20, hw + edgeR[idx]);
    const offsets = [lBar, leftApron, leftApron, -hw, hw, rightApron, rightApron, rBar];
    const bank = Math.sin(s.bankingRad);
    const lapFrac = i / n;
    const cornerScuff = smoothstep(0.004, 0.018, Math.abs(s.curvature));
    for (let strip = 0; strip < spans.length; strip++) {
      const subdivisions = spans[strip];
      const from = offsets[strip * 2];
      const to = offsets[strip * 2 + 1];
      const bankFrom = clamp(from, -hw - 2, hw + 2) * bank;
      const bankTo = clamp(to, -hw - 2, hw + 2) * bank;
      const left = strip < 2;
      const isVerge = strip === 0 || strip === 3;
      const gravelW = left ? gravelWLeft[idx] : gravelWRight[idx];
      const apron = left ? -leftApron - hw : rightApron - hw;
      const vergeSpan = Math.max(1.0, (left ? -lBar : rBar) - hw - apron);
      const bankStrength = left ? bankL[idx] : bankR[idx];
      for (let col = 0; col <= subdivisions; col++) {
        const bankBreak = apron > 2 ? 2 / apron : 0.5;
        const t = isVerge
          ? (strip === 0 ? 1 - VERGE_T[subdivisions - col] : VERGE_T[col])
          : col === 1 ? (left ? 1 - bankBreak : bankBreak) : col / subdivisions;
        const off = THREE.MathUtils.lerp(from, to, t);
        const wx = s.pos.x + s.right.x * off;
        const wz = s.pos.z + s.right.z * off;
        const distance = Math.abs(off) - hw;
        const distFromGrass = Math.max(0, distance - apron);
        const outer = clamp(distFromGrass / vergeSpan, 0, 1);
        const pitGap = outsidePit(wx, wz);
        const goreGap = pitMergeClearance(track, wx, wz);

        // Sculpted rolling earth bank: tarmac sits slightly recessed inside natural curved turf
        // (never a plain flat plane or straight vertical cut, never overlapping asphalt, and tucked
        // cleanly at the barrier foot so lower rails and Tecpro/tyre rows stay fully visible).
        let bankLift = 0;
        const nearOpening = track.isPitRoadOpening(wx, wz);
        if (isVerge && bankStrength > 0.001 && pitGap >= PIT_SHOULDER_M + 1.5 && !nearOpening && goreGap >= 3.0) {
          const pitFade = smoothstep(PIT_SHOULDER_M + 1.5, PIT_SHOULDER_M + 5.0, pitGap);
          bankLift = vergeBankLift(distFromGrass, vergeSpan, outer, wx, wz, bankStrength, pitFade);
        }

        let wy = (Math.abs(off) > hw && pitGap < PIT_SHOULDER_M
          ? track.queryGround(wx, wz, s.s).groundY
          : s.pos.y + (isVerge ? THREE.MathUtils.lerp(bankFrom, bankTo, t) : clamp(off,-hw-2,hw+2)*bank) + bankLift) + TRACK_SURFACE_LIFTS.runoff;
        if (pitGap < 2.2 || nearOpening || goreGap < 1.2) {
          wy -= 0.08 * (1 - smoothstep(0.0, 2.2, Math.min(pitGap, Math.max(0, goreGap))));
        }
        runoffPos.push(wx, wy, wz);
        runoffUvs.push(wx * 0.22, wz * 0.22);

        runoffTurf.push(distance - apron, lapFrac, outer, pavedStreet ? 0 : cornerScuff * (1 - gravelW));
        runoffDir.push(s.tangent.x, s.tangent.z);

        if (pavedStreet || !isVerge) {
          apronColor.toArray(runoffColors, runoffColors.length);
          runoffCover.push(0, 0);
        } else {
          // On tight grass edges, transition right over a crisp organic sandy soil crease beside the white line.
          const authored = (left ? s.pavedLeft : s.pavedRight) !== undefined;
          const fadeWidth = Math.min(apron, authored ? 0.12 : bankStrength > 0.2 ? 0.36 : 3.2);
          const start = Math.max(0, apron - fadeWidth);
          const blend = smoothstep(start, apron + (bankStrength > 0.2 ? 0.16 : 0.015), distance);
          const grassW = (1 - gravelW) * blend * (0.85 + outer * 0.15);
          const soilW = scans.gravel
            ? gravelW * blend
            : blend * (0.08 + outer * 0.14);
          turf.copy(vergeEdgeColor).lerp(vergeColor, outer).lerp(gravelColor, gravelW);
          turf.lerp(dust, 1 - blend).lerp(apronColor, 1 - smoothstep(start - 0.01, start + Math.max(0.25, fadeWidth * 0.5), distance));
          turf.toArray(runoffColors, runoffColors.length);
          runoffCover.push(grassW, soilW);
        }
      }
    }
  }

  for (let i = 0; i < n; i++) {
    let r0 = i * runCols;
    for (const subdivisions of spans) {
      for (let col = 0; col < subdivisions; col++) {
        const a = r0 + col;
        const b = a + runCols;
        runoffIdx.push(a, b + 1, b, a, a + 1, b + 1);
      }
      r0 += subdivisions + 1;
    }
  }

  const visibleRunoff = clipSurface(
    runoffPos,
    runoffIdx,
    (x, z) => Math.min(outsidePit(x, z) - 0.95, pitMergeClearance(track, x, z) - 0.15),
    [
    { values: runoffUvs, size: 2 },
    { values: runoffColors, size: 3 },
    { values: runoffCover, size: 2 },
    { values: runoffTurf, size: 4 },
    { values: runoffDir, size: 2 },
  ]);
  const runoffGeom = new THREE.BufferGeometry();
  runoffGeom.setAttribute('position', new THREE.Float32BufferAttribute(runoffPos, 3));
  runoffGeom.setAttribute('uv', new THREE.Float32BufferAttribute(runoffUvs, 2));
  runoffGeom.setAttribute('color', new THREE.Float32BufferAttribute(runoffColors, 3));
  runoffGeom.setAttribute('groundCover', new THREE.Float32BufferAttribute(runoffCover, 2));
  runoffGeom.setAttribute('turfFrame', new THREE.Float32BufferAttribute(runoffTurf, 4));
  runoffGeom.setAttribute('turfDir', new THREE.Float32BufferAttribute(runoffDir, 2));
  runoffGeom.setIndex(visibleRunoff);
  runoffGeom.computeVertexNormals();
  const turfOptions = resolveTurfOptions(venue?.id, club?.terrain, Boolean(landscape), track.totalLength);
  const runoffMesh = new THREE.Mesh(runoffGeom, createGroundMaterial(cover, undefined, venue?.id === 'red-bull-ring', false, turfOptions));
  runoffMesh.name = 'GP runoff';
  runoffMesh.receiveShadow = true;
  root.add(runoffMesh);

  return {textures, roadMap, venue, samples, n, outsidePit, asphaltGeom, asphaltMesh, asphalt, edgeMaterial,
    gridPaint, sfStrip, kerbMat, shoulderPaint, runoffGeom, runoffMesh, turfOptions, pavedStreet,
    gravelWLeft, gravelWRight, bankL, bankR, edgeL, edgeR, VERGE_T, runCols};
}

export function buildFinishPaint(track: TrackSpline, chequeredMap: THREE.Texture, district: boolean) {
  const sfSample = track.getSampleAtS(0);
  const stripe = district ? sharedMarking('FinishStripe') : undefined;
  if (stripe) {
    const finish = new THREE.Mesh(stripe.geometry, (stripe.material as THREE.MeshStandardMaterial).clone());
    const right = new THREE.Vector3().copy(sfSample.right).normalize();
    const up = new THREE.Vector3().copy(sfSample.normal).normalize();
    const back = new THREE.Vector3().crossVectors(right, up).normalize();
    finish.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, back));
    finish.scale.x = (sfSample.width - 0.5) / 15.84;
    finish.position.set(sfSample.pos.x, sfSample.pos.y + 0.032, sfSample.pos.z);
    finish.material.polygonOffset = true;
    finish.material.polygonOffsetFactor = -2;
    finish.material.polygonOffsetUnits = -2;
    finish.receiveShadow = true;
    finish.name = 'Start / finish paint';
    return finish;
  }
  // Build a spline-conforming ribbon so the checkered line hugs banked/crested roads cleanly.
  const halfLen = 0.42;
  const cols = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const sOffsets = [-halfLen, halfLen];
  for (let r = 0; r < 2; r++) {
    const frame = track.getInterpolatedAtS(sOffsets[r]);
    const hw = frame.sample.halfWidth - 0.22;
    const bankSin = Math.sin(frame.sample.bankingRad);
    for (let c = 0; c <= cols; c++) {
      const t = c / cols;
      const off = THREE.MathUtils.lerp(-hw, hw, t);
      positions.push(
        frame.pos.x + frame.right.x * off,
        frame.pos.y + off * bankSin + TRACK_SURFACE_LIFTS.painted + 0.008,
        frame.pos.z + frame.right.z * off,
      );
      uvs.push(t, r);
    }
  }
  const stride = cols + 1;
  for (let c = 0; c < cols; c++) {
    indices.push(c, stride + c + 1, stride + c, c, c + 1, stride + c + 1);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    map: chequeredMap,
    roughness: 0.55,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const finish = new THREE.Mesh(geom, mat);
  finish.receiveShadow = true;
  finish.name = 'Start / finish paint';
  return finish;
}

export function buildStartGantry(track: TrackSpline, name: string, accent: string, distance = 0) {
  const sfSample = track.getSampleAtS(distance);
  const finishYaw = Math.atan2(-sfSample.tangent.x, -sfSample.tangent.z);
  const gantry = new THREE.Group();
  gantry.name = 'Start / finish gantry';
  gantry.position.copy(sfSample.pos);
  gantry.rotation.y = finishYaw;

  const postOffset = Math.max(sfSample.halfWidth + 2.8, Math.max(-sfSample.leftBarrier, sfSample.rightBarrier) + 0.9);
  const clearY = 6.25;
  const trussH = 2.45;
  const trussDepth = 1.95;
  const halfD = trussDepth * 0.5;
  const topY = clearY + trussH;

  const steelMat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.62, roughness: 0.42 });
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x16191d, metalness: 0.35, roughness: 0.68 });
  const matrices: THREE.Matrix4[] = [];
  const colors: THREE.Color[] = [];
  const pose = new THREE.Object3D();
  const unitA = new THREE.Vector3();
  const unitB = new THREE.Vector3();
  const deltaVec = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  const qTemp = new THREE.Quaternion();

  const pushBox = (w: number, h: number, d: number, x: number, y: number, z: number, tint: number) => {
    pose.position.set(x, y, z);
    pose.rotation.set(0, 0, 0);
    pose.scale.set(w, h, d);
    pose.updateMatrix();
    matrices.push(pose.matrix.clone());
    colors.push(new THREE.Color(tint));
  };
  const pushStrut = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, thick: number, tint: number) => {
    unitA.set(ax, ay, az);
    unitB.set(bx, by, bz);
    deltaVec.subVectors(unitB, unitA);
    const len = deltaVec.length();
    if (len < 0.04) return;
    qTemp.setFromUnitVectors(upVec, deltaVec.divideScalar(len));
    pose.position.copy(unitA).add(unitB).multiplyScalar(0.5);
    pose.quaternion.copy(qTemp);
    pose.scale.set(thick, len, thick);
    pose.updateMatrix();
    matrices.push(pose.matrix.clone());
    colors.push(new THREE.Color(tint));
  };

  const steelDark = 0x262e38;
  const steelMid = 0x3f4c59;
  const steelTrim = 0x9aa8b4;
  const concrete = 0x99958c;
  const hazard = 0xe8b824;

  // Grounded twin 4-chord cross-braced lattice truss towers outside track runoff
  for (const side of [-1, 1]) {
    const cx = postOffset * side;
    pushBox(1.85, 1.45, trussDepth + 1.05, cx, 0.08, 0, concrete);
    pushBox(1.94, 0.24, trussDepth + 1.12, cx, 0.56, 0, hazard);
    pushBox(1.62, 0.16, trussDepth + 0.72, cx, 0.88, 0, steelDark);
    const tx0 = cx - 0.58;
    const tx1 = cx + 0.58;
    const tBot = 0.92;
    const tTop = topY + 0.65;
    const tH = tTop - tBot;
    for (const px of [tx0, tx1]) {
      for (const pz of [-halfD, halfD]) {
        pushBox(0.22, tH, 0.22, px, tBot + tH * 0.5, pz, steelDark);
      }
    }
    const tiers = 4;
    for (let lv = 0; lv <= tiers; lv++) {
      const y = tBot + (tH * lv) / tiers;
      for (const pz of [-halfD, halfD]) pushBox(1.32, 0.12, 0.14, cx, y, pz, steelMid);
      for (const px of [tx0, tx1]) pushBox(0.14, 0.12, trussDepth + 0.08, px, y, 0, steelMid);
      if (lv < tiers) {
        const yN = tBot + (tH * (lv + 1)) / tiers;
        for (const pz of [-halfD, halfD]) {
          pushStrut(tx0, y, pz, tx1, yN, pz, 0.08, steelMid);
          pushStrut(tx1, y, pz, tx0, yN, pz, 0.08, steelMid);
        }
        for (const px of [tx0, tx1]) {
          pushStrut(px, y, -halfD, px, yN, halfD, 0.08, steelMid);
          pushStrut(px, y, halfD, px, yN, -halfD, 0.08, steelMid);
        }
      }
    }
    pushBox(1.75, 0.22, trussDepth + 0.45, cx, tTop + 0.1, 0, steelTrim);
  }

  // Open steel Warren space-frame truss bridge spanning full track width + service catwalk & railings
  const fullSpan = postOffset * 2 + 1.3;
  for (const pz of [-halfD, halfD]) {
    pushBox(fullSpan, 0.24, 0.24, 0, clearY, pz, steelDark);
    pushBox(fullSpan, 0.24, 0.24, 0, topY, pz, steelDark);
    // Catwalk top & mid safety rails along rear side
    if (pz < 0) {
      pushBox(fullSpan - 0.8, 0.06, 0.06, 0, clearY + 1.12, pz - 0.52, steelTrim);
      pushBox(fullSpan - 0.8, 0.05, 0.05, 0, clearY + 0.58, pz - 0.52, steelTrim);
    }
  }
  pushBox(fullSpan - 0.5, 0.10, trussDepth + 0.95, 0, clearY + 0.05, -0.35, 0x3b444c);
  const bays = Math.max(8, Math.round(fullSpan / 2.6));
  const bayW = fullSpan / bays;
  for (let b = 0; b <= bays; b++) {
    const bx = -fullSpan * 0.5 + b * bayW;
    for (const pz of [-halfD, halfD]) {
      pushBox(0.11, trussH, 0.11, bx, clearY + trussH * 0.5, pz, steelMid);
    }
    pushBox(0.12, 0.12, trussDepth + 0.1, bx, clearY, 0, steelDark);
    pushBox(0.12, 0.12, trussDepth + 0.1, bx, topY, 0, steelMid);
    if (b < bays) {
      const bxN = bx + bayW;
      for (const pz of [-halfD, halfD]) {
        if (b % 2 === 0) pushStrut(bx, clearY, pz, bxN, topY, pz, 0.085, steelTrim);
        else pushStrut(bx, topY, pz, bxN, clearY, pz, 0.085, steelTrim);
      }
      pushStrut(bx, topY, -halfD, bxN, topY, halfD, 0.065, steelMid);
    }
    if (b > 0 && b < bays && b % 2 === 0) {
      pushBox(0.05, 1.12, 0.05, bx, clearY + 0.61, -halfD - 0.52, steelTrim);
    }
  }

  // Dual-sided framed circuit fascia boards & overhead floodlight hood bar
  const signW = Math.max(10, postOffset * 1.84);
  const signH = 1.72;
  const signY = clearY + trussH * 0.52;
  for (const faceZ of [-1, 1]) {
    const zF = faceZ * (halfD + 0.16);
    pushBox(signW + 0.42, signH + 0.28, 0.14, 0, signY, zF, steelDark);
    pushBox(signW + 0.52, 0.11, 0.24, 0, signY + signH * 0.5 + 0.17, zF + faceZ * 0.05, steelTrim);
    pushBox(signW + 0.52, 0.11, 0.22, 0, signY - signH * 0.5 - 0.17, zF + faceZ * 0.04, steelTrim);
  }
  // Overhead broadcast camera & timing sensor bar on top chord
  for (const camX of [-4.2, 0, 4.2]) {
    pushBox(0.32, 0.28, 0.62, camX, topY + 0.30, halfD - 0.15, steelDark);
    pushBox(0.14, 0.14, 0.26, camX, topY + 0.30, halfD + 0.25, steelTrim);
  }

  const bridge = new THREE.InstancedMesh(new THREE.BoxGeometry(), steelMat, matrices.length);
  for (let i = 0; i < matrices.length; i++) {
    bridge.setMatrixAt(i, matrices[i]);
    bridge.setColorAt(i, colors[i]);
  }
  bridge.castShadow = true;
  bridge.receiveShadow = true;
  bridge.computeBoundingSphere();
  bridge.name = 'Start gantry steelwork';

  const signTex = createCircuitSign(name, '#f2f5f3', accent);
  const bannerMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.42, metalness: 0.08 });
  const frontBanner = new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), bannerMat);
  frontBanner.position.set(0, signY, halfD + 0.25);
  const rearBanner = new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), bannerMat);
  rearBanner.position.set(0, signY, -halfD - 0.25);
  rearBanner.rotation.y = Math.PI;
  gantry.add(bridge, frontBanner, rearBanner);

  // Authentic hooded 5-column FIA Grade 1 starting light pods suspended underneath the truss
  const housingBack = new THREE.Mesh(new THREE.BoxGeometry(5.1, 0.22, 0.44), housingMat);
  housingBack.position.set(0, clearY - 0.12, halfD - 0.25);
  housingBack.castShadow = true;
  gantry.add(housingBack);

  const startingLightMats: THREE.MeshBasicMaterial[] = [];
  const podBox = new THREE.BoxGeometry(0.68, 1.04, 0.46);
  const visorGeo = new THREE.BoxGeometry(0.66, 0.06, 0.32);
  const lensGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.08, 14);
  const greenOffMat = new THREE.MeshBasicMaterial({ color: 0x092413 });
  for (let p = 0; p < 5; p++) {
    const px = (p - 2) * 0.92;
    const casing = new THREE.Mesh(podBox, housingMat);
    casing.position.set(px, clearY - 0.62, halfD - 0.12);
    casing.castShadow = true;
    const visorTop = new THREE.Mesh(visorGeo, housingMat);
    visorTop.position.set(px, clearY - 0.24, halfD + 0.18);
    const visorMid = new THREE.Mesh(visorGeo, housingMat);
    visorMid.position.set(px, clearY - 0.64, halfD + 0.18);
    gantry.add(casing, visorTop, visorMid);

    const mat = new THREE.MeshBasicMaterial({ color: 0x280505 });
    startingLightMats.push(mat);
    for (const ly of [clearY - 0.44, clearY - 0.82]) {
      const pod = new THREE.Mesh(lensGeo, mat);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(px, ly, halfD + 0.12);
      gantry.add(pod);
    }
  }
  // Flanking green/race-status pods at the edges of the central light cluster
  for (const sx of [-3.15, 3.15]) {
    const statusBox = new THREE.Mesh(new THREE.BoxGeometry(0.60, 0.72, 0.40), housingMat);
    statusBox.position.set(sx, clearY - 0.50, halfD - 0.12);
    statusBox.castShadow = true;
    const statusLens = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 12), greenOffMat);
    statusLens.rotation.x = Math.PI / 2;
    statusLens.position.set(sx, clearY - 0.50, halfD + 0.09);
    gantry.add(statusBox, statusLens);
  }
  // Repeat pole light mounted on the left verge for low cockpit / halo visibility
  const repX = -postOffset + 0.95;
  const repPole = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.3, 0.12), housingMat);
  repPole.position.set(repX, 1.65, 0.4);
  repPole.castShadow = true;
  const repPod = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.90, 0.34), housingMat);
  repPod.position.set(repX, 3.35, 0.4);
  repPod.castShadow = true;
  gantry.add(repPole, repPod);
  for (const ry of [3.55, 3.15]) {
    const rl = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.06, 10), startingLightMats[2]);
    rl.rotation.x = Math.PI / 2;
    rl.position.set(repX, ry, 0.58);
    gantry.add(rl);
  }

  return { gantry, startingLightMats };
}

export function addPitLane(root: THREE.Group, track: TrackSpline, asphaltMap: THREE.Texture, concreteMap: THREE.Texture,
  concreteNormalMap: THREE.Texture, terrain: ValleyTerrain, isOccupied?: (x: number, z: number) => boolean,
  venue?: SpaLandscape['profile']): { pitMat: THREE.MeshStandardMaterial; apronMat: THREE.MeshStandardMaterial; shoulderMat: THREE.MeshStandardMaterial; paintMats: THREE.MeshStandardMaterial[] } | undefined {
  const { path, halfWidth, wall } = track.pitLane;
  if (!path || !halfWidth || !wall) return;
  const positions: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  const paintPositions: number[] = [];
  const paintIndices: number[] = [];
  const blendPositions: number[] = [];
  const blendIndices: number[] = [];
  const boxPositions: number[] = [];
  const boxIndices: number[] = [];
  const shoulderPositions: number[] = [];
  const shoulderUV: number[] = [];
  const shoulderIndices: number[] = [];
  const apronPositions: number[] = [];
  const apronUV: number[] = [];
  const apronIndices: number[] = [];
  const cols = 11;
  const length = track.pitLength;
  const steps = Math.ceil(length / 0.8);
  const box = track.pitLane.boxOffset ?? PIT_BOX_OFFSET;
  const serviceHalfWidth = track.pitLane.boxHalfWidth ?? 1.55;
  const divider = box - serviceHalfWidth - 0.17;
  const first = track.getPitBoxDistance(0);
  const last = track.getPitBoxDistance(TEAMS.length - 1);

  const roadEdge = (x: number, z: number): number => {
    const grade = track.queryGround(x, z, undefined, 0);
    return Math.abs(grade.trackOffset) - grade.trackHalfWidth;
  };
  for (let i = 0; i <= steps; i++) {
    const distance = i * length / steps;
    const laneWidth = track.getPitLaneHalfWidth(distance);
    const rightWidth = track.getPitApronWidth(distance);
    const frontage = isOccupied
      ? THREE.MathUtils.smoothstep(distance, first - 36, first - 12) *
        (1 - THREE.MathUtils.smoothstep(distance, last + 10, last + 29))
      : 0;
    const laneEdge = Math.min(rightWidth, THREE.MathUtils.lerp(laneWidth, divider, frontage));
    const addVertex = (target: number[], offset: number, paintLift = 0) => {
      const { position: { x, z } } = track.getPitStation(distance, track.pitSide * offset)!;
      const grade = track.queryGround(x, z, undefined, 0);
      const y = grade.groundY + THREE.MathUtils.lerp(TRACK_SURFACE_LIFTS.asphalt, TRACK_SURFACE_LIFTS.pitlane, grade.pitGradeBlend);
      target.push(x, y + paintLift, z);
    };
    for (let c = 0; c < cols; c++) {
      const offset = THREE.MathUtils.lerp(-laneWidth, laneEdge, c / (cols - 1));
      addVertex(positions, offset);
      uv.push(offset * 0.2, distance * 0.2);
    }
    for (let col = 0; col < 6; col++) {
      const offset = THREE.MathUtils.lerp(laneEdge, rightWidth, col / 5);
      addVertex(apronPositions, offset);
      apronUV.push(offset * 0.17, distance * 0.17);
    }
    for (const offset of [-laneWidth, -laneWidth + 0.16, laneWidth - 0.19, laneWidth - 0.05]) {
      addVertex(paintPositions, offset, 0.009);
    }
    for (const side of [-1, 1]) {
      const near = side * ((side > 0 ? rightWidth : laneWidth) - 0.05);
      addVertex(shoulderPositions, near, -0.013);
      shoulderUV.push(0, distance * 0.25);
      const edgeY = shoulderPositions.at(-2)!;
      for (const t of [0.16, 0.36, 0.61, 0.82, 1]) {
        const offset = near + side * t * PIT_SHOULDER_M;
        const { position: { x, z } } = track.getPitStation(distance, track.pitSide * offset)!;
        const soil = terrain.heightAt(x, z);
        const falloff = THREE.MathUtils.smoothstep(t, 0, 1);
        let y = THREE.MathUtils.lerp(edgeY - 0.10 * t, soil - 0.04, falloff);
        if (side < 0 && (track.isPitRoadOpening(x, z) || pitMergeClearance(track, x, z) < 1.2)) {
          // Keep pit shoulders cleanly tucked below the dark merge asphalt apron (zero grey blotch beside attenuator).
          y -= 0.14;
        } else if (side < 0 && track.pitLane.tightRunoff) {
          const gp = track.queryVisualGround(x, z);
          const beyondEdge = Math.abs(gp.trackOffset) - track.getSampleAtS(gp.trackS).halfWidth;
          if (gp.surface !== 'pitlane' && beyondEdge < 4.2) {
            // The shoulder on the GP side must meet the verge below the paved apron.
            const overlap = 1 - THREE.MathUtils.smoothstep(beyondEdge, 3.2, 4.2);
            y -= Math.max(0, y - gp.groundY + 0.025) * overlap;
          }
        }
        shoulderPositions.push(x, y, z);
        shoulderUV.push(t * PIT_SHOULDER_M * 0.25, distance * 0.25);
      }
      if (i === 0) continue;
      for (let j = 0; j < 5; j++) {
        const c = (i - 1) * 12 + (side === 1 ? 6 + j : j);
        if (side > 0) shoulderIndices.push(c, c + 13, c + 12, c, c + 1, c + 13);
        else shoulderIndices.push(c, c + 12, c + 13, c, c + 13, c + 1);
      }
    }
    if (i === 0) continue;
    for (let col = 0; col < 5; col++) {
      const j = (i - 1) * 6 + col;
      apronIndices.push(j, j + 7, j + 6, j, j + 1, j + 7);
    }
    for (let c = 0; c < cols - 1; c++) {
      const j = (i - 1) * cols + c;
      indices.push(j, j + cols + 1, j + cols, j, j + 1, j + cols + 1);
    }
    const k = (i - 1) * 4;
    paintIndices.push(k, k + 5, k + 4, k, k + 1, k + 5);
    // The garage apron opens onto the fast lane. Its dashed separator is
    // painted below, leaving the bay approaches open.
    if (rightWidth < halfWidth + 0.20 && track.getPitApronWidth(distance - length / steps) < halfWidth + 0.20) {
      paintIndices.push(k + 2, k + 7, k + 6, k + 2, k + 3, k + 7);
    }
  }
  const paintVertex = (s: number, offset: number, vertices: number[]) => {
    const { position: { x, z } } = track.getPitStation(s, track.pitSide * offset)!;
    vertices.push(x, track.queryVisualGround(x, z).groundY + 0.009, z);
  };
  const paintRect = (from: number, to: number, left: number, right: number,
    vertices = paintPositions, faces = paintIndices) => {
    const steps = Math.ceil((Math.min(to, length) - Math.max(from, 0)) / 1.5);
    if (steps < 1) return;
    for (let i = 0; i <= steps; i++) {
      const distance = THREE.MathUtils.lerp(Math.max(0, from), Math.min(length, to), i / steps);
      const index = vertices.length / 3;
      for (const offset of [left, right]) paintVertex(distance, offset, vertices);
      if (i > 0) faces.push(index - 2, index + 1, index, index - 2, index - 1, index + 1);
    }
  };
  const arrowPositions: number[] = [];
  const arrowIndices: number[] = [];
  const speedControl = track.pitLane.speedControl;
  if (speedControl) {
    const [start, end] = speedControl;
    const startHalf = track.getPitLaneHalfWidth(start);
    const endHalf = track.getPitLaneHalfWidth(end);
    paintRect(start, start + 0.45, -startHalf + 0.12, startHalf - 0.12);
    paintRect(end, end + 0.45, -endHalf + 0.12, endHalf - 0.12);
    // Crisp continuous pit-entry blend line separating main road from diverging pit entry.
    paintRect(Math.min(18, start * 0.25), start,
      PIT_BLEND_LINE_OFFSET - PIT_BLEND_LINE_HALF_WIDTH,
      PIT_BLEND_LINE_OFFSET + PIT_BLEND_LINE_HALF_WIDTH, blendPositions, blendIndices);
    for (let s = 26; s < start - 12; s += 16) {
      const base = arrowPositions.length / 3;
      const outline = [[0, -0.20], [0, 0.20], [1.55, 0.20], [1.55, 0.91],
        [2.95, 0], [1.55, -0.91], [1.55, -0.20]];
      for (const [along, offset] of outline) paintVertex(s + along, offset, arrowPositions);
      for (const i of [0, 1, 2, 0, 2, 6, 6, 2, 4, 2, 3, 4, 6, 4, 5]) arrowIndices.push(base + i);
    }
    const merge = track.pitLane.mergeS ?? length - 20;
    paintRect(end, merge, PIT_BLEND_LINE_OFFSET - PIT_BLEND_LINE_HALF_WIDTH,
      PIT_BLEND_LINE_OFFSET + PIT_BLEND_LINE_HALF_WIDTH, blendPositions, blendIndices);
  }
  const layout = track.pitLane.boxes;
  if (layout) {
    for (let s = first - 23; s < last + 12; s += 5.5) {
      paintRect(s, s + 3, divider - 0.08, divider + 0.08);
    }
  }
  paintPitBoxes(track, (from, to, left, right) => paintRect(from, to, left, right, boxPositions, boxIndices));
  const clearOfGp = (x: number, z: number) => roadEdge(x, z) + 0.035;
  const paintClearance = (x: number, z: number) => {
    const grade = track.queryGround(x, z, undefined, 0);
    const seam = Math.abs(grade.trackOffset) - grade.trackHalfWidth;
    const wallRange = track.inPitWall(grade.trackS);
    const wallGap = wallRange ? Math.abs(track.pitSide * grade.trackOffset - grade.trackHalfWidth - wall.shoulderM) - PIT_WALL_WIDTH / 2 - 0.08 : Infinity;
    return Math.min(seam, wallGap, isOccupied?.(x, z) ? -1 : Infinity);
  };
  // Extend the seam a few centimetres under the main ribbon to close numerical gaps.
  const visibleRoad = clipSurface(positions, indices, clearOfGp, [{ values: uv, size: 2 }]);
  const visiblePaint = clipSurface(paintPositions, paintIndices, paintClearance);
  const road = new THREE.BufferGeometry();
  // Keep the tiny seam under the GP surface so the two layers cannot flicker.
  const tuckUnderGp = (vertices: number[]) => {
    for (let i = 0; i < vertices.length; i += 3) {
      vertices[i + 1] -= 0.022 * (1 - smoothstep(-0.03, 0.04, roadEdge(vertices[i], vertices[i + 2])));
    }
  };
  // Mirroring the lateral coordinate reverses face winding.
  const orient = (faces: number[]) => {
    if (track.pitSide < 0) for (let i=0; i<faces.length; i+=3) {
      const first = faces[i]; faces[i] = faces[i+1]; faces[i+1] = first;
    }
    return faces;
  };
  tuckUnderGp(positions);
  road.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  road.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  road.setIndex(orient(visibleRoad));
  road.computeVertexNormals();
  const pitMat = new THREE.MeshStandardMaterial({ color: 0xd0d4d8, map: asphaltMap, roughness: 0.90, metalness: 0.0 });
  if (scans.asphalt_pit) Object.assign(pitMat, scans.asphalt_pit).normalScale.setScalar(0.42);
  const pit = new THREE.Mesh(road, pitMat);
  pit.receiveShadow = true;
  pit.name = 'Mapped Spa pit lane';
  const apronGeometry = new THREE.BufferGeometry();
  const visibleApron = clipSurface(apronPositions, apronIndices,
    (x, z) => isOccupied?.(x, z) ? -1 : clearOfGp(x, z), [{ values: apronUV, size: 2 }]);
  tuckUnderGp(apronPositions);
  apronGeometry.setAttribute('position', new THREE.Float32BufferAttribute(apronPositions, 3));
  apronGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(apronUV, 2));
  apronGeometry.setIndex(orient(visibleApron));
  apronGeometry.computeVertexNormals();
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0xc6cacd, map: concreteMap, roughness: 0.90, normalMap: concreteNormalMap, normalScale: new THREE.Vector2(0.85, 0.85),
  });
  if (scans.asphalt_pit) Object.assign(apronMat, scans.asphalt_pit).normalScale.setScalar(0.42);
  const apron = new THREE.Mesh(apronGeometry, apronMat);
  apron.name = 'Paved garage apron';
  apron.receiveShadow = true;
  const paint = new THREE.BufferGeometry();
  paint.setAttribute('position', new THREE.Float32BufferAttribute(paintPositions, 3));
  paint.setIndex(orient(visiblePaint));
  const markings = new THREE.Mesh(paint, new THREE.MeshStandardMaterial({
    color: 0xebece6, roughness: 0.76,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  finishPaint(markings.material);
  markings.name = 'Pit lane markings';
  const servicePaint = new THREE.BufferGeometry();
  servicePaint.setIndex(orient(clipSurface(boxPositions, boxIndices, paintClearance)));
  servicePaint.setAttribute('position', new THREE.Float32BufferAttribute(boxPositions, 3));
  const serviceMarkings = new THREE.Mesh(servicePaint, new THREE.MeshStandardMaterial({
    color: 0xffc51b, roughness: 0.76,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
  serviceMarkings.name = 'Team pit box markings';
  const blend = new THREE.BufferGeometry();
  blend.setIndex(orient(clipSurface(blendPositions, blendIndices, paintClearance)));
  blend.setAttribute('position', new THREE.Float32BufferAttribute(blendPositions, 3));
  const blendLine = new THREE.Mesh(blend, markings.material);
  blendLine.name = 'Pit exit blend line';
  const shoulderGeometry = new THREE.BufferGeometry();
  const visibleShoulders = clipSurface(shoulderPositions, shoulderIndices,
    (x, z) => isOccupied?.(x, z) ? -1 : roadEdge(x, z) + 0.02, [{ values: shoulderUV, size: 2 }]);
  shoulderGeometry.setAttribute('position', new THREE.Float32BufferAttribute(shoulderPositions, 3));
  shoulderGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(shoulderUV, 2));
  shoulderGeometry.setIndex(orient(visibleShoulders));
  shoulderGeometry.computeVertexNormals();
  const shoulderMat = new THREE.MeshStandardMaterial({
    color: 0x8a8c84,
    map: concreteMap,
    normalMap: concreteNormalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.94,
    metalness: 0.0,
  });
  const shoulders = new THREE.Mesh(shoulderGeometry, shoulderMat);
  shoulders.name = 'Pit lane foundations and shoulders';
  shoulders.receiveShadow = true;
  const arrows = new THREE.BufferGeometry();
  arrows.setIndex(clipSurface(arrowPositions, arrowIndices, paintClearance));
  arrows.setAttribute('position', new THREE.Float32BufferAttribute(arrowPositions, 3));
  const entryArrows = new THREE.Mesh(arrows, markings.material);
  entryArrows.name = 'Pit entry arrows';
  finishPaint(serviceMarkings.material);
  for (const mesh of [markings, serviceMarkings, blendLine, entryArrows]) {
    mesh.geometry.computeVertexNormals();
    mesh.receiveShadow = true;
  }
  root.add(shoulders, pit, apron, markings, serviceMarkings, blendLine, entryArrows);
  addPitRetainingWalls(root, track, terrain.heightAt);
  const stations = track.walls.pitWallStations;
  if (stations.length >= 2) {
    addCurvedPitWall(root, stations);
    addPitWallFence(root, stations, venue, track.pitSide);
  }
  return { pitMat, apronMat, shoulderMat, paintMats: [markings.material, serviceMarkings.material] };
}

function addCurvedPitWall(root: THREE.Group, stations: TrackSpline['walls']['pitWallStations']): void {
  const pushFace = (
    pos: number[], col: number[], idx: number[],
    a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number],
    c0: THREE.Color, c1: THREE.Color,
  ) => {
    const base = pos.length / 3;
    pos.push(...a, ...b, ...c, ...d);
    col.push(c0.r, c0.g, c0.b, c0.r, c0.g, c0.b, c1.r, c1.g, c1.b, c1.r, c1.g, c1.b);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  const buildSwept = (
    name: string,
    baseHex: number,
    roughness: number,
    strips: readonly {
      aOff: number; bOff: number;
      aY: number; bY: number;
      aoA: number; aoB: number;
      flip: boolean;
      shade: number;
    }[],
    endCaps: { halfW: number; botY: number; topY: number; shade: number },
  ): THREE.Mesh => {
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const cA = new THREE.Color();
    const cB = new THREE.Color();
    let dist = 0;
    const dists: number[] = [0];
    for (let i = 1; i < stations.length; i++) {
      const p = stations[i - 1].position;
      const q = stations[i].position;
      dist += Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
      dists.push(dist);
    }

    for (const strip of strips) {
      for (let i = 0; i < stations.length; i++) {
        const st = stations[i];
        const seam = Math.floor(dists[i] / 4) !== Math.floor((dists[i] - 0.15) / 4) && i > 0 ? 0.92 : 1.0;
        const base = pos.length / 3;
        const ax = st.position.x + st.right.x * strip.aOff;
        const az = st.position.z + st.right.z * strip.aOff;
        const bx = st.position.x + st.right.x * strip.bOff;
        const bz = st.position.z + st.right.z * strip.bOff;
        cA.setHex(baseHex).multiplyScalar(strip.shade * strip.aoA * seam);
        cB.setHex(baseHex).multiplyScalar(strip.shade * strip.aoB * seam);
        pos.push(ax, st.position.y + strip.aY, az, bx, st.position.y + strip.bY, bz);
        col.push(cA.r, cA.g, cA.b, cB.r, cB.g, cB.b);
        if (i > 0) {
          if (strip.flip) idx.push(base - 2, base, base + 1, base - 2, base + 1, base - 1);
          else idx.push(base - 2, base + 1, base, base - 2, base - 1, base + 1);
        }
      }
    }

    // Closed end caps where the wall plugs flush into both crash attenuators.
    const capCol = new THREE.Color(baseHex).multiplyScalar(endCaps.shade);
    for (const isEnd of [false, true]) {
      const st = isEnd ? stations[stations.length - 1] : stations[0];
      const hw = endCaps.halfW;
      const p0: [number, number, number] = [st.position.x - st.right.x * hw, st.position.y + endCaps.botY, st.position.z - st.right.z * hw];
      const p1: [number, number, number] = [st.position.x + st.right.x * hw, st.position.y + endCaps.botY, st.position.z + st.right.z * hw];
      const p2: [number, number, number] = [st.position.x + st.right.x * hw, st.position.y + endCaps.topY, st.position.z + st.right.z * hw];
      const p3: [number, number, number] = [st.position.x - st.right.x * hw, st.position.y + endCaps.topY, st.position.z - st.right.z * hw];
      if (isEnd) pushFace(pos, col, idx, p0, p1, p2, p3, capCol, capCol);
      else pushFace(pos, col, idx, p1, p0, p3, p2, capCol, capCol);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geom.setIndex(idx);
    geom.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ roughness, vertexColors: true, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };

  const hw = PIT_WALL_WIDTH * 0.5;
  const wallBot = -0.18;
  const wallTop = PIT_WALL_HEIGHT;
  // Separate face strips preserve crisp vertical shading while bending smoothly around corners.
  const concrete = buildSwept(
    'Spa pit wall',
    0xb6b5a7,
    0.82,
    [
      { aOff: -hw, bOff: -hw, aY: wallBot, bY: wallTop, aoA: 0.72, aoB: 1.0, flip: true, shade: 0.96 },
      { aOff: hw, bOff: hw, aY: wallBot, bY: wallTop, aoA: 0.72, aoB: 1.0, flip: false, shade: 0.92 },
      { aOff: -hw, bOff: hw, aY: wallTop, bY: wallTop, aoA: 1.0, aoB: 1.0, flip: true, shade: 1.02 },
    ],
    { halfW: hw, botY: wallBot, topY: wallTop, shade: 0.86 },
  );

  const capHw = hw + 0.035;
  const capBot = wallTop - 0.02;
  const capTop = wallTop + 0.10;
  const wallCap = buildSwept(
    'Pit wall coping cap',
    0x40484b,
    0.75,
    [
      { aOff: -capHw, bOff: -capHw, aY: capBot, bY: capTop, aoA: 0.85, aoB: 1.0, flip: true, shade: 0.92 },
      { aOff: capHw, bOff: capHw, aY: capBot, bY: capTop, aoA: 0.85, aoB: 1.0, flip: false, shade: 0.90 },
      { aOff: -capHw, bOff: capHw, aY: capTop, bY: capTop, aoA: 1.0, aoB: 1.0, flip: true, shade: 1.04 },
      { aOff: -capHw, bOff: -hw, aY: capBot, bY: capBot, aoA: 0.75, aoB: 0.75, flip: false, shade: 0.78 },
      { aOff: hw, bOff: capHw, aY: capBot, bY: capBot, aoA: 0.75, aoB: 0.75, flip: false, shade: 0.78 },
    ],
    { halfW: capHw, botY: capBot, topY: capTop, shade: 0.82 },
  );

  root.add(concrete, wallCap);
}

function addPitWallFence(root: THREE.Group, stations: TrackSpline['walls']['pitWallStations'],
  venue: SpaLandscape['profile'] | undefined, pitSide: -1 | 1): void {
  const boardStations: TrackSpline['walls']['pitWallStations'][number][] = [];
  let accum = 8;
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    if (i > 0) {
      const prev = stations[i - 1].position;
      accum += Math.hypot(st.position.x - prev.x, st.position.z - prev.z);
    }
    if (venue && accum >= 7.8 && Math.abs(st.curvature) < 0.025) {
      boardStations.push(st);
      accum = 0;
    }
  }
  const boards = venue && boardStations.length > 0
    ? new THREE.InstancedMesh(
      new THREE.PlaneGeometry(3.6, 0.63).rotateY(pitSide > 0 ? -Math.PI / 2 : Math.PI / 2),
      new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0.0, map: createCircuitSign(venue.id === 'red-bull-ring' ? 'SPIELBERG' :
        venue.id === 'albert-park' ? 'MELBOURNE' : venue.id === 'buddh' ? 'BUDDH' : venue.name.toUpperCase(), '#e9ebed', venue.accent, 512) }),
      boardStations.length,
    )
    : undefined;
  if (boards) {
    const part = new THREE.Object3D();
    for (let i = 0; i < boardStations.length; i++) {
      const st = boardStations[i];
      part.rotation.set(0, Math.atan2(-st.tangent.x, -st.tangent.z), 0);
      part.position.set(
        st.position.x - st.right.x * pitSide * (PIT_WALL_WIDTH * 0.5 + 0.006),
        st.position.y + PIT_WALL_HEIGHT * 0.5,
        st.position.z - st.right.z * pitSide * (PIT_WALL_WIDTH * 0.5 + 0.006),
      );
      part.updateMatrix();
      boards.setMatrixAt(i, part.matrix);
    }
    boards.receiveShadow = true;
    root.add(boards);
  }

  // Feed one clean smooth centerline polyline (with local curvature) directly into the catch fence builder.
  const points: DebrisPolylinePoint[] = stations.map(st => ({
    x: st.position.x,
    y: st.position.y,
    z: st.position.z,
    // Overhang leans strictly toward the main race track regardless of pitSide (-1 left or +1 right).
    outX: st.right.x * pitSide,
    outZ: st.right.z * pitSide,
    curvature: st.curvature,
    fullBarrier: false,
    baseY: st.position.y + PIT_WALL_HEIGHT + 0.10 - DEBRIS_UPRIGHT_BASE_Y,
    centerDepthOffset: 0,
  }));

  const fenceGroup = buildDebrisBarrierGroup([{ points }], { mode: 'pitwall' });
  if (fenceGroup) root.add(fenceGroup);
}

function addPitRetainingWalls(root: THREE.Group, track: TrackSpline, terrainHeight?: (x: number, z: number) => number) {
  if (track.walls.pitRetainingRuns.length) {
    const wallPositions: number[] = [];
    const wallColors: number[] = [];
    const wallAo: number[] = [];
    const wallIndices: number[] = [];
    const color = new THREE.Color();
    const half = PIT_RETAINING_WIDTH / 2;
    for (const run of track.walls.pitRetainingRuns) {
      // The coping and wall face have separate normals. Each ring shares its
      // vertices with the next station, so the faces sweep smoothly around the bend.
      const profiles = [
        { across: [-half, -half + 0.045], top: [false, true], shade: 0x83877f, ao: [0.68, 1.0] },
        { across: [-half + 0.045, half - 0.045], top: [true, true], shade: 0xd4d1c4, ao: [1.0, 1.0] },
        { across: [half - 0.045, half], top: [true, false], shade: 0x8d9187, ao: [1.0, 0.68] },
      ];
      for (const profile of profiles) {
        for (const [i, { position, right, height }] of run.entries()) {
          const index = wallPositions.length / 3;
          const seam = i % 10 === 0 ? 0.92 : 1;
          const groundDrop = terrainHeight
            ? Math.min(-0.65, terrainHeight(position.x, position.z) - 0.45 - position.y)
            : -0.65;
          for (let side = 0; side < 2; side++) {
            const across = profile.across[side];
            const contactAo = profile.ao[side] * seam;
            color.setHex(profile.shade).multiplyScalar(contactAo);
            wallPositions.push(position.x + right.x * across, position.y + (profile.top[side] ? height : groundDrop),
              position.z + right.z * across);
            color.toArray(wallColors, wallColors.length);
            wallAo.push(contactAo);
          }
          if (i > 0) wallIndices.push(index - 2, index + 1, index, index - 2, index - 1, index + 1);
        }
      }
    }
    const retainingGeometry = new THREE.BufferGeometry();
    retainingGeometry.setAttribute('position', new THREE.Float32BufferAttribute(wallPositions, 3));
    retainingGeometry.setAttribute('color', new THREE.Float32BufferAttribute(wallColors, 3));
    retainingGeometry.setAttribute('ao', new THREE.Float32BufferAttribute(wallAo, 1));
    retainingGeometry.setIndex(wallIndices);
    retainingGeometry.computeVertexNormals();
    const retainingMat = new THREE.MeshStandardMaterial({ roughness: 0.91, vertexColors: true, side: THREE.DoubleSide });
    const retaining = new THREE.Mesh(retainingGeometry, retainingMat);
    retaining.name = 'Pit trench retaining walls';
    retaining.castShadow = retaining.receiveShadow = true;
    root.add(retaining);
  }

}
