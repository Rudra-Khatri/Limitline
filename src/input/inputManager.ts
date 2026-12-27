import { InputConditioner, stickCurve, type AnalogTouch } from './inputConditioner';
import { clamp, smoothstep } from '../core/math';
import type { ControlSettings, VehicleTelemetry } from '../core/types';
import type { ControlInputs } from '../physics/vehiclePhysics';
import { CONTROLLER_PROMPTS, getControllerStyle, getKeyboardPrompts, PAD_ACTIONS, type ControlPrompts } from './controlPrompts';
import { DEFAULT_TILT_RANGE, TiltSteering } from './tiltSteering';

const DEFAULT_STEER_SENSITIVITY = 1.2;

export function getInitialControlSettings(saved: ControlSettings | null): ControlSettings {
  if (!saved) return getDefaultControlSettings();
  if (saved.deadZone === .05 && saved.steerLinearity === 1.18) {
    saved = { ...saved, deadZone: .06, steerLinearity: 1.6 };
  }
  if (saved.steerSensitivity === 1 && !saved.customSteerSensitivity) {
    return { ...saved, steerSensitivity: DEFAULT_STEER_SENSITIVITY };
  }
  return saved;
}

export function getDefaultControlSettings(): ControlSettings {
  return {
    promptMode: 'auto',
    touchSteering: 'buttons',
    tiltRangeDeg: DEFAULT_TILT_RANGE,
    steerSensitivity: DEFAULT_STEER_SENSITIVITY,
    steerLinearity: 1.6,
    deadZone: .06,
    inputSmoothing: 0.25,
    mouseSteering: false,
    vibration: true,
    ffbStrength: 0.7,
    bindings: {
      throttle: 'KeyW',
      brake: 'KeyS',
      clutch: 'KeyV',
      steerLeft: 'KeyA',
      steerRight: 'KeyD',
      shiftUp: 'KeyE',
      shiftDown: 'KeyQ',
      pitLimiter: 'KeyP',
      lookLeft: 'ArrowLeft',
      lookRight: 'ArrowRight',
      lookBack: 'ArrowDown',
      cameraCycle: 'KeyC',
      resetCar: 'Backspace',
      hudToggle: 'KeyH',
      devTelemetry: 'KeyT',
    },
  };
}

export interface ActionCallbacks {
  onCameraCycle?: () => void;
  onResetCar?: () => void;
  onHudToggle?: () => void;
  onDevTelemetryToggle?: () => void;
  onPauseToggle?: () => void;
}

export type TouchControl = 'throttle' | 'brake' | 'steerLeft' | 'steerRight' | 'shiftUp' | 'shiftDown'
  | 'clutch' | 'pitLimiter' | 'lookBack';
const TOUCH_BUTTONS = new Set<TouchControl>(['shiftUp', 'shiftDown', 'pitLimiter']);

export interface UiPadSignals {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  confirm: boolean;
  back: boolean;
  prevTab: boolean;
  nextTab: boolean;
  start: boolean;
  active: boolean;
}

const EMPTY_UI_SIGNALS: UiPadSignals = {
  up: false,
  down: false,
  left: false,
  right: false,
  confirm: false,
  back: false,
  prevTab: false,
  nextTab: false,
  start: false,
  active: false,
};

// Virtual standardized bitmask indices used internally across Chrome standard + Firefox non-standard pads
const BTN = {
  SOUTH: 0,
  EAST: 1,
  WEST: 2,
  NORTH: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  VIEW: 8,
  MENU: 9,
  L3: 10,
  R3: 11,
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
  GUIDE: 16,
} as const;

export interface PadDebugState {
  name: string;
  mapping: string;
  buttonsCount: number;
  axesCount: number;
  triggerMode: 'standard' | 'buttons' | 'axes-2-5' | 'axes-4-5' | 'axes-3-4';
  steer: number;
  throttle: number;
  brake: number;
}

interface NormalizedPadState {
  steerX: number;
  steerY: number;
  lookX: number;
  lookY: number;
  lt: number;
  rt: number;
  buttonMask: number;
  triggerMode: PadDebugState['triggerMode'];
}

interface PadAxisCalibration {
  negTriggerAxes: Set<number>;
  stickAxes: Set<number>;
  lastTriggerMode: PadDebugState['triggerMode'];
}

const PHANTOM_PAD_RE = /motion\s*sensor|accelerometer|gyro|touchpad|imu\b/i;

function overlayIsOpen(includePause: boolean): boolean {
  if (typeof document === 'undefined' || !document.querySelectorAll) return false;
  const dialogs = includePause ? '.modal-backdrop' : '.modal-backdrop:not(.pause-screen)';
  return Array.from(document.querySelectorAll(`${dialogs}, .menu-loading:not([hidden])`))
    .some(element => element.getClientRects().length > 0);
}

export class InputManager {
  public settings: ControlSettings;
  public readonly tilt = new TiltSteering();
  private stickRest?: number;
  private keysDown = new Set<string>();
  private readonly touchControls = new Set<TouchControl>();
  private readonly touchButtonPresses = new Set<TouchControl>();
  private callbacks: ActionCallbacks;

  private touchSteeringActive = false;
  private readonly conditioner = new InputConditioner();
  private analogTouch = false;
  private lastTilt = 0;
  private throttleKey = 0;
  private brakeKey = 0;
  private padThrottle = false;
  private padBrake = false;
  private analogBrake = 0;
  private kbSteerFiltered = 0;
  private kbSteerStart = 0;
  private kbSteerTarget = 0;
  private kbSteerRate = 0;
  private kbThrottleFiltered = 0;
  private kbBrakeFiltered = 0;
  private tiltFiltered = 0;
  private tiltCalibration = -1;
  private mouseSteerNorm = 0;
  private gamepad: Gamepad | null = null;
  private padButtons = 0;
  private menuButtons = 0;
  private usingGamepad = false;
  private keyboardPrompts: ControlPrompts;
  private lastDebugPad: PadDebugState | null = null;

  // Per-pad calibration for non-standard Firefox/Linux negative-resting trigger axes (-1 -> +1)
  private padCalib = new Map<string, PadAxisCalibration>();
  // UI directional hold state (Left Stick + D-pad repeat)
  private uiDirHeld: 'up' | 'down' | 'left' | 'right' | null = null;
  private uiDirTimer = 0;
  private uiInitialRepeatDone = false;

  constructor(settings: ControlSettings, callbacks: ActionCallbacks = {}) {
    this.settings = { ...settings, bindings: { ...settings.bindings } };
    this.keyboardPrompts = getKeyboardPrompts(this.settings);
    this.callbacks = callbacks;
    this.tilt.setEnabled(settings.touchSteering === 'tilt');

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('gamepadconnected', this.handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
  }

  public setSettings(settings: ControlSettings): void {
    this.releaseDrivingControls();
    this.settings = { ...settings, bindings: { ...settings.bindings } };
    this.keyboardPrompts = getKeyboardPrompts(this.settings);
    this.tilt.setEnabled(settings.touchSteering === 'tilt');
  }

  public setTouchAxis(axis: AnalogTouch, value: number): void {
    this.analogTouch = true;
    this.usingGamepad = false;
    this.conditioner.setTouch(axis, value);
  }

  public releaseTouchAxis(axis: AnalogTouch): void {
    this.conditioner.touch[axis] = 0;
  }

  public setTouchControl(control: TouchControl, pressed: boolean): void {
    if (pressed) {
      this.conditioner.use('touch');
      if (TOUCH_BUTTONS.has(control) && !this.touchControls.has(control)) this.touchButtonPresses.add(control);
      this.touchControls.add(control);
      this.usingGamepad = false;
    } else {
      this.touchControls.delete(control);
    }
  }

  public clearTouchControls(): void {
    this.analogTouch = false;
    const touch = this.conditioner.touch;
    touch.steer = touch.throttle = touch.brake = 0;
    this.touchControls.clear();
    this.touchButtonPresses.clear();
  }

  public getPrompts(mode = this.settings.promptMode ?? 'auto'): ControlPrompts {
    if (mode === 'keyboard' || (mode === 'auto' && !this.usingGamepad)) return this.keyboardPrompts;
    return CONTROLLER_PROMPTS[getControllerStyle(this.gamepad?.id ?? '')];
  }

  public getConnectedGamepadName(): string | null {
    const pad = this.getActiveGamepad();
    return pad ? pad.id || 'Gamepad' : null;
  }

  public isUsingGamepad(): boolean {
    return this.usingGamepad;
  }

  public get driveInput(): string {
    return this.conditioner.source;
  }

  public getDebugPadState(): PadDebugState | null {
    const pad = this.getActiveGamepad();
    if (!pad) return null;
    if (this.lastDebugPad && this.lastDebugPad.name === (pad.id || 'Gamepad')) {
      return this.lastDebugPad;
    }
    const norm = this.normalizeGamepad(pad);
    return {
      name: pad.id || 'Gamepad',
      mapping: pad.mapping || 'non-standard',
      buttonsCount: pad.buttons?.length ?? 0,
      axesCount: pad.axes?.length ?? 0,
      triggerMode: norm.triggerMode,
      steer: this.padCurve(norm.steerX),
      throttle: norm.rt,
      brake: norm.lt,
    };
  }

  private getActiveGamepad(): Gamepad | null {
    try {
      let fallback: Gamepad | null = null;
      for (const pad of navigator.getGamepads?.() ?? []) {
        if (!pad?.connected || (!pad.buttons.length && !pad.axes.length)) continue;
        if (pad.mapping === 'standard') return pad;
        // Skip DualSense IMU/Motion Sensors & touchpads exposed as separate Gamepad entries in Firefox Linux
        if (PHANTOM_PAD_RE.test(pad.id) || pad.buttons.length < 4) continue;
        fallback ??= pad;
      }
      return fallback;
    } catch {
      return null;
    }
  }

  private handleGamepadConnected = (e: Event): void => {
    const pad = (e as GamepadEvent).gamepad;
    if (!pad || PHANTOM_PAD_RE.test(pad.id)) return;
    if (pad.mapping === 'standard' || pad.buttons.length >= 4) {
      this.usingGamepad = true;
    }
  };

  private handleGamepadDisconnected = (): void => {
    if (this.conditioner.source === 'gamepad') this.conditioner.reset();
    this.gamepad = this.getActiveGamepad();
    if (!this.gamepad) {
      this.padButtons = 0;
      this.usingGamepad = false;
    }
  };

  public releaseDrivingControls(): void {
    this.keysDown.clear();
    this.clearTouchControls();
    this.conditioner.reset();
    this.lastTilt = 0;
    this.stickRest = undefined;
    this.tilt.reset();
    this.touchSteeringActive = false;
    this.analogBrake = 0;
    this.padBrake = this.padThrottle = false;
    this.kbSteerTarget = this.kbSteerStart = this.throttleKey = this.brakeKey = 0;
    this.kbThrottleFiltered = this.kbBrakeFiltered = this.kbSteerFiltered = 0;
    this.mouseSteerNorm = 0;
    this.tiltFiltered = 0;
  }

  private handleBlur = (): void => {
    this.releaseDrivingControls();
  };

  private handleMouseMove = (e: MouseEvent): void => {
    if (!this.settings.mouseSteering) return;
    if (overlayIsOpen(true)) return;
    const norm = ((e.clientX / Math.max(1, window.innerWidth)) - 0.5) * 2;
    this.conditioner.use('mouse');
    this.mouseSteerNorm = clamp(norm * 1.35, -1, 1);
    this.usingGamepad = false;
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.defaultPrevented) return;
    if (e.key === 'Escape' || e.code === 'Escape') {
      if (!e.repeat && !overlayIsOpen(false)) {
        e.preventDefault();
        this.usingGamepad = false;
        this.callbacks.onPauseToggle?.();
      }
      return;
    }

    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.repeat || overlayIsOpen(true)) return;

    const code = e.code;
    const wasDown = this.keysDown.has(code);
    this.keysDown.add(code);

    if (wasDown) return;

    const b = this.settings.bindings;
    if (code === 'KeyV' || Object.values(b).includes(code) || code === 'ArrowUp' || code === 'Space') {
      this.usingGamepad = false;
      this.conditioner.use('keyboard');
    }
    if (code === b.cameraCycle) this.callbacks.onCameraCycle?.();
    else if (code === b.resetCar) this.callbacks.onResetCar?.();
    else if (code === b.hudToggle) this.callbacks.onHudToggle?.();
    else if (code === b.devTelemetry) this.callbacks.onDevTelemetryToggle?.();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private padCurve(raw: number): number {
    const curved = stickCurve(raw, this.settings.deadZone, this.settings.steerLinearity);
    const gain = this.settings.steerSensitivity / DEFAULT_STEER_SENSITIVITY;
    return clamp(curved * (1 + (gain - 1) * (1 - smoothstep(.7, 1, Math.abs(curved)))), -1, 1);
  }

  /**
   * Normalizes Chrome W3C `'standard'` pads AND Firefox non-standard Linux/DirectInput pads
   * (e.g., Xbox xpad 11-button, DualSense 13/14-button, `-1..+1` axes[2]/axes[5] triggers,
   * axes[3/4] right stick, axes[6/7] & axes[9] POV hat D-pad).
   *
   * Strict invariant: 0.0-resting joystick axes NEVER become -1..+1 triggers when tilted left/negative,
   * and buttons[6]/[7] triggers are NEVER ignored unless the pad is proven to use split -1..+1 trigger axes
   * with View/Menu mapped on buttons[6]/[7] (11-button Linux xpad).
   */
  private normalizeGamepad(pad: Gamepad): NormalizedPadState {
    const buttons = pad.buttons ?? [];
    const axes = pad.axes ?? [];
    const btnDown = (idx: number): boolean => {
      const b = buttons[idx];
      return Boolean(b && (b.pressed || b.value >= 0.5));
    };

    if (pad.mapping === 'standard') {
      let mask = 0;
      for (let i = 0; i < Math.min(buttons.length, 17); i++) {
        if (btnDown(i)) mask |= 1 << i;
      }
      return {
        steerX: axes[0] ?? 0,
        steerY: axes[1] ?? 0,
        lookX: axes[2] ?? 0,
        lookY: axes[3] ?? 0,
        lt: clamp(buttons[BTN.LT]?.value ?? 0, 0, 1),
        rt: clamp(buttons[BTN.RT]?.value ?? 0, 0, 1),
        buttonMask: mask,
        triggerMode: 'standard',
      };
    }

    // Non-standard mapping (common in Firefox on Linux evdev / DirectInput)
    const padKey = `${pad.index}:${pad.id}`;
    let calib = this.padCalib.get(padKey);
    if (!calib) {
      const negTriggerAxes = new Set<number>();
      const stickAxes = new Set<number>();
      const a2 = axes[2] ?? 0;
      const a3 = axes[3] ?? 0;
      const a4 = axes[4] ?? 0;
      const a5 = axes[5] ?? 0;

      // Genuine Linux -1..+1 split trigger pairs rest at <= -0.75 on initial poll
      if (axes.length >= 6 && a2 <= -0.75 && a5 <= -0.75) {
        negTriggerAxes.add(2);
        negTriggerAxes.add(5);
      } else if (axes.length >= 6 && Math.abs(a2) < 0.35 && a4 <= -0.75 && a5 <= -0.75) {
        negTriggerAxes.add(4);
        negTriggerAxes.add(5);
      } else if (axes.length >= 5 && Math.abs(a2) < 0.35 && a3 <= -0.75 && a4 <= -0.75) {
        negTriggerAxes.add(3);
        negTriggerAxes.add(4);
      }

      // Any split candidate resting near 0.0 on first poll on 12+ button pads is a centered stick axis
      for (const idx of [2, 3, 4, 5]) {
        if (idx < axes.length && !negTriggerAxes.has(idx) && Math.abs(axes[idx] ?? 0) < 0.35) {
          if (buttons.length >= 12 || (axes[idx] ?? 0) !== 0) {
            stickAxes.add(idx);
          }
        }
      }

      calib = { negTriggerAxes, stickAxes, lastTriggerMode: 'buttons' };
      this.padCalib.set(padKey, calib);
    } else {
      // Mark any axis exhibiting stick behavior (positive deflection or intermediate negative tilt)
      for (const idx of [2, 3, 4, 5]) {
        if (idx < axes.length && !calib.negTriggerAxes.has(idx)) {
          const v = axes[idx] ?? 0;
          if (v > 0.08 || (v < -0.05 && v > -0.78)) {
            calib.stickAxes.add(idx);
          }
        }
      }
      // Late evdev sync fallback ONLY for <=11-button xpad if triggers jumped directly from exact 0 to <= -0.92 as a pair
      if (
        calib.negTriggerAxes.size === 0 &&
        buttons.length <= 11 &&
        axes.length >= 6 &&
        !calib.stickAxes.has(2) &&
        !calib.stickAxes.has(5) &&
        (axes[2] ?? 0) <= -0.92 &&
        (axes[5] ?? 0) <= -0.92 &&
        (buttons[6]?.value ?? 0) === 0 &&
        (buttons[7]?.value ?? 0) === 0
      ) {
        calib.negTriggerAxes.add(2);
        calib.negTriggerAxes.add(5);
      }
    }

    const triggersAt25 = axes.length >= 6 && calib.negTriggerAxes.has(2) && calib.negTriggerAxes.has(5);
    const triggersAt45 = !triggersAt25 && axes.length >= 6 && calib.negTriggerAxes.has(4) && calib.negTriggerAxes.has(5);
    const triggersAt34 = !triggersAt25 && !triggersAt45 && axes.length >= 5 && calib.negTriggerAxes.has(3) && calib.negTriggerAxes.has(4);

    const triggerMode: PadDebugState['triggerMode'] = triggersAt25
      ? 'axes-2-5'
      : triggersAt45
        ? 'axes-4-5'
        : triggersAt34
          ? 'axes-3-4'
          : 'buttons';
    calib.lastTriggerMode = triggerMode;

    // Only treat buttons[6]/[7] as View/Menu on proven <=11-button Linux xpad with split trigger axes
    const useXpadViewStart = buttons.length <= 11 && (triggersAt25 || triggersAt45 || triggersAt34);
    const readNegAxis = (axisIdx: number): number => clamp(((axes[axisIdx] ?? -1) + 1) * 0.5, 0, 1);

    const btnLt = useXpadViewStart ? 0 : clamp(buttons[6]?.value ?? 0, 0, 1);
    const btnRt = useXpadViewStart ? 0 : clamp(buttons[7]?.value ?? 0, 0, 1);

    const lt = triggersAt25
      ? clamp(Math.max(btnLt, readNegAxis(2)), 0, 1)
      : triggersAt45
        ? clamp(Math.max(btnLt, readNegAxis(4)), 0, 1)
        : triggersAt34
          ? clamp(Math.max(btnLt, readNegAxis(3)), 0, 1)
          : btnLt;

    const rt = triggersAt25
      ? clamp(Math.max(btnRt, readNegAxis(5)), 0, 1)
      : triggersAt45
        ? clamp(Math.max(btnRt, readNegAxis(5)), 0, 1)
        : triggersAt34
          ? clamp(Math.max(btnRt, readNegAxis(4)), 0, 1)
          : btnRt;

    const steerX = axes[0] ?? 0;
    const steerY = axes[1] ?? 0;
    const lookX = triggersAt25 ? (axes[3] ?? 0) : (axes[2] ?? 0);
    const lookY = triggersAt25 ? (axes[4] ?? 0) : triggersAt34 ? (axes[5] ?? 0) : (axes[3] ?? 0);

    let mask = 0;
    for (let i = 0; i < Math.min(buttons.length, 6); i++) {
      if (btnDown(i)) mask |= 1 << i;
    }

    // Older Linux hid-sony DS3/DS4 swaps Triangle(2)/Square(3) vs W3C Square(2)/Triangle(3)
    const isSonyLinux = /054c|dualsense|dualshock|playstation|sony|wireless controller/i.test(pad.id);
    if (isSonyLinux && buttons.length === 13 && !/dualsense/i.test(pad.id)) {
      const b2 = btnDown(2);
      const b3 = btnDown(3);
      mask &= ~((1 << BTN.WEST) | (1 << BTN.NORTH));
      if (b3) mask |= 1 << BTN.WEST;
      if (b2) mask |= 1 << BTN.NORTH;
    }

    if (useXpadViewStart) {
      if (btnDown(6)) mask |= 1 << BTN.VIEW;
      if (btnDown(7)) mask |= 1 << BTN.MENU;
      if (btnDown(8)) mask |= 1 << BTN.GUIDE;
      if (btnDown(9)) mask |= 1 << BTN.L3;
      if (lt >= 0.5) mask |= 1 << BTN.LT;
      if (rt >= 0.5) mask |= 1 << BTN.RT;
    } else {
      if (btnDown(6) || lt >= 0.5) mask |= 1 << BTN.LT;
      if (btnDown(7) || rt >= 0.5) mask |= 1 << BTN.RT;
      if (btnDown(8)) mask |= 1 << BTN.VIEW;
      if (btnDown(9)) mask |= 1 << BTN.MENU;
      if (buttons.length >= 15) {
        if (btnDown(10)) mask |= 1 << BTN.L3;
        if (btnDown(11)) mask |= 1 << BTN.R3;
      } else if (buttons.length >= 13) {
        if (btnDown(10)) mask |= 1 << BTN.L3;
        if (btnDown(11)) mask |= 1 << BTN.R3;
        if (btnDown(12)) mask |= 1 << BTN.GUIDE;
      }
    }

    // D-pad buttons (standard 12..15, or 11..14 on 15-button Linux BT Xbox)
    if (buttons.length >= 16) {
      if (btnDown(12)) mask |= 1 << BTN.UP;
      if (btnDown(13)) mask |= 1 << BTN.DOWN;
      if (btnDown(14)) mask |= 1 << BTN.LEFT;
      if (btnDown(15)) mask |= 1 << BTN.RIGHT;
    } else if (buttons.length === 15) {
      if (btnDown(11)) mask |= 1 << BTN.UP;
      if (btnDown(12)) mask |= 1 << BTN.DOWN;
      if (btnDown(13)) mask |= 1 << BTN.LEFT;
      if (btnDown(14)) mask |= 1 << BTN.RIGHT;
    }

    // D-pad axes[6], axes[7] (Linux xpad / hid-playstation in Firefox)
    if (axes.length >= 8) {
      const dx = axes[6] ?? 0;
      const dy = axes[7] ?? 0;
      if (dy < -0.5) mask |= 1 << BTN.UP;
      if (dy > 0.5) mask |= 1 << BTN.DOWN;
      if (dx < -0.5) mask |= 1 << BTN.LEFT;
      if (dx > 0.5) mask |= 1 << BTN.RIGHT;
    }

    // POV Hat Switch on axes[9] (Windows DirectInput in Firefox)
    if (axes.length >= 10) {
      const hat = axes[9] ?? 3.28;
      if (hat >= -1.05 && hat <= 1.05) {
        if (hat <= -0.65 || hat >= 0.92) mask |= 1 << BTN.UP;
        if (hat >= -0.78 && hat <= -0.05) mask |= 1 << BTN.RIGHT;
        if (hat >= -0.22 && hat <= 0.5) mask |= 1 << BTN.DOWN;
        if (hat >= 0.35 && hat <= 1.05) mask |= 1 << BTN.LEFT;
      }
    }

    return { steerX, steerY, lookX, lookY, lt, rt, buttonMask: mask, triggerMode };
  }

  private keyboardRamp(elapsed: number): number {
    return this.kbSteerTarget + (this.kbSteerStart - this.kbSteerTarget) * Math.exp(-elapsed * this.kbSteerRate);
  }

  // Apply sensitivity to small corrections and ease back to the normal ramp
  // near full lock. Keep the filter state unscaled across frames.
  private steeringResponse(steer: number): number {
    const blend = 1 - smoothstep(0.16, 0.88, Math.abs(steer));
    return steer * (1 + (this.settings.steerSensitivity - 1) * blend);
  }

  public keyboardSteerAt(elapsed: number): number {
    return this.steeringResponse(this.keyboardRamp(elapsed));
  }

  public poll(dt: number, driving = true, inSession = true, gtSpeedMs = 0): {
    controls: ControlInputs;
    lookDirection: 'center' | 'left' | 'right' | 'back';
    uiSignals: UiPadSignals;
  } {
    const b = this.settings.bindings;
    const touching = (control: TouchControl) => driving &&
      (this.touchControls.has(control) || this.touchButtonPresses.has(control));

    const kbThrottle = this.keysDown.has(b.throttle) || this.keysDown.has('ArrowUp') || touching('throttle') ? 1 : 0;
    const kbBrake = this.keysDown.has(b.brake) || this.keysDown.has('Space') || touching('brake') ? 1 : 0;
    const kbLeft = this.keysDown.has(b.steerLeft) || touching('steerLeft') ? 1 : 0;
    const kbRight = this.keysDown.has(b.steerRight) || touching('steerRight') ? 1 : 0;
    const kbSteerRaw = kbRight - kbLeft;
    // Keep the same profile through key-up, including the return to centre.
    if (kbLeft || kbRight) this.touchSteeringActive = touching('steerLeft') || touching('steerRight');

    this.kbSteerStart = this.kbSteerFiltered;
    this.kbSteerTarget = kbSteerRaw;
    this.throttleKey = kbThrottle;
    this.brakeKey = kbBrake;
    this.padThrottle = this.padBrake = false;
    // The GT steering rack already filters wheel movement. Shed residual key
    // input quickly at speed so a brief tap stops requesting lock on release.
    const releaseRate = 16 + 26 * smoothstep(8, 24, gtSpeedMs);
    this.kbSteerRate = kbSteerRaw !== 0 ? 11 - this.settings.inputSmoothing * 5 : releaseRate;
    this.kbSteerFiltered = this.keyboardRamp(dt);
    const throttleRate = kbThrottle ? 12 : 26;
    this.kbThrottleFiltered += (kbThrottle - this.kbThrottleFiltered) * (1 - Math.exp(-dt * throttleRate));
    this.kbBrakeFiltered += (kbBrake - this.kbBrakeFiltered) * (1 - Math.exp(-dt * 24));

    let steer = this.steeringResponse(this.kbSteerFiltered);
    let keyboardSteering = !this.settings.mouseSteering || kbSteerRaw !== 0;
    let throttle = this.kbThrottleFiltered;
    let brake = this.kbBrakeFiltered;
    let clutch = (driving && this.keysDown.has(b.clutch ?? 'KeyV')) || touching('clutch');
    let shiftUp = this.keysDown.has(b.shiftUp) || touching('shiftUp');
    let shiftDown = this.keysDown.has(b.shiftDown) || touching('shiftDown');
    let pitLimiterToggle = this.keysDown.has(b.pitLimiter) || touching('pitLimiter');
    let padLook: 'center' | 'left' | 'right' | 'back' = 'center';
    let uiSignals: UiPadSignals = EMPTY_UI_SIGNALS;

    if (this.conditioner.source === 'mouse' && this.settings.mouseSteering && kbSteerRaw === 0 && this.touchControls.size === 0) {
      steer = clamp(stickCurve(this.mouseSteerNorm, this.settings.deadZone, this.settings.steerLinearity)
        * this.settings.steerSensitivity, -1, 1);
    }

    const tilt = driving && this.settings.touchSteering === 'tilt'
      ? this.tilt.sample(this.settings.tiltRangeDeg ?? DEFAULT_TILT_RANGE) : null;
    if (tilt === null || this.tiltCalibration !== this.tilt.calibration) {
      this.tiltFiltered = 0;
      this.tiltCalibration = this.tilt.calibration;
    }
    if (tilt !== null) {
      this.tiltFiltered += (tilt - this.tiltFiltered) * (1 - Math.exp(-dt * 24));
      if (Math.abs(tilt) <= .03) this.lastTilt = 0;
      else if (Math.abs(tilt - this.lastTilt) > .02) {
        this.conditioner.use('tilt');
        this.lastTilt = tilt;
      }
      if (this.conditioner.source === 'tilt' || this.conditioner.source === 'touch') {
        steer = this.steeringResponse(this.tiltFiltered);
        keyboardSteering = false;
      }
    }

    const activePad = this.getActiveGamepad();
    if (activePad?.index !== this.gamepad?.index || activePad?.id !== this.gamepad?.id) {
      this.padButtons = 0;
      this.menuButtons = 0;
      this.uiDirHeld = null;
      this.uiDirTimer = 0;
      this.uiInitialRepeatDone = false;
      this.stickRest = undefined;
      if (activePad && this.conditioner.source === 'idle') this.usingGamepad = true;
      if (this.conditioner.source === 'gamepad') this.conditioner.reset();
      if (!activePad) this.usingGamepad = false;
    }
    this.gamepad = activePad;

    if (!activePad) {
      this.lastDebugPad = null;
    } else {
      const state = this.normalizeGamepad(activePad);
      const axisSteer = state.steerX;
      // Sample a small resting offset when driving resumes, never while
      // navigating menus. Preserve full lock and the opposite half of the stick.
      if (driving && this.stickRest === undefined) {
        const magnitude = Math.abs(axisSteer);
        this.stickRest = magnitude > this.settings.deadZone && magnitude <= .16 ? axisSteer : 0;
      }
      const rest = this.stickRest ?? 0;
      const corrected = axisSteer * rest > 0
        ? Math.sign(axisSteer) * Math.max(0, Math.abs(axisSteer) - Math.abs(rest)) / (1 - Math.abs(rest))
        : axisSteer;
      const padSteer = this.padCurve(corrected);
      if (driving) this.conditioner.samplePad(padSteer, state.rt, state.lt, !!(state.buttonMask & ~this.padButtons));
      if (driving && this.conditioner.source === 'gamepad') {
        steer = padSteer;
        keyboardSteering = false;
        this.padThrottle = this.padBrake = true;
        throttle = state.rt;
        brake = state.lt;
      }

      this.lastDebugPad = {
        name: activePad.id || 'Gamepad',
        mapping: activePad.mapping || 'non-standard',
        buttonsCount: activePad.buttons?.length ?? 0,
        axesCount: activePad.axes?.length ?? 0,
        triggerMode: state.triggerMode,
        steer: padSteer,
        throttle: state.rt,
        brake: state.lt,
      };

      if (state.lookY > 0.52 && state.lookY > Math.abs(state.lookX)) padLook = 'back';
      else if (Math.abs(state.lookX) > 0.48) padLook = state.lookX < 0 ? 'left' : 'right';

      const pressed = state.buttonMask;
      const justPressed = pressed & ~this.padButtons;
      this.padButtons = pressed;
      // A button used to dismiss a menu must be released before it can shift or trigger driving actions.
      this.menuButtons = driving ? this.menuButtons & pressed : pressed;
      const active = (action: keyof typeof PAD_ACTIONS, mask = pressed & ~this.menuButtons) =>
        PAD_ACTIONS[action].some((index) => (mask & (1 << index)) !== 0);

      if (
        justPressed ||
        (kbSteerRaw === 0 &&
          !kbThrottle &&
          !kbBrake &&
          (Math.abs(axisSteer) > 0.2 || state.rt > 0.12 || state.lt > 0.12 || padLook !== 'center'))
      ) {
        this.usingGamepad = true;
      }

      // Compute UI directional repeat from D-Pad or Left Stick when menu/paused
      if (!driving) {
        let dir: 'up' | 'down' | 'left' | 'right' | null = null;
        if ((pressed & (1 << BTN.UP)) !== 0 || state.steerY < -0.58) dir = 'up';
        else if ((pressed & (1 << BTN.DOWN)) !== 0 || state.steerY > 0.58) dir = 'down';
        else if ((pressed & (1 << BTN.LEFT)) !== 0 || state.steerX < -0.58) dir = 'left';
        else if ((pressed & (1 << BTN.RIGHT)) !== 0 || state.steerX > 0.58) dir = 'right';

        let triggerDir: 'up' | 'down' | 'left' | 'right' | null = null;
        if (dir === null) {
          this.uiDirHeld = null;
          this.uiDirTimer = 0;
          this.uiInitialRepeatDone = false;
        } else if (dir !== this.uiDirHeld) {
          this.uiDirHeld = dir;
          this.uiDirTimer = 0;
          this.uiInitialRepeatDone = false;
          triggerDir = dir;
        } else {
          this.uiDirTimer += dt;
          const threshold = this.uiInitialRepeatDone ? 0.14 : 0.36;
          if (this.uiDirTimer >= threshold) {
            this.uiDirTimer = 0;
            this.uiInitialRepeatDone = true;
            triggerDir = dir;
          }
        }

        const confirm = (justPressed & (1 << BTN.SOUTH)) !== 0;
        const back = (justPressed & (1 << BTN.EAST)) !== 0;
        const prevTab = (justPressed & (1 << BTN.LB)) !== 0;
        const nextTab = (justPressed & (1 << BTN.RB)) !== 0;
        const start = (justPressed & (1 << BTN.MENU)) !== 0;
        uiSignals = {
          up: triggerDir === 'up',
          down: triggerDir === 'down',
          left: triggerDir === 'left',
          right: triggerDir === 'right',
          confirm,
          back,
          prevTab,
          nextTab,
          start,
          active:
            triggerDir !== null ||
            confirm ||
            back ||
            prevTab ||
            nextTab ||
            start,
        };
      } else {
        this.uiDirHeld = null;
        this.uiDirTimer = 0;
        this.uiInitialRepeatDone = false;
      }

      if (inSession && active('pause', justPressed)) {
        if (!overlayIsOpen(false)) this.callbacks.onPauseToggle?.();
      } else if (driving) {
        clutch ||= active('clutch');
        shiftUp ||= active('shiftUp');
        shiftDown ||= active('shiftDown');
        pitLimiterToggle ||= active('pitLimiter');
        if (active('cameraCycle', justPressed)) this.callbacks.onCameraCycle?.();
        if (active('resetCar', justPressed)) this.callbacks.onResetCar?.();
        if (active('hudToggle', justPressed)) this.callbacks.onHudToggle?.();
        if (active('devTelemetry', justPressed)) this.callbacks.onDevTelemetryToggle?.();
      }
    }

    let lookDirection = padLook;
    if (this.keysDown.has(b.lookBack) || touching('lookBack')) lookDirection = 'back';
    else if (this.keysDown.has(b.lookLeft)) lookDirection = 'left';
    else if (this.keysDown.has(b.lookRight)) lookDirection = 'right';

    const source = this.conditioner.source;
    if (driving && source !== 'idle') this.usingGamepad = source === 'gamepad';
    if (this.analogTouch && (source === 'touch' || source === 'tilt')) {
      const touch = this.conditioner.touch;
      if (tilt === null) steer = touch.steer;
      keyboardSteering = false;
      throttle = touch.throttle;
      brake = touch.brake;
      this.padThrottle = this.padBrake = true;
    }
    this.analogBrake = brake;
    this.touchButtonPresses.clear();
    // Keep the pad available to navigate dialogs without forwarding menu buttons
    // or held pedals to the live car in an online race.
    if (!driving) {
      return {
        controls: {
          throttle: 0, brake: 0, steer: 0, keyboardSteering: false, autoReverse: false,
          clutch: false, shiftUp: false, shiftDown: false, pitLimiterToggle: false,
        },
        lookDirection: 'center',
        uiSignals,
      };
    }
    return {
      controls: {
        throttle,
        brake,
        steer: clamp(steer, -1, 1),
        keyboardSteering,
        autoReverse: true,
        clutch,
        shiftUp,
        shiftDown,
        pitLimiterToggle,
      },
      lookDirection,
      uiSignals,
    };
  }

  // Traffic assistance must ignore the filtered tail after key-up.
  public get brakeHeld(): boolean {
    return this.padBrake ? this.analogBrake > 0 : this.brakeKey > 0;
  }

  // Sample held keys on the simulation clock. Preserve independent analogue
  // channels when a driver mixes keyboard pedals with a stick or mouse.
  public stepGtControls(controls: ControlInputs, dt: number, speedMs: number, car?: VehicleTelemetry): void {
    const progressive = !!controls.keyboardSteering && !this.touchSteeringActive &&
      this.settings.gtKeyboardSteering !== 'classic';
    const steer = this.conditioner.step(this.kbSteerTarget, this.throttleKey, this.brakeKey,
      dt, speedMs, this.settings, progressive, car);
    if (controls.keyboardSteering) controls.steer = steer;
    if (!this.padThrottle) controls.throttle = this.conditioner.digital.throttle;
    if (!this.padBrake) controls.brake = this.conditioner.digital.brake;
  }

  public updateHaptics(car: VehicleTelemetry): void {
    this.conditioner.feedback(car, this.gamepad, this.settings, performance.now());
  }

  public dispose(): void {
    this.releaseDrivingControls();
    this.tilt.setEnabled(false);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('gamepadconnected', this.handleGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
  }
}
