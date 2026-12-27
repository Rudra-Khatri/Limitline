import { clamp, lerp } from '../core/math';
import { storage } from '../core/storage';
import type { ControlSettings, DriverAssists } from '../core/types';
import { getInitialControlSettings, InputManager } from '../input/inputManager';
import { PHYSICS_DT, VehiclePhysics } from '../physics/vehiclePhysics';
import type { RaceEvent } from '../sim/raceEvents';
import { buildRacingLine } from '../track/racingLine';
import { drawGuidance } from '../ui/raceMap';
import { TouchDriving } from '../ui/touchDriving';

// Offline practice when a WebGL2 context is unavailable. Use the race car,
// ground queries, control bindings and guide even on the canvas renderer.
export async function canvasPractice(canvas: HTMLCanvasElement, root: HTMLElement, event: RaceEvent): Promise<void> {
  const ctx = canvas.getContext('2d')!;
  const [track, controls, assists] = await Promise.all([
    event.circuit.createTrack(), storage.getKV<ControlSettings>('controls'),
    storage.getKV<DriverAssists>('assists:gt'),
  ]);
  const physics = new VehiclePhysics(event.defaultSetup, assists ?? undefined, event.car);
  physics.setDamageEnabled(assists?.carDamage === true);
  if (!assists) {
    physics.assists.abs = true;
    physics.assists.tractionControl = 2;
  }
  const car = physics.telemetry;
  const ground = track.queryGround.bind(track);
  const guide = buildRacingLine(track);
  const road = new Path2D();
  const edge = new Path2D();
  for (const sign of [-1, 1]) {
    for (let i = 0; i < track.samples.length; i++) {
      const { pos, right, halfWidth, leftBarrier, rightBarrier } = track.samples[i];
      const wall = sign < 0 ? leftBarrier : rightBarrier;
      const x = pos.x + right.x * halfWidth * sign, z = pos.z + right.z * halfWidth * sign;
      const wx = pos.x + right.x * wall * sign, wz = pos.z + right.z * wall * sign;
      if (!i) { road.moveTo(x, z); edge.moveTo(wx, wz); }
      else { road.lineTo(x, z); edge.lineTo(wx, wz); }
    }
    road.closePath();
    edge.closePath();
  }

  root.innerHTML = `<section class="canvas-practice interactive">
    <strong>LIMITLINE · 2D Practice</strong><span></span><output></output>
    <button class="btn">Pause</button><button class="btn">Reset</button>
  </section>`;
  const panel = root.querySelector('.canvas-practice')!;
  const [pause, reset] = panel.querySelectorAll('button');
  panel.querySelector('span')!.textContent = event.circuit.shortName + ' · ' + event.car.name;
  const status = panel.querySelector('output')!;
  let paused = false;
  function togglePause() {
    paused = !paused;
    pause.textContent = paused ? 'Resume' : 'Pause';
    input.releaseDrivingControls();
  }
  function resetCar() {
    const s = track.getSampleAtS(car.trackS);
    physics.reset(s.pos, Math.atan2(-s.tangent.x, -s.tangent.z), s.s, s.normal);
  }
  const input = new InputManager(getInitialControlSettings(controls), { onPauseToggle: togglePause, onResetCar: resetCar });
  const touch = new TouchDriving(root, input);
  pause.onclick = togglePause;
  reset.onclick = resetCar;
  window.addEventListener('blur', () => { if (!paused) togglePause(); });
  resetCar();

  const env = { wetness: 0, slipstreamFactor: 0, pitSpeedLimitMs: event.circuit.pitLimitKmh / 3.6 };
  let last = performance.now(), accumulator = 0, x = car.position.x, z = car.position.z;
  function frame(now: number) {
    const dt = clamp((now - last) / 1000, 0, 0.12);
    last = now;
    const { controls } = input.poll(dt, !paused, true, car.speedMs);
    if (!paused) accumulator += dt;
    while (accumulator >= PHYSICS_DT) {
      x = car.position.x;
      z = car.position.z;
      input.stepGtControls(controls, PHYSICS_DT, car.speedMs, car);
      physics.step(controls, ground, env);
      input.updateHaptics(car);
      accumulator -= PHYSICS_DT;
    }
    const alpha = accumulator / PHYSICS_DT;
    const q = car.orientation;
    const heading = Math.atan2(-2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x ** 2 + q.y ** 2));
    if (canvas.width !== innerWidth || canvas.height !== innerHeight) {
      canvas.width = innerWidth;
      canvas.height = innerHeight;
    }
    const scale = canvas.height / (55 + car.speedMs * 1.7);
    ctx.fillStyle = '#274936';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height * 0.70);
    ctx.scale(scale, scale);
    ctx.save();
    ctx.rotate(-heading);
    ctx.translate(-lerp(x, car.position.x, alpha), -lerp(z, car.position.z, alpha));
    ctx.fillStyle = '#42484e';
    ctx.fill(road, 'evenodd');
    ctx.strokeStyle = '#faf8df';
    ctx.lineWidth = 0.22;
    ctx.stroke(road);
    ctx.strokeStyle = '#e46a55';
    ctx.lineWidth = 0.45;
    ctx.stroke(edge);
    if (physics.assists.racingLine) {
      guide.update(car.trackS, car.speedMs, car.longG, dt, car);
      drawGuidance(ctx, guide.preview, 0.65);
    }
    ctx.restore();
    ctx.fillStyle = '#ccfc70';
    ctx.fillRect(-0.95, -2.25, 1.9, 4.5);
    ctx.fillStyle = '#131d26';
    ctx.fillRect(-0.8, -1.25, 1.6, 0.8);
    ctx.fillRect(-1.1, 1.75, 2.2, 0.38);
    ctx.restore();
    status.value = Math.round(car.speedKmh) + ' km/h · ' + (car.gear === -1 ? 'R' : car.gear || 'N');
    touch.update({ mode: 'practice', paused, resultsReady: false, onlineConnectionLost: false, telemetry: car }, !physics.assists.autoGears);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
