import type { ControlSettings } from '../core/types';

// W3C standard gamepad order. These bindings also provide the on-screen labels.
const buttons = {
  south: 0, east: 1, west: 2, north: 3, leftBumper: 4, rightBumper: 5,
  leftTrigger: 6, rightTrigger: 7, view: 8, menu: 9,
  leftStick: 10, up: 12, down: 13, left: 14, right: 15,
} as const;

export const PAD_ACTIONS = {
  shiftUp: [buttons.rightBumper, buttons.south],
  shiftDown: [buttons.leftBumper, buttons.west],
  pitLimiter: [buttons.up],
  cameraCycle: [buttons.view],
  resetCar: [buttons.down],
  hudToggle: [buttons.left],
  devTelemetry: [buttons.right],
  pause: [buttons.menu],
  throttle: [buttons.rightTrigger],
  brake: [buttons.leftTrigger],
  clutch: [buttons.leftStick],
} as const;

export const CONTROL_ACTIONS = {
  throttle: 'Accelerate', brake: 'Brake / reverse', steer: 'Steer', clutch: 'Hold clutch to rev',
  shiftDown: 'Downshift', shiftUp: 'Upshift',
  pitLimiter: 'Pit limiter', cameraCycle: 'Cycle camera', look: 'Look left / right / back',
  resetCar: 'Reset car', hudToggle: 'Toggle HUD', devTelemetry: 'Live telemetry', pause: 'Pause / resume',
} as const;

export type ControlAction = keyof typeof CONTROL_ACTIONS;
export type ControlPrompts = Record<ControlAction, string>;
export type ControllerStyle = 'xbox' | 'playstation';

const controllerPrompts = (labels: readonly string[]): ControlPrompts => ({
  ...Object.fromEntries(Object.entries(PAD_ACTIONS).map(([action, indices]) => [action, indices.map(i => labels[i]).join(' / ')])),
  steer: 'Left stick',
  look: 'Right stick',
}) as ControlPrompts;

export const CONTROLLER_PROMPTS: Record<ControllerStyle, ControlPrompts> = {
  xbox: controllerPrompts(['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS click', '', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →']),
  playstation: controllerPrompts(['Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2', 'Create / Share', 'Options', 'L3', '', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →']),
};

export function getControllerStyle(id: string): ControllerStyle {
  return /054c|dualsense|dualshock|playstation|\bsony\b|^wireless controller$/i.test(id) ? 'playstation' : 'xbox';
}

export function getKeyboardPrompts(settings: ControlSettings): ControlPrompts {
  const b = settings.bindings;
  const label = (key: string) => key.replace(/^(Key|Digit)/, '').replace(/^Arrow(Left|Right|Up|Down)$/, '$1');
  return {
    throttle: label(b.throttle), brake: label(b.brake), steer: settings.mouseSteering ? 'Mouse' : `${label(b.steerLeft)} / ${label(b.steerRight)}`,
    clutch: label(b.clutch ?? 'KeyV'),
    shiftUp: label(b.shiftUp), shiftDown: label(b.shiftDown),
    pitLimiter: label(b.pitLimiter), cameraCycle: label(b.cameraCycle),
    look: [b.lookLeft, b.lookRight, b.lookBack].map(label).join(' / '), resetCar: label(b.resetCar),
    hudToggle: label(b.hudToggle), devTelemetry: label(b.devTelemetry), pause: 'Esc',
  };
}
