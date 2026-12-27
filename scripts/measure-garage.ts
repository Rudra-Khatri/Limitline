import { writeFileSync } from 'node:fs';
import { vec3 } from '../src/core/math';
import { getIceTorqueCurveNm } from '../src/physics/powertrain';
import { PHYSICS_DT, VehiclePhysics, type GroundSample } from '../src/physics/vehiclePhysics';
import { RACE_EVENTS } from '../src/sim/raceEvents';

const surface: GroundSample = {
  groundY: 0, normal: vec3(0, 1, 0), surface: 'asphalt', kerbBumpM: 0, trackS: 0, trackOffset: 0,
  onTrack: true, trackRubbering: .5, barrierPenetrationM: 0, barrierNormalX: 0, barrierNormalZ: 0,
};
const dry = { wetness: 0, slipstreamFactor: 0 };
const launch = { throttle: 1, brake: 0, steer: 0, shiftUp: false, shiftDown: false, pitLimiterToggle: false, raceLaunch: true };
const round = (value: number, digits = 0) => Number(value.toFixed(digits));
const results = Object.fromEntries(RACE_EVENTS.filter(event => event.circuit.id === 'red-bull-ring').map(({ car, defaultSetup }) => {
  const sim = new VehiclePhysics(defaultSetup, {
    autoGears: true, abs: true, tractionControl: 2, steeringAssist: 0,
    brakeAssist: false, racingLine: false, pitLimiterAssist: false,
  }, car);
  sim.reset(vec3(), 0);
  for (let i = 0; i < 300; i++) sim.step({ ...launch, throttle: 0 }, () => surface, dry);
  const targets = [60 * .44704, 100 / 3.6, 200 / 3.6];
  const times = targets.map(() => 0);
  let max = 0, previousSpeed = 0;
  for (let i = 1; i <= 90 / PHYSICS_DT; i++) {
    launch.steer = Math.max(-.2, Math.min(.2, -sim.position.x * .03 - sim.velocity.x * .045));
    sim.step(launch, () => surface, dry);
    const speed = -sim.velocity.z;
    max = Math.max(max, speed);
    targets.forEach((target, index) => {
      if (!times[index] && speed >= target) times[index] = (i - 1 + (target - previousSpeed) / (speed - previousSpeed)) * PHYSICS_DT;
    });
    previousSpeed = speed;
  }
  if (!times.every(Number.isFinite) || times.some(time => time === 0)) throw Error(`Unable to measure ${car.id} (${max * 3.6} km/h)`);
  let peakPower = 0, peakTorque = 0;
  for (let rpm = car.idleRpm; rpm <= car.limiterRpm; rpm++) {
    const torque = getIceTorqueCurveNm(rpm, car);
    peakPower = Math.max(peakPower, torque * rpm * Math.PI / 30_000);
    peakTorque = Math.max(peakTorque, torque);
  }
  const [mph60, kmh100, kmh200] = times.map(time => round(time, 2));
  return [car.id, { powerKw: round(peakPower), torqueNm: round(peakTorque), maxKmh: round(max * 3.6), mph60, kmh100, kmh200 }];
}));
console.table(results);
writeFileSync(new URL('../src/physics/garageBenchmarks.json', import.meta.url), JSON.stringify(results, null, 2) + '\n');
