import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4 } from 'three';
import {
  buildDebrisBarrierGroup,
  DEBRIS_BARRIER_URL,
  DEBRIS_JERSEY_HALF_DEPTH,
  type DebrisPolylinePoint,
} from '../src/track/debrisBarrier';

const EXPECTED_MODULES = [
  'JerseyConcrete',
  'JerseyPockets',
  'UprightSteel',
  'UprightHardware',
  'SpliceSteel',
  'SpliceHardware',
  'WindowFrame',
  'TurnbucklesBlue',
  'TurnbucklesWire',
  'Cables',
];

function makeStraightRun(bayCount: number, fullBarrier: boolean, curvature = 0): DebrisPolylinePoint[] {
  const length = bayCount * 4;
  const pts: DebrisPolylinePoint[] = [];
  for (let s = 0; s <= length; s += 2) {
    pts.push({
      x: s,
      y: s * 0.05,
      z: 0,
      outX: 0,
      outZ: -1,
      curvature,
      fullBarrier,
      baseY: s * 0.05,
      centerDepthOffset: fullBarrier ? DEBRIS_JERSEY_HALF_DEPTH : 0,
    });
  }
  return pts;
}

describe('Modular FIA debris barrier asset and builder', () => {
  it('ships a valid optimized GLB containing all 10 modular barrier components', () => {
    const buf = readFileSync(`public/${DEBRIS_BARRIER_URL}`);
    expect(buf.toString('ascii', 0, 4)).toBe('glTF');
    expect(buf.readUInt32LE(4)).toBe(2);
    const jsonLen = buf.readUInt32LE(12);
    const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
    const binLen = buf.readUInt32LE(20 + jsonLen);
    const bin = buf.subarray(20 + jsonLen + 8, 20 + jsonLen + 8 + binLen);

    expect(json.extensionsRequired ?? []).toEqual([]);
    const names = (json.nodes as { name: string }[]).map(n => n.name);
    for (const mod of EXPECTED_MODULES) expect(names).toContain(mod);
    expect(json.images).toHaveLength(6);
    expect(buf.length).toBeLessThan(1_500_000);

    for (const mesh of json.meshes) {
      const prim = mesh.primitives[0];
      const posAcc = json.accessors[prim.attributes.POSITION];
      const idxAcc = json.accessors[prim.indices];
      const posBv = json.bufferViews[posAcc.bufferView];
      const pos = new Float32Array(bin.buffer, bin.byteOffset + posBv.byteOffset, posAcc.count * 3);
      expect(Array.from(pos).every(Number.isFinite), mesh.name).toBe(true);
      expect(idxAcc.count % 3, mesh.name).toBe(0);
    }
  });

  it('builds positive-determinant instanced runs matching the 1/3/6-bay photographer window cadence', () => {
    const oneBay = buildDebrisBarrierGroup([{ points: makeStraightRun(1, true) }])!;
    expect(oneBay).not.toBeNull();
    expect((oneBay.getObjectByName('FIA debris catch fencing (windowed)') as InstancedMesh).count).toBe(1);
    expect(oneBay.getObjectByName('FIA debris catch fencing')).toBeUndefined();
    expect((oneBay.getObjectByName('Catch fence stanchions') as InstancedMesh).count).toBe(2);
    expect(oneBay.getObjectByName('Debris barrier splice plates')).toBeUndefined();

    const threeBays = buildDebrisBarrierGroup([{ points: makeStraightRun(3, true) }])!;
    expect((threeBays.getObjectByName('FIA debris catch fencing (windowed)') as InstancedMesh).count).toBe(1);
    expect((threeBays.getObjectByName('FIA debris catch fencing') as InstancedMesh).count).toBe(2);
    expect((threeBays.getObjectByName('Catch fence stanchions') as InstancedMesh).count).toBe(4);
    expect((threeBays.getObjectByName('Debris barrier splice plates') as InstancedMesh).count).toBe(2);

    const sixBays = buildDebrisBarrierGroup([{ points: makeStraightRun(6, true) }])!;
    expect((sixBays.getObjectByName('FIA debris catch fencing (windowed)') as InstancedMesh).count).toBe(1);
    expect((sixBays.getObjectByName('FIA debris catch fencing') as InstancedMesh).count).toBe(5);
    expect((sixBays.getObjectByName('Catch fence stanchions') as InstancedMesh).count).toBe(7);
    expect((sixBays.getObjectByName('Debris barrier splice plates') as InstancedMesh).count).toBe(5);

    const mat = new Matrix4();
    for (const child of sixBays.children) {
      expect(child).toBeInstanceOf(InstancedMesh);
      const im = child as InstancedMesh;
      expect(im.boundingSphere).not.toBeNull();
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, mat);
        expect(mat.determinant(), `${im.name}[${i}]`).toBeGreaterThan(0);
      }
    }
  });

  it('builds pit-wall upper catch fencing without Jersey blocks and shortens bays on tight hairpins', () => {
    const pit = buildDebrisBarrierGroup([{ points: makeStraightRun(4, false) }], { mode: 'pitwall' })!;
    expect(pit.getObjectByName('Debris barrier concrete')).toBeUndefined();
    expect(pit.getObjectByName('Debris barrier splice plates')).toBeUndefined();
    expect((pit.getObjectByName('Pit wall catch fence posts') as InstancedMesh).count).toBe(5);
    expect((pit.getObjectByName('Pit wall catch fencing') as InstancedMesh).count).toBe(3);
    expect((pit.getObjectByName('Pit wall catch fencing (windowed)') as InstancedMesh).count).toBe(1);

    // On a tight hairpin (curvature > 0.02), bays split shorter (~2.2 m instead of 4.0 m).
    const hairpin = buildDebrisBarrierGroup([{ points: makeStraightRun(3, true, 0.04) }])!;
    expect((hairpin.getObjectByName('Debris barrier concrete') as InstancedMesh).count).toBeGreaterThanOrEqual(5);

    // Life-sized FIA 3502-2018 DF350 height (~4.62 m total) and shadow casting on wire fencing & top cables.
    const wire = hairpin.getObjectByName('FIA debris catch fencing') as InstancedMesh;
    const wireWin = hairpin.getObjectByName('FIA debris catch fencing (windowed)') as InstancedMesh;
    const rail = hairpin.getObjectByName('Catch fence top rail') as InstancedMesh;
    expect(wire.castShadow).toBe(true);
    expect(wireWin.castShadow).toBe(true);
    expect(rail.castShadow).toBe(true);
    wire.geometry.computeBoundingBox();
    expect(wire.geometry.boundingBox!.max.y).toBeCloseTo(4.62, 2);
  });
});
