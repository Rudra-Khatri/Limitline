import { expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import { PHYSICS_DT, VehiclePhysics } from '../src/physics/vehiclePhysics';
import { PitStop } from '../src/sim/pitStop';
import { PitPilot, PitBroadcast } from '../src/sim/pitPilot';
import { createMappedCircuit } from '../src/track/mappedCircuits';
import { pitMergeSections } from '../src/track/pitMerges';

const track = createMappedCircuit('red-bull-ring');
const ground = track.queryGround.bind(track);
const dt = PHYSICS_DT;
const env = {wetness:0,slipstreamFactor:0,pitSpeedLimitMs:track.pitLane.speedLimitMs};

it('takes a booked stop through service and hands back after exit', () => {
  const car = new VehiclePhysics();
  Object.assign(car.assists,{tractionControl:2,abs:true});
  const pit = new PitStop(5), pilot = new PitPilot(), camera = new PerspectiveCamera();
  const start = track.getSampleAtS(track.pitLane.entryS - 150);
  car.reset(start.pos,Math.atan2(-start.tangent.x,-start.tangent.z),start.s,start.normal);
  pit.request('hard');
  const crane = new PitBroadcast(), mark = track.getPitBoxPose(pit.team);
  let views = 0, error = 0, jump = 0, overhead = 0;
  const previous = camera.position.clone();
  for(let i=0;i<75/dt && pit.phase !== 'idle';i++) {
    const controls = pilot.update(pit,car,track,dt,0,false,[car],0);
    if (pit.phase === 'service') error = Math.max(error, Math.hypot(car.position.x-mark.position.x,car.position.z-mark.position.z));
    if (pilot.active && i%4===0) {
      crane.update(camera,pit,track,car.telemetry,dt*4);
      if (!views) expect((track.pitLane.entryS-car.telemetry.trackS+track.totalLength)%track.totalLength).toBeLessThan(100);
      if (pit.phase === 'service' && pit.serviceProgress > 0.25) {
        overhead++;
        expect(Math.hypot(camera.position.x-mark.position.x,camera.position.z-mark.position.z)).toBeLessThan(.15);
      }
      if (views) jump = Math.max(jump,camera.position.distanceTo(previous));
      previous.copy(camera.position);
      expect(camera.projectionMatrix.elements.every(Number.isFinite)).toBe(true);
      views++;
    }
    car.step(controls ?? {steer:0,throttle:0.35,brake:0,shiftUp:false,shiftDown:false,pitLimiterToggle:false},ground,{...env,pitDriving:!!controls});
  }
  expect(overhead).toBeGreaterThan(30);
  expect(error).toBeLessThan(0.01);
  expect(jump).toBeLessThan(1.2);
  expect(views).toBeGreaterThan(5);
  expect(pit.stops).toBe(1);
  expect(pit.phase).toBe('idle');
  expect(pilot.active).toBe(false);
},30000);

it('retains reverse for unbooked pit manoeuvres',()=>{
  const car = new VehiclePhysics();
  car.assists.pitLimiterAssist = true;
  const pit = new PitStop(2), pilot = new PitPilot();
  const p = track.getPitStation(track.getPitBoxDistance(2))!;
  car.reset(p.position,p.yaw,ground(p.position.x,p.position.z).trackS);
  for(let i=0;i<2/dt;i++){
    if(pilot.update(pit,car,track,dt,0,false,[car],0)) throw Error('Unexpected assist');
    car.step({autoReverse:true,brake:1,steer:0,throttle:0,shiftUp:false,shiftDown:false,pitLimiterToggle:false},ground,env);
  }
  expect(car.telemetry.gear).toBe(-1);
  expect(car.telemetry.speedMs).toBeGreaterThan(0.5);
});

it('reserves the trackside edge along each splitter',()=>{
  for(const run of pitMergeSections(track)) for(const row of run) {
    expect(track.pitKerbGap(row.mainS,track.pitSide)).toBe(true);
    expect(track.pitKerbGap(row.mainS,-track.pitSide)).toBe(false);
  }
});

it('slows an inverted car sliding on its roof',()=>{
  const car = new VehiclePhysics();
  const start = track.getSampleAtS(0);
  car.reset(start.pos,0,start.s,start.normal);
  Object.assign(car.orientation,{x:0,y:0,z:1,w:0});
  car.position.y = start.pos.y + 1.2 - car.restCgHeight - 0.01;
  Object.assign(car.velocity,{x:start.tangent.x*20,y:0,z:start.tangent.z*20});
  for(let i=0;i<0.65/dt;i++) {
    car.step({steer:0,throttle:0,brake:0,shiftUp:false,shiftDown:false,pitLimiterToggle:false},ground,env);
  }
  expect(car.telemetry.speedMs).toBeLessThan(18.7);
});

it('keeps the pit crew within the instance budgets throughout the tyre change',async()=>{
  const {PitCrew} = await import('../src/graphics/pitCrew');
  const crew = new PitCrew(0xd21831,0xf6d038);
  for(const side of [-1,1]) for(const p of [0,.16,.28,.44,.55,.69,.85,1]) {
    crew.update({x:0,y:0,z:0},0,p,'hard','medium',side);
    for (const child of crew.root.children) {
      const mesh = child as import('three').InstancedMesh;
      expect(mesh.count).toBeLessThanOrEqual(mesh.instanceMatrix.count);
      expect(mesh.instanceMatrix.array.every(Number.isFinite)).toBe(true);
    }
  }
});
