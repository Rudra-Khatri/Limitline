import { afterEach, expect, it, vi } from 'vitest';
import { InputConditioner, keyboardLock, stickCurve, touchAxis, touchPedalMode, touchSteerCurve } from '../src/input/inputConditioner';
import { getDefaultControlSettings, InputManager } from '../src/input/inputManager';
import { VehiclePhysics } from '../src/physics/vehiclePhysics';

afterEach(() => vi.unstubAllGlobals());

it('remaps the entire live stick range symmetrically outside six percent', () => {
  for (const sign of [-1, 1]) {
    expect(stickCurve(sign * .06)).toBe(0);
    expect(stickCurve(sign * .061) * sign).toBeGreaterThan(0);
    expect(stickCurve(sign * .53)).toBeCloseTo(sign * .5 ** 1.6);
    expect(stickCurve(sign)).toBe(sign);
  }
});

it('only biases a deliberate countersteer tap during rear slip', () => {
  const car = new VehiclePhysics().telemetry;
  for (const wheel of car.wheels.slice(2)) Object.assign(wheel, { grounded: true, slipAngleRad: -.24 });
  expect(keyboardLock(1, 1, 80)).toBeLessThan(keyboardLock(1, 1, 15));
  expect(keyboardLock(.2, 1, 15, car)).toBeGreaterThan(.2);
  expect(keyboardLock(-.2, -1, 15, car)).toBe(-.2);
  expect(keyboardLock(0, 0, 15, car)).toBe(0);
});

it('keeps classic pedals fully pressed at any height without affecting steering', () => {
  for (const axis of ['throttle', 'brake'] as const) {
    for (const fraction of [0, .25, .5, .75, 1]) {
      expect(touchAxis(axis, fraction, 'classic')).toBe(1);
      expect(touchAxis(axis, fraction, 'progressive')).toBe(1 - fraction);
    }
  }
  expect(touchAxis('steer', .25, 'classic')).toBe(-.5);
});

it('inherits the previous mode until the phone pedal preference is set', () => {
  expect(touchPedalMode({})).toBe('progressive');
  expect(touchPedalMode({ gtKeyboardSteering: 'classic' })).toBe('classic');
  expect(touchPedalMode({ gtKeyboardSteering: 'classic', touchPedals: 'progressive' })).toBe('progressive');
});

it('preserves simultaneous analog controls across fixed ticks and ignores stale devices', () => {
  const buttons = Array.from({ length: 17 }, () => ({ value: 0 }));
  const pad = { index: 0, id: 'Xbox', connected: true, mapping: 'standard', axes: [.53, 0, 0, 0], buttons };
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const input = new InputManager(getDefaultControlSettings());
  const read = () => {
    const { controls } = input.poll(1 / 60);
    input.stepGtControls(controls, 1 / 240, 30);
    return controls;
  };
  buttons[6].value = .02;
  buttons[7].value = .73;
  expect(read()).toMatchObject({ throttle: .73, brake: .02 });
  expect(read().steer).toBeCloseTo(.5 ** 1.6);
  input.setTouchAxis('steer', touchAxis('steer', .25));
  input.setTouchAxis('brake', touchAxis('brake', .75));
  input.setTouchAxis('throttle', touchAxis('throttle', -.2));
  expect(read()).toMatchObject({ steer: -.5, brake: .25, throttle: 1 });
  input.releaseTouchAxis('throttle');
  expect(read()).toMatchObject({ steer: -.5, brake: .25, throttle: 0 });
  window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyD' }));
  expect(read().steer).toBeGreaterThan(0);
  expect(input.driveInput).toBe('keyboard');
  pad.axes[0] = -1;
  expect(read().steer).toBe(-1);
  input.releaseTouchAxis('steer');
  expect(read().steer).toBe(-1);
  window.dispatchEvent(new Event('blur'));
  expect(input.driveInput).toBe('idle');
  input.dispose();
});

it('pulses separate motors for slip, ABS, kerbs and landing and tolerates missing actuators', () => {
  const c = new InputConditioner();
  const car = new VehiclePhysics().telemetry;
  car.totalMassKg = 1300;
  const settings = getDefaultControlSettings();
  c.use('gamepad');
  const w = car.wheels[0];
  Object.assign(w, { grounded: true, normalLoadN: 4000, slipPowerW: 43000 });
  const feedback = (pad: unknown, now: number) => c.feedback(car, pad as Gamepad, settings, now);
  feedback({}, 0);
  feedback({ get vibrationActuator() { throw Error(); } }, 50);
  feedback({ vibrationActuator: { playEffect: () => Promise.reject(Error()) } }, 100);
  const actuator = { playEffect: vi.fn(), reset: vi.fn() };
  const pad = { vibrationActuator: actuator };
  feedback(pad, 150);
  expect(actuator.playEffect).toHaveBeenCalledWith('dual-rumble', expect.objectContaining({ weakMagnitude: .7 * settings.ffbStrength, strongMagnitude: 0 }));
  w.slipPowerW = 0;
  w.kerbImpulse = .9;
  car.absRelease = 1;
  feedback(pad, 200);
  expect(actuator.playEffect.mock.calls[1][1].strongMagnitude).toBeGreaterThan(.5);
  expect(actuator.playEffect.mock.calls[1][1].weakMagnitude).toBeGreaterThan(0);
  for (const wheel of car.wheels) wheel.grounded = false;
  car.absRelease = 0;
  feedback(pad, 250);
  for (const wheel of car.wheels) Object.assign(wheel, { grounded: true, normalLoadN: 9800, kerbImpulse: 0 });
  feedback(pad, 300);
  expect(actuator.playEffect.mock.calls[2][1].strongMagnitude).toBeGreaterThan(.6);
  c.reset();
  expect(actuator.reset).toHaveBeenCalledOnce();
});

it('applies a smooth center precision curve to touch steering while preserving full lock', () => {
  expect(touchSteerCurve(0)).toBe(0);
  expect(touchSteerCurve(0.02)).toBe(0);
  expect(touchSteerCurve(-0.02)).toBe(0);
  expect(touchSteerCurve(0.5)).toBeGreaterThan(0);
  expect(touchSteerCurve(0.5)).toBeLessThan(0.5);
  expect(touchSteerCurve(-0.5)).toBeCloseTo(-touchSteerCurve(0.5), 8);
  expect(touchSteerCurve(1)).toBe(1);
  expect(touchSteerCurve(-1)).toBe(-1);
});

it('emits rate-limited mobile haptic ticks on touch shifts, limiter toggles, and heavy kerbs', () => {
  const vibrate = vi.fn(() => true);
  vi.stubGlobal('navigator', { vibrate });
  const c = new InputConditioner();
  const car = new VehiclePhysics().telemetry;
  const settings = getDefaultControlSettings();
  c.use('keyboard');
  car.gear = 2;
  c.feedback(car, null, settings, 100);
  car.gear = 3;
  c.feedback(car, null, settings, 200);
  expect(vibrate).not.toHaveBeenCalled();

  c.use('touch');
  car.gear = 2;
  c.feedback(car, null, settings, 300);
  car.gear = 3;
  c.feedback(car, null, settings, 400);
  expect(vibrate).toHaveBeenCalledTimes(1);
  expect(vibrate).toHaveBeenLastCalledWith(expect.any(Number));

  // Rate limit blocks immediate repeat within 65ms.
  car.gear = 4;
  c.feedback(car, null, settings, 430);
  expect(vibrate).toHaveBeenCalledTimes(1);

  // Pit limiter toggle emits double tick.
  car.pitLimiterActive = true;
  c.feedback(car, null, settings, 520);
  expect(vibrate).toHaveBeenLastCalledWith([10, 28, 10]);

  // Heavy kerb strike emits bump tick.
  car.wheels[0].grounded = true;
  car.wheels[0].normalLoadN = 3600;
  car.wheels[0].kerbImpulse = 0.85;
  c.feedback(car, null, settings, 620);
  expect(vibrate).toHaveBeenCalledTimes(3);

  // Disabled vibration skips haptics.
  car.wheels[0].kerbImpulse = 0.9;
  c.feedback(car, null, { ...settings, vibration: false }, 720);
  expect(vibrate).toHaveBeenCalledTimes(3);
  c.reset();
});
