import * as THREE from 'three';
import { foliageRandom } from './foliagePlacement';

// Near trees share topology across species. The alternate position stream
// carries a conifer with a single leader and descending whorls of branches.
export function branchTree(seed = 77) {
  const random = foliageRandom(seed);
  const wood: number[] = [], pine: number[] = [], uv: number[] = [], layer: number[] = [], faces: number[] = [];
  const Y = new THREE.Vector3(0,1,0);
  const point = (a:THREE.Vector3,b:THREE.Vector3,u:number,v:number,kind:number) => {
    wood.push(a.x,a.y,a.z);
    pine.push(b.x,b.y,b.z);
    uv.push(u,v);
    layer.push(kind);
  };
  const quad = (i:number) => faces.push(i,i+1,i+2,i,i+2,i+3);
  const limb = (a:THREE.Vector3,b:THREE.Vector3,c:THREE.Vector3,d:THREE.Vector3,r:number,end:number,segments:number) => {
    const ring = (base:THREE.Vector3,tip:THREE.Vector3) => {
      const axis = tip.clone().sub(base).normalize();
      const across = new THREE.Vector3(1,0,0).cross(axis).normalize();
      const up = axis.clone().cross(across);
      return (angle:number, top:number) => (top ? tip : base).clone()
        .addScaledVector(across,(top ? end : r)*Math.cos(angle))
        .addScaledVector(up,(top ? end : r)*Math.sin(angle));
    };
    const broad = ring(a,b), fir = ring(c,d);
    for(let j=0;j<segments;j++) {
      quad(layer.length);
      for(const [u,v] of [[0,0],[1,0],[1,1],[0,1]]) {
        const angle = 2*Math.PI*(j+u)/segments;
        point(broad(angle,v),fir(angle,v),(j+u)/segments,v,2);
      }
    }
  };
  const trunk = (y:number) => Y.clone().multiplyScalar(y);
  limb(trunk(0),trunk(.32),trunk(0),trunk(.32),.019,.011,8);
  limb(trunk(.32),trunk(.88),trunk(.32),trunk(1),.011,.002,6);

  for (let i=0;i<38;i++) {
    const t = i/38;
    const angle = 2.399963*i + random()*.35;
    const radial = new THREE.Vector3(Math.cos(angle),0,Math.sin(angle));
    const tangent = new THREE.Vector3(-radial.z,0,radial.x);
    const reach = (0.18+random()*.15)*Math.sqrt(1-t*t);
    const needleReach = (0.18+random()*.095)*(1-t);
    const root = trunk(.22+t*.58);
    const tip = trunk(.44+t*.47+random()*.07).addScaledVector(radial,reach);
    const firRoot = trunk(.24+t*.75);
    const firTip = trunk(.17+t*.82+random()*.035).addScaledVector(radial,needleReach);
    limb(root,tip,firRoot,firTip,.006*(1-.55*t),.001,3);
    // Each bough ends in overlapping, tilted sprays. The texture supplies
    // fine leaf silhouettes while the branch structure supplies depth.
    for(let j=0;j<4;j++) {
      const f = .34+j*.22;
      const tilt = random()*1.7-.85;
      const horizontal = tangent.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(radial,Math.sin(tilt));
      const vertical = Y.clone().applyAxisAngle(horizontal, (j%2 ? 1 : -1)*(.32+random()*.96));
      const center = root.clone().lerp(tip,f);
      const firCenter = firRoot.clone().lerp(firTip,f);
      const size = (.24+random()*.15)*(1-.42*t*t);
      const firSize = (.20+random()*.09)*(1-.79*t);
      quad(layer.length);
      for(const [u,v] of [[0,0],[1,0],[1,1],[0,1]]) {
        const offset = horizontal.clone().multiplyScalar(u-.5).addScaledVector(vertical,v-.32);
        point(center.clone().addScaledVector(offset,size),firCenter.clone().addScaledVector(offset,firSize),u,v,3+j);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(wood,3));
  geometry.setAttribute('firPosition',new THREE.Float32BufferAttribute(pine,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setAttribute('treeLayer',new THREE.Float32BufferAttribute(layer,1));
  geometry.setIndex(faces);
  return geometry;
}
