import { LONG_AXIS } from '../physics/contactMetrics';
import { clamp, smoothstep } from '../core/math';
import type { WheelTelemetry } from '../core/types';
import { GT_RESPONSE as tune } from '../physics/gtResponse';

// A driver aid only. The rack may unwind an excessive request but cannot
// choose a direction, steer on release or affect chassis velocity.
export function limitFrontSlip(request: number, speed: number, wheels: WheelTelemetry[], strength: number): number {
  if (!strength || !request || speed < 6) return request;
  const sign = Math.sign(request);
  let excess = 0, load = 0;
  for (let i = 0; i < 2; i++) {
    const w = wheels[i];
    if (!w.grounded || w.normalLoadN <= 0) continue;
    const longitudinal = Math.min(1, Math.abs(w.longForceN) / Math.max(1, LONG_AXIS * w.normalLoadN * w.effectiveMu));
    const budget = tune.frontSlipRad * Math.sqrt(1 - 0.8 * longitudinal ** 2);
    const projected = sign * (request - w.steerAngleRad + (w.contactSlipRad ?? w.slipAngleRad));
    excess += w.normalLoadN * Math.max(0, projected - budget);
    load += w.normalLoadN;
  }
  return request - sign * Math.min(Math.abs(request), excess / Math.max(1, load)) * strength * smoothstep(6, 17, speed);
}

export function gtRackRate(request: number, current: number, speed: number, digital: boolean, wheels: WheelTelemetry[]): number {
  if (request * current < 0) return digital ? tune.rackReverseHz : tune.analogReverseHz;
  const returning = Math.abs(request) <= Math.abs(current);
  const fastRack = digital ? smoothstep(38, 52, speed) : 0;
  const applyRate = digital ? tune.rackApplyHz + 28 * fastRack : tune.analogApplyHz;
  const rate = returning ? (digital ? tune.rackReturnHz : tune.analogReturnHz)
    : 22 + (applyRate - 22) * smoothstep(5, 25, speed);
  if (!digital) return rate;
  // Previous tick's pneumatic trail resists winding on lock and helps unwind it.
  // Keep full travel and leave deliberate changes of direction unrestricted.
  let torque = 0;
  for (let i = 0; i < 2; i++) {
    if (wheels[i].grounded) torque += wheels[i].aligningTorqueNm ?? 0;
  }
  const effort = clamp(torque * Math.sign(request - current) / tune.rackReferenceNm, -1, 1)
    * smoothstep(3, 12, speed);
  // Let the rack average short pulses around partial lock. Keep a
  // committed turn, a reversal and the final return to centre direct.
  const pulse = smoothstep(14, 28, speed) * (1 - smoothstep(0.026, 0.050, Math.abs(request)))
    * smoothstep(0.0005, 0.004, Math.abs(request)) * smoothstep(0.005, 0.011, Math.abs(current));
  const response = rate * (1 - 0.54 * pulse);
  return response * (1 + effort * (effort > 0 ? tune.rackRecovery : tune.rackResistance));
}

export class DigitalDrive {
  private reversing = false;
  steer = 0;
  throttle = 0;
  brake = 0;

  reset() {
    this.steer = this.throttle = this.brake = 0;
    this.reversing = false;
  }

  // Adapted from GT3Keyboard. The selected profile owns a single virtual
  // steering axis. The vehicle still sets the mechanical range and rack rate.
  step(direction: number, throttle: number, brake: number, smoothing: number, dt: number,
    progressiveSpeedMs?: number, sensitivity = 1): number {
    const fast = progressiveSpeedMs === undefined ? 0 : smoothstep(31, 67, Math.abs(progressiveSpeedMs));
    const apply = tune.keyApplyHz * (1 - 0.5 * clamp(smoothing, 0, 1));
    if (!direction || progressiveSpeedMs === undefined) this.reversing = false;
    if (progressiveSpeedMs === undefined) {
      const rate = !direction ? tune.keyReturnHz : direction * this.steer < 0 ? tune.keyReverseHz : apply;
      this.steer += (direction - this.steer) * (1 - Math.exp(-dt * rate));
    } else if (!direction) {
      // A brief gap under sustained lock should trim the arc. Once the
      // axis comes off its shoulder, unwind promptly with no hold timer.
      const loaded = smoothstep(0.52, 0.86, Math.abs(this.steer)) * smoothstep(16, 36, Math.abs(progressiveSpeedMs));
      const tau = 1 / tune.keyReturnHz + 0.025 * fast + 0.21 * loaded;
      this.steer *= Math.exp(-dt / tau);
      if (Math.abs(this.steer) < 1e-5) this.steer = 0;
    } else {
      let remaining = dt;
      if (direction * this.steer < 0) {
        // A deliberate reversal spends at most 14 ms clearing the old
        // command, then gets a faster initial movement across centre.
        this.reversing = this.reversing || Math.abs(this.steer) > 0.45;
        const clear = Math.abs(this.steer) * 0.014;
        this.steer = clear <= dt ? 0 : this.steer + direction * dt / 0.014;
        remaining = Math.max(0, dt - clear);
      }
      // Keep brief taps calm (<= 100 ms stays on the gentle base slope), then accelerate
      // smoothly once committed past 0.41 so 200–240 km/h reaches 95% lock in ~180–240 ms
      // while leaving low/medium-speed behavior and release damping smooth.
      const committed = smoothstep(0.41, 0.52, Math.abs(this.steer));
      const baseRate = apply / (1 + fast);
      const rate = this.reversing
        ? apply * 1.85
        : baseRate + (apply * (1 + 3.6 * fast) - baseRate) * committed * smoothstep(0.05, 0.55, fast);
      this.steer += (direction - this.steer) * -Math.expm1(-remaining * rate);
      if (this.steer * direction >= 0.5) this.reversing = false;
    }
    this.throttle += (throttle - this.throttle) * (1 - Math.exp(-dt * (throttle ? tune.throttleApplyHz : tune.throttleReleaseHz)));
    // A short initial squeeze avoids hitting the front axle with the full
    // pressure rate on the first tick.
    const turning = smoothstep(0.12, 0.65, Math.abs(this.steer));
    // A brief tap mid-corner trims speed. A held key still reaches full
    // pressure, and straight-line braking retains its original response.
    const brakeRate = tune.brakeInitialHz + (tune.brakeApplyHz - tune.brakeInitialHz) * smoothstep(0, 0.42, this.brake);
    const brakeApply = brakeRate * (1 - 0.58 * turning * (1 - smoothstep(0.45, 0.85, this.brake)));
    // Trail off a firm pedal while turning, but clear residual pressure
    // quickly when the driver switches to power.
    const trail = turning * smoothstep(0.08, 0.45, this.brake);
    const release = throttle ? 64 : tune.brakeReleaseHz * (1 - 0.67 * trail);
    this.brake += (brake - this.brake) * (1 - Math.exp(-dt * (brake ? brakeApply : release)));
    if (!brake && this.brake < 0.005) this.brake = 0;
    // Blend sensitivity and high-speed progression in one monotone curve.
    const slope = clamp(sensitivity, 0, 2) * (1 - 0.75 * fast);
    return this.steer * (1 + (slope - 1) * (1 - Math.abs(this.steer)));
  }
}

// Preserve mechanical travel for hairpins, with a smaller first movement
// around centre and a digital reserve at medium and high speed.
export function gtRoadWheelRequest(input: number, maxLock: number, speed: number, forward: number,
  digital: boolean, wheels: WheelTelemetry[], brake = 0) {
  const centre = smoothstep(5, 25, forward) * (1 - smoothstep(0.12, 0.68, Math.abs(input)));
  let angle = input * maxLock * (1 - tune.centreReduction * centre);
  if (digital) {
    // Keep quick taps precise, release more of the travel for a committed turn.
    const held = smoothstep(0.65, 0.97, Math.abs(input));
    const outside = wheels[input > 0 ? 0 : 1];
    // A held key can use more travel while the loaded front tyre is below
    // its shoulder. Fade the extra lock before the tyre starts scrubbing.
    const slip = Math.abs(outside.slipAngleRad);
    const spare = outside.grounded ? 1 - smoothstep(0.042, 0.065, slip) : 0;
    // Keep brief mid-speed taps composed while giving held turns near-gamepad lock.
    const lowMidTrim = 0.11 - 0.065 * held;
    angle *= 1 - lowMidTrim * smoothstep(9, 16, speed) * (1 - smoothstep(27, 45, speed))
      - tune.fastReserve * smoothstep(38, 49, speed);
    angle *= 1 + tune.extraTravel * held * spare * smoothstep(10, 20, forward);
    angle *= 1 - tune.midReserve * smoothstep(15, 25, forward) * (1 - smoothstep(35, 48, forward));
  }
  // Recover a little lock on committed turns while the loaded front
  // tyre is still below peak slip. Leave taps and countersteer alone.
  const loaded = wheels[input > 0 ? 0 : 1];
  if (brake > 0 && loaded.grounded && input * loaded.steerAngleRad >= 0) {
    const spare = 1 - smoothstep(0.048, 0.095, Math.abs(loaded.contactSlipRad ?? loaded.slipAngleRad));
    angle *= 1 + 0.05 * smoothstep(0, 0.45, brake) * spare * smoothstep(0.45, 0.95, Math.abs(input)) * smoothstep(10, 23, forward);
  }
  return angle;
}

// At large sideslip, partial countersteer must first reach the contact
// velocity direction. The remaining travel generates the opposing force.
export function gtCounterLock(input: number, frontSlip: number, mechanicalLimit: number) {
  const amount = Math.abs(input);
  return Math.sign(input) * Math.min(mechanicalLimit,
    Math.abs(frontSlip) * smoothstep(0, 0.65, amount) + amount * tune.counterTravelRad);
}
