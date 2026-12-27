import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TrackSpline } from './trackSpline';
import type { ValleyTerrain } from './valleyTerrain';

function makeFasciaTexture(name: string, accent: string): THREE.CanvasTexture {
  const w = 512;
  const h = 64;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#151922';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, w, 10);
  ctx.fillRect(0, h - 8, w, 8);

  ctx.fillStyle = '#f3f5f8';
  ctx.font = '800 28px "Inter Tight", Arial, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(`LIMITLINE  ·  ${name}`, w * 0.5, h * 0.52);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function normalizeAndMerge(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const clean = geoms.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(ni.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') ni.deleteAttribute(k);
    }
    ni.clearGroups();
    return ni;
  });
  const merged = mergeGeometries(clean, false);
  for (const g of clean) g.dispose();
  if (merged) return merged;
  return geoms[0].clone();
}

function addBox(
  list: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0
): void {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  if (ry) g.rotateY(ry);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  list.push(g);
}

/** Builds modular grandstands along the straights and major corners. */
export function buildTrackGrandstands(track: TrackSpline, terrain: ValleyTerrain,
  club?: { name: string; accent: string }): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Circuit grandstands';

  // Local bay frame before placing on circuit:
  //   -Z = forward facing track, +Z = rearward into concourse/hillside
  //   X = lateral span along track tangent (bay width 14.4 m with slight corner lap)
  const bayWidth = 14.4;
  const concreteParts: THREE.BufferGeometry[] = [];
  const steelParts: THREE.BufferGeometry[] = [];
  const seatRowsCrimson: THREE.BufferGeometry[] = [];
  const seatRowsGold: THREE.BufferGeometry[] = [];
  const roofCanopyParts: THREE.BufferGeometry[] = [];
  const glassParts: THREE.BufferGeometry[] = [];
  const fasciaParts: THREE.BufferGeometry[] = [];

  // Deep concrete plinth & rear undercroft wall (anchors cleanly into slopes)
  addBox(concreteParts, bayWidth, 4.2, 13.5, 0, -1.5, 6.2);
  addBox(concreteParts, bayWidth, 8.6, 1.0, 0, 4.3, 12.6);

  // 8 stepped seating tiers ascending backward (+Z)
  const tiers = 8;
  for (let t = 0; t < tiers; t++) {
    const stepZ = 0.8 + t * 1.48;
    const stepY = 1.0 + t * 0.92;
    addBox(concreteParts, bayWidth, stepY, 1.52, 0, stepY * 0.5, stepZ);

    // Individual spectator seat banks (alternating vibrant crimson & titanium/gold rows)
    const seatBucket = t % 3 === 1 ? seatRowsGold : seatRowsCrimson;
    addBox(seatBucket, bayWidth - 1.5, 0.44, 0.56, 0, stepY + 0.24, stepZ - 0.16);
  }

  // Yellow/concrete center & edge staircase aisles
  addBox(concreteParts, 1.1, 0.2, 12.2, -bayWidth * 0.46, 4.6, 6.0, 0.55, 0, 0);
  addBox(concreteParts, 1.1, 0.2, 12.2, bayWidth * 0.46, 4.6, 6.0, 0.55, 0, 0);

  // Front safety balustrade glass & steel kick-rail
  addBox(steelParts, bayWidth, 0.32, 0.25, 0, 1.05, 0.08);
  addBox(glassParts, bayWidth - 0.2, 0.95, 0.06, 0, 1.65, 0.08);

  // Rear structural steel H-pillars + sweeping cantilevered roof trusses
  for (const px of [-bayWidth * 0.48, 0, bayWidth * 0.48]) {
    addBox(steelParts, 0.45, 11.4, 0.55, px, 5.7, 12.5);
    // Angled backstay tension strut
    addBox(steelParts, 0.24, 5.2, 0.24, px, 9.5, 9.8, 1.12, 0, 0);
    // Cantilevered forward roof truss arm sweeping over top tiers
    addBox(steelParts, 0.32, 0.48, 14.5, px, 11.1, 5.7, -0.14, 0, 0);
  }

  // Swept bright silver-white aerodynamic canopy roof deck
  addBox(roofCanopyParts, bayWidth + 0.15, 0.28, 14.8, 0, 11.45, 5.6, -0.14, 0, 0);
  // Crimson & Limitline sponsor fascia header along front lip of grandstand roof
  addBox(fasciaParts, bayWidth + 0.05, 1.15, 0.18, 0, 12.25, -1.45);

  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xbac3cf, roughness: 0.90, metalness: 0.0 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x2f3644, roughness: 0.45, metalness: 0.65 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xe6ebf2, roughness: 0.35, metalness: 0.35 });
  const seatCrimsonMat = new THREE.MeshStandardMaterial({ color: club?.accent ?? 0xd91c24, roughness: 0.78, metalness: 0.0 });
  const seatGoldMat = new THREE.MeshStandardMaterial({ color: 0x26354d, roughness: 0.78, metalness: 0.0 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x67b5e8,
    roughness: 0.12,
    metalness: 0.25,
    clearcoat: 0.9,
    transparent: true,
    opacity: 0.62,
  });
  const fasciaMat = new THREE.MeshStandardMaterial({
    map: makeFasciaTexture(club?.name ?? 'VALDORO GP', club?.accent ?? '#e10600'),
    roughness: 0.45,
    metalness: 0.15,
  });

  // Curated straight AND sweeping corner grandstand zones wrapping cleanly outside track
  const findPeakCurvatureS = (startS: number, endS: number): number => {
    let bestS = (startS + endS) * 0.5;
    let maxC = -1;
    for (let s = startS; s <= endS; s += 15) {
      const smp = track.getSampleAtS(s % track.totalLength);
      if (Math.abs(smp.curvature) > maxC) {
        maxC = Math.abs(smp.curvature);
        bestS = s % track.totalLength;
      }
    }
    return bestS;
  };

  const t1Center = findPeakCurvatureS(660, 960);
  const t4Center = findPeakCurvatureS(1360, 1680);
  const hairpinCenter = findPeakCurvatureS(2750, 3250);
  const finaleCenter = findPeakCurvatureS(track.totalLength - 480, track.totalLength - 180);

  const grandstandZones: { startS: number; endS: number; side: -1 | 1; clearanceExtra: number }[] = club ? [
    { startS: -105, endS: 118, side: -1, clearanceExtra: 8.5 },
    { startS: 295, endS: 365, side: -1, clearanceExtra: 10.5 },
  ] : [
    // Main Pit Straight Stadium Grandstand (outside left)
    { startS: 50, endS: 235, side: -1, clearanceExtra: 9.5 },
    // End of Main Straight / Braking Zone stand
    { startS: 480, endS: 590, side: -1, clearanceExtra: 10.5 },
    // T1 Prima Curva Sweeping Corner Stand
    { startS: t1Center - 68, endS: t1Center + 68, side: -1, clearanceExtra: 11.5 },
    // T4 Curva Valdoro High-Speed Corner Stand
    { startS: t4Center - 62, endS: t4Center + 62, side: -1, clearanceExtra: 10.5 },
    // T7 Tornante Sud Valley Hairpin Amphitheater Stand
    { startS: hairpinCenter - 78, endS: hairpinCenter + 78, side: -1, clearanceExtra: 11.5 },
    // T11 Curva Finale Corner Exit Stand
    { startS: finaleCenter - 64, endS: finaleCenter + 64, side: -1, clearanceExtra: 10.0 },
  ];

  const bayTransforms: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (const zone of grandstandZones) {
    const span = zone.endS - zone.startS;
    const bays = Math.max(2, Math.round(span / 14.0));
    const step = span / bays;
    for (let b = 0; b < bays; b++) {
      const sDist = (zone.startS + (b + 0.5) * step + track.totalLength) % track.totalLength;
      const smp = track.getSampleAtS(sDist);
      const barrier = zone.side < 0 ? smp.leftBarrier : smp.rightBarrier;
      const off = barrier + zone.side * zone.clearanceExtra;
      const wx = smp.pos.x + smp.right.x * off;
      const wz = smp.pos.z + smp.right.z * off;

      // Safety clearance guard against adjacent track segments
      const check = track.queryGround(wx, wz, sDist, 0);
      if (Math.abs(check.trackOffset) < Math.abs(barrier) + 4.5) continue;

      const wy = Math.min(smp.pos.y, terrain.heightAt(wx, wz) + 0.25);
      dummy.position.set(wx, wy, wz);
      // Local +Z points away from track, local -Z faces track center!
      const toTrackX = -zone.side * smp.right.x;
      const toTrackZ = -zone.side * smp.right.z;
      dummy.rotation.set(0, Math.atan2(-toTrackX, -toTrackZ), 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      bayTransforms.push(dummy.matrix.clone());
    }
  }

  const addBayLayer = (geoms: THREE.BufferGeometry[], mat: THREE.Material, castShadow: boolean, name: string) => {
    if (bayTransforms.length === 0 || geoms.length === 0) return;
    const merged = normalizeAndMerge(geoms);
    const inst = new THREE.InstancedMesh(merged, mat, bayTransforms.length);
    inst.name = name;
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    bayTransforms.forEach((m, i) => inst.setMatrixAt(i, m));
    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
  };

  addBayLayer(concreteParts, concreteMat, true, 'Grandstand tiers');
  addBayLayer(steelParts, steelMat, true, 'Grandstand trusses');
  addBayLayer(seatRowsCrimson, seatCrimsonMat, false, 'Grandstand seats A');
  addBayLayer(seatRowsGold, seatGoldMat, false, 'Grandstand seats B');
  addBayLayer(roofCanopyParts, roofMat, true, 'Grandstand roof canopies');
  addBayLayer(glassParts, glassMat, false, 'Grandstand balustrades');
  addBayLayer(fasciaParts, fasciaMat, false, 'Grandstand banners');

  return group;
}
