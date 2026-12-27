import { clamp } from '../core/math';

export const DEFAULT_TILT_RANGE = 28;
const RADIANS = Math.PI / 180;

type OrientationAPI = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

function screenAngle(): number {
  return (window.screen.orientation?.angle ?? window.orientation ?? 0) * RADIANS;
}

/** Steering roll from the projection of world up into the screen plane. */
export function screenRoll(beta: number, gamma: number, angle: number): number | null {
  const x = -Math.cos(beta * RADIANS) * Math.sin(gamma * RADIANS);
  const y = Math.sin(beta * RADIANS);
  if (Math.hypot(x, y) < 0.22) return null;
  const right = x * Math.cos(angle) - y * Math.sin(angle);
  const up = x * Math.sin(angle) + y * Math.cos(angle);
  return Math.atan2(-right, up);
}

export class TiltSteering {
  private enabled = false;
  private waitingSince = 0;
  private hasReading = false;
  private orientation = NaN;
  private neutral?: number;
  private roll = 0;
  public calibration = 0;

  public async requestPermission(): Promise<'granted' | 'denied' | 'unavailable'> {
    const api = window.DeviceOrientationEvent as OrientationAPI | undefined;
    if (!window.isSecureContext || !api) return 'unavailable';
    try {
      return api.requestPermission ? await api.requestPermission() : 'granted';
    } catch {
      return 'denied';
    }
  }

  public setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    this.reset();
    if (enabled) {
      window.addEventListener('deviceorientation', this.onOrientation, { passive: true });
      document.addEventListener('visibilitychange', this.reset);
    } else {
      window.removeEventListener('deviceorientation', this.onOrientation);
      document.removeEventListener('visibilitychange', this.reset);
    }
  }

  public reset = (): void => {
    this.neutral = undefined;
    this.calibration++;
    this.hasReading = false;
    this.waitingSince = performance.now();
  };

  public center(): void {
    this.neutral = this.ready ? this.roll : undefined;
    this.calibration++;
  }

  private get ready(): boolean {
    // A held angle is still valid when the browser only emits changes in orientation.
    return this.enabled && this.hasReading && this.orientation === screenAngle();
  }

  public get status(): 'waiting' | 'ready' | 'unavailable' {
    if (this.ready) return 'ready';
    return this.enabled && performance.now() - this.waitingSince < 1600 ? 'waiting' : 'unavailable';
  }

  public sample(rangeDeg: number): number | null {
    if (!this.ready || this.neutral === undefined) return null;
    const relative = this.roll - this.neutral;
    const angle = Math.atan2(Math.sin(relative), Math.cos(relative)) / RADIANS;
    const proportion = clamp((Math.abs(angle) - 2) / (clamp(rangeDeg, 15, 50) - 2), 0, 1);
    return Math.sign(angle) * proportion ** 1.18;
  }

  private readonly onOrientation = (event: DeviceOrientationEvent): void => {
    if (document.hidden) return;
    if (event.beta === null || event.gamma === null || !Number.isFinite(event.beta) || !Number.isFinite(event.gamma)) {
      this.hasReading = false;
      return;
    }
    const angle = screenAngle();
    if (this.orientation !== angle) {
      this.orientation = angle;
      this.reset();
    }
    const roll = screenRoll(event.beta, event.gamma, angle);
    if (roll === null) {
      this.hasReading = false;
      return;
    }
    this.roll = roll;
    this.neutral ??= roll;
    this.hasReading = true;
  };
}
