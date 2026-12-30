import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildForest, forestCrownRadius, forestDefaults, forestSites, forestTreeTransform } from '../src/track/forest';
import { forestCardGeometry, forestRegion, forestShrubGeometry, PANORAMA_BANDS } from '../src/track/forestCards';
import type { TrackSpline } from '../src/track/trackSpline';

function makeStraightTrack(length = 240): TrackSpline {
  const sample = { leftBarrier: -8, rightBarrier: 8, halfWidth: 6, right: { x: 1, z: 0 } };
  const samples = Array.from({ length: Math.ceil(length / 2) }, (_, i) => ({
    ...sample,
    pos: { x: 0, z: -i * 2 },
  }));
  return {
    totalLength: length,
    samples,
    pitLane: { points: [] },
    getInterpolatedAtS: (s: number) => ({ pos: { x: 0, z: -s }, right: { x: 1, z: 0 }, sample }),
    getSampleAtS: () => sample,
    getPitPavementEdge: () => Infinity,
    queryGround: (x: number, z: number) => ({ trackS: Math.max(0, Math.min(length, -z)), trackOffset: x }),
    queryVisualGround: (x: number, z: number) => ({ trackS: Math.max(0, Math.min(length, -z)), trackOffset: x }),
  } as unknown as TrackSpline;
}

describe('layered GT7 forest pipeline', () => {
  it('maps climate styles and regional circuits onto valid panorama atlases', () => {
    expect(forestRegion(undefined, 'alpine')).toBe('red-bull-ring');
    expect(forestRegion(undefined, 'eucalyptus')).toBe('albert-park');
    expect(forestRegion(undefined, 'tropical')).toBe('buddh');
    expect(forestRegion('district-09')).toBe('red-bull-ring');
    expect(forestRegion('district-11')).toBe('albert-park');
    expect(forestRegion('district-22')).toBe('buddh');
    expect(forestRegion('spa')).toBeUndefined();
    for (const region of ['red-bull-ring', 'albert-park', 'buddh'] as const) {
      const bands = PANORAMA_BANDS[region];
      expect(bands).toHaveLength(2);
      for (const [lo, hi] of bands) {
        expect(lo).toBeGreaterThan(0);
        expect(hi).toBeLessThan(1);
        expect(hi).toBeGreaterThan(lo);
      }
    }
  });

  it('builds LOD 0/1/2 tree card geometry and low 3-plane shrub geometry', () => {
    const lod0 = forestCardGeometry(0);
    const lod1 = forestCardGeometry(1);
    const lod2 = forestCardGeometry(2, 77);
    expect(lod1.getAttribute('position').count).toBeGreaterThan(lod0.getAttribute('position').count);
    // LOD 1 includes both angled diagonal cards and pitched upper umbrella boughs (24 verts).
    expect(lod1.getAttribute('position').count).toBeGreaterThanOrEqual(24);
    expect(lod2.getAttribute('position').count).toBeGreaterThan(lod1.getAttribute('position').count);
    expect(lod0.getAttribute('treeLayer')).toBeDefined();

    const shrub = forestShrubGeometry();
    const pos = shrub.getAttribute('position');
    expect(pos.count).toBe(12);
    expect(shrub.index!.count).toBe(18);
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      minY = Math.min(minY, pos.getY(i));
      maxY = Math.max(maxY, pos.getY(i));
    }
    expect(minY).toBeLessThan(0);
    expect(maxY).toBeLessThan(1.2);
    lod0.dispose();
    lod1.dispose();
    lod2.dispose();
    shrub.dispose();
  });

  it('builds deep canopy ridges, foreground filler, and edge shrubs without legacy shells', () => {
    const track = makeStraightTrack(260);
    const trees: number[] = [];
    for (let z = 0; z >= -260; z -= 8) {
      for (const x of [36, 52, 72]) trees.push(x, 0, z, 11, 0);
    }
    const atlas = new THREE.Texture();
    atlas.image = { width: 1254, height: 1254 };
    atlas.userData.region = 'red-bull-ring';

    const built = buildForest(new Float32Array(trees), atlas, {
      track,
      heightAt: (_, z) => -z / 12,
      canopyBlocked: (_, z) => z < -112 && z > -136,
    });

    const names: string[] = [];
    built.group.traverse(obj => { if (obj.name) names.push(obj.name); });
    expect(built.group.name).toBe('Layered woodland');
    expect(names).toContain('Woodland canopy ridge');
    expect(names).toContain('Woodland shrubs');
    expect(names).not.toContain('Circuit woodland');
    expect(names).not.toContain('Forest shells');
    expect(names).not.toContain('Forest edge trees');

    const ridge = built.group.getObjectByName('Woodland canopy ridge') as THREE.Mesh;
    const wallLayer = ridge.geometry.getAttribute('wallLayer');
    const wallPos = ridge.geometry.getAttribute('position');
    const seenLayers = new Set<number>();
    for (let i = 0; i < wallPos.count; i += 2) {
      const layer = wallLayer.getX(i);
      seenLayers.add(layer);
      // Every ridge layer sits deep behind the real 3D tree belt (>= 35m behind barrier).
      expect(wallPos.getX(i) - 8).toBeGreaterThan(35);
      // Skirt follows terrain grade smoothly.
      expect(wallPos.getY(i)).toBeCloseTo(-wallPos.getZ(i) / 12 - (2.8 + layer * 1.2), 1);
    }
    expect(seenLayers.size).toBe(3);

    const shrubs = built.group.getObjectByName('Woodland shrubs') as THREE.InstancedMesh;
    expect(shrubs.count).toBeGreaterThan(0);

    const cam = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 3000);
    cam.position.set(0, 2, -10);
    built.update(cam, 2, true, 3.5);
    expect(shrubs.visible).toBe(true);

    cam.position.set(0, 2, 2000);
    built.update(cam, 0, false, 7.0);
    expect(shrubs.visible).toBe(false);

    built.dispose();
    expect(built.group.parent).toBeNull();
  });

  it('keeps generated forestSites outside barriers and computes crown clearance consistently', () => {
    const track = makeStraightTrack(80);
    const sites = forestSites(track, { ...forestDefaults, depth: 50, density: 85 });
    expect(sites.length % 5).toBe(0);
    for (let i = 0; i < sites.length; i += 5) {
      const x = sites[i], z = sites[i + 2], h = sites[i + 3];
      const nearestZ = Math.max(-80, Math.min(0, z));
      expect(Math.hypot(x, z - nearestZ)).toBeGreaterThan(8 + forestDefaults.setback);
      expect(forestCrownRadius(sites, i)).toBeGreaterThan(h * 0.5);
      const t = forestTreeTransform(sites, i);
      expect(t.x).toBe(x);
    }
  });
});
