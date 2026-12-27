import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDefaultControlSettings, getInitialControlSettings, InputManager } from '../src/input/inputManager';

afterEach(() => vi.unstubAllGlobals());

it('clears held keys, filtered pedals and queued touch commands at a pause boundary', () => {
  const browser = new EventTarget();
  vi.stubGlobal('window', browser);
  vi.stubGlobal('navigator', { getGamepads: () => [] });
  const input = new InputManager(getDefaultControlSettings());
  browser.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }));
  input.setTouchControl('steerRight', true);
  expect(input.poll(0.1).controls.throttle).toBeGreaterThan(0);
  input.setTouchControl('pitLimiter', true);
  input.releaseDrivingControls();
  browser.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW', repeat: true }));
  expect(input.poll(0.1).controls).toMatchObject({ throttle: 0, steer: 0, pitLimiterToggle: false });
  input.dispose();
});

it('holds touch pedals and steering together and queues a short shift tap', () => {
  const window = new EventTarget();
  vi.stubGlobal('window', window);
  vi.stubGlobal('navigator', { getGamepads: () => [] });
  const input = new InputManager(getDefaultControlSettings());
  input.setTouchControl('throttle', true);
  input.setTouchControl('steerRight', true);
  input.setTouchControl('shiftUp', true);
  input.setTouchControl('shiftUp', false);

  const first = input.poll(1 / 30).controls;
  expect(first.throttle).toBeGreaterThan(0);
  expect(first.steer).toBeGreaterThan(0);
  expect(first.shiftUp).toBe(true);
  expect(input.poll(1 / 30).controls.shiftUp).toBe(false);

  input.setTouchControl('pitLimiter', true);
  window.dispatchEvent(new Event('blur'));
  expect(input.poll(1 / 30).controls).toMatchObject({ throttle: 0, steer: 0, pitLimiterToggle: false });
  input.dispose();
});

it('centers tilt input and keeps steering direction across portrait and landscape', () => {
  const orientation = { angle: 0 };
  const window = Object.assign(new EventTarget(), { screen: { orientation } });
  const document = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', document);
  vi.stubGlobal('navigator', { getGamepads: () => [] });
  const input = new InputManager({ ...getDefaultControlSettings(), touchSteering: 'tilt' });
  const sample = (beta: number | null, gamma: number | null) => {
    window.dispatchEvent(Object.assign(new Event('deviceorientation'), { beta, gamma }));
    return input.poll(0.15).controls;
  };

  expect(sample(60, 0).steer).toBeCloseTo(0);
  const right = sample(60, 35);
  expect(right.steer).toBeGreaterThan(0.45);
  expect(right.steer).toBeLessThan(1);
  expect(right.keyboardSteering).toBe(false);
  input.tilt.center();
  expect(Math.abs(input.poll(0.3).controls.steer)).toBeLessThan(0.01);

  for (const [angle, gamma, rightBeta] of [[90, -60, 24], [270, 60, -24]]) {
    orientation.angle = angle;
    expect(sample(0, gamma).steer).toBeCloseTo(0);
    expect(sample(rightBeta, gamma).steer).toBeGreaterThan(0.6);
    expect(sample(-rightBeta, gamma).steer).toBeLessThan(-0.6);
  }

  expect(sample(null, null).steer).toBe(0);
  input.setTouchControl('steerLeft', true);
  expect(input.poll(0.1).controls.steer).toBeLessThan(0);
  input.dispose();
});

describe('controller detection', () => {
  it('sees a hot-plugged controller before driving and uses its analog inputs', () => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 }));
    buttons[7].value = 0.74;
    buttons[6].value = 0.41;
    const controller = { id: 'Wireless Controller', connected: true, mapping: 'standard', axes: [0.68], buttons };
    const other = { id: 'Other input device', connected: true, mapping: '', axes: [0], buttons: [] };
    const getGamepads = vi.fn().mockReturnValue([null, null]);
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('navigator', { getGamepads });
    const input = new InputManager(getDefaultControlSettings());

    expect(input.getConnectedGamepadName()).toBeNull();
    getGamepads.mockReturnValue([other, null, controller]);
    expect(input.getConnectedGamepadName()).toBe('Wireless Controller');
    expect(input.poll(1 / 60).controls).toMatchObject({ throttle: 0.74, brake: 0.41, keyboardSteering: false });
    expect(input.poll(1 / 60).controls.steer).toBeGreaterThan(0.5);

    getGamepads.mockReturnValue([null, null, { ...controller, connected: false }]);
    expect(input.getConnectedGamepadName()).toBeNull();
    expect(input.poll(1 / 60).controls.throttle).toBe(0);
    input.dispose();
  });

  it('keeps keyboard input available if the browser blocks the Gamepad API', () => {
    const window = new EventTarget();
    const key = Object.assign(new Event('keydown'), { code: 'KeyW' });
    vi.stubGlobal('window', window);
    vi.stubGlobal('navigator', {
      getGamepads() { throw new DOMException('Gamepad access blocked', 'SecurityError'); },
    });
    const input = new InputManager(getDefaultControlSettings());
    window.dispatchEvent(key);
    expect(input.getConnectedGamepadName()).toBeNull();
    expect(input.poll(1 / 60).controls.throttle).toBeGreaterThan(0);
    input.dispose();
  });

  it('maps race controls and fires session actions once per press', () => {
    const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
    const pad = { id: 'DualSense', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons };
    const set = (index: number, value = 1) => { buttons[index].value = value; };
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    const onCameraCycle = vi.fn();
    const onResetCar = vi.fn();
    const onHudToggle = vi.fn();
    const onDevTelemetryToggle = vi.fn();
    const onPauseToggle = vi.fn();
    const input = new InputManager(getDefaultControlSettings(), {
      onCameraCycle, onResetCar, onHudToggle, onDevTelemetryToggle, onPauseToggle,
    });
    input.poll(1 / 60);
    expect(input.getPrompts()).toMatchObject({ throttle: 'R2', pitLimiter: 'D-pad ↑', pause: 'Options' });

    for (const index of [5, 8, 12, 13, 14, 15]) set(index);
    pad.axes[2] = -0.8;
    expect(input.poll(1 / 60)).toMatchObject({
      controls: { shiftUp: true, shiftDown: false, pitLimiterToggle: true }, lookDirection: 'left',
    });
    input.poll(1 / 60);
    for (const callback of [onCameraCycle, onResetCar, onHudToggle, onDevTelemetryToggle]) {
      expect(callback).toHaveBeenCalledTimes(1);
    }
    set(5, 0);
    set(4);
    pad.axes[2] = 0;
    pad.axes[3] = 0.8;
    expect(input.poll(1 / 60)).toMatchObject({ controls: { shiftDown: true }, lookDirection: 'back' });

    set(9);
    input.poll(1 / 60);
    input.poll(1 / 60, false);
    expect(onPauseToggle).toHaveBeenCalledTimes(1);
    set(9, 0);
    input.poll(1 / 60, false);
    set(9);
    input.poll(1 / 60, false);
    expect(onPauseToggle).toHaveBeenCalledTimes(2);
    expect(input.getPrompts('keyboard').throttle).toBe('W');
    input.dispose();
  });

  it('switches automatic prompts back to keyboard input', () => {
    const window = new EventTarget();
    const pad = { id: 'Xbox Controller', connected: true, mapping: 'standard', axes: [0], buttons: [] };
    vi.stubGlobal('window', window);
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    const input = new InputManager(getDefaultControlSettings());
    input.poll(1 / 60);
    expect(input.getPrompts().pause).toBe('Menu');
    window.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }));
    expect(input.getPrompts().pause).toBe('Esc');
    expect(input.getPrompts('controller').pause).toBe('Menu');
    input.dispose();
  });

  it('normalizes Firefox non-standard Linux xpad controllers (split -1..1 triggers, axes 3/4 look, axes 6/7 dpad)', () => {
    const buttons = Array.from({ length: 11 }, () => ({ pressed: false, value: 0 }));
    // Linux xpad in Firefox: axes = [LX, LY, LT(-1..+1), RX, RY, RT(-1..+1), DPAD_X, DPAD_Y]
    const pad = {
      id: 'Microsoft Xbox Series S|X Controller',
      index: 0,
      connected: true,
      mapping: '',
      axes: [0, 0, -1, 0, 0, -1, 0, 0],
      buttons,
    };
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    const onPauseToggle = vi.fn();
    const onCameraCycle = vi.fn();
    const input = new InputManager(getDefaultControlSettings(), { onPauseToggle, onCameraCycle });

    // At rest, LT=-1 must NOT lock lookDirection to 'left' or apply brake/throttle!
    let res = input.poll(1 / 60, true, true);
    expect(res.lookDirection).toBe('center');
    expect(res.controls.throttle).toBe(0);
    expect(res.controls.brake).toBe(0);

    // Half-pull RT (axis 5 = 0.0 -> 50%), 75% LT (axis 2 = +0.5 -> 75%), look right (axis 3 = 0.8)
    pad.axes[5] = 0.0;
    pad.axes[2] = 0.5;
    pad.axes[3] = 0.8;
    pad.axes[6] = -1; // D-pad left -> hudToggle
    buttons[7] = { pressed: true, value: 1 }; // Linux xpad button 7 = Menu/Start (NOT throttle!)
    res = input.poll(1 / 60, true, true);
    expect(res.controls.throttle).toBeCloseTo(0.5, 2);
    expect(res.controls.brake).toBeCloseTo(0.75, 2);
    expect(res.lookDirection).toBe('right');
    expect(onPauseToggle).toHaveBeenCalledTimes(1);

    // Button 6 on 11-button xpad is View/Back (cameraCycle)
    buttons[7].pressed = false;
    buttons[6] = { pressed: true, value: 1 };
    input.poll(1 / 60, true, true);
    expect(onCameraCycle).toHaveBeenCalledTimes(1);
    input.dispose();
  });

  it('ignores DualSense Motion Sensors phantom device in Firefox and maps UI navigation signals when not driving', () => {
    const imuPad = {
      id: 'Sony Interactive Entertainment DualSense Wireless Controller Motion Sensors',
      index: 0,
      connected: true,
      mapping: '',
      axes: [0.1, -9.8, 0.2],
      buttons: [],
    };
    const buttons = Array.from({ length: 13 }, () => ({ pressed: false, value: 0 }));
    const realPad = {
      id: 'Sony Interactive Entertainment DualSense Wireless Controller',
      index: 1,
      connected: true,
      mapping: '',
      axes: [0, 0, -1, 0, 0, -1, 0, 0],
      buttons,
    };
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('navigator', { getGamepads: () => [imuPad, realPad] });
    const input = new InputManager(getDefaultControlSettings());

    expect(input.getConnectedGamepadName()).toBe(realPad.id);

    // Navigate down in menu using D-pad Y axis (-1 up, +1 down) + confirm with South (button 0)
    realPad.axes[7] = 1;
    buttons[0] = { pressed: true, value: 1 };
    const uiRes = input.poll(1 / 60, false, false);
    expect(uiRes.uiSignals).toMatchObject({ down: true, confirm: true, active: true });

    // Switching RB in modal emits nextTab, Circle emits back
    realPad.axes[7] = 0;
    buttons[0].pressed = false;
    buttons[5] = { pressed: true, value: 1 };
    buttons[1] = { pressed: true, value: 1 };
    const tabRes = input.poll(1 / 60, false, false);
    expect(tabRes.uiSignals).toMatchObject({ nextTab: true, back: true, active: true });
    input.dispose();
  });

  it('never maps 0-centered right stick left/right to accelerator or permanent brake drag on 12-button non-standard pads', () => {
    const buttons = Array.from({ length: 12 }, () => ({ pressed: false, value: 0 }));
    // Generic / DirectInput 12-button pad: 0-centered Right Stick sits on axes[2]/[3] and extra axes[4]/[5] rest at 0
    const pad = {
      id: 'Generic Non-Standard Controller',
      index: 0,
      connected: true,
      mapping: '',
      axes: [0, 0, 0, 0, 0, 0],
      buttons,
    };
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    const input = new InputManager(getDefaultControlSettings());

    // Initial centered sample: no phantom brake or throttle
    let res = input.poll(1 / 60, true, true);
    expect(res.controls.throttle).toBe(0);
    expect(res.controls.brake).toBe(0);

    // Tilt right stick fully left (axes[2] = -1) AND push axes[5] negative (-1), then release back to 0:
    // Must NEVER latch into permanent 0.5 brake/throttle snail drag or accelerate on right stick!
    pad.axes[2] = -1.0;
    pad.axes[5] = -1.0;
    res = input.poll(1 / 60, true, true);
    expect(res.controls.throttle).toBe(0);
    expect(res.controls.brake).toBe(0);
    expect(res.lookDirection).toBe('left');

    pad.axes[2] = 0;
    pad.axes[5] = 0;
    res = input.poll(1 / 60, true, true);
    expect(res.controls.throttle).toBe(0);
    expect(res.controls.brake).toBe(0);
    expect(res.lookDirection).toBe('center');

    // RT on buttons[7] and LT on buttons[6] must still drive throttle and brake cleanly!
    buttons[7] = { pressed: true, value: 0.9 };
    res = input.poll(1 / 60, true, true);
    expect(res.controls.throttle).toBeCloseTo(0.9, 2);
    expect(res.controls.brake).toBe(0);

    buttons[7] = { pressed: false, value: 0 };
    buttons[6] = { pressed: true, value: 0.65 };
    res = input.poll(1 / 60, true, true);
    expect(res.controls.throttle).toBe(0);
    expect(res.controls.brake).toBeCloseTo(0.65, 2);
    expect(input.getDebugPadState()?.triggerMode).toBe('buttons');
    input.dispose();
  });

  it('normalizes xpadneo/Bluetooth split triggers on axes[4]/axes[5] while keeping look on axes[2]/axes[3]', () => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    const pad = {
      id: 'Xbox Wireless Controller',
      index: 0,
      connected: true,
      mapping: '',
      axes: [0, 0, 0, 0, -1, -1],
      buttons,
    };
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('navigator', { getGamepads: () => [pad] });
    const input = new InputManager(getDefaultControlSettings());

    let res = input.poll(1 / 60, true, true);
    expect(res.controls.throttle).toBe(0);
    expect(res.controls.brake).toBe(0);
    expect(res.lookDirection).toBe('center');
    expect(input.getDebugPadState()?.triggerMode).toBe('axes-4-5');

    pad.axes[5] = 0.6; // RT = 80%
    pad.axes[4] = -0.5; // LT = 25%
    pad.axes[2] = -0.9; // Right stick look left
    res = input.poll(1 / 60, true, true);
    expect(res.controls.throttle).toBeCloseTo(0.8, 2);
    expect(res.controls.brake).toBeCloseTo(0.25, 2);
    expect(res.lookDirection).toBe('left');
    input.dispose();
  });
});

it('keeps brake and the clutch separate on old keyboard settings and on the gamepad', () => {
  const browser = new EventTarget();
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
  const pad = { id: 'Xbox Controller', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons };
  vi.stubGlobal('window', browser);
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const settings = getDefaultControlSettings();
  delete settings.bindings.clutch;
  const input = new InputManager(settings);
  buttons[6].value = 1;
  expect(input.poll(1 / 60).controls).toMatchObject({ brake: 1, clutch: false });
  buttons[10].value = 1;
  expect(input.poll(1 / 60).controls.clutch).toBe(true);
  expect(input.poll(1 / 60, false).controls.clutch).toBe(false);
  buttons[10].value = 0;
  buttons[6].value = 0;
  browser.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyV' }));
  expect(input.poll(1 / 60).controls).toMatchObject({ brake: 0, clutch: true });
  input.dispose();
});

it('samples the same keyboard turn and release at 300 Hz across render rates', () => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { getGamepads: () => [] });
  const run = (fps: number) => {
    const input = new InputManager(getDefaultControlSettings());
    const samples = [];
    let tick = 1;
    for (let frame = 0; frame < fps; frame++) {
      input.setTouchControl('steerRight', frame < fps / 2);
      input.poll(1 / fps);
      while (tick / 300 <= (frame + 1) / fps) {
        samples.push(input.keyboardSteerAt(tick / 300 - frame / fps));
        tick++;
      }
    }
    input.dispose();
    return samples;
  };
  const slow = run(30);
  const fast = run(144);
  expect(slow[0]).toBeLessThan(0.05);
  expect(slow[149]).toBeGreaterThan(0.95);
  expect(slow[299]).toBeLessThan(0.01);
  expect(Math.max(...fast.map((value, i) => Math.abs(value - slow[i])))).toBeLessThan(1e-8);
});

it('upgrades stock steering sensitivity and preserves explicit settings', () => {
  const old = { ...getDefaultControlSettings(), steerSensitivity: 1, inputSmoothing: 0.4 };
  expect(getInitialControlSettings(null).steerSensitivity).toBe(1.2);
  expect(getInitialControlSettings(old)).toEqual({ ...old, steerSensitivity: 1.2 });
  expect(getInitialControlSettings({ ...old, steerSensitivity: 0.85 }).steerSensitivity).toBe(0.85);
  expect(getInitialControlSettings({ ...old, customSteerSensitivity: true }).steerSensitivity).toBe(1);
});

it('gives partial stick inputs 1.2 times the previous gain and caps full travel', () => {
  const pad = { id: 'Test', connected: true, mapping: 'standard', axes: [0.5, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const settings = getDefaultControlSettings();
  const input = new InputManager({ ...settings, steerSensitivity: 1 });
  const previous = input.poll(1 / 60).controls.steer;
  expect(previous).toBeGreaterThan(0);
  input.setSettings(settings);
  expect(input.poll(1 / 60).controls.steer).toBeCloseTo(previous * 1.2, 6);
  pad.axes[0] = -1;
  expect(input.poll(1 / 60).controls.steer).toBe(-1);
  input.dispose();
});

it('boosts small digital corrections by 20% without changing pedal inputs or full lock', () => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', { getGamepads: () => [] });
  const settings = getDefaultControlSettings();
  const turn = (steerSensitivity: number) => {
    const input = new InputManager({ ...settings, steerSensitivity });
    input.setTouchControl('steerRight', true);
    input.setTouchControl('brake', true);
    const first = input.poll(1 / 60).controls;
    const held = input.poll(0.4).controls.steer;
    input.dispose();
    return { first, held };
  };
  const previous = turn(1);
  const current = turn(settings.steerSensitivity);
  expect(current.first.steer).toBeCloseTo(previous.first.steer * 1.2, 8);
  expect(current.first.brake).toBe(previous.first.brake);
  expect(current.held).toBe(previous.held);
});

it('ignores a resting left stick after settings and preserves deliberate steering', () => {
  const browser = new EventTarget();
  const pad = { id: 'Pad', connected: true, mapping: 'standard', axes: [-.12, 0, 0, 0], buttons: [] };
  vi.stubGlobal('window', browser);
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const input = new InputManager(getDefaultControlSettings());
  input.setTouchControl('steerLeft', true);
  input.setSettings(getDefaultControlSettings());
  browser.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }));
  for (let i = 0; i < 120; i++) expect(input.poll(1/60).controls.steer).toBe(0);
  pad.axes[0] = .6;
  expect(input.poll(1/60).controls.steer).toBeGreaterThan(.3);
  browser.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyW' }));
  pad.axes[0] = .12;
  expect(input.poll(1/60).controls.steer).toBeGreaterThan(0);
  pad.axes[0] = -.12;
  expect(input.poll(1/60).controls.steer).toBe(0);
  input.releaseDrivingControls();
  expect(input.poll(1/60).controls.steer).toBe(0);
  input.dispose();
});
