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

interface MorphMapEntry {
  shapeKey: string;
  mpfb2Target: string;
  file: string;
}

type MorphMap = Record<string, MorphMapEntry>;

const FINISH_PARAMS: Record<HelmetFinishId, { metalness: number; roughness: number; clearcoat: number; clearcoatRoughness: number }> = {
  gloss: { metalness: 0.08, roughness: 0.22, clearcoat: 1.0, clearcoatRoughness: 0.04 },
  metallic: { metalness: 0.42, roughness: 0.20, clearcoat: 1.0, clearcoatRoughness: 0.05 },
  matte: { metalness: 0.06, roughness: 0.72, clearcoat: 0.08, clearcoatRoughness: 0.45 },
  chrome: { metalness: 0.94, roughness: 0.12, clearcoat: 1.0, clearcoatRoughness: 0.03 },
};

function skinTintColor(tone01: number): THREE.Color {
  // Subtle multiplicative tint shifting base CC0 MakeHuman skin texture cleanly without crushing pores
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

  private helmetGroup: THREE.Group | null = null;
  private helmetShellMat: THREE.MeshPhysicalMaterial | null = null;
  private helmetVisorMat: THREE.MeshPhysicalMaterial | null = null;
  private driverGroup: THREE.Group | null = null;
  private bustCollar: THREE.Group;
  private helmetPlinth: THREE.Mesh;
  private driverMorphMeshes: THREE.Mesh[] = [];
  private driverSkinMats: THREE.MeshStandardMaterial[] = [];
  private driverHairMats: THREE.MeshStandardMaterial[] = [];
  private driverEyeMats: THREE.MeshStandardMaterial[] = [];
  private morphMap: MorphMap = {};

  private subject: StageSubject = 'helmet';
  private profile: DriverProfile;
  private raf = 0;
  private disposed = false;
  private autoRotate = true;
  private lastLoadError = '';
  private readonly onStatus?: (status: { loading: boolean; error?: string; morphCount?: number }) => void;

  constructor(
    private readonly container: HTMLElement,
    initialProfile: DriverProfile,
    initialSubject: StageSubject = 'helmet',
    onStatus?: (status: { loading: boolean; error?: string; morphCount?: number }) => void,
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
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;border-radius:8px;';
    container.replaceChildren(this.renderer.domElement);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTex = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.85;

    this.camera = new THREE.PerspectiveCamera(34, 4 / 3, 0.04, 20);
    this.camera.position.set(-0.34, 0.22, 0.52);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 0.28;
    this.controls.maxDistance = 1.45;
    this.controls.maxPolarAngle = Math.PI * 0.52;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 1.2;
    this.controls.addEventListener('start', () => { this.autoRotate = false; this.controls.autoRotate = false; });

    // Motorsport softbox 3-point rig
    const key = new THREE.DirectionalLight(0xfff7ed, 2.8);
    key.position.set(-1.8, 2.2, 1.9);
    key.castShadow = true;
    key.shadow.mapSize.set(512, 512);
    key.shadow.radius = 3;
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xbfdbfe, 1.05);
    fill.position.set(2.0, 1.0, 0.8);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 1.8);
    rim.position.set(0.4, 1.8, -2.0);
    this.scene.add(rim);

    // Glossy carbon studio helmet plinth
    this.helmetPlinth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.22, 0.018, 48),
      new THREE.MeshStandardMaterial({ color: 0x101319, roughness: 0.34, metalness: 0.45 }),
    );
    this.helmetPlinth.position.y = -0.009;
    this.helmetPlinth.receiveShadow = true;
    this.scene.add(this.helmetPlinth);

    // Sculpted dark obsidian + crimson rim studio collar plinth for museum-grade Driver Bust framing
    this.bustCollar = new THREE.Group();
    const collarBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.145, 0.095, 48),
      new THREE.MeshStandardMaterial({ color: 0x11151d, roughness: 0.48, metalness: 0.32 }),
    );
    collarBody.position.y = 0.042;
    collarBody.receiveShadow = true;
    const collarTrim = new THREE.Mesh(
      new THREE.TorusGeometry(0.089, 0.0035, 12, 48),
      new THREE.MeshStandardMaterial({ color: 0xe02830, roughness: 0.28, metalness: 0.65 }),
    );
    collarTrim.rotation.x = Math.PI / 2;
    collarTrim.position.y = 0.089;
    const baseDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.165, 0.185, 0.016, 48),
      new THREE.MeshStandardMaterial({ color: 0x0b0e14, roughness: 0.32, metalness: 0.5 }),
    );
    baseDisc.position.y = -0.008;
    baseDisc.receiveShadow = true;
    this.bustCollar.add(collarBody, collarTrim, baseDisc);
    this.bustCollar.visible = false;
    this.scene.add(this.bustCollar);

    this.scene.add(this.subjectRoot);
    this.resize();
    void this.loadAssets();
    this.loop();
  }

  public resize(): void {
    if (this.disposed) return;
    const w = Math.max(120, this.container.clientWidth || 320);
    const h = Math.max(120, this.container.clientHeight || 240);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  public setSubject(subject: StageSubject): void {
    this.subject = subject;
    if (this.helmetGroup) this.helmetGroup.visible = subject === 'helmet';
    if (this.driverGroup) this.driverGroup.visible = subject === 'driver';
    this.helmetPlinth.visible = subject === 'helmet';
    this.bustCollar.visible = subject === 'driver';
    this.frameSubject();
    this.applyProfile(this.profile);
  }

  public setAutoRotate(enabled: boolean): void {
    this.autoRotate = enabled;
    this.controls.autoRotate = enabled;
  }

  public applyProfile(profile: DriverProfile): void {
    this.profile = profile;
    this.applyHelmetAppearance();
    this.applyDriverAppearance();
  }

  private frameSubject(): void {
    if (this.subject === 'helmet') {
      this.controls.target.set(0, 0.132, 0);
      this.camera.position.set(-0.33, 0.21, 0.51);
      this.controls.minDistance = 0.28;
      this.controls.maxDistance = 1.25;
    } else {
      this.controls.target.set(0, 0.215, 0.02);
      this.camera.position.set(-0.16, 0.24, 0.56);
      this.controls.minDistance = 0.26;
      this.controls.maxDistance = 1.15;
    }
    this.controls.update();
  }

  private async loadAssets(): Promise<void> {
    this.onStatus?.({ loading: true });
    const base = `${import.meta.env.BASE_URL}assets/characters/`;
    try {
      const [helmetGltf, driverGltf, morphRes] = await Promise.all([
        this.loader.loadAsync(`${base}helmet.glb`),
        this.loader.loadAsync(`${base}driver_head.glb`),
        fetch(`${base}morph_map.json`).then(r => (r.ok ? r.json() : {})).catch(() => ({})),
      ]);
      if (this.disposed) return;

      this.morphMap = morphRes as MorphMap;

      // Prepare Helmet GLB with swappable live CanvasTexture + clearcoat visor
      const hRoot = helmetGltf.scene;
      hRoot.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (obj.name.includes('Helmet_Shell')) {
          const mat = new THREE.MeshPhysicalMaterial({
            map: this.uvTexture,
            roughness: 0.2,
            metalness: 0.35,
            clearcoat: 1.0,
            clearcoatRoughness: 0.04,
          });
          obj.material = mat;
          this.helmetShellMat = mat;
        } else if (obj.name.includes('Helmet_Visor') && !obj.name.includes('Strip') && !obj.name.includes('Latch')) {
          const mat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(this.profile.helmet.visorTint),
            metalness: 0.9,
            roughness: 0.05,
            clearcoat: 1.0,
            clearcoatRoughness: 0.02,
          });
          obj.material = mat;
          this.helmetVisorMat = mat;
        }
      });
      this.helmetGroup = hRoot;
      this.subjectRoot.add(hRoot);

      // Prepare CC0 MPFB2 Driver Head GLB with real Shape Keys
      const dRoot = driverGltf.scene;
      this.driverMorphMeshes = [];
      this.driverSkinMats = [];
      this.driverHairMats = [];
      this.driverEyeMats = [];
      let morphCount = 0;

      dRoot.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (obj.morphTargetDictionary && obj.morphTargetInfluences) {
          this.driverMorphMeshes.push(obj);
          morphCount = Math.max(morphCount, Object.keys(obj.morphTargetDictionary).length);
        }
        const nm = obj.name.toLowerCase();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!(m instanceof THREE.MeshStandardMaterial)) continue;
          if (nm.includes('hair') || nm.includes('brow') || nm.includes('lash')) {
            this.driverHairMats.push(m);
          } else if (nm.includes('eye')) {
            this.driverEyeMats.push(m);
          } else if (nm.includes('bust') || nm.includes('body')) {
            this.driverSkinMats.push(m);
          }
        }
      });
      this.driverGroup = dRoot;
      this.subjectRoot.add(dRoot);

      this.setSubject(this.subject);
      this.onStatus?.({ loading: false, morphCount });
    } catch (err) {
      this.lastLoadError = err instanceof Error ? err.message : String(err);
      this.onStatus?.({ loading: false, error: this.lastLoadError });
    }
  }

  private applyHelmetAppearance(): void {
    const h = this.profile.helmet;
    if (this.helmetShellMat) {
      renderHelmetUvTexture(this.uvCanvas, h, this.profile);
      this.uvTexture.needsUpdate = true;
      const fin = FINISH_PARAMS[h.finish];
      this.helmetShellMat.metalness = fin.metalness;
      this.helmetShellMat.roughness = fin.roughness;
      this.helmetShellMat.clearcoat = fin.clearcoat;
      this.helmetShellMat.clearcoatRoughness = fin.clearcoatRoughness;
      this.helmetShellMat.needsUpdate = true;
    }
    if (this.helmetVisorMat) {
      this.helmetVisorMat.color.set(h.visorTint);
      this.helmetVisorMat.needsUpdate = true;
    }
  }

  private applyDriverAppearance(): void {
    const fm = this.profile.faceMorphs;
    const tint = skinTintColor(fm.skinTone);
    for (const mat of this.driverSkinMats) {
      mat.color.copy(tint);
    }
    const hairTint = softTint(fm.hairColor, 0.42);
    for (const mat of this.driverHairMats) {
      mat.color.copy(hairTint);
    }
    // Keep sclera crisp white while lightly modulating iris hue from eyeColor
    const eyeTint = softTint(fm.eyeColor, 0.68);
    for (const mat of this.driverEyeMats) {
      mat.color.copy(eyeTint);
    }
    for (const mesh of this.driverMorphMeshes) {
      const dict = mesh.morphTargetDictionary;
      const inf = mesh.morphTargetInfluences;
      if (!dict || !inf) continue;
      for (const [sliderKey, entry] of Object.entries(this.morphMap)) {
        const idx = dict[entry.shapeKey] ?? dict[entry.mpfb2Target];
        if (idx === undefined) continue;
        const raw = fm[sliderKey as keyof DriverProfile['faceMorphs']];
        if (typeof raw === 'number') {
          // MPFB2 incr morphs respond cleanly in 0..1 range; clamp negative to 0 for safe single-direction targets
          inf[idx] = THREE.MathUtils.clamp((raw + 1) * 0.5, 0, 1);
        }
      }
    }
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    this.controls.autoRotate = this.autoRotate;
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
