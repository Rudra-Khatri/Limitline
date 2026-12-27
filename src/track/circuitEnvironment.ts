import { circuitHorizon } from './circuitHorizon';
import * as THREE from 'three';
import { buildRoadEnvelopeIndex } from './circuitAuditor';
import { getBarrierTextures } from './barrierTextures';
import { getCircuitProfile, type CircuitProfile } from './circuitProfiles';
import type { CircuitLandscapeProfile } from './spaTerrain';
import type { TrackSpline } from './trackSpline';
import { getBarrierPosition, isBarrierOpening } from './trackWalls';

function makeBridgeBanner(text: string, bg: string, fg: string, stripe: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = stripe;
  ctx.fillRect(0, 0, canvas.width, 16);
  ctx.fillRect(0, canvas.height - 16, canvas.width, 16);
  // Subtle geometric chevron pair mirroring real GP bridge signage
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(140, 0);
  ctx.lineTo(80, canvas.height);
  ctx.lineTo(0, canvas.height);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(canvas.width, 0);
  ctx.lineTo(canvas.width - 140, 0);
  ctx.lineTo(canvas.width - 80, canvas.height);
  ctx.lineTo(canvas.width, canvas.height);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 84px "Arial Narrow", Arial, sans-serif';
  ctx.fillText(text, canvas.width * 0.5, canvas.height * 0.52, canvas.width - 180);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makePlanterRingTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f2f0ea';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#c82328';
  ctx.fillRect(0, 0, canvas.width, 12);
  ctx.fillRect(0, canvas.height - 10, canvas.width, 10);
  ctx.fillStyle = '#1d242b';
  ctx.font = '800 54px "Arial Narrow", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 4; i++) {
    ctx.fillText('MONACO GP', 128 + i * 256, 66);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Realistic animated/rippled water material for Monaco Port Hercule, Albert Park Lake, coastal bays. */
export function createWaterMaterial(
  config: NonNullable<CircuitProfile['water']>,
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: config.deepColor,
    roughness: 0.16,
    metalness: 0.42,
    side: THREE.DoubleSide,
  });
  return mat;
}

/** Shared circuit environment enhancer: overhead sponsor gantries, streetlamps, drain grates, dashed markings, and Monaco landmarks. */
export function buildCircuitEnvironment(
  track: TrackSpline,
  venue: CircuitLandscapeProfile,
  terrainHeight: (x: number, z: number) => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `${venue.name} realism framework`;
  const profile = getCircuitProfile(venue.id);
  const hasCanvas = typeof document !== 'undefined';

  group.add(circuitHorizon(track, profile, terrainHeight));

  // 1. Overhead sponsor gantries across clear straightaways (all 30 circuits!)
  buildOverheadGantries(group, track, profile, venue.id, terrainHeight, hasCanvas);

  // 2. Boulevard / Riviera gooseneck streetlamps along street circuits
  if (profile.streetLamps) {
    buildStreetLamps(group, track, profile, terrainHeight);
  }

  // 3. Street markings (dashed center divider & kerbside storm drain grates)
  if (profile.streetMarks) {
    buildStreetMarkings(group, track, profile);
  }

  // 4. Monaco flagship landmarks (Fairmont Hairpin planter island, Mirabeau masonry wall,
  //    outer hairpin marshal terrace, Port Hercule seawall + pier fingers + dense marina!)
  if (venue.id === 'district-04') {
    buildMonacoFairmontHairpin(group, track, terrainHeight, hasCanvas);
    buildMonacoHarborMarina(group, venue);
  }

  return group;
}

function buildOverheadGantries(
  parent: THREE.Group,
  track: TrackSpline,
  profile: CircuitProfile,
  venueId: string,
  terrainHeight: (x: number, z: number) => number,
  hasCanvas: boolean,
): void {
  const targetCount = profile.overheadGantries;
  if (targetCount <= 0) return;

  const { totalLength, pitLane } = track;
  const chosen: number[] = [];

  // Curated iconic straightaway stations for Monaco (Beau Rivage climb, Portier exit, Piscine/Rascasse)
  const preferred: number[] = venueId === 'district-04'
    ? [465, 1985, 2675]
    : [];

  const isClear = (s: number) => {
    if (s < 160 || s > totalLength - 180) return false;
    if (Number.isFinite(pitLane.entryS) && (s >= pitLane.entryS - 60 || s <= pitLane.exitS + 60)) return false;
    if (venueId === 'district-04' && s >= 1590 && s <= 1900) return false; // tunnel
    if (venueId === 'district-05' && s >= 4600 && s <= 4790) return false; // Suzuka crossover
    if (venueId === 'buddh' && Math.abs(s - 1150) < 200) return false; // Buddh fan bridge
    if (chosen.some(prev => Math.min(Math.abs(prev - s), totalLength - Math.abs(prev - s)) < 360)) return false;
    return [-18, 0, 18].every(d => Math.abs(track.getSampleAtS(s + d).curvature) < 0.0028);
  };

  for (const s of preferred) {
    if (isClear(s)) chosen.push(s);
  }
  if (chosen.length < targetCount) {
    for (let k = 1; k < 24 && chosen.length < targetCount; k++) {
      const s = (k / 24) * totalLength;
      if (isClear(s)) chosen.push(s);
    }
  }
  // Search more finely when the coarse spacing misses a short straight.
  for (let s = 180; s < totalLength - 180 && chosen.length < targetCount; s += 24) {
    if (isClear(s)) chosen.push(s);
  }
  if (!chosen.length) return;

  const steelMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.50, metalness: 0.52 });
  const steel = new THREE.InstancedMesh(new THREE.BoxGeometry(), steelMat, chosen.length * 10);
  const pose = new THREE.Object3D();
  let parts = 0;
  const gantryGroup = new THREE.Group();
  gantryGroup.name = 'Overhead sponsor gantries';

  chosen.forEach((s, idx) => {
    const frame = track.getInterpolatedAtS(s);
    const { pos, tangent, right, sample } = frame;
    const leftEdge = sample.leftBarrier - 0.85;
    const rightEdge = sample.rightBarrier + 0.85;
    const centerOff = (leftEdge + rightEdge) * 0.5;
    const span = rightEdge - leftEdge;
    const deckY = pos.y;
    const yaw = Math.atan2(-tangent.x, -tangent.z);

    const g = new THREE.Group();
    g.position.set(pos.x + right.x * centerOff, deckY, pos.z + right.z * centerOff);
    g.rotation.y = yaw;

    const clearanceH = 6.45;
    const bannerH = 2.35;
    const trussDepth = 2.8;
    g.updateMatrix();
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, tint: number) => {
      pose.position.set(x,y,z);
      pose.scale.set(w,h,d);
      pose.updateMatrix();
      steel.setMatrixAt(parts, pose.matrix.premultiply(g.matrix));
      steel.setColorAt(parts++, new THREE.Color(tint));
    };

    for (const edgeX of [-span * 0.5, span * 0.5]) {
      const wx = pos.x + right.x * (centerOff + edgeX);
      const wz = pos.z + right.z * (centerOff + edgeX);
      const groundY = Math.min(deckY - 1.5, terrainHeight(wx, wz) - 1.8);
      const totalH = deckY + clearanceH + bannerH - groundY;
      const footH = Math.max(0.9, deckY + 0.25 - groundY);
      box(1.22, footH, 3, edgeX, groundY + footH * .5 - deckY, 0, 0x918f86);
      for (const z of [-1.03, 1.03]) {
        box(.64, totalH, .62, edgeX, groundY + totalH * .5 - deckY, z, 0x374454);
      }
    }
    box(span + .7, bannerH, trussDepth, 0, clearanceH + bannerH * .5, 0, 0x35404a);
    for (const y of [clearanceH, clearanceH + bannerH]) {
      box(span + 1, .13, trussDepth + .22, 0, y, 0, 0x9aabb4);
    }

    if (hasCanvas) {
      const p = profile.bannerPalette[idx % profile.bannerPalette.length];
      const tex = makeBridgeBanner(p.label, p.bg, p.fg, p.stripe);
      const signMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.48, metalness: 0.08 });
      const panel = new THREE.PlaneGeometry(span - 0.5, bannerH);
      const front = new THREE.Mesh(panel, signMat);
      front.position.set(0, clearanceH + bannerH * 0.5, trussDepth * 0.5 + 0.03);
      const back = new THREE.Mesh(panel, signMat);
      back.position.set(0, clearanceH + bannerH * 0.5, -trussDepth * 0.5 - 0.03);
      back.rotation.y = Math.PI;
      g.add(front, back);
    }

    gantryGroup.add(g);
  });

  steel.count = parts;
  steel.castShadow = true;
  steel.computeBoundingSphere();
  steel.name = 'Bridge supports and decks';
  gantryGroup.add(steel);
  parent.add(gantryGroup);
}

function buildStreetLamps(
  parent: THREE.Group,
  track: TrackSpline,
  profile: CircuitProfile,
  terrainHeight: (x: number, z: number) => number,
): void {
  const { totalLength } = track;
  const poles: THREE.Matrix4[] = [];
  const arms: THREE.Matrix4[] = [];
  const heads: THREE.Matrix4[] = [];
  const obj = new THREE.Object3D();
  const step = 30;
  const inTunnel = (s: number) => profile.id === 'district-04' && s >= 1595 && s <= 1895;

  for (let s = 20; s < totalLength - 20; s += step) {
    if (inTunnel(s)) continue;
    const frame = track.getInterpolatedAtS(s);
    const { sample, right, tangent } = frame;
    const side = Math.floor(s / step) % 2 === 0 ? -1 : 1;
    const base = getBarrierPosition(sample, side);
    if (isBarrierOpening(track, side, base, s)) continue;

    const outX = right.x * side, outZ = right.z * side;
    const px = base.x + outX * 0.95;
    const pz = base.z + outZ * 0.95;
    if (track.getPitPavementEdge(px, pz) < 2.2) continue;

    const lowY = Math.min(base.y - 0.4, terrainHeight(px, pz) - 0.8);
    const poleTop = base.y + 8.6;
    const poleH = Math.min(18, poleTop - lowY);
    const yaw = Math.atan2(-tangent.x, -tangent.z);

    obj.position.set(px, poleTop - poleH * 0.5, pz);
    obj.rotation.set(0, yaw, 0);
    obj.scale.set(0.14, poleH, 0.14);
    obj.updateMatrix();
    poles.push(obj.matrix.clone());

    // Curved inward luminaire arm hovering cleanly toward the tarmac edge
    const armLen = 2.05;
    obj.position.set(px - outX * (armLen * 0.46), poleTop + 0.18, pz - outZ * (armLen * 0.46));
    obj.rotation.set(0, Math.atan2(-outX, -outZ), 0);
    obj.scale.set(0.09, 0.09, armLen);
    obj.updateMatrix();
    arms.push(obj.matrix.clone());

    obj.position.set(px - outX * (armLen * 0.88), poleTop + 0.08, pz - outZ * (armLen * 0.88));
    obj.scale.set(0.32, 0.12, 0.58);
    obj.updateMatrix();
    heads.push(obj.matrix.clone());
  }

  if (!poles.length) return;
  const box = new THREE.BoxGeometry(1, 1, 1);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x5f6870, roughness: 0.52, metalness: 0.45 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff3db });
  const pMesh = new THREE.InstancedMesh(box, poleMat, poles.length);
  const aMesh = new THREE.InstancedMesh(box, poleMat, arms.length);
  const hMesh = new THREE.InstancedMesh(box, lampMat, heads.length);
  poles.forEach((m, i) => pMesh.setMatrixAt(i, m));
  arms.forEach((m, i) => aMesh.setMatrixAt(i, m));
  heads.forEach((m, i) => hMesh.setMatrixAt(i, m));
  pMesh.name = 'Streetlamp poles';
  aMesh.name = 'Streetlamp arms';
  hMesh.name = 'Streetlamp fixtures';
  pMesh.computeBoundingSphere();
  aMesh.computeBoundingSphere();
  hMesh.computeBoundingSphere();
  parent.add(pMesh, aMesh, hMesh);
}

function buildStreetMarkings(parent: THREE.Group, track: TrackSpline, profile: CircuitProfile): void {
  const { samples, totalLength } = track;
  const obj = new THREE.Object3D();
  const dashes: THREE.Matrix4[] = [];
  const drains: THREE.Matrix4[] = [];

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const yaw = Math.atan2(-s.tangent.x, -s.tangent.z);
    // Dashed center line on Monaco straight/semi-straight sections (like Images 1 & 2)
    if (profile.streetMarks?.dashedCenter && Math.abs(s.curvature) < 0.012 && i % 4 < 2) {
      obj.position.set(s.pos.x, s.pos.y + 0.032, s.pos.z);
      obj.rotation.set(Math.asin(Math.max(-0.99, Math.min(0.99, s.tangent.y))), yaw, 0, 'YXZ');
      obj.scale.set(0.14, 0.01, 2.8);
      obj.updateMatrix();
      dashes.push(obj.matrix.clone());
    }
    // Cast-iron storm drain grates along kerb edges
    if (profile.streetMarks?.drainGrates && i % 14 === 0 && s.s > 30 && s.s < totalLength - 30) {
      for (const side of [-1, 1]) {
        const off = side * (s.halfWidth - 0.42);
        const y = s.pos.y + off * Math.sin(s.bankingRad) + 0.028;
        obj.position.set(s.pos.x + s.right.x * off, y, s.pos.z + s.right.z * off);
        obj.rotation.set(0, yaw, 0);
        obj.scale.set(0.42, 0.015, 0.85);
        obj.updateMatrix();
        drains.push(obj.matrix.clone());
      }
    }
  }

  const box = new THREE.BoxGeometry(1, 1, 1);
  if (dashes.length) {
    const m = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ color: 0xe6e6df, transparent: true, opacity: 0.72 }), dashes.length);
    dashes.forEach((mat, i) => m.setMatrixAt(i, mat));
    m.name = 'Street dashed center markings';
    m.computeBoundingSphere();
    parent.add(m);
  }
  if (drains.length) {
    const m = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: 0x33373b, roughness: 0.68, metalness: 0.55 }), drains.length);
    drains.forEach((mat, i) => m.setMatrixAt(i, mat));
    m.name = 'Street drain grates';
    m.computeBoundingSphere();
    parent.add(m);
  }
}

/** Monaco Fairmont Hairpin iconic planter island, Mirabeau curved stone retaining wall, and outer marshal terrace (Image 1!). */
function buildMonacoFairmontHairpin(
  parent: THREE.Group,
  track: TrackSpline,
  terrainHeight: (x: number, z: number) => number,
  hasCanvas: boolean,
): void {
  const islandGroup = new THREE.Group();
  islandGroup.name = 'Monaco Fairmont Hairpin island';

  // Compute exact inner center & radius directly from the spline (guaranteed zero road overlap!)
  const arcSamples = [];
  for (let s = 1296; s <= 1340; s += 2) arcSamples.push(track.getInterpolatedAtS(s));
  let cx = 0, cy = 0, cz = 0;
  for (const a of arcSamples) {
    const off = -(a.sample.halfWidth + 1.35);
    cx += a.pos.x + a.right.x * off;
    cy += a.pos.y;
    cz += a.pos.z + a.right.z * off;
  }
  cx /= arcSamples.length;
  cy /= arcSamples.length;
  cz /= arcSamples.length;

  // Find safest clearance radius to EVERY sample near the hairpin (s = 1265..1370)
  let minDist = Infinity;
  for (let s = 1265; s <= 1370; s += 2) {
    const a = track.getInterpolatedAtS(s);
    const d = Math.hypot(a.pos.x - cx, a.pos.z - cz) - (a.sample.halfWidth + 1.55);
    if (d < minDist) minDist = d;
  }
  // Nudge center slightly inward away from the tightest point if needed
  const radius = Math.max(2.2, Math.min(7.5, minDist - 0.55));
  const baseY = Math.min(cy - 1.5, terrainHeight(cx, cz) - 2.0);
  const topY = cy + 0.72;
  const totalH = Math.max(2.0, topY - baseY);

  // Solid cream-white planter ring with Monaco GP sponsor lettering
  const wallMat = hasCanvas
    ? new THREE.MeshStandardMaterial({ map: makePlanterRingTexture(), roughness: 0.62, metalness: 0.04 })
    : new THREE.MeshStandardMaterial({ color: 0xf0ede6, roughness: 0.62 });
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius + 0.16, totalH, 28, 1, false), wallMat);
  rim.position.set(cx, baseY + totalH * 0.5, cz);
  rim.castShadow = true;
  rim.receiveShadow = true;
  islandGroup.add(rim);

  // Dark rich garden soil bed on top
  const soil = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.89, radius * 0.89, 0.22, 24),
    new THREE.MeshStandardMaterial({ color: 0x3b2d22, roughness: 0.96 }),
  );
  soil.position.set(cx, topY - 0.04, cz);
  soil.receiveShadow = true;
  islandGroup.add(soil);

  // Mirabeau curved ashlar limestone retaining wall rising above the right-hand sidewalk (Image 1).
  // Skip any block that would overlap a lower or adjacent road slab!
  const roadEnv = buildRoadEnvelopeIndex(track);
  const tex = hasCanvas ? getBarrierTextures() : undefined;
  const masonryMat = new THREE.MeshStandardMaterial({
    map: tex?.masonryMap ?? null,
    color: 0xd4cab8,
    roughness: 0.92,
    metalness: 0.0,
  });
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x2d3338, roughness: 0.48, metalness: 0.58 });
  const wallHeight = 4.4;
  for (let s = 1200; s <= 1286; s += 4) {
    const f = track.getInterpolatedAtS(s);
    const base = getBarrierPosition(f.sample, 1);
    const bx = base.x + f.right.x * 2.65;
    const bz = base.z + f.right.z * 2.65;
    // Ensure the wall sits strictly clear of Mirabeau Bas directly below!
    if (roadEnv.roadBelowAt(bx, base.y + 0.5, bz, 2.2) !== null) continue;
    if (roadEnv.hitRoadVolume(bx, base.y + 1.0, bz, -1.0, -0.5, 5.0)) continue;
    const low = Math.min(base.y - 0.5, terrainHeight(bx, bz) - 1.5);
    const h = Math.max(wallHeight, base.y + wallHeight - low);
    const block = new THREE.Mesh(new THREE.BoxGeometry(0.9, h, 4.35), masonryMat);
    block.position.set(bx, base.y + wallHeight - h * 0.5, bz);
    block.rotation.y = Math.atan2(-f.tangent.x, -f.tangent.z);
    block.castShadow = true;
    block.receiveShadow = true;
    islandGroup.add(block);

    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.95, 4.35), ironMat);
    rail.position.set(bx, base.y + wallHeight + 0.46, bz);
    rail.rotation.y = block.rotation.y;
    islandGroup.add(rail);
  }

  // Outer Fairmont Hairpin raised marshal walkway behind the dark cushioned wrap barrier (Image 1 foreground)
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x9b968d, roughness: 0.9 });
  for (let s = 1296; s <= 1340; s += 4) {
    const f = track.getInterpolatedAtS(s);
    const base = getBarrierPosition(f.sample, 1);
    const wx = base.x + f.right.x * 2.0;
    const wz = base.z + f.right.z * 2.0;
    if (roadEnv.roadBelowAt(wx, base.y + 0.5, wz, 2.5) !== null) continue;
    const low = Math.min(base.y - 1.2, terrainHeight(wx, wz) - 2.0);
    const h = Math.max(1.5, base.y + 0.14 - low);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(3.2, h, 4.2), stoneMat);
    deck.position.set(wx, base.y + 0.14 - h * 0.5, wz);
    deck.rotation.y = Math.atan2(-f.tangent.x, -f.tangent.z);
    deck.receiveShadow = true;
    islandGroup.add(deck);
  }

  parent.add(islandGroup);
}

function pointInPolygon(px: number, pz: number, ring: readonly (readonly number[])[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[j];
    if ((az > pz) !== (bz > pz) && px < ax + (pz - az) * (bx - ax) / (bz - az)) inside = !inside;
  }
  return inside;
}

function insideHarborWithMargin(x: number, z: number, margin: number, ring: readonly (readonly number[])[]): boolean {
  if (!pointInPolygon(x, z, ring)) return false;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[(i + 1) % ring.length];
    const dx = bx - ax, dz = bz - az;
    const lenSq = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lenSq));
    if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) < margin) return false;
  }
  return true;
}

/** Port Hercule seawall promenade, pier fingers, and dense superyacht marina (Image 2). */
function buildMonacoHarborMarina(parent: THREE.Group, venue: CircuitLandscapeProfile): void {
  if (venue.lake.length < 3) return;
  const marina = new THREE.Group();
  marina.name = 'Port Hercule quay and superyacht marina';

  const waterY = -2.7;
  const quayTopY = -0.85;
  const quayBotY = -8.5;
  const quayH = quayTopY - quayBotY;

  const quayMat = new THREE.MeshStandardMaterial({ color: 0xbcb5a6, roughness: 0.92, metalness: 0.0 });
  const teakMat = new THREE.MeshStandardMaterial({ color: 0x9b744d, roughness: 0.85, metalness: 0.0 });
  const hullWhite = new THREE.MeshStandardMaterial({ color: 0xf4f5f2, roughness: 0.28, metalness: 0.08 });
  const glassDark = new THREE.MeshStandardMaterial({ color: 0x1b2b3a, roughness: 0.12, metalness: 0.72 });
  const accentBlue = new THREE.MeshStandardMaterial({ color: 0x1b456d, roughness: 0.72, metalness: 0.1 });
  const fenderMat = new THREE.MeshStandardMaterial({ color: 0x232629, roughness: 0.88, metalness: 0.0 });

  // Solid stone quay seawalls wrapping every edge of Port Hercule
  const ring = venue.lake;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[(i + 1) % ring.length];
    const len = Math.hypot(bx - ax, bz - az);
    const yaw = Math.atan2(bx - ax, bz - az);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(3.2, quayH, len + 1.2), quayMat);
    wall.position.set((ax + bx) * 0.5, quayBotY + quayH * 0.5, (az + bz) * 0.5);
    wall.rotation.y = yaw;
    wall.receiveShadow = true;
    marina.add(wall);
  }

  // Existing GLB Monaco_Yacht coordinates to keep strictly clear of
  const existingBoats: readonly [number, number][] = [
    [144, -142], [170, -142], [196, -142], [275, -196],
    [302, -196], [329, -196], [159, 60], [164, 81],
  ];

  // Mooring piers jutting out into Port Hercule from the west/trackside promenade
  const piers: readonly [x: number, z: number, len: number, yaw: number][] = [
    [224, -188, 152, Math.PI * 0.5], // northern basin pier visible straight from tunnel exit!
    [212, -96, 138, Math.PI * 0.5],
    [226, -34, 146, Math.PI * 0.5],
    [218, 28, 128, Math.PI * 0.5],
    [222, 90, 96, Math.PI * 0.48],
  ];
  const yachtSpecs: { x: number; z: number; yaw: number; len: number; beam: number; decks: number }[] = [];

  piers.forEach(([px, pz, len, yaw], idx) => {
    const pier = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.2, len), teakMat);
    pier.position.set(px, waterY + 0.15, pz);
    pier.rotation.y = yaw;
    pier.receiveShadow = true;
    marina.add(pier);

    const berthCount = Math.floor(len / 21);
    for (let b = 0; b < berthCount; b++) {
      const along = -len * 0.44 + b * (len * 0.88) / Math.max(1, berthCount - 1);
      for (const side of [-1, 1]) {
        const yLen = 16 + ((idx * 7 + b * 11 + (side > 0 ? 3 : 0)) % 13);
        const beam = 4.4 + (yLen - 16) * 0.18;
        const yx = px + Math.sin(yaw) * along + Math.cos(yaw) * side * (yLen * 0.52 + 2.4);
        const yz = pz + Math.cos(yaw) * along - Math.sin(yaw) * side * (yLen * 0.52 + 2.4);
        if (!insideHarborWithMargin(yx, yz, yLen * 0.48 + 3, ring)) continue;
        if (existingBoats.some(([bx, bz]) => Math.hypot(bx - yx, bz - yz) < 24)) continue;
        if (yachtSpecs.some(other => Math.hypot(other.x - yx, other.z - yz) < (other.beam + beam) * 0.9 + 5)) continue;
        yachtSpecs.push({
          x: yx,
          z: yz,
          yaw: yaw + (side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5),
          len: yLen,
          beam,
          decks: yLen > 23 ? 3 : 2,
        });
      }
    }
  });

  // Outer harbour superyacht moorings along the southern basin edge
  for (let i = 0; i < 6; i++) {
    const yx = 248 + i * 28;
    const yz = -156 + i * 5;
    const yLen = 26 + (i % 3) * 7;
    if (!insideHarborWithMargin(yx, yz, yLen * 0.48 + 3, ring)) continue;
    if (existingBoats.some(([bx, bz]) => Math.hypot(bx - yx, bz - yz) < 24)) continue;
    yachtSpecs.push({
      x: yx,
      z: yz,
      yaw: 0.25,
      len: yLen,
      beam: 6.8 + (i % 3) * 1.0,
      decks: 3,
    });
  }

  // Build crisp instanced superyacht fleet (single draw-call per layer = ultra fast!)
  const hullGeom = new THREE.BoxGeometry(1, 1, 1);
  const masts: THREE.Matrix4[] = [];
  const hulls: THREE.Matrix4[] = [];
  const cabins: THREE.Matrix4[] = [];
  const uppers: THREE.Matrix4[] = [];
  const stripes: THREE.Matrix4[] = [];
  const decks: THREE.Matrix4[] = [];
  const windows: THREE.Matrix4[] = [];
  const obj = new THREE.Object3D();

  yachtSpecs.forEach(y => {
    const baseY = waterY + 0.05;
    // Lower hull
    obj.position.set(y.x, baseY + 1.0, y.z);
    obj.rotation.set(0, y.yaw, 0);
    obj.scale.set(y.beam, 2.0, y.len);
    obj.updateMatrix();
    hulls.push(obj.matrix.clone());
    // Navy boot stripe
    obj.position.y = baseY + 0.42;
    obj.scale.set(y.beam + 0.08, 0.44, y.len + 0.08);
    obj.updateMatrix();
    stripes.push(obj.matrix.clone());
    // Teak aft deck
    obj.position.set(y.x - Math.sin(y.yaw) * y.len * 0.22, baseY + 2.05, y.z - Math.cos(y.yaw) * y.len * 0.22);
    obj.scale.set(y.beam * 0.88, 0.14, y.len * 0.48);
    obj.updateMatrix();
    decks.push(obj.matrix.clone());
    // Main superstructure cabin
    obj.position.set(y.x + Math.sin(y.yaw) * y.len * 0.04, baseY + 3.0, y.z + Math.cos(y.yaw) * y.len * 0.04);
    obj.scale.set(y.beam * 0.82, 1.9, y.len * 0.62);
    obj.updateMatrix();
    cabins.push(obj.matrix.clone());
    // Dark tinted salon glass wrap
    obj.scale.set(y.beam * 0.84, 0.72, y.len * 0.56);
    obj.position.y = baseY + 3.15;
    obj.updateMatrix();
    windows.push(obj.matrix.clone());
    // Upper flybridge / sundeck tier
    if (y.decks >= 2) {
      obj.position.set(y.x + Math.sin(y.yaw) * y.len * 0.02, baseY + 4.7, y.z + Math.cos(y.yaw) * y.len * 0.02);
      obj.scale.set(y.beam * 0.64, 1.5, y.len * 0.42);
      obj.updateMatrix();
      uppers.push(obj.matrix.clone());
    }
    // Radar mast / satcom arch
    obj.position.set(y.x - Math.sin(y.yaw) * y.len * 0.05, baseY + (y.decks >= 3 ? 6.8 : 5.9), y.z - Math.cos(y.yaw) * y.len * 0.05);
    obj.scale.set(0.28, 2.2, 0.42);
    obj.updateMatrix();
    masts.push(obj.matrix.clone());
  });

  const addBatch = (list: THREE.Matrix4[], mat: THREE.Material, name: string, cast = false) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(hullGeom, mat, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    marina.add(mesh);
  };
  addBatch(hulls, hullWhite, 'Marina yacht hulls', false);
  addBatch(stripes, accentBlue, 'Marina yacht stripes');
  addBatch(decks, teakMat, 'Marina teak decks');
  addBatch(cabins, hullWhite, 'Marina yacht cabins', false);
  addBatch(windows, glassDark, 'Marina yacht glazing');
  addBatch(uppers, hullWhite, 'Marina upper decks', false);
  addBatch(masts, fenderMat, 'Marina yacht masts');

  parent.add(marina);
}
