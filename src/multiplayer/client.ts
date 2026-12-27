import type { TimeOfDay } from '../core/timeOfDay';
import catalog from '../../scripts/roomCatalog.json';
import type { TyreCompoundId, VehicleTelemetry } from '../core/types';

import type { VehiclePhysicalSpec } from '../physics/vehicleConfig';

export type RoomCategory = keyof typeof catalog.cars;
export interface RoomRules {
  category: RoomCategory;
  assisted?: boolean;
  circuitId: string;
  wetness: number;
  timeOfDay?: TimeOfDay;
  laps: number;
}
export const ROOM_CIRCUITS = catalog.circuits;
export const ROOM_CARS = catalog.cars;
export const ROOM_CODE = /^[A-Z2-9]{5}$/;

type Vector = [number, number, number];

export interface CarPose {
  position: Vector;
  orientation: [number, number, number, number];
  velocity: Vector;
  yaw: number;
  steer: number;
  rpm: number;
  throttle: number;
  brake: number;
  gear: number;
  trackS: number;
  raceS?: number;
  offset: number;
  lap: number;
  crossed: boolean;
  wheels: [number, number, number, number];
  travel?: [number, number, number, number];
  slip?: [number, number, number, number];
  slipWork?: [number, number, number, number];
  steerAngle?: number;
  contacts?: number;
  tyre?: TyreCompoundId;
  limiter?: boolean;
  bottoming?: boolean;
  engine?: [throttle: number, ignition: number, torqueNm: number, clutch: number];
  crush?: number[]; // Six panel and four suspension levels, quantized to 0..32
  brakeTemps?: [number, number, number, number];
  penalty?: number;
}

export interface RoomDriver {
  id: string;
  name: string;
  slot: number;
  carId?: VehiclePhysicalSpec['id'];
  pose?: CarPose;
  updatedAt?: number;
  sequence?: number;
  finishedAt?: number;
  progressM?: number;
  ownerBoost?: boolean;
}

export interface RoomState extends RoomRules {
  code: string;
  self: string;
  host: string;
  preparing: boolean;
  startAt: number | null;
  now: number;
  revision?: number;
  players: RoomDriver[];
  token?: string;
  ownerAccess?: true;
}

export function capturePose(
  telemetry: VehicleTelemetry,
  lap: number,
  crossed: boolean,
  raceS: number,
  tyre: TyreCompoundId,
  penalty = 0,
): CarPose {
  const t = telemetry;
  return {
    position: [t.position.x, t.position.y, t.position.z],
    orientation: [t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w],
    velocity: [t.velocity.x, t.velocity.y, t.velocity.z],
    yaw: Math.max(-18, Math.min(18, t.angularVelocity.y)),
    steer: t.steerInput, rpm: t.rpm, throttle: t.throttle, brake: t.brake, gear: t.gear,
    trackS: t.trackS, raceS, offset: t.trackOffset, lap, crossed,
    wheels: t.wheels.map(wheel => Math.max(-550, Math.min(550, wheel.angularVelocity))) as CarPose['wheels'],
    travel: t.wheels.map(wheel => Math.max(-0.15, Math.min(0.15, wheel.suspensionCompression))) as CarPose['travel'],
    slip: t.wheels.map(wheel => Math.min(2, Math.max(Math.abs(wheel.slipRatio), 2 * Math.abs(wheel.slipAngleRad)))) as CarPose['slip'],
    slipWork: t.wheels.map(wheel => Math.max(0, Math.min(120_000, wheel.slipPowerW ?? 0))) as CarPose['slipWork'],
    steerAngle: Math.max(-0.75, Math.min(0.75, t.steerAngleRad)),
    contacts: t.wheels.reduce((mask, wheel, index) => mask | (Number(wheel.grounded) << index), 0),
    tyre, limiter: t.pitLimiterActive, bottoming: t.bottomingOut,
    engine: t.combustionThrottle === undefined ? undefined :
      [t.combustionThrottle, t.ignitionFraction ?? 1, Math.max(-2000, Math.min(2000, t.engineTorqueNm)), t.clutch],
    crush: t.damage.panels.some(Boolean)
      ? [...t.damage.panels, ...t.damage.suspension].map(value => Math.round(32 * value)) : undefined,
    brakeTemps: t.wheels.map(wheel => Math.round(wheel.brakeTempC)) as CarPose['brakeTemps'],
    ...(penalty > 0 ? { penalty: Math.round(penalty) } : {}),
  };
}

class RoomError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

async function request(body: object, keepalive = false): Promise<RoomState> {
  let response: Response;
  try {
    response = await fetch('/multiplayer', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), keepalive, signal: AbortSignal.timeout(4000),
    });
  } catch {
    throw new RoomError('Unable to reach the multiplayer server.', 0);
  }
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new RoomError('Open Limitline through the multiplayer host address to connect.', 503);
  }
  const payload = await response.json();
  if (!response.ok) throw new RoomError(payload.error ?? 'Unable to connect to the room.', response.status);
  return payload;
}

export class MultiplayerClient {
  public state: RoomState;
  public startTime = Infinity;
  public lastReply = performance.now();
  public connected = true;
  private closed = false;
  private pending = 0;
  private poseSequence = 0;
  private nextRequest = 0;
  private commandPending = false;
  private pose?: CarPose;
  private ready = false;
  private readonly token: string;
  private timer: number;
  private live?: WebSocket;
  private liveReply?: number;
  private liveOpenedAt = 0;
  private tryLiveAt = 0;
  private nextLivePose = 0;
  private lastLiveSequence = 0;
  private nextPing = 0;
  private clockOffset?: number;
  private bestRoundTripMs = Infinity;
  private lastClockUpdate = -Infinity;

  public get liveUpdates(): boolean { return this.liveReply !== undefined; }

  public serverTimeAt(now: number): number {
    return now + (this.clockOffset ?? this.state.now - this.lastReply);
  }

  private constructor(state: RoomState, initialSentAt?: number) {
    this.state = state;
    this.token = state.token!;
    if (initialSentAt !== undefined) {
      this.measureClock(state.now, initialSentAt, this.lastReply);
    }
    this.timer = window.setInterval(() => this.updateConnection(), 16);
    window.addEventListener('pagehide', this.leave);
  }

  public static async enter(action: 'host' | 'join', name: string, code: string,
    carId: VehiclePhysicalSpec['id'], rules?: RoomRules): Promise<MultiplayerClient> {
    const sentAt = performance.now();
    return new MultiplayerClient(await request({ action, name, code, carId, ...rules }), sentAt);
  }

  private measureClock(serverNow: number, sentAt: number, receivedAt: number): void {
    const roundTrip = receivedAt - sentAt;
    const expired = receivedAt - this.lastClockUpdate > 15000;
    if (expired || roundTrip <= this.bestRoundTripMs + 6) {
      this.bestRoundTripMs = expired ? roundTrip : Math.min(roundTrip, this.bestRoundTripMs + 1);
      this.clockOffset = serverNow - (sentAt + receivedAt) / 2;
      this.lastClockUpdate = receivedAt;
    }
  }

  private accept(state: RoomState, sentAt?: number): void {
    if (this.closed || (state.revision ?? state.now) <= (this.state.revision ?? this.state.now)) return;
    this.state = state;
    this.lastReply = performance.now();
    if (sentAt !== undefined) this.measureClock(state.now, sentAt, this.lastReply);
    this.connected = true;
    if (state.startAt !== null && this.startTime === Infinity) {
      this.startTime = this.lastReply + state.startAt - this.serverTimeAt(this.lastReply);
    }
  }

  public publish(pose: CarPose): void {
    this.pose = pose;
    this.poseSequence++;
  }

  private updateConnection(): void {
    if (this.closed) return;
    const now = performance.now();
    if (this.state.startAt !== null) {
      if (!this.live && now >= this.tryLiveAt) this.openLive(now);
      if (this.live && now - (this.liveReply ?? this.liveOpenedAt) > 2500) this.closeLive(now);
      if (this.live?.readyState === WebSocket.OPEN && this.liveUpdates) {
        if (now >= this.nextLivePose && this.live.bufferedAmount === 0) {
          this.nextLivePose = Math.max(now + 1, this.nextLivePose + 1000 / 30);
          const ping = now >= this.nextPing ? now : undefined;
          if (ping !== undefined) this.nextPing = now + 1800;
          if ((this.pose && this.poseSequence !== this.lastLiveSequence) || ping !== undefined) {
            this.live.send(JSON.stringify({ pose: this.pose, sequence: this.pose ? this.poseSequence : undefined, ping }));
            this.lastLiveSequence = this.poseSequence;
          }
        }
        return;
      }
    }
    void this.poll();
  }

  private openLive(now: number): void {
    if (typeof WebSocket === 'undefined') { this.tryLiveAt = Infinity; return; }
    const url = new URL('/multiplayer/live', location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = this.live = new WebSocket(url);
    this.liveOpenedAt = now;
    this.lastLiveSequence = 0;
    socket.onopen = () => {
      if (this.live !== socket) return;
      const ping = performance.now();
      this.nextLivePose = ping;
      this.nextPing = ping + 1800;
      socket.send(JSON.stringify({ code: this.state.code, token: this.token, ping }));
    };
    socket.onmessage = event => {
      if (this.live !== socket) return;
      try {
        const message = JSON.parse(event.data) as { state?: RoomState; now?: number; echo?: number };
        const receivedAt = performance.now();
        const serverNow = message.state?.now ?? message.now;
        if (serverNow === undefined) return;
        if (message.echo !== undefined) this.measureClock(serverNow, message.echo, receivedAt);
        this.liveReply = receivedAt;
        if (message.state) this.accept(message.state);
      } catch { this.closeLive(performance.now()); }
    };
    socket.onclose = () => { if (this.live === socket) this.closeLive(performance.now()); };
  }

  private closeLive(now: number): void {
    const socket = this.live;
    this.live = undefined;
    this.liveReply = undefined;
    this.tryLiveAt = now + 3000;
    this.nextRequest = 0;
    socket?.close();
  }

  private async poll(): Promise<void> {
    const sentAt = performance.now();
    const racing = this.state.startAt !== null;
    if (this.closed || this.pending >= (racing ? 2 : 1) || this.commandPending || sentAt < this.nextRequest) return;
    const interval = racing ? 50 : this.state.preparing ? 100 : 350;
    this.nextRequest = sentAt - this.nextRequest < interval ? this.nextRequest + interval : sentAt + interval;
    this.pending++;
    try {
      this.accept(await request({ action: 'sync', token: this.token, code: this.state.code, ready: this.ready,
        pose: this.pose, sequence: this.pose ? this.poseSequence : undefined }), sentAt);
    } catch (error) {
      if (error instanceof RoomError && [403, 404].includes(error.status)) this.disconnect();
      else if (performance.now() - this.lastReply > 4500) this.connected = false;
    } finally {
      this.pending--;
    }
  }

  private async change(command: { action: 'car'; carId: VehiclePhysicalSpec['id'] } | { action: 'start' } |
    { action: 'owner-unlock'; key: string } | { action: 'owner-boost'; enabled: boolean }): Promise<void> {
    this.commandPending = true;
    try {
      // Let the in-flight poll settle before applying the lobby change.
      while (this.pending && !this.closed) await new Promise(resolve => setTimeout(resolve, 25));
      if (this.closed) throw new Error('This room is closed.');
      const sentAt = performance.now();
      this.accept(await request({ ...command, token: this.token, code: this.state.code }), sentAt);
    } finally {
      this.commandPending = false;
    }
  }

  public selectCar(carId: VehiclePhysicalSpec['id']): Promise<void> { return this.change({ action: 'car', carId }); }
  public start(): Promise<void> { return this.change({ action: 'start' }); }
  public unlockOwner(key: string): Promise<void> { return this.change({ action: 'owner-unlock', key }); }
  public setOwnerBoost(enabled: boolean): Promise<void> { return this.change({ action: 'owner-boost', enabled }); }

  public async readyForStart(): Promise<void> {
    this.ready = true;
    this.nextRequest = 0;
    void this.poll();
    while (this.startTime === Infinity) {
      if (this.closed) throw new Error('Lost connection while preparing the grid.');
      if (!this.state.preparing) throw new Error('The host returned to the lobby while preparing.');
      await new Promise(resolve => setTimeout(resolve, 80));
    }
  }

  private disconnect(): void {
    this.closed = true;
    this.connected = false;
    this.closeLive(performance.now());
    window.clearInterval(this.timer);
    window.removeEventListener('pagehide', this.leave);
  }

  public readonly leave = (): void => {
    if (this.closed) return;
    this.disconnect();
    void request({ action: 'leave', token: this.token, code: this.state.code }, true).catch(() => {});
  };
}
