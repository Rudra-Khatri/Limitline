import { buildVenueRunoffPaint } from '../track/venueRunoff';
import { foundation, prepareVenueModels } from '../track/circuitAssets';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { loadGroundCoverTexture, studioAsphalt } from '../graphics/textureGenerator';
import { clamp } from '../core/math';
import type { Vec3 } from '../core/types';
import { MAPPED_CIRCUITS } from '../track/mappedCircuits';
import { buildSpaTerrain, loadSpaLandscape, type SpaLandscape } from '../track/spaTerrain';
import { buildMappedTrackside, originalSceneryTransform, venueSceneryItems,
  woodlandId, woodlandTransform } from '../track/spaTrackside';
import { buildValleyTerrain, type ValleyTerrain } from '../track/valleyTerrain';
import type { TrackSpline } from '../track/trackSpline';
import { buildPitStructures } from '../track/trackPitStructures';
import { PIT_WALL_HEIGHT, PIT_WALL_WIDTH } from '../track/trackWalls';
import { disposeStudioObjects, placeStudioProp, type StudioModels } from './assets';
import type { StudioProject } from './project';
import { applySceneryTransform, editScale, propGroundHeight, snapValue, type SceneryTransform, type StudioTransformMode } from './placement';
import type { MapPoint, ScenerySelection, StudioSelection } from './map';
import { buildVergeFill } from './verge';
import { editedKerbGeometry } from '../track/editedKerbMesh';
import { buildTrackGrass } from '../track/trackGrass';
import { createFoliagePlacement } from '../track/foliagePlacement';
import type { GrassBrush, GrassPaint } from './grassBrush';
import { adaptiveGrid, type SnapMarker } from './snapping';
import type { buildForest, StudioForest } from '../track/forest';
import { buildPitMergePaint } from '../track/pitMerges';
import { clipSurface } from '../track/clipSurface';
import type { SceneryLayout } from './sceneryLayout';

function roadMesh(track: TrackSpline, verge: boolean, authoredKerbs: boolean, map?: THREE.Texture): THREE.Mesh {
  const vertices: number[] = [], colors: number[] = [], indices: number[] = [], uv: number[] = [];
  const grass = new THREE.Color(0x678550), white = new THREE.Color(0xeee9da), red = new THREE.Color(0xcc3029);
  const n = track.samples.length, repeats = Math.round(track.totalLength / 5);
  const cols = verge ? 6 : 13;
  for (let i = 0; i <= n; i++) {
    const sample = track.samples[i % n], w = sample.halfWidth;
    const line = clamp(sample.racingOffset, -w + 1.8, w - 1.8);
    const left = !authoredKerbs && sample.kerbLeft, right = !authoredKerbs && sample.kerbRight;
    const l=-w-track.apronWidth(sample,-1),r=w+track.apronWidth(sample,1);
    const offsets = verge ? [sample.leftBarrier,l,l,r,r,sample.rightBarrier] :
      [-w - (left ? 1.1 : 0), -w, -w, -w+0.2, -w+0.2, line-1.45, line, line+1.45, w-0.2, w-0.2, w, w, w+(right ? 1.1 : 0)];
    for (const [col, offset] of offsets.entries()) {
      const x = sample.pos.x + sample.right.x * offset, z = sample.pos.z + sample.right.z * offset;
      const bank = Math.sin(sample.bankingRad) * clamp(offset, -w-2, w+2);
      vertices.push(x, sample.pos.y + bank + (verge ? -0.095 : 0.03), z);
      uv.push(offset / 5, i * repeats / n);
      const paint = !verge && (col < 4 || col > 8) && !track.isPitRoadOpening(x,z);
      if (verge && (col===2 || col===3)) colors.push(0.28,0.29,0.3);
      else if (verge) grass.toArray(colors, colors.length);
      else if (paint) {
        const tint = (col < 2 || col > 10) && i % 4 < 2 ? red : white;
        colors.push(tint.r * 7, tint.g * 7, tint.b * 7);
      } else {
        const shade = col === 6 ? 0.79 - Math.min(0.19, Math.abs(sample.curvature)*14) : 1;
        colors.push(shade, shade, shade);
      }
      if (i && col && (verge || ![2,4,9,11].includes(col))) {
        const a = (i-1)*cols + col-1, b = a + cols;
        indices.push(a,a+1,b+1,a,b+1,b);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map: map ?? null, vertexColors: true, side: THREE.DoubleSide }));
}

function pitPreview(track: TrackSpline, map: THREE.Texture, venue?: string): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Pit preview';
  const structures = buildPitStructures(track, false, venue).group;
  structures.userData.studioPit = true;
  group.add(structures);
  const length = track.pitLength;
  const steps = Math.ceil(length / 2.5);
  const vertices: number[] = [], indices: number[] = [], colors: number[] = [];
  const uv: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const s = length * i / steps;
    const half = track.getPitLaneHalfWidth(s);
    [ -half, -half / 2, 0, half / 2, half, half, track.getPitApronWidth(s) ].forEach((offset, col) => {
      const { x, z } = track.getPitStation(s, offset)!.position;
      const ground = track.queryVisualGround(x, z);
      vertices.push(x, ground.groundY + (ground.surface === 'pitlane' ? 0.02 : -0.018), z);
      uv.push(offset/5, s/5);
      if (col < 5) colors.push(0.94,0.96,1);
      else colors.push(2.5,2.4,2.22);
    });
    if (!i) continue;
    for (const c of [0, 1, 2, 3, 5]) {
      const j = (i - 1) * 7 + c;
      indices.push(j, j + 1, j + 8, j, j + 8, j + 7);
    }
  }
  const visible = clipSurface(vertices, indices, (x, z) => {
    const surface = track.queryGround(x, z, undefined, 0);
    return Math.abs(surface.trackOffset) - surface.trackHalfWidth + 0.03;
  }, [{ values: colors, size: 3 }, { values: uv, size: 2 }]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(visible);
  geometry.computeVertexNormals();
  const lane = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide }));
  lane.userData.studioPit = true;
  group.add(lane);
  if (track.pitLane.joinStyle) group.add(buildPitMergePaint(track, true));

  const sections = track.walls.pitWallSections;
  const wall = new THREE.InstancedMesh(new THREE.BoxGeometry(PIT_WALL_WIDTH, PIT_WALL_HEIGHT, 1),
    new THREE.MeshLambertMaterial({ color: 0xa7a79e }), sections.length);
  const proxy = new THREE.Object3D();
  const tangent = new THREE.Vector3();
  sections.forEach((part, index) => {
    proxy.position.copy(part.center);
    proxy.scale.z = part.length;
    proxy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent.copy(part.tangent));
    proxy.updateMatrix();
    wall.setMatrixAt(index, proxy.matrix);
  });
  group.add(wall);
  return group;
}

export type NodeSelection = Extract<StudioSelection, { type: 'road' | 'pit-point' }>;
export interface PreviewNode { selection: NodeSelection; position: Vec3; label: string }
export interface EditPosition { axis: string; free: boolean; metresPerPixel: number }

const nodeKey = (s: NodeSelection) => s.type === 'road' ? `road-${s.index}` : `pit-${s.at}`;

interface PreviewCallbacks {
  select: (selection?: StudioSelection) => void;
  commit: (selection: ScenerySelection, transform: SceneryTransform) => boolean;
  place: (point: Vec3, options: EditPosition) => void;
  placementSnap: (point: Vec3, options: EditPosition) => SnapMarker | undefined;
  moveNode: (selection: NodeSelection, point: Vec3, options: EditPosition) =>
    { position: Vec3; marker?: SnapMarker; guide?: Vec3[] };
  commitNode: (selection: NodeSelection, point: Vec3) => void;
  moveScenery: (point: Vec3, options: EditPosition) => { position: Vec3; marker?: SnapMarker };
  canInteract: () => boolean;
  paint: (phase: 'start' | 'move' | 'end' | 'cancel', point?: MapPoint) => void;
  pickKerb: (point: MapPoint) => string | undefined;
}

interface PreviewObject {
  wrapper: THREE.Group;
  initial: SceneryTransform;
  size: number;
  defaults?: SceneryTransform;
  treeIndex?: number;
  bounds?: THREE.Box3;
}

export class StudioPreview {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(48, 1, 0.4, 22000);
  private readonly controls: OrbitControls;
  private readonly gizmo: TransformControls;
  private readonly pivot = new THREE.Object3D();
  private readonly bounds = new THREE.Box3();
  private readonly outline = new THREE.Box3Helper(this.bounds, 0xe2f399);
  private readonly ray = new THREE.Raycaster();
  private readonly listeners = new AbortController();
  private readonly observer: ResizeObserver;
  private readonly road = new THREE.Group();
  private readonly props = new THREE.Group();
  private readonly environment = new THREE.Group();
  private readonly venues = new Map<string, Promise<SpaLandscape>>();
  private readonly cover = loadGroundCoverTexture();
  private terrain?: ValleyTerrain;
  private woodland?: ReturnType<typeof buildForest>;
  private forest?: ReturnType<typeof buildForest>;
  private forestSettings?: StudioForest;
  private forestProps = '';
  private woodlandSource?: Float32Array;
  private trees?: Float32Array;
  private woodlandEdits = new Map<string, SceneryTransform | null>();
  private readonly treeBounds = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshBasicMaterial());
  private selectedTree?: PreviewObject;
  private readonly venueObjects = new Map<string, PreviewObject>();
  private readonly placedObjects = new Map<string, PreviewObject>();
  private displayed?: StudioProject;
  private selection?: StudioSelection;
  private pendingTransform?: SceneryTransform;
  private dragOrigin?: { props: SceneryTransform; y: number; axis: string | null };
  private nodeDrag?: { node: PreviewNode; axis: string; pending?: Vec3 };
  private nodes: readonly PreviewNode[] = [];
  private activeNode?: PreviewNode;
  private markers: { position: Vec3; element: HTMLSpanElement; node: PreviewNode }[] = [];
  private readonly overlay = document.createElement('div');
  private readonly snapLabel = document.createElement('span');
  private snapMarker?: SnapMarker;
  private readonly referenceLabel = document.createElement('span');
  private reference?: Vec3;
  private readonly guide = new THREE.Line(new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x77daef, depthTest: false }));
  private readonly grid = new THREE.GridHelper(40, 40, 0x84acca, 0x7296a6);
  private down?: { x: number; y: number; pointer: number; gizmo: boolean };
  private mode: StudioTransformMode = 'translate';
  private snap = 5;
  private temporarilyFree = false;
  private placing = false;
  private brush?: GrassBrush;
  private brushPointer?: number;
  private grass?: ReturnType<typeof buildTrackGrass>;
  private grassPaint?: GrassPaint;
  private lastBrushPreview = -Infinity;
  private readonly brushRing = new THREE.LineLoop(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xd7f492 }));
  private focusWhenReady = false;
  private pendingGroundFrame?: { point: MapPoint; radius: number };
  private readonly ground: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshLambertMaterial>;
  private frame = 0;
  private revision = 0;
  private renderedTrack?: TrackSpline;

  constructor(readonly container: HTMLElement, private readonly callbacks: PreviewCallbacks) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
    this.renderer.setClearColor(0xa8c1cb);
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('aria-label', '3D circuit scene');
    this.scene.fog = new THREE.FogExp2(0xa8c1cb, 0.00034);
    this.container.append(this.renderer.domElement);
    this.overlay.className = 'studio-node-overlay';
    this.overlay.setAttribute('aria-hidden', 'true');
    this.snapLabel.className = 'studio-snap-marker';
    this.referenceLabel.className = 'studio-snap-marker';
    this.referenceLabel.textContent = 'Kerb start';
    this.overlay.append(this.snapLabel, this.referenceLabel);
    this.container.append(this.overlay);
    const sun = new THREE.DirectionalLight(0xffeed1, 2.0);
    sun.position.set(-100, 260, 160);
    const ambient = new THREE.HemisphereLight(0xebf5ff, 0x758a55, 2.0);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(15000, 15000),
      new THREE.MeshLambertMaterial({ color: 0x64814e }));
    this.ground.rotation.x = -Math.PI / 2;
    const circle = Array.from({ length: 72 }, (_, i) => new THREE.Vector3(Math.cos(i / 72 * Math.PI * 2), 0,
      Math.sin(i / 72 * Math.PI * 2)));
    this.brushRing.geometry.setFromPoints(circle);
    this.brushRing.visible = false;
    this.guide.frustumCulled = false;
    this.guide.renderOrder = 4;
    this.guide.visible = false;
    this.grid.visible = false;
    this.grid.material.transparent = true;
    this.grid.material.opacity = 0.28;
    this.grid.material.depthWrite = false;
    this.scene.add(sun, ambient, this.road, this.props, this.ground, this.environment, this.pivot, this.outline,
      this.brushRing, this.guide, this.grid);
    this.outline.visible = false;
    if (!Array.isArray(this.outline.material)) this.outline.material.depthTest = false;
    this.outline.renderOrder = 5;
    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.setSize(0.78);
    this.scene.add(this.gizmo.getHelper());
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.maxPolarAngle = Math.PI * 0.499;
    this.controls.maxDistance = 12000;
    this.controls.addEventListener('change', this.draw);
    this.gizmo.addEventListener('change', this.draw);
    this.gizmo.addEventListener('dragging-changed', event => { this.controls.enabled = !event.value; });
    this.gizmo.addEventListener('mouseDown', () => {
      if (this.activeNode && this.gizmo.axis) {
        this.nodeDrag = { node: this.activeNode, axis: this.gizmo.axis };
        this.gizmo.setTranslationSnap(null);
        return;
      }
      const object = this.selectedObject();
      if (!object) return;
      this.dragOrigin = { props: { ...object.initial }, y: this.pivot.position.y, axis: this.gizmo.axis };
    });
    this.gizmo.addEventListener('objectChange', () => this.movePreview());
    this.gizmo.addEventListener('mouseUp', () => this.finishTransform());
    const canvas = this.renderer.domElement;
    const { signal } = this.listeners;
    canvas.addEventListener('pointerdown', event => {
      if (this.brush && event.button === 0 && this.callbacks.canInteract()) {
        const point = this.surfaceAt(event);
        if (point) {
          canvas.focus({ preventScroll: true });
          this.brushPointer = event.pointerId;
          canvas.setPointerCapture(event.pointerId);
          this.callbacks.paint('start', point);
          return;
        }
      }
      if (event.button === 0 && this.callbacks.canInteract()) {
        canvas.focus({ preventScroll: true });
        this.down = { x: event.clientX, y: event.clientY, pointer: event.pointerId, gizmo: this.gizmo.dragging };
      }
    }, { signal });
    canvas.addEventListener('pointermove', event => {
      if (!this.brush) {
        if (this.placing && !this.down) {
          const point = this.surfaceAt(event);
          this.snapMarker = point && this.callbacks.placementSnap(point, this.editOptions(point, 'XZ', event.shiftKey));
          this.draw();
        }
        return;
      }
      const point = this.surfaceAt(event);
      this.showBrush(point);
      if (point && this.brushPointer === event.pointerId) this.callbacks.paint('move', point);
    }, { signal });
    canvas.addEventListener('pointerleave', () => {
      this.showBrush(undefined);
      if (!this.gizmo.dragging) { this.snapMarker = undefined; this.draw(); }
    }, { signal });
    canvas.addEventListener('pointerup', event => {
      if (this.brushPointer === event.pointerId) {
        this.brushPointer = undefined;
        this.callbacks.paint('end', this.surfaceAt(event));
      } else this.pick(event);
    }, { signal });
    const cancelPointer = () => {
      if (this.brushPointer !== undefined) {
        this.brushPointer = undefined;
        this.callbacks.paint('cancel');
      } else this.cancelTransform();
    };
    canvas.addEventListener('pointercancel', cancelPointer, { signal });
    canvas.addEventListener('lostpointercapture', () => {
      if (this.brushPointer !== undefined) cancelPointer();
    }, { signal });
    window.addEventListener('keydown', this.shiftSnap, { signal });
    window.addEventListener('keyup', this.shiftSnap, { signal });
    window.addEventListener('blur', () => {
      this.temporarilyFree = false;
      this.configureSnap();
      cancelPointer();
    }, { signal });
    this.observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = this.container;
      if (!width || !height) return;
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(width, height);
      this.draw();
    });
    this.observer.observe(container);
  }

  setTool(selection: StudioSelection | undefined, mode: StudioTransformMode, snap: number, placing = false, brush?: GrassBrush): void {
    this.selection = selection;
    this.mode = mode;
    this.snap = snap;
    this.placing = placing;
    this.brush = brush;
    this.snapMarker = undefined;
    this.reference = undefined;
    this.controls.mouseButtons.LEFT = brush ? null : THREE.MOUSE.ROTATE;
    this.controls.mouseButtons.RIGHT = brush ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN;
    if (!brush) this.showBrush(undefined);
    this.renderer.domElement.classList.toggle('studio-placement', placing || Boolean(brush));
    this.configureSnap();
    this.syncGizmo();
  }

  setNodes(nodes: readonly PreviewNode[]): void {
    this.nodes = nodes;
    this.overlay.replaceChildren(this.snapLabel, this.referenceLabel);
    this.markers = nodes.map(node => {
      const element = document.createElement('span');
      element.className = 'studio-node studio-node-' + node.selection.type;
      element.dataset.node = nodeKey(node.selection);
      element.textContent = node.label;
      this.overlay.append(element);
      return { position: node.position, element, node };
    });
    this.syncGizmo();
  }

  showReference(point: Vec3): void {
    this.reference = point;
    this.draw();
  }

  private editOptions(point: Vec3, axis: string, free = this.temporarilyFree): EditPosition {
    const distance = Math.hypot(point.x - this.camera.position.x, point.y - this.camera.position.y, point.z - this.camera.position.z);
    const metresPerPixel = 2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) /
      Math.max(1, this.container.clientHeight);
    return { axis, free, metresPerPixel };
  }

  private updateMarkers(): void {
    this.camera.updateMatrixWorld();
    const screen = new THREE.Vector3();
    const place = (element: HTMLSpanElement, position: Vec3, lift = 0) => {
      screen.set(position.x, position.y + lift, position.z).project(this.camera);
      element.hidden = Math.abs(screen.x) > 1 || Math.abs(screen.y) > 1 || Math.abs(screen.z) > 1;
      if (!element.hidden) {
        element.style.left = `${(screen.x + 1) * 50}%`;
        element.style.top = `${(1 - screen.y) * 50}%`;
      }
    };
    for (const marker of this.markers) {
      const selected = marker.node === this.activeNode;
      marker.element.classList.toggle('studio-node-selected', selected);
      place(marker.element, selected && this.nodeDrag?.pending || marker.position, 0.16);
    }
    if (this.snapMarker) {
      this.snapLabel.textContent = this.snapMarker.label;
      place(this.snapLabel, this.snapMarker.position, 0.2);
    } else this.snapLabel.hidden = true;
    if (this.reference) place(this.referenceLabel, this.reference, 0.2);
    else this.referenceLabel.hidden = true;
  }

  previewGrass(paint: GrassPaint): void {
    const now = performance.now();
    if (now - this.lastBrushPreview < 180) return;
    this.lastBrushPreview = now;
    this.grassPaint = paint;
    this.grass?.setPaint(paint);
    this.draw();
  }

  focusProp(prop: SceneryTransform, size: number, venue = false): void {
    const object = this.selectedObject();
    if (!object) this.focusWhenReady = true;
    const bounds = object && new THREE.Box3().setFromObject(object.wrapper);
    if (bounds && !bounds.isEmpty()) {
      const center = bounds.getCenter(new THREE.Vector3());
      const span = bounds.getSize(new THREE.Vector3());
      const extent = Math.max(3, span.x, span.y, span.z);
      if (object?.wrapper.userData.deck) {
        const angle = prop.yaw*Math.PI/180 + 0.28;
        const distance = Math.max(6, extent * Math.max(1.08, 1.4 / this.camera.aspect));
        this.controls.target.copy(center);
        this.camera.position.set(center.x + distance*Math.sin(angle), center.y + distance*0.26,
          center.z + distance*Math.cos(angle));
        this.controls.update();
        this.draw();
      } else this.focus(center.x, center.y - extent * 0.38, center.z, extent, venue ? 1.4 : 2.6);
    } else this.focus(prop.x, this.groundAt(prop, venue) + prop.lift - Math.max(0, size * 0.38 - 5), prop.z, size);
  }

  frameGround(point: MapPoint, radius: number): void {
    if (!this.terrain || this.container.dataset.scene === 'loading') {
      this.pendingGroundFrame = { point, radius };
      return;
    }
    const { x, z } = point;
    this.focus(x, this.groundAt({ x, z, yaw: 0, lift: 0 }) - radius * 0.38, z, radius, 1.9);
  }

  private configureSnap(): void {
    const enabled = this.snap !== 0 && !this.temporarilyFree;
    // Translation uses the same grid and feature magnets as the map.
    this.gizmo.setTranslationSnap(null);
    this.gizmo.setRotationSnap(enabled ? THREE.MathUtils.degToRad(15) : null);
    this.gizmo.setScaleSnap(enabled ? 0.1 : null);
  }

  private readonly shiftSnap = (event: KeyboardEvent) => {
    if (event.key !== 'Shift') return;
    this.temporarilyFree = event.shiftKey;
    this.configureSnap();
    this.draw();
  };

  private selectedObject(): PreviewObject | undefined {
    if (this.selection?.type === 'prop') return this.placedObjects.get(this.selection.id);
    if (this.selection?.type !== 'venue') return;
    const { id } = this.selection;
    const building = this.venueObjects.get(id);
    if (building || !id.startsWith('tree-') || !this.trees) return building;
    const index = Number(id.slice(5)) * 5;
    if (index < 0 || index >= this.trees.length || !Number.isInteger(index)) return;
    if (this.selectedTree?.treeIndex !== index) {
      const wrapper = new THREE.Group();
      wrapper.add(this.treeBounds);
      const initial = woodlandTransform(this.trees, index);
      this.selectedTree = { wrapper, initial, size: this.trees[index + 3], defaults: initial, treeIndex: index };
    }
    const edit = this.displayed?.venueScenery?.[id];
    if (edit === null) return;
    const object = this.selectedTree;
    object.initial = edit ?? object.defaults!;
    if (!this.dragOrigin) applySceneryTransform(object.wrapper, object.initial, this.groundFor(object, object.initial), object.size);
    return object;
  }

  private groundAt(transform: SceneryTransform, venue = false): number {
    const heightAt = this.terrain?.heightAt ?? (() => this.ground.position.y);
    return venue ? heightAt(transform.x, transform.z) : propGroundHeight(this.renderedTrack, heightAt, transform.x, transform.z);
  }

  private groundFor(object: PreviewObject, transform: SceneryTransform): number {
    const index = object.treeIndex;
    const deck = object.wrapper.userData.deck;
    if (deck && this.terrain) {
      applySceneryTransform(object.wrapper, transform, 0, object.size);
      return foundation(object.wrapper,transform,deck.width,deck.depth,(x,z)=>this.groundAt({ ...transform,x,z }),deck.rise);
    }
    if (index === undefined || !this.trees) return this.groundAt(transform, this.selection?.type === 'venue');
    const reference = this.trees[index + 1] - 0.32;
    const height = this.terrain?.heightAt;
    return height ? reference + height(transform.x, transform.z) - height(this.trees[index], this.trees[index + 2]) : reference;
  }

  private syncGizmo(): void {
    if (this.dragOrigin || this.nodeDrag) return;
    this.activeNode = this.placing || this.brush ? undefined : this.nodes.find(node =>
      this.selection?.type === node.selection.type && nodeKey(this.selection) === nodeKey(node.selection));
    const mode = this.activeNode ? 'translate' : this.mode;
    this.gizmo.setMode(mode);
    this.gizmo.setSpace(mode === 'translate' ? 'world' : 'local');
    this.gizmo.showY = !(this.activeNode?.selection.type === 'pit-point' &&
      (this.activeNode.selection.at === 0 || this.activeNode.selection.at === 1));
    const object = this.placing || this.brush ? undefined : this.selectedObject();
    const grounded = !!object?.wrapper.userData.deck;
    this.gizmo.showX = this.gizmo.showZ = !grounded || mode !== 'rotate';
    if (grounded && mode === 'translate') this.gizmo.showY = false;
    if (this.activeNode) {
      const { x, y, z } = this.activeNode.position;
      this.pivot.position.set(x, y, z);
      this.pivot.rotation.set(0, 0, 0);
      this.pivot.scale.setScalar(1);
      this.pivot.updateMatrixWorld(true);
      this.gizmo.attach(this.pivot);
      this.outline.visible = false;
    } else if (object?.wrapper.visible && (object.wrapper.parent || object.treeIndex !== undefined)) {
      applySceneryTransform(this.pivot, object.initial, this.groundFor(object, object.initial));
      this.pivot.updateMatrixWorld(true);
      this.gizmo.attach(this.pivot);
      this.bounds.setFromObject(object.wrapper);
      this.outline.visible = !this.bounds.isEmpty();
    } else {
      this.gizmo.detach();
      this.outline.visible = false;
    }
    this.draw();
  }

  private movePreview(): void {
    if (this.nodeDrag) {
      const { node, axis } = this.nodeDrag;
      const edit = this.callbacks.moveNode(node.selection, this.pivot.position, this.editOptions(this.pivot.position, axis));
      this.nodeDrag.pending = edit.position;
      this.snapMarker = edit.marker;
      this.guide.geometry.dispose();
      this.guide.geometry = new THREE.BufferGeometry().setFromPoints((edit.guide ?? []).map(point =>
        new THREE.Vector3(point.x, point.y + 0.18, point.z)));
      this.guide.visible = !!edit.guide?.length;
      this.draw();
      return;
    }
    const object = this.selectedObject();
    const start = this.dragOrigin;
    if (!object || !start) return;
    const value = { ...start.props };
    if (this.mode === 'translate') {
      const snapped = this.callbacks.moveScenery(this.pivot.position, this.editOptions(this.pivot.position, start.axis ?? 'XZ'));
      if (start.axis?.includes('X')) value.x = snapped.position.x;
      if (start.axis?.includes('Z')) value.z = snapped.position.z;
      this.snapMarker = snapped.marker;
      if (start.axis?.includes('Y')) {
        const delta = snapped.position.y - start.y;
        value.lift = clamp(start.props.lift + delta, -150, 200);
      }
    } else if (this.mode === 'rotate') {
      value.pitch = THREE.MathUtils.radToDeg(this.pivot.rotation.x);
      value.yaw = THREE.MathUtils.radToDeg(this.pivot.rotation.y);
      value.roll = THREE.MathUtils.radToDeg(this.pivot.rotation.z);
      if (object.wrapper.userData.deck) value.pitch = value.roll = 0;
    } else {
      value.scaleX = editScale(this.pivot.scale.x, 0);
      value.scaleY = editScale(this.pivot.scale.y, 0);
      value.scaleZ = editScale(this.pivot.scale.z, 0);
    }
    this.pendingTransform = value;
    applySceneryTransform(object.wrapper, value, this.groundFor(object, value), object.size);
    if (object.treeIndex !== undefined) this.woodland?.moveTree(object.treeIndex, value);
    this.bounds.setFromObject(object.wrapper);
    this.draw();
  }

  private finishTransform(): void {
    const nodeDrag = this.nodeDrag;
    this.nodeDrag = undefined;
    this.snapMarker = undefined;
    this.guide.visible = false;
    if (nodeDrag?.pending) this.callbacks.commitNode(nodeDrag.node.selection, nodeDrag.pending);
    const payload = this.pendingTransform;
    const target = this.selection;
    this.pendingTransform = undefined;
    this.dragOrigin = undefined;
    if (payload && (target?.type === 'prop' || target?.type === 'venue') && !this.callbacks.commit(target, payload)) {
      const object = this.selectedObject();
      if (object) {
        applySceneryTransform(object.wrapper, object.initial, this.groundFor(object, object.initial), object.size);
        if (object.treeIndex !== undefined) this.woodland?.moveTree(object.treeIndex, object.initial);
      }
    }
    this.syncGizmo();
  }

  cancelTransform(): boolean {
    this.down = undefined;
    if (this.nodeDrag) {
      this.nodeDrag = undefined;
      this.snapMarker = undefined;
      this.guide.visible = false;
      this.gizmo.pointerUp(null);
      this.syncGizmo();
      return true;
    }
    if (!this.dragOrigin) return false;
    this.pendingTransform = undefined;
    this.dragOrigin = undefined;
    this.snapMarker = undefined;
    this.gizmo.pointerUp(null);
    const object = this.selectedObject();
    if (object) {
      applySceneryTransform(object.wrapper, object.initial, this.groundFor(object, object.initial), object.size);
      if (object.treeIndex !== undefined) this.woodland?.moveTree(object.treeIndex, object.initial);
    }
    this.syncGizmo();
    return true;
  }

  private readonly pick = (event: PointerEvent) => {
    const down = this.down;
    this.down = undefined;
    if (!down || down.gizmo || down.pointer !== event.pointerId || event.button !== 0 ||
        Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5 || !this.callbacks.canInteract()) return;
    if (this.brush) return;
    this.setRay(event);
    if (this.placing) {
      const layers = this.terrain ? [this.road, this.terrain.group] : [this.ground];
      const hit = this.ray.intersectObjects(layers, true)[0];
      if (hit) this.callbacks.place(hit.point, this.editOptions(hit.point, 'XZ', event.shiftKey));
      return;
    }
    let closest = 11, clicked: PreviewNode | undefined;
    for (const marker of this.markers) {
      if (marker.element.hidden) continue;
      const box = marker.element.getBoundingClientRect();
      const distance = Math.hypot(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2);
      if (distance >= closest) continue;
      closest = distance;
      clicked = marker.node;
    }
    if (clicked) { this.callbacks.select(clicked.selection); return; }
    const targets = [this.props, ...Array.from(this.venueObjects.values()).map(item => item.wrapper).filter(item => item.visible)];
    if (this.woodland) for (const tile of this.woodland.group.children) if (tile.visible) targets.push(tile as THREE.Group);
    const pit = this.road.children.find(child => child.name === 'Pit preview');
    if (pit) targets.push(pit as THREE.Group);
    const hits = this.ray.intersectObjects(targets, true);
    const terrainHit = hits.length && this.terrain ? this.ray.intersectObject(this.terrain.group, true)[0] : undefined;
    for (const { object, instanceId, distance } of hits) {
      if (terrainHit && distance > terrainHit.distance + 0.14) break;
      const tree = instanceId !== undefined ? object.userData.woodlandIndices?.[instanceId] as number | undefined : undefined;
      if (tree !== undefined) {
        const id = woodlandId(tree);
        if (this.displayed?.venueScenery?.[id] !== null) { this.callbacks.select({ type: 'venue', id }); return; }
        continue;
      }
      for (let node: THREE.Object3D | null = object; node; node = node.parent) {
        const { studioId, studioVenueId, studioPit } = node.userData;
        if (studioId) { this.callbacks.select({ type: 'prop', id: studioId }); return; }
        if (studioVenueId) { this.callbacks.select({ type: 'venue', id: studioVenueId }); return; }
        if (studioPit) { this.callbacks.select({ type: 'pit' }); return; }
      }
    }
    const point = new THREE.Vector3();
    let footprintId: string | undefined;
    let distance = terrainHit?.distance ?? Infinity;
    for (const [id, target] of this.venueObjects) {
      if (!target.wrapper.visible || !target.bounds || !this.ray.ray.intersectBox(target.bounds, point)) continue;
      const depth = this.ray.ray.origin.distanceTo(point);
      if (depth < distance) { footprintId = id; distance = depth; }
    }
    if (footprintId) { this.callbacks.select({ type: 'venue', id: footprintId }); return; }
    const road = this.ray.intersectObject(this.road, true)[0];
    const kerb = road && this.callbacks.pickKerb(road.point);
    if (kerb) { this.callbacks.select({ type: 'kerb', id: kerb }); return; }
    this.callbacks.select();
  };

  private setRay(event: MouseEvent): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.camera.updateMatrixWorld();
    this.ray.setFromCamera(new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2), this.camera);
  }

  private surfaceAt(event: MouseEvent): THREE.Vector3 | undefined {
    this.setRay(event);
    const layers = this.terrain ? [this.road, this.terrain.group] : [this.ground];
    return this.ray.intersectObjects(layers, true)[0]?.point;
  }

  private showBrush(point?: THREE.Vector3): void {
    const brush = this.brush;
    const visible = this.brushRing.visible;
    this.brushRing.visible = Boolean(point && brush);
    if (point && brush) {
      const ring = this.brushRing.geometry.getAttribute('position');
      for (let i = 0; i < ring.count; i++) {
        const a = i / ring.count * Math.PI * 2;
        const x = point.x + Math.cos(a) * brush.radius, z = point.z + Math.sin(a) * brush.radius;
        ring.setXYZ(i, x, this.groundAt({ x, z, yaw: 0, lift: 0 }) + 0.18, z);
      }
      ring.needsUpdate = true;
      this.brushRing.geometry.computeBoundingSphere();
      this.brushRing.material.color.setHex(brush.mode === 'paint' ? 0xd7f492 : 0xf4a686);
    }
    if (point || visible) this.draw();
  }

  fit(project: StudioProject): void {
    const bounds = new THREE.Box3();
    for (const p of project.points) bounds.expandByPoint(new THREE.Vector3(p.x, p.y, p.z));
    for (const p of project.props) bounds.expandByPoint(new THREE.Vector3(p.x, p.height + p.lift, p.z));
    if (bounds.isEmpty()) bounds.set(new THREE.Vector3(-100, 0, -100), new THREE.Vector3(100, 0, 100));
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const distance = Math.max(100, size.length() * 1.12);
    this.controls.target.copy(center);
    this.camera.position.copy(center).add(new THREE.Vector3(-0.54 * distance, 0.85 * distance, 0.72 * distance));
    this.controls.update();
    this.draw();
  }

  zoom(factor: number): void {
    this.camera.position.sub(this.controls.target).multiplyScalar(1 / factor).add(this.controls.target);
    this.controls.update();
    this.draw();
  }

  focus(x: number, y: number, z: number, size: number, distanceFactor = 2.6): void {
    const distance = Math.max(3, size * distanceFactor);
    this.controls.target.set(x, y + size * 0.38, z);
    this.camera.position.copy(this.controls.target).add(new THREE.Vector3(-distance * 0.8, distance * 0.46, distance));
    this.controls.update();
    this.draw();
  }

  async render(project: StudioProject, track: TrackSpline | undefined, models: StudioModels, layout: SceneryLayout): Promise<void> {
    const revision = ++this.revision;
    if (this.displayed?.id !== project.id) this.cancelTransform();
    this.displayed = project;
    if (track !== this.renderedTrack) {
      this.container.dataset.scene = 'loading';
      const venue = track && MAPPED_CIRCUITS.find(circuit => circuit.id === project.source);
      if (venue && !this.venues.has(venue.id)) {
        const loading = loadSpaLandscape(venue.landscape);
        this.venues.set(venue.id, loading);
        void loading.catch(() => this.venues.delete(venue.id));
      }
      const [cover, landscape] = await Promise.all([this.cover, venue && this.venues.get(venue.id), venue && prepareVenueModels(venue.id)]);
      if (revision !== this.revision) return;
      this.clearRoad();
      this.renderedTrack = track;
      if (track) {
        const authored = Boolean(project.kerbs);
        const pavement = studioAsphalt(project.finish).clone();
        this.road.add(roadMesh(track, true, authored), roadMesh(track, false, authored, pavement));
        const paint=venue && buildVenueRunoffPaint(track,venue.id);
        if (paint) this.road.add(paint);
        if (authored && track.kerbZones.length) this.road.add(new THREE.Mesh(editedKerbGeometry(track),
          new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
        if (track.pitLane.boxes) this.road.add(pitPreview(track, pavement, venue?.id));
        this.terrain = landscape ? buildSpaTerrain({ ...landscape, aerial: landscape.aerial.clone() }, cover, track)
          : buildValleyTerrain(track, cover.clone(), undefined, 'studio');
        this.environment.add(this.terrain.group);
        this.road.add(buildVergeFill(track, this.terrain.heightAt));
        const pits = track.pitLane.boxes ? (x: number, z: number) => {
          const pit = track.getPitLocation(x, z);
          return Boolean(pit && pit.offset > 0 && pit.offset < track.getPitApronWidth(pit.s) + track.getPitGarageDepth(pit.s));
        } : undefined;
        const objects = venue && landscape ? buildMappedTrackside(track, this.terrain, venue.landscape, undefined, true) : undefined;
        const occupied = (x: number, z: number) => Boolean(pits?.(x, z) || objects?.isOccupied(x, z));
        this.grass = buildTrackGrass(createFoliagePlacement(track, this.terrain, this.props, occupied), 1, project.grass);
        this.grassPaint = project.grass;
        this.environment.add(this.grass.group);
        if (venue && landscape && objects) {
          this.environment.add(objects.group);
          const defaults = new Map(venueSceneryItems(track, venue.landscape).map(item => [item.id, originalSceneryTransform(item)]));
          for (const wrapper of objects.group.children as THREE.Group[]) {
            const id = wrapper.userData.studioVenueId as string | undefined;
            const initial = id ? defaults.get(id) : undefined;
            if (id && initial) this.venueObjects.set(id, { wrapper, initial, size: 1, defaults: initial });
          }
          this.woodlandSource = landscape.trees;
        }
      }
    }
    const forestProps = JSON.stringify(layout.buildings.map(site => site.outline));
    if (track && this.terrain && (this.forestSettings !== project.forest || this.forestProps !== forestProps ||
        (!this.forest && !this.woodland && this.woodlandSource))) {
      this.forest?.dispose();
      this.woodland?.dispose();
      this.forest = this.woodland = undefined;
      this.forestSettings = project.forest;
      this.forestProps = forestProps;
      this.trees = undefined;
    }
    if (this.grassPaint !== project.grass) {
      this.grassPaint = project.grass;
      this.grass?.setPaint(project.grass);
    }
    const base = Math.min(0, ...project.points.map(point => point.y)) - 3;
    this.ground.position.y = base;
    this.ground.visible = !this.terrain;
    for (const [id, object] of this.venueObjects) {
      const override = project.venueScenery?.[id];
      object.wrapper.visible = override !== null && !layout.blocked.has(`venue:${id}`);
      if (override) object.initial = { ...override };
      else if (object.defaults) object.initial = object.defaults;
      applySceneryTransform(object.wrapper, object.initial, this.groundAt(object.initial, true));
      const deck = object.wrapper.userData.deck;
      if (deck && this.terrain) foundation(object.wrapper,object.initial,deck.width,deck.depth,(x,z)=>this.groundAt({...object.initial,x,z}),deck.rise);
      object.bounds = (object.bounds ?? new THREE.Box3()).setFromObject(object.wrapper);
    }
    const newTrees = new Map(Object.entries(project.venueScenery ?? {}).filter(([id]) => id.startsWith('tree-')));
    for (const id of new Set([...this.woodlandEdits.keys(), ...newTrees.keys()])) {
      if (newTrees.get(id) !== this.woodlandEdits.get(id)) this.woodland?.moveTree(Number(id.slice(5)) * 5, newTrees.get(id));
    }
    this.woodlandEdits = newTrees;
    this.syncGizmo();
    this.draw();
    const objects = await Promise.all(project.props.filter(prop => !layout.blocked.has(`prop:${prop.id}`)).map(async prop => {
      const asset = await models.get(prop.assetId, prop.detail);
      const wrapper = placeStudioProp(asset, prop, this.groundAt(prop), (x,z)=>this.groundAt({...prop,x,z}));
      wrapper.userData.studioId = prop.id;
      return { id: prop.id, wrapper, initial: { ...prop }, size: prop.height };
    }));
    if (revision !== this.revision) return;
    this.props.clear();
    this.placedObjects.clear();
    for (const item of objects) {
      this.props.add(item.wrapper);
      this.placedObjects.set(item.id, item);
    }
    this.syncGizmo();
    if (this.focusWhenReady) {
      this.focusWhenReady = false;
      const object = this.selectedObject();
      if (object) this.focusProp(object.initial, object.size, this.selection?.type === 'venue');
    }
    this.container.dataset.scene = 'ready';
    if (this.pendingGroundFrame) {
      const { point, radius } = this.pendingGroundFrame;
      this.pendingGroundFrame = undefined;
      this.frameGround(point, radius);
    }
  }

  private readonly draw = () => {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      const point = this.pivot.position;
      this.grid.visible = Boolean(this.gizmo.object && this.snap && this.gizmo.mode === 'translate' && !this.temporarilyFree);
      if (this.grid.visible) {
        const step = this.snap < 0 ? adaptiveGrid(this.editOptions(point, 'XZ').metresPerPixel) : this.snap;
        this.grid.scale.setScalar(step);
        this.grid.position.set(snapValue(point.x, step), point.y + 0.085, snapValue(point.z, step));
      }
      this.woodland?.update(this.camera, 1);
      this.forest?.update(this.camera, 1, false);
      this.grass?.update(this.camera, performance.now() / 1000, 1, true);
      this.renderer.render(this.scene, this.camera);
      this.updateMarkers();
    });
  };

  private clearRoad(): void {
    this.woodland?.dispose();
    this.forest?.dispose();
    disposeStudioObjects(this.road, this.environment);
    this.road.clear();
    this.environment.clear();
    this.venueObjects.clear();
    this.terrain = undefined;
    this.woodland = undefined;
    this.forest = undefined;
    this.forestProps = '';
    this.forestSettings = undefined;
    this.woodlandSource = undefined;
    this.grass = undefined;
    this.trees = undefined;
    this.selectedTree = undefined;
    this.woodlandEdits.clear();
  }

  dispose(): void {
    this.revision++;
    this.listeners.abort();
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    this.gizmo.dispose();
    this.clearRoad();
    disposeStudioObjects(this.outline, this.treeBounds, this.brushRing, this.guide, this.grid);
    void this.cover.then(texture => texture.dispose(), () => {});
    for (const source of this.venues.values()) void source.then(landscape => {
      landscape.aerial.dispose();
    }, () => {});
    this.ground.geometry.dispose();
    this.ground.material.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.overlay.remove();
  }
}
