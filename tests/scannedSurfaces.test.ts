import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { limitSkyRadiance, measureSky } from '../src/graphics/daySky';
import { surfaceAnisotropy } from '../src/graphics/realSurfaces';
import { playerShadow } from '../src/graphics/playerShadow';
import { GT_R_SPEC } from '../src/physics/vehicleConfig';

it('keeps only the HDR and the three requested maps for each scan', () => {
  const expected = ['sky_day_2k.hdr'];
  for (const name of ['asphalt_track','asphalt_pit','grass','rock','gravel']) {
    for (const role of ['diff','nor_gl',name === 'grass' ? 'rough' : 'arm']) expected.push(name+'_'+role+'.jpg');
  }
  expect(readdirSync('public/textures/real').sort()).toEqual(expected.sort());
});

it('maps the Kloofendal sun through Three equirectangular UVs and samples the cool horizon', () => {
  const hdr = readFileSync('public/textures/real/sky_day_2k.hdr');
  const {data,width,height} = new RGBELoader().setDataType(THREE.FloatType).parse(Uint8Array.from(hdr).buffer);
  if (!(data instanceof Float32Array)) throw Error('Missing radiance');
  const {axes:{direction,right,up},horizon} = measureSky(data,width,height);
  expect(width).toBe(2048);
  expect(THREE.MathUtils.radToDeg(Math.asin(direction.y))).toBeCloseTo(48,0);
  expect(Math.atan2(direction.z,direction.x)*width/(2*Math.PI)+width/2).toBeCloseTo(1218.5,-1);
  expect(up.dot(direction)).toBeCloseTo(0);
  expect(right.length()).toBeCloseTo(1);
  expect(horizon.b).toBeGreaterThan(horizon.g);
  expect(horizon.g).toBeGreaterThan(horizon.r);
});

it('caps terrain only, respecting hardware below 4x', () => {
  const map = new THREE.Texture();
  expect(surfaceAnisotropy(map,16)).toBe(16);
  map.userData.terrainScan = true;
  expect(surfaceAnisotropy(map,16)).toBe(4);
  expect(surfaceAnisotropy(map,2)).toBe(2);
});

it('keeps the player shadow aligned to wheel travel and removes pit wheels', () => {
  const mount = new THREE.Group();
  const hub = new THREE.Group();
  hub.name = 'wheel-front-left';
  hub.add(new THREE.Group());
  mount.add(new THREE.Mesh(new THREE.BoxGeometry()),hub);
  const shadow = playerShadow(mount, GT_R_SPEC);
  const wheels = shadow.group.children[1] as THREE.InstancedMesh;
  hub.position.set(-0.7,0.3,1.2);
  shadow.update();
  const transform = new THREE.Matrix4();
  wheels.getMatrixAt(0,transform);
  expect(new THREE.Vector3().setFromMatrixPosition(transform).distanceTo(hub.position)).toBeLessThan(1e-5);
  expect(wheels.count).toBe(1);
  hub.children[0].visible = false;
  shadow.update();
  expect(wheels.count).toBe(0);
  shadow.dispose();
  expect(shadow.group.parent).toBeNull();
});

it('softens HDR highlights before PMREM without changing hue, alpha or ordinary sky', () => {
  const data = new Float32Array([4,2,1,1, 8,4,2,1, 80000,40000,20000,1]);
  limitSkyRadiance(data);
  expect(Array.from(data.slice(0,8))).toEqual([4,2,1,1, 6,3,1.5,1]);
  expect(data[8]).toBeLessThanOrEqual(8);
  expect(data[8]).toBeGreaterThan(7.99);
  expect(data[8]/data[10]).toBeCloseTo(4);
  expect(data[11]).toBe(1);
});
