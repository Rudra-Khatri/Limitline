import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  renderHelmetUvTexture,
  type DriverProfile,
  type HelmetFinishId,
} from './driverProfile';

export type StageSubject = 'helmet' | 'driver';
export type DriverCameraPreset = 'body' | 'face';

interface MorphMapEntry {
  shapeKey: string;
  mpfb2Target: string;
  file: string;
}

type MorphMap = Record<string, MorphMapEntry>;

const FINISH_PARAMS: Record<HelmetFinishId, { metalness: number; roughness: number; clearcoat: number; clearcoatRoughness: number }> = {
  gloss: { metalness: 0.08, roughness: 0.22, clearcoat: 1.0, clearcoatRoughness: 0.04 },
  metallic: { metalness: 0.44, roughness: 0.18, clearcoat: 1.0, clearcoatRoughness: 0.04 },
  matte: { metalness: 0.05, roughness: 0.72, clearcoat: 0.08, clearcoatRoughness: 0.45 },
  chrome: { metalness: 0.94, roughness: 0.10, clearcoat: 1.0, clearcoatRoughness: 0.02 },
};

function skinTintColor(tone01: number): THREE.Color {
  const fair = new THREE.Color(1.04, 1.0, 0.98);
  const deep = new THREE.Color(0.42, 0.29, 0.23);
  return fair.lerp(deep, THREE.MathUtils.clamp((tone01 - 0.15) / 0.85, 0, 1));
}

function softTint(hex: string, lift: number): THREE.Color {
  return new THREE.Color(hex).lerp(new THREE.Color(0xffffff), lift);
}

interface SuitMetrics {
  beltV: number;
  shV: number;
  kneeV: number;
  ankleV: number;
  pelvV: number;
}

interface DriverSockets {
  helmetCradle: { x: number; y: number; z: number };
  hairMeshes?: string[];
  suitMetrics?: SuitMetrics;
}

function renderSuitUvTexture(
  canvas: HTMLCanvasElement,
  profile: DriverProfile,
  metrics: SuitMetrics,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  // Convert normalized Blender bottom-up V (0=ankles, 1=collar) to Canvas top-down Y (flipY=false matches glTF flip)
  const vy = (v: number) => (1 - v) * h;
  const fillBand = (x0: number, x1: number, vLo: number, vHi: number, color: string) => {
    const yTop = vy(vHi);
    const yBot = vy(vLo);
    ctx.fillStyle = color;
    ctx.fillRect(x0 * w, yTop, (x1 - x0) * w, yBot - yTop);
  };

  // Base suit primary Nomex fill
  ctx.fillStyle = profile.suitPrimary;
  ctx.fillRect(0, 0, w, h);

  // Subtle horizontal quilted FIA 8856-2018 Nomex stitch lines & cushion highlight
  for (let y = 0; y < h; y += 26) {
    const grad = ctx.createLinearGradient(0, y, 0, y + 26);
    grad.addColorStop(0, 'rgba(0,0,0,0.22)');
    grad.addColorStop(0.18, 'rgba(255,255,255,0.06)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.02)');
    grad.addColorStop(1, 'rgba(0,0,0,0.16)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, y, w, 26);
  }

  const trim = '#14171f';
  const trimSoft = '#1b202b';
  const silver = '#e4e8ef';
  const accent = profile.suitAccent;

  // --- TORSO & LEGS: front [0.01..0.39], back [0.41..0.79] ---
  for (const side of [0, 1]) {
    const isFront = side === 0;
    const xStart = isFront ? 0.01 : 0.41;
    const xEnd = isFront ? 0.39 : 0.79;
    const xMid = (xStart + xEnd) * 0.5;
    const hw = (xEnd - xStart) * 0.5;

    // Carbon shoulder yoke
    fillBand(xStart, xEnd, metrics.shV + 0.004, 1.0, trim);

    // Works horizontal chest piping (front only)
    if (isFront) {
      fillBand(xMid - hw * 0.80, xMid + hw * 0.80, metrics.shV - 0.004, metrics.shV + 0.010, accent);
      fillBand(xMid - hw * 0.80, xMid + hw * 0.80, metrics.shV - 0.011, metrics.shV - 0.004, silver);
    }

    // Dark stretch ribcage gussets + crisp accent piping
    const gTop = metrics.shV - 0.012;
    const gBot = metrics.beltV + 0.018;
    for (const sgn of [-1, 1]) {
      const a0 = Math.min(xMid + sgn * hw * 0.62, xMid + sgn * hw);
      const a1 = Math.max(xMid + sgn * hw * 0.62, xMid + sgn * hw);
      fillBand(a0, a1, gBot, gTop, trimSoft);

      const p0 = Math.min(xMid + sgn * hw * 0.56, xMid + sgn * hw * 0.62);
      const p1 = Math.max(xMid + sgn * hw * 0.56, xMid + sgn * hw * 0.62);
      fillBand(p0, p1, gBot, gTop, accent);

      const s0 = Math.min(xMid + sgn * hw * 0.532, xMid + sgn * hw * 0.56);
      const s1 = Math.max(xMid + sgn * hw * 0.532, xMid + sgn * hw * 0.56);
      fillBand(s0, s1, gBot, gTop, silver);

      // Continuous outer leg racing stripe (thigh -> ankle cuff)
      const l0 = Math.min(xMid + sgn * hw * 0.74, xMid + sgn * hw * 0.81);
      const l1 = Math.max(xMid + sgn * hw * 0.74, xMid + sgn * hw * 0.81);
      fillBand(l0, l1, metrics.ankleV + 0.055, metrics.pelvV + 0.03, accent);

      const ls0 = Math.min(xMid + sgn * hw * 0.71, xMid + sgn * hw * 0.74);
      const ls1 = Math.max(xMid + sgn * hw * 0.71, xMid + sgn * hw * 0.74);
      fillBand(ls0, ls1, metrics.ankleV + 0.055, metrics.pelvV + 0.03, silver);
    }

    // Continuous front FIA heavy-duty zipper placket (collar -> crotch)
    if (isFront) {
      fillBand(xMid - hw * 0.042, xMid + hw * 0.042, metrics.pelvV, 0.99, trim);
      fillBand(xMid - hw * 0.011, xMid + hw * 0.011, metrics.pelvV, 0.99, '#a9b1be');
      // Subtle metallic race number & team badge on left chest
      ctx.fillStyle = silver;
      ctx.font = `900 italic ${Math.round(h * 0.026)}px "Noto Sans Display Condensed", system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`#${profile.number}`, (xMid + hw * 0.28) * w, vy(metrics.shV - 0.068));
      ctx.fillStyle = accent;
      ctx.fillRect((xMid - hw * 0.37) * w, vy(metrics.shV - 0.060), hw * 0.22 * w, h * 0.008);
      ctx.fillStyle = silver;
      ctx.font = `800 ${Math.round(h * 0.014)}px "Inter", system-ui, sans-serif`;
      ctx.fillText((profile.code || 'DRV').toUpperCase(), (xMid - hw * 0.26) * w, vy(metrics.shV - 0.078));
    }

    // Articulated carbon knee flex pads (front only)
    if (isFront) {
      fillBand(xMid - hw * 0.60, xMid - hw * 0.16, metrics.kneeV - 0.028, metrics.kneeV + 0.034, trimSoft);
      fillBand(xMid + hw * 0.16, xMid + hw * 0.60, metrics.kneeV - 0.028, metrics.kneeV + 0.034, trimSoft);
    }

    // Ribbed ankle cuff into racing boots
    fillBand(xStart, xEnd, 0, metrics.ankleV + 0.055, trim);
    // Waist shadow band tucked under Velcro belt
    fillBand(xStart, xEnd, metrics.beltV - 0.024, metrics.beltV + 0.020, trim);
  }

  // --- SLEEVES ISLAND [0.80..1.00]: v=1 shoulder, v=0 wrist cuff ---
  fillBand(0.80, 1.0, 0, 0.11, trim);
  fillBand(0.80, 1.0, 0.11, 0.135, accent);
  fillBand(0.80, 1.0, 0.135, 0.148, silver);
  fillBand(0.80, 1.0, 0.84, 1.0, trim);
  fillBand(0.888, 0.912, 0.28, 0.84, accent);
}

export class DriverStage3D {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly envTex: THREE.Texture;
  private readonly loader = new GLTFLoader();
  private readonly subjectRoot = new THREE.Group();
  private readonly uvCanvas = document.createElement('canvas');
  private readonly uvTexture: THREE.CanvasTexture;
  private readonly suitCanvas = document.createElement('canvas');
  private readonly suitTexture: THREE.CanvasTexture;
  private readonly helmetPlinth: THREE.Group;
  private readonly driverPlinth: THREE.Group;

  private helmetGroup: THREE.Group | null = null;
  private helmetShellMat: THREE.MeshPhysicalMaterial | null = null;
  private helmetLoaded = false;

  private driverGroup: THREE.Group | null = null;
  private driverHelmetPivot: THREE.Group | null = null;
  private driverHelmetMat: THREE.MeshPhysicalMaterial | null = null;
  private driverHairMeshes = new Map<string, THREE.Object3D>();
  private driverMorphMeshes: THREE.Mesh[] = [];
  private driverSkinMats: THREE.MeshStandardMaterial[] = [];
  private driverHairMats: THREE.MeshStandardMaterial[] = [];
  private driverEyeMats: THREE.MeshStandardMaterial[] = [];
  private driverSuitPrimaryMats: THREE.MeshStandardMaterial[] = [];
  private driverSuitAccentMats: THREE.MeshStandardMaterial[] = [];
  private driverLoaded = false;
  private driverTopY = 1.72;
  private driverPreset: DriverCameraPreset = 'body';
  private morphMap: MorphMap = {};
  private driverSockets: DriverSockets | null = null;
  private mixer: THREE.AnimationMixer | null = null;

  private subject: StageSubject;
  private profile: DriverProfile;
  private raf = 0;
  private disposed = false;
  private autoRotate = true;
  private readonly onStatus?: (status: { loading: boolean; error?: string; label?: string }) => void;

  constructor(
    private readonly container: HTMLElement,
    initialProfile: DriverProfile,
    initialSubject: StageSubject,
    onStatus?: (status: { loading: boolean; error?: string; label?: string }) => void,
  ) {
    this.profile = initialProfile;
    this.subject = initialSubject;
    this.onStatus = onStatus;

    this.uvCanvas.width = 1024;
    this.uvCanvas.height = 512;
    this.uvTexture = new THREE.CanvasTexture(this.uvCanvas);
    this.uvTexture.colorSpace = THREE.SRGBColorSpace;
    this.uvTexture.flipY = false;
    this.uvTexture.anisotropy = 4;

    this.suitCanvas.width = 1024;
    this.suitCanvas.height = 1024;
    this.suitTexture = new THREE.CanvasTexture(this.suitCanvas);
    this.suitTexture.colorSpace = THREE.SRGBColorSpace;
    this.suitTexture.flipY = false;
    this.suitTexture.anisotropy = 4;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;border-radius:8px;';
    container.replaceChildren(this.renderer.domElement);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.85;

    this.camera = new THREE.PerspectiveCamera(34, 4 / 3, 0.04, 30);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.maxPolarAngle = Math.PI * 0.505;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 1.1;
    this.controls.addEventListener('start', () => {
      this.autoRotate = false;
      this.controls.autoRotate = false;
    });

    // Clean 3-point motorsport showroom studio lighting
    const key = new THREE.DirectionalLight(0xfff7ed, 2.75);
    key.position.set(-2.2, 3.2, 2.6);
    key.castShadow = true;
    key.shadow.mapSize.set(512, 512);
    key.shadow.radius = 3;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xc2dbff, 1.15);
    fill.position.set(2.4, 1.8, 1.4);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 1.85);
    rim.position.set(0.6, 2.6, -2.6);
    this.scene.add(rim);

    // Compact carbon helmet display pedestal
    this.helmetPlinth = new THREE.Group();
    const hDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.21, 0.018, 48),
      new THREE.MeshStandardMaterial({ color: 0x101319, roughness: 0.34, metalness: 0.45 }),
    );
    hDisc.position.y = -0.009;
    hDisc.receiveShadow = true;
    const hRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.181, 0.0025, 10, 48),
      new THREE.MeshStandardMaterial({ color: 0xe02830, roughness: 0.3, metalness: 0.6 }),
    );
    hRing.rotation.x = Math.PI / 2;
    hRing.position.y = 0.001;
    this.helmetPlinth.add(hDisc, hRing);
    this.scene.add(this.helmetPlinth);

    // Full-body showroom turntable platform (driver stands head-to-boots on floor!)
    this.driverPlinth = new THREE.Group();
    const dDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.62, 0.68, 0.036, 56),
      new THREE.MeshStandardMaterial({ color: 0x0f1218, roughness: 0.38, metalness: 0.42 }),
    );
    dDisc.position.y = -0.018;
    dDisc.receiveShadow = true;
    const dRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.622, 0.006, 12, 56),
      new THREE.MeshStandardMaterial({ color: 0xe02830, roughness: 0.3, metalness: 0.65 }),
    );
    dRing.rotation.x = Math.PI / 2;
    dRing.position.y = 0.001;
    this.driverPlinth.add(dDisc, dRing);
    this.scene.add(this.driverPlinth);

    this.scene.add(this.subjectRoot);
    this.resize();
    this.helmetPlinth.visible = initialSubject === 'helmet';
    this.driverPlinth.visible = initialSubject === 'driver';
    this.frameCamera();
    if (initialSubject === 'helmet') void this.loadHelmet();
    if (initialSubject === 'driver') void this.loadDriver();
    this.applyProfile(this.profile);
    this.loop();
  }

  public resize(): void {
    if (this.disposed) return;
    const w = Math.max(120, this.container.clientWidth || 340);
    const h = Math.max(120, this.container.clientHeight || 360);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  public setSubject(subject: StageSubject): void {
    const changed = this.subject !== subject;
    this.subject = subject;
    this.helmetPlinth.visible = subject === 'helmet';
    this.driverPlinth.visible = subject === 'driver';
    if (this.helmetGroup) this.helmetGroup.visible = subject === 'helmet';
    if (this.driverGroup) this.driverGroup.visible = subject === 'driver';
    if (this.driverHelmetPivot) this.driverHelmetPivot.visible = subject === 'driver';
    if (changed || !this.controls.enableDamping) this.frameCamera();
    if (subject === 'helmet' && !this.helmetLoaded) void this.loadHelmet();
    if (subject === 'driver' && !this.driverLoaded) void this.loadDriver();
    this.applyProfile(this.profile);
  }

  public setDriverCameraPreset(preset: DriverCameraPreset): void {
    const changed = this.driverPreset !== preset;
    this.driverPreset = preset;
    if (changed && this.subject === 'driver') this.frameCamera();
  }

  public applyProfile(profile: DriverProfile): void {
    this.profile = profile;
    this.applyHelmetAppearance();
    this.applyDriverAppearance();
  }

  private frameCamera(): void {
    if (this.subject === 'helmet') {
      this.controls.target.set(0, 0.135, 0);
      this.camera.position.set(-0.32, 0.19, 0.49);
      this.controls.minDistance = 0.28;
      this.controls.maxDistance = 1.25;
      this.controls.autoRotate = this.autoRotate;
    } else if (this.driverPreset === 'face') {
      const headY = this.driverTopY * 0.895;
      this.controls.target.set(0, headY, 0.01);
      this.camera.position.set(-0.18, headY + 0.04, 0.56);
      this.controls.minDistance = 0.28;
      this.controls.maxDistance = 3.2;
      this.controls.autoRotate = false;
    } else {
      const midY = this.driverTopY * 0.50;
      this.controls.target.set(0.06, midY, 0);
      this.camera.position.set(-0.88, midY + 0.18, 2.75);
      this.controls.minDistance = 0.4;
      this.controls.maxDistance = 4.5;
      this.controls.autoRotate = this.autoRotate;
    }
    this.controls.update();
  }

  private buildHelmetShellMat(): THREE.MeshPhysicalMaterial {
    return new THREE.MeshPhysicalMaterial({
      map: this.uvTexture,
      roughness: 0.2,
      metalness: 0.35,
      clearcoat: 1.0,
      clearcoatRoughness: 0.035,
    });
  }

  private async loadHelmet(): Promise<void> {
    this.helmetLoaded = true;
    this.onStatus?.({ loading: true, label: 'Loading CC0 GT3 helmet…' });
    const base = `${import.meta.env.BASE_URL}assets/characters/`;
    try {
      const gltf = await this.loader.loadAsync(`${base}helmet.glb`);
      if (this.disposed) return;
      const root = gltf.scene;
      root.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        const hasUv1 = Boolean(obj.geometry.getAttribute('uv1'));
        this.uvTexture.channel = hasUv1 ? 1 : 0;
        const mat = this.buildHelmetShellMat();
        obj.material = mat;
        this.helmetShellMat = mat;
      });
      this.helmetGroup = root;
      root.visible = this.subject === 'helmet';
      this.subjectRoot.add(root);
      this.applyHelmetAppearance();
      this.onStatus?.({ loading: false, label: 'Drag to orbit 360° · CC0 sculpted base helmet' });
    } catch (err) {
      this.helmetLoaded = false;
      this.onStatus?.({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  private async loadDriver(): Promise<void> {
    this.driverLoaded = true;
    this.onStatus?.({ loading: true, label: 'Loading full-body CC0 driver…' });
    const base = `${import.meta.env.BASE_URL}assets/characters/`;
    try {
      const [gltf, morphRes, sockRes, helmetGltf] = await Promise.all([
        this.loader.loadAsync(`${base}driver_full.glb`),
        fetch(`${base}morph_map.json`).then(r => (r.ok ? r.json() : {})).catch(() => ({})),
        fetch(`${base}driver_sockets.json`).then(r => (r.ok ? r.json() : null)).catch(() => null),
        this.loader.loadAsync(`${base}helmet.glb`).catch(() => null),
      ]);
      if (this.disposed) return;
      this.morphMap = morphRes as MorphMap;
      this.driverSockets = sockRes as DriverSockets | null;

      const root = gltf.scene;
      this.driverHairMeshes.clear();
      this.driverMorphMeshes = [];
      this.driverSkinMats = [];
      this.driverHairMats = [];
      this.driverEyeMats = [];
      this.driverSuitPrimaryMats = [];
      this.driverSuitAccentMats = [];

      // Evaluate Hero_Helmet_Hold frame 0 cleanly so posed bounds & arm cradle match Blender Cycles 1:1
      if (gltf.animations && gltf.animations.length > 0) {
        this.mixer = new THREE.AnimationMixer(root);
        const clip = gltf.animations.find(a => a.name.toLowerCase().includes('hero')) ?? gltf.animations[0];
        const action = this.mixer.clipAction(clip);
        action.play();
        this.mixer.setTime(0);
        root.updateMatrixWorld(true);
      }

      root.traverse(obj => {
        if (obj.name.startsWith('Hair_')) {
          this.driverHairMeshes.set(obj.name, obj);
        }
        if (!(obj instanceof THREE.Mesh)) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (obj.morphTargetDictionary && obj.morphTargetInfluences) {
          this.driverMorphMeshes.push(obj);
        }
        const nm = obj.name.toLowerCase();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!(m instanceof THREE.MeshStandardMaterial)) continue;
          const mname = (m.name || '').toLowerCase();
          if (mname.includes('suit_accent')) {
            this.driverSuitAccentMats.push(m);
          } else if (mname.includes('racesuit') || mname === 'mat_driver_racesuit') {
            m.map = this.suitTexture;
            m.color.setHex(0xffffff);
            m.roughness = 0.72;
            m.metalness = 0.05;
            m.needsUpdate = true;
            this.driverSuitPrimaryMats.push(m);
          } else if (mname.includes('suit_trim') || mname.includes('suit_steel') || mname.includes('glove') || nm.includes('boot')) {
            // Keep matte carbon trim, steel buckle, gloves, and racing boots rich dark/metallic
          } else if (nm.startsWith('hair_') || nm.includes('brow') || nm.includes('lash')) {
            m.alphaTest = 0.28;
            m.side = THREE.DoubleSide;
            m.transparent = false;
            this.driverHairMats.push(m);
          } else if (nm.includes('eye') || nm.includes('low-poly')) {
            this.driverEyeMats.push(m);
          } else if (nm.includes('body') || nm.includes('base')) {
            this.driverSkinMats.push(m);
          }
        }
      });

      // Compute grounded vertical extent from visible pose (ignore hidden alternate hairstyles)
      const activeHair = `Hair_${this.profile.faceMorphs.hairStyle}`;
      for (const [name, hairObj] of this.driverHairMeshes) {
        hairObj.visible = name === activeHair;
      }
      const box = new THREE.Box3().setFromObject(root);
      if (Number.isFinite(box.min.y)) {
        root.position.y -= box.min.y;
        this.driverTopY = Math.max(1.5, box.max.y - box.min.y);
      }
      this.driverGroup = root;
      root.visible = this.subject === 'driver';
      this.subjectRoot.add(root);

      // Mount the live-painted CC0 helmet snugly in the driver's left forearm cradle!
      if (helmetGltf) {
        const pivot = new THREE.Group();
        const sock = this.driverSockets?.helmetCradle ?? { x: 0.26, y: 1.04, z: 0.14 };
        pivot.position.set(sock.x, sock.y, sock.z);
        const hScene = helmetGltf.scene;
        hScene.position.set(0, -0.1375, 0);
        // Natural tucked angle: visor facing outward-forward toward viewer
        hScene.rotation.set(0.04, -0.35, -0.06);
        hScene.traverse(obj => {
          if (!(obj instanceof THREE.Mesh)) return;
          obj.castShadow = true;
          obj.receiveShadow = true;
          const hasUv1 = Boolean(obj.geometry.getAttribute('uv1'));
          this.uvTexture.channel = hasUv1 ? 1 : 0;
          const mat = this.buildHelmetShellMat();
          obj.material = mat;
          this.driverHelmetMat = mat;
        });
        pivot.add(hScene);
        pivot.visible = this.subject === 'driver';
        this.driverHelmetPivot = pivot;
        this.subjectRoot.add(pivot);
      }

      this.frameCamera();
      this.applyHelmetAppearance();
      this.applyDriverAppearance();
      this.onStatus?.({ loading: false, label: 'Drag to orbit 360° · CC0 full-body driver' });
    } catch (err) {
      this.driverLoaded = false;
      this.onStatus?.({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  private applyHelmetAppearance(): void {
    const h = this.profile.helmet;
    if (!this.helmetShellMat && !this.driverHelmetMat) return;
    renderHelmetUvTexture(this.uvCanvas, h, this.profile);
    this.uvTexture.needsUpdate = true;
    const fin = FINISH_PARAMS[h.finish];
    for (const mat of [this.helmetShellMat, this.driverHelmetMat]) {
      if (!mat) continue;
      mat.metalness = fin.metalness;
      mat.roughness = fin.roughness;
      mat.clearcoat = fin.clearcoat;
      mat.clearcoatRoughness = fin.clearcoatRoughness;
      mat.needsUpdate = true;
    }
  }

  private applyDriverAppearance(): void {
    const fm = this.profile.faceMorphs;
    const skin = skinTintColor(fm.skinTone);
    for (const mat of this.driverSkinMats) mat.color.copy(skin);

    const hair = softTint(fm.hairColor, 0.36);
    for (const mat of this.driverHairMats) mat.color.copy(hair);

    // Swap real 3D CC0 hairstyles instantly (0ms visibility toggle!)
    if (this.driverHairMeshes.size > 0) {
      const targetName = `Hair_${fm.hairStyle}`;
      const matched = this.driverHairMeshes.has(targetName);
      for (const [name, obj] of this.driverHairMeshes) {
        obj.visible = matched ? name === targetName : name === 'Hair_short-crop';
      }
    }

    const eyes = softTint(fm.eyeColor, 0.68);
    for (const mat of this.driverEyeMats) mat.color.copy(eyes);

    // Live 2-tone FIA Nomex racing suit canvas (exact colors, quilting, zipper, piping, #number & code!)
    if (this.driverSuitPrimaryMats.length > 0) {
      const metrics: SuitMetrics = this.driverSockets?.suitMetrics ?? {
        beltV: 0.56,
        shV: 0.85,
        kneeV: 0.28,
        ankleV: 0.08,
        pelvV: 0.49,
      };
      renderSuitUvTexture(this.suitCanvas, this.profile, metrics);
      this.suitTexture.needsUpdate = true;
      for (const mat of this.driverSuitPrimaryMats) {
        mat.color.setHex(0xffffff);
      }
    }
    const suitAccent = new THREE.Color(this.profile.suitAccent);
    for (const mat of this.driverSuitAccentMats) mat.color.copy(suitAccent);

    for (const mesh of this.driverMorphMeshes) {
      const dict = mesh.morphTargetDictionary;
      const inf = mesh.morphTargetInfluences;
      if (!dict || !inf) continue;
      for (const [sliderKey, entry] of Object.entries(this.morphMap)) {
        const idx = dict[entry.shapeKey] ?? dict[entry.mpfb2Target];
        if (idx === undefined) continue;
        const raw = fm[sliderKey as keyof DriverProfile['faceMorphs']];
        if (typeof raw === 'number') {
          inf[idx] = THREE.MathUtils.clamp((raw + 1) * 0.5, 0, 1);
        }
      }
    }
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.mixer) this.mixer.stopAllAction();
    this.controls.dispose();
    this.uvTexture.dispose();
    this.suitTexture.dispose();
    this.envTex.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
