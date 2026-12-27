import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { CarPose } from '../src/multiplayer/client';
import { RemotePoseBuffer } from '../src/multiplayer/remotePoseBuffer';

function pose(x: number, yawAngle = 0): CarPose {
  const orientation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yawAngle);
  return {
    position: [x, 0, 0], orientation: [orientation.x, orientation.y, orientation.z, orientation.w],
    velocity: [80, 0, 0], yaw: 0, steer: 0, rpm: 10000, throttle: 1, brake: 0,
    gear: 4, trackS: x, offset: 0, lap: 1, crossed: true, wheels: [250, 250, 250, 250],
  };
}

describe('remote car playback', () => {
  it('keeps steady pushed poses closer to the source clock than polled poses', () => {
    const live = new RemotePoseBuffer();
    const polled = new RemotePoseBuffer();
    let lastX = 0;
    for (let now = 0; now <= 2500; now += 5) {
      const serverTime = 10000 + now;
      if (now % 35 === 0) live.push(pose((now - 30) * 0.08), serverTime - 30, serverTime - 20, now);
      if (now % 140 === 0) polled.push(pose((now - 80) * 0.08), serverTime - 80, serverTime - 20, now);
      live.sample(now, serverTime);
      polled.sample(now);
      if (now > 1000) {
        expect(live.position.x - lastX).toBeGreaterThan(0.30);
        expect(live.position.x - lastX).toBeLessThan(0.50);
        expect(now * 0.08 - live.position.x).toBeLessThan(4);
        expect(live.position.x - polled.position.x).toBeGreaterThan(8);
      }
      lastX = live.position.x;
    }
  });

  it('keeps moving between irregular updates and duplicate room replies at racing speed', () => {
    const buffer = new RemotePoseBuffer();
    const gaps = [100, 160, 130, 220, 120, 180];
    let packet = 0;
    let nextDelivery = 0;
    let lastX = 0;
    for (let now = 0; now < 4000; now += 10) {
      if (now === nextDelivery) {
        const sampleTime = now - 30 - [0, 20, 10][packet % 3];
        buffer.push(pose(sampleTime * 0.08), 10000 + sampleTime, 10000 + now - 20, now);
        nextDelivery += gaps[packet++ % gaps.length];
      } else {
        buffer.push(pose(-400), 9000, 10000 + now, now);
      }
      buffer.sample(now);
      const x = buffer.position.x;
      if (now > 1000) {
        expect(x - lastX).toBeGreaterThan(0.35);
        expect(x - lastX).toBeLessThanOrEqual(1.01);
      }
      lastX = x;
    }
  });

  it('interpolates heading along the shortest arc', () => {
    const buffer = new RemotePoseBuffer();
    buffer.push(pose(0, Math.PI - 0.1), 10000, 10000, 0);
    buffer.sample(0);
    buffer.push(pose(4, -Math.PI + 0.1), 10050, 10050, 50);
    buffer.sample(50);

    expect(buffer.blend).toBeGreaterThan(0);
    expect(buffer.blend).toBeLessThan(1);
    expect(buffer.position.x).toBeCloseTo(4 * buffer.blend);
    const forward = new Vector3(0, 0, -1).applyQuaternion(buffer.orientation);
    expect(forward.z).toBeGreaterThan(0.99);
  });

  it('holds a visible pose through stale data and snaps to new positions after a reset', () => {
    const buffer = new RemotePoseBuffer();
    buffer.push(pose(0), 10000, 10000, 0);
    buffer.sample(320);
    expect(buffer.position.x).toBeCloseTo(12.8);
    expect(buffer.poseFresh).toBe(true);
    expect(buffer.sample(660)).toBe(true);
    expect(buffer.position.x).toBeCloseTo(12.8);
    expect(buffer.poseFresh).toBe(false);

    // An outage alone doesn't trigger a snap when the car continued along its trajectory.
    buffer.push(pose(56), 10700, 10700, 700);
    buffer.sample(700);
    expect(buffer.position.x).toBeGreaterThan(12.8);
    expect(buffer.position.x).toBeLessThan(20);
    expect(buffer.poseFresh).toBe(true);
    buffer.push(pose(30), 10750, 10750, 750);
    buffer.sample(750);
    expect(buffer.position.x).toBe(30);
  });

  it('keeps the newest pose when room responses arrive in reverse order', () => {
    const buffer = new RemotePoseBuffer();
    buffer.push(pose(4), 10050, 10050, 50, 3);
    buffer.push(pose(5), 10050, 10050, 51, 4);
    buffer.push(pose(-9), 10050, 10055, 55, 2);
    buffer.sample(55);
    expect(buffer.from.position[0]).toBe(5);
  });
});
