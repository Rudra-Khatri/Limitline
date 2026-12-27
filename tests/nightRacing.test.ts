import { readFileSync } from 'node:fs';
import { Float32BufferAttribute, PointLight, Quaternion, SpotLight, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { circuitLighting } from '../src/track/nightLighting';
import { createMappedCircuit } from '../src/track/mappedCircuits';
import { worldModels } from '../src/track/worldCircuits';
import { createWeekend, getWeekendSession } from '../src/sim/weekend';

it('keeps session time through every weekend phase and defaults existing saves to daylight', () => {
  const weekend = createWeekend(false, 0, 'red-bull-ring-gt', 6, 0.96, false);
  expect(getWeekendSession(weekend)?.timeOfDay).toBe('daylight');
  for (let phase=0;phase<=6;phase++) {
    expect(getWeekendSession({...weekend,phase,timeOfDay:'night'})?.timeOfDay).toBe('night');
  }
});

it('uses a fixed light pool, follows the GT car and restores the exact daylight road', () => {
  const track = createMappedCircuit('red-bull-ring');
  const road = new Float32BufferAttribute(new Float32Array((track.samples.length+1)*15).fill(1),3);
  const rig = circuitLighting(track, road, () => 0);
  expect(rig.group.visible).toBe(false);
  const lamps = rig.group.children.filter((o): o is PointLight => o instanceof PointLight);
  const beam = rig.group.children.find((o): o is SpotLight => o instanceof SpotLight)!;
  expect(lamps).toHaveLength(4);
  rig.setNight(true,false);
  expect(beam.visible).toBe(false);
  expect(road.getX(0)).toBeGreaterThan(1);
  expect(road.getX(0)).toBe(road.getX(road.count-1));
  rig.setNight(true,true);
  for (const s of [0, 1200, 2500, 4050]) {
    const p = new Vector3().copy(track.getSampleAtS(s).pos);
    rig.update(p,new Quaternion());
    expect(lamps.some(light=>light.intensity>0 && light.position.distanceTo(p)<80)).toBe(true);
    expect(beam.visible).toBe(true);
    expect(beam.position.z).toBeCloseTo(p.z-2.55);
  }
  rig.setNight(false,true);
  expect(rig.group.visible).toBe(false);
  expect(road.array.every(v=>v===1)).toBe(true);
});

it.each(Object.values(worldModels))('includes both detail levels of $name with measured dimensions', model => {
  for (const suffix of ['', '_LOD1']) {
    const bytes = readFileSync('public/assets/'+model.file.replace('.glb',suffix+'.glb'));
    const json = JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
    const attrs = json.meshes[0].primitives[0].attributes;
    const bounds = json.accessors[attrs.POSITION];
    expect(attrs.COLOR_0).toBeDefined();
    for (const [i,value] of [model.width,model.height,model.depth].entries()) {
      expect(Math.abs(bounds.max[i]-bounds.min[i]-value)).toBeLessThan(suffix ? 1.1 : 0.01);
    }
  }
});
