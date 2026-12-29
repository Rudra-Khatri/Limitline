import { AiDriver } from '../ai/aiDriver';
import type { VehiclePhysics } from '../physics/vehiclePhysics';
import type { TrackSpline } from '../track/trackSpline';
import { MathUtils, type PerspectiveCamera } from 'three';
import { smoothstep } from '../core/math';
import { forwardDistance } from './raceControl';
import type { PitStop } from './pitStop';

// Only a booked stop takes control. Unbooked drive-throughs retain the pedals,
// including reverse. The driver and the pit controller use the same physics.
export class PitPilot {
  private driver = new AiDriver({name:'Pit assist', skill:0.94});
  active = false;
  private takeoverDistance = 0;

  update(pit: PitStop, car: VehiclePhysics, track: TrackSpline, dt: number, penalty: number,
    occupied: boolean, traffic: VehiclePhysics[], wetness: number) {
    const t = car.telemetry;
    const distance = forwardDistance(t.trackS, track.pitLane.entryS, track.totalLength);
    // Start earlier at racing speed. Aim for the speed the lane controller
    // can carry into its first bend, leaving room for wet braking.
    const decel = 9.2 - 2.8*wetness;
    const entrySpeed = Math.min(30,Math.sqrt(track.pitLane.speedLimitMs**2 +
      8*Math.max(0,(track.pitLane.speedControl?.[0] ?? 40)-12)));
    const braking = Math.min(track.totalLength*0.38,
      Math.max(48 + t.speedMs * 0.8, 18 + (t.speedMs**2-entrySpeed**2)/(2*decel)));
    if (!this.active && pit.phase === 'requested' && track.pitLane.boxes && t.gear >= 0 &&
        (distance < braking || distance > track.totalLength - 24) && t.wheels.some(w => w.grounded)) {
      this.takeoverDistance = braking;
      this.active = true;
    }
    const controls = pit.update(car, track, dt, this.active, penalty, occupied, traffic, wetness);
    if (pit.phase === 'idle') this.active = false;
    if (pit.phase === 'approach' && !this.active) {
      this.active = true;
      car.releasePitLimiter();
    }
    if (!this.active || pit.phase !== 'requested') return controls;
    if (distance > this.takeoverDistance + 16 && distance < track.totalLength - 32) {
      this.active = false;
      return;
    }
    const approach = this.driver.computeInputs(car, track, traffic, dt, wetness, undefined, true);
    const ahead = distance > track.totalLength - 32 ? 0 : distance;
    const speedError = t.speedMs - Math.sqrt(entrySpeed**2 + 2*decel*Math.max(0,ahead-14));
    if (speedError > -1.5) {
      approach.throttle = 0;
      approach.brake = Math.max(approach.brake, Math.min(0.92,0.22*(speedError+1.5)));
    }
    return approach;
  }
}

// Move from a rear tracking view through a plan view to a leading camera.
// Explicit yaw/pitch keeps the horizon stable even at straight down.
export class PitBroadcast {
  private bearing?: number;
  private station = 0;
  private service = 0;
  private radius = 0;

  reset() { this.bearing = undefined; }

  update(camera: PerspectiveCamera, pit: PitStop, track: TrackSpline,
    car: Pick<VehiclePhysics['telemetry'], 'position' | 'orientation'>, dt: number) {
    const box = track.getPitBoxDistance(pit.team);
    const s = pit.phase === 'service' ? box : pit.station ?? 0;
    const progress = pit.phase === 'service' ? pit.serviceProgress : pit.phase === 'exit' ? 1 : 0;
    const q = car.orientation;
    const yaw = Math.atan2(2*(q.w*q.y+q.x*q.z),1-2*(q.y*q.y+q.x*q.x));
    const first = this.bearing === undefined;
    const follow = first ? 1 : 1-Math.exp(-6*dt);
    const previous = this.bearing ?? yaw;
    const delta = yaw - previous;
    this.bearing = previous + Math.atan2(Math.sin(delta),Math.cos(delta))*follow;
    this.station = first ? s : MathUtils.lerp(this.station, Math.max(this.station,s), follow);
    this.service = first ? progress : MathUtils.lerp(this.service, progress, follow);

    const entry = smoothstep(0, Math.max(1,box-45), this.station);
    const lift = smoothstep(box-48, box-2, this.station);
    const drop = smoothstep(box+1, box+55, this.station);
    const exit = smoothstep(box+48, Math.max(box+49,track.pitLength-20), this.station);
    const above = lift - drop;
    const sweep = 0.12 + .31*entry + .93*lift + .42*smoothstep(0,1,this.service) + .94*drop + .31*exit;
    const angle = this.bearing - track.pitSide*sweep;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    const p = car.position;
    const reach = (10.5 - 4*entry + 4*exit) * (1-above);
    const clear = track.walls.cameraClearance(p,dx,dz,reach);
    this.radius = first ? clear : Math.min(clear,MathUtils.lerp(this.radius,clear,follow));
    const height = 6.7 - 2.7*entry + 4.8*above + 2.7*exit;
    // Trade boom length for elevation as a fence approaches.
    const rise = Math.sqrt(height*height + reach*reach - this.radius*this.radius);
    camera.position.set(p.x+dx*this.radius,p.y+.27+rise,p.z+dz*this.radius);
    camera.rotation.set(-Math.atan2(rise,this.radius),angle,0,'YXZ');
    camera.fov = Math.min(92,(43+4*above-3*Math.sin(this.service*Math.PI))*Math.max(1,1.32/camera.aspect));
    camera.updateProjectionMatrix();
  }
}
