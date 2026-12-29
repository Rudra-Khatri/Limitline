import { describe, expect, it } from 'vitest';
import { MeshoptSimplifier } from 'meshoptimizer';
import { BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, Texture, TorusGeometry, Vector3 } from 'three';
import { PHYSICS_DT, VehiclePhysics } from '../src/physics/vehiclePhysics';
import { DEFAULT_RACE_EVENT, RACE_EVENTS } from '../src/sim/raceEvents';
import { countAssetTriangles, simplifyGeometry } from '../src/studio/assets';
import { buildStudioTrack, createProject, createVenueProject, roadPoint, studioRaceEvent, trackIssue, type StudioProp } from '../src/studio/project';
import { buildTrackBarriers } from '../src/track/trackBarriers';
import { createMappedCircuit, MAPPED_CIRCUITS } from '../src/track/mappedCircuits';
import { parallelPitDefaults, venuePitDefaults } from '../src/studio/pitLane';
import { defaultPitControls, pitControlOffset, pitControlPosition } from '../src/studio/pitRoute';
import { buildForest, forestDefaults, forestSites } from '../src/track/forest';
import { buildPitMergePaint, pitMergeSections } from '../src/track/pitMerges';
import { calibrateReference, referencePoint, snapToReference, type StudioReference } from '../src/studio/reference';
import { adaptiveGrid, alignPoint, roadPosition, snapToRoad } from '../src/studio/snapping';
import { PitStop } from '../src/sim/pitStop';
import { AiDriver } from '../src/ai/aiDriver';
import { authoredKerbZones, type StudioKerb } from '../src/track/kerbs';
import { editedKerbGeometry } from '../src/track/editedKerbMesh';
import { brushCells, initialGrassBrush, packGrass, paintGrassCell, sampleGrassPaint, type GrassPaint } from '../src/studio/grassBrush';
import { assetsFromFiles } from '../src/studio/assets';
import { readFileSync } from 'node:fs';
import { buildSpaTerrain } from '../src/track/spaTerrain';
import { addSpielbergWoodland, spielbergRidgeGroves } from '../src/track/spielbergWoodland';
import { buildVenueRunoffPaint } from '../src/track/venueRunoff';
import { buildVergeFill } from '../src/studio/verge';
import { editScale, snapValue } from '../src/studio/placement';
import { localSceneryPoint, pickSceneryHandle } from '../src/studio/mapGizmo';
import { buildMappedTrackside, originalSceneryTransform, venueSceneryItems, woodlandTransform } from '../src/track/spaTrackside';
import { buildingSite, buildingsOverlap, pitBuildingSites, rectangleOutline } from '../src/track/buildingSites';
import { sceneryLayout, treeClearance } from '../src/studio/sceneryLayout';

describe('Track Editor', () => {
  it('calibrates a rotated reference around the first clicked point', () => {
    const ref: StudioReference = { name: 'Map', x: 20, z: 30, width: 200, height: 100, angle: 90, opacity: 0.7, visible: true };
    const pin = referencePoint(ref, 40, 0);
    const next = calibrateReference(ref, pin, referencePoint(ref, 90, 0), 100);
    expect(next.width).toBe(400);
    expect(next.height).toBe(200);
    expect(referencePoint(next, 80, 0).x).toBeCloseTo(pin.x);
    expect(referencePoint(next, 80, 0).z).toBeCloseTo(pin.z);
    expect(snapToReference({ x: 3, z: 12 }, [{ x: 0, z: 0 }, { x: 0, z: 20 }], 5)).toEqual({ x: 0, z: 12 });
  });

  it('fits and paints split and merge tapers with one width for rendering and contact', () => {
    const project = createProject('club');
    project.points.forEach(point => { point.width = 16; });
    project.pit = { ...parallelPitDefaults(buildStudioTrack(project)), width: 10 };
    const track = buildStudioTrack(project);
    expect(trackIssue(project, track)).toBeUndefined();
    const zone = track.pitLane.speedControl!;
    expect(track.getPitLaneHalfWidth(0)).toBeLessThan(1);
    expect(track.getPitLaneHalfWidth(track.pitLength)).toBeLessThan(1);
    expect(track.getPitLaneHalfWidth((zone[0] + zone[1]) / 2)).toBe(5);
    expect(pitMergeSections(track).some(run => run[0].station < zone[0])).toBe(true);
    expect(pitMergeSections(track).some(run => run[0].station > zone[1])).toBe(true);
    expect(buildPitMergePaint(track).children).toHaveLength(3);
  });

  it('generates dense layered woodland with a clean pit and road corridor', () => {
    const project = createProject('club');
    project.pit = parallelPitDefaults(buildStudioTrack(project));
    const track = buildStudioTrack(project);
    const forest = forestSites(track, forestDefaults);
    expect(forest.length / 5).toBeGreaterThan(2200);
    expect(forestSites(track, forestDefaults)).toEqual(forest);
    expect(forestSites(track, { ...forestDefaults, density: 30 }).length).toBeLessThan(forest.length);
    const species = new Set<number>();
    for (let i = 0; i < forest.length; i += 5) {
      const x = forest[i], z = forest[i + 2];
      expect(track.queryGround(x, z).onTrack).toBe(false);
      expect(track.getPitPavementEdge(x, z)).toBeGreaterThan(5);
      species.add(forest[i + 4]);
    }
    expect(species.size).toBe(4);
    const scene = buildForest(forest, new Texture(), { heightAt: () => 0 });
    const tree = scene.group.children[0] as InstancedMesh;
    tree.geometry.computeBoundingBox();
    const box = tree.geometry.boundingBox!;
    expect(Math.min(box.max.x - box.min.x, box.max.z - box.min.z)).toBeGreaterThan(0.3);
    expect(tree.geometry.index!.count / 3).toBe(4);
    const camera = new PerspectiveCamera();
    camera.position.copy(tree.boundingSphere!.center);
    scene.update(camera, 2);
    expect(tree.geometry.index!.count / 3).toBeLessThan(600);
    const layers = tree.geometry.getAttribute('treeLayer');
    let trunkFaces = 0, inclined = 0;
    const vertices = tree.geometry.getAttribute('position');
    for (let i = 0; i < vertices.count; i += 4) {
      const origin = new Vector3().fromBufferAttribute(vertices, i);
      const base = new Vector3().fromBufferAttribute(vertices, i + 1).sub(origin);
      const side = new Vector3().fromBufferAttribute(vertices, i + 3).sub(origin);
      const tilt = Math.abs(base.cross(side).normalize().y);
      if (layers.getX(i) === 2) trunkFaces++;
      if (layers.getX(i) === 0) expect(tilt).toBeLessThan(0.18);
      if (tilt > 0.3) inclined++;
    }
    expect(trunkFaces).toBeGreaterThan(100);
    expect(inclined).toBeGreaterThan(90);
    expect(tree.geometry.getAttribute("firPosition").count).toBe(vertices.count);
    camera.position.x += 2400;
    scene.update(camera, 2);
    expect(tree.visible).toBe(false);
    scene.dispose();
  });

  it('keeps crowns clear of solid scenery and distinguishes rotated layouts from their bounding boxes', () => {
    const outline = rectangleOutline(14, 2);
    const first = buildingSite('first', 'Grandstand', outline, { x: 0, z: 0, yaw: 45, lift: 0 });
    const parallel = buildingSite('parallel', 'Grandstand', outline, { x: 3, z: 3, yaw: 45, lift: 0 });
    const crossing = buildingSite('crossing', 'Grandstand', outline, { x: 3, z: 3, yaw: -45, lift: 0 });
    expect(buildingsOverlap(first, parallel)).toBe(false);
    expect(buildingsOverlap(first, crossing)).toBe(true);
    expect(treeClearance(2.6, 2.6, 2.0, [first])).toBeUndefined();
    expect(treeClearance(2.6, 2.6, 2.1, [first])).toBe(first);

    const project = createProject('club');
    project.pit = parallelPitDefaults(buildStudioTrack(project));
    const track = buildStudioTrack(project);
    const garage = pitBuildingSites(track)[0];
    const garageX = (garage.minX + garage.maxX) / 2;
    const garageZ = (garage.minZ + garage.maxZ) / 2;
    const prop = (id: string, assetId: string, x: number, z: number): StudioProp =>
      ({ id, assetId, x, z, yaw: 0, lift: 0, height: 1, detail: 1 });
    const props = [prop('garage', 'stand', garageX, garageZ), prop('first', 'stand', garageX + 500, garageZ),
      prop('second', 'stand', garageX + 507, garageZ), prop('tree', 'pine', garageX + 508.4, garageZ)];
    const result = sceneryLayout(track, [], undefined, props, new Map([
      ['stand', { width: 14, depth: 8, height: 6 }], ['pine', { width: 2, depth: 2, height: 3 }],
    ]), id => id);
    expect(result.blocked.get('prop:garage')?.name).toBe('Pit garages');
    expect(result.blocked.get('prop:second')?.id).toBe('prop:first');
    expect(result.blocked.get('prop:tree')?.id).toBe('prop:first');
  });

  it('keeps the default venue buildings and adjacent pit modules clear of each other', () => {
    for (const venue of MAPPED_CIRCUITS) {
      const track = venue.createTrack();
      const items = venueSceneryItems(track, venue.landscape);
      const result = sceneryLayout(track, items, undefined, [], new Map(), id => id);
      expect(items.filter(item => item.id.startsWith('board-bank-')).length).toBe(0);
      expect(items.filter(item => !item.modules?.board && !item.id.startsWith('kit-'))).toHaveLength(({ 'red-bull-ring': 24, 'albert-park': 64, buddh: 20 })[venue.id]);
      expect(result.blocked.size).toBe(0);
      const garages = pitBuildingSites(track);
      expect(garages).toHaveLength(10);
      expect(garages.some((garage, index) => garages.slice(index + 1).some(other => buildingsOverlap(garage, other)))).toBe(false);
    }
  });

  it('replaces overlapping kerbs, spans the lap seam, and applies the authored width and profile to contact', () => {
    const project = createProject('club');
    const kerb: StudioKerb = { id: 'wide', start: 0.98, span: 0.06, width: 2.7,
      side: 'right', profile: 'raised', paint: 'blue', stripe: 1.8 };
    project.kerbs = [{ ...kerb, id: 'original', start: 0.005, span: 0.09, width: 1 }, kerb];
    const track = buildStudioTrack(project);
    expect(authoredKerbZones(project.kerbs, track.totalLength)).toHaveLength(3);
    const contact = (fraction: number, offset: number) => {
      const s = fraction * track.totalLength;
      const { pos, right, sample } = track.getInterpolatedAtS(s);
      const side = sample.halfWidth + offset;
      return track.queryGround(pos.x + right.x * side, pos.z + right.z * side, s);
    };
    expect(contact(0.995, 2.1).surface).toBe('kerb');
    expect(contact(0.015, 2.1).groundY).toBeGreaterThan(0.09);
    expect(contact(0.06, 2.1).surface).toBe('concrete');
    const geometry = editedKerbGeometry(track);
    expect(geometry.getAttribute('color').count).toBe(geometry.getAttribute('position').count);
    expect(geometry.index!.count).toBeGreaterThan(100);
    project.kerbs = [];
    expect(buildStudioTrack(project).samples.some(sample => sample.kerbLeft || sample.kerbRight)).toBe(false);
  });

  it('feathers painted grass and retains an erased patch through save data', () => {
    const paint: GrassPaint = { automatic: false, cells: {} };
    brushCells(1, 1, 12, (key, amount) => {
      paint.cells[key] = paintGrassCell(paint, { ...initialGrassBrush, strength: 1, height: 0.38 }, amount);
    });
    expect(sampleGrassPaint(paint, 1, 1).height).toBe(0.38);
    expect(sampleGrassPaint(paint, 1, 1).density).toBeGreaterThan(0.9);
    expect(sampleGrassPaint(paint, 10, 1).density).toBeLessThan(0.9);
    expect(sampleGrassPaint(paint, 19, 1).density).toBe(0);
    paint.automatic = true;
    paint.cells['0,0'] = paintGrassCell(paint, { ...initialGrassBrush, mode: 'erase', strength: 1 }, 1, packGrass(1, 0.38));
    expect(sampleGrassPaint(structuredClone(paint), 1, 1).density).toBe(0);
    expect(sampleGrassPaint(paint, 21, 1).density).toBeCloseTo(0.66, 2);
  });

  it('accepts multiple models and associates OBJ material files by name', () => {
    const [a, b, c] = assetsFromFiles(['Marshals.obj', 'Kiosk.obj', 'wall.glb', 'Marshals.mtl', 'Kiosk.mtl', 'wall.jpg']
      .map(name => new File(['data'], name)));
    expect(a.files.map(file => file.name)).toEqual(['Marshals.obj', 'Marshals.mtl', 'wall.jpg']);
    expect(b.files.map(file => file.name)).toEqual(['Kiosk.obj', 'Kiosk.mtl', 'wall.jpg']);
    expect(c.files.map(file => file.name)).toEqual(['wall.glb']);
  });
  it('uses the authored Red Bull Ring relief and connects its verges to the terrain', () => {
    const profile = MAPPED_CIRCUITS.find(venue => venue.id === 'red-bull-ring')!.landscape;
    const data = Uint8Array.from(readFileSync('public/assets/circuits/red-bull-ring-relief.bin'));
    const size = 461 ** 2;
    const texture = new Texture();
    const track = buildStudioTrack(createVenueProject('red-bull-ring'));
    const terrain = buildSpaTerrain({ elevation: new Int16Array(data.buffer, 0, size),
      aerialBlend: data.subarray(size * 2, size * 3), groundTone: data.subarray(size * 3),
      aerial: texture, trees: new Float32Array(), profile }, texture, track);
    const base = terrain.heightAt(0, 0);
    const hill = terrain.heightAt(-770, -655);
    expect(hill - base).toBeGreaterThan(45);
    const shoulder = buildVergeFill(track, terrain.heightAt);
    const coordinates = shoulder.geometry.getAttribute('position');
    for (let i = 2; i < coordinates.count; i += 3) {
      const grade = terrain.heightAt(coordinates.getX(i), coordinates.getZ(i));
      expect(coordinates.getY(i) - grade).toBeCloseTo(-0.25, 2);
    }
    const forestData = Uint8Array.from(readFileSync('public/assets/circuits/red-bull-ring-woodland.bin'));
    const mappedTrees = new Float32Array(forestData.buffer);
    const ridge = spielbergRidgeGroves(new Float32Array(), terrain.heightAt);
    expect(ridge.length / 5).toBeGreaterThan(500);
    for (let i = 0; i < ridge.length; i += 5) {
      expect(ridge[i + 1]).toBeGreaterThan(63);
      expect(ridge[i + 1] + 5).toBeCloseTo(terrain.heightAt(ridge[i], ridge[i + 2]), 2);
    }
    const groves = addSpielbergWoodland(track, terrain, mappedTrees, () => false);
    expect(groves.length / 5).toBeGreaterThan(200);
    for (let i = 0; i < groves.length; i += 5) {
      const [x, y, z] = groves.subarray(i, i + 3);
      expect(track.queryVisualGround(x, z).surface).toBe('grass');
      expect(track.getPitPavementEdge(x, z)).toBeGreaterThanOrEqual(12);
      expect(terrain.heightAt(x, z)).toBeCloseTo(y, 2);
    }
  });

  it('picks axis and rotation handles and snaps scale without flattening the object', () => {
    const center = { x: 120, y: 90 };
    const footprint = { transform: { x: 0, z: 0, lift: 0, yaw: 0 }, angle: 0, width: 15, depth: 9 };
    expect(pickSceneryHandle({ x: 163, y: 90 }, center, footprint, 'translate', 1)).toBe('x');
    expect(pickSceneryHandle({ x: 160, y: 90 }, center, footprint, 'rotate', 1)).toBe('rotate');
    expect(pickSceneryHandle({ x: 147, y: 117 }, center, footprint, 'scale', 1)).toBe('uniform');
    expect(localSceneryPoint(0, -8, 90).x).toBeCloseTo(8);
    expect(snapValue(-23, 5)).toBe(-25);
    expect(editScale(0, 0.1)).toBe(0.05);
    expect(editScale(1.32, 0.1)).toBeCloseTo(1.3);
  });

  it('applies venue object edits when building the track for driving', () => {
    const profile = MAPPED_CIRCUITS.find(venue => venue.id === 'red-bull-ring')!.landscape;
    const track = buildStudioTrack(createVenueProject('red-bull-ring'));
    const terrain = { group: new Group(), sampleSurface: () => false, heightAt: (x: number) => x / 20 };
    const items = venueSceneryItems(track, profile);
    const first = items.find(item => item.facility?.kind === 'hospitality')!;
    const removed = items.find(item => item.facility?.kind === 'marshal')!;
    const move = { ...originalSceneryTransform(first), x: first.x + 30, lift: 2, scaleX: 1.5 };
    const scene = buildMappedTrackside(track, terrain, profile, { [first.id]: move, [removed.id]: null }, true);
    const object = scene.group.children.find(child => child.userData.studioVenueId === first.id)!;
    expect(object.position.toArray()).toEqual([move.x, terrain.heightAt(move.x) + 2, move.z]);
    expect(object.scale.x).toBe(1.5);
    expect(scene.group.children.some(child => child.userData.studioVenueId === removed.id)).toBe(false);

    const trees = new Float32Array([0, 3, 2, 6, 0, 25, 5, 3, 8, 0]);
    const tree = { ...woodlandTransform(trees, 0), x: 10, scaleY: 2 };
    const wood = buildForest(trees, new Texture(), { mapped: true, heightAt: terrain.heightAt, edits: { 'tree-0': tree, 'tree-1': null } });
    const mesh = wood.group.children[0] as InstancedMesh;
    expect(mesh.count).toBe(1);
    const matrix = new Matrix4();
    mesh.getMatrixAt(0, matrix);
    const position = new Vector3().setFromMatrixPosition(matrix);
    expect(position.x).toBe(10);
    expect(position.y).toBeCloseTo(3.18, 3);
    expect(new Vector3().setFromMatrixScale(matrix).y).toBe(12);
  });

  it.each(MAPPED_CIRCUITS)('builds a full set of $shortName facilities alongside the driving surfaces', ({ id, landscape }) => {
    const track = createMappedCircuit(id);
    const items = venueSceneryItems(track, landscape).filter(item => item.facility);
    expect(new Set(items.map(item => item.id)).size).toBe(items.length);
    expect(items.length).toBeGreaterThanOrEqual(12);
    expect(items.some(item => item.facility?.kind === 'service')).toBe(true);
    expect(items.some(item => item.facility?.kind === 'hospitality')).toBe(true);
    if (id === 'red-bull-ring') {
      const main = venueSceneryItems(track, landscape).filter(item => item.name === 'Spielberg start–finish grandstand');
      expect(main).toHaveLength(1);
      expect(main[0].covered).toBe(true);
    }
    for (const item of items) {
      if (item.facility?.kind === 'bridge') continue;
      const { x, z } = item;
      const ground = track.queryVisualGround(x, z);
      const { pos, sample } = track.getInterpolatedAtS(ground.trackS);
      const limit = ground.trackOffset < 0 ? -sample.leftBarrier : sample.rightBarrier;
      expect(Math.hypot(x - pos.x, z - pos.z)).toBeGreaterThan(limit);
      expect(track.getPitPavementEdge(x, z)).toBeGreaterThan(0);
    }
    if (id === 'albert-park') expect(items.some(item => item.facility?.kind === 'bridge')).toBe(true);
    const paint = buildVenueRunoffPaint(track, id)!;
    const vertices = paint.geometry.getAttribute('position');
    expect(vertices.count).toBeGreaterThan(120);
    for (let index = 0; index < vertices.count; index += 6) {
      const x = vertices.getX(index), z = vertices.getZ(index);
      expect(track.queryVisualGround(x, z).surface).toBe('concrete');
      expect(track.getPitPavementEdge(x, z)).toBeGreaterThan(1);
    }
    const scene = buildMappedTrackside(track, { group: new Group(), sampleSurface: () => false, heightAt: () => 0 }, landscape);
    const crowd = scene.group.children.filter((mesh): mesh is InstancedMesh =>
      mesh instanceof InstancedMesh && (mesh.name === 'Spectators' || mesh.name === 'Spectator heads'));
    expect(crowd).toHaveLength(0);
  });
  it.each(MAPPED_CIRCUITS.map(venue => venue.id))('opens an independent, driveable copy of %s', id => {
    const source = createMappedCircuit(id);
    const draft = createVenueProject(id);
    const track = buildStudioTrack(draft);
    expect(trackIssue(draft, track)).toBeUndefined();
    expect(track.totalLength).toBe(source.totalLength);
    expect(track.pitLane).toEqual(source.pitLane);
    const originalFirst = source.samples[0].pos.x;
    draft.points[0].x += 1.5;
    const edited = buildStudioTrack(draft);
    expect(edited.samples[0].pos.x).toBeCloseTo(originalFirst + 1.5);
    expect(createMappedCircuit(id).samples[0].pos.x).toBe(originalFirst);
    expect(studioRaceEvent(DEFAULT_RACE_EVENT, draft, [], edited).circuit.landscape?.id).toBe(id);
  });

  it.each(MAPPED_CIRCUITS.map(venue => venue.id))('keeps the %s route and pit facilities while editing its path', id => {
    const project = createVenueProject(id);
    const original = buildStudioTrack(project);
    const base = original.pitLane.path!;
    const points = defaultPitControls(base);
    project.pit = { ...venuePitDefaults(original), points };
    expect(buildStudioTrack(project).pitLane.path).toEqual(base);
    const point = points[Math.floor(points.length / 2)];
    const knot = Math.round(point.at * (base.length - 1));
    const side = original.getPitStation(original.pitDistances[knot], 3)!.position;
    point.x = side.x - base[knot].x;
    point.z = side.z - base[knot].z;
    const edited = buildStudioTrack(project);
    expect(trackIssue(project, edited)).toBeUndefined();
    const moved = pitControlPosition(base, point);
    expect(edited.pitLane.path![knot].x).toBeCloseTo(moved.x);
    expect(edited.pitLane.path![knot].z).toBeCloseTo(moved.z);
    expect(edited.queryGround(moved.x, moved.z).surface).toBe('pitlane');
    expect(edited.getPitBoxDistance(9) - edited.getPitBoxDistance(0))
      .toBeCloseTo(original.getPitBoxDistance(9) - original.getPitBoxDistance(0));
    const next = points[points.indexOf(point) + 1];
    const inserted = pitControlOffset(points, (point.at + next.at) / 2, true);
    points.splice(points.indexOf(next), 0, inserted);
    const withExtraPoint = buildStudioTrack(project);
    expect(withExtraPoint.pitLength).toBeCloseTo(edited.pitLength, 8);
    expect(createMappedCircuit(id).pitLane.path).toEqual(base);
  });

  it.each([
    ['default lane', {}, false],
    ['moved entry and a 65 km/h limit', { entryBefore: 111, speedKmh: 65, garageStyle: 'grand-prix' as const }, false],
    ['reshaped route and relocated entry and exit', {}, true],
  ] as const)('services tyres and rejoins the circuit using the %s', (_label, edits, reshape) => {
    const project = createProject('club');
    const preliminary = buildStudioTrack(project);
    project.pit = { ...parallelPitDefaults(preliminary), ...edits };
    if (reshape) {
      const original = buildStudioTrack(project);
      const base = original.pitLane.path!;
      const points = defaultPitControls(base);
      const mid = points[Math.floor(points.length / 2)];
      mid.x += 4;
      for (const [at, anchor, s] of [[0, 'entry', original.pitLane.entryS - 5],
        [1, 'exit', original.pitLane.exitS + 7]] as const) {
        const index = at * (base.length - 1);
        const position = snapToRoad(original, roadPosition(original, s, at === 0 ? 4.15 : 2.35), 'auto', 4, 0, anchor)!.position;
        Object.assign(at === 0 ? points[0] : points.at(-1)!, {
          x: position.x - base[index].x, y: position.y - base[index].y, z: position.z - base[index].z,
        });
      }
      project.pit.points = points;
      const track = buildStudioTrack(project);
      expect(track.pitLane.entryS).toBeCloseTo(original.pitLane.entryS - 5, -1);
      expect(track.pitLane.exitS).toBeCloseTo(original.pitLane.exitS + 7, -1);
      const start = track.pitLane.path![0];
      expect(track.queryGround(start.x, start.z).trackOffset).toBeCloseTo(4.15, 1);
    }
    const track = buildStudioTrack(project);
    expect(trackIssue(project, track)).toBeUndefined();
    expect(track.walls.pitWallSections.length).toBeGreaterThan(10);
    const start = track.getSampleAtS(track.pitLane.entryS - 35);
    const car = new VehiclePhysics();
    car.assists = { ...car.assists, abs: true, tractionControl: 2 };
    car.reset(start.pos, Math.atan2(-start.tangent.x, -start.tangent.z), start.s, start.normal);
    const ai = new AiDriver({ name: 'Test driver', skill: 0.96, aggression: 0.6 });
    const pit = new PitStop(5);
    pit.request('hard');
    for (let i = 0; i < 90 / PHYSICS_DT && pit.phase !== 'idle'; i++) {
      const controls = pit.update(car, track, PHYSICS_DT, true, 0);
      car.step(controls ?? ai.computeInputs(car, track, [car], PHYSICS_DT), track.queryGround.bind(track), {
        wetness: 0, slipstreamFactor: 0, pitDriving: Boolean(controls),
        pitSpeedLimitMs: track.pitLane.speedLimitMs,
      });
    }
    expect(pit.stops, `${pit.phase} at ${car.telemetry.trackS.toFixed(1)} m`).toBe(1);
    expect(pit.phase).toBe('idle');
    expect(car.setup.tyreCompound).toBe('hard');
    expect(car.damage.frontWing).toBe(0);
    expect(car.telemetry.onTrack).toBe(true);
    expect(Math.abs(car.telemetry.trackS - track.pitLane.exitS)).toBeLessThan(25);
  }, 10000);

  it('snaps to road targets only in range and validates detached pit joins', () => {
    const project = createProject('club');
    project.pit = parallelPitDefaults(buildStudioTrack(project));
    const track = buildStudioTrack(project);
    const station = track.pitLane.entryS;
    const point = roadPosition(track, station, 4.2);
    const center = snapToRoad(track, point, 'center', 5, 0)!;
    const edge = snapToRoad(track, point, 'edge', 5, 0)!;
    expect(track.queryGround(center.position.x, center.position.z).trackOffset).toBeCloseTo(0, 2);
    expect(track.queryGround(edge.position.x, edge.position.z).trackOffset).toBeCloseTo(6, 1);
    expect(snapToRoad(track, roadPosition(track, station, 20), 'auto', 5, 0, 'entry')).toBeUndefined();
    expect(adaptiveGrid(0.04)).toBe(0.5);
    expect(adaptiveGrid(1.2)).toBe(10);
    expect(alignPoint({ x: 4.1, z: 8 }, [{ x: 4, z: 20 }], 0.5)).toEqual({ x: 4, z: 8 });
    const path = track.pitLane.path!;
    project.pit.points = defaultPitControls(path);
    const detached = roadPosition(track, station, 11);
    project.pit.points[0].x = detached.x - path[0].x;
    project.pit.points[0].z = detached.z - path[0].z;
    expect(trackIssue(project, buildStudioTrack(project))).toMatch(/Connect both pit joins/);
  });
  it.each(['club', 'technical'] as const)('builds the %s starter on the driving spline', template => {
    const project = createProject(template);
    const track = buildStudioTrack(project);
    expect(trackIssue(project, track)).toBeUndefined();
    expect(track.kerbZones.length).toBeGreaterThan(0);
    expect(track.samples.every(sample => Number.isFinite(sample.leftBarrier) && Number.isFinite(sample.rightBarrier))).toBe(true);
    expect(new Set(track.samples.map(sample => sample.sector)).size).toBe(3);
    expect(track.getInterpolatedAtS(track.totalLength).pos).toEqual(track.samples[0].pos);
    const event = studioRaceEvent(DEFAULT_RACE_EVENT, project, [], track);
    expect(event.circuit.createTrack()).toBe(track);
    expect(event.car).toBe(DEFAULT_RACE_EVENT.car);
    expect(RACE_EVENTS.some(defaultEvent => defaultEvent.id === event.id)).toBe(false);
  });

  it('rejects disconnected or overlapping road layouts for playtesting', () => {
    const project = createProject('blank');
    expect(trackIssue(project)).toMatch(/four road points/);
    project.points = [[-150, -150], [150, 150], [-150, 150], [150, -150]]
      .map(([x, z]) => roadPoint(x, z));
    expect(trackIssue(project, buildStudioTrack(project))).toMatch(/overlaps/);
  });

  it('builds finite barrier geometry for a circuit without a pit lane', () => {
    const track = buildStudioTrack(createProject('club'));
    const texture = new Texture();
    const barriers = buildTrackBarriers(track, texture, texture);
    let meshes = 0;
    barriers.traverse(object => {
      if (!(object instanceof Mesh)) return;
      meshes++;
      expect(object.geometry.getAttribute('position').array.every(Number.isFinite)).toBe(true);
      object.geometry.dispose();
    });
    expect(meshes).toBeGreaterThan(1);
  });

  it('keeps the car on a closed editor road after changing its banking and elevation', () => {
    const project = createProject('club');
    project.points[0].y = 7;
    project.points[0].bankingDeg = 6;
    project.points[0].width = 17;
    const track = buildStudioTrack(project);
    const sample = track.getSampleAtS(0);
    const car = new VehiclePhysics();
    car.reset(sample.pos, Math.atan2(-sample.tangent.x, -sample.tangent.z), 0, sample.normal);
    for (let i = 0; i < 90; i++) {
      car.step({ throttle: 0, brake: 1, steer: 0, shiftUp: false, shiftDown: false,
        pitLimiterToggle: false }, track.queryGround.bind(track),
      { wetness: 0, slipstreamFactor: 0 }, PHYSICS_DT);
    }
    expect(car.telemetry.onTrack).toBe(true);
    expect(car.telemetry.wheels.every(wheel => wheel.grounded)).toBe(true);
    expect(car.telemetry.position.y).toBeGreaterThan(7);
  });

  it('reduces and compacts a scenery mesh while preserving indexed material groups and vertex attributes', async () => {
    await MeshoptSimplifier.ready;
    const geometry = new TorusGeometry(1, 0.25, 18, 60);
    const sourceTriangles = countAssetTriangles(new Mesh(geometry));
    geometry.addGroup(0, geometry.index!.count, 0);
    const colors = new Uint8Array(geometry.getAttribute('position').count * 3).fill(128);
    geometry.setAttribute('color', new BufferAttribute(colors, 3, true));
    expect(simplifyGeometry(geometry, 100)).toBe(geometry);
    const reduced = simplifyGeometry(geometry, 29.4);
    const count = countAssetTriangles(new Mesh(reduced));
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(sourceTriangles * 0.45);
    expect(reduced.groups).toEqual([{ start: 0, count: reduced.index!.count, materialIndex: 0 }]);
    expect(reduced.getAttribute('position').count).toBeLessThan(geometry.getAttribute('position').count);
    expect(reduced.getAttribute('uv').count).toBe(reduced.getAttribute('position').count);
    expect(reduced.getAttribute('color').getX(0)).toBeCloseTo(128 / 255);
  });
});

it('combines nine distant woodland tiles without drawing their trees twice', () => {
  const trees: number[] = [];
  for (let i=0;i<9;i++) trees.push(10+84*(i%3),0,10+84*Math.floor(i/3),12,i%4);
  const forest = buildForest(new Float32Array(trees),new Texture());
  const camera = new PerspectiveCamera();
  const visible = () => forest.group.children.filter(m=>m.visible) as InstancedMesh[];
  camera.position.set(90,3,750);
  forest.update(camera,2);
  expect(visible()).toHaveLength(1);
  expect(visible()[0].count).toBe(9);
  camera.position.set(90,3,90);
  forest.update(camera,2);
  expect(visible()).toHaveLength(9);
  expect(visible().reduce((sum,m)=>sum+m.count,0)).toBe(9);
  forest.dispose();
});

it('keeps overhanging crowns clear of the rails and pit lane even after editor moves', () => {
  const track = createMappedCircuit('red-bull-ring');
  const s = track.samples[0];
  const x = s.pos.x+s.right.x*(s.rightBarrier+4);
  const z = s.pos.z+s.right.z*(s.rightBarrier+4);
  expect(treeClearance(x,z,7,[],track)).toBeDefined();
  const pit = track.getPitBoxPose(3).position;
  expect(treeClearance(pit.x,pit.z,7,[],track)).toBeDefined();
  const forest = buildForest(new Float32Array([x,0,z,12,1]),new Texture(),{
    editable:true, canopyBlocked:(a,b,r)=>!!treeClearance(a,b,r,[],track),
  });
  const mesh = forest.group.children[0] as InstancedMesh;
  const matrix = new Matrix4();
  mesh.getMatrixAt(0,matrix);
  expect(matrix.getMaxScaleOnAxis()).toBe(0);
  forest.moveTree(0,{x:8000,z:8000,lift:0,yaw:0});
  mesh.getMatrixAt(0,matrix);
  expect(matrix.getMaxScaleOnAxis()).toBe(12);
  forest.moveTree(0,{x:pit.x,z:pit.z,lift:0,yaw:0});
  mesh.getMatrixAt(0,matrix);
  expect(matrix.getMaxScaleOnAxis()).toBe(0);
  forest.dispose();
});

it('keeps the same silhouettes across consecutive forest detail levels', async () => {
  const {forestCardGeometry} = await import('../src/track/forestCards');
  const far = forestCardGeometry(0), middle = forestCardGeometry(1), near = forestCardGeometry(2);
  for (const attribute of ['position','uv','treeLayer']) {
    const a = far.getAttribute(attribute).array, b = middle.getAttribute(attribute).array;
    const c = near.getAttribute(attribute).array;
    expect(b.slice(0,a.length)).toEqual(a);
    expect(c.slice(-b.length)).toEqual(b);
  }
  for(const geometry of [far,middle,near]) geometry.dispose();
});
