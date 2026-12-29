import { reviewLayout, bendColors } from './layoutReview';
import { isBoard, circuitAsset, corridorBlocker, isStand } from '../track/circuitAssets';
import { planSceneryRow, type RowSettings, type RowPreview } from './sceneryRows';
import { elevationProfile, layerRail } from './workspace';
import './studio.css';
import { clamp } from '../core/math';
import type { Vec3 } from '../core/types';
import { lapFraction, type StudioKerb } from '../track/kerbs';
import type { LineKind, StudioLine } from '../track/trackLines';
import { CIRCUIT_CATALOG, type MappedCircuitId } from '../track/mappedCircuits';
import { originalSceneryTransform, venueSceneryItems, woodlandId, woodlandTransform, type VenueSceneryItem } from '../track/spaTrackside';
import { loadMappedWoodland } from '../track/spaTerrain';
import { PIT_BOX_OFFSET, type TrackSpline } from '../track/trackSpline';
import { escapeHtml } from '../ui/html';
import { assetAccept, assetsFromFiles, describeAsset, scenery, StudioModels } from './assets';
import { StudioMap, type MapPoint, type MapScenery, type ScenerySelection, type StudioSelection, type StudioTool } from './map';
import { localSceneryPoint } from './mapGizmo';
import { editScale, snapValue, type SceneryTransform, type StudioHandle, type StudioTransformMode } from './placement';
import { StudioPreview, type EditPosition, type NodeSelection, type PreviewNode } from './preview';
import { adaptiveGrid, constructionSnap, alignPoint, snapToRoad, type RoadSnap, type SnapMarker } from './snapping';
import { calibrateReference, presetSize, readReferenceImage, referenceBounds, referenceInspector, referenceOutline,
  referencePanel, referencePresets, snapToReference, type ReferencePreset, type StudioReference } from './reference';
import { forestCrownRadius, forestDefaults, forestSites } from '../track/forest';
import { forestInspector } from './forestPanel';
import { pitMergeSections } from '../track/pitMerges';
import { buildingsOverlap } from '../track/buildingSites';
import { propBuildingSite, propTreeRadius, sceneryLayout, treeClearance, venueBuildingSite,
  type AssetFootprint, type SceneryLayout } from './sceneryLayout';
import { pitEditorInspector, pitEditorSidebar, pitFields, pitPointName, type PitAnchor, type PitNumberField } from './pitEditor';
import { parallelPitDefaults, venuePitDefaults, type StudioGarageStyle, type StudioPit } from './pitLane';
import {
  defaultPitControls, offsetPitPath, pitControlBase, pitControlOffset, pitControlPosition, pitJoin, pitHandle,
  type PitControl, type PitPath,
} from './pitRoute';
import { kerbAt, kerbStation, renderGrassInspector, renderKerbInspector, renderKerbList, renderLineInspector, renderLineList } from './surfaceTools';
import { brushCells, initialGrassBrush, MAX_GRASS_CELLS, paintGrassCell, type GrassBrush } from './grassBrush';
import {
  buildStudioTrack, fitPit, createProject, createVenueProject, editableKerbs, loadStudioLibrary, MAX_POINTS, MAX_PROPS, MIN_ROAD_POINTS, roadPoint, withinLengthLimit,
  saveStudioLibrary, studioId, validateLayout, WORLD_LIMIT,
  type StudioLibrary, type StudioProject, type StudioProp, type StudioTemplate,
} from './project';
import { exportRoadCsv, importRoadCsv } from './survey';
import { exportTrackJson, importTrackJson } from './trackJson';

const formatNumber = new Intl.NumberFormat();
const labelNumber = (label: string, name: string, value: number, min: number, max: number, step = 1) =>
  `<label class="studio-field"><span>${label}</span><input type="number" data-field="${name}" min="${min}" max="${max}" step="${step}" value="${Number(value.toFixed(2))}"></label>`;

const content = `
  <header class="studio-header">
    <button data-action="exit" class="studio-back" title="Return to the showroom">← <span>Showroom</span></button>
    <div class="studio-title"><h1 id="studio-title">Track Editor</h1><span>LIMITLINE</span></div>
    <details class="studio-menu"><summary>Projects ▾</summary>
      <div class="studio-section studio-projects">
        <label for="studio-project">My projects</label>
        <select id="studio-project" aria-label="Saved track projects"></select>
        <div class="studio-project-actions">
          <select id="studio-template" aria-label="New track template">
            <option value="blank">Blank layout</option><option value="club">Club circuit</option><option value="technical">Technical circuit</option>
            <option value="oval">Banked speedway</option><option value="coastal">Coastal ridge</option>
          </select><button data-action="new" title="Create track">New</button>
        </div>
        <label for="studio-venue">Built-in circuits · ${CIRCUIT_CATALOG.length}</label>
        <div class="studio-project-actions">
          <select id="studio-venue" aria-label="Built-in circuit to edit">
            ${CIRCUIT_CATALOG.map(venue => `<option value="${venue.id}">${venue.shortName} · ${(venue.lengthM/1000).toFixed(3)} km</option>`).join('')}
          </select><button data-action="edit-venue" title="Create an editable copy of the built-in circuit">Edit copy</button>
        </div>
        <div class="studio-project-actions">
          <button data-action="export-json" title="Download this track as compact JSON">Export JSON</button>
          <button data-action="export-csv" title="Download road stations in local metres only">Road CSV</button>
        </div>
        <div class="studio-project-actions">
          <button data-action="import-json" title="Import a project or road stations as a new circuit">Import JSON or CSV</button>
        </div>
        <div class="studio-project-actions"><button data-action="duplicate-project">Duplicate</button>
        <button data-action="delete-project" class="studio-danger">Delete project</button></div>
      </div>
    </details>
    <div class="studio-title-field">
      <label for="studio-name">Track name</label>
      <input id="studio-name" type="text" maxlength="60" autocomplete="off" aria-label="Track name">
    </div>
    <div class="studio-header-actions">
      <span id="studio-save-state" role="status">Draft</span>
      <button data-action="save" class="studio-secondary">Save</button>
      <button data-action="play" class="studio-primary">Test drive <span aria-hidden="true">↗</span></button>
    </div>
  </header>
  <div class="studio-body">
    <aside class="studio-library" aria-label="Projects and assets">
      <nav class="studio-sidebar-tabs" aria-label="Editor layers">${layerRail}</nav>
    </aside>
    <main class="studio-workspace" aria-label="Circuit drawing workspace">
      <div class="studio-toolbar">
        <div class="studio-tool-group" aria-label="Drawing tools">
          <button data-tool="select" aria-pressed="true" title="Select (V)"><span aria-hidden="true">↖</span> Select</button>
          <button data-tool="road" aria-pressed="false" title="Draw road (R)"><span aria-hidden="true">⎯</span> Draw road</button>
          <button data-tool="prop" aria-pressed="false" title="Place scenery (A)"><span aria-hidden="true">＋</span> Place scenery</button>
        </div>
      <div class="studio-transform-bar" aria-label="Transform tools">
        <div class="studio-tool-group" data-transforms>
          <button data-transform="translate" title="Move (G)">Move</button>
          <button data-transform="rotate" title="Rotate (E)">Rotate</button>
          <button data-transform="scale" title="Scale (S)">Scale</button>
        </div>
        <details class="studio-menu"><summary>Snap ▾</summary><div class="studio-tool-group studio-snapping" aria-label="Snapping">
          <label class="studio-snap">Grid <select id="studio-snap" aria-label="Grid snap">
            <option value="0">Off</option><option value="-1" selected>Auto</option><option value="0.25">0.25 m</option>
            <option value="1">1 m</option><option value="5">5 m</option><option value="10">10 m</option><option value="25">25 m</option>
          </select></label>
          <label class="studio-snap">Road snap <select id="studio-road-snap" aria-label="Road snap">
            <option value="auto">Auto</option><option value="center">Center</option><option value="edge">Edge</option><option value="off">Off</option>
          </select></label>
        </div>
        </details><button data-action="frame-selection" title="Frame selection (F)">Frame</button>
      </div>
        <button data-action="focus" title="Hide panels for focused editing. Escape restores them." aria-pressed="false">Focus</button>
        <div class="studio-tool-group studio-views" aria-label="Workspace view">
          <button data-action="view-map" aria-pressed="true">Map</button>
          <button data-action="view-3d" aria-pressed="false">3D</button>
        </div>
      </div>
      <div class="studio-stage">
        <canvas class="studio-map" aria-label="Track layout map"></canvas>
        <div class="studio-preview" hidden></div>
        <details class="studio-review" hidden open>
          <summary>Layout estimates · /100</summary>
          <div class="studio-scores"></div>
          <label><input type="checkbox" checked> Corner difficulty ${['Easy','Medium','Hard'].map((v,i)=>`<b style="color:${bendColors[i]}">${v}</b>`).join('')}</label>
        </details>
        <div class="studio-map-label"><span aria-hidden="true">↑</span> N</div>
        <div class="studio-view-controls" aria-label="View controls">
          <button data-action="zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
          <button data-action="zoom-out" title="Zoom out" aria-label="Zoom out">−</button>
          <button data-action="fit" title="Fit circuit (F)" aria-label="Fit circuit">▣</button>
        </div>
        <div class="studio-blank" hidden><strong>Start your layout</strong><span>Place four or more points to draw a closed road.</span></div>
        <div class="studio-drop" hidden>Drop model files to import</div>
      </div>
      <div class="studio-status-bar">
        <span id="studio-hint"></span>
        <span class="studio-snap-key"><kbd>Shift</kbd> Free move</span>
      </div>
    </main>
    <aside class="studio-inspector" aria-label="Inspector">
      <div class="studio-dock-top"><strong></strong><button data-action="close-panel" aria-label="Hide properties">×</button></div>
      <div class="studio-sidebar-content"></div>
      <div class="studio-inspector-content"></div>
    </aside>
  </div>
  <footer class="studio-footer">
    <div class="studio-metrics" aria-label="Track statistics"></div>
    <p class="studio-validation" role="status"></p>
    <div class="studio-history"><button data-action="undo" disabled title="Undo (Ctrl+Z)">Undo</button><button data-action="redo" disabled title="Redo (Ctrl+Shift+Z)">Redo</button></div>
  </footer>
  <input id="studio-files" type="file" accept="${assetAccept}" multiple hidden>
  <input id="studio-reference-file" type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/bmp" hidden>
  <input id="studio-json-file" type="file" accept=".json,.csv,application/json,text/csv" hidden>
`;

interface Drag {
  pointerId: number;
  lastX: number;
  lastY: number;
  origin: MapPoint;
  mode: 'pan' | 'move' | 'click' | 'grass' | 'kerb' | 'line-point' | 'pit-point';
  selection?: StudioSelection;
  handle?: StudioHandle;
  original?: SceneryTransform;
  angle?: number;
  before?: StudioProject;
  kerb?: { original: StudioKerb; at: number; handle?: 'start' | 'end' | 'width' };
  linePoint?: { id: string; index: number };
  pitPoint?: { at: number; position: Vec3; handle?: ReturnType<typeof pitHandle> };
}

interface EditorOptions {
  close: () => void;
  play: (projectId: string, pitTest: boolean) => void;
  openPits?: boolean;
}

class StudioEditor {
  private readonly eventListeners = new AbortController();
  private readonly map: StudioMap;
  private readonly previewContainer: HTMLDivElement;
  private readonly models: StudioModels;
  private preview?: StudioPreview;
  private previewProjectId?: string;
  private track?: TrackSpline;
  private selection?: StudioSelection;
  private transformMode: StudioTransformMode = 'translate';
  private venueItems: VenueSceneryItem[] = [];
  private trees?: Float32Array;
  private woodlandSource?: MappedCircuitId;
  private readonly footprints = new Map<string, AssetFootprint>();
  private scenerySites: SceneryLayout = { buildings: [], blocked: new Map() };
  private activeAsset = 'Spielberg';
  private row: RowSettings = { count: 1, gap: 1, setback: 3, follow: true };
  private ghosts?: RowPreview[];
  private tool: StudioTool = 'select';
  private panel: 'road' | 'pit' | 'scenery' | 'kerb' | 'line' | 'grass' | 'forest' | 'reference' = 'road';
  private draftedLine?: StudioLine;
  private linePreset: { kind: LineKind; color: StudioLine['color']; width: number } = { kind: 'solid', color: 'white', width: 0.18 };
  private presets?: ReferencePreset[];
  private referenceImage?: ImageBitmap;
  private referenceBlob?: Blob;
  private outline?: { reference: StudioReference; points: MapPoint[] };
  private calibration?: { distance: number; points: MapPoint[] };
  private forestMap?: { track: TrackSpline; sites: Float32Array; settings: NonNullable<StudioProject['forest']>; props: string };
  private autoKerbs: StudioKerb[] = [];
  private draftedKerb?: StudioKerb;
  private brush = { ...initialGrassBrush };
  private grassStroke?: { before: StudioProject; touched: Map<string, number>; cells: number; last?: MapPoint };
  private lastGrassPoint?: MapPoint;
  private fileDepth = 0;
  private assetFilter = '';
  private pitAnchor?: PitAnchor;
  private pitBase?: PitPath;
  private defaultPitPoints: PitControl[] = [];
  private pitDraft?: PitControl[];
  private addingPitPoint = false;
  private view: 'map' | '3d' = 'map';
  private past: StudioProject[] = [];
  private future: StudioProject[] = [];
  private drag?: Drag;
  private cursor?: MapPoint;
  private snap = -1;
  private roadSnap: RoadSnap = 'auto';
  private snapMarker?: SnapMarker;
  private kerbStart?: StudioKerb;
  private kerbPick?: 'start' | 'end' | 'move';
  private spaceHeld = false;
  private issue?: string;
  private pending?: { before: StudioProject; selection?: StudioSelection };
  private conflict?: MapPoint;
  private angleStep = 0;
  private status = '';
  private dirty = false;
  private busy = false;
  private closed = false;
  private statisticsVersion = 0;
  constructor(readonly root: HTMLElement, private readonly library: StudioLibrary,
    private readonly options: EditorOptions, private persisted: boolean) {
    if (options.openPits) this.panel = 'pit';
    this.root.innerHTML = content;
    this.q('.studio-inspector').hidden = !options.openPits;
    this.root.classList.add('track-studio');
    this.root.setAttribute('aria-labelledby', 'studio-title');
    this.models = new StudioModels(library.assets);
    this.previewContainer = this.q('.studio-preview');
    this.map = new StudioMap(this.q('.studio-map'), () => {
      if (this.awaitingFit) this.fit();
      this.drawMap();
    });
    this.awaitingFit = true;
    const { signal } = this.eventListeners;
    this.root.addEventListener('pointerdown', event => {
      for (const menu of this.root.querySelectorAll<HTMLDetailsElement>('.studio-menu[open]')) {
        if (!menu.contains(event.target as Node)) menu.open = false;
      }
    }, {signal});
    this.root.addEventListener('click', this.click, { signal });
    this.root.addEventListener('change', this.change, { signal });
    this.root.addEventListener('input', this.input, { signal });
    this.root.addEventListener('keydown', this.key, { signal });
    this.root.addEventListener('dragenter', this.dragFiles, { signal });
    this.root.addEventListener('dragleave', this.dragFiles, { signal });
    this.root.addEventListener('dragover', this.dragFiles, { signal });
    this.root.addEventListener('drop', this.dragFiles, { signal });
    window.addEventListener('keyup', event => { if (event.code === 'Space') this.spaceHeld = false; }, { signal });
    window.addEventListener('blur', () => { this.spaceHeld = false; }, { signal });
    window.addEventListener('beforeunload', event => {
      if (!this.dirty || this.closed) return;
      event.preventDefault();
      event.returnValue = '';
    }, { signal });
    this.q('.studio-review input').addEventListener('change', () => this.drawMap());
    const canvas = this.map.canvas;
    canvas.addEventListener('pointerdown', this.pointerDown, { signal });
    canvas.addEventListener('pointermove', this.pointerMove, { signal });
    canvas.addEventListener('pointerup', this.pointerUp, { signal });
    canvas.addEventListener('pointercancel', () => this.cancelDrag(), { signal });
    canvas.addEventListener('lostpointercapture', () => this.cancelDrag(), { signal });
    canvas.addEventListener('pointerleave', () => {
      this.cursor = undefined;
      this.ghosts = undefined;
      this.snapMarker = undefined;
      this.drawMap();
    }, { signal });
    canvas.addEventListener('contextmenu', event => event.preventDefault(), { signal });
    canvas.addEventListener('wheel', event => {
      event.preventDefault();
      const { x, z } = this.relative(event);
      this.map.magnify(Math.exp(clamp(-event.deltaY * 0.0015, -0.45, 0.45)), x, z);
      this.drawMap();
    }, { signal, passive: false });
    this.update();
    this.q<HTMLButtonElement>('[data-action="exit"]').focus();
  }

  private awaitingFit = false;
  private q<T extends HTMLElement>(selector: string): T { return this.root.querySelector<T>(selector)!; }
  private get project(): StudioProject {
    return this.library.projects.find(project => project.id === this.library.activeId) ?? this.library.projects[0];
  }

  private get pit(): StudioPit | undefined {
    if (this.project.pit === null) return undefined;
    return this.project.pit ?? (this.project.source && this.track ? venuePitDefaults(this.track) : undefined);
  }

  private get pitPoints(): readonly PitControl[] {
    return this.pitBase ? this.pitDraft ?? this.pit?.points ?? this.defaultPitPoints : [];
  }

  private get selectedPitPoint(): PitControl | undefined {
    const selection = this.selection;
    return selection?.type === 'pit-point' ? this.pitPoints.find(point => point.at === selection.at) : undefined;
  }

  private curveHandle() {
    const point = this.selectedPitPoint;
    if (!point || !this.pitBase || this.panel !== 'pit' || this.pitAnchor || this.addingPitPoint) return;
    return pitHandle(this.pitBase, point, this.map.metresFor(58));
  }

  private pitMapPoints() {
    return this.pitBase ? this.pitPoints.map(point => ({ ...pitControlPosition(this.pitBase!, point), at: point.at })) : [];
  }

  private get kerbs(): StudioKerb[] { return this.project.kerbs ?? this.autoKerbs; }

  private get selectedKerb(): StudioKerb | undefined {
    const selection = this.selection;
    return selection?.type === 'kerb' ? this.kerbs.find(kerb => kerb.id === selection.id) : undefined;
  }

  private get lines(): StudioLine[] { return this.project.lines ?? []; }

  private get lineIndex() {
    return this.selection?.type === 'line' ? this.selection.index ?? 0 : 0;
  }

  private get previewLines() {
    const draft = this.draftedLine;
    return draft ? [...this.lines.filter(l => l.id !== draft.id), draft] : this.lines;
  }

  private get selectedLine(): StudioLine | undefined {
    if (this.draftedLine) return this.draftedLine;
    const selection = this.selection;
    return selection?.type === 'line' ? this.lines.find(line => line.id === selection.id) : undefined;
  }

  private sceneryTransform(selection = this.selection): SceneryTransform | undefined {
    if (selection?.type === 'prop') return this.project.props.find(prop => prop.id === selection.id);
    if (selection?.type !== 'venue') return;
    const venue = this.venueItems.find(item => item.id === selection.id);
    const edited = this.project.venueScenery?.[selection.id];
    if (edited === null) return;
    if (edited) return edited;
    const tree = this.treeIndex(selection.id);
    if (tree !== undefined) return woodlandTransform(this.trees!, tree);
    if (venue) return originalSceneryTransform(venue);
  }

  private treeIndex(id: string): number | undefined {
    if (!id.startsWith('tree-') || !this.trees) return;
    const index = Number(id.slice(5)) * 5;
    if (Number.isInteger(index) && index >= 0 && index < this.trees.length) return index;
  }

  private loadVenueWoodland(): void {
    const source = this.project.forest ? undefined : this.project.source;
    if (source === this.woodlandSource) return;
    this.woodlandSource = source;
    this.trees = undefined;
    if (!source) return;
    void loadMappedWoodland(source).then(trees => {
      if (this.closed || source !== this.woodlandSource) return;
      this.trees = trees;
      this.drawMap();
      if (this.selection?.type === 'venue') this.renderInspector();
    }, () => {
      if (!this.closed && source === this.woodlandSource) this.setMessage('Venue trees could not be loaded.');
    });
  }

  private mapScenery(): MapScenery[] {
    const items: MapScenery[] = [];
    if (this.panel !== 'scenery') return items;
    if (this.trees) {
      const dense = this.map.metresFor(1) <= 2.15;
      const selectedTree = this.selection?.type === 'venue' ? this.treeIndex(this.selection.id) : undefined;
      for (let i = 0; i < this.trees.length; i += 5) {
        if (!dense && i !== selectedTree) continue;
        const id = woodlandId(i);
        const edit = this.project.venueScenery?.[id];
        if (edit === null) continue;
        const transform = edit ?? woodlandTransform(this.trees, i);
        if (i !== selectedTree && !this.map.shows(transform)) continue;
        const overlap = treeClearance(transform.x, transform.z, forestCrownRadius(this.trees, i, edit), this.scenerySites.buildings, this.track);
        if (overlap && !edit) continue;
        const height = this.trees[i + 3];
        items.push({ selection: { type: 'venue', id }, transform, angle: 0,
          color: overlap ? '#b77463' : '#657e55', width: height, depth: height });
      }
    }
    for (const item of this.venueItems) {
      const selection = { type: 'venue', id: item.id } as const;
      const transform = this.sceneryTransform(selection);
      if (transform) items.push({ selection, transform, angle: 0,
        color: this.scenerySites.blocked.has(`venue:${item.id}`) ? '#b77463' : '#9db4b6', width: item.width, depth: item.depth });
    }
    for (const prop of this.project.props) {
      const footprint = this.footprints.get(prop.assetId) ?? { width: 0.8, depth: 0.8 };
      items.push({ selection: { type: 'prop', id: prop.id }, transform: prop, angle: 0,
        width: footprint.width * prop.height, depth: footprint.depth * prop.height,
        color: this.scenerySites.blocked.has(`prop:${prop.id}`) ? '#b77463' : describeAsset(prop.assetId, this.library.assets).color });
    }
    return items;
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.eventListeners.abort();
    this.preview?.dispose();
    this.referenceImage?.close();
    this.map.dispose();
    this.models.dispose();
  }

  private exit(): void {
    if (this.busy || this.dirty && !window.confirm('Close the Track Editor and discard unsaved changes?')) return;
    this.dispose();
    this.options.close();
  }

  private setMessage(message: string): void {
    this.status = message;
    this.updateStatus();
  }

  private updateStatus(): void {
    const message = this.q('.studio-validation');
    message.textContent = this.status || this.issue || 'Ready to test';
    message.classList.toggle('studio-warning', Boolean(this.status || this.issue));
    this.q('#studio-save-state').textContent = this.busy ? 'Working…' : this.dirty ? 'Unsaved' :
      this.persisted ? 'Saved on this device' : 'Draft';
    this.q<HTMLButtonElement>('[data-action="play"]').disabled = this.busy || Boolean(this.issue);
    this.q<HTMLButtonElement>('[data-action="save"]').disabled = this.busy;
    const testPits = this.root.querySelector<HTMLButtonElement>('[data-action="test-pits"]');
    if (testPits) testPits.disabled = this.busy || Boolean(this.issue) || !this.track?.pitLane.boxes;
  }

  private review?: ReturnType<typeof reviewLayout>;

  private rebuildTrack(): void {
    const points = this.project.points;
    const distinct = points.every((point, i) => {
      const next = points[(i + 1) % points.length];
      return Math.hypot(point.x - next.x, point.z - next.z) > 0.2;
    });
    this.pitBase = undefined;
    this.track = points.length >= MIN_ROAD_POINTS && distinct && withinLengthLimit(points)
      ? buildStudioTrack(this.project, path => { this.pitBase = path; }) : undefined;
    const review = this.review = this.track && reviewLayout(this.track);
    this.q('.studio-review').hidden = !review || this.view === '3d';
    if (review) this.q('.studio-scores').innerHTML = `
      <span title="Road width, passing opportunities and cornering score">Raceability <strong>${review.raceability}</strong></span>
      <span title="Mix of corner radii and smoothness of curvature changes">Cornering <strong>${review.cornering}</strong></span>
      <span title="Wide straights over 100 m leading into braking zones per lap distance">Overtaking <strong>${review.overtaking}</strong></span>`;
    this.defaultPitPoints = this.pitBase ? defaultPitControls(this.pitBase) : [];
    this.autoKerbs = this.track && !this.project.kerbs ? editableKerbs(this.track) : [];
    const venue = CIRCUIT_CATALOG.find(circuit => circuit.id === this.project.source);
    this.venueItems = this.track && venue ? venueSceneryItems(this.track, venue.landscape, true) : [];
    this.loadVenueWoodland();
  }

  private update(rebuild = true, paintOnly = false): void {
    if (rebuild) this.rebuildTrack();
    const edit = this.pending;
    this.pending = undefined;
    let validation = rebuild ? validateLayout(this.project, this.track) : { issue: this.issue, blocked: false, position: undefined };
    this.conflict = validation.position;
    if (edit) {
      const before = edit.before;
      const geometry = rebuild && (JSON.stringify(before.points) !== JSON.stringify(this.project.points) ||
        JSON.stringify(before.pit) !== JSON.stringify(this.project.pit));
      if (geometry && !validation.blocked) {
        const previous = this.scenerySites;
        this.refreshScenerySites();
        const blocked = [...this.scenerySites.blocked].find(([id]) => !previous.blocked.has(id));
        if (blocked) {
          const site = previous.buildings.find(item=>item.id===blocked[0]);
          if (site) {
            this.conflict = {x:(site.minX+site.maxX)/2,z:(site.minZ+site.maxZ)/2};
            validation = {blocked:true,issue:site.name+' would overlap '+blocked[1].name+'.',position:this.conflict};
          }
        }
      }
      if (geometry && validation.blocked) {
        this.library.projects[this.library.projects.indexOf(this.project)] = before;
        this.selection = edit.selection;
        this.status = 'Edit blocked · ' + validation.issue;
        this.rebuildTrack();
        validation = validateLayout(this.project, this.track);
      } else {
        this.past.push(before);
        if (this.past.length > 60) this.past.shift();
        this.future = [];
        this.dirty = true;
        this.status = '';
      }
    }
    if (paintOnly) {
      this.drawMap();
      this.renderPanels();
      this.updateStatus();
      this.syncPreviewTool();
      if (this.view === '3d') this.preview?.renderLines(this.track, this.previewLines);
      return;
    }
    this.loadReference();
    this.loadVenueWoodland();
    this.refreshScenerySites();
    this.issue = validation.issue;
    this.drawMap();
    this.renderPanels();
    this.updateStatus();
    void this.refreshStats();
    this.syncPreviewTool();
    this.renderPreview();
  }

  private refreshScenerySites(): void {
    this.scenerySites = sceneryLayout(this.track, this.venueItems, this.project.venueScenery, this.project.props,
      this.footprints, id => describeAsset(id, this.library.assets).name);
  }

  private renderPreview(): void {
    if (this.view === '3d') void this.preview?.render(this.project, this.track, this.models, this.scenerySites, this.previewLines)
      .catch(error => { if (!this.closed) this.setMessage(String(error.message ?? error)); });
  }

  private drawMap(): void {
    if (this.view === 'map') this.map.draw(this.project, this.mapScenery(), this.track, this.selection,
      this.pitAnchor || this.addingPitPoint || this.calibration ? 'road' : this.tool, this.cursor, this.transformMode, this.gridStep(), {
        bands: this.q<HTMLInputElement>('.studio-review input').checked ? this.review?.bands : undefined,
        movingPoint: this.drag?.selection?.type === 'road' && this.drag.before ? this.drag.selection.index : undefined,
        roadHandles: this.panel === 'road',
        kerbs: this.panel === 'kerb' || this.project.kerbs ? this.kerbs : undefined,
        lines: this.lines.length ? this.lines : undefined,
        draftedLine: this.draftedLine,
        drafted: this.draftedKerb, brush: this.tool === 'grass' ? this.brush : undefined,
        curveHandle: this.curveHandle(),
        pitPoints: this.panel === 'pit' ? this.pitMapPoints() : undefined,
        pitDraft: this.pitDraft && this.pitBase ? offsetPitPath(this.pitBase, this.pitDraft) : undefined,
        ghosts: this.tool === 'prop' ? this.ghosts : undefined,
        snapMarker: this.snapMarker, conflict: this.conflict,
        referenceImage: this.referenceImage,
        outline: this.tracingOutline(),
        calibrating: this.calibration?.points,
        forestSites: this.panel === 'forest' ? this.mapForestSites() : undefined,
      });
  }

  private mapForestSites(): Float32Array | undefined {
    const settings = this.project.forest, track = this.track;
    if (!settings || !track) return;
    const props = JSON.stringify(this.scenerySites.buildings.map(site => site.outline));
    if (this.forestMap?.track !== track || this.forestMap.settings !== settings || this.forestMap.props !== props) {
      const forest = forestSites(track, settings, this.project.props);
      const sites: number[] = [];
      for (let i = 0; i < forest.length; i += 5) {
        if (!treeClearance(forest[i], forest[i + 2], forestCrownRadius(forest, i), this.scenerySites.buildings)) {
          sites.push(...forest.subarray(i, i + 5));
        }
      }
      this.forestMap = { track, settings, props, sites: new Float32Array(sites) };
    }
    return this.forestMap.sites;
  }

  private loadReference(): void {
    if ((this.panel === 'reference' || this.project.reference?.preset) && !this.presets) {
      void referencePresets().then(presets => {
        if (this.closed || this.presets) return;
        this.presets = presets;
        if (this.panel === 'reference') this.renderPanels();
        this.drawMap();
      }).catch(error => { if (!this.closed && this.panel === 'reference') this.setMessage(error.message); });
    }
    const blob = this.project.reference?.image;
    if (this.referenceBlob === blob) return;
    this.referenceBlob = blob;
    this.referenceImage?.close();
    this.referenceImage = undefined;
    if (blob) void createImageBitmap(blob).then(image => {
      if (this.closed || this.referenceBlob !== blob) { image.close(); return; }
      this.referenceImage = image;
      this.drawMap();
    }).catch(() => { if (!this.closed) this.setMessage('The saved reference image could not be opened.'); });
  }

  private tracingOutline(): MapPoint[] | undefined {
    const ref = this.project.reference;
    if (!ref?.visible || !ref.preset) return;
    if (this.outline?.reference !== ref) {
      const preset = this.presets?.find(preset => preset.id === ref.preset);
      if (!preset) return;
      this.outline = { reference: ref, points: referenceOutline(ref, preset) };
    }
    return this.outline.points;
  }

  private fitReference(): void {
    const ref = this.project.reference;
    if (!ref) return;
    this.setView('map');
    this.map.fit(referenceBounds(ref));
    this.drawMap();
  }

  private syncPreviewTool(): void {
    if (this.view !== '3d' || !this.preview) return;
    this.preview.setTool(this.selection, this.transformMode, this.snap, this.placingOnSurface,
      this.tool === 'grass' ? this.brush : undefined);
    this.preview.setNodes(this.previewNodes());
  }

  private get placingOnSurface(): boolean {
    return this.tool === 'prop' || this.tool === 'road' || this.tool === 'kerb' || this.tool === 'line' ||
      Boolean(this.pitAnchor || this.addingPitPoint || this.kerbPick);
  }

  private previewNodes(): PreviewNode[] {
    if (this.panel === 'line' && this.selectedLine && this.track) {
      const line = this.selectedLine;
      return line.points.map(({x,z},index) => ({
        selection: {type:'line', id:line.id, index}, label: String(index+1),
        position: {x,z,y:this.track!.queryVisualGround(x,z).groundY},
      }));
    }
    if (this.placingOnSurface || this.tool !== 'select') return [];
    if (this.panel === 'pit') return this.pitMapPoints().map(({ at, ...position }, index) => ({
      selection: { type: 'pit-point', at }, position, label: pitPointName(at, index),
    }));
    return this.panel === 'road' ? this.project.points.map((position, index) => ({
      selection: { type: 'road', index }, position, label: index ? `Road point ${index + 1}` : 'Start / finish',
    })) : [];
  }

  private fit(): void {
    this.awaitingFit = false;
    if (this.view === '3d') this.preview?.fit(this.project);
    else {
      this.map.fit([...this.project.points, ...this.project.props, ...this.pitMapPoints(),
        ...(this.project.reference?.visible && (!this.project.points.length || this.panel === 'reference')
          ? referenceBounds(this.project.reference) : [])]);
      this.drawMap();
    }
  }

  private renderPanels(): void {
    const { project, selection } = this;
    const name = this.q<HTMLInputElement>('#studio-name');
    if (document.activeElement !== name) name.value = project.name;
    const list = this.q<HTMLSelectElement>('#studio-project');
    const projectOptions = this.library.projects.map(saved => new Option(saved.name, saved.id, false, saved.id === project.id));
    list.replaceChildren(...projectOptions);
    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.tool === this.tool));
    });
    for (const panel of ['road', 'pit', 'scenery', 'kerb', 'line', 'grass', 'forest', 'reference'] as const) {
      this.q(`[data-action="${panel}-panel"]`).setAttribute('aria-pressed', String(this.panel === panel));
    }
    const dock = this.q('.studio-inspector');
    if (!this.drag && (selection || this.panel !== dock.dataset.layer || this.tool !== 'select')) dock.hidden = false;
    if (!dock.dataset.layer && this.panel === 'road' && !selection && this.tool === 'select') dock.hidden = true;
    if (dock.dataset.layer !== this.panel) dock.scrollTop = 0;
    dock.dataset.layer = this.panel;
    this.q('.studio-dock-top strong').textContent = this.q(`[data-action="${this.panel}-panel"]`).textContent!.trim();
    this.q('[data-tool="road"]').hidden = this.panel !== 'road';
    this.q('[data-tool="prop"]').hidden = this.panel !== 'scenery';
    const sidebar = this.q('.studio-sidebar-content');
    const scroll = sidebar.scrollTop;
    const venueOpen = sidebar.querySelector<HTMLDetailsElement>('.studio-venue-list')?.open;
    if (this.panel === 'road') {
      const width = project.roadWidth ?? project.points[0]?.width ?? 12;
      sidebar.innerHTML = `<div class="studio-list-heading"><span>Road dimensions</span></div>
        <label class="studio-field"><span>Set whole track width (m)</span>
        <input id="studio-track-width" type="number" min="6" max="32" step="0.25" value="${+width.toFixed(2)}"></label>
        <div class="studio-anchor-actions studio-width-presets">
          ${[10, 12, 15, 18].map(value => `<button data-track-width="${value}">${value} m</button>`).join('')}
        </div>
        <div class="studio-list-heading"><span>Construction</span></div>
        <label class="studio-field"><span>Angle snap · Auto road mode</span><select id="studio-angle">
          ${[0, 5, 15, 30, 45, 90].map(n => `<option value="${n}" ${n === this.angleStep ? 'selected' : ''}>${n ? n + '°' : 'Smart guides'}</option>`).join('')}
        </select></label>
        <div class="studio-list-heading"><span>Asphalt finish</span></div>
        <div class="studio-finishes">${['fresh','race','weathered'].map(f => `<button data-finish="${f}" aria-pressed="${(project.finish ?? 'race') === f}"><i></i>${f === 'weathered' ? 'Worn' : f === 'fresh' ? 'Fresh' : 'Race'}</button>`).join('')}</div>
        ${this.track ? elevationProfile(this.track) : ''}
        ${project.points.length ? `<label class="studio-field"><span>Jump to point · ${project.points.length} total</span>
          <input id="studio-jump" type="number" min="1" max="${project.points.length}" step="1" placeholder="Point number"></label>` : '<p class="studio-empty">Use Draw road to add points on the map.</p>'}
        <button class="studio-import" data-action="reverse" ${project.points.length < 2 ? 'disabled' : ''}>Reverse direction</button>`;
    } else if (this.panel === 'pit') {
      sidebar.innerHTML = pitEditorSidebar(project, this.pit, this.track, this.pitPoints,
        this.selectedPitPoint?.at, this.addingPitPoint);
    } else if (this.panel === 'kerb') {
      sidebar.innerHTML = this.track ? renderKerbList(this.kerbs, this.track.totalLength, this.selectedKerb?.id) :
        '<p class="studio-empty">Draw a closed road to add kerbs.</p>';
    } else if (this.panel === 'line') {
      sidebar.innerHTML = this.track ? renderLineList(this.lines, this.selectedLine?.id) :
        '<p class="studio-empty">Draw a closed road to paint lines.</p>';
    } else if (this.panel === 'grass') {
      sidebar.innerHTML = this.track ? '<p class="studio-empty">Drag the brush over the ground in Map or 3D. Each stroke can be undone. Asphalt, kerbs and pit pavement stay clear.</p>' :
        '<p class="studio-empty">Draw a closed road to prepare the ground for painting.</p>';
    } else if (this.panel === 'reference') {
      sidebar.innerHTML = referencePanel(this.presets, project.reference);
    } else if (this.panel === 'forest') {
      sidebar.innerHTML = `<div class="studio-list-heading"><span>Trackside trees</span></div>
        <button class="studio-import" data-action="generate-forest" ${this.track ? '' : 'disabled'}>
          ${project.forest ? 'View forest in 3D' : 'Generate forest'}</button>
        ${this.track ? '' : '<p class="studio-empty">Close the road layout to generate a forest.</p>'}`;
    } else {
      const ids = [...Object.keys(scenery), ...this.library.assets.map(asset => asset.id)];
      sidebar.innerHTML = `<button class="studio-import studio-import-drop" data-action="import">＋ Import models <small>Browse or drop files</small></button>
        <input id="studio-asset-search" type="search" aria-label="Search asset library" placeholder="Find an asset" value="${escapeHtml(this.assetFilter)}">
        <div class="studio-list-heading"><span>Placement</span><span>${this.row.count} ×</span></div>
        <label class="studio-field studio-check"><input type="checkbox" data-row="follow" ${this.row.follow?'checked':''}>Follow track and face road</label>
        <div class="studio-fields studio-row-fields">${([['count','Copies',1,60],['gap','Gap (m)',0.45,100],['setback','Setback (m)',1.6,100]] as const).map(([key,label,min,max]) =>
          key==='setback' && isBoard(this.activeAsset) ? '<span class="studio-row-help">Inside rail</span>' :
          `<label class="studio-field"><span>${label}</span><input type="number" data-row="${key}" min="${min}" max="${max}" step="${key==='count'?1:0.1}" value="${this.row[key]}"></label>`).join('')}</div>
        <div class="studio-anchor-actions studio-row-presets">${[1,3,6,12].map(n=>`<button data-copies="${n}" aria-pressed="${this.row.count===n}">${n===1?'Single':n+'×'}</button>`).join('')}</div>
        <p class="studio-row-help">Click either side to place. Red spaces are skipped. Shift places freely.</p>
        ${this.venueItems.length ? `<details class="studio-venue-list"><summary>Venue scenery · ${this.venueItems.length}</summary><div class="studio-list">
          ${this.venueItems.filter(item => project.venueScenery?.[item.id] !== null).map(item =>
            `<button data-venue-object="${item.id}" aria-pressed="${selection?.type === 'venue' && selection.id === item.id}">
              <i class="studio-asset-icon" style="--asset-color:#9db4b6"></i><span>${escapeHtml(item.name)}</span>
              ${this.scenerySites.blocked.has(`venue:${item.id}`) ? '<small>Overlap</small>' : ''}</button>`).join('')}</div>
          ${Object.values(project.venueScenery ?? {}).some(item => item === null) ?
            '<button class="studio-import" data-action="restore-venue-scenery">Restore removed venue objects</button>' : ''}</details>` : ''}
        <div class="studio-list-heading"><span>Grandstands</span></div><div class="studio-models">
        ${['Spielberg','Melbourne','Buddh'].map(id => {
          const model = circuitAsset(id)!;
          return `<button data-asset="${id}" aria-pressed="${id===this.activeAsset && this.tool==='prop'}">
            <i class="studio-model-${id}"></i><span>${id}<small>${Math.round(model.width)} m</small></span></button>`;
        }).join('')}</div>
        <div class="studio-list-heading"><span>Circuit boards</span><span>Length</span></div>
        <div class="studio-board-options">${['Veyr_Air','TORVEX','Brisella','nuvori','KAZEN','Soliva','ARQON','Orvellan'].map((brand,i)=>
          `<div><i title="${brand.replace('_',' ')}" style="background-position:${i%2*100}% ${Math.floor(i/2)*100/3}%"></i>
          ${[4,8,16].map(width => {
            const id = brand+'-'+width;
            return `<button data-asset="${id}" aria-label="${brand.replace('_',' ')} ${width} m" aria-pressed="${id===this.activeAsset && this.tool==='prop'}">${width}m</button>`;
          }).join('')}</div>`).join('')}</div>
        ${['World Circuits', 'Circuit kit', 'Buildings', 'Track furniture', 'My assets', 'Nature'].map(category => {
          const entries = ids.filter(id => describeAsset(id, this.library.assets).category === category);
          if (!entries.length) return '';
          return `<div class="studio-list-heading"><span>${category}</span></div><div class="studio-list">
            ${entries.map(id => {
              const asset = describeAsset(id, this.library.assets);
              return `<button data-asset="${id}" ${asset.name.toLowerCase().includes(this.assetFilter.toLowerCase()) ? '' : 'hidden'} aria-pressed="${id === this.activeAsset && this.tool === 'prop'}">
                <i class="studio-asset-icon" style="--asset-color:${asset.color}"></i><span>${escapeHtml(asset.name)}</span></button>`;
            }).join('')}</div>`;
        }).join('')}
        ${project.props.length ? `<div class="studio-list-heading"><span>Placed scenery</span><span>${project.props.length}</span></div>
          <div class="studio-list">${project.props.map((prop, index) => `<button data-prop="${prop.id}" aria-pressed="${selection?.type === 'prop' && selection.id === prop.id}">
            <i class="studio-asset-icon" style="--asset-color:${describeAsset(prop.assetId, this.library.assets).color}"></i>
            <span>${escapeHtml(describeAsset(prop.assetId, this.library.assets).name)}</span>
            <small>${this.scenerySites.blocked.has(`prop:${prop.id}`) ? 'Overlap' : index + 1}</small></button>`).join('')}</div>` : ''}`;
    }
    if (this.panel === 'scenery') {
      this.filterAssets();
      const list = sidebar.querySelector<HTMLDetailsElement>('.studio-venue-list');
      if (list && venueOpen) list.open = true;
    }
    sidebar.scrollTop = scroll;
    if (this.panel === 'road' && selection?.type === 'road' || this.panel === 'pit' && this.selectedPitPoint ||
        this.panel === 'kerb' && this.selectedKerb || this.panel === 'line' && this.selectedLine) {
      sidebar.innerHTML = '<details><summary>Layer settings</summary>' + sidebar.innerHTML + '</details>';
    }
    this.renderInspector();
    this.q<HTMLButtonElement>('[data-action="undo"]').disabled = (!this.past.length && !this.draftedLine) || this.busy;
    this.q<HTMLButtonElement>('[data-action="redo"]').disabled = !this.future.length || !!this.draftedLine || this.busy;
    this.q('.studio-blank').hidden = project.points.length > 0 || this.view === '3d' || !!project.reference?.visible;
    this.q('.studio-review').hidden = !this.review || this.view === '3d';
    this.q('.studio-map-label').hidden = this.view === '3d';
    const canTransform = Boolean(this.sceneryTransform()) && this.tool === 'select';
    const nodeSelected = this.tool === 'select' && (selection?.type === 'road' || selection?.type === 'pit-point' || selection?.type === 'line');
    this.q('[data-transforms]').hidden = !canTransform;
    this.q('[data-action="frame-selection"]').hidden = !canTransform && !nodeSelected;
    this.q<HTMLButtonElement>('[data-action="frame-selection"]').disabled = !canTransform && !nodeSelected;
    this.root.querySelectorAll<HTMLButtonElement>('[data-transform]').forEach(button => {
      const move = nodeSelected && button.dataset.transform === 'translate';
      button.disabled = !canTransform && !move;
      button.setAttribute('aria-pressed', String(move || canTransform && button.dataset.transform === this.transformMode));
    });
    this.map.canvas.dataset.tool = this.pitAnchor || this.addingPitPoint || this.kerbPick || this.calibration ? 'road' : this.tool;
    this.q('#studio-hint').textContent = this.calibration ?
      (this.calibration.points.length ? 'Click the second point at the known distance' : 'Click the first point on the reference') :
      this.pitAnchor ?
      `Click the road ${this.pitAnchor === 'entry' ? 'for pit entry' : 'for pit exit'}` :
      this.addingPitPoint ? 'Click the pit lane to insert a point' :
      this.kerbPick ? `Click the road edge to ${this.kerbPick === 'move' ? 'move the kerb' : `set the kerb ${this.kerbPick}`}` :
      this.panel === 'line' && this.tool === 'select' ? 'Select a line or point · Drag to move · F to frame · Shift for free placement' :
      this.view === '3d' ? ({ select: nodeSelected ? 'WASD/QE fly · Drag to look · Drag arrows to move point' :
        'WASD/QE fly · Shift boost · Drag to look · Scroll to dolly · Click to select',
        road: 'WASD/QE fly · Drag to look · Click the surface to add a road point',
        prop: 'WASD/QE fly · Drag to look · Click the surface to place scenery',
        kerb: this.kerbStart ? 'WASD/QE fly · Click the end of the kerb' : 'WASD/QE fly · Click the road edge where the kerb starts',
        line: 'WASD/QE fly · Click snapped points to draw line · Enter to finish',
        grass: 'WASD/QE fly · Left drag to paint or erase · Right drag to look' })[this.tool] :
      this.tool === 'grass' ? 'Drag to paint or erase grass · Right drag to pan' :
      this.panel === 'pit' && this.pitBase ? 'Drag blue points to move the lane · Drag the gold handle to bend it' :
      ({ select: this.sceneryTransform() ? 'Drag a handle · Shift bypasses snap · Space + drag to pan' :
        'Drag a point to reshape the road · Scroll to zoom · Space + drag to pan',
        road: project.points.length < MIN_ROAD_POINTS ? 'Click the map to place the next road point' : 'Click the map to insert a road point',
        prop: `Click the map to place ${describeAsset(this.activeAsset, this.library.assets).name}`,
        kerb: 'Drag along an edge to draw a kerb · Drag blue diamond to shape width',
        line: 'Click snapped edge/pit points to draw · Drag handles to reshape · Enter to finish',
        grass: '',
      })[this.tool];
  }

  private renderInspector(): void {
    const { selection, project } = this;
    const inspector = this.q('.studio-inspector-content');
    const heading = '<div class="studio-panel-label">Inspector</div>';
    if (this.panel === 'reference') {
      inspector.innerHTML = referenceInspector(project.reference, !!this.calibration);
      return;
    }
    if (this.panel === 'forest') {
      inspector.innerHTML = forestInspector(project.forest, !!project.source);
      return;
    }
    if (this.panel === 'grass') {
      inspector.innerHTML = renderGrassInspector(this.brush, project.grass);
      return;
    }
    if (this.panel === 'kerb') {
      inspector.innerHTML = renderKerbInspector(this.selectedKerb, this.track?.totalLength ?? 1);
      return;
    }
    if (this.panel === 'line') {
      inspector.innerHTML = renderLineInspector(this.selectedLine, this.lineIndex, !!this.draftedLine);
      return;
    }
    if (this.panel === 'pit') {
      const point = this.selectedPitPoint;
      const track = this.track;
      if (point && track && this.pitBase) {
        const position = pitControlPosition(this.pitBase, point);
        const join = point.at === 0 || point.at === 1 ? track.queryGround(position.x, position.z) : undefined;
        inspector.innerHTML = pitEditorInspector(this.pit, this.pitAnchor, {
          at: point.at, position, name: pitPointName(point.at, this.pitPoints.indexOf(point)),
          along: join && (point.at === 0 ? track.totalLength - join.trackS : join.trackS),
          lateral: join?.trackOffset, limit: Math.floor(track.totalLength),
        });
      } else inspector.innerHTML = pitEditorInspector(this.pit, this.pitAnchor);
      return;
    }
    if (selection?.type === 'road') {
      const point = project.points[selection.index];
      if (!point) return;
      inspector.innerHTML = `${heading}<h2>${selection.index === 0 ? 'Start / finish' : `Road point ${selection.index + 1}`}</h2>
        <div class="studio-group-title">Position</div><div class="studio-fields">
          ${labelNumber('X (m)', 'x', point.x, -WORLD_LIMIT, WORLD_LIMIT, 0.1)}
          ${labelNumber('Z (m)', 'z', point.z, -WORLD_LIMIT, WORLD_LIMIT, 0.1)}
          ${labelNumber('Elevation (m)', 'y', point.y, -100, 200, 0.1)}
        </div>
        <div class="studio-group-title">Road profile</div><div class="studio-fields">
          ${labelNumber('Width (m)', 'width', point.width, 6, 32, 0.1)}
          ${labelNumber('Bank angle (°)', 'bankingDeg', point.bankingDeg, -22, 22, 0.1)}
          ${labelNumber('Left runoff (m)', 'runoffLeft', point.runoffLeft, 4, 150, 0.1)}
          ${labelNumber('Right runoff (m)', 'runoffRight', point.runoffRight, 4, 150, 0.1)}
        </div>
        <div class="studio-inspector-actions">
          <div class="studio-fields">${(['Left','Right'] as const).map(side =>
            `<label class="studio-field"><span>${side} paved (m)</span><input type="number" min="0" max="150" step="0.1"
              data-paved="${side}" placeholder="Auto" value="${point[side === 'Left' ? 'pavedLeft' : 'pavedRight'] ?? ''}"></label>`).join('')}</div>
          <div class="studio-fields">${(['Left','Right'] as const).map(side => `<label class="studio-field studio-check"><input type="checkbox" data-gravel="${side}" ${point[side === 'Left' ? 'gravelLeft' : 'gravelRight'] ? 'checked' : ''}> ${side} gravel</label>`).join('')}</div>
          ${project.points.length >= 3 ? '<button data-shape="straight">Straighten between neighbors</button><button data-shape="smooth">Soften bend</button><button data-shape="grade">Smooth elevation</button>' : ''}
          <button data-action="apply-road">Apply profile to all points</button>
          ${selection.index === 0 ? '' : '<button data-action="start">Set as start / finish</button>'}
          <button data-action="reverse">Reverse direction</button>
          <button data-action="delete" class="studio-danger">Remove point</button>
        </div>`;
      return;
    }
    if (this.panel === 'scenery' && this.tool === 'prop' && !selection) {
      const asset = describeAsset(this.activeAsset,this.library.assets);
      const model = circuitAsset(this.activeAsset);
      inspector.innerHTML = heading + '<h2>' + escapeHtml(asset.name) + '</h2>' +
        (model ? `<p class="studio-empty">${model.width} m wide · ${+model.depth.toFixed(2)} m deep · ${+model.height.toFixed(2)} m tall</p>` : '') +
        (isBoard(this.activeAsset) ? '<p class="studio-empty">Pick a side to snap boards inside the rail. Adjust copies and gap to extend the row.</p>' :
        '<p class="studio-empty">Pick a side of the track. Adjust copies, gap and setback to lay out a row. Switch to Select to move each piece.</p>');
      return;
    }
    const scenery = this.sceneryTransform(selection);
    if (scenery) {
      const prop = selection?.type === 'prop' ? project.props.find(entry => entry.id === selection.id) : undefined;
      const venue = selection?.type === 'venue' ? this.venueItems.find(item => item.id === selection.id) : undefined;
      const name = prop ? describeAsset(prop.assetId, this.library.assets).name : venue?.name ?? 'Venue tree';
      const overlap = selection?.type === 'prop' || selection?.type === 'venue'
        ? this.scenerySites.blocked.get(`${selection.type}:${selection.id}`) ??
          (selection.type === 'venue' && !venue ? this.sceneryBlocker(selection, scenery) : undefined) : undefined;
      inspector.innerHTML = `${heading}<h2>${escapeHtml(name)}</h2>
        ${overlap ? `<p class="studio-empty studio-warning">Overlaps ${escapeHtml(overlap.name)}. Move it in Map or edit its position here.</p>` : ''}
        ${this.transformFields(scenery, prop?.height, !!venue?.modules || !!prop && !!(isStand(prop.assetId) || circuitAsset(prop.assetId) || ['house','building'].includes(prop.assetId)))}
        ${prop ? `
        <div class="studio-group-title">Mesh detail</div>
        <label class="studio-range"><span>Retain source detail</span><output>${prop.detail}%</output>
          <input aria-label="Retain source detail" data-field="detail" type="range" min="1" max="100" step="0.1" value="${prop.detail}"></label>
        <div class="studio-fields">${labelNumber('Detail (%)', 'detail', prop.detail, 1, 100, 0.1)}
          <label class="studio-field"><span>Target triangles</span><input data-field="triangles" type="number" min="1" step="1" disabled></label>
        </div>
        <p class="studio-object-stats">Measuring triangles…</p>` : ''}
        <div class="studio-inspector-actions">
          <button data-action="focus-prop">Inspect prop in 3D</button>
          ${prop ? '<button data-action="apply-detail">Apply detail to matching props</button><button data-action="clone-prop">Duplicate prop</button>' :
            '<button data-action="reset-venue-object">Reset venue object</button>'}
          <button data-action="delete" class="studio-danger">Remove ${prop ? 'prop' : 'object'}</button>
        </div>`;
      return;
    }
    inspector.innerHTML = '';
  }

  private transformFields(transform: SceneryTransform, height?: number, grounded = false): string {
    return `<div class="studio-group-title">Transform</div><div class="studio-fields">
      ${labelNumber('X (m)', 'x', transform.x, -WORLD_LIMIT, WORLD_LIMIT, 0.1)}
      ${labelNumber('Z (m)', 'z', transform.z, -WORLD_LIMIT, WORLD_LIMIT, 0.1)}
      ${grounded ? '' : labelNumber('Lift (m)', 'lift', transform.lift, -150, 200, 0.1)}
      ${height === undefined ? '' : labelNumber('Size (m)', 'height', height, 0.15, 160, 0.05)}
      ${labelNumber('Heading (°)', 'yaw', transform.yaw, -360, 360, 1)}
      ${grounded ? '' : labelNumber('Pitch (°)', 'pitch', transform.pitch ?? 0, -180, 180, 1)}
      ${grounded ? '' : labelNumber('Roll (°)', 'roll', transform.roll ?? 0, -180, 180, 1)}
    </div>${grounded?'<p class="studio-row-help">Level foundation · Height follows terrain</p>':''}<div class="studio-group-title">Scale</div><div class="studio-fields">
      ${labelNumber('Width ×', 'scaleX', transform.scaleX ?? 1, 0.05, 12, 0.05)}
      ${labelNumber('Height ×', 'scaleY', transform.scaleY ?? 1, 0.05, 12, 0.05)}
      ${labelNumber('Depth ×', 'scaleZ', transform.scaleZ ?? 1, 0.05, 12, 0.05)}
    </div>`;
  }

  private async refreshStats(): Promise<void> {
    const version = ++this.statisticsVersion;
    const { props } = this.project;
    const length = this.track ? `${(this.track.totalLength / 1000).toFixed(2)} km` : '—';
    const metrics = this.q('.studio-metrics');
    const show = (triangles: string) => {
      metrics.innerHTML = `<span><strong>${length}</strong> Lap length</span><span><strong>${props.length}</strong> Props</span>
        <span><strong>${triangles}</strong> Scenery tris</span>`;
    };
    show(props.length ? '…' : '0');
    try {
      const assets = await Promise.all(props.map(prop => this.models.get(prop.assetId, prop.detail)));
      if (this.closed || version !== this.statisticsVersion) return;
      const sum = assets.reduce((count, asset) => count + asset.triangles, 0);
      const measured = assets.some((_, index) => !this.footprints.has(props[index].assetId));
      for (const [index, asset] of assets.entries()) this.footprints.set(props[index].assetId, asset.footprint);
      if (measured) {
        this.refreshScenerySites();
        this.renderPanels();
        this.renderPreview();
      }
      this.drawMap();
      show(formatNumber.format(sum));
      const picked = this.selection?.type === 'prop' ? this.selection.id : '';
      const i = props.findIndex(prop => prop.id === picked);
      if (i < 0) return;
      const model = assets[i];
      this.q('.studio-object-stats').textContent = `${formatNumber.format(model.triangles)} actual / ${formatNumber.format(model.original)} source triangles`;
      const target = this.q<HTMLInputElement>('[data-field="triangles"]');
      target.disabled = false;
      target.max = String(model.original);
      target.value = String(Math.max(1, Math.round(model.original * props[i].detail / 100)));
    } catch (error) {
      if (this.closed || version !== this.statisticsVersion) return;
      show('—');
      this.setMessage(String((error as Error).message ?? error));
    }
  }

  private remember(snapshot = structuredClone(this.project)): void {
    this.pending = { before: snapshot, selection: this.selection && { ...this.selection } };
  }

  private restore(redo = false): void {
    const take = redo ? this.future : this.past;
    const next = take.pop();
    if (!next) return;
    (redo ? this.past : this.future).push(structuredClone(this.project));
    this.library.projects[this.library.projects.indexOf(this.project)] = next;
    this.selection = undefined;
    this.calibration = undefined;
    this.addingPitPoint = false;
    this.pitAnchor = undefined;
    this.kerbStart = undefined;
    this.kerbPick = undefined;
    this.draftedLine = undefined;
    this.dirty = true;
    this.status = '';
    this.update();
  }

  private select(selection?: StudioSelection): void {
    this.selection = selection;
    if (selection?.type === 'road') this.panel = 'road';
    if (selection?.type === 'prop' || selection?.type === 'venue') this.panel = 'scenery';
    if (selection?.type === 'pit' || selection?.type === 'pit-point') this.panel = 'pit';
    if (selection?.type === 'kerb') this.panel = 'kerb';
    if (selection?.type === 'line') this.panel = 'line';
    this.drawMap();
    this.renderPanels();
    this.updateStatus();
    this.syncPreviewTool();
    void this.refreshStats();
  }

  private setTool(tool: StudioTool): void {
    this.pitAnchor = undefined;
    this.calibration = undefined;
    this.addingPitPoint = false;
    this.kerbStart = undefined;
    this.kerbPick = undefined;
    this.draftedLine = undefined;
    this.snapMarker = undefined;
    this.ghosts = undefined;
    this.tool = tool;
    if (tool === 'prop') { this.panel = 'scenery'; this.selection = undefined; }
    else if (tool === 'road') this.panel = 'road';
    else if (tool === 'kerb') this.panel = 'kerb';
    else if (tool === 'line') { this.panel = 'line'; if (!this.draftedLine) this.selection = undefined; }
    else if (tool === 'grass') this.panel = 'grass';
    this.map.canvas.dataset.tool = tool;
    this.renderPanels();
    this.updateStatus();
    this.syncPreviewTool();
    this.drawMap();
    void this.refreshStats();
  }

  private setView(view: 'map' | '3d'): void {
    if (view === this.view) return;
    const previous = this.view;
    this.view = view;
    this.previewContainer.hidden = view !== '3d';
    this.map.canvas.hidden = view === '3d';
    this.snapMarker = undefined;
    this.kerbStart = undefined;
    if (view === 'map') this.preview?.stopFlight();
    if (view === '3d') {
      this.calibration = undefined;
      try {
        if (!this.preview) {
          this.preview = new StudioPreview(this.previewContainer, {
            canInteract: () => !this.busy && this.view === '3d',
            select: selection => this.select(selection),
            commit: (selection, transform) => {
              if (!this.sceneryClear(selection, transform)) return false;
              this.remember();
              this.assignScenery(selection, transform);
              this.update(false);
              return true;
            },
            place: (point, options) => this.placeOnSurface(point, options),
            placementSnap: (point, options) => this.placementEdit(point, options).marker,
            moveNode: (selection, point, options) => this.editNode(selection, point, options),
            commitNode: (selection, point) => this.commitNode(selection, point),
            moveScenery: (point, options) => this.snapPosition(point, options, 'scenery'),
            paint: (phase, point) => this.strokeGrass(phase, point),
            pickKerb: point => this.track && kerbAt(this.track, this.kerbs, point.x, point.z, 0.35)?.id,
          });
        }
        if (this.previewProjectId !== this.project.id) {
          this.preview.fit(this.project);
          this.previewProjectId = this.project.id;
        }
      } catch {
        this.view = previous;
        this.previewContainer.hidden = true;
        this.map.canvas.hidden = false;
        this.setMessage('3D preview is unavailable on this browser. The layout map is still available.');
        return;
      }
    }
    this.q('[data-action="view-map"]').setAttribute('aria-pressed', String(view === 'map'));
    this.q('[data-action="view-3d"]').setAttribute('aria-pressed', String(view === '3d'));
    this.update(false);
  }

  private switchProject(id: string): void {
    this.library.activeId = id;
    this.root.querySelectorAll<HTMLDetailsElement>('.studio-menu').forEach(menu => menu.open = false);
    this.ghosts = undefined;
    this.selection = undefined;
    this.calibration = undefined;
    this.lastGrassPoint = undefined;
    this.pitAnchor = undefined;
    this.addingPitPoint = false;
    this.kerbStart = undefined;
    this.kerbPick = undefined;
    this.draftedLine = undefined;
    this.status = '';
    this.past = [];
    this.future = [];
    this.panel = 'road';
    this.tool = this.project.points.length ? 'select' : 'road';
    this.setView('map');
    this.fit();
    this.update();
  }

  private async save(play: boolean, pitTest = false): Promise<void> {
    if (this.busy || this.drag || play && this.issue) return;
    if (pitTest && !this.track?.pitLane.boxes) return;
    if (this.draftedLine && !this.finishDraftedLine()) return;
    this.project.name = this.project.name.trim() || 'Untitled circuit';
    this.busy = true;
    this.status = '';
    this.updateStatus();
    try {
      if (play) await Promise.all(this.project.props.map(prop => this.models.get(prop.assetId, prop.detail)));
      await saveStudioLibrary(this.library);
      this.persisted = true;
      this.dirty = false;
      if (play) {
        this.dispose();
        this.options.play(this.project.id, pitTest);
      }
    } catch (error) {
      this.setMessage(String((error as Error).message ?? error));
    } finally {
      this.busy = false;
      if (!this.closed) this.updateStatus();
    }
  }

  private async importAsset(files: File[]): Promise<void> {
    if (this.busy || !files.length) return;
    let assets;
    try { assets = assetsFromFiles(files); }
    catch (error) { this.setMessage(String((error as Error).message ?? error)); return; }
    this.busy = true;
    this.updateStatus();
    const errors: string[] = [];
    const imported: string[] = [];
    try {
      for (const asset of assets) {
        this.library.assets.push(asset);
        try {
          const variant = await this.models.get(asset.id, 100);
          this.footprints.set(asset.id, variant.footprint);
          imported.push(asset.id);
        } catch (error) {
          this.library.assets.splice(this.library.assets.indexOf(asset), 1);
          errors.push(`${asset.name}. ${String((error as Error).message ?? error)}`);
        }
      }
      if (imported.length) {
        this.dirty = true;
        this.assetFilter = '';
        this.status = '';
        this.activeAsset = imported.at(-1)!;
        this.setTool('prop');
      }
      if (errors.length) this.setMessage(errors.join(' '));
    } finally {
      this.busy = false;
      this.updateStatus();
    }
  }

  private readonly dragFiles = (event: DragEvent) => {
    const data = event.dataTransfer;
    if (!data || !Array.from(data.types).includes('Files')) return;
    event.preventDefault();
    if (event.type === 'dragover') { data.dropEffect = this.busy ? 'none' : 'copy'; return; }
    if (event.type === 'dragenter') this.fileDepth++;
    if (event.type === 'dragleave') this.fileDepth = Math.max(0, this.fileDepth - 1);
    if (event.type === 'drop') {
      this.fileDepth = 0;
      void this.importAsset(Array.from(data.files));
    }
    this.q('.studio-drop').hidden = !this.fileDepth || this.busy;
  };

  private readonly click = (event: MouseEvent) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || this.busy || button.disabled) return;
    const data = button.dataset;
    if (data.action === 'close-panel') { this.q('.studio-inspector').hidden = true; return; }
    if (data.action?.endsWith('-panel')) {
      this.q('.studio-inspector').hidden = false;
      if (data.action !== this.panel + '-panel') { this.selection = undefined; this.tool = 'select'; }
    }
    const menu = button.closest('details.studio-menu');
    if (menu) (menu as HTMLDetailsElement).open = false;
    if (data.copies) { this.row.count = Number(data.copies); this.ghosts = undefined; this.renderPanels(); this.drawMap(); return; }
    if (data.finish) {
      this.remember();
      this.project.finish = data.finish as StudioProject['finish'];
      this.update();
      return;
    }
    if (data.fitPit && this.track) {
      const pit = fitPit(this.project, this.track, data.fitPit as StudioGarageStyle);
      if (pit) { this.selection = { type: 'pit' }; this.setPit(pit); }
      else this.setMessage('No clear fit. Move start / finish to a longer straight or try open boxes.');
      return;
    }
    if (data.shape && this.selection?.type === 'road') {
      const i = this.selection.index, points = this.project.points, n = points.length;
      const p = points[i], a = points[(i+n-1)%n], b = points[(i+1)%n];
      const da = Math.hypot(p.x-a.x,p.z-a.z), db = Math.hypot(p.x-b.x,p.z-b.z);
      const t = da / (da + db || 1);
      this.remember();
      if (data.shape === 'grade') p.y = a.y + t * (b.y-a.y);
      else for (const key of ['x','z'] as const) p[key] += (a[key]+t*(b[key]-a[key])-p[key]) * (data.shape === 'smooth' ? 0.35 : 1);
      this.update();
      return;
    }
    if (data.trackWidth) { this.setRoadWidth(Number(data.trackWidth)); return; }
    if (data.point !== undefined) { this.select({ type: 'road', index: Number(data.point) }); return; }
    if (data.pitPoint !== undefined) {
      this.addingPitPoint = false;
      this.pitAnchor = undefined;
      this.select({ type: 'pit-point', at: Number(data.pitPoint) });
      return;
    }
    if (data.prop) { this.setTool('select'); this.select({ type: 'prop', id: data.prop }); return; }
    if (data.kerb) { this.setTool('select'); this.select({ type: 'kerb', id: data.kerb }); return; }
    if (this.draftedLine && (data.line || data.linePreset || data.tool || data.action?.endsWith('-panel') || data.action === 'export-json')) {
      if (!this.finishDraftedLine()) return;
    }
    if (data.line) { this.draftedLine = undefined; this.setTool('select'); this.select({ type: 'line', id: data.line }); return; }
    if (data.linePreset) {
      const kind = data.linePreset as LineKind;
      this.linePreset = kind === 'chevron'
        ? { kind, color: 'white', width: 0.40 }
        : kind === 'dashed'
          ? { kind, color: 'white', width: 0.16 }
          : kind === 'blend'
            ? { kind, color: 'white', width: 0.18 }
            : { kind, color: 'white', width: 0.18 };
      this.draftedLine = undefined;
      this.setTool('line');
      return;
    }
    if (data.kerbPreset && this.selectedKerb) {
      const k = this.selectedKerb;
      const preset = data.kerbPreset;
      if (preset === 'uniform') this.saveKerb({ ...k, shape: 'uniform', profile: 'bevel', heightScale: 1, offset: 0, startWidth: undefined, endWidth: undefined });
      else if (preset === 'arch') this.saveKerb({ ...k, shape: 'arch', profile: 'bevel', width: Math.max(1.6, k.width), startWidth: 0.45, endWidth: 0.45, heightScale: 1 });
      else if (preset === 'taper-in') this.saveKerb({ ...k, shape: 'taper', profile: 'bevel', startWidth: 0.35, endWidth: Math.max(1.25, k.width) });
      else if (preset === 'taper-out') this.saveKerb({ ...k, shape: 'taper', profile: 'bevel', startWidth: Math.max(1.25, k.width), endWidth: 0.35 });
      else if (preset === 'sausage') this.saveKerb({ ...k, shape: 'arch', profile: 'raised', width: Math.min(1.1, k.width), startWidth: 0.35, endWidth: 0.35, heightScale: 1.45 });
      return;
    }
    if (data.venueObject) { this.setTool('select'); this.select({ type: 'venue', id: data.venueObject }); return; }
    if (data.asset) {
      this.activeAsset = data.asset;
      this.selection = undefined;
      this.setTool('prop');
      if (!this.footprints.has(data.asset)) void this.models.get(data.asset,100).then(asset=>{
        this.footprints.set(data.asset!,asset.footprint);
      }).catch(error=>this.setMessage(error.message));
      return;
    }
    if (data.tool) { this.setTool(data.tool as StudioTool); return; }
    if (data.transform) { this.setTransformMode(data.transform as StudioTransformMode); return; }
    const action = data.action;
    switch (action) {
      case 'reference-panel':
      case 'forest-panel':
        this.setTool('select');
        this.selection = undefined;
        this.panel = action === 'reference-panel' ? 'reference' : 'forest';
        if (this.panel === 'reference') this.setView('map');
        this.update(false);
        break;
      case 'import-reference': this.q<HTMLInputElement>('#studio-reference-file').click(); break;
      case 'fit-reference': this.fitReference(); break;
      case 'draw-reference': this.fitReference(); this.setTool('road'); break;
      case 'calibrate-reference': {
        const distance = this.q<HTMLInputElement>('#studio-calibration-distance').valueAsNumber;
        if (!Number.isFinite(distance) || distance < 1 || distance > 14000) {
          this.setMessage('Enter a known distance between 1 and 14,000 m.');
          break;
        }
        this.setView('map');
        this.calibration = this.calibration ? undefined : { distance, points: [] };
        this.update(false);
        break;
      }
      case 'remove-reference':
        this.remember();
        this.calibration = undefined;
        this.project.reference = undefined;
        this.update(false);
        break;
      case 'generate-forest':
        if (this.track && !this.project.forest) {
          this.remember();
          this.project.forest = { ...forestDefaults };
        }
        this.setView('3d');
        if (this.track) {
          const { pos } = this.track.getInterpolatedAtS(45);
          this.preview?.focus(pos.x, pos.y - 14, pos.z, 52);
        }
        this.update(false);
        break;
      case 'shuffle-forest':
        if (this.project.forest) {
          this.remember();
          this.project.forest = { ...this.project.forest, seed: this.project.forest.seed + 1 };
          this.update(false);
        }
        break;
      case 'remove-forest':
        this.remember();
        this.project.forest = undefined;
        this.update(false);
        break;
      case 'exit': this.exit(); break;
      case 'save': void this.save(false); break;
      case 'play': void this.save(true); break;
      case 'focus': this.setFocusMode(!this.root.classList.contains('studio-focus')); break;
      case 'fit': this.fit(); break;
      case 'kerb-panel': this.setTool('select'); this.panel = 'kerb'; this.update(false); break;
      case 'line-panel': this.setTool('select'); this.panel = 'line'; this.update(false); break;
      case 'cancel-line': this.cancelLine(); break;
      case 'undo-vertex': this.undoVertex(); break;
      case 'insert-vertex': case 'remove-vertex': case 'extend-line': {
        const line = this.selectedLine;
        if (!line || this.draftedLine) return;
        if (data.action === 'extend-line') {
          this.setTool('line');
          this.draftedLine = structuredClone(line);
          this.selection = {type:'line',id:line.id,index:line.points.length-1};
          this.update(false,true);
          return;
        }
        const points = line.points.slice();
        let i = this.lineIndex;
        if (data.action === 'insert-vertex') {
          const a = points[i], b = points[(i+1)%points.length];
          points.splice(++i,0,{x:(a.x+b.x)/2,z:(a.z+b.z)/2});
        } else {
          points.splice(i,1);
          i = Math.min(i,points.length-1);
        }
        this.replaceLinePoints(line,points,i);
        break;
      }
      case 'finish-line': this.finishDraftedLine(); break;
      case 'clear-lines':
        if (this.project.lines?.length) {
          this.remember();
          this.draftedLine = undefined;
          this.project.lines = [];
          this.selection = undefined;
          this.update(false);
        }
        break;
      case 'pick-kerb-start': case 'pick-kerb-end': case 'pick-kerb-move':
        this.kerbPick = action === 'pick-kerb-start' ? 'start' : action === 'pick-kerb-end' ? 'end' : 'move';
        this.update(false);
        break;
      case 'grass-panel': this.setTool('grass'); break;
      case 'frame-brush': {
        const point = this.lastGrassPoint ?? this.track?.getSampleAtS(12).pos;
        if (point) {
          this.setView('3d');
          this.preview?.frameGround(point, this.brush.radius);
        }
        break;
      }
      case 'grass-paint': case 'grass-erase':
        this.brush.mode = action === 'grass-paint' ? 'paint' : 'erase';
        this.setTool('grass');
        break;
      case 'grass-short': case 'grass-tall':
        Object.assign(this.brush, action === 'grass-short' ? { height: 0.13, density: 1 } : { height: 0.38, density: 0.82 });
        this.setTool('grass');
        break;
      case 'clear-grass':
        if (this.project.grass) {
          this.remember();
          this.project.grass = { ...this.project.grass, cells: {} };
          this.update(false);
        }
        break;
      case 'remove-grass':
        this.remember();
        this.project.grass = { automatic: false, cells: {} };
        this.update(false);
        break;
      case 'auto-kerbs': case 'clear-kerbs':
        this.remember();
        this.project.kerbs = action === 'auto-kerbs' ? undefined : [];
        this.selection = undefined;
        this.update();
        break;
      case 'clone-kerb': {
        const kerb = this.selectedKerb;
        if (kerb && this.track) this.saveKerb({ ...kerb, id: studioId(), start: lapFraction(kerb.start + kerb.span + 3 / this.track.totalLength) });
        break;
      }
      case 'frame-selection': this.frameSelection(); break;
      case 'restore-venue-scenery': {
        this.remember();
        for (const [id, transform] of Object.entries(this.project.venueScenery ?? {})) {
          if (transform === null) delete this.project.venueScenery![id];
        }
        this.update(false);
        break;
      }
      case 'undo': if (this.draftedLine) this.undoVertex(); else this.restore(); break;
      case 'redo': this.restore(true); break;
      case 'road-panel': case 'pit-panel': case 'scenery-panel': {
        this.calibration = undefined;
        this.pitAnchor = undefined;
        this.addingPitPoint = false;
        this.kerbPick = undefined;
        this.kerbStart = undefined;
        this.panel = action === 'road-panel' ? 'road' : action === 'pit-panel' ? 'pit' : 'scenery';
        if (this.tool === 'grass' || this.tool === 'kerb' || this.tool === 'line') this.tool = 'select';
        if (action === 'pit-panel') { this.selection = undefined; this.tool = 'select'; }
        this.update(false);
        break;
      }
      case 'view-map': this.setView('map'); break;
      case 'view-3d': this.setView('3d'); break;
      case 'zoom-in': case 'zoom-out': {
        const factor = action === 'zoom-in' ? 1.28 : 1 / 1.28;
        if (this.view === 'map') { this.map.magnify(factor); this.drawMap(); }
        else this.preview?.zoom(factor);
        break;
      }
      case 'new': {
        const template = this.q<HTMLSelectElement>('#studio-template').value as StudioTemplate;
        const project = createProject(template);
        this.library.projects.push(project);
        this.dirty = true;
        this.switchProject(project.id);
        break;
      }
      case 'edit-venue': {
        const source = this.q<HTMLSelectElement>('#studio-venue').value as MappedCircuitId;
        const project = createVenueProject(source);
        this.library.projects.push(project);
        this.dirty = true;
        this.switchProject(project.id);
        break;
      }
      case 'export-csv':
      case 'export-json': {
        const csv = data.action === 'export-csv';
        let json: string;
        try { json = csv ? exportRoadCsv(this.project) : exportTrackJson(this.project,this.track); }
        catch (error) {
          this.setMessage('Cannot export. ' + (error instanceof Error ? error.message : 'Invalid circuit.'));
          return;
        }
        const slug = this.project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'circuit';
        const url = URL.createObjectURL(new Blob([json], { type: csv ? 'text/csv' : 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = csv ? `${slug}-road.csv` : `${slug}.limitline-track.json`;
        link.click();
        URL.revokeObjectURL(url);
        this.setMessage(csv ? 'Exported road stations in metres.' : 'Exported track JSON.');
        break;
      }
      case 'import-json': this.q<HTMLInputElement>('#studio-json-file').click(); break;
      case 'parallel-pit':
        if (this.track) this.setPit(parallelPitDefaults(this.track));
        break;
      case 'venue-pit': this.setPit(undefined); break;
      case 'remove-pits': this.setPit(null); break;
      case 'test-pits': void this.save(true, true); break;
      case 'add-pit-point':
        this.pitAnchor = undefined;
        this.addingPitPoint = !this.addingPitPoint;
        this.update(false);
        break;
      case 'frame-pit':
        this.setView('map');
        this.map.fit(this.track?.pitLane.path ?? this.pitMapPoints());
        this.drawMap();
        break;
      case 'reset-tangent': {
        const at = this.selectedPitPoint?.at;
        if (at !== undefined) this.commitPitPoints(this.pitPoints.map(p=>p.at===at ? {...p,tangent:undefined} : p),at);
        break;
      }
      case 'reset-pit-points':
        if (this.pit) {
          this.selection = { type: 'pit' };
          this.setPit({ ...this.pit, points: undefined });
        }
        break;
      case 'delete-pit-point': this.deleteSelection(); break;
      case 'inspect-pit-point': {
        const point = this.selectedPitPoint;
        if (!point || !this.pitBase) break;
        const { x, y, z } = pitControlPosition(this.pitBase, point);
        this.setView('3d');
        this.preview?.focus(x, y, z, 14);
        break;
      }
      case 'inspect-pit-merge': {
        if (!this.track) break;
        const zone = pitMergeSections(this.track).filter(run => run[0].station < this.track!.pitLength / 2)
          .sort((a, b) => b.length - a.length)[0];
        if (!zone) { this.setMessage('Choose an automatic taper to preview its entry markings.'); break; }
        const { left, right } = zone[Math.floor(zone.length / 2)];
        this.setView('3d');
        this.preview?.focus((left.x + right.x) / 2, left.y - 6, (left.z + right.z) / 2, 23, 1.8);
        break;
      }
      case 'pick-pit-entry': case 'pick-pit-exit':
        this.addingPitPoint = false;
        this.pitAnchor = action === 'pick-pit-entry' ? 'entry' : 'exit';
        this.renderPanels();
        this.updateStatus();
        this.syncPreviewTool();
        break;
      case 'inspect-pits': {
        const boxes = this.track?.pitLane.boxes;
        if (!this.track || !boxes) break;
        const midpoint = this.track.getPitStation(boxes.firstS + boxes.spacingM * 4.5, this.track.pitSide*(this.track.pitLane.boxOffset ?? PIT_BOX_OFFSET));
        if (!midpoint) break;
        this.setView('3d');
        const { x, y, z } = midpoint.position;
        this.preview?.focus(x, y, z, Math.max(22, boxes.spacingM * 2.2));
        break;
      }
      case 'import': this.q<HTMLInputElement>('#studio-files').click(); break;
      case 'duplicate-project': {
        const copy = structuredClone(this.project);
        copy.id = studioId();
        copy.name = `${copy.name.slice(0, 55)} copy`;
        this.library.projects.push(copy);
        this.dirty = true;
        this.switchProject(copy.id);
        break;
      }
      case 'delete-project': {
        if (!window.confirm(`Delete “${this.project.name}” from this workspace?`)) break;
        this.library.projects.splice(this.library.projects.indexOf(this.project), 1);
        if (!this.library.projects.length) this.library.projects.push(createProject('blank'));
        this.dirty = true;
        this.switchProject(this.library.projects[0].id);
        break;
      }
      case 'delete': this.deleteSelection(); break;
      default: this.editSelection(action);
    }
  };

  private editSelection(action?: string): void {
    const { project, selection } = this;
    if (action === 'focus-prop') { this.setView('3d'); this.frameSelection(); return; }
    if (action === 'reset-venue-object' && selection?.type === 'venue' && project.venueScenery) {
      const item = this.venueItems.find(venue => venue.id === selection.id);
      if (item && !this.sceneryClear(selection, originalSceneryTransform(item))) return;
      this.remember();
      delete project.venueScenery[selection.id];
      this.update(false);
      return;
    }
    if ((action === 'reverse' || action === 'start') && this.pit?.route === 'venue') {
      this.setMessage('Switch to a parallel pit lane or remove pits before moving the finish line or reversing.');
      return;
    }
    if (action === 'reverse' && project.points.length > 1) {
      this.remember();
      project.points = [project.points[0], ...project.points.slice(1).reverse()].map(point => ({
        ...point, bankingDeg: -point.bankingDeg, runoffLeft: point.runoffRight, runoffRight: point.runoffLeft,
        gravelLeft: point.gravelRight, gravelRight: point.gravelLeft, pavedLeft: point.pavedRight, pavedRight: point.pavedLeft,
      }));
      if (project.kerbs) project.kerbs = project.kerbs.map(kerb => ({ ...kerb,
        start: lapFraction(-kerb.start - kerb.span), side: kerb.side === 'left' ? 'right' : 'left' }));
      if (selection?.type === 'road' && selection.index > 0) selection.index = project.points.length - selection.index;
    } else if (selection?.type === 'road' && action === 'start') {
      this.remember();
      const start = project.points[selection.index];
      if (project.kerbs && this.track) {
        const shift = this.track.queryGround(start.x, start.z).trackS / this.track.totalLength;
        project.kerbs = project.kerbs.map(kerb => ({ ...kerb, start: lapFraction(kerb.start - shift) }));
      }
      project.points.push(...project.points.splice(0, selection.index));
      selection.index = 0;
    } else if (selection?.type === 'road' && action === 'apply-road') {
      const { width, bankingDeg, runoffLeft, runoffRight, gravelLeft, gravelRight, pavedLeft, pavedRight } = project.points[selection.index];
      this.remember();
      for (const point of project.points) Object.assign(point, { width, bankingDeg, runoffLeft, runoffRight, gravelLeft, gravelRight, pavedLeft, pavedRight });
    } else if (selection?.type === 'prop') {
      const prop = project.props.find(entry => entry.id === selection.id);
      if (!prop) return;
      if (action === 'apply-detail') {
        this.remember();
        for (const entry of project.props) if (entry.assetId === prop.assetId) entry.detail = prop.detail;
      } else if (action === 'clone-prop' && project.props.length < MAX_PROPS) {
        const footprint = this.footprints.get(prop.assetId);
        const spacing = Math.max(5, prop.height * Math.hypot((footprint?.width ?? 1) * (prop.scaleX ?? 1),
          (footprint?.depth ?? 1) * (prop.scaleZ ?? 1)) + 1);
        const copy = { ...prop, id: studioId() };
        const found = [[1, 0], [0, 1], [-1, 0], [0, -1]].some(([dx, dz]) => {
          copy.x = clamp(prop.x + dx * spacing, -WORLD_LIMIT, WORLD_LIMIT);
          copy.z = clamp(prop.z + dz * spacing, -WORLD_LIMIT, WORLD_LIMIT);
          return !this.sceneryBlocker({ type: 'prop', id: copy.id }, copy, copy);
        });
        if (!found) { this.setMessage('There is no clear space next to this object.'); return; }
        this.remember();
        project.props.push(copy);
        this.selection = { type: 'prop', id: copy.id };
      } else return;
    } else return;
    this.update();
  }

  private deleteSelection(): void {
    if (!this.selection) return;
    if (this.selection.type === 'road' && this.selection.index === 0 && this.pit?.route === 'venue') {
      this.setMessage('Switch to a parallel pit lane or remove pits before deleting the finish line.');
      return;
    }
    const selection = this.selection;
    if (selection.type === 'pit-point') {
      const pit = this.pit;
      if (!pit || selection.at === 0 || selection.at === 1) return;
      this.selection = { type: 'pit' };
      this.setPit({ ...pit, points: this.pitPoints.filter(point => point.at !== selection.at) });
      return;
    }
    if (selection.type === 'pit') return;
    if (selection.type === 'kerb') {
      this.remember();
      this.project.kerbs = this.kerbs.filter(kerb => kerb.id !== selection.id);
      this.selection = undefined;
      this.update();
      return;
    }
    if (selection.type === 'line') {
      this.remember();
      this.draftedLine = undefined;
      this.project.lines = this.lines.filter(line => line.id !== selection.id);
      this.selection = undefined;
      this.update(false);
      return;
    }
    this.remember();
    if (selection.type === 'road') this.project.points.splice(selection.index, 1);
    else if (selection.type === 'prop') this.project.props = this.project.props.filter(prop => prop.id !== selection.id);
    else (this.project.venueScenery ??= {})[selection.id] = null;
    this.selection = undefined;
    this.update();
  }

  private filterAssets() {
    for (const button of this.root.querySelectorAll<HTMLButtonElement>('[data-asset]')) {
      button.hidden = !describeAsset(button.dataset.asset!, this.library.assets).name.toLowerCase().includes(this.assetFilter.toLowerCase());
    }
  }

  private readonly input = (event: Event) => {
    const field = event.target as HTMLInputElement;
    if (field.id === 'studio-asset-search') {
      this.assetFilter = field.value;
      this.filterAssets();
    }
    if (field.type === 'range') {
      field.parentElement!.querySelector('output')!.textContent = field.value + (field.dataset.unit ?? '%');
      if (field.dataset.brush) {
        const key = field.dataset.brush as Exclude<keyof GrassBrush, 'mode'>;
        this.brush[key] = field.valueAsNumber / (field.dataset.unit === '%' ? 100 : 1);
        this.drawMap();
        this.syncPreviewTool();
      }
    }
  };

  private readonly change = (event: Event) => {
    const field = event.target as HTMLInputElement;
    if (this.busy) return;
    if (field.id === 'studio-jump') {
      if (field.value && field.validity.valid) {
        this.select({type:'road', index: field.valueAsNumber - 1});
        this.frameSelection();
      }
      return;
    }
    if (field.dataset.row) {
      const key = field.dataset.row as keyof RowSettings;
      if (key === 'follow') this.row.follow = field.checked;
      else if (Number.isFinite(field.valueAsNumber)) {
        const value = clamp(field.valueAsNumber,Number(field.min),Number(field.max));
        this.row[key] = key === 'count' ? Math.round(value) : value;
      }
      this.ghosts = undefined;
      this.renderPanels();
      this.drawMap();
      return;
    }
    if (field.id === 'studio-angle') { this.angleStep = Number(field.value); return; }
    if (field.dataset.paved && this.selection?.type === 'road') {
      const key = field.dataset.paved === 'Left' ? 'pavedLeft' : 'pavedRight';
      const point = this.project.points[this.selection.index];
      this.remember();
      if (!field.value) delete point[key];
      else point[key] = clamp(field.valueAsNumber,0,150);
      this.update();
      return;
    }
    if (field.dataset.gravel && this.selection?.type === 'road') {
      this.remember();
      this.project.points[this.selection.index][field.dataset.gravel === 'Left' ? 'gravelLeft' : 'gravelRight'] = field.checked;
      this.update();
      return;
    }
    if (field.id === 'studio-track-width') {
      if (Number.isFinite(field.valueAsNumber)) this.setRoadWidth(field.valueAsNumber);
      else this.renderPanels();
      return;
    }
    if (field.id === 'studio-reference-file') {
      const file = field.files?.[0];
      field.value = '';
      if (file) void this.importReference(file);
      return;
    }
    if (field.id === 'studio-json-file') {
      const file = field.files?.[0];
      field.value = '';
      if (file) void file.text().then(text => {
        if (this.closed) return;
        const imported = /\.csv$/i.test(file.name) ? importRoadCsv(text, file.name) : importTrackJson(text);
        this.library.projects.push(imported);
        this.dirty = true;
        this.switchProject(imported.id);
        this.setMessage(`Imported “${imported.name}”.`);
      }).catch(error => {
        if (!this.closed) this.setMessage(String((error as Error).message ?? error));
      });
      return;
    }
    if (field.id === 'studio-reference-preset') {
      const preset = this.presets?.find(item => item.id === field.value);
      if (!preset) { this.renderPanels(); return; }
      this.remember();
      this.project.reference = { name: preset.name, preset: preset.id, ...presetSize(preset),
        x: 0, z: 0, angle: 0, opacity: 0.8, visible: true };
      this.update(false);
      this.fitReference();
      return;
    }
    if (this.project.reference && (field.id.startsWith('studio-reference-') || field.dataset.referenceField)) {
      const ref = this.project.reference;
      if (field.id === 'studio-reference-visible' || field.id === 'studio-reference-snap') {
        this.remember();
        this.project.reference = { ...ref, [field.id.endsWith('snap') ? 'snap' : 'visible']: field.checked };
      } else {
        const key = field.dataset.referenceField!;
        if (!Number.isFinite(field.valueAsNumber)) { this.renderInspector(); return; }
        const value = clamp(field.valueAsNumber, Number(field.min), Number(field.max));
        this.remember();
        this.project.reference = key === 'width' ? { ...ref, width: value, height: ref.height * value / ref.width } :
          { ...ref, [key]: key === 'opacity' ? value / 100 : value };
      }
      this.update(false);
      return;
    }
    if (this.project.forest && field.dataset.forestField) {
      const key = field.dataset.forestField;
      const value = key === 'style' ? field.value : field.valueAsNumber;
      if (typeof value === 'number' && !Number.isFinite(value)) { this.renderInspector(); return; }
      this.remember();
      this.project.forest = { ...this.project.forest, [key]: typeof value === 'number' ?
        clamp(value, Number(field.min), Number(field.max)) : value };
      this.update(false);
      return;
    }
    if (field.id === 'studio-pit-side' && this.pit) {
      this.setPit({...this.pit, lateralOffset: Number(field.value) * Math.abs(this.pit.lateralOffset ?? this.track?.pitLane.lateralOffset ?? 15)});
      return;
    }
    if (field.id === 'studio-pit-joins' && this.pit) {
      this.setPit({ ...this.pit, joinStyle: field.value === 'chevrons' || field.value === 'lines' ? field.value : undefined });
      return;
    }
    if (field.id === 'studio-auto-grass') {
      this.remember();
      this.project.grass = { cells: this.project.grass?.cells ?? {}, automatic: field.checked };
      this.update(false);
      return;
    }
    if (field.dataset.kerbField && this.selectedKerb && this.track) {
      const key = field.dataset.kerbField as keyof StudioKerb;
      const measure = key === 'start' || key === 'span';
      if (field.type === 'number' && !Number.isFinite(field.valueAsNumber)) { this.renderInspector(); return; }
      const value = field.type === 'number' ? clamp(field.valueAsNumber, Number(field.min), Number(field.max)) /
        (measure ? this.track.totalLength : 1) : field.value;
      this.saveKerb({ ...this.selectedKerb, [key]: value });
      return;
    }
    if (field.id === 'studio-line-index' && this.selectedLine) {
      this.select({type:'line',id:this.selectedLine.id,index:Number(field.value)});
      return;
    }
    if (field.dataset.lineField && this.selectedLine) {
      const coordinate = field.dataset.lineField;
      if (coordinate === 'x' || coordinate === 'z') {
        if (!Number.isFinite(field.valueAsNumber)) { this.renderInspector(); return; }
        const line = this.selectedLine, i = this.lineIndex;
        const points = line.points.slice();
        points[i] = {...points[i], [coordinate]:clamp(field.valueAsNumber,-WORLD_LIMIT,WORLD_LIMIT)};
        this.replaceLinePoints(line,points,i);
        return;
      }
      const key = field.dataset.lineField as keyof StudioLine;
      const target = this.selectedLine;
      let value: unknown = field.type === 'checkbox' ? field.checked
        : field.type === 'number' ? (Number.isFinite(field.valueAsNumber) ? clamp(field.valueAsNumber, Number(field.min), Number(field.max)) : undefined)
          : field.value;
      if (value === undefined) { this.renderInspector(); return; }
      const next: StudioLine = { ...target, [key]: value } as StudioLine;
      if (key === 'kind' && next.kind === 'chevron') {
        if (!this.draftedLine && next.points.length < 3) {
          this.setMessage('Insert a third point before switching to a hatch.');
          this.renderInspector();
          return;
        }
        next.closed = true;
      }
      if (this.draftedLine && target.id === this.draftedLine.id) {
        this.draftedLine = next;
        this.update(false,true);
      } else {
        this.remember();
        this.project.lines = this.lines.map(l => (l.id === next.id ? next : l));
        this.update(false,true);
      }
      return;
    }
    if (field.id === 'studio-project') { this.switchProject(field.value); return; }
    if (field.id === 'studio-snap' || field.id === 'studio-road-snap') {
      this.snap = Number(this.q<HTMLSelectElement>('#studio-snap').value);
      this.roadSnap = this.q<HTMLSelectElement>('#studio-road-snap').value as RoadSnap;
      this.snapMarker = undefined;
      this.drawMap();
      this.syncPreviewTool();
      return;
    }
    if (field.dataset.pitCoordinate && this.track && this.pitBase && this.selectedPitPoint) {
      if (!Number.isFinite(field.valueAsNumber)) { this.renderInspector(); return; }
      const value = clamp(field.valueAsNumber, Number(field.min), Number(field.max));
      const at = this.selectedPitPoint.at;
      const key = field.dataset.pitCoordinate as keyof Vec3 | 'along' | 'lateral';
      const current = pitControlPosition(this.pitBase, this.selectedPitPoint);
      const join = this.track.queryGround(current.x, current.z);
      const position = key === 'along' ? pitJoin(this.track, at === 0 ? 'entry' : 'exit',
        at === 0 ? this.track.totalLength - value : value, current) :
        key === 'lateral' ? pitJoin(this.track, at === 0 ? 'entry' : 'exit', join.trackS, current, value) : { ...current, [key]: value };
      if (position) this.moveJoinOrPoint(at, position);
      else this.renderInspector();
      return;
    }
    if (field.id === 'studio-garage-style' && this.pit) {
      this.setPit({ ...this.pit, garageStyle: field.value as StudioGarageStyle });
      return;
    }
    if (field.dataset.pitField && this.pit) {
      const key = field.dataset.pitField as PitNumberField;
      const { min, max } = pitFields[key];
      if (Number.isFinite(field.valueAsNumber)) {
        const value = clamp(field.valueAsNumber, min, max);
        if (key === 'entryBefore' || key === 'exitAfter') this.setParallelPitAnchor(key, value);
        else this.setPit({
          ...this.pit, [key]: value,
          ...(key === 'width' ? { pitWidth: value } : {}),
          ...(key === 'gap' ? { lateralOffset: (this.track?.pitSide ?? 1) * ((this.track?.samples[0].halfWidth ?? 6) + this.pit.width/2 + value) } : {}),
        });
      }
      else this.renderInspector();
      return;
    }
    if (field.id === 'studio-files') {
      const files = Array.from(field.files ?? []);
      field.value = '';
      void this.importAsset(files);
      return;
    }
    if (field.id === 'studio-name') {
      const name = field.value.trim() || 'Untitled circuit';
      if (name !== this.project.name) { this.remember(); this.project.name = name; this.update(false); }
      field.value = name;
      return;
    }
    const { selection } = this;
    const key = field.dataset.field;
    if (!selection || !key) return;
    const point = selection.type === 'road' ? this.project.points[selection.index] : this.sceneryTransform(selection);
    if (!point) return;
    let target = key;
    let value = field.valueAsNumber;
    if (!Number.isFinite(value)) { this.renderInspector(); void this.refreshStats(); return; }
    value = clamp(value, Number(field.min), Number(field.max));
    if (key === 'triangles') {
      target = 'detail';
      value = clamp(value / Number(field.max) * 100, 1, 100);
    }
    value = Math.round(value * (target === 'detail' ? 10 : 100)) / (target === 'detail' ? 10 : 100);
    const fields = point as unknown as Record<string, unknown>;
    if (fields[target] !== value) {
      if ((selection.type === 'venue' || selection.type === 'prop') && target !== 'detail' &&
          !this.sceneryClear(selection, { ...(point as SceneryTransform), [target]: value })) {
        this.renderInspector();
        void this.refreshStats();
        return;
      }
      this.remember();
      fields[target] = value;
      if (selection.type === 'venue') this.assignScenery(selection, point as SceneryTransform);
      this.update(selection.type === 'road');
    }
  };

  private setFocusMode(active: boolean) {
    this.root.classList.toggle('studio-focus', active);
    const button = this.q('[data-action="focus"]');
    button.setAttribute('aria-pressed', String(active));
    button.textContent = active ? 'Exit focus' : 'Focus';
  }

  private readonly key = (event: KeyboardEvent) => {
    if (this.draftedLine && !(event.target as HTMLElement).matches('input,select,textarea') &&
        (event.key === 'Backspace' || (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z')) {
      event.preventDefault();
      this.undoVertex();
      return;
    }
    if (event.key === 'Enter' && this.draftedLine && !(event.target as HTMLElement).matches('input,select')) {
      event.preventDefault();
      this.finishDraftedLine();
      return;
    }
    if (event.key === 'Escape') {
      event.stopPropagation();
      const menu = this.root.querySelector<HTMLDetailsElement>('.studio-menu[open]');
      if (menu) { menu.open = false; return; }
      if (this.root.classList.contains('studio-focus')) { this.setFocusMode(false); return; }
      if (this.draftedLine) { this.cancelLine(); return; }
      if (this.calibration) { this.calibration = undefined; this.update(false); return; }
      if (this.preview?.cancelTransform()) return;
      if (this.grassStroke) { this.strokeGrass('cancel'); return; }
      if (this.draftedKerb || this.drag?.mode === 'pit-point') { this.cancelDrag(); return; }
      if (this.drag?.before) { this.cancelDrag(); return; }
      if (this.pitAnchor || this.addingPitPoint || this.kerbPick || this.kerbStart) {
        this.pitAnchor = undefined;
        this.addingPitPoint = false;
        this.kerbPick = undefined;
        this.kerbStart = undefined;
        this.snapMarker = undefined;
        this.update(false);
        return;
      }
      if (this.tool !== 'select') { this.setTool('select'); return; }
      if (!this.q('.studio-inspector').hidden) { this.q('.studio-inspector').hidden = true; return; }
      this.exit();
      return;
    }
    if (event.key === 'Tab') {
      const focus = Array.from(this.root.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select'))
        .filter(el => el.getClientRects().length > 0);
      const first = focus[0], last = focus.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      return;
    }
    if (this.busy) return;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && key === 's') {
      event.preventDefault();
      (document.activeElement as HTMLElement)?.blur();
      void this.save(false);
      return;
    }
    if ((event.target as HTMLElement).matches('input, select, textarea')) return;
    if ((event.ctrlKey || event.metaKey) && key === 'z') { event.preventDefault(); this.restore(event.shiftKey); }
    else if ((event.ctrlKey || event.metaKey) && key === 'y') { event.preventDefault(); this.restore(true); }
    else if (!event.ctrlKey && !event.metaKey) {
      // Reserve WASD / QE / Arrow keys for the Roblox Studio-style 3D fly camera.
      const flyKey = this.view === '3d' && ['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key);
      if (flyKey) return;
      if (event.code === 'Space' && (event.target as HTMLElement).tagName !== 'BUTTON') {
        if (this.view === '3d') return;
        event.preventDefault();
        this.spaceHeld = true;
      }
      if (key === 'v') this.setTool('select');
      if (key === 'r') this.setTool('road');
      if (key === 'a') this.setTool('prop');
      if (key === 'b') this.setTool('grass');
      if (key === 'g' && (this.sceneryTransform() || this.selection?.type === 'road' || this.selection?.type === 'pit-point')) {
        this.setTransformMode('translate');
      }
      if (key === 'e' && this.sceneryTransform()) this.setTransformMode('rotate');
      if (key === 's' && this.sceneryTransform()) this.setTransformMode('scale');
      if (key === 'f') {
        if (this.q<HTMLButtonElement>('[data-action="frame-selection"]').disabled) this.fit();
        else this.frameSelection();
      }
      if (key === 'delete') {
        if (this.draftedLine) this.undoVertex();
        else if (this.selectedLine && this.panel === 'line') this.q<HTMLButtonElement>('[data-action="remove-vertex"]').click();
        else this.deleteSelection();
      }
    }
  };

  private relative(event: MouseEvent): MapPoint {
    const bounds = this.map.canvas.getBoundingClientRect();
    return { x: event.clientX - bounds.left, z: event.clientY - bounds.top };
  }

  private gridStep(metresPerPixel = this.map.metresFor(1)): number {
    return this.snap < 0 ? adaptiveGrid(metresPerPixel) : this.snap;
  }

  private mapEdit(free: boolean, axis = 'XZ'): EditPosition {
    return { free, axis, metresPerPixel: this.map.metresFor(1) };
  }

  private snapPosition(point: Vec3, { axis, free, metresPerPixel }: EditPosition,
    target: 'road-new' | 'scenery' | NodeSelection): { position: Vec3; marker?: SnapMarker } {
    const pitPoint = typeof target === 'object' && target.type === 'pit-point';
    const step = free || pitPoint && this.snap === -1 ? 0 : this.gridStep(metresPerPixel);
    const tolerance = clamp(metresPerPixel * 12, 0.65, 8);
    const endpoint = typeof target === 'object' && target.type === 'pit-point' &&
      (target.at === 0 ? 'entry' : target.at === 1 ? 'exit' : undefined);
    const horizontal = axis.includes('X') || axis.includes('Z');
    const plane = axis.includes('X') && axis.includes('Z');
    if (this.view === 'map' && plane && !free && this.project.reference?.snap !== false &&
        (target === 'road-new' || typeof target === 'object' && target.type === 'road')) {
      const outline = this.tracingOutline();
      const snapped = outline && snapToReference(point, outline, clamp(10 * metresPerPixel, 0.7, 42));
      if (snapped) {
        const position = { ...snapped, y: point.y };
        return { position, marker: { position, label: 'Reference outline' } };
      }
    }
    if (this.track && plane && !free && step > 0 && this.roadSnap === 'auto' && !endpoint &&
        typeof target === 'object' && target.type === 'pit-point' && this.pit?.route === 'parallel') {
      const ground = this.track.queryGround(point.x, point.z);
      const offset = this.track.pitSide * (ground.trackHalfWidth + this.pit.width / 2 + this.pit.gap);
      const { pos, right } = this.track.getInterpolatedAtS(ground.trackS);
      const position = { x: pos.x + right.x * offset, z: pos.z + right.z * offset, y: point.y };
      if (Math.hypot(position.x-point.x, position.z-point.z) < Math.min(tolerance, 3))
        return { position, marker: { position, label: `Parallel · ${this.pit.gap} m gap`, origin: pos } };
    }
    const joins = this.track && endpoint && horizontal && !free && this.roadSnap !== 'off' &&
      snapToRoad(this.track, point, this.roadSnap, tolerance, step, endpoint);
    if (joins) return { position: joins.position, marker: joins };
    if (this.track && plane && !free && this.roadSnap !== 'off' &&
        (typeof target === 'string' || target.type === 'pit-point' && !endpoint && this.roadSnap !== 'auto')) {
      const mode = this.roadSnap === 'auto' && target === 'road-new' ? 'center' : this.roadSnap;
      const road = snapToRoad(this.track, point, mode, tolerance, step);
      if (road) return { position: { ...road.position, y: target === 'scenery' ? point.y : road.position.y }, marker: road };
    }
    if (plane && !free && this.roadSnap === 'auto' && (target === 'road-new' || typeof target === 'object' && target.type === 'road')) {
      const points = this.project.points, n = points.length;
      const i = target === 'road-new' ? this.track && this.selection?.type === 'road' ? this.selection.index : n - 1 :
        target.index === 0 && !this.track ? -1 : (target.index + n - 1) % n;
      const origin = points[i], previous = i > 0 ? points[i-1] : this.track && points.at(-1);
      const guide = origin && constructionSnap(point, origin, previous, tolerance, this.angleStep, step);
      if (guide && Math.max(Math.abs(guide.position.x), Math.abs(guide.position.z)) <= WORLD_LIMIT)
        return { position: guide.position, marker: guide };
    }
    const coord = (key: 'x' | 'z') => clamp(axis.includes(key.toUpperCase()) ? snapValue(point[key], step) : point[key],
      -WORLD_LIMIT, WORLD_LIMIT);
    const position = { x: coord('x'), y: axis.includes('Y') ? snapValue(point.y, step) : point.y, z: coord('z') };
    if (typeof target === 'object' && target.type === 'road' && this.roadSnap === 'auto' && plane && !free) {
      const count = this.project.points.length;
      const aligned = alignPoint(point, [this.project.points[(target.index - 1 + count) % count],
        this.project.points[(target.index + 1) % count]], Math.min(2, tolerance));
      if (aligned) {
        if (aligned.x !== point.x) position.x = aligned.x;
        else if (aligned.z !== point.z) position.z = aligned.z;
        return { position, marker: { position, label: 'Point alignment' } };
      }
    }
    return { position, marker: step && !free ? { position, label: `Grid · ${step} m` } : undefined };
  }

  private editNode(selection: NodeSelection, target: Vec3, options: EditPosition) {
    if (selection.type === 'line') {
      const edit = this.snapLinePoint(target,options,selection.index ?? 0);
      const {x,z} = edit.position;
      edit.position.y = this.track?.queryVisualGround(x,z).groundY ?? target.y;
      const points = this.selectedLine?.points ?? [];
      const index = selection.index ?? 0;
      const guide = points.slice(Math.max(0,index-1),index+2).map(({x,z}) => ({
        x,z,y:this.track?.queryVisualGround(x,z).groundY ?? target.y,
      }));
      guide[index ? 1 : 0] = edit.position;
      return {...edit,guide};
    }
    const edit = this.snapPosition(target, options, selection);
    if (selection.type === 'road') {
      const { points } = this.project;
      const { index } = selection;
      const p = { ...edit.position, y: clamp(edit.position.y, -100, 200) };
      const prev = index > 0 ? points[index - 1] : this.track && points.at(-1);
      const next = points[index + 1] ?? (this.track && points[0]);
      return { ...edit, position: p, guide: [...(prev ? [prev] : []), p, ...(next ? [next] : [])] };
    }
    const p = { ...edit.position, y: clamp(edit.position.y, -100, 200) };
    return { ...edit, position: p, guide: this.pitBase ? offsetPitPath(this.pitBase, this.movePitPoint(selection.at, p)) : undefined };
  }

  private commitNode(selection: NodeSelection, position: Vec3): void {
    if (selection.type === 'line') {
      const line = this.lines.find(l => l.id === selection.id);
      if (!line) return;
      const points = line.points.slice(), index = selection.index ?? 0;
      points[index] = {x:position.x,z:position.z};
      this.replaceLinePoints(line,points,index);
      return;
    }
    if (selection.type === 'road') {
      const point = this.project.points[selection.index];
      if (!point || point.x === position.x && point.y === position.y && point.z === position.z) return;
      this.remember();
      Object.assign(point, position);
      this.update();
    } else if (this.pitBase) this.moveJoinOrPoint(selection.at, position);
  }

  private placementEdit(point: Vec3, options: EditPosition) {
    const at = this.pitAnchor === 'entry' ? 0 : 1;
    if (this.pitAnchor) return this.snapPosition(point, options, { type: 'pit-point', at });
    if (this.addingPitPoint) {
      const lane = this.track?.getPitLocation(point.x, point.z);
      const hit = lane && this.track?.getPitStation(lane.s);
      return { position: point, marker: hit ? { position: hit.position, label: 'Pit lane' } : undefined };
    }
    if (this.tool === 'kerb' || this.kerbPick) {
      const marker = this.track && snapToRoad(this.track, point, 'edge', clamp(options.metresPerPixel * 16, 2, 10),
        options.free ? 0 : this.gridStep(options.metresPerPixel));
      return { position: point, marker };
    }
    if (this.tool === 'line') {
      return this.snapLinePoint(point, options);
    }
    if (this.tool === 'prop') {
      const plan = this.propPlan(point,options.free);
      this.ghosts = plan;
      if (plan) {
        const target = plan[0].transform;
        const position = {x:target.x,z:target.z,y:point.y};
        const valid = plan.filter(p=>!p.blocked).length;
        return {position,marker:{position,label:valid ? valid + ' / ' + plan.length + ' clear' : 'Blocked · ' + plan[0].blocked}};
      }
    }
    return this.snapPosition(point, options, this.tool === 'road' ? 'road-new' : 'scenery');
  }

  private placeOnSurface(point: Vec3, options: EditPosition): void {
    if (this.pitAnchor) { this.pickPitAnchor(point, options); return; }
    if (this.addingPitPoint) { this.insertPitPoint(point, options.metresPerPixel); return; }
    if (this.tool === 'kerb' || this.kerbPick) { this.placeKerbInScene(point, options); return; }
    if (this.tool === 'line') { this.addLinePoint(this.snapLinePoint(point, options).position); return; }
    const { position } = this.placementEdit(point, options);
    if (this.tool === 'road') this.addPoint(position, this.view === '3d' ? position.y : undefined, options.metresPerPixel);
    if (this.tool === 'prop') void this.addProp(this.ghosts ? point : position, options.free);
  }

  private snapLinePoint(point: Vec3, options: EditPosition, moving?: number): { position: Vec3; marker?: SnapMarker } {
    if (options.free) return { position: { x: point.x, y: point.y, z: point.z } };
    const tol = clamp(options.metresPerPixel * 8, 0.04, 3);
    // 1. Snap to existing line vertices (lets users close triangles & chain segments cleanly).
    for (const line of this.previewLines) {
      for (const [index,pt] of line.points.entries()) {
        if (moving === index && line.id === this.selectedLine?.id) continue;
        if (line === this.draftedLine && index === line.points.length-1) continue;
        if (Math.hypot(pt.x - point.x, pt.z - point.z) < tol) {
          const pos = { x: pt.x, y: point.y, z: pt.z };
          return { position: pos, marker: { position: pos, label: 'Line point' } };
        }
      }
    }
    if (this.track && this.roadSnap !== 'off') {
      // 2. Snap to pit lane inner/outer white edge if close.
      const pit = this.track.getPitLocation(point.x, point.z);
      if (pit) {
        const hw = this.track.getPitLaneHalfWidth(pit.s);
        for (const off of [-hw, hw]) {
          const st = this.track.getPitStation(pit.s, off);
          if (st && Math.hypot(st.position.x - point.x, st.position.z - point.z) < tol) {
            return { position: st.position, marker: { position: st.position, label: 'Pit edge' } };
          }
        }
      }
      // 3. Snap to main road edge or centerline.
      const edge = snapToRoad(this.track, point, this.roadSnap, tol, this.gridStep(options.metresPerPixel));
      if (edge) return { position: edge.position, marker: edge };
    }
    const step = this.gridStep(options.metresPerPixel);
    const pos = { x: snapValue(point.x, step), y: point.y, z: snapValue(point.z, step) };
    return { position: pos, marker: step ? { position: pos, label: `Grid · ${step} m` } : undefined };
  }

  private replaceLinePoints(line: StudioLine, points: MapPoint[], index: number) {
    this.remember();
    this.selection = {type:'line',id:line.id,index};
    this.project.lines = this.lines.map(l => l.id === line.id ? {...l,points,closed:points.length < 3 ? false : l.closed} : l);
    this.update(false,true);
  }

  private cancelLine() {
    const id = this.draftedLine?.id;
    this.selection = id && this.lines.some(l => l.id === id) ? {type:'line',id} : undefined;
    this.draftedLine = undefined;
    this.tool = 'select';
    this.map.canvas.dataset.tool = this.tool;
    this.update(false,true);
  }

  private undoVertex() {
    const draft = this.draftedLine;
    if (!draft || draft.points.length <= 1) { this.cancelLine(); return; }
    draft.points.pop();
    this.selection = {type:'line',id:draft.id,index:draft.points.length-1};
    this.update(false,true);
  }

  private addLinePoint(pos: MapPoint): void {
    if (!this.draftedLine) {
      if (this.lines.length >= 180) { this.setMessage('Maximum 180 lines.'); return; }
      this.draftedLine = {
        id: studioId(),
        points: [{ x: pos.x, z: pos.z }],
        kind: this.linePreset.kind,
        color: this.linePreset.color,
        width: this.linePreset.width,
        ...(this.linePreset.kind === 'chevron' ? { closed: true, dash: 1.5 } : {}),
        ...(this.linePreset.kind === 'dashed' ? { dash: 3.0 } : {}),
        followTrack: true,
      };
      this.selection = { type: 'line', id: this.draftedLine.id };
      this.update(false,true);
      return;
    }
    const last = this.draftedLine.points.at(-1)!;
    if (Math.hypot(pos.x-last.x,pos.z-last.z) < 0.01) return;
    const first = this.draftedLine.points[0];
    // Clicking back on the first point closes a chevron hatch polygon cleanly!
    if (this.draftedLine.points.length >= 3 && Math.hypot(pos.x - first.x, pos.z - first.z) < 0.01) {
      this.draftedLine.closed = true;
      this.finishDraftedLine();
      return;
    }
    if (this.draftedLine.points.length >= 512) { this.setMessage('Maximum 512 points per line.'); return; }
    this.draftedLine.points.push({ x: pos.x, z: pos.z });
    this.selection = {type:'line',id:this.draftedLine.id,index:this.draftedLine.points.length-1};
    this.update(false,true);
  }

  private finishDraftedLine(): boolean {
    const draft = this.draftedLine;
    if (!draft) return true;
    const minimum = draft.kind === 'chevron' || draft.closed ? 3 : 2;
    if (draft.points.length < minimum) {
      this.setMessage('Place at least ' + minimum + ' points or press Esc to cancel.');
      return false;
    }
    this.draftedLine = undefined;
    this.remember();
    this.project.lines = this.lines.some(l => l.id === draft.id)
      ? this.lines.map(l => l.id === draft.id ? draft : l) : [...this.lines,draft];
    this.selection = {type:'line',id:draft.id,index:draft.points.length-1};
    this.tool = 'select';
    this.map.canvas.dataset.tool = this.tool;
    this.update(false,true);
    return true;
  }

  private setTransformMode(mode: StudioTransformMode): void {
    this.transformMode = mode;
    this.setTool('select');
  }

  private frameSelection(): void {
    const selection = this.selection;
    const vertex = this.selectedLine?.points[this.lineIndex];
    const node = selection?.type === 'line' && vertex && this.track ?
      {...vertex, y:this.track.queryVisualGround(vertex.x,vertex.z).groundY} :
      selection?.type === 'road' ? this.project.points[selection.index] :
      selection?.type === 'pit-point' && this.pitBase && this.selectedPitPoint ?
        pitControlPosition(this.pitBase, this.selectedPitPoint) : undefined;
    if (node) {
      if (this.view === '3d') this.preview?.focus(node.x, node.y - 4, node.z, 11);
      else {
        this.map.fit([{ x: node.x - 30, z: node.z - 30 }, { x: node.x + 30, z: node.z + 30 }]);
        this.drawMap();
      }
      return;
    }
    if (selection?.type !== 'prop' && selection?.type !== 'venue') return;
    const transform = this.sceneryTransform(selection);
    if (!transform) return;
    const item = this.mapScenery().find(item => item.selection.id === selection.id);
    const size = item ? Math.max(5, item.width * (transform.scaleX ?? 1), item.depth * (transform.scaleZ ?? 1)) : 8;
    if (this.view === '3d') this.preview?.focusProp(transform, size, selection?.type === 'venue');
    else {
      const radius = size * 1.5;
      this.map.fit([{ x: transform.x - radius, z: transform.z - radius }, { x: transform.x + radius, z: transform.z + radius }]);
      this.drawMap();
    }
  }

  private assignScenery(selection: ScenerySelection, transform: SceneryTransform): void {
    if (selection.type === 'venue') (this.project.venueScenery ??= {})[selection.id] = { ...transform };
    else {
      const prop = this.project.props.find(item => item.id === selection.id);
      if (prop) Object.assign(prop, transform);
    }
  }

  private sceneryBlocker(selection: ScenerySelection, transform: SceneryTransform, placing?: StudioProp) {
    const id = `${selection.type}:${selection.id}`;
    const buildings = this.scenerySites.buildings.filter(site => site.id !== id);
    if (selection.type === 'venue') {
      const index = this.treeIndex(selection.id);
      if (index !== undefined) return treeClearance(transform.x, transform.z, forestCrownRadius(this.trees!, index, transform), buildings, this.track);
      const item = this.venueItems.find(venue => venue.id === selection.id);
      const site = item && venueBuildingSite(item, transform);
      return site && (buildings.find(other => buildingsOverlap(site, other)) ?? corridorBlocker(this.track,site,item?.modules?.board));
    }
    const current = placing ?? this.project.props.find(prop => prop.id === selection.id);
    if (!current) return;
    const prop = { ...current, ...transform };
    const size = this.footprints.get(prop.assetId);
    const radius = propTreeRadius(prop, size);
    if (radius !== undefined) return treeClearance(prop.x, prop.z, radius, buildings, this.track);
    const site = propBuildingSite(prop, size, describeAsset(prop.assetId, this.library.assets).name);
    return site && (buildings.find(other => buildingsOverlap(site, other)) ?? corridorBlocker(this.track,site,isBoard(prop.assetId)));
  }

  private sceneryClear(selection: ScenerySelection, transform: SceneryTransform, placing?: StudioProp): boolean {
    const prop = placing ?? this.project.props.find(p=>p.id===selection.id);
    const grounded = prop ? isStand(prop.assetId) || circuitAsset(prop.assetId) || ['house','building'].includes(prop.assetId) :
      this.venueItems.find(item=>item.id===selection.id)?.modules;
    if (grounded && (transform.lift || transform.pitch || transform.roll)) {
      this.setMessage('The foundation follows the terrain. Use heading to rotate this structure.');
      return false;
    }
    const blocker = this.sceneryBlocker(selection, transform, placing);
    if (!blocker) return true;
    this.setMessage(`This placement overlaps ${blocker.name}. Choose a clear spot.`);
    return false;
  }

  private readonly pointerDown = (event: PointerEvent) => {
    if (this.busy || this.drag) return;
    event.preventDefault();
    this.root.focus({ preventScroll: true });
    const { x, z } = this.relative(event);
    const world = this.map.world(x, z);
    if (!this.spaceHeld && event.button === 0 && !this.calibration) {
      if (this.tool === 'grass') {
        this.drag = { pointerId: event.pointerId, lastX: x, lastY: z, origin: { x, z }, mode: 'grass' };
        this.map.canvas.setPointerCapture(event.pointerId);
        this.strokeGrass('start', world);
        return;
      }
      if (this.track && this.panel === 'line' && this.tool === 'select') {
        const active = this.selectedLine;
        const ptIdx = active && this.map.linePointAt(active, x, z);
        if (active && ptIdx !== undefined) {
          this.selection = {type:'line',id:active.id,index:ptIdx};
          this.drag = { pointerId: event.pointerId, lastX: x, lastY: z, origin: { x, z },
            mode: 'line-point', linePoint: { id: active.id, index: ptIdx }, before: structuredClone(this.project) };
          this.map.canvas.setPointerCapture(event.pointerId);
          return;
        }
        const hitLine = this.map.lineAt(this.track, this.lines, x, z);
        if (hitLine) {
          this.select({ type: 'line', id: hitLine.id });
          return;
        }
      }
      if (this.track && this.panel === 'kerb' && !this.kerbPick) {
        const active = this.selectedKerb;
        const handle = active && this.map.kerbHandle(this.track, active, x, z);
        const kerb = handle ? active : kerbAt(this.track, this.kerbs, world.x, world.z, Math.min(3.5, this.map.metresFor(9)));
        if (this.tool === 'kerb' || kerb) {
          this.startKerbDrag(event, { x, z }, world, this.tool === 'select' ? kerb : undefined, handle);
          return;
        }
      }
      if (this.panel === 'pit' && this.tool === 'select' && !this.pitAnchor && !this.addingPitPoint) {
        const handle = this.curveHandle();
        if (handle && Math.hypot(handle.tip.x-world.x,handle.tip.z-world.z) < this.map.metresFor(10)) {
          this.drag = {pointerId:event.pointerId,lastX:x,lastY:z,origin:{x,z},mode:'pit-point',
            pitPoint:{at:this.selectedPitPoint!.at,position:handle.center,handle}};
          this.map.canvas.setPointerCapture(event.pointerId);
          return;
        }
        const point = this.map.pitPointAt(this.pitMapPoints(), x, z);
        if (point) {
          const position = pitControlPosition(this.pitBase!, this.pitPoints.find(control => control.at === point.at)!);
          this.drag = { pointerId: event.pointerId, lastX: x, lastY: z, origin: { x, z },
            mode: 'pit-point', pitPoint: { at: point.at, position } };
          this.map.canvas.setPointerCapture(event.pointerId);
          this.select({ type: 'pit-point', at: point.at });
          return;
        }
      }
    }
    const objects = this.mapScenery();
    const selected = this.selection;
    const active = selected?.type === 'prop' || selected?.type === 'venue'
      ? objects.find(item => item.selection.id === selected.id && item.selection.type === selected.type) : undefined;
    const direct = this.tool === 'select' && !this.placingOnSurface && !this.calibration;
    const handle = direct && active ? this.map.handleAt(active, this.transformMode, x, z) : undefined;
    const selection = handle ? active?.selection : this.map.pick(this.project, objects, this.track, x, z);
    const scenery = this.sceneryTransform(selection);
    const mode = this.spaceHeld || event.button !== 0 || event.pointerType === 'touch' && !selection && direct
      ? 'pan' : direct && (selection?.type === 'road' || scenery && (handle || this.transformMode === 'translate')) ? 'move' : 'click';
    this.drag = { pointerId: event.pointerId, lastX: x, lastY: z, origin: { x, z }, mode, selection, handle,
      original: scenery && { ...scenery }, angle: active?.angle ?? 0 };
    this.map.canvas.setPointerCapture(event.pointerId);
    if (mode === 'move') this.select(selection);
  };

  private readonly pointerMove = (event: PointerEvent) => {
    const { x, z } = this.relative(event);
    const world = this.map.world(x, z);
    const options = this.mapEdit(event.shiftKey);
    this.cursor = world;
    this.snapMarker = undefined;
    const drag = this.drag;
    if (drag?.pointerId === event.pointerId) {
      if (drag.mode === 'grass') { this.strokeGrass('move', world); return; }
      if (drag.mode === 'kerb') { this.moveKerbDrag(drag, world, event.shiftKey); return; }
      if (drag.mode === 'line-point' && drag.linePoint) {
        if (Math.hypot(x-drag.origin.x,z-drag.origin.z)<2) return;
        const snap = this.snapLinePoint({ x: world.x, y: 0, z: world.z }, options, drag.linePoint.index);
        this.snapMarker = snap.marker;
        const list = this.lines;
        const target = list.find(l => l.id === drag.linePoint!.id);
        if (target) {
          target.points[drag.linePoint.index] = { x: snap.position.x, z: snap.position.z };
          this.renderPreview();
        }
        this.drawMap();
        return;
      }
      if (drag.mode === 'pit-point') {
        if (Math.hypot(x - drag.origin.x, z - drag.origin.z) > 2) this.dragPitPoint(drag, world, event.shiftKey);
        this.drawMap();
        return;
      }
      if (drag.mode === 'pan') this.map.pan(x - drag.lastX, z - drag.lastY);
      if (drag.mode === 'move' && drag.selection && Math.hypot(x - drag.origin.x, z - drag.origin.z) > 2) {
        const selected = drag.selection;
        if (selected.type === 'road') {
          const item = this.project.points[selected.index];
          if (!item) return;
          const { position: point, marker } = this.snapPosition({ ...world, y: item.y }, options, selected);
          this.snapMarker = marker;
          if (!item || item.x === point.x && item.z === point.z) return;
          drag.before ??= structuredClone(this.project);
          Object.assign(item, point);
          // Draw only the affected spline spans during a drag. Rebuild the BVH,
          // pit and scenery once when the pointer is released.
          this.conflict = undefined;
        } else if ((selected.type === 'prop' || selected.type === 'venue') && drag.original) {
          const start = this.map.world(drag.origin.x, drag.origin.z);
          const now = this.map.world(x, z);
          const transform = this.transformOnMap(drag, start, now, event.shiftKey);
          if (this.sceneryClear(selected, transform)) {
            drag.before ??= structuredClone(this.project);
            this.assignScenery(selected, transform);
          }
        }
      }
      drag.lastX = x;
      drag.lastY = z;
    } else if (!drag && this.tool === 'select' && !this.placingOnSurface) {
      return;
    } else if (this.placingOnSurface) {
      const edit = this.placementEdit({ ...world, y: 0 }, options);
      this.cursor = edit.position;
      this.snapMarker = edit.marker;
    }
    this.drawMap();
  };

  private transformOnMap(drag: Drag, start: MapPoint, now: MapPoint, free: boolean): SceneryTransform {
    const original = drag.original!;
    const step = free ? 0 : this.gridStep();
    const dx = now.x - start.x, dz = now.z - start.z;
    const handle = drag.handle ?? 'plane';
    if (handle === 'x' || handle === 'z' || handle === 'plane') {
      const { position: { x, z }, marker } = this.snapPosition({ x: original.x + (handle === 'z' ? 0 : dx), y: 0,
        z: original.z + (handle === 'x' ? 0 : dz) }, this.mapEdit(free, handle === 'plane' ? 'XZ' : handle.toUpperCase()), 'scenery');
      this.snapMarker = marker;
      return { ...original, x: handle === 'z' ? original.x : x, z: handle === 'x' ? original.z : z };
    }
    const a = { x: start.x - original.x, z: start.z - original.z };
    const b = { x: now.x - original.x, z: now.z - original.z };
    if (handle === 'rotate') {
      const turn = Math.atan2(b.z, b.x) - Math.atan2(a.z, a.x);
      const angle = snapValue(original.yaw - turn * 180 / Math.PI, step ? 15 : 0);
      return { ...original, yaw: ((angle + 540) % 360) - 180 };
    }
    const oldLocal = localSceneryPoint(a.x, a.z, original.yaw + (drag.angle ?? 0));
    const newLocal = localSceneryPoint(b.x, b.z, original.yaw + (drag.angle ?? 0));
    const scaleStep = step ? 0.1 : 0;
    if (handle === 'width') return { ...original, scaleX: editScale((original.scaleX ?? 1) * newLocal.x / (oldLocal.x || 1), scaleStep) };
    if (handle === 'depth') return { ...original, scaleZ: editScale((original.scaleZ ?? 1) * newLocal.z / (oldLocal.z || 1), scaleStep) };
    const scale = Math.hypot(b.x, b.z) / (Math.hypot(a.x, a.z) || 1);
    return { ...original, scaleX: editScale((original.scaleX ?? 1) * scale, scaleStep),
      scaleY: editScale((original.scaleY ?? 1) * scale, scaleStep), scaleZ: editScale((original.scaleZ ?? 1) * scale, scaleStep) };
  }

  private readonly pointerUp = (event: PointerEvent) => {
    const drag = this.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    this.drag = undefined;
    this.snapMarker = undefined;
    if (drag.mode === 'grass') {
      const point = this.relative(event);
      this.strokeGrass('end', this.map.world(point.x, point.z));
      return;
    }
    if (drag.mode === 'kerb') {
      const kerb = this.draftedKerb;
      this.draftedKerb = undefined;
      if (kerb) this.saveKerb(kerb);
      else this.drawMap();
      return;
    }
    if (drag.mode === 'line-point') {
      if (drag.before && JSON.stringify(drag.before.lines) !== JSON.stringify(this.lines)) {
        this.remember(drag.before);
        this.update(false,true);
      } else { this.drawMap(); this.renderInspector(); }
      return;
    }
    if (drag.mode === 'pit-point') {
      const points = this.pitDraft;
      this.pitDraft = undefined;
      const at = drag.pitPoint!.at;
      if (points && this.pitBase && !drag.pitPoint?.handle && (at === 0 || at === 1))
        this.moveJoinOrPoint(at,pitControlPosition(this.pitBase,points.find(p=>p.at===at)!));
      else if (points) this.commitPitPoints(points, at);
      else this.drawMap();
      return;
    }
    const { x, z } = this.relative(event);
    if (drag.before) {
      this.remember(drag.before);
      this.update(drag.selection?.type === 'road');
    } else if (drag.mode === 'move') {
      this.renderPanels();
    } else if (drag.mode === 'click' && Math.hypot(x - drag.origin.x, z - drag.origin.z) < 14) {
      if (this.calibration) this.pickCalibrationPoint(this.map.world(x, z));
      else if (this.placingOnSurface) this.placeOnSurface({ ...this.map.world(x, z), y: 0 }, this.mapEdit(event.shiftKey));
      else if (this.tool === 'select') this.select(drag.selection);
    }
  };

  private cancelDrag(): void {
    if (this.drag?.mode === 'grass') this.strokeGrass('cancel');
    this.draftedKerb = undefined;
    this.pitDraft = undefined;
    this.snapMarker = undefined;
    if (this.drag?.before) {
      const before = this.drag.before;
      this.project.points = before.points;
      this.project.props = before.props;
      this.project.venueScenery = before.venueScenery;
      this.project.lines = before.lines;
      this.update();
    }
    this.drag = undefined;
    this.drawMap();
  }

  private saveKerb(kerb: StudioKerb): void {
    if (!this.track) return;
    const list = this.kerbs;
    const index = list.findIndex(item => item.id === kerb.id);
    if (index < 0 && list.length >= 240) { this.setMessage('Use up to 240 kerb sections per circuit.'); return; }
    this.remember();
    this.project.kerbs = [...list];
    if (index < 0) this.project.kerbs.push(kerb);
    else this.project.kerbs[index] = kerb;
    this.tool = 'select';
    this.kerbPick = undefined;
    this.kerbStart = undefined;
    this.selection = { type: 'kerb', id: kerb.id };
    this.update();
  }

  private placeKerbInScene(point: MapPoint, options: EditPosition): void {
    const track = this.track;
    if (!track) { this.setMessage('Draw a closed road before adding kerbs.'); return; }
    const ground = track.queryGround(point.x, point.z);
    if (Math.abs(Math.abs(ground.trackOffset) - ground.trackHalfWidth) > clamp(options.metresPerPixel * 16, 2, 10)) {
      this.setMessage('Click near a road edge to place the kerb.');
      return;
    }
    const at = lapFraction(snapValue(ground.trackS, options.free ? 0 : this.gridStep(options.metresPerPixel)) / track.totalLength);
    const side = ground.trackOffset < 0 ? 'left' : 'right';
    const min = 2 / track.totalLength;
    const previous = this.selectedKerb;
    if (this.kerbPick && previous) {
      const end = lapFraction(previous.start + previous.span);
      if (this.kerbPick === 'move') this.saveKerb({ ...previous, start: at, side });
      else if (this.kerbPick === 'end') this.saveKerb({ ...previous, span: clamp(lapFraction(at - previous.start), min, 0.95) });
      else this.saveKerb({ ...previous, start: at, span: clamp(lapFraction(end - at), min, 0.95) });
      return;
    }
    const start = this.kerbStart;
    if (!start) {
      this.kerbStart = { id: studioId(), start: at, span: min, side, width: 1.25, profile: 'bevel', paint: 'red', stripe: 2.2 };
      this.preview?.showReference(kerbStation(track, this.kerbStart, 0));
      this.renderPanels();
    } else if (side !== start.side) this.setMessage('Pick the end on the same side of the road.');
    else {
      const delta = lapFraction(at - start.start + 0.5) - 0.5;
      this.saveKerb({ ...start, start: lapFraction(start.start + Math.min(0, delta)), span: Math.max(min, Math.abs(delta)) });
    }
  }

  private startKerbDrag(event: PointerEvent, origin: MapPoint, point: MapPoint, existing?: StudioKerb,
    handle?: 'start' | 'end' | 'width'): void {
    const track = this.track!;
    const ground = track.queryGround(point.x, point.z);
    const at = ground.trackS / track.totalLength;
    if (!existing && Math.abs(ground.trackOffset) > ground.trackHalfWidth + Math.min(12, this.map.metresFor(16))) {
      this.setMessage('Start the kerb beside the road.');
      return;
    }
    const original = existing ?? { id: studioId(), start: at, span: 12 / track.totalLength,
      side: ground.trackOffset < 0 ? 'left' : 'right', width: 1.25, profile: 'bevel', paint: 'red', stripe: 2.2 };
    this.drag = { pointerId: event.pointerId, lastX: origin.x, lastY: origin.z, origin, mode: 'kerb', kerb: { original, at, handle } };
    this.map.canvas.setPointerCapture(event.pointerId);
    this.selection = { type: 'kerb', id: original.id };
    this.draftedKerb = existing ? undefined : original;
    this.renderPanels();
    this.drawMap();
  }

  private moveKerbDrag(drag: Drag, point: MapPoint, free: boolean): void {
    const { original, at, handle } = drag.kerb!;
    const track = this.track!;
    const next = track.queryGround(point.x, point.z).trackS / track.totalLength;
    const delta = snapValue((lapFraction(next - at + 0.5) - 0.5) * track.totalLength, free ? 0 : this.gridStep()) / track.totalLength;
    const min = 2 / track.totalLength;
    let { start, span } = original;
    if (this.tool === 'kerb') { start = at + Math.min(0, delta); span = Math.max(min, Math.abs(delta)); }
    else if (handle === 'width') {
      const ground = track.queryGround(point.x, point.z);
      const edge = Math.abs(ground.trackOffset) - ground.trackHalfWidth - (original.offset ?? 0);
      this.draftedKerb = { ...original, width: clamp(Math.round(edge * 20) / 20, 0.25, 3.5) };
      this.drawMap();
      return;
    }
    else if (handle === 'end') span = clamp(span + delta, min, 0.95);
    else if (handle === 'start') {
      const changed = clamp(span - delta, min, 0.95);
      start += span - changed;
      span = changed;
    } else start += delta;
    this.draftedKerb = { ...original, start: lapFraction(start), span };
    this.drawMap();
  }

  private strokeGrass(phase: 'start' | 'move' | 'end' | 'cancel', point?: MapPoint): void {
    if (phase === 'start') {
      if (!this.track || this.busy) return;
      const before = structuredClone(this.project);
      this.project.grass ??= { automatic: true, cells: {} };
      this.grassStroke = { before, touched: new Map(), cells: Object.keys(this.project.grass.cells).length };
    }
    const stroke = this.grassStroke;
    if (!stroke) return;
    if (phase === 'cancel') {
      this.project.grass = stroke.before.grass;
      this.grassStroke = undefined;
      this.update(false);
      return;
    }
    if (point) {
      this.cursor = point;
      const from = stroke.last ?? point;
      const brush = this.brush;
      const paint = this.project.grass!;
      const old = stroke.before.grass?.cells;
      const count = Math.max(1, Math.ceil(Math.hypot(point.x - from.x, point.z - from.z) / Math.max(1.5, brush.radius * 0.30)));
      for (let i = 1; i <= count; i++) brushCells(from.x + (point.x - from.x) * i / count, from.z + (point.z - from.z) * i / count,
        brush.radius, (key, amount) => {
          if ((stroke.touched.get(key) ?? 0) >= amount) return;
          if (paint.cells[key] === undefined) {
            if (stroke.cells >= MAX_GRASS_CELLS) return;
            stroke.cells++;
          }
          stroke.touched.set(key, amount);
          paint.cells[key] = paintGrassCell(paint, brush, amount, old?.[key]);
        });
      stroke.last = point;
      this.drawMap();
      if (this.view === '3d' && stroke.touched.size) this.preview?.previewGrass(paint);
    }
    if (phase === 'end') {
      this.grassStroke = undefined;
      if (stroke.touched.size) {
        this.remember(stroke.before);
        this.lastGrassPoint = stroke.last;
        this.project.grass = { ...this.project.grass!, cells: this.project.grass!.cells };
      }
      else this.project.grass = stroke.before.grass;
      this.update(false);
      if (stroke.cells >= MAX_GRASS_CELLS) this.setMessage('Grass paint reached the project’s coverage limit.');
    }
  }

  private addPoint(position: MapPoint, y?: number, metresPerPixel = this.map.metresFor(1)): void {
    const { points } = this.project;
    const limit = MAX_POINTS;
    if (points.length >= limit) { this.setMessage(`This circuit can have up to ${limit} road points.`); return; }
    if (points.some(point => Math.hypot(point.x - position.x, point.z - position.z) < 4)) {
      this.setMessage('Place the new road point farther from existing points.');
      return;
    }
    let index = points.length;
    if (this.track) {
      const nearest = this.track.queryGround(position.x, position.z);
      const sample = this.track.getSampleAtS(nearest.trackS);
      if (Math.hypot(sample.pos.x - position.x, sample.pos.z - position.z) < clamp(metresPerPixel * 22, 7, 35)) {
        let closest = Infinity;
        points.forEach((a, i) => {
          const b = points[(i + 1) % points.length];
          const dx = b.x - a.x, dz = b.z - a.z;
          const t = clamp(((position.x - a.x) * dx + (position.z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
          const distance = Math.hypot(position.x - (a.x + dx * t), position.z - (a.z + dz * t));
          if (distance < closest) { closest = distance; index = i + 1; }
        });
      } else if (this.selection?.type === 'road') index = this.selection.index + 1;
    }
    this.remember();
    const point = roadPoint(position.x, position.z, points[index - 1]);
    if (!points[index - 1] && this.project.roadWidth) point.width = this.project.roadWidth;
    if (y !== undefined) point.y = clamp(y, -100, 200);
    points.splice(index, 0, point);
    this.selection = { type: 'road', index };
    this.update();
  }

  private setRoadWidth(width: number): void {
    const value = clamp(width, 6, 32);
    this.remember();
    this.project.roadWidth = value;
    for (const point of this.project.points) point.width = value;
    this.update();
  }

  private async importReference(file: File): Promise<void> {
    const points = this.project.points;
    const xs = points.map(p => p.x), zs = points.map(p => p.z);
    const width = points.length >= MIN_ROAD_POINTS ? Math.max(100, Math.max(...xs) - Math.min(...xs)) + 120 : 1400;
    this.busy = true;
    this.updateStatus();
    try {
      const ref = await readReferenceImage(file, width);
      if (this.closed) return;
      if (points.length >= MIN_ROAD_POINTS) {
        ref.x = (Math.min(...xs) + Math.max(...xs)) / 2;
        ref.z = (Math.min(...zs) + Math.max(...zs)) / 2;
      }
      this.remember();
      this.project.reference = ref;
      this.calibration = undefined;
      this.fitReference();
    } catch (error) {
      if (!this.closed) this.setMessage(error instanceof Error ? error.message : 'Choose a supported map image.');
    } finally {
      this.busy = false;
      if (!this.closed) this.update(false);
    }
  }

  private pickCalibrationPoint(point: MapPoint): void {
    const calibration = this.calibration, ref = this.project.reference;
    if (!calibration || !ref) return;
    const first = calibration.points[0];
    if (!first) {
      calibration.points.push(point);
      this.renderPanels();
      this.drawMap();
      return;
    }
    if (Math.hypot(point.x - first.x, point.z - first.z) < this.map.metresFor(5)) {
      this.setMessage('Choose a second point farther from the first.');
      return;
    }
    const next = calibrateReference(ref, first, point, calibration.distance);
    if (Math.max(next.width, next.height) > 20000) {
      this.setMessage('The calibrated image would exceed 20 km. Check the distance between the points.');
      return;
    }
    this.remember();
    this.project.reference = next;
    this.calibration = undefined;
    this.update(false);
  }

  private setPit(pit: StudioPit | null | undefined): void {
    this.remember();
    this.project.pit = pit;
    this.pitAnchor = undefined;
    this.addingPitPoint = false;
    if (this.selection?.type === 'pit-point' && !this.selectedPitPoint) this.selection = { type: 'pit' };
    this.update();
  }

  private movePitPoint(at: number, position: Vec3): PitControl[] {
    const base = pitControlBase(this.pitBase!, at);
    return this.pitPoints.map(point => point.at === at ?
      { ...point, x: position.x - base.x, y: position.y - base.y, z: position.z - base.z } : point);
  }

  private commitPitPoints(points: PitControl[], at: number): void {
    if (!this.pit) return;
    this.selection = { type: 'pit-point', at };
    this.setPit({ ...this.pit, points });
  }

  private dragPitPoint(drag: Drag, world: MapPoint, free: boolean): void {
    if (!this.track || !this.pitBase || !drag.pitPoint) return;
    const { at, position, handle } = drag.pitPoint;
    if (handle) {
      this.pitDraft = this.pitPoints.map(p => p.at === at ? {...p,tangent:handle.tangent(world)} : p);
      return;
    }
    const start = this.map.world(drag.origin.x, drag.origin.z);
    const target = { x: position.x + world.x - start.x, z: position.z + world.z - start.z, y: position.y };
    const edit = this.snapPosition(target, this.mapEdit(free), { type: 'pit-point', at });
    this.snapMarker = edit.marker;
    this.pitDraft = this.movePitPoint(at, edit.position);
  }

  private insertPitPoint(position: MapPoint, metresPerPixel: number): void {
    const { track, pitBase } = this;
    if (!track || !pitBase) return;
    const lane = track.getPitLocation(position.x, position.z);
    if (!lane || lane.distance > clamp(metresPerPixel * 13, 4, 14)) {
      this.setMessage('Click near the centre of the pit lane to insert a point.');
      return;
    }
    const distances = track.pitDistances;
    const i = distances.findIndex(distance => distance >= lane.s);
    if (i <= 0) return;
    const knot = i - 1 + (lane.s - distances[i-1]) / Math.max(1e-6, distances[i] - distances[i-1]);
    const at = knot / (distances.length - 1);
    if (this.pitPoints.some(point => Math.abs(distances[Math.round(point.at * (distances.length - 1))] - lane.s) < 3)) {
      this.setMessage('Place the point at least 3 m from the existing pit points.');
      return;
    }
    if (knot <= 0 || knot >= distances.length - 1) return;
    const point = pitControlOffset(this.pitPoints, at, true);
    this.commitPitPoints([...this.pitPoints, point].sort((a, b) => a.at - b.at), at);
  }

  private pickPitAnchor(point: Vec3, options: EditPosition): void {
    const { track, pit, pitAnchor } = this;
    const base = this.pitBase;
    if (!track || !pit || !pitAnchor || !base) return;
    const edit = this.placementEdit(point, options);
    const { trackS, trackOffset } = track.queryGround(edit.position.x, edit.position.z);
    const sample = track.getSampleAtS(trackS);
    if (Math.hypot(sample.pos.x - point.x, sample.pos.z - point.z) > clamp(options.metresPerPixel * 28, 8, 28)) {
      this.setMessage('Pick a point on the road.');
      return;
    }
    const at = pitAnchor === 'entry' ? 0 : 1;
    const position = pitJoin(track, pitAnchor, trackS, base[at ? base.length - 1 : 0], trackOffset);
    if (!position) return;
    this.moveJoinOrPoint(at, position);
  }

  private moveJoinOrPoint(at: number, position: Vec3) {
    const { track, pit } = this;
    if (!track || !pit) return;
    const pitAnchor = at === 0 ? 'entry' : 'exit';
    const station = track.queryGround(position.x,position.z).trackS;
    const distance = at === 0 ? track.totalLength - station : station;
    const activeDistance = pitAnchor === 'entry' ? track.totalLength - track.pitLane.entryS : track.pitLane.exitS;
    if ((at !== 0 && at !== 1) || pit.route !== 'parallel' || Math.abs(distance - activeDistance) < 12) {
      this.commitPitPoints(this.movePitPoint(at, position), at);
      return;
    }
    // Regenerate the taper for a long move on parallel pits, then keep the picked lateral position.
    const field = pitAnchor === 'entry' ? 'entryBefore' : 'exitAfter';
    const draft = { ...pit, [field]: distance, entryT: undefined, exitT: undefined };
    let path: PitPath | undefined;
    buildStudioTrack({ ...this.project, pit: { ...draft, points: undefined } }, value => { path = value; });
    if (!path) { this.setMessage('Leave room between pit entry and exit for the team boxes.'); return; }
    const anchor = pitControlBase(path, at);
    draft.points = this.pitPoints.map(p => p.at === at ? { ...p, x: position.x - anchor.x, y: position.y - anchor.y,
      z: position.z - anchor.z } : p);
    this.selection = { type: 'pit-point', at };
    this.setPit(draft);
  }

  private setParallelPitAnchor(field: 'entryBefore' | 'exitAfter', distance: number): void {
    const pit = this.pit;
    if (!pit) return;
    const at = field === 'entryBefore' ? 0 : 1;
    this.setPit({
      ...pit, [field]: distance,
      ...(field === 'entryBefore' ? { entryT: undefined } : { exitT: undefined }),
      points: pit.points?.map(point => point.at === at ? { at, x: 0, y: 0, z: 0 } : point),
    });
  }

  private propPlan(point: MapPoint, free: boolean) {
    const id = this.activeAsset, info = circuitAsset(id);
    const size = this.footprints.get(id);
    const last = [...this.project.props].reverse().find(p=>p.assetId===id);
    if (!info && !size) return;
    const height = last?.height ?? describeAsset(id,this.library.assets).height;
    const width = (size?.width ?? info!.width/info!.height)*height*(last?.scaleX ?? 1);
    const depth = (size?.depth ?? info!.depth/info!.height)*height*(last?.scaleZ ?? 1);
    if (!info && !isStand(id) && !['house','building'].includes(id) && this.row.count === 1) return;
    return planSceneryRow(this.track,point,width,depth,last?.yaw ?? 0,
      {...this.row,follow:this.row.follow && !free},this.scenerySites.buildings,isBoard(id));
  }

  private async addProp(position: MapPoint, free: boolean): Promise<void> {
    if (this.project.props.length >= MAX_PROPS) { this.setMessage(`A circuit can hold up to ${MAX_PROPS} props.`); return; }
    const id = studioId();
    const defaults = describeAsset(this.activeAsset, this.library.assets);
    const last = [...this.project.props].reverse().find(prop => prop.assetId === this.activeAsset);
    const prop: StudioProp = {
      id, assetId: this.activeAsset, x:position.x, z:position.z, lift: last?.lift ?? 0, height: last?.height ?? defaults.height,
      yaw: last?.yaw ?? 0, pitch: last?.pitch ?? 0, roll: last?.roll ?? 0, detail: last?.detail ?? 100,
      scaleX: last?.scaleX, scaleY: last?.scaleY, scaleZ: last?.scaleZ,
    };
    if (!this.footprints.has(prop.assetId)) {
      const project = this.project;
      this.busy = true;
      this.updateStatus();
      try {
        const asset = await this.models.get(prop.assetId, 100);
        if (this.closed || this.project !== project) return;
        this.footprints.set(prop.assetId, asset.footprint);
        this.refreshScenerySites();
      } catch (error) {
        if (!this.closed) this.setMessage(String((error as Error).message ?? error));
        return;
      } finally {
        this.busy = false;
        if (!this.closed) this.updateStatus();
      }
    }
    if (prop.assetId !== this.activeAsset) return;
    const plan = this.propPlan(position,free);
    const batch = plan ? plan.filter(entry=>!entry.blocked).map(entry=>({...prop,...entry.transform,id:studioId()})) : [prop];
    const accepted = batch.filter(p=>this.sceneryClear({type:'prop',id:p.id},p,p)).slice(0,MAX_PROPS-this.project.props.length);
    if (!accepted.length) {
      if (plan) this.setMessage(isBoard(prop.assetId) ? 'No clear space inside the rail. Try a shorter board or move along the track.' : 'No clear space. Increase setback or move along the track.');
      return;
    }
    this.remember();
    this.project.props.push(...accepted);
    this.selection = { type: 'prop', id:accepted[0].id };
    this.ghosts = undefined;
    this.update(false);
    if (plan && plan.length > 1) this.setMessage(`Placed ${accepted.length} of ${plan.length} · Undo removes this row.`);
  }
}

export async function openStudioEditor(root: HTMLElement, options: EditorOptions): Promise<() => void> {
  const { library, persisted } = await loadStudioLibrary();
  if (!root.isConnected) return () => {};
  const editor = new StudioEditor(root, library, options, persisted);
  return () => editor.dispose();
}
