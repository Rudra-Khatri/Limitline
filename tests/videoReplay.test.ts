import { describe, expect, it } from 'vitest';
import { PHYSICS_HZ, VehiclePhysics } from '../src/physics/vehiclePhysics';
import { Replay, replayCar } from '../src/video/replay';

describe('offline video replay', () => {
  it('samples both cars between physics ticks without changing live telemetry', () => {
    const replay = new Replay();
    const player = new VehiclePhysics().telemetry;
    const rival = new VehiclePhysics();
    const out = replayCar(player);
    for (let tick = 0; tick <= 6; tick++) {
      player.position.x = tick;
      rival.telemetry.position.x = 20 - tick;
      player.wheels[0].angularVelocity = 100;
      replay.record(player, [{ physics: rival }]);
    }
    expect(replay.duration).toBe(6 / PHYSICS_HZ);
    replay.sample(0.005, 0, out);
    expect(out.position.x).toBeCloseTo(.005 * PHYSICS_HZ);
    expect(out.spin[0]).toBeCloseTo(0.5);
    replay.sample(0.015, 1, out);
    expect(out.position.x).toBeCloseTo(20 - .015 * PHYSICS_HZ);
    replay.sample(0, 0, out);
    expect(out.spin[0]).toBe(0);
    expect(player.position.x).toBe(6);
  });

  it('wraps at 30 seconds and drops pre-reset samples', () => {
    const replay = new Replay();
    const player = new VehiclePhysics().telemetry;
    const out = replayCar(player);
    for (let tick = 0; tick <= 30 * PHYSICS_HZ + 30; tick++) {
      player.position.x = tick;
      replay.record(player, []);
    }
    expect(replay.duration).toBe(30);
    replay.sample(0, 0, out);
    expect(out.position.x).toBe(30);
    replay.sample(30, 0, out);
    expect(out.position.x).toBe(30 * PHYSICS_HZ + 30);
    replay.reset();
    expect(replay.duration).toBe(0);
    player.position.x = -1;
    replay.record(player, []);
    replay.sample(0, 0, out);
    expect(out.position.x).toBe(-1);
  });
});
