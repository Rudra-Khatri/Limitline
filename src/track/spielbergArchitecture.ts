import * as THREE from 'three';
import { foliageRandom } from './foliagePlacement';

// Dimensions are local to the centred Spielberg seating module, before the
// venue's scale and stepped foundations. Spectators are removed across all grandstands.
export function fitSpielbergStand(row: THREE.Group) {
  const bays = row.children.filter((child): child is THREE.LOD => child instanceof THREE.LOD);
  const box = new THREE.BoxGeometry();
  for (const bay of bays) {
    // Keep the low-poly deck at middle distance with no seated crowd.
    const low = bay.levels[1].object;
    bay.levels[1].distance = 120;
    bay.addLevel(low.clone(), 40, 0.08);
  }
  if (bays.length < 3) return;
  const middle = Math.floor(bays.length/2);
  const deck = new THREE.Group();
  deck.name = 'Spielberg panoramic hospitality suite';
  const top = Math.max(...bays.slice(middle-1,middle+2).map(b => b.position.y));
  deck.position.set(bays[middle].position.x, top, 0);
  row.add(deck);
  const frame = new THREE.MeshStandardMaterial({metalness:0.35,roughness:0.42});
  const glass = new THREE.MeshStandardMaterial({color:0x244558,metalness:0.76,roughness:0.105,envMapIntensity:1.75});
  const pieces = new THREE.InstancedMesh(box,frame,160);
  const transform = new THREE.Object3D();
  let count = 0;
  function beam(x:number,y:number,z:number,w:number,h:number,d:number,color:number,tilt=0) {
    transform.position.set(x,y,z);
    transform.scale.set(w,h,d);
    transform.rotation.x = tilt;
    transform.updateMatrix();
    pieces.setMatrixAt(count, transform.matrix);
    pieces.setColorAt(count++, new THREE.Color(color));
  }
  for (const dx of [-1,1]) {
    const pillar = bays[middle+dx];
    const depth = top-pillar.position.y;
    beam(dx*51,14-depth/2,-8,6,14+depth,6,0x38414a);
    beam(dx*51,17-depth/2,-2,5,7+depth,7,0x929898);
    beam(dx*87,24.3,5,0.8,7.2,23,0xc9c9c1);
  }
  beam(0,20.7,5,175,1.15,23.5,0xb8bfc0);
  beam(0,20.08,5,173,0.20,22,0x343d42);
  beam(0,28,6,175,1.32,25,0xd4d3cc);
  beam(0,24,-6,174,6.6,0.8,0x54636d);
  const facade = new THREE.Mesh(box,glass);
  facade.position.set(0,24.3,16.37);
  facade.scale.set(173.5,6.7,1);
  facade.rotation.x = 0.19;
  deck.add(facade);
  for (let i=-32; i<=32; i++) beam(i*2.71,24.3,16.91,0.104,6.7,0.16,0x9aa6af,0.19);
  for (let i=-1; i<=1; i++) beam(0,24.3+i*1.6,16.96+i*0.31,174,0.1,0.15,0x89969d);
  for (let i=-22; i<=22; i++) beam(i*3.9,19.88,6,0.17,0.23,21,0x4a5157);
  pieces.count = count;
  pieces.receiveShadow = pieces.castShadow = true;
  deck.add(pieces);
}

// Two overlapping, irregular ridgelines behind the surveyed valley floor.
export function alpineHorizon() {
  const geometry = new THREE.BufferGeometry();
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const random = foliageRandom(4259);
  const segments = 384;
  for (const layer of [0,1]) {
    const tint = new THREE.Color(layer ? 0x2e4546 : 0x495f77);
    const start = positions.length/3;
    for (let i=0;i<=segments;i++) {
      const a = Math.PI * 2 * (i%segments) / segments;
      const u = a + layer*3.4;
      const peak = 390 - layer*175 + 73*Math.sin(5*u)+41*Math.cos(11*u)+21*Math.sin(27*u)
        + 8*Math.sin(71*u)+4*Math.sin(139*u)+random()*6;
      for (let j=0;j<=4;j++) {
        const r = 2180-layer*420+j*95 + 65*Math.sin(17*u+j*0.6);
        positions.push(Math.cos(a)*r, -105 + (peak+105)*j/4, Math.sin(a)*r);
        const shade = 0.48+j*0.14+0.12*Math.sin(43*u+j*0.7);
        colors.push(tint.r*shade,tint.g*shade,tint.b*shade);
        if (i && j) {
          const k = start+i*5+j;
          indices.push(k-6,k-1,k,k-6,k,k-5);
        }
      }
    }
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const ridge = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.0, side: THREE.DoubleSide }));
  ridge.name = 'Styrian Alps';
  return ridge;
}
