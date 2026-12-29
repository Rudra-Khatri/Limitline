import { clamp, smoothstep } from '../core/math';
import type { ControlSettings, VehicleTelemetry } from '../core/types';
import { DigitalDrive } from './gtSteering';

export type AnalogTouch = 'steer' | 'throttle' | 'brake';
type Source = 'idle' | 'keyboard' | 'touch' | 'tilt' | 'mouse' | 'gamepad';

export function touchPedalMode(settings: Pick<ControlSettings, 'touchPedals' | 'gtKeyboardSteering'>) {
  return settings.touchPedals ?? settings.gtKeyboardSteering ?? 'progressive';
}

export function touchAxis(axis: AnalogTouch, fraction: number, mode: 'classic' | 'progressive' = 'progressive') {
  if (axis !== 'steer' && mode === 'classic') return 1;
  return axis === 'steer' ? clamp(2 * fraction - 1, -1, 1) : clamp(1 - fraction, 0, 1);
}

/** Smooth center precision curve for touch steering sliders while keeping exact full lock at bar edges. */
export function touchSteerCurve(raw: number, exponent = 1.55, deadZone = 0.025) {
  if (!Number.isFinite(raw) || Math.abs(raw) <= deadZone) return 0;
  const exp = clamp(exponent, 1, 2.2);
  return Math.sign(raw) * clamp((Math.abs(raw) - deadZone) / (1 - deadZone), 0, 1) ** exp;
}

export function stickCurve(raw: number, deadZone = .06, exponent = 1.6) {
  if (!Number.isFinite(raw) || Math.abs(raw) <= deadZone) return 0;
  return Math.sign(raw) * clamp((Math.abs(raw) - deadZone) / (1 - deadZone), 0, 1) ** exponent;
}

export function keyboardLock(request: number, direction: number, speed: number, car?: VehicleTelemetry) {
  // The mechanical rack already limits wheel travel. Only taper sustained
  // digital lock, leaving the initial response of a short tap intact.
  const limit = 1 - .13 * smoothstep(45, 80, speed);
  let bias = 0;
  if (car && direction * request > 0 && speed > 3) {
    const [fl, fr, rl, rr] = car.wheels;
    const rear = (rl.slipAngleRad + rr.slipAngleRad) * .5;
    const front = (fl.slipAngleRad + fr.slipAngleRad) * .5;
    if (rl.grounded && rr.grounded && rear * direction < 0) {
      const excess = Math.abs(rear) - Math.abs(front);
      bias = .085 * smoothstep(.035, .18, excess) * smoothstep(0, .22, Math.abs(request));
    }
  }
  return clamp(request + direction * bias, -limit, limit);
}

export class InputConditioner {
  readonly digital = new DigitalDrive();
  source: Source = 'idle';
  readonly touch = { steer: 0, throttle: 0, brake: 0 };
  private prevStick = 0;
  private prevGas = 0;
  private prevBrake = 0;
  private lastPulse = -Infinity;
  private impact = 0;
  private landingUntil = -Infinity;
  private actuator?: GamepadHapticActuator;
  private lastMobileVibe = -Infinity;
  private lastMobileGear?: number;
  private lastMobileLimiter?: boolean;
  private lastMobileImpact?: VehicleTelemetry['impact'];

  use(source: Source) {
    if (source === this.source) return;
    if (this.source === 'gamepad') this.stopRumble();
    this.source = source;
    this.digital.reset();
  }

  setTouch(axis: AnalogTouch, value: number) {
    this.use('touch');
    this.touch[axis] = clamp(value, axis === 'steer' ? -1 : 0, 1);
  }

  samplePad(steer: number, gas: number, brake: number, pressed: boolean) {
    // A release or a stationary controller must not reclaim the controls.
    // Compare against the last significant sample so slow, precise movements accumulate.
    const moved = steer !== 0 && (this.prevStick === 0 || Math.abs(steer - this.prevStick) > .004);
    const accelerated = gas > 0 && (!this.prevGas || Math.abs(gas - this.prevGas) > .004);
    const braked = brake > 0 && (!this.prevBrake || Math.abs(brake - this.prevBrake) > .004);
    if (pressed || moved || accelerated || braked) this.use('gamepad');
    if (moved || !steer) this.prevStick = steer;
    if (accelerated || !gas) this.prevGas = gas;
    if (braked || !brake) this.prevBrake = brake;
  }

  step(direction: number, gas: number, brake: number, dt: number, speed: number,
    settings: ControlSettings, progressive: boolean, car?: VehicleTelemetry) {
    const request = this.digital.step(direction, gas, brake, settings.inputSmoothing, dt,
      progressive ? speed : undefined, settings.steerSensitivity);
    return progressive ? keyboardLock(request, direction, speed, car) : request;
  }

  feedback(car: VehicleTelemetry, pad: Gamepad | null, settings: ControlSettings, now: number) {
    if (!settings.vibration) return;
    if (this.source === 'touch' || this.source === 'tilt') {
      this.mobileHaptics(car, settings, now);
      return;
    }
    if (!pad || this.source !== 'gamepad') return;
    let load = 0, slip = 0, kerb = 0;
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i];
      if (!w.grounded) continue;
      load += w.normalLoadN;
      slip = Math.max(slip, smoothstep(1100, 30000, w.slipPowerW ?? 0));
      kerb = Math.max(kerb, (w.kerbImpulse ?? 0) * Math.min(1, w.normalLoadN / 3200));
    }
    this.impact = Math.max(this.impact, kerb);
    // Suspension load peaks a few ticks after initial contact.
    if (load === 0) this.landingUntil = now + 110;
    else if (now < this.landingUntil) {
      this.impact = Math.max(this.impact, smoothstep(1.35, 3, load / (car.totalMassKg * 9.81)));
    }
    const abs = (car.absRelease ?? 0) * (.55 + .45 * Math.sin(now * .077));
    const weak = clamp(Math.max(slip * .7, abs, Math.sqrt(kerb) * .78) * settings.ffbStrength, 0, 1);
    const strong = clamp(this.impact * settings.ffbStrength, 0, 1);
    if (now - this.lastPulse < 32 || Math.max(weak, strong) < .025) return;
    this.lastPulse = now;
    this.impact = 0;
    try {
      const actuator = pad.vibrationActuator;
      if (typeof actuator?.playEffect !== 'function') return;
      this.actuator = actuator;
      void actuator.playEffect('dual-rumble', { duration: 43, weakMagnitude: weak, strongMagnitude: strong })?.catch(ignore);
    } catch { /* Some browsers expose an inactive actuator. */ }
  }

  private mobileHaptics(car: VehicleTelemetry, settings: ControlSettings, now: number) {
    const prevGear = this.lastMobileGear;
    const prevLimiter = this.lastMobileLimiter;
    this.lastMobileGear = car.gear;
    this.lastMobileLimiter = car.pitLimiterActive;
    const strength = clamp(settings.ffbStrength, 0, 1);
    if (strength <= 0.05 || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    if (now - this.lastMobileVibe < 65) return;

    let pattern: number | number[] | undefined;
    const hit = car.impact;
    if (hit && hit !== this.lastMobileImpact && car.time - hit.time < 0.12) {
      this.lastMobileImpact = hit;
      const energy = 0.5 * hit.normalImpulseNs * hit.closingSpeedMs;
      if (energy > 8000) {
        pattern = Math.round(clamp(16 + Math.sqrt(energy / 12000) * 14, 16, 45) * strength);
      }
    }
    if (!pattern && prevLimiter !== undefined && car.pitLimiterActive !== prevLimiter) {
      pattern = [10, 28, 10];
    } else if (!pattern && prevGear !== undefined && prevGear > 0 && car.gear > 0 && car.gear !== prevGear) {
      pattern = Math.round((car.gear < prevGear ? 18 : 13) * Math.max(0.65, strength));
    } else if (!pattern) {
      let kerb = 0;
      for (let i = 0; i < 4; i++) {
        const w = car.wheels[i];
        if (!w.grounded) continue;
        kerb = Math.max(kerb, (w.kerbImpulse ?? 0) * Math.min(1, w.normalLoadN / 3200));
      }
      if (kerb > 0.42) pattern = Math.round(clamp(8 + kerb * 14 * strength, 8, 24));
    }
    if (!pattern) return;
    this.lastMobileVibe = now;
    try { navigator.vibrate(pattern); } catch { /* Unsupported or blocked by browser gesture policy. */ }
  }

  stopRumble() {
    try { void this.actuator?.reset?.()?.catch(ignore); } catch { /* Disconnected. */ }
    this.actuator = undefined;
    this.landingUntil = -Infinity;
    this.impact = 0;
    this.lastPulse = -Infinity;
    this.lastMobileVibe = -Infinity;
    this.lastMobileGear = undefined;
    this.lastMobileLimiter = undefined;
    this.lastMobileImpact = undefined;
  }

  reset() {
    this.stopRumble();
    this.source = 'idle';
    this.digital.reset();
    this.prevStick = this.prevGas = this.prevBrake = 0;
    this.touch.steer = this.touch.throttle = this.touch.brake = 0;
  }
}

function ignore() {}
