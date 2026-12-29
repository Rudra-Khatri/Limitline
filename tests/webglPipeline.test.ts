import { batchWheelParts } from '../src/graphics/wheelBatch';
import { expect, it } from 'vitest';
import { Box3, PlaneGeometry, Color, PerspectiveCamera, BatchedMesh, BoxGeometry, Group, InstancedMesh, Mesh, MeshBasicMaterial, Matrix4 } from 'three';
import { wheelSurface } from '../src/track/wheelSurface';
import type { TrackSamplePoint } from '../src/track/trackSpline';
import { batchTrackside } from '../src/track/staticBatches';
import { ResolutionControl } from '../src/graphics/resolutionControl';

it('chooses the wheel deck nearest reference height and misses runoff', () => {
  const stations = [[0,0,-10],[0,0,10],[20,0,20],[20,8,-20],[0,8,-10],[0,8,10],[-20,8,20],[-20,0,-20]];
  const cast = wheelSurface(stations.map(([x,y,z]) => ({
    pos: {x,y,z}, right: {x:1,y:0,z:0}, halfWidth: 2, bankingRad: 0,
  })) as TrackSamplePoint[]);
  expect(cast(0,0,7)).toBe(4);
  expect(cast(0,0,1)).toBe(0);
  expect(cast(50,0,1)).toBe(-1);
});

it('batches nearby repeated parts in root space and preserves culling cells', () => {
  const root = new Group(), prop = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  root.position.x = 10;
  for (const x of [2,5,200]) {
    const part = prop.clone();
    part.position.x = x;
    root.add(part);
  }
  batchTrackside(root);
  expect(root.children.length).toBe(2);
  const batch = root.children[1] as InstancedMesh;
  expect(batch.count).toBe(2);
  const matrix = new Matrix4();
  batch.getMatrixAt(1, matrix);
  expect(matrix.elements[12]).toBe(5);
});

it('bounds sustained load and recovery at the driving limits', () => {
  const control = new ResolutionControl();
  let ratio = 1;
  for (let i=0; i<300; i++) ratio = control.sample(36, ratio, 1, 0.65, 60, false);
  expect(ratio).toBe(0.65);
  for (let i=0; i<1800; i++) ratio = control.sample(16.67, ratio, 1, 0.65, 60, false);
  expect(ratio).toBe(1);
});

it('restores full geometry after a distance cut and keeps colour paired with its instance', async () => {
  const { prepareSectorDetail } = await import('../src/track/sectorDetail');
  const root = new Group();
  const barriers = new Group();
  barriers.name = 'Safety barriers';
  root.add(barriers);
  const wall = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  barriers.add(wall);
  const posts = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 62);
  for (let i = 0; i < posts.count; i++) {
    posts.setMatrixAt(i, new Matrix4().makeTranslation(i * 10, 0, 0));
    posts.setColorAt(i, new Color(i/62, 0, 0));
  }
  barriers.add(posts);
  const update = await prepareSectorDetail(root);
  const eye = new PerspectiveCamera();
  eye.position.set(600, 0, 0);
  update(eye, true);
  expect(wall.geometry.drawRange.count).toBe(0);
  expect(posts.count).toBe(14);
  expect(posts.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 14 * 16 }]);
  expect(posts.instanceColor!.updateRanges).toEqual([{ start: 0, count: 14 * 3 }]);
  const version = posts.instanceMatrix.version;
  eye.rotateY(0.3);
  update(eye, true);
  expect(posts.instanceMatrix.version).toBe(version);
  const tint = new Color();
  posts.getColorAt(0, tint);
  expect(tint.r).toBeCloseTo(48/62);
  update(eye, false);
  expect(posts.count).toBe(62);
  expect(wall.geometry.drawRange.count).toBe(36);
  posts.getColorAt(0, tint);
  expect(tint.r).toBe(0);
});

it('batches wheel primitives without losing wheel travel or pit visibility', () => {
  const root = new Group();
  const part = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  const spins = [0, 1].map(x => {
    const wheel = new Group(), spin = new Group();
    wheel.position.x = x;
    root.add(wheel);
    wheel.add(spin);
    spin.add(part.clone());
    return spin;
  });
  const sync = batchWheelParts(root, spins);
  const batch = root.children[2] as BatchedMesh;
  spins[1].parent!.position.y = 0.2;
  spins[1].visible = false;
  sync(1);
  const matrix = new Matrix4();
  batch.getMatrixAt(1, matrix);
  expect(matrix.elements[13]).toBeCloseTo(0.2);
  expect(batch.getVisibleAt(1)).toBe(false);
  expect(batch.getVisibleAt(0)).toBe(true);
});

it.each([['Port Hercule', -2.7], ['Albert Park Lake', -5.8]] as const)(
  'keeps %s horizontal at its authored height when batching terrain', async (name, height) => {
    const { prepareSectorDetail } = await import('../src/track/sectorDetail');
    const terrain = new Group();
    terrain.name = 'Mapped circuit terrain';
    const material = new MeshBasicMaterial();
    for (const x of [1, 2]) {
      const grid = new PlaneGeometry().rotateX(-Math.PI / 2).translate(x, 0, 0);
      grid.setAttribute('spaSurface', grid.attributes.uv.clone());
      terrain.add(new Mesh(grid, material));
    }
    const water = new Mesh(new PlaneGeometry(300, 400), new MeshBasicMaterial());
    water.name = name;
    water.rotation.x = -Math.PI / 2;
    water.position.y = height;
    terrain.add(water);
    await prepareSectorDetail(terrain);
    expect(terrain.children).toHaveLength(2);
    expect(terrain.getObjectByName('Terrain sector')).toBeDefined();
    expect(terrain.getObjectByName(name)).toBe(water);
    const bounds = new Box3().setFromObject(water);
    expect(bounds.min.y).toBeCloseTo(height);
    expect(bounds.max.y).toBeCloseTo(height);
  },
);

it('selects the nearest eight fitted contacts and restores mesh shadows outside Medium', async () => {
  const { RoadContacts } = await import('../src/track/trackSurfaceShader');
  const { CarContactShadow } = await import('../src/graphics/carContactShadow');
  const { Vector3 } = await import('three');
  const root = new Group(), contacts = new RoadContacts();
  const eye = new Vector3(), normal = new Vector3(0, 1, 0), back = new Vector3(0, 0, 1);
  for (let x = 10; x > 0; x--) {
    const patch = new CarContactShadow();
    patch.vehicle.position.set(x, 3.3, 0);
    patch.setPatch(0, new Vector3(x, 3, 0), normal, back, 1, 2, 1);
    patch.finishUpdate(patch.vehicle.position);
    root.add(patch);
  }
  contacts.update(root, eye, true);
  expect(contacts.count.value).toBe(8);
  expect(root.children.every(o => !o.visible)).toBe(true);
  expect(Array.from(contacts.data.value.filter((_,i) => i % 24 === 0)).sort()).toEqual([1,2,3,4,5,6,7,8]);
  expect(contacts.data.value[4]).toBe(3);
  expect(contacts.data.value[5]).toBeCloseTo(0.3);
  contacts.update(root, eye, false);
  expect(contacts.count.value).toBe(0);
  expect(root.children.every(o => o.visible)).toBe(true);
});

it('protects the Medium canvas before spending resolution on the player shadow', async () => {
  const { getInitialGraphicsSettings, GRAPHICS_PRESETS, resolutionFloor } = await import('../src/graphics/graphicsSettings');
  const min = resolutionFloor('medium');
  expect(min).toBe(0.90);
  expect(resolutionFloor('low')).toBe(0.85);
  expect(resolutionFloor('high')).toBe(0.65);
  expect(getInitialGraphicsSettings({ ...GRAPHICS_PRESETS.low, resolutionScale: 0.65 }).resolutionScale).toBe(0.85);
  expect(getInitialGraphicsSettings({...GRAPHICS_PRESETS.medium,resolutionScale:0.65}).resolutionScale).toBe(min);
  for (const phone of [false,true]) {
    const control = new ResolutionControl();
    let scale = 1;
    function run(frames:number, ms:number) {
      for (let i=0;i<frames;i++) scale = control.sample(ms,scale,1,min,60,phone,true);
      return [scale,control.playerShadowSize];
    }
    expect(run(29,40)).toEqual([1,1024]);
    expect(run(30,40)).toEqual([1,512]);
    expect(run(300,40)).toEqual([0.9,512]);
    expect(run(500,16.67)).toEqual([1,512]);
    expect(run(350,16.67)).toEqual([1,1024]);
  }
});

it('applies Low (4/2), Mid (max/4), and unchanged High anisotropy caps', async () => {
  const { Texture } = await import('three');
  const { setTextureAnisotropyLimit } = await import('../src/graphics/textureGenerator');
  const { surfaceAnisotropy } = await import('../src/graphics/realSurfaces');
  const road = new Texture();
  const terrainScan = new Texture();
  terrainScan.userData.terrainScan = true;
  const terrainBase = new Texture();
  terrainBase.userData.terrain = true;
  try {
    setTextureAnisotropyLimit(4, 2, true);
    expect(surfaceAnisotropy(road, 4)).toBe(4);
    expect(surfaceAnisotropy(terrainScan, 4)).toBe(2);
    expect(surfaceAnisotropy(terrainBase, 4)).toBe(2);

    setTextureAnisotropyLimit(16, 4, true);
    expect(surfaceAnisotropy(road, 16)).toBe(16);
    expect(surfaceAnisotropy(terrainScan, 16)).toBe(4);
    expect(surfaceAnisotropy(terrainBase, 16)).toBe(4);

    setTextureAnisotropyLimit(16, 4, false);
    expect(surfaceAnisotropy(road, 16)).toBe(16);
    expect(surfaceAnisotropy(terrainScan, 16)).toBe(4);
    expect(surfaceAnisotropy(terrainBase, 16)).toBe(16);
  } finally {
    setTextureAnisotropyLimit(8, 4, false);
  }
});

it('preserves the sampling pipeline and resolution floor across lighting overrides', async () => {
  const {graphicsPreset, samplingPreset, samplingFloor, getInitialGraphicsSettings} = await import('../src/graphics/graphicsSettings');
  for (const basePreset of ['low','medium','high'] as const) {
    const base = graphicsPreset(basePreset);
    const custom = getInitialGraphicsSettings({...base, preset:'custom', basePreset, shadowQuality:0,
      reflectionQuality:0, antialiasing:false});
    expect(samplingPreset(custom)).toBe(basePreset);
    expect(samplingFloor(custom)).toBe(samplingFloor(base));
    expect(custom.antialiasing).toBe(true);
    expect(samplingFloor({...custom,resolutionScale:0.65})).toBe(0.65);
  }
});
