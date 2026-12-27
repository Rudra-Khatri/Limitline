import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import { AiDriver } from '../src/ai/aiDriver';
import { vec3 } from '../src/core/math';
import { ParticleSystem } from '../src/graphics/particles';
import { resolveCarPair, resolveContact } from '../src/physics/carCollision';
import { PHYSICS_DT, VehiclePhysics } from '../src/physics/vehiclePhysics';
import { eventFor, getRaceEvent } from '../src/sim/raceEvents';
import { createMappedCircuit } from '../src/track/mappedCircuits';

function makeCar(x: number, z: number, heading = 0, height = 0): VehiclePhysics {
  const car = new VehiclePhysics();
  car.reset(vec3(x, height, z), heading);
  return car;
}

describe('Car contact and traffic', () => {
  it('uses GT-R when opening an old car selection', () => {
    expect(getRaceEvent('?event=spa-gt3').car.id).toBe('gt-r');
  });

  it('applies a yaw impulse on offset contact and allows a car on a different level to pass', () => {
    const first = makeCar(0, 0);
    const second = makeCar(1.26, 4.42, -0.24);
    second.velocity.z = -31;
    expect(resolveCarPair(second, first)).toBe(true);
    expect(Math.abs(first.angularVelocity.y) + Math.abs(second.angularVelocity.y)).toBeGreaterThan(0.1);
    expect(resolveCarPair(first, makeCar(0, 0, 0, 3))).toBe(false);
    expect(resolveCarPair(first, makeCar(2.4, 0))).toBe(false);
  });

  it('transfers momentum and pitches the two cars around an elevated contact', () => {
    const follower = makeCar(0, 5);
    const leader = makeCar(0, 0);
    const mass = follower.spec.dryMassKg + follower.powertrain.fuelKg;
    follower.velocity.z = -32;
    leader.velocity.z = -10;
    const energy = () => [follower, leader].reduce((sum, car) => sum + 0.5 * (
      mass * (car.velocity.x ** 2 + car.velocity.z ** 2) +
      car.spec.inertiaPitch * car.angularVelocity.x ** 2 + car.spec.inertiaYaw * car.angularVelocity.y ** 2 +
      car.spec.inertiaRoll * car.angularVelocity.z ** 2), 0);
    const before = energy();
    resolveContact(follower, {
      depth: 0.07, x: 0, y: 0.70, z: 2.5, nx: 0, nz: 1, regionA: 'frontWing', regionB: 'rearWing',
    }, leader);
    expect(follower.velocity.z + leader.velocity.z).toBeCloseTo(-42, 10);
    expect(follower.angularVelocity.x).toBeGreaterThan(0.5);
    expect(leader.angularVelocity.x).toBeLessThan(-0.5);
    expect(follower.angularVelocity.y).toBeCloseTo(0, 10);
    expect(energy()).toBeLessThan(before);
    expect(leader.telemetry.impact).toBe(follower.telemetry.impact);
  });

  it('keeps speed along a glancing rail hit and reports a gentle continuing scrape', () => {
    const car = makeCar(0, 0);
    const contact = {
      depth: 0.015, x: 1, y: car.position.y, z: 0, nx: -1, nz: 0,
      regionA: 'floor' as const, barrierMaterial: 'guardrail' as const,
    };
    car.velocity.x = 3;
    car.velocity.z = -45;
    resolveContact(car, contact);
    expect(car.velocity.x).toBeLessThan(0);
    expect(car.velocity.z).toBeLessThan(-43);
    expect(car.damage.floor).toBe(0);
    expect(car.telemetry.impact).toMatchObject({ y: contact.y, material: 'guardrail', barrier: true });
    const impact = car.telemetry.impact;
    const scrape = car.telemetry.collisionScrape;
    expect(scrape?.intensity).toBeGreaterThan(0.1);
    car.telemetry.time += PHYSICS_DT;
    car.velocity.x = 0.15;
    resolveContact(car, contact);
    expect(car.telemetry.impact).toBe(impact);
    expect(car.telemetry.collisionScrape).toBe(scrape);
    expect(scrape?.time).toBe(car.telemetry.time);
    car.reset(vec3(0, 0, 0), 0);
    expect(car.telemetry.impact).toBeUndefined();
    expect(car.telemetry.collisionScrape).toBeUndefined();
  });

  it('catches a nose or tail against the guardrail before the rest of the frame reaches it', () => {
    const track = createMappedCircuit('red-bull-ring');
    const station = track.getSampleAtS(600);
    const offset = station.rightBarrier - 2.30;
    const x = station.pos.x + station.right.x * offset;
    const z = station.pos.z + station.right.z * offset;
    const ground = track.queryGround(x, z, station.s);
    const pose = vec3(x, ground.groundY + 0.30, z);
    const toward = vec3(station.right.x, 0, station.right.z);
    const away = vec3(-toward.x, 0, -toward.z);
    const nose = ground.findBarrierContact!(pose, toward, x - toward.x * 0.25, z - toward.z * 0.25);
    expect(nose?.regionA).toBe('frontWing');

    const tailPose = vec3(x + toward.x * 0.20, pose.y, z + toward.z * 0.20);
    const tail = ground.findBarrierContact!(tailPose, away, tailPose.x - toward.x * 0.25, tailPose.z - toward.z * 0.25);
    expect(['floor', 'rearWing']).toContain(tail?.regionA);
  });

  it('brakes for a slower driver and predicts a driver moving across its path', () => {
    const track = createMappedCircuit('red-bull-ring');
    const at = (s: number, lateral: number, speed: number, movingAcross = 0) => {
      const station = track.getInterpolatedAtS(s);
      const car = makeCar(station.pos.x + station.right.x * lateral, station.pos.z + station.right.z * lateral,
        Math.atan2(-station.tangent.x, -station.tangent.z), station.pos.y);
      car.velocity = vec3(station.tangent.x * speed + station.right.x * movingAcross, 0,
        station.tangent.z * speed + station.right.z * movingAcross);
      car.telemetry.trackS = s;
      car.telemetry.trackOffset = lateral;
      car.telemetry.speedMs = speed;
      return car;
    };
    const ai = at(600, 0, 38);
    const ahead = at(624, 0, 14);
    const crossing = at(624, 3.8, 14, -7);
    crossing.telemetry.brake = 0.9;
    const controller = () => new AiDriver({ name: 'Test', skill: 0.96, aggression: 0.65 });
    expect(controller().computeInputs(ai, track, [ai], PHYSICS_DT).brake).toBe(0);
    expect(controller().computeInputs(ai, track, [ai, ahead], PHYSICS_DT).brake).toBeGreaterThan(0.6);
    expect(controller().computeInputs(ai, track, [ai, crossing], PHYSICS_DT).brake).toBeGreaterThan(0.6);
  });
});

describe('GT3 bodywork contact', () => {
  it.each(['gt-r', 'porsche-992-gt3-r', 'bmw-m4-gt3-evo', 'lamborghini-huracan-gt3', 'audi-r8-lms-evo'] as const)(
    'pitches %s at bumper height and shows a moderate hit with medium effects', (id) => {
      const { car: spec, defaultSetup } = eventFor('red-bull-ring', id)!;
      const follower = new VehiclePhysics(defaultSetup, undefined, spec);
      const leader = new VehiclePhysics(defaultSetup, undefined, spec);
      const front = Math.max(...follower.collisionShape.map(part => -part.z + part.halfZ));
      const rear = Math.max(...leader.collisionShape.map(part => part.z + part.halfZ));
      leader.reset(vec3(), 0);
      follower.reset(vec3(0.1, 0, front + rear - 0.075), 0);
      follower.velocity.z = -34;
      leader.velocity.z = -28;

      expect(resolveCarPair(follower, leader)).toBe(true);
      expect(follower.telemetry.impact?.material).toBe('bodywork');
      expect(follower.telemetry.impact!.y).toBeLessThan(follower.position.y - 0.07);
      expect(follower.angularVelocity.x).toBeLessThan(-0.13);
      expect(leader.angularVelocity.x).toBeGreaterThan(0.13);
      expect(follower.damage.frontWing).toBeGreaterThan(0);

      const particles = new ParticleSystem(spec);
      const camera = new PerspectiveCamera();
      particles.update(follower.telemetry, 1 / 60, 1, camera, 0, [{ physics: leader }]);
      const count = particles.mesh.count;
      expect(count).toBeGreaterThanOrEqual(2);
      expect(count).toBeLessThanOrEqual(4);
      particles.update(follower.telemetry, 1 / 60, 1, camera, 0, [{ physics: leader }]);
      expect(particles.mesh.count).toBe(count);
    },
  );

  it('reports live bodywork rubbing to both GT3 drivers at the same contact point', () => {
    const { car: spec, defaultSetup } = eventFor('buddh', 'porsche-992-gt3-r')!;
    const car = new VehiclePhysics(defaultSetup, undefined, spec);
    const other = new VehiclePhysics(defaultSetup, undefined, spec);
    car.reset(vec3(0, 0, 0), 0);
    other.reset(vec3(2, 0, 0.1), 0);
    car.velocity = vec3(1.5, 0, -32);
    other.velocity = vec3(0, 0, -26);

    expect(resolveCarPair(car, other)).toBe(true);
    expect(car.telemetry.collisionScrape).toMatchObject({ material: 'bodywork', x: expect.any(Number) });
    expect(other.telemetry.collisionScrape).toMatchObject({
      material: 'bodywork', x: car.telemetry.collisionScrape!.x, nx: -car.telemetry.collisionScrape!.nx,
    });
  });
});
