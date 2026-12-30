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
  private readonly helmetPlinth: THREE.Group;
  private readonly driverPlinth: THREE.Group;

  private helmetGroup: THREE.Group | null = null;
  private helmetShellMat: THREE.MeshPhysicalMaterial | null = null;
  private helmetLoaded = false;

  private driverGroup: THREE.Group | null = null;
  private driverMorphMeshes: THREE.Mesh[] = [];
  private driverSkinMats: THREE.MeshStandardMaterial[] = [];
  private driverHairMats: THREE.MeshStandardMaterial[] = [];
  private driverEyeMats: THREE.MeshStandardMaterial[] = [];
  private driverSuitMats: THREE.MeshStandardMaterial[] = [];
  private driverLoaded = false;
  private driverTopY = 1.78;
  private driverPreset: DriverCameraPreset = 'body';
  private morphMap: MorphMap = {};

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
    this.setSubject(initialSubject);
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
    this.subject = subject;
    this.helmetPlinth.visible = subject === 'helmet';
    this.driverPlinth.visible = subject === 'driver';
    if (this.helmetGroup) this.helmetGroup.visible = subject === 'helmet';
    if (this.driverGroup) this.driverGroup.visible = subject === 'driver';
    this.frameCamera();
    if (subject === 'helmet' && !this.helmetLoaded) void this.loadHelmet();
    if (subject === 'driver' && !this.driverLoaded) void this.loadDriver();
    this.applyProfile(this.profile);
  }

  public setDriverCameraPreset(preset: DriverCameraPreset): void {
    this.driverPreset = preset;
    if (this.subject === 'driver') this.frameCamera();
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
      const midY = this.driverTopY * 0.49;
      this.controls.target.set(0, midY, 0);
      this.camera.position.set(-0.92, midY + 0.22, 2.75);
      this.controls.minDistance = 0.4;
      this.controls.maxDistance = 4.5;
      this.controls.autoRotate = this.autoRotate;
    }
    this.controls.update();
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
        const geo = obj.geometry;
        // Prefer LiveryUV (TEXCOORD_1) generated in render_and_normalize_helmet.py for seamless front-aligned wraps
        const hasUv1 = Boolean(geo.getAttribute('uv1'));
        this.uvTexture.channel = hasUv1 ? 1 : 0;
        const mat = new THREE.MeshPhysicalMaterial({
          map: this.uvTexture,
          roughness: 0.2,
          metalness: 0.35,
          clearcoat: 1.0,
          clearcoatRoughness: 0.035,
        });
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
      const [gltf, morphRes] = await Promise.all([
        this.loader.loadAsync(`${base}driver_full.glb`),
        fetch(`${base}morph_map.json`).then(r => (r.ok ? r.json() : {})).catch(() => ({})),
      ]);
      if (this.disposed) return;
      this.morphMap = morphRes as MorphMap;

      const root = gltf.scene;
      this.driverMorphMeshes = [];
      this.driverSkinMats = [];
      this.driverHairMats = [];
      this.driverEyeMats = [];
      this.driverSuitMats = [];

      root.traverse(obj => {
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
          if (nm.includes('suit') || nm.includes('clothes') || nm.includes('casualsuit')) {
            this.driverSuitMats.push(m);
          } else if (nm.includes('hair') || nm.includes('brow') || nm.includes('lash')) {
            this.driverHairMats.push(m);
          } else if (nm.includes('eye') || nm.includes('low-poly')) {
            this.driverEyeMats.push(m);
          } else if (nm.includes('body') || nm.includes('base')) {
            this.driverSkinMats.push(m);
          }
        }
      });

      const box = new THREE.Box3().setFromObject(root);
      if (Number.isFinite(box.min.y)) {
        root.position.y -= box.min.y;
        this.driverTopY = Math.max(1.5, box.max.y - box.min.y);
      }
      this.driverGroup = root;
      root.visible = this.subject === 'driver';
      this.subjectRoot.add(root);
      this.frameCamera();
      this.applyDriverAppearance();
      this.onStatus?.({ loading: false, label: 'Drag to orbit 360° · CC0 full-body driver' });
    } catch (err) {
      this.driverLoaded = false;
      this.onStatus?.({ loading: false, error: err instanceof Error ? err.message : String(err) });
    }
  }

  private applyHelmetAppearance(): void {
    const h = this.profile.helmet;
    if (!this.helmetShellMat) return;
    renderHelmetUvTexture(this.uvCanvas, h, this.profile);
    this.uvTexture.needsUpdate = true;
    const fin = FINISH_PARAMS[h.finish];
    this.helmetShellMat.metalness = fin.metalness;
    this.helmetShellMat.roughness = fin.roughness;
    this.helmetShellMat.clearcoat = fin.clearcoat;
    this.helmetShellMat.clearcoatRoughness = fin.clearcoatRoughness;
    this.helmetShellMat.needsUpdate = true;
  }

  private applyDriverAppearance(): void {
    const fm = this.profile.faceMorphs;
    const skin = skinTintColor(fm.skinTone);
    for (const mat of this.driverSkinMats) mat.color.copy(skin);

    const hair = softTint(fm.hairColor, 0.42);
    for (const mat of this.driverHairMats) mat.color.copy(hair);

    const eyes = softTint(fm.eyeColor, 0.68);
    for (const mat of this.driverEyeMats) mat.color.copy(eyes);

    // Live suit tinting using the driver's custom suitPrimary swatch
    const suit = new THREE.Color(this.profile.suitPrimary);
    for (const mat of this.driverSuitMats) mat.color.copy(suit);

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
    this.controls.dispose();
    this.uvTexture.dispose();
    this.envTex.dispose();
    this.pmrem.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
