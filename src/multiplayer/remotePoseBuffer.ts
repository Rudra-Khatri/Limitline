import { Quaternion, Vector3 } from 'three';
import { clamp, lerp } from '../core/math';
import type { CarPose } from './client';

const MIN_DELAY_MS = 70;
const MAX_DELAY_MS = 420;
const MAX_PREDICTION_MS = 160;
const STALE_MS = 650;
const WORLD_UP = new Vector3(0, 1, 0);

interface Snapshot {
  pose: CarPose;
  time: number;
  serverNow: number;
  receivedAt: number;
  sequence?: number;
}

export class RemotePoseBuffer {
  public readonly position = new Vector3();
  public readonly orientation = new Quaternion();
  public from!: CarPose;
  public to!: CarPose;
  public blend = 0;
  public poseFresh = false;
  private readonly nextOrientation = new Quaternion();
  private readonly snapshots: Snapshot[] = [];
  private cadence = 50;
  private deliveryAge = 0;
  private playbackTime = 0;
  private sampledAt = 0;

  public push(pose: CarPose, time: number, serverNow: number, receivedAt: number, sequence?: number): void {
    const previous = this.snapshots.at(-1);
    if (previous && ((sequence !== undefined && previous.sequence !== undefined && sequence <= previous.sequence) ||
        time < previous.time || (time === previous.time && sequence === undefined))) return;
    if (previous && time === previous.time) {
      Object.assign(previous, { pose, serverNow, receivedAt, sequence });
      return;
    }

    const deliveryAge = serverNow - time;
    if (previous && !this.jumped(previous, pose, time)) {
      const gap = Math.min(MAX_DELAY_MS, Math.max(time - previous.time, receivedAt - previous.receivedAt));
      this.cadence = Math.max(gap, lerp(this.cadence, gap, 0.08));
      this.deliveryAge = Math.max(deliveryAge, lerp(this.deliveryAge, deliveryAge, 0.08));
    } else {
      this.snapshots.length = 0;
      this.playbackTime = time;
      this.sampledAt = receivedAt;
      this.cadence = 50;
      this.deliveryAge = deliveryAge;
    }
    this.snapshots.push({ pose, time, serverNow, receivedAt, sequence });
    // Background tabs can receive data without rendering a frame.
    if (this.snapshots.length > 32) this.snapshots.shift();
  }

  private jumped(previous: Snapshot, pose: CarPose, time: number): boolean {
    const halfDt = (time - previous.time) / 2000;
    const [vx, vy, vz] = previous.pose.velocity;
    const dx = pose.position[0] - previous.pose.position[0] - (vx + pose.velocity[0]) * halfDt;
    const dy = pose.position[1] - previous.pose.position[1] - (vy + pose.velocity[1]) * halfDt;
    const dz = pose.position[2] - previous.pose.position[2] - (vz + pose.velocity[2]) * halfDt;
    // A longer outage allows for a real change in speed or direction.
    return dx * dx + dy * dy + dz * dz > (8 + 24 * halfDt ** 2) ** 2;
  }

  public sample(now: number, liveServerTime?: number): boolean {
    const latest = this.snapshots.at(-1);
    if (!latest) return false;

    const serverTime = liveServerTime ?? latest.serverNow + now - latest.receivedAt;
    this.poseFresh = serverTime - latest.time < STALE_MS;
    // Push updates already include the sender's latest accepted pose. The small
    // buffer covers send cadence and jitter while bounded prediction covers the link.
    const delay = liveServerTime !== undefined
      ? clamp(this.cadence * 0.7 + this.deliveryAge + 6, 24, 230)
      : clamp(this.cadence + this.deliveryAge + 15, MIN_DELAY_MS, MAX_DELAY_MS);
    const target = serverTime - delay;
    const elapsed = clamp(now - this.sampledAt, 0, MAX_DELAY_MS);
    this.sampledAt = now;
    // Adjust the playback speed gradually as packet timing changes.
    const rate = clamp(1 + (target - this.playbackTime - elapsed) / 140, 0.5, 1.3);
    this.playbackTime = clamp(this.playbackTime + elapsed * rate, this.snapshots[0].time, latest.time + MAX_PREDICTION_MS);
    while (this.snapshots.length > 1 && this.snapshots[1].time <= this.playbackTime) this.snapshots.shift();

    const [from, to] = this.snapshots;
    this.from = from.pose;
    this.to = to?.pose ?? from.pose;
    this.position.set(...this.from.position);
    this.orientation.set(...this.from.orientation).normalize();
    if (to) {
      this.blend = (this.playbackTime - from.time) / (to.time - from.time);
      this.position.x = lerp(this.position.x, this.to.position[0], this.blend);
      this.position.y = lerp(this.position.y, this.to.position[1], this.blend);
      this.position.z = lerp(this.position.z, this.to.position[2], this.blend);
      this.orientation.slerp(this.nextOrientation.set(...this.to.orientation).normalize(), this.blend);
    } else {
      this.blend = 0;
      const dt = (this.playbackTime - from.time) / 1000;
      const [vx, vy, vz] = this.from.velocity;
      this.position.x += vx * dt;
      this.position.y += vy * dt;
      this.position.z += vz * dt;
      this.orientation.premultiply(this.nextOrientation.setFromAxisAngle(WORLD_UP, this.from.yaw * dt));
    }
    return true;
  }
}
