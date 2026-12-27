import { getBarrierPosition, isBarrierOpening } from './trackWalls';
import { getFacadeTexture } from './barrierTextures';
import { createWaterMaterial } from './circuitEnvironment';
import { getCircuitProfile } from './circuitProfiles';
import { alpineHorizon, fitSpielbergStand } from './spielbergArchitecture';
import { districts, paddock, turnPanel, districtModels } from './districtAssets';
import { landmarks, kitV3 } from './kitV3';
import { circuitCatalog, alongTrack, corridorBlocker, foundation, modelRow, stands } from './circuitAssets';
import * as THREE from 'three';
import type { TrackSpline } from './trackSpline';
import type { CircuitLandscapeProfile } from './spaTerrain';
import { foliageRandom } from './foliagePlacement';
import type { ValleyTerrain } from './valleyTerrain';
import { applySceneryTransform, type SceneryTransform } from '../studio/placement';
import { buildFacility, placeVenueFacilities, type FacilityPlacement } from './venueFacilities';
import { buildingSite, buildingsOverlap, pitBuildingSites, rectangleOutline, type BuildingSite } from './buildingSites';

function createBoxBatches(name = '', geometry: THREE.BufferGeometry = new THREE.BoxGeometry(), castShadow = true) {
  const bins = new Map<string, { matrix: THREE.Matrix4; color: THREE.Color }[]>();
  const transform = new THREE.Object3D();
  const material = new THREE.MeshStandardMaterial({ roughness: 0.90, metalness: 0.0 });

  return {
    add(x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, color: number,
      pitch = 0, roll = 0) {
      if (w <= 0 || d <= 0 || h <= 0) return;
      transform.position.set(x, y, z);
      transform.scale.set(w, h, d);
      transform.rotation.set(pitch, yaw, roll, 'YXZ');
      transform.updateMatrix();
      const key = `${Math.floor(x / 160)},${Math.floor(z / 160)}`;
      let bin = bins.get(key);
      if (!bin) bins.set(key, bin = []);
      bin.push({ matrix: transform.matrix.clone(), color: new THREE.Color(color) });
    },
    finish(group: THREE.Group): THREE.InstancedMesh[] {
      const meshes: THREE.InstancedMesh[] = [];
      for (const bin of bins.values()) {
        const mesh = new THREE.InstancedMesh(geometry, material, bin.length);
        for (let i = 0; i < bin.length; i++) {
          mesh.setMatrixAt(i, bin[i].matrix);
          mesh.setColorAt(i, bin[i].color);
        }
        mesh.name = name;
        mesh.castShadow = castShadow;
        mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        group.add(mesh);
        meshes.push(mesh);
      }
      return meshes;
    },
  };
}

export function createCircuitSign(text: string, foreground: string, background: string, width = 768): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = foreground;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = width < 256 ? '700 78px Arial, sans-serif' : '700 68px Arial, sans-serif';
  ctx.fillText(text, canvas.width * 0.5, canvas.height * 0.51, canvas.width - 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

type Plot = { x: number; z: number; yaw: number; outline: THREE.Vector2[] };
type Place = (u: number, v: number, y: number) => THREE.Vector3;
type BoxBatches = ReturnType<typeof createBoxBatches>;
const architectureMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.90, metalness: 0.0, side: THREE.DoubleSide });
const STAND_SEATS: Record<string, readonly number[]> = {
  'red-bull-ring': [0x486a95, 0x385b85, 0x52799e, 0x9b474d],
  'albert-park': [0x477272, 0x6f8b87, 0x55766f, 0x8eaaa0],
  buddh: [0xad6039, 0x3f687a, 0xc09260, 0x91604b],
};

function createArchitectureMesh() {
  const positions: number[] = [];
  const colors: number[] = [];
  const color = new THREE.Color();
  const triangle = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, shade: number) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    color.setHex(shade);
    for (let i = 0; i < 3; i++) colors.push(color.r, color.g, color.b);
  };
  return {
    triangle,
    quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, shade: number) {
      triangle(a, b, c, shade);
      triangle(a, c, d, shade);
    },
    mesh(name: string) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geometry.computeVertexNormals();
      const mesh = new THREE.Mesh(geometry, architectureMaterial);
      mesh.name = name;
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    },
  };
}

function plotTransform(plot: Plot): Place {
  const cos = Math.cos(plot.yaw);
  const sin = Math.sin(plot.yaw);
  return (u, v, y) => new THREE.Vector3(plot.x + u * cos + v * sin, y, plot.z - u * sin + v * cos);
}

function footprintSections(outline: THREE.Vector2[], u: number): [number, number][] {
  const crossings: number[] = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    if ((a.x > u) === (b.x > u)) continue;
    crossings.push(THREE.MathUtils.lerp(a.y, b.y, (u - a.x) / (b.x - a.x)));
  }
  crossings.sort((a, b) => a - b);
  const sections: [number, number][] = [];
  for (let i = 1; i < crossings.length; i += 2) sections.push([crossings[i - 1], crossings[i]]);
  return sections;
}

function buildStand(
  plot: Plot, model: { kind: string; name?: string; roofColor?: number; venue: string }, terrain: ValleyTerrain,
  batch: BoxBatches,
): THREE.Mesh {
  const { outline, yaw } = plot;
  const localBounds = new THREE.Box2().setFromPoints(outline);
  const place = plotTransform(plot);
  const length = localBounds.max.x - localBounds.min.x;
  const skin = createArchitectureMesh();
  const covered = model.kind === 'covered';
  const seats = STAND_SEATS[model.venue] ?? STAND_SEATS['red-bull-ring'];
  const sections = Math.ceil(length / 5.6);
  const bayWidth = (length - 0.2) / sections;
  const rows = Math.round(THREE.MathUtils.clamp((localBounds.max.y - localBounds.min.y) / 1.55, 6, 15));

  const soil = (u: number, v: number) => {
    const p = place(u, v, 0);
    return terrain.heightAt(p.x, p.z);
  };
  const stations = Array.from({ length: sections + 1 }, (_, i) => {
    const u = localBounds.min.x + 0.1 + i * bayWidth;
    return footprintSections(outline, u).filter(([back, front]) => front - back > 1.4).map(([back, front]) => {
      front -= 0.18;
      back = Math.max(back + 0.18, front - 23);
      const rise = THREE.MathUtils.clamp((soil(u, back) - soil(u, front)) / rows + 0.22, 0.44, 0.89);
      let floor = soil(u, front) + 0.57;
      let low = floor;
      for (let row = 0; row <= rows; row++) {
        const y = soil(u, THREE.MathUtils.lerp(front, back, row / rows));
        floor = Math.max(floor, y + 0.35 - Math.max(0, row - 1) * rise);
        low = Math.min(low, y);
      }
      return { u, front, back, floor, rise, low: low - 0.38 };
    });
  });

  for (let i = 0; i < sections; i++) {
    for (const a of stations[i]) {
      const b = stations[i + 1].find(candidate =>
        Math.min(a.front, candidate.front) - Math.max(a.back, candidate.back) > 0.5,
      );
      if (!b) continue;
      const interval = (row: number) => [
        THREE.MathUtils.lerp(a.front, a.back, row / rows),
        THREE.MathUtils.lerp(b.front, b.back, row / rows),
      ];
      const floor = (row: number) => [a.floor + row * a.rise, b.floor + row * b.rise];
      const deck = (frontA: number, frontB: number, backA: number, backB: number, heightA: number, heightB: number,
        bottomA: number, bottomB: number, topShade: number, faceShade: number) => {
        const fa = place(a.u, frontA, heightA), fb = place(b.u, frontB, heightB);
        const ra = place(a.u, backA, heightA), rb = place(b.u, backB, heightB);
        const la = place(a.u, frontA, bottomA), lb = place(b.u, frontB, bottomB);
        const ba = place(a.u, backA, bottomA), bb = place(b.u, backB, bottomB);
        skin.quad(fa, fb, rb, ra, topShade);
        skin.quad(la, lb, fb, fa, faceShade);
        skin.quad(bb, ba, ra, rb, faceShade);
        skin.quad(ba, la, fa, ra, faceShade);
        skin.quad(lb, bb, rb, fb, faceShade);
      };

      for (let row = 0; row < rows; row++) {
        const [frontA, frontB] = interval(row);
        const [backA, backB] = interval(row + 1);
        const [heightA, heightB] = floor(row);
        const [priorA, priorB] = floor(row - 1);
        deck(frontA, frontB, backA, backB, heightA, heightB, row === 0 ? a.low : priorA - 0.1,
          row === 0 ? b.low : priorB - 0.1, 0xaaa9a1, 0x878c87);
        const at = (a.u + b.u) * 0.5;
        const v = (backA + backB) * 0.5 + 0.235;

        if (row > 0 && row < rows - 1) {
          // Small groups of seat shells leave a full-width stair aisle at every structural bay.
          const groups = covered ? 2 : 4;
          const span = (bayWidth - 0.86) / groups;
          for (let seat = 0; seat < groups; seat++) {
            const t = (0.43 + (seat + 0.5) * span) / bayWidth;
            const u = THREE.MathUtils.lerp(a.u, b.u, t);
            const z = THREE.MathUtils.lerp(backA, backB, t) + 0.25;
            const p = place(u, z, THREE.MathUtils.lerp(heightA, heightB, t));
            const seatColor = seats[(Math.floor(i / 3) + Math.floor(row / 3)) % seats.length];
            batch.add(p.x, p.y + 0.11, p.z, span - 0.075, 0.20, 0.44, yaw, seatColor);
            const backrest = place(u, z - 0.17, p.y + 0.28);
            batch.add(backrest.x, backrest.y, backrest.z, span - 0.075, 0.26, 0.072, yaw, seatColor);
          }
        }
        if (row === rows - 1) {
          deck(frontA - 0.03, frontB - 0.03, backA, backB, heightA + 0.13, heightB + 0.13,
            heightA - 0.08, heightB - 0.08, 0x969d98, 0x747c78);
        }
        if (row === 0) {
          const guard = place(at, v + (frontA + frontB - backA - backB) * 0.5 - 0.24,
            (heightA + heightB) * 0.5 + 0.18);
          batch.add(guard.x, guard.y, guard.z, bayWidth * 0.86, 0.27, 0.16, yaw, 0x495957);
          const trimA = place(a.u, frontA + 0.06, heightA - 0.22);
          const trimB = place(b.u, frontB + 0.06, heightB - 0.22);
          const signShade = model.venue === 'red-bull-ring' ? (i % 8 < 6 ? 0x344870 : 0x8e2935)
            : model.venue === 'albert-park' ? 0x397569 : 0x8b5536;
          skin.quad(trimA, trimB, trimB.clone().add(new THREE.Vector3(0, 0.33, 0)),
            trimA.clone().add(new THREE.Vector3(0, 0.33, 0)), signShade);
          for (const t of [0.06, 0.42, 0.78]) {
            const upright = trimA.clone().lerp(trimB, t);
            batch.add(upright.x, upright.y + 0.87, upright.z, 0.053, 0.95, 0.055, yaw, 0x8c9393);
          }
          const topRail = trimA.clone().lerp(trimB, 0.5);
          batch.add(topRail.x, topRail.y + 1.33, topRail.z, bayWidth, 0.053, 0.055, yaw, 0x8c9393);
        }
      }

      // Close the sides and underside of the terraced seating down to the terrain.
      const [rearA, rearB] = floor(rows - 1);
      skin.quad(place(b.u, b.back, b.low), place(a.u, a.back, a.low), place(a.u, a.back, rearA),
        place(b.u, b.back, rearB), 0x8f9189);
      for (const [station, other] of [[a, b], [b, a]] as const) {
        if (stations[station === a ? i - 1 : i + 2]?.some(candidate =>
          Math.min(candidate.front, station.front) - Math.max(candidate.back, station.back) > 0.5)) continue;
        for (let row = 0; row < rows; row++) {
          const v0 = THREE.MathUtils.lerp(station.front, station.back, row / rows);
          const v1 = THREE.MathUtils.lerp(station.front, station.back, (row + 1) / rows);
          const y = station.floor + row * station.rise;
          const points = [place(station.u, v0, station.low), place(station.u, v1, station.low),
            place(station.u, v1, y), place(station.u, v0, y)];
          if (other.u < station.u) points.reverse();
          skin.quad(points[0], points[1], points[2], points[3], 0x92958b);
        }
      }
      if (!covered) continue;

      const roofA = rearA + 4.3;
      const roofB = rearB + 4.3;
      const fasciaA = roofA + 0.55;
      const fasciaB = roofB + 0.55;
      const canopyA = a.front + 0.17, canopyB = b.front + 0.17;
      const endA = a.back - 0.45, endB = b.back - 0.45;
      const frontA = place(a.u, canopyA, fasciaA), frontB = place(b.u, canopyB, fasciaB);
      const backA = place(a.u, endA, roofA), backB = place(b.u, endB, roofB);
      const profile = [[0, 0], [0.24, 0.68], [0.68, 0.91], [1, 0]];
      const roofPoint = (front: THREE.Vector3, back: THREE.Vector3, [t, rise]: number[]) =>
        front.clone().lerp(back, t).add(new THREE.Vector3(0, rise, 0));
      const underside = new THREE.Vector3(0, -0.18, 0);
      for (let panel = 1; panel < profile.length; panel++) {
        const startA = roofPoint(frontA, backA, profile[panel - 1]);
        const startB = roofPoint(frontB, backB, profile[panel - 1]);
        const endA = roofPoint(frontA, backA, profile[panel]);
        const endB = roofPoint(frontB, backB, profile[panel]);
        skin.quad(startA, startB, endB, endA, model.roofColor ?? 0x87989d);
        skin.quad(startB.clone().add(underside), startA.clone().add(underside),
          endA.clone().add(underside), endB.clone().add(underside), panel % 2 ? 0x62747c : 0x74868d);
        const rib = startA.clone().lerp(endA, 0.5);
        const rise = startA.y - endA.y;
        const span = Math.hypot(startA.x - endA.x, startA.z - endA.z);
        batch.add(rib.x, rib.y - 0.22, rib.z, 0.15, 0.31, Math.hypot(span, rise), yaw, 0x3b4b55,
          -Math.atan2(rise, span));
      }
      const rim = new THREE.Vector3(0, -0.43, 0);
      skin.quad(frontB.clone().add(rim), frontA.clone().add(rim), frontA, frontB, 0x364852);
      skin.quad(backA.clone().add(underside), backB.clone().add(underside), backB, backA, 0x3d474b);
      const trim = frontA.clone().lerp(frontB, 0.5);
      batch.add(trim.x, trim.y - 0.26, trim.z, bayWidth - 0.045, 0.075, 0.12, yaw,
        model.venue === 'albert-park' ? 0x69a197 : model.venue === 'buddh' ? 0xcab187 : 0xb8c8cf);
      const supports = [
        { v: a.back + 0.37, top: roofA, bottom: rearA - 0.10, size: 0.36 },
        { v: a.front - (a.front - a.back) * 0.72, top: roofA, bottom: rearA - 2.0, size: 0.23 },
      ];
      for (const post of supports) {
        const p = place(a.u + 0.18, post.v, (post.top + post.bottom) * 0.5);
        batch.add(p.x, p.y, p.z, post.size, post.top - post.bottom, post.size, yaw, 0x3b4548);
      }
    }
  }
  return skin.mesh(model.name ?? 'Circuit grandstand');
}

export interface VenueSceneryItem {
  id: string;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  yaw: number;
  plot?: Plot;
  covered?: boolean;
  roofColor?: number;
  tower?: { height: number; shade: number };
  facility?: FacilityPlacement;
  modules?: { asset: string; count: number; scale: number; board?: boolean };
}

export function venueSceneryItems(track: TrackSpline, profile: CircuitLandscapeProfile): VenueSceneryItem[] {
  const items: VenueSceneryItem[] = [];
  const addStand = (id: string, plot: Plot, name: string, covered: boolean, roofColor?: number) => {
    const size = new THREE.Box2().setFromPoints(plot.outline).getSize(new THREE.Vector2());
    const model = stands[profile.id as keyof typeof stands];
    if (model && (id.startsWith('straight-stand') || name.startsWith('Spielberg'))) {
      const count = Math.max(1, Math.round(size.x / (model.width + 0.45)));
      const scale = Math.min(1, (size.x - count*0.45)/(count*model.width));
      const width = count*(model.width*scale+0.45), depth = model.depth*scale + 0.45;
      // The original mapped polygons include access paths. Search outwards
      // for a clear rectangular seating deck, preserving the original heading.
      for (let shift = 0; shift <= 55; shift += 1) {
        const x = plot.x - Math.sin(plot.yaw)*shift, z = plot.z - Math.cos(plot.yaw)*shift;
        const site = buildingSite(id,name,rectangleOutline(width+0.3,depth+0.3),{x,z,lift:0,yaw:plot.yaw*180/Math.PI});
        if (corridorBlocker(track,site)) continue;
        items.push({ id,name,x,z,width,depth,yaw:plot.yaw,covered,roofColor,
          modules: {asset:model.name,count,scale}, plot: {x,z,yaw:plot.yaw,outline:rectangle(width,depth)} });
        return;
      }
      return;
    }
    // Real-world stand footprints can intersect a widened escape area.
    for (let shift = 0; shift <= 85; shift += 2) {
      const x = plot.x - Math.sin(plot.yaw)*shift, z = plot.z - Math.cos(plot.yaw)*shift;
      const site = buildingSite(id,name,plot.outline.map(p=>({x:p.x,z:p.y})),{x,z,lift:0,yaw:plot.yaw*180/Math.PI});
      if (corridorBlocker(track,site)) continue;
      items.push({ id, name, x, z, width: size.x, depth: size.y, yaw: plot.yaw, plot: {...plot,x,z}, covered, roofColor });
      break;
    }
  };
  for (const [index, ring] of profile.stands.entries()) {
    const points = ring.map(([x, z]) => new THREE.Vector2(x, z));
    const center = new THREE.Box2().setFromPoints(points).getCenter(new THREE.Vector2());
    const edge = new THREE.Vector2();
    for (const [i, point] of points.entries()) {
      const next = points[(i + 1) % points.length];
      if (point.distanceToSquared(next) > edge.lengthSq()) edge.subVectors(next, point);
    }
    if (edge.lengthSq() < 25) continue;
    const nearest = track.getSampleAtS(track.queryGround(center.x, center.y).trackS);
    const towardTrack = (nearest.pos.x - center.x) * -edge.y + (nearest.pos.z - center.y) * edge.x;
    if (towardTrack < 0) edge.negate();
    const yaw = Math.atan2(-edge.y, edge.x);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const outline = points.map(({ x, y }) => new THREE.Vector2(
      (x - center.x) * cos - (y - center.y) * sin, (x - center.x) * sin + (y - center.y) * cos,
    ));
    const spielbergMainStand = profile.id === 'red-bull-ring' && nearest.s >= track.totalLength - 310;
    addStand(`mapped-stand-${index}`, { x: center.x, z: center.y, yaw, outline },
      spielbergMainStand ? 'Spielberg start–finish grandstand' : 'Spectator grandstand',
      spielbergMainStand || edge.length() > 200, spielbergMainStand ? 0x9da9aa : undefined);
  }

  const straightStand = (s: number, offset: number, length: number, depth: number, name: string, roofColor?: number) => {
    const { pos, tangent, right } = track.getInterpolatedAtS(s);
    const yaw = Math.atan2(-tangent.z, tangent.x) + (offset < 0 ? 0 : Math.PI);
    const outline = [
      new THREE.Vector2(-length / 2, -depth / 2), new THREE.Vector2(length / 2, -depth / 2),
      new THREE.Vector2(length / 2, depth / 2), new THREE.Vector2(-length / 2, depth / 2),
    ];
    addStand(`straight-stand-${s}`, { x: pos.x + right.x * offset, z: pos.z + right.z * offset, outline, yaw }, name, roofColor !== undefined, roofColor);
  };

  if (profile.id === 'buddh') {
    straightStand(-302, -44, 129, 30, 'Buddh main grandstand', 0x9b643f);
    straightStand(-165, -44, 129, 30, 'Buddh main grandstand', 0x9b643f);
    straightStand(-28, -44, 129, 30, 'Buddh main grandstand', 0x9b643f);
  }
  if (profile.id === 'albert-park') {
    straightStand(-270, -24, 100, 17, 'Albert Park pit straight grandstand');
    straightStand(-75, -24, 122, 19, 'Albert Park pit straight grandstand', 0x698587);

  }

  if (profile.id === 'albert-park') {
    const random = foliageRandom(4296);
    const skyline: BuildingSite[] = [];
    for (let i = 0; i < 43; i++) {
      const x = -260 + random() * 1440;
      const z = -1550 - random() * 560;
      const height = 22 + random() ** 2 * 112;
      const width = 14 + random() * 23, depth = 12 + random() * 20;
      const shade = random() > 0.45 ? 0x77848a : 0x8d9189;
      const id = `skyline-${i}`, name = 'Skyline building', yaw = 0.5;
      const outline = rectangleOutline(width * 1.12, depth * 1.09);
      const siteAt = (x: number, z: number) => buildingSite(id, name, outline, { x, z, yaw: yaw * 180 / Math.PI, lift: 0 });
      for (const [dx, dz] of [[0, 0], [12, 0], [-12, 0], [0, -12], [0, 12], [24, 0], [-24, 0], [0, -24], [0, 24]]) {
        const site = siteAt(x + dx, z + dz);
        if (skyline.some(other => buildingsOverlap(site, other))) continue;
        skyline.push(site);
        items.push({ id, name, x: x + dx, z: z + dz, width, depth, yaw, tower: { height, shade } });
        break;
      }
    }
  }
  const footprints = items.flatMap(item => item.plot ? [worldOutline(item.plot)] : []);
  if (profile.lake.length > 2) footprints.push(profile.lake.map(([x, z]) => new THREE.Vector2(x, z)));
  const sites = footprints.map(footprint);
  const garages = pitBuildingSites(track);
  for (const facility of placeVenueFacilities(track, profile, (x, z) => sites.some(site => contains(site, x, z)), garages)) {
    const { x, z, yaw, width, depth } = facility;
    const covered = facility.kind === 'grandstand' && profile.id === 'buddh';
    items.push({ ...facility, facility, covered, roofColor: covered ? 0x9b643f : undefined,
      plot: { x, z, yaw, outline: rectangle(width, depth) } });
  }
  // Keep each bank independently editable. Reserve the whole bank before
  // placing the next one, including at the wrap from finish to start.
  const reserved = [...garages, ...items.map(item => buildingSite(item.id,item.name,
    rectangleOutline(item.width*1.12,item.depth*1.09),originalSceneryTransform(item)))];
  // Distance markers face approaching traffic. Keep their station exact,
  // switching verges when the pit lane occupies the preferred side.
  const sign = (asset:string,s:number,preferred:number,key:string) => {
    const {width,depth,name}=circuitCatalog[asset];
    const {sample,tangent}=track.getInterpolatedAtS(s);
    const id='kit-sign-'+key;
    for (const side of [preferred,-preferred]) {
      const t=alongTrack(track,s,side,sample.halfWidth+3.14);
      const yaw=Math.atan2(-tangent.x,-tangent.z);
      t.yaw=yaw*180/Math.PI;
      const site=buildingSite(id,name,rectangleOutline(width+0.4,depth+0.4),t);
      if (corridorBlocker(track,site,true) || reserved.some(other=>buildingsOverlap(site,other))) continue;
      const {x,z}=t;
      items.push({id,name,width,depth,x,z,yaw,modules:{asset,count:1,scale:1,board:true},
        plot:{x,z,yaw,outline:rectangle(width,depth)}});
      reserved.push(site);
      return;
    }
  };
  const kit = districts[profile.id];
  if (kit) {
    profile.brakingPoints.forEach((s,i)=>{
      const side=track.getSampleAtS(s+95).curvature<0?1:-1;
      for (const distance of [200,150,100,50]) sign('Brake_'+distance,s-distance,side,i+'-'+distance);
    });
    [0,...track.sectorSplits].forEach((s,i)=>sign('Sector_'+(i+1),s,-1,'sector-'+i));
  }
  if (profile.id === 'district-04') {
    // Beau Rivage runs above the harbour chicane. The regular road corridor
    // stops at the rail and misses the sidewalk and flared masonry below it.
    // Include one terrain cell for the steep bank at the foot of the wall.
    const width = 0.50 + getCircuitProfile(profile.id).sidewalk.widthM + 2.4 + 12;
    const edge = (s: typeof track.samples[number]) => [s.rightBarrier, s.rightBarrier + width].map(d => ({
      x: s.pos.x + s.right.x * d, z: s.pos.z + s.right.z * d,
    }));
    for (let i = 1; i < track.samples.length; i++) {
      const sample = track.samples[i];
      if (sample.s < 240 || sample.s > 850) continue;
      reserved.push(buildingSite('beau-rivage-wall', 'Beau Rivage retaining wall',
        [...edge(track.samples[i - 1]), ...edge(sample)], { x: 0, z: 0, yaw: 0, lift: 0 }));
    }
  }
  // Reserve the entire cantilever and seating deck before fitting smaller
  // modules. Use the existing merged terraces and instanced steelwork.
  const terrace = (key: string, station: number, side: number, width: number) => {
    const depth = 20;
    for (const shift of [0, -45, 45, -90, 90]) {
      const s = station + shift;
      const sample = track.getSampleAtS(s);
      const rail = side < 0 ? -sample.leftBarrier : sample.rightBarrier;
      for (const gap of [6, 17, 32]) {
        const t = alongTrack(track, s, side, rail + depth / 2 + gap);
        const id = 'terrace-' + key;
        const site = buildingSite(id, 'Grandstand', rectangleOutline(width + 3, depth + 3), t);
        if (corridorBlocker(track, site) || reserved.some(other => buildingsOverlap(site, other)) ||
            sites.some(other => contains(other, t.x, t.z) || site.outline.some(p => contains(other, p.x, p.z)))) continue;
        const { x, z } = t, yaw = t.yaw * Math.PI / 180;
        items.push({ id, name: 'Grand Prix grandstand', x, z, width, depth, yaw, covered: true,
          roofColor: 0xcad2d6, plot: { x, z, yaw, outline: rectangle(width, depth) } });
        reserved.push(site);
        return true;
      }
    }
    return false;
  };
  const install = (asset:string, station:number, side:number, key:string, setback=3) => {
    const {name,width,depth} = circuitCatalog[asset];
    const id = 'kit-'+key;
    for (const shift of [0,16,-16,35,-35,65,-65,100,-100,140,-140,185,-185]) {
      const s = station+shift;
      const sample = track.getSampleAtS(s);
      const rail = side<0 ? -sample.leftBarrier : sample.rightBarrier;
      const t = alongTrack(track,s,side,rail+depth/2+setback+Math.abs(shift)*0.11);
      const site = buildingSite(id,name,rectangleOutline(width+0.8,depth+0.8),t);
      if (corridorBlocker(track,site) || reserved.some(other=>buildingsOverlap(site,other)) ||
          sites.some(other=>contains(other,t.x,t.z) || site.outline.some(p=>contains(other,p.x,p.z)))) continue;
      const {x,z} = t, yaw = t.yaw*Math.PI/180;
      items.push({id,name,width,depth,x,z,yaw,modules:{asset,count:1,scale:1},
        plot:{x,z,yaw,outline:rectangle(width,depth)}});
      reserved.push(site);
      return;
    }
  };
  if (profile.id==='district-05') install('Suzuka_Wheel',-440,-1,'wheel',30);
  if (profile.id==='district-06') install('Austin_Ribbon',4260,1,'tower',22);
  if (profile.id==='district-07') install('Silverstone_Wing',-90,1,'wing',29);
  if (profile.id==='district-08') install('Bahrain_Tower',-220,1,'tower',30);
  const landmark = landmarks[profile.id];
  if (profile.id === 'red-bull-ring') install('Spielberg_Lodge', 1160, -1, 'lodge', 16);
  if (profile.id === 'albert-park') install('Melbourne_Club', 4800, -1, 'club', 6);
  if (kit) {
    if (landmark) install(landmark,profile.id==='buddh'?320:profile.id==='albert-park'?3150:2150,-1,'landmark',12);
    install('RaceControl',65,1,'control',6);
    install('TimingPylon',-45,-1,'timing');
    if (!items.some(item=>item.id==='kit-timing')) install('TimingPylon',170,1,'timing',5);
    for (const [i,asset] of ['PaddockTent','Generator','Container','PaddockTent','Medical'].entries())
      install(asset,-180+i*31,1,'paddock-'+i,17);
    if (profile.region) terrace('main', -96, -1, 132);
    let standsPlaced = 0;
    for (const [i, s] of profile.brakingPoints.entries()) {
      if (standsPlaced === 3) break;
      const side = track.getSampleAtS(s + 60).curvature < 0 ? 1 : -1;
      if (terrace(String(i), s - 50, side, 84)) standsPlaced++;
    }
    for (let i=0;i<16;i++) {
      const s=track.totalLength*(i+0.56)/16, side=i%2?1:-1;
      install('MarshalPost',s,side,'marshal-'+i);
      install(profile.id==='albert-park'?'StreetLamp':'Floodlights',s+52,-side,'light-'+i);
      if (i%2===0) install('CameraTower',s-37,-side,'camera-'+i);
      if (i%4===1) install('VideoWall',s+78,side,'screen-'+i,6);
      if (i%3===0) install(['Recovery','Fire','Medical'][i/3%3],s+14,side,'response-'+i,6);
    }
  }
  if (kit) {
    install(kit.Landmark,profile.id==='red-bull-ring'?710:profile.id==='albert-park'?2020:215,-1,'district',8);
    const stations = profile.brakingPoints;
    for (const [i,s] of stations.entries()) {
      const side = track.getSampleAtS(s).curvature<0?1:-1;
      install(kit.CornerPost,s+20,side,'post-'+i);
      if (!items.some(item => item.id === 'terrace-' + i)) install(kit.SectorStand,s-35,side,'stand-'+i,7);
      if (i%2===0) install(kit.ServiceIsland,s+45,side,'island-'+i);
      install('Shared-Direction'+(side===1?'Left':'Right'),s-12,side,'arrow-'+i);
    }
    for (const [i,s] of [0,...track.sectorSplits].entries())
      install(kit.SectorBeacon,s,-1,'beacon-'+i);
    if (profile.region && !items.some(item => item.id === 'terrace-main')) {
      const step=circuitCatalog[kit.SectorStand].width+1.5;
      for(let i=0;i<9;i++) install(kit.SectorStand,-190+i*step,-1,'main-'+i,6);
    }
    for(const [i,key] of paddock.entries()) install('Shared-'+key,-205+15*i,1,'equipment-'+i,26);
    install('Shared-PitIn',track.pitLane.entryS,1,'entry');
    install('Shared-PitExit',track.pitLane.exitS,1,'exit');
    install('Shared-PitSignal',track.pitLane.exitS-20,1,'signal');
    const turns = profile.turns ?? stations;
    turns.slice(0,12).forEach((s,i)=>{
      const side = track.getSampleAtS(s).curvature<0?1:-1;
      install(turnPanel(i),s-62,side,'turn-'+i);
    });
  }
  // The source footprints are rotated rectangles around mapped buildings.
  // Give pit works and detailed venue architecture priority over the background,
  // while keeping dense street-circuit apartment walls intact.
  const denseStreet = ['district-04','district-12','district-14','district-17','district-18','district-19'].includes(profile.id);
  const padW = denseStreet ? 1.0 : 1.12;
  const padD = denseStreet ? 1.0 : 1.09;
  const solidReserved = denseStreet
    ? reserved.filter(site => !site.id.startsWith('kit-light-') && !site.id.startsWith('kit-marshal-') &&
        !site.id.startsWith('kit-camera-') && !site.id.startsWith('kit-turn-') && !site.id.startsWith('kit-sign-'))
    : reserved;
  for (const [i,block] of (profile.buildings ?? []).entries()) {
    const [x,z,width,depth,height,yaw] = block;
    const id='district-building-'+i, name='Mapped building';
    const site=buildingSite(id,name,rectangleOutline(width*padW,depth*padD),
      {x,z,yaw:yaw*180/Math.PI,lift:0});
    if(corridorBlocker(track,site) || solidReserved.some(other=>buildingsOverlap(site,other))) continue;
    reserved.push(site);
    if (denseStreet) solidReserved.push(site);
    const shades=profile.id==='district-04'
      ? [0xe8d0b5, 0xd4a482, 0xeee5d8, 0xcf9174, 0xead8be, 0xdab894]
      : [0x9ca2a1, 0xb8b6ac, 0x85919a, 0x697c87, 0xc9c9bd];
    items.push({id,name,x,z,width,depth,yaw,tower:{height,shade:shades[i%shades.length]}});
  }
  return items;
}

function rectangle(w: number, d: number) {
  return [new THREE.Vector2(-w / 2, -d / 2), new THREE.Vector2(w / 2, -d / 2),
    new THREE.Vector2(w / 2, d / 2), new THREE.Vector2(-w / 2, d / 2)];
}

function worldOutline(plot: Plot): THREE.Vector2[] {
  const place = plotTransform(plot);
  return plot.outline.map(point => {
    const world = place(point.x, point.y, 0);
    return new THREE.Vector2(world.x, world.z);
  });
}

function footprint(polygon: THREE.Vector2[]) {
  return { polygon, bounds: new THREE.Box2().setFromPoints(polygon) };
}

function contains({ polygon, bounds }: ReturnType<typeof footprint>, x: number, z: number): boolean {
  if (x < bounds.min.x || x > bounds.max.x || z < bounds.min.y || z > bounds.max.y) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > z) !== (b.y > z) && x < a.x + (z - a.y) * (b.x - a.x) / (b.y - a.y)) inside = !inside;
  }
  return inside;
}

export function originalSceneryTransform(item: VenueSceneryItem): SceneryTransform {
  return { x: item.x, z: item.z, lift: 0, yaw: THREE.MathUtils.radToDeg(item.yaw) };
}

export function buildMappedTrackside(track: TrackSpline, terrain: ValleyTerrain, profile: CircuitLandscapeProfile,
  edits?: Record<string, SceneryTransform | null>, editable = false, blocked?: ReadonlyMap<string, unknown>,
  items = venueSceneryItems(track, profile)) {
  const group = new THREE.Group();
  group.name = `${profile.name} buildings and grandstands`;
  if (profile.id === 'buddh' && !edits) {
    const bridge = modelRow('Buddh_FanBridge', 1, 1);
    if (bridge) {
      const {pos,tangent} = track.getInterpolatedAtS(1150);
      bridge.name = 'Buddh fan bridge';
      bridge.position.set(pos.x, pos.y + 0.2, pos.z);
      bridge.rotation.y = Math.atan2(-tangent.x, -tangent.z);
      // The back straight has 21.5 m to each rail. Span the entire runoff.
      bridge.scale.set(1.82, 1.08, 1);
      for (const side of [-1,1]) {
        const footing = new THREE.Mesh(new THREE.BoxGeometry(4.25, 5, 6.9),
          new THREE.MeshStandardMaterial({ color: 0x83868a, roughness: 0.90, metalness: 0.0 }));
        footing.position.set(side*14.98,-2.49,0);
        bridge.add(footing);
      }
      group.add(bridge);
    }
  }
  if (profile.id === 'red-bull-ring') group.add(alpineHorizon());
  const batch = createBoxBatches('Venue fixtures');
  const footprints: ReturnType<typeof footprint>[] = [];
  let lakeSite: ReturnType<typeof footprint> | undefined;
  const signs = new Map<string, THREE.MeshBasicMaterial>();
  const circuitProfile = getCircuitProfile(profile.id);
  const hasCanvas = typeof document !== 'undefined';
  const facadePos: number[] = [];
  const facadeUv: number[] = [];
  const facadeCol: number[] = [];
  const facadeIdx: number[] = [];
  const roofPos: number[] = [];
  const roofCol: number[] = [];
  const roofIdx: number[] = [];
  const appendFacadeBuilding = (
    targetBatch: BoxBatches,
    bx: number, bz: number, w: number, d: number, h: number, baseY: number, lowY: number, yaw: number, shadeHex: number,
  ) => {
    const hw = w * 0.5, hd = d * 0.5;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
      bx + lx * cos + lz * sin, ly, bz - lx * sin + lz * cos,
    ];
    const c = new THREE.Color(shadeHex);
    const bot = Math.min(baseY, lowY) - 1.5;
    const top = baseY + h;
    const totalH = Math.max(1, top - bot);
    const vTiles = totalH / 14;
    const corners: [number, number, number][] = [
      [hw, 0, -hd], [-hw, 0, -hd], [-hw, 0, hd], [hw, 0, hd],
    ];
    for (let k = 0; k < 4; k++) {
      const ca = corners[k];
      const cb = corners[(k + 1) % 4];
      const wallLen = Math.hypot(cb[0] - ca[0], cb[2] - ca[2]);
      const uTiles = Math.max(1, wallLen / 14);
      const a0 = toWorld(ca[0], bot, ca[2]);
      const b0 = toWorld(cb[0], bot, cb[2]);
      const b1 = toWorld(cb[0], top, cb[2]);
      const a1 = toWorld(ca[0], top, ca[2]);
      const base = facadePos.length / 3;
      facadePos.push(...a0, ...b0, ...b1, ...a1);
      facadeUv.push(0, 0, uTiles, 0, uTiles, vTiles, 0, vTiles);
      const sideShade = k % 2 === 0 ? 1.0 : 0.90;
      for (let v = 0; v < 4; v++) facadeCol.push(c.r * sideShade, c.g * sideShade, c.b * sideShade);
      facadeIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    // Roof cap (CCW upward normal) & crisp stone parapet
    const rc = c.clone().multiplyScalar(0.76);
    const r0 = toWorld(hw, top, -hd), r1 = toWorld(-hw, top, -hd), r2 = toWorld(-hw, top, hd), r3 = toWorld(hw, top, hd);
    const rb = roofPos.length / 3;
    roofPos.push(...r0, ...r1, ...r2, ...r3);
    for (let v = 0; v < 4; v++) roofCol.push(rc.r, rc.g, rc.b);
    roofIdx.push(rb, rb + 1, rb + 2, rb, rb + 2, rb + 3);
    targetBatch.add(bx, top + 0.35, bz, w + 0.5, 0.7, d + 0.5, yaw, 0xbab4a8);
  };

  const REMOVED_BUILDINGS = new Set([
    'Spielberg_Lodge', 'Melbourne_Club', 'Silverstone_Wing',
    'Austin_Ribbon', 'Bahrain_Tower', 'Suzuka_Wheel',
  ]);
  const isUnnecessaryBuilding = (item: VenueSceneryItem): boolean => {
    if (item.tower) return true;
    if (item.id === 'kit-district') return true;
    if (item.modules && REMOVED_BUILDINGS.has(item.modules.asset)) return true;
    if (!editable && item.facility &&
        (item.facility.kind === 'hospitality' || item.facility.kind === 'service' || item.facility.kind === 'plaza')) {
      return true;
    }
    return false;
  };

  for (const item of items) {
    if (blocked?.has(`venue:${item.id}`)) continue;
    if (isUnnecessaryBuilding(item)) continue;
    const edit = edits?.[item.id];
    if (edit === null) continue;
    const modules = item.modules;
    const row = modules && modelRow(modules.asset,modules.count,modules.scale);
    if (row && modules) {
      const t = edit ?? originalSceneryTransform(item);
      row.name = item.name;
      row.userData.studioVenueId = item.id;
      row.userData.deck = {width:item.width, depth:item.depth, rise:modules.board || Object.hasOwn(kitV3,modules.asset) ? 0.045 : 0.16};
      applySceneryTransform(row,t,0);
      foundation(row,t,item.width,item.depth,modules.board ? (x,z)=>track.queryVisualGround(x,z).groundY : terrain.heightAt,row.userData.deck.rise);
      if (modules.asset === 'Spielberg') fitSpielbergStand(row);
      group.add(row);
      const site = buildingSite(item.id,item.name,rectangleOutline(item.width,item.depth),t);
      footprints.push(footprint(site.outline.map(p=>new THREE.Vector2(p.x,p.z))));
      continue;
    }
    if (modules && (modules.board || Object.hasOwn(kitV3,modules.asset) || Object.hasOwn(districtModels,modules.asset) || circuitCatalog[modules.asset].category === 'World Circuits')) continue;
    const separate = editable || !!edit;
    const parts = separate ? createBoxBatches() : batch;
    const contents = separate ? new THREE.Group() : group;
    if (item.facility && item.facility.kind !== 'grandstand' && item.plot) {
      const place = plotTransform(item.plot);
      buildFacility(item.facility, profile, (u, y, v, w, h, d, tint, yaw = 0, pitch = 0, roll = 0) => {
        const p = place(u, v, y);
        parts.add(p.x, p.y, p.z, w, h, d, item.yaw + yaw, tint, pitch, roll);
      }, (u, v) => {
        const p = place(u, v, 0);
        return terrain.heightAt(p.x, p.z);
      }, (text, u, y, v, width) => {
        if (typeof document === 'undefined') return;
        let material = signs.get(text);
        if (!material) {
          material = new THREE.MeshBasicMaterial({ map: createCircuitSign(text, '#f3efe1', profile.accent, 512) });
          signs.set(text, material);
        }
        const face = new THREE.Mesh(new THREE.PlaneGeometry(width, 0.73), material);
        face.position.copy(place(u, v, y));
        face.rotation.y = item.yaw;
        contents.add(face);
      });
    } else if (item.plot) {
      contents.add(buildStand(item.plot, { name: item.name, kind: item.covered ? 'covered' : 'open',
        roofColor: item.roofColor, venue: profile.id }, terrain, parts));
    }
    const baseY = terrain.heightAt(item.x, item.z);
    if (item.tower) {
      const { height, shade } = item.tower;
      const low = Math.min(baseY, ...rectangleOutline(item.width, item.depth).map(p => terrain.heightAt(
        item.x + p.x * Math.cos(item.yaw) + p.z * Math.sin(item.yaw),
        item.z - p.x * Math.sin(item.yaw) + p.z * Math.cos(item.yaw))));
      const podium = Math.min(8, height * 0.14);
      parts.add(item.x, (low + baseY + podium) * 0.5 - 0.5, item.z, item.width * 1.06, Math.max(1, baseY - low + podium + 1), item.depth * 1.06, item.yaw, 0x8e8b82);
      if (hasCanvas && !separate) {
        appendFacadeBuilding(parts, item.x, item.z, item.width, item.depth, height, baseY, low, item.yaw, shade);
      } else {
        parts.add(item.x, baseY + height / 2, item.z, item.width, height, item.depth, item.yaw, shade);
      }
      if (height > 63) {
        parts.add(item.x, baseY + height + 2.4, item.z, item.width * 0.73, 4.8, item.depth * 0.83, item.yaw, shade);
        parts.add(item.x, baseY + height + 5.45, item.z, item.width * 0.51, 1.5, item.depth * 0.56, item.yaw, 0xb0b2a9);
      }
      if (height > 111) parts.add(item.x, baseY + height + 10.75, item.z, 0.65, 9.2, 0.65, item.yaw, 0x747f85);
    }
    let frame: THREE.Group | undefined;
    if (separate) {
      parts.finish(contents);
      contents.position.set(-item.x, -baseY, -item.z);
      const value = edit ?? originalSceneryTransform(item);
      frame = new THREE.Group();
      frame.name = item.name;
      frame.userData.studioVenueId = item.id;
      applySceneryTransform(frame, value, terrain.heightAt(value.x, value.z));
      const aligned = new THREE.Group();
      aligned.rotation.y = -item.yaw;
      aligned.add(contents);
      frame.add(aligned);
      group.add(frame);
      frame.updateWorldMatrix(true, true);
    }
    if (item.plot) {
      const place = plotTransform(item.plot);
      footprints.push(footprint(item.plot.outline.map(p => {
        const world = place(p.x, p.y, 0);
        if (frame) contents.localToWorld(world);
        return new THREE.Vector2(world.x, world.z);
      })));
    }
  }

  if (facadeIdx.length && hasCanvas) {
    const fGeom = new THREE.BufferGeometry();
    fGeom.setAttribute('position', new THREE.Float32BufferAttribute(facadePos, 3));
    fGeom.setAttribute('uv', new THREE.Float32BufferAttribute(facadeUv, 2));
    fGeom.setAttribute('color', new THREE.Float32BufferAttribute(facadeCol, 3));
    fGeom.setIndex(facadeIdx);
    fGeom.computeVertexNormals();
    const fMesh = new THREE.Mesh(fGeom, new THREE.MeshStandardMaterial({
      map: getFacadeTexture(circuitProfile.facadeStyle),
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.0,
      side: THREE.DoubleSide,
    }));
    fMesh.name = 'Textured district facades';
    fMesh.receiveShadow = true;
    group.add(fMesh);

    const rGeom = new THREE.BufferGeometry();
    rGeom.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
    rGeom.setAttribute('color', new THREE.Float32BufferAttribute(roofCol, 3));
    rGeom.setIndex(roofIdx);
    rGeom.computeVertexNormals();
    const rMesh = new THREE.Mesh(rGeom, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.90, metalness: 0.0, side: THREE.DoubleSide }));
    rMesh.name = 'District building roofs';
    rMesh.receiveShadow = true;
    group.add(rMesh);
  }

  if (profile.lake.length > 2) {
    const ring = profile.lake.map(([x, z]) => new THREE.Vector2(x, z));
    lakeSite = footprint(ring);
    footprints.push(lakeSite);
    const shore = new THREE.Shape(ring.map(({ x, y }) => new THREE.Vector2(x, -y)));
    const waterMat = circuitProfile.water
      ? createWaterMaterial(circuitProfile.water)
      : new THREE.MeshStandardMaterial({ color: 0x2b6878, roughness: 0.25, metalness: 0.35 });
    const lake = new THREE.Mesh(new THREE.ShapeGeometry(shore), waterMat);
    const harbour=profile.id==='district-04';
    lake.name = harbour ? 'Port Hercule' : 'Albert Park Lake';
    lake.rotation.x = -Math.PI / 2;
    lake.position.y = harbour ? -2.7 : -5.8;
    if(harbour) {
      for (const [x,z,yaw] of [[144,-142,1.28],[170,-142,1.28],[196,-142,1.28],[275,-196,1.33],
        [302,-196,1.33],[329,-196,1.33],[159,60,0.24],[164,81,0.24]]) {
        const boat=modelRow('Monaco_Yacht',1,1);
        if(!boat) continue;
        boat.position.set(x,lake.position.y-0.7,z);
        boat.rotation.y=yaw;
        group.add(boat);
      }
    }
    lake.receiveShadow = true;
    terrain.group.add(lake);
  }

  batch.finish(group);
  return {
    group,
    isInLake: lakeSite ? (x: number, z: number) => contains(lakeSite!, x, z) : undefined,
    updateDetail(_camera: THREE.PerspectiveCamera, _detail: 0 | 1 | 2, _compact: boolean) {},
    isOccupied(x: number, z: number): boolean {
      return footprints.some(site => contains(site, x, z));
    },
  };
}

// Where a freestanding board would intersect the driving or pit corridor,
// put a smaller face on the inside of the fence at the same lap station.
export function buildBrakingBoards(track: TrackSpline, terrain: Pick<ValleyTerrain, 'heightAt'>,
  venue?: CircuitLandscapeProfile, present?: ReadonlySet<string>): THREE.Group {
  const group = new THREE.Group();
  group.name = 'Braking distance boards';
  const stations = venue?.brakingPoints ?? [242, 2255, 2926, 3688, 4372, 4807, 6578];
  const transform = new THREE.Object3D();
  const posts: THREE.Matrix4[] = [];
  for (const distance of [150, 100, 50]) {
    const faces: THREE.Matrix4[] = [];
    stations.forEach((brakePoint, index) => {
      if (present?.has('kit-sign-' + index + '-' + distance)) return;
      const s = brakePoint - distance;
      const { pos, right, tangent, sample } = track.getInterpolatedAtS(s);
      let side = track.getSampleAtS(brakePoint + 95).curvature < 0 ? 1 : -1;
      if (isBarrierOpening(track, side, getBarrierPosition(sample, side), sample.s)) side *= -1;
      const barrier = side < 0 ? sample.leftBarrier : sample.rightBarrier;
      const offset = venue ? barrier - side * .58 : side * (sample.halfWidth + 2.3);
      const x = pos.x + right.x * offset, z = pos.z + right.z * offset;
      const y = venue ? getBarrierPosition(sample, side).y + 2.55 :
        Math.max(terrain.heightAt(x,z), track.queryVisualGround(x,z,sample.s).groundY) + 1.51;
      transform.position.set(x,y,z);
      transform.rotation.y = Math.atan2(-tangent.x, -tangent.z);
      transform.updateMatrix();
      faces.push(transform.matrix.clone());
      transform.position.set(x + tangent.x * .08, y - .74, z + tangent.z * .08);
      transform.updateMatrix();
      posts.push(transform.matrix.clone());
    });
    if (!faces.length) continue;
    const map = createCircuitSign(String(distance), '#121519', '#fffef6', 248);
    const boards = new THREE.InstancedMesh(new THREE.PlaneGeometry(venue ? 1.22 : 1.62, .82),
      new THREE.MeshBasicMaterial({ map }), faces.length);
    boards.name = distance + ' m braking boards';
    faces.forEach((matrix, i) => boards.setMatrixAt(i, matrix));
    group.add(boards);
  }
  if (posts.length) {
    const mounts = new THREE.InstancedMesh(new THREE.BoxGeometry(.08, 1.6, .08),
      new THREE.MeshStandardMaterial({ color: 0x646660, roughness: .56, metalness: .42 }), posts.length);
    posts.forEach((matrix, i) => mounts.setMatrixAt(i, matrix));
    group.add(mounts);
  }
  return group;
}

export { forestTreeId as woodlandId, forestTreeTransform as woodlandTransform } from './forest';
