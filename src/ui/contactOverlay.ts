import { quatInvRotateVec3, quatRotateVec3, vec3 } from '../core/math';
import type { VehicleTelemetry } from '../core/types';
import { gripUse, LAT_AXIS, LONG_AXIS } from '../physics/contactMetrics';

const degrees = (value: number) => (value * 180 / Math.PI).toFixed(1);
const percent = (value = 0) => Math.round(value * 100) + '%';

// Read-only, with no drawing or formatting work until F8 is pressed.
export class ContactOverlay {
  private panel?: HTMLCanvasElement;
  private last = -Infinity;
  private active = false;
  constructor() { window.addEventListener('keydown', this.toggle); }
  private toggle = (e: KeyboardEvent) => {
    if (e.code !== 'F8' || e.repeat || !this.active || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (this.panel) return this.hide();
    const panel = this.panel = document.createElement('canvas');
    panel.width = 1240;
    panel.height = 532;
    panel.setAttribute('aria-label', 'Live tyre contact telemetry. F8 to close.');
    panel.style.cssText = 'position:fixed;left:12px;top:16%;width:min(620px,96vw,150vh);z-index:9999;pointer-events:none;border-radius:8px;background:#06111bf2';
    document.body.append(panel);
    this.last = -Infinity;
  };
  private hide() { this.panel?.remove(); this.panel = undefined; }
  dispose() { window.removeEventListener('keydown', this.toggle); this.hide(); }

  update(active: boolean, t: VehicleTelemetry) {
    this.active = active;
    if (!this.panel) return;
    if (!active) return this.hide();
    const now = performance.now();
    if (now - this.last < 65) return;
    this.last = now;
    const ctx = this.panel.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, 620, 266);
    ctx.font = '13px monospace';
    const ink = '#e9f3fc', cyan = '#75e9de';
    const label = (s: string, x: number, y: number, color = ink) => {
      ctx.fillStyle = color;
      ctx.fillText(s, x, y);
    };
    const f = quatRotateVec3(vec3(), t.orientation, vec3(0, 0, -1));
    const v = quatInvRotateVec3(vec3(), t.orientation, t.velocity);
    const yaw = -quatInvRotateVec3(vec3(), t.orientation, t.angularVelocity).y;
    const moving = Math.hypot(t.velocity.x, t.velocity.z) > 0.25;
    label('TYRE CONTACT    F8 close    +right / +drive    ' + t.speedKmh.toFixed(1) + ' km/h', 14, 20, cyan);
    label('Heading ' + degrees(Math.atan2(f.x, -f.z)) + '°   Travel ' +
      (moving ? degrees(Math.atan2(t.velocity.x, -t.velocity.z)) + '°' : '—') +
      '   Sideslip ' + (moving ? degrees(Math.atan2(v.x, -v.z)) + '°' : '—') + '   Yaw ' + degrees(yaw) + '°/s', 14, 41);
    label('Request ' + degrees(t.requestedSteerRad ?? 0) + '°   Rack ' + degrees(t.steerAngleRad) +
      '°   Lateral ' + t.latG.toFixed(2) + ' g   Longitudinal ' + t.longG.toFixed(2) + ' g', 14, 61);
    label('Steer Δ ' + degrees(t.assistSteerRad ?? 0) + '°   Brake added ' + percent(t.brakeAssistAdded) + '   TC cut ' + percent(t.tractionControlCut) +
      '    ABS release ' + percent(t.absRelease), 14, 81);
    const cols = [14, 65, 127, 194, 264, 333, 401, 465, 529];
    ['Wheel','α deg','κ %','Fz N','Fx N','Fy N','mm','Used','μFz N'].forEach((s,i) => label(s, cols[i], 107, cyan));
    t.wheels.forEach((w,i) => {
      const y = 132 + 31 * i, load = w.normalLoadN * w.effectiveMu, used = gripUse(w);
      const color = used > 0.95 ? '#ff886c' : used > 0.8 ? '#ffce6c' : cyan;
      [w.id, degrees(w.contactSlipRad ?? w.slipAngleRad), (100*w.slipRatio).toFixed(1),
        w.normalLoadN.toFixed(), w.longForceN.toFixed(), w.latForceN.toFixed(),
        (w.suspensionCompression*1000).toFixed(1), percent(used), load.toFixed()]
        .forEach((s,j) => label(s, cols[j], y, j === 7 ? color : ink));
      ctx.strokeStyle = '#638198';
      ctx.beginPath(); ctx.arc(598, y-5, 12, 0, Math.PI*2); ctx.stroke();
      if (load <= 0) return;
      const x = 598 + 12 * w.latForceN / (LAT_AXIS * load);
      const z = y - 5 - 12 * w.longForceN / (LONG_AXIS * load);
      ctx.strokeStyle = ctx.fillStyle = color;
      ctx.beginPath(); ctx.moveTo(598,y-5); ctx.lineTo(x,z); ctx.stroke();
      ctx.beginPath(); ctx.arc(x,z,2.5,0,Math.PI*2); ctx.fill();
    });
    label('Circle = grip limit   ↑ drive   → right   mm = suspension compression',14,253,'#a5bdce');
  }
}
