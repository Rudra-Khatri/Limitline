// Run with npm run benchmark:steering. Import a JSON trace in GT3-Steering-Lab.html.
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { quatRotateVec3, vec3 } from '../src/core/math';
import { DigitalDrive } from '../src/input/gtSteering';
import { DEFAULT_GT_R_SETUP, GT_R_SPEC } from '../src/physics/vehicleConfig';
import { getSteeringLockRad, PHYSICS_DT as dt, VehiclePhysics, type GroundSample } from '../src/physics/vehiclePhysics';

const dir = process.env.GT_TRACE_DIR || join(tmpdir(), 'limitline-steering');
mkdirSync(dir, { recursive: true });
const deg = 180 / Math.PI;
const dry = { wetness: 0, slipstreamFactor: 0 };
const road: GroundSample = {
  groundY: 0, normal: vec3(0, 1, 0), surface: 'asphalt', kerbBumpM: 0, trackS: 0,
  trackOffset: 0, onTrack: true, trackRubbering: 0, barrierPenetrationM: 0, barrierNormalX: 0, barrierNormalZ: 0,
};
// [initial km/h, number of 300 Hz ticks]. The key schedule matches the lab.
const tests = { tap: [240, 750], gap: [140, 1260], hold: [140, 1260], sweep: [140, 1260], reverse: [180, 930],
  fixed: [140, 1200], coast: [140, 1260], power: [140, 1260], braking: [140, 1260], hairpin: [50, 1260] };
type Test = keyof typeof tests;
function keyAt(test: Test, tick: number) {
  if (test === 'fixed' || tick < 90) return 0;
  if (test === 'tap') return Number(tick < 120);
  if (test === 'reverse') return tick < 270 ? 1 : tick < 450 ? -1 : 0;
  if (test === 'sweep') return Number(tick < 900 && (tick - 90) % 60 < 30);
  if (test === 'gap' && tick >= 480 && tick < 510) return 0;
  return Number(tick < 900);
}

function run(test: Test, sign: number, trial: boolean) {
  const [kmh, ticks] = tests[test], speed = kmh / 3.6;
  const name = [test, trial ? 'progressive' : 'classic', sign > 0 ? 'right' : 'left'].join('-');
  const car = new VehiclePhysics(DEFAULT_GT_R_SETUP, undefined, GT_R_SPEC);
  car.assists.abs = true;
  car.assists.tractionControl = 2;
  car.reset(vec3(), 0);
  car.velocity.z = -speed;
  car.wheelOmega.forEach((_,i) => car.wheelOmega[i] = speed / (i < 2 ? car.spec.tyreRadiusFrontM : car.spec.tyreRadiusRearM));
  car.powertrain.gear = Math.round(speed / 12);
  const keys = new DigitalDrive();
  const rows = [];
  let distance = 0;
  for (let i = 0; i < ticks; i++) {
    const fixed = test === 'fixed';
    const key = sign * keyAt(test, i);
    const free = test === 'power' || test === 'coast' || test === 'braking';
    // Test stand only. Match speed magnitude without rotating the velocity vector.
    if (!free || i < 480) {
      const scale = speed / Math.hypot(car.velocity.x, car.velocity.z);
      car.velocity.x *= scale;
      car.velocity.z *= scale;
    }
    const v = Math.hypot(car.velocity.x, car.velocity.z);
    const limit = getSteeringLockRad(v, car.spec);
    const command = keys.step(key, 0, 0, 0.25, dt, trial ? v : undefined, 1.2);
    const steer = fixed ? sign * Math.max(0,Math.min(1,(i-90)/105)) * 0.013 / limit
      : command;
    const throttle = free && i >= 480 ? Number(test === 'power') : 0.23;
    const brake = test === 'braking' && i >= 480 && i < 600 ? 0.6 : 0;
    const vx = -car.velocity.z, vy = car.velocity.x;
    car.step({ throttle, brake, steer, keyboardSteering: fixed ? undefined : true,
      shiftUp: false, shiftDown: false, pitLimiterToggle: false }, () => road, dry);
    const t = car.telemetry, [fl,fr,rl,rr] = t.wheels;
    const f = quatRotateVec3(vec3(),car.orientation,vec3(0,0,-1));
    const dx = -car.velocity.z, dy = car.velocity.x;
    distance += Math.hypot(dx,dy) * dt;
    rows.push({ key, x: -car.position.z, y: car.position.x, distance, speedMs: t.speedMs,
      headingDeg: Math.atan2(f.x,-f.z)*deg, yawDegS: -car.angularVelocity.y*deg,
      curvature: Math.atan2(vx*dy-vy*dx,vx*dx+vy*dy)/(v*dt),
      steerDeg: (fl.steerAngleRad+fr.steerAngleRad)*deg/2, limitDeg: limit*deg,
      steerBeforeAssistDeg: (t.requestedSteerRad ?? 0)*deg, assistDeg: (t.assistSteerRad ?? 0)*deg,
      targetDeg: ((t.requestedSteerRad ?? 0)+(t.assistSteerRad ?? 0))*deg,
      frontSlipDeg: (fl.slipAngleRad+fr.slipAngleRad)*deg/2, rearSlipDeg: (rl.slipAngleRad+rr.slipAngleRad)*deg/2,
      frontFyN: fl.latForceN+fr.latForceN, rearFyN: rl.latForceN+rr.latForceN,
      frontLoadN: fl.normalLoadN+fr.normalLoadN, rearLoadN: rl.normalLoadN+rr.normalLoadN,
      lateralG: t.latG, throttle: t.throttle, brake: t.brake, tcCut: t.tractionControlCut });
  }
  writeFileSync(join(dir,name+'.json'), JSON.stringify({schema:'gt3-trace-1',name,dt,rows}));
  const end = rows.at(-1)!;
  const peak = (field: 'steerDeg'|'yawDegS') => Math.max(...rows.map(r => Math.abs(r[field])));
  const before = rows[479];
  const stats = test === 'tap' ? {
    peakDeg: peak('steerDeg'), integralDegSec: rows.reduce((s, r) => s + r.steerDeg * dt, 0),
    peakYawDegS: peak('yawDegS'), headingDeg: end.headingDeg, offsetM: end.y,
  } : test === 'sweep' ? {
    minYawDegS: Math.min(...rows.slice(480, 840).map(r => r.yawDegS * sign)),
    maxYawDegS: Math.max(...rows.slice(480, 840).map(r => r.yawDegS * sign)),
    meanLateralG: rows.slice(480, 840).reduce((sum, r) => sum + r.lateralG * sign, 0) / 360,
  } : test === 'reverse' ? {
    yawCrossingMs: rows.slice(270).findIndex(r => r.yawDegS * sign < 0) * dt * 1000,
  } : {
    angleDeg: before.steerDeg, angleRatio100ms: rows[509].steerDeg / before.steerDeg,
    minArcRatio400ms: Math.min(...rows.slice(480, 600).map(r => r.curvature / before.curvature)),
    lateralG: before.lateralG, speedAfter15m: rows.find(r => r.distance >= before.distance + 15)!.speedMs * 3.6,
  };
  console.log(name, Object.entries(stats).map(([k, v]) => k + '=' + v.toFixed(4)).join(' '));
}
for (const test of Object.keys(tests) as (keyof typeof tests)[]) {
  for (const sign of [1,-1]) for (const trial of [false,true]) run(test,sign,trial);
}
