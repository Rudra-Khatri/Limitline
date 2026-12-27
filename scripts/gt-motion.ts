import { DigitalDrive } from '../src/input/gtSteering';
import { quatInvRotateVec3, vec3 } from '../src/core/math';
import { DEFAULT_GT_R_SETUP, GT_R_SPEC } from '../src/physics/vehicleConfig';
import { PHYSICS_DT as dt, VehiclePhysics, type GroundSample } from '../src/physics/vehiclePhysics';

const dry = { wetness: 0, slipstreamFactor: 0 };
const road: GroundSample = {
  groundY: 0, normal: vec3(0, 1, 0), surface: 'asphalt', kerbBumpM: 0, trackS: 0,
  trackOffset: 0, onTrack: true, trackRubbering: 0, barrierPenetrationM: 0, barrierNormalX: 0, barrierNormalZ: 0,
};
const controls = { throttle: 0.23, brake: 0, steer: 0, shiftUp: false, shiftDown: false,
  pitLimiterToggle: false, keyboardSteering: false };
function rolling(speed = 30, assist = 0) {
  const c = new VehiclePhysics(DEFAULT_GT_R_SETUP, { abs: true, tractionControl: 2, steeringAssist: assist,
    autoGears: true, brakeAssist: false, racingLine: false, pitLimiterAssist: false }, GT_R_SPEC);
  c.reset(vec3(), 0);
  c.velocity.z = -speed;
  c.wheelOmega.fill(speed / c.spec.tyreRadiusRearM);
  c.powertrain.gear = Math.round(speed / 12);
  for (let tick = 0; tick < 90; tick++) c.step(controls, () => road, dry);
  return c;
}
import {writeFileSync} from 'node:fs';
const scenarios = {
  sweep: () => 0.36,
  taps: (i:number) => +(i<450 && i%60<18),
  reversal: (i:number) => i<105 ? 1 : i<210 ? -1 : 0,
  entry: (i:number) => i<220 ? 0.42 : 0,
  exit: (i:number) => Math.min(0.5,Math.max(0,(250-i)/240)),
  release: (i:number) => +(i<180),
  kerb: () => 0,
};
function record(name:string, demand:(i:number)=>number) {
  const c = rolling(32), keys = new DigitalDrive(), edge = c.position.z-3;
  const frames = [], rows:number[][] = [];
  const digital = ['taps','reversal','release'].includes(name);
  for(let i=0;i<(name==='sweep'?1200:600);i++){
    const key = demand(i);
    keys.step(key,0,0,0.25,dt);
    const steer = digital ? keys.steer*(1+0.2*(1-Math.abs(keys.steer))) : key;
    c.step({...controls,steer,keyboardSteering:digital,
      brake:name==='entry' && i<140 ? 0.6 : 0,
      throttle:name==='exit' && i>120 ? 1 : name==='entry'?0:0.23},
      (x,z)=>name==='kerb' && x<0 && z<edge && z>edge-0.6 ? {...road,surface:'kerb',kerbBumpM:0.012}:road,dry);
    const t=c.telemetry, v=quatInvRotateVec3(vec3(),c.orientation,c.velocity);
    const values=[-c.angularVelocity.y,Math.atan2(v.x,-v.z),t.latG,t.steerAngleRad,...t.wheels.map(w=>w.suspensionCompression)];
    rows.push([...values,...values.map((x,j)=>i?(x-rows[i-1][j])/dt:0)]);
    if(i%5===0) frames.push(structuredClone(t));
  }
  const peaks=rows[0].map((_,j)=>Math.max(...rows.map(row=>Math.abs(row[j]))));
  console.log(name,peaks.map(x=>+x.toFixed(4)).join(' '));
  return {frames,rows};
}
import {GT_RESPONSE, GT_BASELINE, GT_TRANSIENT} from '../src/physics/gtResponse';
import {CameraSystem} from '../src/graphics/cameraSystem';
import {PerspectiveCamera} from 'three';
import {createPortoCircuit} from '../src/track/gtCircuits';
const track=createPortoCircuit();
function replay(frames:ReturnType<typeof record>['frames'], preset:typeof GT_RESPONSE){
  Object.assign(GT_RESPONSE,preset);
  const rig=new CameraSystem(GT_R_SPEC.id), camera=new PerspectiveCamera(62,16/9);
  let last=0;
  return frames.map((frame,i)=>{
    const q=camera.quaternion.clone();
    rig.update(camera,frame,track,1/60);
    const rate=i?q.angleTo(camera.quaternion)*60:0;
    const acceleration=i>1?(rate-last)*60:0;
    last=rate;
    return [rate,acceleration];
  });
}
const output=Object.entries(scenarios).map(([name,demand])=>{
  Object.assign(GT_RESPONSE,GT_BASELINE);
  const before=record(name,demand);
  Object.assign(GT_RESPONSE,GT_TRANSIENT);
  const after=record(name,demand);
  const cameras=[GT_BASELINE,GT_TRANSIENT].map(p=>replay(after.frames,p));
  console.log('camera peak speed change',cameras.map(rows=>Math.max(...rows.map(r=>Math.abs(r[1])))));
  return {name,before:before.rows,after:after.rows,cameras};
});
writeFileSync(process.env.GT_MOTION_PATH || '/tmp/gt-motion.json',JSON.stringify(output));
