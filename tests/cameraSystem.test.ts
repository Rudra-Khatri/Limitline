import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { loadCameraProfiles, NEUTRAL } from '../src/graphics/cameraProfiles';
import { getInitialGraphicsSettings, graphicsPreset, GRAPHICS_PRESETS } from '../src/graphics/graphicsSettings';
import { quatFromYawPitchRoll } from '../src/core/math';
import { interpolatePose } from '../src/sim/renderPose';
import { CameraSystem, Spring } from '../src/graphics/cameraSystem';
import { resolveContact } from '../src/physics/carCollision';
import { VehiclePhysics } from '../src/physics/vehiclePhysics';
import { createValdoroCircuit } from '../src/track/valdoroCircuit';

const track = createValdoroCircuit();
const levelTrack = Object.create(track) as typeof track;
levelTrack.getSampleAtS = s => ({ ...track.getSampleAtS(s), tangent: { x: 0, y: 0, z: -1 } });

it('does not inject road trauma from collision telemetry', () => {
  const camera = new PerspectiveCamera(62, 16 / 9);
  const chase = new CameraSystem('gt-r');
  const car = new VehiclePhysics();
  car.velocity.x = 15;
  resolveContact(car, {
    depth: 0.02, x: 1, y: car.position.y, z: 0, nx: -1, nz: 0,
    regionA: 'floor', barrierMaterial: 'guardrail',
  });
  car.syncCollisionTelemetry();
  car.telemetry.time = 0.026;
  chase.shakeScale = 0;
  chase.update(camera, car.telemetry, track, 0);
  const steady = camera.position.clone();

  chase.shakeScale = 1;
  chase.update(camera, car.telemetry, track, 0);
  expect(camera.position.distanceTo(steady)).toBeLessThan(1e-8);

  car.telemetry.time = 0.26;
  chase.update(camera, car.telemetry, track, 0);
  expect(camera.position.distanceTo(steady)).toBeLessThan(0.001);
});

it.each([30, 60, 144])('filters chase camera bob at %s FPS', (fps) => {
  const camera = new PerspectiveCamera(62, 16 / 9);
  const reference = new PerspectiveCamera(62, 16 / 9);
  const chase = new CameraSystem('gt-r');
  const referenceChase = new CameraSystem('gt-r');
  const car = new VehiclePhysics().telemetry;
  const steady = new VehiclePhysics().telemetry;
  const height = car.position.y;
  car.speedMs = steady.speedMs = 40;
  car.velocity.z = steady.velocity.z = -40;
  chase.update(camera, car, track, 0);
  referenceChase.update(reference, steady, track, 0);

  let maxBounce = 0;
  for (let frame = 1; frame <= fps; frame++) {
    car.position.z = steady.position.z -= 40 / fps;
    car.position.y = height + 0.07 * Math.sin(frame / fps * 10 * Math.PI);
    car.orientation = steady.orientation = quatFromYawPitchRoll(0, -0.04, 0.10);
    car.longG = steady.longG = -2.7;
    car.latG = steady.latG = 1.5;
    car.vertG = 2;
    car.wheels[0].surface = 'kerb';
    chase.update(camera, car, track, 1 / fps);
    referenceChase.update(reference, steady, track, 1 / fps);
    maxBounce = Math.max(maxBounce, Math.abs(camera.position.y - reference.position.y));
    expect(camera.quaternion.angleTo(reference.quaternion)).toBeLessThan(0.0001);
  }
  expect(maxBounce).toBeLessThan(0.032);
});

it('bounds chase roll and keeps onboard views strictly horizon-locked through turns', () => {
  const camera = new PerspectiveCamera(48, 16 / 9);
  const rig = new CameraSystem('gt-r');
  const state = new VehiclePhysics().telemetry;
  state.speedMs = 18;
  state.latG = -1.8;
  state.steerAngleRad = -0.10;
  state.vertG = 2;
  const right = new Vector3();

  for (const mode of ['chase', 'chase-far'] as const) {
    rig.setMode(mode);
    for (let frame = 0; frame < 30; frame++) {
      state.orientation = quatFromYawPitchRoll(frame * 0.016, 0.02, 0.13);
      rig.update(camera, state, track, 1 / 60);
      const tilt = right.set(1, 0, 0).applyQuaternion(camera.quaternion).y;
      if (frame > 0) {
        expect(tilt).toBeGreaterThan(0);
        expect(tilt).toBeLessThanOrEqual(0.061 * 0.2275);
      } else expect(tilt).toBeCloseTo(0, 8);
    }
    expect(camera.getWorldDirection(new Vector3()).x).toBeLessThan(-0.2);
  }

  for (const mode of ['hood', 'cockpit', 'bumper'] as const) {
    rig.setMode(mode);
    for (let frame = 0; frame < 30; frame++) {
      state.orientation = quatFromYawPitchRoll(frame * 0.016, 0.02, 0.13);
      rig.update(camera, state, track, 1 / 60);
      expect(right.set(1, 0, 0).applyQuaternion(camera.quaternion).y).toBeCloseTo(0, 6);
    }
  }
});

it('starts GT3 in Chase Near and cycles cleanly through all 5 authentic GT3 presets', () => {
  const gt = new CameraSystem('gt-r');
  expect(gt.mode).toBe('chase');
  expect(gt.defaultMode).toBe('chase');
  expect(gt.order).toEqual(['chase', 'chase-far', 'hood', 'cockpit', 'bumper']);
  expect(gt.cycleMode()).toBe('chase-far');
  expect(gt.cycleMode()).toBe('hood');
  expect(gt.cycleMode()).toBe('cockpit');
  expect(gt.cycleMode()).toBe('bumper');
  expect(gt.cycleMode()).toBe('chase');
});

it.each([false, true])('enables GT camera motion by default and preserves saved choices (phone: %s)', phone => {
  const defaults = getInitialGraphicsSettings(null, phone);
  expect(defaults.cameraShake).toBeGreaterThan(0);
  for (const profile of [...Object.values(GRAPHICS_PRESETS), { ...defaults, preset: 'custom' as const }]) {
    const legacy = { ...profile };
    Reflect.deleteProperty(legacy, 'cameraShake');
    expect(getInitialGraphicsSettings(legacy, phone).cameraShake).toBe(profile.cameraShake);
    for (const cameraShake of [0, 0.45, 1.2]) {
      expect(getInitialGraphicsSettings({ ...profile, cameraShake }, phone).cameraShake).toBe(cameraShake);
    }
  }
});

it('sets the GT driving lens on every preset and upgrades old stock lenses once', () => {
  expect(Object.keys(GRAPHICS_PRESETS)).toEqual(['low', 'medium', 'high']);
  for (const preset of Object.values(GRAPHICS_PRESETS)) {
    expect(preset.fov).toBe(42);
    expect(preset.cameraShake).toBeGreaterThan(0);
    expect(preset.motionBlur).toBe(0.35);
    const legacy = { ...preset, fov: 62, motionBlur: 0 };
    expect(getInitialGraphicsSettings(legacy).fov).toBe(42);
    expect(getInitialGraphicsSettings(legacy).motionBlur).toBe(0.35);
    expect(getInitialGraphicsSettings({ ...legacy, customMotionBlur: true }).motionBlur).toBe(0);
    expect(getInitialGraphicsSettings({ ...legacy, customFov: true }).fov).toBe(legacy.fov);
    expect(getInitialGraphicsSettings({ ...legacy, fov: 57 }).fov).toBe(57);
  }
});

it('migrates removed saved presets to High or Low while keeping user overrides', () => {
  const ultra = { ...GRAPHICS_PRESETS.high, preset: 'ultra', shadowQuality: 3, cinematicLighting: undefined, fov: 64, cameraShake: 1.0, exposure: 0.25, bloom: 0.4, showPerfOverlay: true } as unknown as Parameters<typeof getInitialGraphicsSettings>[0];
  const mappedUltra = getInitialGraphicsSettings(ultra);
  expect(mappedUltra.preset).toBe('high');
  expect(mappedUltra.shadowQuality).toBe(4);
  expect(mappedUltra.cinematicLighting).toBe(true);
  expect(mappedUltra.fov).toBe(42);
  expect(mappedUltra.cameraShake).toBe(1.0);
  expect(mappedUltra.exposure).toBe(0.25);
  expect(mappedUltra.bloom).toBe(0.4);
  expect(mappedUltra.showPerfOverlay).toBe(true);

  const cinematic = { ...GRAPHICS_PRESETS.high, preset: 'cinematic', fov: 62, customFov: true, cameraShake: 0.65 } as unknown as Parameters<typeof getInitialGraphicsSettings>[0];
  const mappedCinematic = getInitialGraphicsSettings(cinematic, false);
  expect(mappedCinematic.preset).toBe('high');
  expect(mappedCinematic.shadowQuality).toBe(4);
  expect(mappedCinematic.cinematicLighting).toBe(true);
  expect(mappedCinematic.fov).toBe(62);
  expect(mappedCinematic.cameraShake).toBe(0.65);

  const ultraLow = { ...GRAPHICS_PRESETS.low, preset: 'ultra_low', resolutionScale: 0.70, antialiasing: false, motionBlur: 0, tracksideDetail: 0, effectsQuality: 0 } as unknown as Parameters<typeof getInitialGraphicsSettings>[0];
  const mappedUltraLow = getInitialGraphicsSettings(ultraLow, true);
  expect(mappedUltraLow.preset).toBe('low');
  expect(mappedUltraLow.resolutionScale).toBe(1.0);
  expect(mappedUltraLow.antialiasing).toBe(true);
  expect(mappedUltraLow.motionBlur).toBe(0.35);
  expect(mappedUltraLow.tracksideDetail).toBe(1);
  expect(mappedUltraLow.effectsQuality).toBe(1);
  expect(getInitialGraphicsSettings(null, true).preset).toBe('low');
});

it('uses the GT lens for new and returning players and keeps an explicit FOV', () => {
  for (const preset of Object.values(GRAPHICS_PRESETS)) {
    if (preset.preset !== 'custom') expect(graphicsPreset(preset.preset).fov).toBe(42);
    const gt = getInitialGraphicsSettings(preset, false);
    expect(gt.fov).toBe(42);
    expect(getInitialGraphicsSettings({ ...preset, fov: 36 }, false).fov).toBe(42);
    expect(getInitialGraphicsSettings({ ...preset, fov: 36, customFov: true }, false).fov).toBe(36);
    expect(getInitialGraphicsSettings({ ...preset, fov: 40 }, false).fov).toBe(42);
    expect(getInitialGraphicsSettings({ ...preset, fov: 45 }, false).fov).toBe(42);
    expect(getInitialGraphicsSettings({ ...preset, fov: 50 }, false).fov).toBe(42);
    expect(getInitialGraphicsSettings({ ...preset, fov: 45, customFov: true }, false).fov).toBe(45);
    expect(getInitialGraphicsSettings({ ...preset, fov: 50, customFov: true }, false).fov).toBe(50);
  }
  expect(getInitialGraphicsSettings(null, true).fov).toBe(42);
});

it('applies exact vertical FOVs and speed scaling across all 5 GT3 presets', () => {
  const specs = [
    ['chase', 48, 4],
    ['chase-far', 50, 3],
    ['hood', 45, 0],
    ['cockpit', 42, 0],
    ['bumper', 50, 0],
  ] as const;
  const rig = new CameraSystem('gt-r');
  const state = new VehiclePhysics().telemetry;
  for (const aspect of [16 / 9, 0.5]) {
    const camera = new PerspectiveCamera(75, aspect);
    for (const [mode, base, boost] of specs) {
      rig.setMode(mode);
      state.speedMs = 0;
      rig.update(camera, state, levelTrack, 0);
      expect(camera.fov).toBeCloseTo(base, 5);
      state.speedMs = 110;
      rig.update(camera, state, levelTrack, 1 / 60);
      if (boost > 0) {
        expect(camera.fov).toBeGreaterThan(base);
        expect(camera.fov).toBeLessThan(base + 1);
      }
      for (let i = 0; i < 60; i++) rig.update(camera, state, levelTrack, 1 / 60);
      expect(Math.abs(camera.fov - base - boost)).toBeLessThan(0.011);
    }
  }
});

it('mounts Hood rigidly, Cockpit with subtle G-force sway only, and Bumper low at the splitter', () => {
  const rig = new CameraSystem('gt-r');
  const state = new VehiclePhysics().telemetry;
  const camera = new PerspectiveCamera(45, 16 / 9);
  state.speedMs = 35;
  state.velocity.z = -35;

  // Hood: rigid at (0, 1.20 - 0.43, -0.35), zero spring lag
  rig.setMode('hood');
  rig.update(camera, state, levelTrack, 0);
  const hoodRest = camera.position.clone();
  expect(hoodRest.x - state.position.x).toBeCloseTo(0, 6);
  expect(hoodRest.y - state.position.y).toBeCloseTo(1.20 - 0.43, 6);
  expect(hoodRest.z - state.position.z).toBeCloseTo(-0.35, 6);
  Object.assign(state, { latG: 1.8, longG: -1.6, vertG: 2.0, steerAngleRad: 0.08 });
  for (let i = 0; i < 24; i++) rig.update(camera, state, levelTrack, 1 / 60);
  expect(camera.position.distanceTo(hoodRest)).toBeLessThan(1e-6);
  expect(camera.getWorldDirection(new Vector3()).x).toBeCloseTo(0, 6);

  // Cockpit: subtle G-force head sway translation, no artificial yaw rotation
  Object.assign(state, { latG: 0, longG: 0, vertG: 1, steerAngleRad: 0 });
  rig.setMode('cockpit');
  rig.update(camera, state, levelTrack, 0);
  const cockpitRest = camera.position.clone();
  Object.assign(state, { latG: 1.4, longG: -1.5, steerAngleRad: 0.065 });
  rig.update(camera, state, levelTrack, 1 / 60);
  const first = camera.position.distanceTo(cockpitRest);
  for (let i = 1; i < 18; i++) rig.update(camera, state, levelTrack, 1 / 60);
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(camera.position.distanceTo(cockpitRest) * 0.1);
  expect(camera.position.x).toBeLessThan(cockpitRest.x);
  expect(camera.position.y).toBeLessThan(cockpitRest.y);
  expect(camera.position.z).toBeLessThan(cockpitRest.z);
  expect(camera.getWorldDirection(new Vector3()).x).toBeCloseTo(0, 6);

  // Bumper: low at front splitter (0, 0.58 - 0.43, -2.20), rigid mount, 50 deg FOV
  Object.assign(state, { latG: 0, longG: 0, vertG: 1, steerAngleRad: 0 });
  rig.setMode('bumper');
  rig.update(camera, state, levelTrack, 0);
  const bumperRest = camera.position.clone();
  expect(bumperRest.y - state.position.y).toBeCloseTo(0.58 - 0.43, 6);
  expect(bumperRest.z - state.position.z).toBeCloseTo(-2.20, 6);
  expect(camera.fov).toBeCloseTo(50, 5);
  Object.assign(state, { latG: 1.6, longG: -1.5 });
  for (let i = 0; i < 18; i++) rig.update(camera, state, levelTrack, 1 / 60);
  expect(camera.position.distanceTo(bumperRest)).toBeLessThan(1e-6);

  // Bumper respects optional longer GT3 nose clearance
  const longNoseRig = new CameraSystem('gt-r', undefined, 2.47);
  longNoseRig.setMode('bumper');
  longNoseRig.update(camera, state, levelTrack, 0);
  expect(camera.position.z - state.position.z).toBeCloseTo(-2.47, 6);
});

it('produces consistent cockpit motion at different render rates', () => {
  const view = (fps: number) => {
    const rig = new CameraSystem('gt-r');
    const camera = new PerspectiveCamera();
    rig.setMode('cockpit');
    const state = new VehiclePhysics().telemetry;
    rig.update(camera, state, track, 0);
    Object.assign(state, { speedMs: 55, latG: -1, longG: -0.6, steerAngleRad: -0.04 });
    state.velocity.z = -55;
    for (let i = 0; i < fps / 6; i++) rig.update(camera, state, track, 1 / fps);
    return camera;
  };
  const slow = view(30);
  const fast = view(144);
  expect(fast.position.distanceTo(slow.position)).toBeLessThan(1e-6);
  expect(fast.quaternion.angleTo(slow.quaternion)).toBeLessThan(1e-6);
  expect(fast.fov).toBeCloseTo(slow.fov, 6);
});

it('keeps smooth tarmac steady across gearshifts and respects motion disable', () => {
  const rig = new CameraSystem('gt-r');
  const camera = new PerspectiveCamera();
  const state = new VehiclePhysics().telemetry;
  Object.assign(state, { speedMs: 30, gear: 2, throttle: 1 });
  rig.update(camera, state, levelTrack, 0);
  const rest = camera.quaternion.clone();
  state.gear = 3;
  rig.update(camera, state, levelTrack, 1 / 60);
  expect(camera.quaternion.angleTo(rest)).toBeLessThan(0.00001);
  for (let i = 0; i < 10; i++) rig.update(camera, state, levelTrack, 1 / 60);
  expect(camera.quaternion.angleTo(rest)).toBeLessThan(0.00001);
  rig.shakeScale = 0;
  Object.assign(state, { gear: 4, longG: -2, steerAngleRad: 0.05 });
  rig.update(camera, state, levelTrack, 1 / 60);
  expect(camera.quaternion.angleTo(rest)).toBeLessThan(0.00001);
});

it.each([30, 60, 144])('carries GT chase tightly through a chicane with minimal swing at %s FPS', fps => {
  for (const fov of [40, 42, 50]) {
    const rig = new CameraSystem('gt-r');
    const camera = new PerspectiveCamera(fov, 16 / 9);
    const state = new VehiclePhysics().telemetry;
    rig.baseFov = fov;
    state.speedMs = 22;
    let yaw = 2.8;
    let previousAim = yaw;
    state.orientation = quatFromYawPitchRoll(yaw, 0, 0);
    rig.update(camera, state, track, 0);
    const aim = new Vector3();
    for (let i = 1; i <= 3 * fps; i++) {
      const rate = 0.75 * Math.sin(2 * Math.PI * i / (3 * fps));
      yaw += rate / fps;
      const travel = yaw - 0.056 * rate;
      state.orientation = quatFromYawPitchRoll(yaw, 0, 0);
      state.angularVelocity.y = rate;
      state.latG = -rate * state.speedMs / 9.81;
      state.steerAngleRad = -rate * 0.146;
      state.velocity.x = -Math.sin(travel) * state.speedMs;
      state.velocity.z = -Math.cos(travel) * state.speedMs;
      state.position.x += state.velocity.x / fps;
      state.position.z += state.velocity.z / fps;
      rig.update(camera, state, track, 1 / fps);
      camera.getWorldDirection(aim);
      const boom = Math.atan2(camera.position.x - state.position.x, camera.position.z - state.position.z);
      const aimYaw = Math.atan2(-aim.x, -aim.z);
      const panRate = Math.asin(Math.sin(aimYaw - previousAim)) * fps;
      previousAim = aimYaw;
      expect(Math.abs(panRate - rate)).toBeLessThan(0.06);
      const swing = Math.sin(boom - yaw) * Math.sign(rate);
      expect(Math.abs(swing)).toBeLessThan(0.012);
      if (Math.abs(rate) > 0.72) {
        camera.updateMatrixWorld();
        const screenX = new Vector3().copy(state.position).project(camera).x;
        expect(Math.abs(screenX)).toBeLessThan(0.02);
      }
    }
  }
});

it('keeps the GT lens close to the chassis through a small high-speed correction', () => {
  const rig = new CameraSystem('gt-r');
  const camera = new PerspectiveCamera(48, 16 / 9);
  const car = new VehiclePhysics().telemetry;
  car.speedMs = 55;
  car.velocity.z = -55;
  rig.update(camera, car, track, 0);
  let yaw = 0;
  let previous = 0;
  const aim = new Vector3();
  for (let frame = 0; frame < 90; frame++) {
    const rate = 0.18 * Math.sin(2 * Math.PI * frame / 60);
    yaw += rate / 60;
    car.orientation = quatFromYawPitchRoll(yaw, 0, 0);
    car.velocity.x = -55 * Math.sin(yaw);
    car.velocity.z = -55 * Math.cos(yaw);
    car.angularVelocity.y = rate;
    car.latG = -rate * 55 / 9.81;
    car.steerAngleRad = -rate * 0.25;
    rig.update(camera, car, track, 1 / 60);
    camera.getWorldDirection(aim);
    const pan = Math.atan2(-aim.x, -aim.z);
    expect(Math.abs(pan - yaw)).toBeLessThan(0.004);
    expect(Math.abs((pan - previous) * 60 - rate)).toBeLessThan(0.03);
    previous = pan;
  }
});

it('keeps GT chase aligned at turn-in with camera motion disabled', () => {
  const rig = new CameraSystem('gt-r');
  const camera = new PerspectiveCamera();
  const state = new VehiclePhysics().telemetry;
  rig.shakeScale = 0;
  rig.update(camera, state, track, 0);
  const radius = Math.hypot(camera.position.x, camera.position.z);
  state.orientation = quatFromYawPitchRoll(-0.04, 0, 0);
  rig.update(camera, state, track, 1 / 60);
  expect(camera.position.x).toBeCloseTo(-radius * Math.sin(0.04), 6);
  expect(camera.position.z).toBeCloseTo(radius * Math.cos(0.04), 6);
});

it.each([30, 60, 144])('shows controlled GT braking, acceleration and release at %s FPS', fps => {
  const rig = new CameraSystem('gt-r');
  const camera = new PerspectiveCamera(48, 16 / 9);
  const car = new VehiclePhysics().telemetry;
  car.speedMs = 32;
  car.velocity.z = -32;
  rig.update(camera, car, track, 0);
  const rest = camera.position.clone();
  const apply = (g: number, seconds: number) => {
    car.longG = g;
    for (let i = 0; i < Math.round(fps * seconds); i++) rig.update(camera, car, track, 1 / fps);
  };
  apply(-1.6, 0.5);
  expect(camera.position.z).toBeLessThan(rest.z - 0.04);
  expect(camera.position.y).toBeLessThan(rest.y - 0.01);
  apply(0.8, 0.5);
  expect(camera.position.z).toBeGreaterThan(rest.z + 0.05);
  expect(camera.position.y).toBeGreaterThan(rest.y + 0.015);
  apply(0, 1);
  expect(camera.position.distanceTo(rest)).toBeLessThan(0.001);
  expect(camera.fov).toBeCloseTo(48 + 4 * (32 / 84) ** 2);
});

it('tracks GT turn-in promptly and resists sideways loads once rotation stops', () => {
  const rig = new CameraSystem('gt-r');
  const camera = new PerspectiveCamera(48, 16 / 9);
  const car = new VehiclePhysics().telemetry;
  car.speedMs = 30;
  car.velocity.z = -30;
  rig.update(camera, car, track, 0);
  const rest = camera.position.clone();
  car.orientation = quatFromYawPitchRoll(0.05, 0, 0);
  rig.update(camera, car, track, 1 / 60);
  expect(camera.position.x - rest.x).toBeGreaterThan(0.25);
  expect(camera.position.x - rest.x).toBeLessThan(0.32);
  car.steerAngleRad = -0.22;
  car.latG = -1.5;
  car.longG = -1.5;
  for (let i = 0; i < 30; i++) rig.update(camera, car, track, 1 / 60);
  expect(Math.atan2(camera.position.x - car.position.x, camera.position.z - car.position.z)).toBeCloseTo(0.05, 4);
  const aim = camera.getWorldDirection(new Vector3());
  expect(Math.atan2(-aim.x, -aim.z)).toBeCloseTo(0.05 - 0.002 * 0.85 * Math.tanh(1.5 / 1.4), 4);
  car.position.x += 120;
  car.orientation = quatFromYawPitchRoll(0, 0, 0);
  rig.update(camera, car, track, 1 / 60);
  expect(camera.position.sub(new Vector3(120, 0, 0)).distanceTo(rest)).toBeLessThan(1e-6);
});

it('uses exact Chase Near and Chase Far factory mounts in preview and respects saved offsets', () => {
  const rig = new CameraSystem('gt-r');
  const camera = new PerspectiveCamera(48, 16 / 9);
  const state = new VehiclePhysics().telemetry;
  const position = () => {
    rig.createPreview().update(camera, state, levelTrack, 0);
    return camera.position.clone().sub(state.position);
  };
  expect(rig.defaultOffsets('chase')).toEqual(NEUTRAL);
  expect(position().z).toBeCloseTo(6.0, 6);
  expect(position().y).toBeCloseTo(2.05 - 0.43, 6);
  rig.profiles.chase = { ...NEUTRAL, distance: -50, height: 10 };
  expect(position().z).toBeCloseTo(5.5, 6);
  expect(position().y).toBeCloseTo(2.15 - 0.43, 6);
  delete rig.profiles.chase;
  expect(position().z).toBeCloseTo(6.0, 6);
  expect(position().y).toBeCloseTo(2.05 - 0.43, 6);

  rig.setMode('chase-far');
  expect(position().z).toBeCloseTo(7.2, 6);
  expect(position().y).toBeCloseTo(2.55 - 0.43, 6);
});

it.each([30, 60, 144])('tracks small GT body tilts without moving the mount or overshooting at %s FPS', fps => {
  const rig = new CameraSystem('gt-r');
  const camera = new PerspectiveCamera(48, 16 / 9);
  const state = new VehiclePhysics().telemetry;
  state.speedMs = 35;
  state.velocity.z = -35;
  rig.shakeScale = 1;
  rig.update(camera, state, levelTrack, 0);
  const rest = camera.position.clone();
  const base = camera.quaternion.clone();
  for (const sign of [1, -1, 0]) {
    state.orientation = quatFromYawPitchRoll(0, sign * 0.005, sign * 0.008);
    const target = sign * 0.008 * 0.55 * 0.2275;
    let last = Infinity;
    for (let i = 0; i < fps / 2; i++) {
      rig.update(camera, state, levelTrack, 1 / fps);
      const relative = base.clone().invert().multiply(camera.quaternion);
      const roll = 2 * Math.atan2(relative.z, relative.w);
      const error = Math.abs(target - roll);
      expect(error).toBeLessThanOrEqual(last);
      expect(Math.abs(roll)).toBeLessThanOrEqual(0.0044 * 0.2275);
      expect(camera.position.distanceTo(rest)).toBeLessThan(1e-8);
      last = error;
    }
    expect(last).toBeLessThan(1e-6);
    const relative = base.clone().invert().multiply(camera.quaternion);
    expect(2 * Math.atan2(relative.x, relative.w)).toBeCloseTo(sign * 0.005 * 0.32 * 0.2275, 6);
  }
});

it.each([30, 60, 144])('keeps a level chase horizon with steering alone at %s FPS', fps => {
  const rig = new CameraSystem('gt-r');
  const camera = new PerspectiveCamera(48, 16 / 9);
  const state = new VehiclePhysics().telemetry;
  state.speedMs = 32;
  state.velocity.z = -32;
  for (const sign of [1, -1, 0]) {
    state.steerAngleRad = sign * .06;
    state.latG = sign * 1.2;
    for (let i = 0; i < fps; i++) rig.update(camera, state, levelTrack, 1 / fps);
    expect(new Vector3(1, 0, 0).applyQuaternion(camera.quaternion).y).toBeCloseTo(0, 3);
  }
});

it('keeps Chase Near rear bumper cleanly above bottom telemetry HUD at 0 km/h and 250 km/h', () => {
  const rig = new CameraSystem('gt-r');
  const camera = new PerspectiveCamera(48, 16 / 9);
  const car = new VehiclePhysics().telemetry;
  for (const kmh of [0, 250]) {
    const speed = kmh / 3.6;
    car.speedMs = speed;
    car.velocity.z = -speed;
    car.longG = kmh ? 0.6 : 0;
    for (let i = 0; i < 90; i++) rig.update(camera, car, levelTrack, 1 / 60);
    camera.updateMatrixWorld();
    // Bottom telemetry HUD (.gt-dash) occupies ~11% on 1080p and ~12.5% on 720p (ndcY <= -0.75).
    const diffuser = new Vector3(0, -0.31, 2.43).add(car.position).project(camera);
    const rearBumper = new Vector3(0, -0.08, 2.30).add(car.position).project(camera);
    const rearWing = new Vector3(0, 0.90, 2.20).add(car.position).project(camera);
    expect(diffuser.y).toBeGreaterThan(-0.72);
    expect(rearBumper.y).toBeGreaterThan(-0.55);
    expect(rearWing.y).toBeGreaterThan(0);
    expect(rearWing.y).toBeLessThan(0.20);
    if (kmh === 0) {
      expect(camera.fov).toBeCloseTo(48, 5);
      expect(camera.position.z - car.position.z).toBeCloseTo(6.0, 5);
    } else {
      expect(Math.abs(camera.fov - (48 + 4 * (speed / 84) ** 2))).toBeLessThan(0.011);
      expect(camera.position.z - car.position.z).toBeLessThanOrEqual(6.12);
    }
  }
  for (const mode of ['hood', 'cockpit', 'bumper'] as const) {
    rig.setMode(mode);
    rig.update(camera, car, levelTrack, 0);
    expect(camera.view?.enabled).toBe(false);
  }
});

it('retires the legacy close-up while keeping other views and explicitly reapplied GT edits', () => {
  const modes = new CameraSystem('gt-r').order;
  const cockpit = { ...NEUTRAL, yaw: 2 };
  const saved = { chase: { ...NEUTRAL, distance: -170, height: -44, fov: -7 }, cockpit };
  expect(loadCameraProfiles(saved, modes)).toEqual({ cockpit });
  expect(loadCameraProfiles({ ...saved, chaseRevision: 1 }, modes)).toEqual(saved);
  const custom = { ...saved, chase: { ...saved.chase, distance: -120 } };
  expect(loadCameraProfiles(custom, modes)).toEqual(custom);
});

it('translates GT chase under tyre force with no added yaw or FOV change', () => {
  const rig = new CameraSystem('gt-r');
  const camera = new PerspectiveCamera(48, 16 / 9);
  const car = new VehiclePhysics().telemetry;
  car.speedMs = 32;
  car.velocity.z = -32;
  car.gear = 3;
  const settle = () => {
    for (let i = 0; i < 60; i++) rig.update(camera, car, track, 1 / 60);
  };
  settle();
  const rest = camera.position.clone(), fov = camera.fov;
  for (const wheel of car.wheels) Object.assign(wheel, { grounded: true, normalLoadN: 3200, latForceN: 3800 });
  settle();
  expect(camera.position.x - rest.x).toBeLessThan(-0.015);
  expect(camera.position.x - rest.x).toBeGreaterThan(-0.031);
  expect(camera.getWorldDirection(new Vector3()).x).toBeCloseTo(0, 5);
  car.brake = 1;
  car.longG = -1.4;
  for (const wheel of car.wheels) Object.assign(wheel, { latForceN: 0, longForceN: -3800 });
  settle();
  expect(camera.position.z - rest.z).toBeLessThan(-0.05);
  expect(camera.position.x).toBeCloseTo(rest.x, 5);
  expect(camera.fov).toBeCloseTo(fov, 5);
});

it('converges monotonically with uneven render intervals, stalls and invalid dt', () => {
  const spring = new Spring();
  for (const target of [6.5, -3, 0]) {
    for (const dt of [0, 1 / 144, 1 / 30, NaN, -1, Infinity, 0.12, 1 / 60, 2]) {
      const before = Math.abs(target - spring.value);
      const value = spring.step(target, 18, dt);
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(target - value)).toBeLessThanOrEqual(before);
    }
    expect(spring.value).toBeCloseTo(target, 10);
  }
});

it('accumulates sub-threshold FOV changes without reprojecting steady frames', () => {
  const camera = new PerspectiveCamera();
  const rig = new CameraSystem('gt-r');
  const car = new VehiclePhysics().telemetry;
  rig.update(camera, car, track, 0);
  let updates = 0, last = camera.fov;
  const project = camera.updateProjectionMatrix.bind(camera);
  camera.updateProjectionMatrix = () => {
    expect(Math.abs(camera.fov - last)).toBeGreaterThan(0.01);
    last = camera.fov;
    updates++;
    project();
  };
  car.speedMs = 12;
  for (let i = 0; i < 240; i++) rig.update(camera, car, track, 1 / 120);
  expect(updates).toBeGreaterThan(0);
  expect(updates).toBeLessThan(14);
  expect(Math.abs(camera.fov - (48 + 4 * (12 / 84) ** 2))).toBeLessThan(0.01);
});

it.each(['kerb', 'grass', 'gravel', 'dirt', 'asphalt'] as const)(
  'captures brief %s contact or compression and settles back on clean tarmac', surface => {
    const camera = new PerspectiveCamera();
    const rig = new CameraSystem('gt-r');
    const car = new VehiclePhysics().telemetry;
    car.speedMs = 40;
    car.velocity.z = -40;
    rig.update(camera, car, levelTrack, 0);
    const rest = camera.position.clone();
    const wheel = car.wheels[0];
    wheel.grounded = true;
    wheel.suspensionVelocity = 0.3;
    for (let i = 1; i <= 60; i++) {
      car.time = i / 60;
      rig.sampleRoad(car);
      rig.update(camera, car, levelTrack, 1 / 60);
      expect(camera.position.distanceTo(rest)).toBeLessThan(1e-9);
    }
    wheel.surface = surface;
    wheel.suspensionVelocity = surface === 'asphalt' ? 3 : 0;
    rig.sampleRoad(car);
    wheel.surface = 'asphalt';
    wheel.suspensionVelocity = 0;
    rig.sampleRoad(car);
    car.time += 1 / 60;
    rig.update(camera, car, levelTrack, 1 / 60);
    expect(camera.position.distanceTo(rest)).toBeGreaterThan(0.0001);
    expect(camera.position.distanceTo(rest)).toBeLessThan(0.01);
    car.time += 0.5;
    rig.update(camera, car, levelTrack, 0.5);
    expect(camera.position.distanceTo(rest)).toBeLessThan(1e-9);
  });

it('reuses pose outputs for fractional ticks and snaps on teleport', () => {
  const car = new VehiclePhysics().telemetry;
  const start = new Vector3().copy(car.position);
  const initial = new Quaternion();
  const position = new Vector3(), orientation = new Quaternion();
  car.position.x += 1;
  car.orientation = quatFromYawPitchRoll(1.2, 0, 0);
  for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
    interpolatePose(start, initial, car, alpha, position, orientation);
    expect(position.x).toBeCloseTo(start.x + alpha, 8);
    expect(initial.angleTo(orientation)).toBeCloseTo(1.2 * alpha, 6);
  }
  car.position.x += 100;
  interpolatePose(start, initial, car, 0, position, orientation);
  expect(position.x).toBe(car.position.x);
  expect(initial.angleTo(orientation)).toBeCloseTo(1.2, 6);
});

it('limits chassis roll even at maximum camera motion', () => {
  const rig = new CameraSystem('gt-r');
  rig.shakeScale = 1.5;
  const camera = new PerspectiveCamera(48, 16 / 9);
  const car = new VehiclePhysics().telemetry;
  car.speedMs = 40;
  car.velocity.z = -40;
  car.orientation = quatFromYawPitchRoll(0, 0, .032);
  for (let i = 0; i < 90; i++) rig.update(camera, car, levelTrack, 1 / 60);
  const right = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  expect(Math.abs(Math.atan2(right.y, up.y))).toBeCloseTo(.032 * .15, 6);
});
