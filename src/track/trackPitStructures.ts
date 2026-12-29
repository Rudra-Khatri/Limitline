import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { DEFAULT_TEAM, TEAMS } from '../sim/grid';
import { createCircuitSign } from './spaTrackside';
import { PIT_BOX_OFFSET, type TrackSpline } from './trackSpline';
import { garageFrontage, pitGarageBay } from './buildingSites';

const RELEASE_COLORS = { off: 0x191d1c, red: 0xff271c, green: 0x35ff80 } as const;
export type ReleaseLight = keyof typeof RELEASE_COLORS;

function teamSign(index: number, full: boolean): THREE.CanvasTexture {
  const team = TEAMS[index];
  const canvas = document.createElement('canvas');
  canvas.width = full ? 1024 : 256;
  canvas.height = full ? 160 : 224;
  const ctx = canvas.getContext('2d')!;
  const color = '#' + team.color.toString(16).padStart(6, '0');
  const accent = '#' + team.accent.toString(16).padStart(6, '0');
  ctx.fillStyle = full ? '#171d24' : color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, 13);
  ctx.fillStyle = accent;
  ctx.fillRect(0, canvas.height - 9, canvas.width, 9);
  if (full) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(204, 0);
    ctx.lineTo(157, 151);
    ctx.lineTo(0, 151);
    ctx.fill();
    ctx.fillStyle = '#fff';
    if (index === DEFAULT_TEAM) {
      for (const points of [[[4, 33], [16, 7], [24, 7], [13, 33]], [[18, 33], [27, 14], [36, 14], [28, 33]]]) {
        ctx.beginPath();
        points.forEach(([x, y], i) => {
          if (i === 0) ctx.moveTo(22 + x * 3.35, 12 + y * 3.35);
          else ctx.lineTo(22 + x * 3.35, 12 + y * 3.35);
        });
        ctx.fill();
      }
    } else {
      ctx.font = 'italic 900 82px Arial, sans-serif';
      const monogram = team.name.split(' ').slice(0, 2).map(word => word[0]).join('');
      ctx.fillText(monogram, 28, 106);
    }
    ctx.font = '700 66px Arial, sans-serif';
    ctx.fillText(team.name.toUpperCase(), 217, 106, 765);
  } else {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.font = '700 35px Arial, sans-serif';
    ctx.fillText('BOX', 128, 60);
    ctx.font = '900 106px Arial, sans-serif';
    ctx.fillText(String(index + 1).padStart(2, '0'), 128, 171);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function buildPitStructures(track: TrackSpline, registerCollision = true, venue?: string) {
  const group = new THREE.Group();
  group.name = 'Team garages and pit lane signals';
  const signals: THREE.MeshBasicMaterial[] = [];
  const style = track.pitLane.garageStyle;
  const halfBay = (track.pitLane.boxes?.spacingM ?? 28) / 2;
  const clubBays = Math.min(TEAMS.length, Math.round(140 / (halfBay * 2)));
  const clubStart = Math.floor((TEAMS.length - clubBays) / 2);
  const first = track.getPitBoxDistance(0) - halfBay;
  const last = track.getPitBoxDistance(TEAMS.length - 1) + halfBay;
  const isOccupied = (x: number, z: number) => {
    const location = track.getPitLocation(x, z);
    if (style === 'open' || !track.pitLane.boxes || !location || location.s < first || location.s > last) return false;
    const wall = garageFrontage(track, location.s);
    return track.pitSide * location.offset >= wall - 0.1 && track.pitSide * location.offset <= wall + (track.pitLane.garageDepth ?? 9.5);
  };
  const result = {
    group, isOccupied,
    setReleaseLight(team: number, state: ReleaseLight) {
      signals[team]?.color.setHex(RELEASE_COLORS[state]);
    },
  };
  const speedControl = track.pitLane.speedControl;
  if (!speedControl) return result;

  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.12 });
  const matrices: THREE.Matrix4[] = [];
  const colors: number[] = [];
  const floorMatrices: THREE.Matrix4[] = [];
  const floorColors: number[] = [];
  const lightMatrices: THREE.Matrix4[] = [];
  const glassMatrices: THREE.Matrix4[] = [];
  const glassColors: number[] = [];
  const tyres: THREE.Matrix4[] = [];
  const pose = new THREE.Object3D();
  const transform = (frame: THREE.Object3D, w: number, h: number, d: number,
    x: number, y: number, z: number, slope = 0) => {
    pose.scale.set(w, h, d);
    pose.position.set(x, y, z);
    pose.rotation.z = slope;
    pose.updateMatrix();
    return new THREE.Matrix4().multiplyMatrices(frame.matrixWorld, pose.matrix);
  };
  const put = (frame: THREE.Object3D, color: number, w: number, h: number, d: number,
    x: number, y: number, z: number, floor = false, slope = 0) => {
    (floor ? floorMatrices : matrices).push(transform(frame, w, h, d, x, y, z, slope));
    (floor ? floorColors : colors).push(color);
  };
  const batch = (shape: THREE.BufferGeometry, surface: THREE.Material, transforms: THREE.Matrix4[],
    casts: boolean, tints?: number[]) => {
    if (transforms.length === 0) return;
    const mesh = new THREE.InstancedMesh(shape, surface, transforms.length);
    transforms.forEach((matrix, i) => {
      mesh.setMatrixAt(i, matrix);
      if (tints) mesh.setColorAt(i, new THREE.Color(tints[i]));
    });
    mesh.castShadow = casts;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  };

  const at = (distance: number, offset: number) => {
    const { position, yaw } = track.getPitStation(distance, track.pitSide * offset)!;
    const importedFloor = track.modelSurface?.sample(position.x, position.z, position.y);
    const height = importedFloor?.height ?? track.queryVisualGround(position.x, position.z).groundY;
    return { position: new THREE.Vector3(position.x, height, position.z), yaw };
  };
  const mount = (distance: number, offset: number) => {
    const { position, yaw } = at(distance, offset);
    const frame = new THREE.Group();
    frame.position.copy(position);
    frame.rotation.y = yaw;
    if (track.pitSide < 0) frame.rotation.y += Math.PI;
    group.add(frame);
    frame.updateMatrixWorld(true);
    return frame;
  };
  const panel = (frame: THREE.Group, map: THREE.Texture, width: number, height: number,
    x: number, y: number, z: number, yaw = 0) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map }));
    mesh.position.set(x, y, z);
    mesh.rotation.y = yaw;
    frame.add(mesh);
  };

  const dark = 0x272e35, alloy = 0x848f97, wall = 0x515b63;
  const coolLight = new THREE.MeshBasicMaterial({ color: 0xe2f3ff });
  const board = (distance: number, offset: number, label: string, ink: string, background: string) => {
    const frame = mount(distance, offset);
    put(frame, alloy, 0.075, 2, 0.075, 0, 1, 0);
    put(frame, dark, 2.35, 0.75, 0.09, 0, 1.96, 0);
    panel(frame, createCircuitSign(label, ink, background, 512), 2.30, 0.70, 0, 1.96, track.pitSide * 0.048, track.pitSide < 0 ? Math.PI : 0);
  };
  board(38, track.getPitApronWidth(38)+1.35, track.pitSide < 0 ? '↖ PIT ENTRY' : 'PIT ENTRY ↗', '#1c2329', '#f3f4ef');
  const [start, end] = speedControl;
  board(start, track.getPitApronWidth(start)+1.35, `${Math.round(track.pitLane.speedLimitMs * 3.6)} km/h`, '#fff6e9', '#ab252d');
  board(end, track.getPitApronWidth(end) + 1.4, 'LIMIT ENDS', '#fff', '#26323a');
  if (track.pitLane.mergeS !== undefined) {
    const yieldAt = track.pitLane.mergeS - 10;
    board(yieldAt, track.getPitApronWidth(yieldAt) + 1.1, 'YIELD', '#242424', '#f6bd60');
  }

  const buildGarage = (team: typeof TEAMS[number], index: number) => {
    const bay = pitGarageBay(track, index);
    const a = new THREE.Vector3().copy(bay.a), b = new THREE.Vector3().copy(bay.b);
    const frame = new THREE.Group();
    frame.name = `${team.name} pit garage`;
    frame.position.copy(a).lerp(b, 0.5);
    const forward = b.clone().sub(a).normalize();
    const right = new THREE.Vector3(-forward.z, 0, forward.x).normalize();
    const up = right.clone().cross(forward);
    frame.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, forward.negate()));
    group.add(frame);
    frame.updateMatrixWorld(true);
    const length = bay.length;
    const edge = length / 2;
    const depth = bay.depth;
    const sign = teamSign(index, true);
    const signFaces: THREE.BufferGeometry[] = [];
    const signAt = (width: number, height: number, x: number, y: number, z: number) => {
      signFaces.push(new THREE.PlaneGeometry(width, height).rotateY(-Math.PI / 2).translate(x, y, z));
    };
    const local = (x: number, y: number, z: number) => frame.localToWorld(new THREE.Vector3(x, y, z));

    put(frame, alloy, depth + 0.19, 0.42, length + 0.12, depth / 2 - 0.095, -0.23, 0, true);
    put(frame, wall, 0.32, 4.1, length + 0.34, depth, 2, 0);
    const cladding = venue === 'buddh' ? 0xcfb99a : venue === 'albert-park' ? 0xb6c2bc : 0xc7cbd0;
    put(frame, dark, depth + 1.88, 0.28, length + 0.18, depth / 2 - 0.88, 4.11, 0);
    put(frame, cladding, 0.24, 0.26, length + 0.18, -1.81, 4.21, 0);
    put(frame, 0xdce3e3, 0.045, 0.048, length - 0.12, -1.94, 4.19, 0);
    put(frame, dark, 0.32, 0.97, length + 0.31, -0.12, 3.64, 0);
    put(frame, 0x687781, depth + 0.12, 0.12, length - 0.06, depth / 2, 4.31, 0);
    for (const x of [1.2, depth - 1.2]) {
      put(frame, alloy, 0.08, 0.08, length - 0.07, x, 4.40, 0);
    }
    for (const z of [-edge + 0.35, edge - 0.35]) {
      put(frame, 0x323c45, 0.18, 3.62, 0.20, -0.36, 1.81, z);
    }

    if (style === 'club') {
      const roofDepth = depth + 1.25;
      put(frame, cladding, roofDepth, 0.16, length + 0.12, depth / 2 - 0.48, 4.70, 0, false, 0.070);
      for (let z = -edge + 0.36; z < edge; z += 1.06) {
        put(frame, 0x6f7c84, roofDepth - 0.10, 0.05, 0.037, depth / 2 - 0.48, 4.80, z, false, 0.070);
      }
      put(frame, alloy, 0.17, 0.35, length, -1.14, 4.43, 0);
    } else {
      const park = venue === 'albert-park';
      const buddh = venue === 'buddh';
      const frameColor = park ? 0xc9cbc1 : buddh ? 0xc6b39a : 0xb0b8b9;
      const fascia = park ? 0x426d68 : buddh ? 0x465052 : 0x303b4d;
      put(frame, dark, depth - 2.13, 2.28, length - 0.18, depth / 2 + 0.72, 5.57, 0);
      put(frame, frameColor, depth - 0.30, 0.29, length + 0.14, depth / 2 - 0.08, 4.60, 0);
      put(frame, frameColor, depth + 0.58, 0.26, length + 0.16, depth / 2 - 0.29, 6.98, 0);
      put(frame, fascia, 0.16, 0.35, length + 0.08, -0.63, 6.88, 0);
      put(frame, 0xd1dbdf, 0.075, 0.058, length, -0.75, 6.73, 0);
      put(frame, 0x29353d, 0.08, 0.07, length - 0.08, -0.21, 5.48, 0);
      put(frame, alloy, 0.08, 0.085, length - 0.08, -0.21, 4.89, 0);
      for (let pane = 0; pane < 8; pane++) {
        const z = (pane + 0.5) * length / 8 - edge;
        const glass = [0x547283, 0x6a8592, 0x7793a0, 0x5b7887][(pane + index) % 4];
        const paneWidth = length / 8 - 0.10;
        glassMatrices.push(transform(frame, 0.09, 1.93, paneWidth, 1.08, 5.63, z));
        glassColors.push(glass);
        put(frame, frameColor, 0.12, 0.08, paneWidth, 0.99, 4.67, z);
        put(frame, frameColor, 0.11, 2.19, 0.080, 1.00, 5.66, z - length / 16);
        put(frame, 0x83959e, 0.075, 0.88, 0.09, -0.21, 4.98, z + length / 16 - 0.08);
        if (pane % 2 === 0) put(frame, fascia, 0.67, 0.45, 0.25, depth * 0.73, 7.29, z);
        if (venue) {
          const column = z - length / 16;
          put(frame, frameColor, 0.17, 2.60, 0.15, 0.97, 5.57, column);
          put(frame, fascia, 0.26, 0.57, length / 8 - 0.035, 0.83, 6.78, z);
          if (buddh) {
            // Alternating light and dark cladding gives Buddh its pit-straight rhythm.
            put(frame, (pane + index) % 2 ? 0x242e33 : 0xd9c7ac, 0.19, 0.57, length / 8 - 0.06, 0.74, 4.77, z);
            if (index < 4 || index === 9) {
              put(frame, dark, depth - 2.4, 1.66, length / 8, depth / 2 + 0.48, 7.82, z);
              put(frame, (pane + index) % 2 ? 0x384b54 : 0xa0907d, 0.23, 1.62, length / 8 - 0.09, 1.55, 7.82, z);
              put(frame, frameColor, depth - 1.87, 0.17, length / 8 + 0.04, depth / 2 + 0.48, 8.65, z);
            }
          } else if (park) {
            put(frame, frameColor, 1.62, 0.15, length / 8 + 0.01, 0.23, 6.59, z);
            put(frame, 0x5b817c, 0.12, 0.85, length / 8 - 0.18, 0.09, 5.16, z);
          } else {
            put(frame, frameColor, 0.32, 0.14, length / 8 + 0.01, 0.76, 6.40, z);
            put(frame, frameColor, 0.16, 0.12, length / 8 - 0.11, 0.71, 4.98, z);
          }
        }
      }
    }
    // Recess the upper lounge behind a walkable balcony. Share the garage
    // instance buffers and follow the pitch of each individual pit bay.
    const hospitality = style !== 'club' && index >= clubStart && index < clubStart + clubBays;
    if (hospitality) {
      const deck = venue === 'buddh' ? 8.82 : 7.25;
      put(frame, wall, depth + .9, .32, length + .06, depth / 2 - .45, deck, 0);
      put(frame, dark, depth - 3, 3.1, length, depth / 2 + 1.5, deck + 1.6, 0);
      put(frame, cladding, depth + 1.8, .28, length + .1, depth / 2 - .9, deck + 3.3, 0, false, -.035);
      put(frame, 0x243446, .16, .53, length, -1.8, deck + 3.4, 0);
      put(frame, alloy, .09, .09, length, -.82, deck + 1.19, 0);
      for (let i = 0; i < 6; i++) {
        const z = (i + .5) * length / 6 - edge;
        glassMatrices.push(transform(frame, .11, 2.67, length / 6 - .15, 2.94, deck + 1.65, z));
        glassColors.push(i % 3 ? 0x527586 : 0x416174);
        put(frame, alloy, .12, 1.1, .09, -.82, deck + .66, z);
        if (!(i % 2)) put(frame, cladding, .22, 3.2, .22, .36, deck + 1.66, z);
      }
      if (index === clubStart + Math.floor(clubBays / 2)) {
        panel(frame, createCircuitSign('PADDOCK CLUB', '#fff9ed', '#243446', 1024),
          8, 1.05, -1.91, deck + 3.37, 0, -Math.PI / 2);
      }
    }
    // Folded aluminium roof with cantilever spars, a recessed light slot,
    // a screened plant room and angled vertical fins across the glazing.
    // All bays share the existing instancing buffers, including the lights.
    if (style !== 'club') {
      const roof = hospitality ? (venue === 'buddh' ? 12.12 : 10.55) : venue === 'buddh' ? 8.85 : 7.22;
      const reach = 2.3 + 0.48*Math.cos((index-4.5)*0.63);
      const pitch = -0.13;
      const rise = reach * Math.tan(-pitch);
      put(frame,0x46545c,reach+1.4,0.19,length+0.08,(1.4-reach)*0.5,roof+0.22+rise*0.5,0,false,pitch);
      put(frame,cladding,0.18,0.42,length+0.09,-reach,roof+0.35+rise,0);
      put(frame,team.color,0.06,0.11,length,-reach-0.095,roof+0.29+rise,0);
      lightMatrices.push(transform(frame,0.07,0.052,length-0.12,-reach+0.16,roof+rise+0.12,0));
      for (let bay=0; bay<7; bay++) {
        const z = (bay/6-0.5)*(length-0.24);
        put(frame,alloy,reach+0.85,0.12,0.115,(0.85-reach)*0.5,roof+0.02+rise*0.5,z,false,pitch);
        put(frame,dark,1.45,0.12,0.115,-0.34,roof-0.34,z,false,-0.55);
        if (hospitality) put(frame,cladding,0.38,2.84,0.09,2.64,roof-1.62,z,false,0.12);
      }
      for (const z of [-length*0.23,length*0.23]) {
        put(frame,0x525d63,2.1,0.86,2.96,depth-2.6,roof+0.49,z);
        for (let i=0;i<5;i++) put(frame,alloy,2.2,0.05,3.0,depth-2.6,roof+0.22+i*0.16,z);
      }
    }
    for (const z of [-edge, -edge / 3, edge / 3, edge]) {
      put(frame, alloy, 0.54, 3.23, 0.54, 0.13, 1.62, z);
      put(frame, wall, depth, 3.3, 0.19, depth / 2, 1.65, z);
      if (registerCollision) track.walls.addGarageWall(local(0, 0, z), local(depth, 0, z), 3.3);
    }
    if (registerCollision) track.walls.addGarageWall(local(depth, 0, -edge), local(depth, 0, edge), 3.3);

    for (const z of [-length / 3, 0, length / 3]) {
      const width = length / 3;
      put(frame, team.color, 0.2, 0.08, width - 0.1, -0.34, 3.22, z);
      signAt(width - 0.47, 0.91, -0.295, 3.65, z);
      put(frame, alloy, 0.48, 0.35, width - 0.58, 0.5, 3.13, z);
      put(frame, 0x484d52, depth - 0.05, 0.035, width - 0.21, depth / 2, 0.015, z, true);
      for (const lane of [-1, 1]) {
        put(frame, 0xbcc0ae, depth - 1.7, 0.012, 0.058, depth / 2 - 0.24, 0.038, z + lane * 1.31, true);
        put(frame, dark, depth - 1.4, 0.08, 0.19, depth / 2, 3.05, z + lane * 1.76);
        lightMatrices.push(transform(frame, depth - 1.6, 0.018, 0.125, depth / 2, 2.999, z + lane * 1.76));
      }
      put(frame, team.color, 0.13, 2.85, width - 0.25, depth - 0.24, 1.49, z);
      put(frame, dark, 0.82, 0.91, width * 0.66, depth - 0.88, 0.47, z);
      put(frame, alloy, 0.93, 0.065, width * 0.69, depth - 0.89, 0.94, z);
      signAt(width * 0.56, 0.73, depth - 0.34, 2.36, z);
      for (const x of [2.1, 4.3, 6.5]) {
        const rackZ = z + width / 2 - 0.69;
        put(frame, alloy, 0.10, 1.68, 0.87, x, 0.84, rackZ);
        put(frame, dark, 1.55, 0.1, 0.92, x + 0.78, 0.2, rackZ);
        put(frame, dark, 1.55, 0.1, 0.92, x + 0.78, 0.99, rackZ);
        for (const dx of [0.42, 1.13]) {
          for (const tier of [0.60, 1.38]) tyres.push(transform(frame, 1, 1, 1, x + dx, tier, rackZ));
        }
      }
      put(frame, team.color, 1.35, 0.85, 0.58, 2.4, 0.44, z - width / 2 + 0.66);
      for (const y of [0.29, 0.48, 0.67]) put(frame, alloy, 1.06, 0.043, 0.03, 2.4, y, z - width / 2 + 0.96);
      for (const dz of [-1.55, 0, 1.55]) {
        put(frame, dark, 0.11, 0.49, 0.79, depth - 1.1, 1.28, z + dz);
        put(frame, 0x547d8e, 0.016, 0.36, 0.65, depth - 1.162, 1.31, z + dz);
      }
    }
    frame.add(new THREE.Mesh(mergeGeometries(signFaces), new THREE.MeshBasicMaterial({ map: sign })));
    signFaces.forEach(face => face.dispose());

  };

  if (track.pitLane.boxes) TEAMS.forEach((team, index) => {
    const s = track.getPitBoxDistance(index);
    if (style !== 'open') buildGarage(team, index);

    // The same station drives the stop marks, number board and release signal.
    const boxOffset = track.pitLane.boxOffset ?? PIT_BOX_OFFSET;
    const signal = mount(s + 5.0, boxOffset + 2.45);
    put(signal, dark, 0.12, 2.33, 0.12, 0, 1.165, 0);
    put(signal, dark, 0.65, 0.72, 0.15, 0, 2.09, 0);
    put(signal, dark, 0.48, 0.28, 0.24, 0, 2.63, 0);
    panel(signal, teamSign(index, false), 0.60, 0.67, 0, 2.09, track.pitSide * 0.077, track.pitSide < 0 ? Math.PI : 0);
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.105, 12, 8),
      new THREE.MeshBasicMaterial({ color: RELEASE_COLORS.off }));
    lens.scale.set(1.45, 0.68, 0.45);
    lens.position.set(0, 2.63, track.pitSide * 0.14);
    signal.add(lens);
    signals[index] = lens.material;
  });

  batch(geometry, material, matrices, true, colors);
  batch(geometry, material, floorMatrices, false, floorColors);
  batch(geometry, coolLight, lightMatrices, false);
  if (glassMatrices.length) batch(geometry,
    new THREE.MeshStandardMaterial({ roughness: 0.28, metalness: 0.31 }), glassMatrices, false, glassColors);
  if (tyres.length) {
    const tyreStock = new THREE.TorusGeometry(0.24, 0.11, 8, 16).scale(1, 1, 1.56);
    batch(tyreStock, new THREE.MeshStandardMaterial({ color: 0x202124, roughness: 0.90, metalness: 0.0 }), tyres, false);
  }
  return result;
}
