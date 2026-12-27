import * as THREE from 'three';

export type Point = [x: number, y: number, z: number];
export type BodyStation = [z: number, halfWidth: number, deckHeight: number];

export interface BodyProfile {
  stations: BodyStation[];
  noseSweep: number;
  tailSweep: number;
  frontHaunch: number;
  rearHaunch: number;
}

interface Axle { z: number; radius: number }

export function bumperZ(profile: BodyProfile, front: boolean, x: number): number {
  const [z, width] = front ? profile.stations[0] : profile.stations.at(-1)!;
  return z + (front ? profile.noseSweep : -profile.tailSweep) * (x / width) ** 2;
}

function deckAt(stations: BodyStation[], section: number, z: number, component: 1 | 2): number {
  const start = stations[section];
  const end = stations[section + 1];
  const previous = stations[Math.max(0, section - 1)];
  const next = stations[Math.min(stations.length - 1, section + 2)];
  const interval = end[0] - start[0];
  const t = (z - start[0]) / interval;
  const inverse = 1 - t;
  const startSlope = (end[component] - previous[component]) / (end[0] - previous[0]);
  const endSlope = (next[component] - start[component]) / (next[0] - start[0]);
  return start[component] * (1 + 2 * t) * inverse ** 2 + end[component] * (3 - 2 * t) * t ** 2
    + interval * t * inverse * (startSlope * inverse - endSlope * t);
}

function indexedSurface(positions: number[], indices: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function buildGtShell(profile: BodyProfile, axles: [Axle, Axle], cg: number, step: number): THREE.BufferGeometry {
  const { stations } = profile;
  const positions: number[] = [];
  const indices: number[] = [];
  const from = stations[0][0], to = stations.at(-1)![0];
  const rows = Math.ceil((to - from) / step);
  const columns = 13;
  const sillHeight = 0.105;
  let section = 0;

  for (let row = 0; row <= rows; row++) {
    const z = THREE.MathUtils.lerp(from, to, row / rows);
    while (section < stations.length - 2 && z > stations[section + 1][0]) section++;
    const width = deckAt(stations, section, z, 1);
    const deck = deckAt(stations, section, z, 2);
    let sill = sillHeight;
    let haunch = 0;
    for (const [index, axle] of axles.entries()) {
      const distance = Math.abs(z - axle.z);
      const arch = Math.max(0, 1 - (distance / (axle.radius + 0.12)) ** 2);
      sill = Math.max(sill, sillHeight + (axle.radius * 2 + 0.038 - sillHeight) * arch ** 0.62);
      haunch += (index === 0 ? profile.frontHaunch : profile.rearHaunch) * Math.exp(-((distance / 0.54) ** 2));
    }
    const crest = Math.max(deck + haunch, sill + 0.055);
    const shoulder = Math.max(crest - 0.095, sill + 0.027);
    const crossSection = [
      [0, deck], [0.45, deck + haunch * 0.24], [0.73, crest - 0.013],
      [0.91, crest - 0.030], [0.985, shoulder], [1, THREE.MathUtils.lerp(sill, shoulder, 0.47)], [0.94, sill],
    ];
    const noseBlend = Math.max(0, 1 - (z - from) / 0.74);
    const tailBlend = Math.max(0, 1 - (to - z) / 0.64);
    for (let column = 0; column < columns; column++) {
      const side = column - 6;
      const [across, height] = crossSection[Math.abs(side)];
      const sweep = (profile.noseSweep * noseBlend - profile.tailSweep * tailBlend) * across ** 2;
      positions.push(Math.sign(side) * across * width, height - cg, z + sweep);
      if (row === rows || column === columns - 1) continue;
      const a = row * columns + column, b = a + columns;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  for (const front of [true, false]) {
    const edge = front ? 0 : rows * columns;
    const cap = positions.length / 3;
    // Duplicate the bumper edge so the fascia has its own surface normal.
    positions.push(...positions.slice(edge * 3, (edge + columns) * 3));
    const center = positions.length / 3;
    positions.push(0, sillHeight - cg, front ? from : to);
    for (let column = 0; column < columns - 1; column++) {
      const a = cap + column;
      if (front) indices.push(center, a, a + 1);
      else indices.push(center, a + 1, a);
    }
  }
  return indexedSurface(positions, indices);
}

/** Subdivided panel with a curved section between its left and right edges. */
export function curvedGtPanel(corners: [Point, Point, Point, Point], cg: number, crown: Point,
  columns = 8, rows = 4): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const [nearLeft, farLeft, farRight, nearRight] = corners;
  for (let row = 0; row <= rows; row++) {
    const v = row / rows;
    for (let col = 0; col <= columns; col++) {
      const u = col / columns;
      const bow = 4 * u * (1 - u);
      for (let axis = 0; axis < 3; axis++) {
        const left = THREE.MathUtils.lerp(nearLeft[axis], farLeft[axis], v);
        const right = THREE.MathUtils.lerp(nearRight[axis], farRight[axis], v);
        positions.push(THREE.MathUtils.lerp(left, right, u) + crown[axis] * bow - (axis === 1 ? cg : 0));
      }
      if (row === rows || col === columns) continue;
      const a = row * (columns + 1) + col;
      const b = a + columns + 1;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return indexedSurface(positions, indices);
}
