import * as THREE from 'three';
import { expect, it } from 'vitest';
import { bakeTreeShade } from '../src/track/treeShade';
import { finishBodywork } from '../src/graphics/paint';
import { alpineMeadow } from '../src/graphics/textureGenerator';

it('grounds separated trees at their actual world positions with a clear border', () => {
  const trees = [{x:-134, z:32, height:12}, {x:20,z:9,height:8}];
  const {map,transform:t} = bakeTreeShade(trees);
  const {data,width,height} = map.image;
  for (const {x,z} of trees) {
    const u = Math.floor((x-t.x)*t.z*width);
    const v = Math.floor((z-t.y)*t.w*height);
    expect(data[v*width+u]).toBeLessThan(65);
    expect(data[v*width+u+Math.floor(6*t.z*width)]).toBe(255);
  }
  expect(data[0]).toBe(255);
  map.dispose();
});

it('reuses linear packed grass detail with mipmaps and periodic sampling', () => {
  const map = alpineMeadow();
  expect(alpineMeadow()).toBe(map);
  expect(map.colorSpace).toBe(THREE.NoColorSpace);
  expect(map.generateMipmaps).toBe(true);
  expect([map.wrapS,map.wrapT]).toEqual([THREE.RepeatWrapping,THREE.RepeatWrapping]);
  for (let channel=0; channel<4; channel++) {
    const samples = new Set<number>();
    for (let i=channel; i<map.image.data.length; i+=388) samples.add(map.image.data[i]);
    expect(samples.size).toBeGreaterThan(90);
  }
});

it('follows sky changes while retaining the dedicated paint reflection gain', () => {
  const mat = new THREE.MeshStandardMaterial();
  finishBodywork(mat);
  const scene = new THREE.Scene();
  for (const sky of [new THREE.Texture(), new THREE.Texture(), null]) {
    scene.environment = sky;
    mat.onBeforeRender({} as THREE.WebGLRenderer,scene,new THREE.Camera(),new THREE.BufferGeometry(),new THREE.Mesh(),new THREE.Group());
    expect(mat.envMap).toBe(sky);
    expect([mat.roughness,mat.metalness,mat.envMapIntensity]).toEqual([0.14,0.72,0.94]);
  }
});
