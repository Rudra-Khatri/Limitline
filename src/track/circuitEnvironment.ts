import { circuitHorizon } from './circuitHorizon';
import * as THREE from 'three';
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

/** Realistic animated/rippled water material for Albert Park Lake and coastal bays. */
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

/** Shared circuit environment enhancer: overhead steel truss bridges, streetlamps, and drain/lane markings. */
export function buildCircuitEnvironment(
  track: TrackSpline,
  venue: CircuitLandscapeProfile,
  terrainHeight: (x: number, z: number) => number,
  fixtures = true,
): THREE.Group {
  const group = new THREE.Group();
  group.name = `${venue.name} realism framework`;
  const profile = getCircuitProfile(venue.id);
  const hasCanvas = typeof document !== 'undefined';

  group.add(circuitHorizon(track, profile, terrainHeight));

  // 1. Overhead steel truss pedestrian bridges & sponsor gantries across clear straightaways
  if (fixtures) buildOverheadGantries(group, track, profile, venue.id, terrainHeight, hasCanvas);

  // 2. Boulevard / streetlamp poles along street circuits
  if (fixtures && profile.streetLamps) {
    buildStreetLamps(group, track, terrainHeight);
  }

  // 3. Street markings (dashed center divider & kerbside storm drain grates)
  if (profile.streetMarks) {
    buildStreetMarkings(group, track, profile);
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

  const isClear = (s: number) => {
    if (s < 160 || s > totalLength - 180) return false;
    if (Number.isFinite(pitLane.entryS) && (s >= pitLane.entryS - 60 || s <= pitLane.exitS + 60)) return false;
    if (venueId === 'district-05' && s >= 4600 && s <= 4790) return false; // Suzuka crossover
    if (venueId === 'buddh' && Math.abs(s - 1150) < 200) return false; // Buddh fan bridge
    if (chosen.some(prev => Math.min(Math.abs(prev - s), totalLength - Math.abs(prev - s)) < 360)) return false;
    return [-18, 0, 18].every(d => Math.abs(track.getSampleAtS(s + d).curvature) < 0.0028);
  };

  for (let k = 1; k < 24 && chosen.length < targetCount; k++) {
    const s = (k / 24) * totalLength;
    if (isClear(s)) chosen.push(s);
  }
  // Search more finely when the coarse spacing misses a short straight.
  for (let s = 180; s < totalLength - 180 && chosen.length < targetCount; s += 24) {
    if (isClear(s)) chosen.push(s);
  }
  if (!chosen.length) return;

  const steelMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.44, metalness: 0.62 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x244254,
    roughness: 0.14,
    metalness: 0.72,
    transparent: true,
    opacity: 0.78,
  });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xfff0d0 });
  const matrices: THREE.Matrix4[] = [];
  const colors: THREE.Color[] = [];
  const glassMatrices: THREE.Matrix4[] = [];
  const glowMatrices: THREE.Matrix4[] = [];
  const pose = new THREE.Object3D();
  const unitA = new THREE.Vector3();
  const unitB = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  const deltaVec = new THREE.Vector3();
  const qTemp = new THREE.Quaternion();
  const gantryGroup = new THREE.Group();
  gantryGroup.name = 'Overhead sponsor gantries';

  chosen.forEach((s, idx) => {
    const frame = track.getInterpolatedAtS(s);
    const { pos, tangent, right, sample } = frame;
    const leftEdge = sample.leftBarrier - 1.15;
    const rightEdge = sample.rightBarrier + 1.15;
    const centerOff = (leftEdge + rightEdge) * 0.5;
    const span = rightEdge - leftEdge;
    const deckY = pos.y;
    const yaw = Math.atan2(-tangent.x, -tangent.z);

    const g = new THREE.Group();
    g.position.set(pos.x + right.x * centerOff, deckY, pos.z + right.z * centerOff);
    g.rotation.y = yaw;
    g.updateMatrix();

    const clearanceH = 6.55;
    const bridgeH = 3.25;
    const bannerH = 2.45;
    const trussDepth = 3.45;
    const halfD = trussDepth * 0.5;
    const topY = clearanceH + bridgeH;

    const pushBox = (
      target: THREE.Matrix4[],
      w: number, h: number, d: number,
      x: number, y: number, z: number,
      tint?: number,
    ) => {
      pose.position.set(x, y, z);
      pose.rotation.set(0, 0, 0);
      pose.scale.set(w, h, d);
      pose.updateMatrix();
      target.push(pose.matrix.clone().premultiply(g.matrix));
      if (tint !== undefined) colors.push(new THREE.Color(tint));
    };
    const pushStrut = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      thick: number, tint: number,
    ) => {
      unitA.set(ax, ay, az);
      unitB.set(bx, by, bz);
      deltaVec.subVectors(unitB, unitA);
      const len = deltaVec.length();
      if (len < 0.05) return;
      qTemp.setFromUnitVectors(upVec, deltaVec.divideScalar(len));
      pose.position.copy(unitA).add(unitB).multiplyScalar(0.5);
      pose.quaternion.copy(qTemp);
      pose.scale.set(thick, len, thick);
      pose.updateMatrix();
      matrices.push(pose.matrix.clone().premultiply(g.matrix));
      colors.push(new THREE.Color(tint));
    };

    const steelDark = 0x2c3642;
    const steelMid = 0x455362;
    const steelTrim = 0x9aa8b4;
    const concrete = 0x96938a;
    const hazard = 0xe8b824;

    // Grounded 4-chord cross-braced lattice towers & pedestrian lift/stair shafts on both sides
    for (const side of [-1, 1]) {
      const edgeX = side * (span * 0.5 + 1.05);
      const wx = pos.x + right.x * (centerOff + edgeX);
      const wz = pos.z + right.z * (centerOff + edgeX);
      const groundY = Math.min(deckY - 1.2, terrainHeight(wx, wz) - 1.6);
      const footH = Math.max(1.1, deckY + 0.35 - groundY);
      const footMidY = groundY + footH * 0.5 - deckY;
      // Heavy chamfered concrete pier foundation & yellow safety bollard band
      pushBox(matrices, 2.75, footH, trussDepth + 1.4, edgeX, footMidY, 0, concrete);
      pushBox(matrices, 2.86, 0.32, trussDepth + 1.5, edgeX, 0.52, 0, hazard);
      pushBox(matrices, 2.45, 0.22, trussDepth + 1.05, edgeX, 0.78, 0, steelDark);

      const towerBot = 0.85;
      const towerTop = topY + 0.55;
      const towerH = towerTop - towerBot;
      const tx0 = edgeX - 0.92;
      const tx1 = edgeX + 0.92;
      // 4 vertical steel H-columns
      for (const cx of [tx0, tx1]) {
        for (const cz of [-halfD, halfD]) {
          pushBox(matrices, 0.28, towerH, 0.28, cx, towerBot + towerH * 0.5, cz, steelDark);
        }
      }
      // Horizontal girts & X-bracing bays up the pier towers
      const levels = 3;
      for (let lv = 0; lv <= levels; lv++) {
        const y = towerBot + (towerH * lv) / levels;
        for (const cz of [-halfD, halfD]) pushBox(matrices, 2.04, 0.16, 0.18, edgeX, y, cz, steelMid);
        for (const cx of [tx0, tx1]) pushBox(matrices, 0.18, 0.16, trussDepth + 0.12, cx, y, 0, steelMid);
        if (lv < levels) {
          const yNext = towerBot + (towerH * (lv + 1)) / levels;
          for (const cz of [-halfD, halfD]) {
            pushStrut(tx0, y, cz, tx1, yNext, cz, 0.10, steelMid);
            pushStrut(tx1, y, cz, tx0, yNext, cz, 0.10, steelMid);
          }
          for (const cx of [tx0, tx1]) {
            pushStrut(cx, y, -halfD, cx, yNext, halfD, 0.10, steelMid);
            pushStrut(cx, y, halfD, cx, yNext, -halfD, 0.10, steelMid);
          }
        }
      }
      // Architectural cladding crown capping each lift/stair tower
      pushBox(matrices, 2.45, 0.42, trussDepth + 0.55, edgeX, towerTop + 0.18, 0, steelTrim);
      pushBox(matrices, 1.95, 1.45, trussDepth - 0.15, edgeX, clearanceH + 1.5, 0, steelMid);
      // Glazed tower landing window facing the circuit
      pushBox(glassMatrices, 0.08, 2.25, trussDepth - 0.75, edgeX - side * 1.02, clearanceH + 1.75, 0);
    }

    // Main overhead pedestrian deck slab, roof canopy, and 4 steel longitudinal Warren truss chords
    const fullSpan = span + 2.3;
    pushBox(matrices, fullSpan, 0.36, trussDepth + 0.25, 0, clearanceH + 0.18, 0, steelDark);
    pushBox(matrices, fullSpan + 0.5, 0.28, trussDepth + 0.75, 0, topY + 0.14, 0, steelTrim);
    pushBox(matrices, fullSpan + 0.25, 0.16, trussDepth + 0.5, 0, topY - 0.06, 0, steelDark);
    for (const cz of [-halfD, halfD]) {
      pushBox(matrices, fullSpan + 0.2, 0.28, 0.28, 0, clearanceH + 0.34, cz, steelMid);
      pushBox(matrices, fullSpan + 0.2, 0.28, 0.28, 0, topY - 0.12, cz, steelMid);
    }
    // Interior subtle ceiling light strip visible inside the glass pedestrian walkway
    pushBox(glowMatrices, fullSpan - 1.6, 0.06, 0.34, 0, topY - 0.22, 0);

    // Recessed glazed walkway core inside the open Warren truss
    pushBox(glassMatrices, fullSpan - 1.2, bridgeH - 0.58, trussDepth - 0.65, 0, clearanceH + bridgeH * 0.5 + 0.05, 0);

    // Warren truss diagonal bracing & window mullions along both faces
    const bays = Math.max(6, Math.round(fullSpan / 3.4));
    const bayW = fullSpan / bays;
    for (let b = 0; b <= bays; b++) {
      const bx = -fullSpan * 0.5 + b * bayW;
      for (const cz of [-halfD, halfD]) {
        pushBox(matrices, 0.14, bridgeH - 0.36, 0.14, bx, clearanceH + bridgeH * 0.5, cz, steelDark);
      }
      // Roof & underside transverse floor beams
      pushBox(matrices, 0.16, 0.18, trussDepth + 0.1, bx, clearanceH + 0.1, 0, steelDark);
      pushBox(matrices, 0.14, 0.16, trussDepth + 0.1, bx, topY - 0.1, 0, steelMid);
      if (b < bays) {
        const bxNext = bx + bayW;
        for (const cz of [-halfD, halfD]) {
          if (b % 2 === 0) {
            pushStrut(bx, clearanceH + 0.34, cz, bxNext, topY - 0.12, cz, 0.10, steelTrim);
          } else {
            pushStrut(bx, topY - 0.12, cz, bxNext, clearanceH + 0.34, cz, 0.10, steelTrim);
          }
        }
      }
    }

    // Framed dual-sided sponsor fascia boxes with top uplight bars
    const signW = Math.max(8, span - 1.2);
    const signY = clearanceH + bridgeH * 0.52;
    for (const faceZ of [-1, 1]) {
      const zFace = faceZ * (halfD + 0.22);
      // Aluminum perimeter bezel housing
      pushBox(matrices, signW + 0.5, bannerH + 0.36, 0.18, 0, signY, zFace, steelDark);
      pushBox(matrices, signW + 0.62, 0.14, 0.30, 0, signY + bannerH * 0.5 + 0.22, zFace + faceZ * 0.08, steelTrim);
      pushBox(matrices, signW + 0.62, 0.14, 0.24, 0, signY - bannerH * 0.5 - 0.20, zFace + faceZ * 0.04, steelTrim);
      // Overhead fascia floodlight hood brackets
      const lampCount = Math.max(3, Math.floor(signW / 5.5));
      for (let l = 0; l < lampCount; l++) {
        const lx = -signW * 0.42 + (lampCount > 1 ? (l / (lampCount - 1)) * signW * 0.84 : 0);
        pushBox(matrices, 0.52, 0.10, 0.42, lx, signY + bannerH * 0.5 + 0.30, zFace + faceZ * 0.36, steelDark);
      }
    }

    if (hasCanvas) {
      const p = profile.bannerPalette[idx % profile.bannerPalette.length];
      const tex = makeBridgeBanner(p.label, p.bg, p.fg, p.stripe);
      const signMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.44, metalness: 0.08 });
      const panel = new THREE.PlaneGeometry(signW, bannerH);
      const front = new THREE.Mesh(panel, signMat);
      front.position.set(0, signY, halfD + 0.34);
      const back = new THREE.Mesh(panel, signMat);
      back.position.set(0, signY, -halfD - 0.34);
      back.rotation.y = Math.PI;
      g.add(front, back);
    }

    gantryGroup.add(g);
  });

  const steel = new THREE.InstancedMesh(new THREE.BoxGeometry(), steelMat, matrices.length);
  for (let i = 0; i < matrices.length; i++) {
    steel.setMatrixAt(i, matrices[i]);
    steel.setColorAt(i, colors[i]);
  }
  steel.castShadow = true;
  steel.receiveShadow = true;
  steel.computeBoundingSphere();
  steel.name = 'Bridge supports and decks';
  gantryGroup.add(steel);

  if (glassMatrices.length) {
    const glass = new THREE.InstancedMesh(new THREE.BoxGeometry(), glassMat, glassMatrices.length);
    for (let i = 0; i < glassMatrices.length; i++) glass.setMatrixAt(i, glassMatrices[i]);
    glass.castShadow = false;
    glass.receiveShadow = true;
    glass.computeBoundingSphere();
    glass.name = 'Bridge walkway glazing';
    gantryGroup.add(glass);
  }
  if (glowMatrices.length) {
    const glow = new THREE.InstancedMesh(new THREE.BoxGeometry(), glowMat, glowMatrices.length);
    for (let i = 0; i < glowMatrices.length; i++) glow.setMatrixAt(i, glowMatrices[i]);
    glow.computeBoundingSphere();
    glow.name = 'Bridge ceiling strips';
    gantryGroup.add(glow);
  }

  parent.add(gantryGroup);
}

function buildStreetLamps(
  parent: THREE.Group,
  track: TrackSpline,
  terrainHeight: (x: number, z: number) => number,
): void {
  const { totalLength } = track;
  const poles: THREE.Matrix4[] = [];
  const arms: THREE.Matrix4[] = [];
  const heads: THREE.Matrix4[] = [];
  const obj = new THREE.Object3D();
  const step = 30;

  for (let s = 20; s < totalLength - 20; s += step) {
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
    // Dashed center line on street circuits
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
