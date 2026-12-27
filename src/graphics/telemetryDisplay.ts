import * as THREE from 'three';
import type { VehicleTelemetry } from '../core/types';

// Reuse the wheel's LCD. Its physical width is only 10 cm, so prioritise the
// gear and speed and use a segmented rev strip instead of small labels.
export function telemetryDisplay(mesh: THREE.Mesh, limiter: number, projectUv = true) {
  const canvas = document.createElement('canvas');
  canvas.width = 384;
  canvas.height = 224;
  const ctx = canvas.getContext('2d')!;
  const screen = new THREE.CanvasTexture(canvas);
  screen.colorSpace = THREE.SRGBColorSpace;
  screen.userData.anisotropic = true;
  if (projectUv) {
    const geo = mesh.geometry = mesh.geometry.clone();
    geo.computeBoundingBox();
    const { min, max } = geo.boundingBox!;
    const pos = geo.attributes.position;
    const uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2);
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) - min.x) / (max.x - min.x), (pos.getY(i) - min.y) / (max.y - min.y));
    }
    geo.setAttribute('uv', uv);
  }
  mesh.material = new THREE.MeshStandardMaterial({
    name: 'Wheel telemetry', color: 0, emissive: 0xffffff, emissiveMap: screen,
    emissiveIntensity: 1.6, roughness: 0.92, side: THREE.DoubleSide, toneMapped: false,
  });
  mesh.material.addEventListener('dispose', () => screen.dispose());
  let lastGear = -2, lastSpeed = -1, lastBars = -1;
  return (t: VehicleTelemetry) => {
    const speed = Math.round(Math.abs(t.speedKmh));
    const bars = Math.min(12, Math.round(12 * t.rpm / limiter));
    if (lastGear === t.gear && lastSpeed === speed && lastBars === bars) return;
    lastGear = t.gear;
    lastSpeed = speed;
    lastBars = bars;
    ctx.fillStyle = '#040810';
    ctx.fillRect(0, 0, 384, 224);
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = i >= bars ? '#20303b' : i < 7 ? '#14fc85' : i < 10 ? '#ffb020' : '#ff2640';
      ctx.fillRect(i * 32 + 2, 4, 27, 24);
    }
    ctx.textAlign = 'center';
    ctx.font = '900 184px sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(t.gear < 0 ? 'R' : t.gear === 0 ? 'N' : String(t.gear), 79, 195);
    ctx.font = 'bold 104px monospace';
    ctx.fillStyle = '#72e8ff';
    ctx.fillText(String(speed), 269, 146);
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText('KM/H', 269, 199);
    screen.needsUpdate = true;
  };
}
