import { expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh } from 'three';
import { bodyDamage } from '../src/graphics/bodyDamage';
import { resolveContact } from '../src/physics/carCollision';
import { VehiclePhysics } from '../src/physics/vehiclePhysics';
import { Replay, replayCar } from '../src/video/replay';
import { vec3 } from '../src/core/math';
import { criticalDamage } from '../src/ai/strategy';

function hit(car: VehiclePhysics, speed: number, x = -.9) {
  car.velocity.z = -speed;
  resolveContact(car, { x, y: .26, z: -2.4, depth: .01, nx: 0, nz: 1, regionA: 'frontWing' });
  car.syncCollisionTelemetry();
}

it('localizes and accumulates crush, preserving damage through recovery only', () => {
  const car = new VehiclePhysics();
  hit(car, 2);
  expect(car.damage.frontWing).toBe(0);
  hit(car, 12);
  const first = car.damage.frontWing;
  expect(first).toBeGreaterThan(0);
  car.reset(vec3(), 0, 0, undefined, true);
  expect(car.damage.frontWing).toBe(first);
  hit(car, 30);
  expect(car.damage.frontWing).toBeGreaterThan(first);
  expect(criticalDamage(car)).toBe(true);
  expect(car.damage.panels.slice(1)).toEqual([0, 0, 0, 0, 0]);
  expect(car.damage.suspension[0]).toBeGreaterThan(.2);
  expect(car.damage.suspension.slice(1)).toEqual([0, 0, 0]);
  car.reset(vec3(), 0);
  expect(car.telemetry.damage.frontWing).toBe(0);
});

it('keeps collision impulses with damage off and restores the car immediately', () => {
  const enabled = new VehiclePhysics();
  const disabled = new VehiclePhysics(undefined, { ...enabled.assists, carDamage: false });
  hit(enabled, 25);
  hit(disabled, 25);
  expect(enabled.velocity).toEqual(disabled.velocity);
  expect(enabled.angularVelocity).toEqual(disabled.angularVelocity);
  expect(enabled.damage.frontWing).toBeGreaterThan(.5);
  expect(disabled.damage.frontWing).toBe(0);
  enabled.setDamageEnabled(false);
  expect(enabled.telemetry.damage).toEqual(disabled.telemetry.damage);
});

it('deforms only the struck shell, then restores shared geometry on repair', () => {
  const original = new BoxGeometry(2, .7, 4.8, 8, 4, 12);
  const shell = new Group();
  const mesh = new Mesh(original);
  shell.add(mesh);
  const rival = shell.clone();
  const damage = bodyDamage(shell);
  damage.update([1, 0, 0, 0, 0, 0]);
  expect((rival.children[0] as Mesh).geometry).toBe(original);
  const p = original.attributes.position, q = mesh.geometry.attributes.position;
  let max = 0;
  for (let i = 0; i < p.count; i++) {
    const delta = q.getZ(i) - p.getZ(i);
    if (p.getX(i) > .85 || p.getZ(i) > -1) expect(delta).toBe(0);
    max = Math.max(max, delta);
  }
  expect(max).toBeGreaterThan(.15);
  expect(max).toBeLessThan(.22);
  damage.update([0, 0, 0, 0, 0, 0]);
  expect(mesh.geometry).toBe(original);
});

it('replays the moment of impact without repairing the live car on rewind', () => {
  const car = new VehiclePhysics();
  const replay = new Replay();
  replay.record(car.telemetry, []);
  hit(car, 30);
  replay.record(car.telemetry, []);
  replay.record(car.telemetry, []);
  const sample = replayCar(car.telemetry);
  replay.sample(0, 0, sample);
  expect(sample.damage.panels[0]).toBe(0);
  expect(car.damage.panels[0]).toBeGreaterThan(.5);
  replay.sample(replay.duration, 0, sample);
  expect(sample.damage.panels[0]).toBeCloseTo(car.damage.panels[0]);
});

it('keeps every face and limits crush depth even with every zone destroyed', () => {
  const original = new BoxGeometry(2, .7, 4.8, 12, 6, 24);
  const shell = new Group();
  const mesh = new Mesh(original);
  shell.add(mesh);
  const damage = bodyDamage(shell);
  for (let level = 1; level <= 32; level++) damage.update(Array(6).fill(level / 32));
  expect(mesh.geometry.index!.array).toEqual(original.index!.array);
  expect(mesh.geometry.drawRange).toEqual(original.drawRange);
  const a = original.attributes.position, b = mesh.geometry.attributes.position;
  for (let i = 0; i < a.count; i++) {
    expect(Math.abs(b.getX(i) - a.getX(i))).toBeLessThan(.11);
    expect(Math.abs(b.getZ(i) - a.getZ(i))).toBeLessThan(.22);
  }
  damage.restore();
  expect(mesh.geometry).toBe(original);
});

const flat = () => ({ groundY: 0, trackS: 0 } as ReturnType<import('../src/physics/vehiclePhysics').GroundQueryFn>);

it('emits once per impact even on an already crushed car and damages a following floor only once per shard', async () => {
  const { CarDebris } = await import('../src/graphics/carDebris');
  const debris = new CarDebris();
  const car = new VehiclePhysics();
  car.damage.panels.fill(1);
  hit(car, 32);
  const step = () => debris.step([car], 1 / 240, flat);
  step();
  debris.render();
  const count = debris.root.count;
  expect(count).toBeGreaterThan(4);
  for (let i = 0; i < 720; i++) step();
  debris.render();
  expect(debris.root.count).toBe(count);
  const follower = new VehiclePhysics();
  const matrix = new (await import('three')).Matrix4();
  debris.root.getMatrixAt(0, matrix);
  follower.reset(vec3(matrix.elements[12], 0, matrix.elements[14]), 0);
  follower.velocity.z = -40;
  debris.step([follower], 1 / 240, flat);
  const loss = follower.damage.floor;
  expect(loss).toBeGreaterThan(0);
  debris.step([follower], 1 / 240, flat);
  expect(follower.damage.floor).toBe(loss);
  for (let i = 0; i < 2250; i++) step();
  debris.render();
  expect(debris.root.count).toBe(0);
  debris.dispose();
});

it('sheds trim on moderate hits and respects the damage switch', async () => {
  const { CarDebris } = await import('../src/graphics/carDebris');
  const debris = new CarDebris();
  for (const enabled of [false, true]) {
    const car = new VehiclePhysics();
    car.setDamageEnabled(enabled);
    hit(car, 8);
    expect(car.damage.panels[0]).toBeLessThan(.55);
    debris.step([car], 1 / 240, flat);
    debris.render();
    expect(debris.root.count > 0).toBe(enabled);
  }
  debris.reset();
  expect(debris.root.count).toBe(0);
  debris.dispose();
});
