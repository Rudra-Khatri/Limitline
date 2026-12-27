import { prepareFoliage } from './foliageShader';
import * as THREE from 'three';
import { foliageRandom } from './foliagePlacement';
import type { TrackSpline } from './trackSpline';
import { spielbergWooded } from './spielbergWoodland';
import { forestShells } from './forestShells';

type Rect = readonly [left: number, top: number, right: number, bottom: number];
interface Atlas { trees: Rect[] }

// Pixel bounds on each circuit's 1254px sheet. First four trees belong to
// the first local species, next four to the second.
const atlases: Record<string, Atlas> = {
  'red-bull-ring': {
    trees: [
      [87, 1, 243, 340], [346, 1, 587, 340], [684, 1, 881, 340], [978, 1, 1217, 340],
      [61, 346, 255, 697], [330, 346, 599, 697], [671, 346, 859, 697], [942, 348, 1239, 697],
    ],
  },
  'albert-park': {
    trees: [
      [1, 1, 305, 344], [316, 1, 614, 344], [625, 1, 925, 344], [938, 1, 1252, 344],
      [2, 351, 312, 626], [323, 352, 611, 626], [626, 353, 927, 626], [941, 352, 1251, 626],
    ],
  },
  buddh: {
    trees: [
      [2, 2, 312, 309], [330, 2, 609, 309], [628, 2, 937, 309], [954, 2, 1251, 309],
      [3, 318, 315, 632], [328, 318, 611, 632], [626, 328, 963, 632], [979, 317, 1251, 632],
    ],
  },
};

// Canvas discards RGB at zero alpha. Propagate opaque leaf colours into the
// transparent texels in a straight-alpha buffer before generating mipmaps.
export function bleedLeaves(data: Uint8Array, width: number) {
  const seen = new Uint8Array(data.length / 4);
  const queue = new Uint32Array(seen.length);
  let end = 0;
  for (let i=0;i<seen.length;i++) {
    if (data[4*i+3] >= 128) {
      seen[i] = 1;
      queue[end++] = i;
    }
  }
  function spread(from:number, to:number) {
    if (seen[to]) return;
    seen[to] = 1;
    queue[end++] = to;
    for (let k=0;k<3;k++) data[to*4+k] = data[from*4+k];
  }
  for (let n=0;n<end;n++) {
    const i = queue[n];
    if (i >= width) spread(i,i-width);
    if (i+width < seen.length) spread(i,i+width);
    spread(i,i%width === 0 ? i+width-1 : i-1);
    spread(i,i%width === width-1 ? i-width+1 : i+1);
  }
}

// Draw layered boughs with broken, upturned sprays along each sunlit edge.
function pineSprite(seed:number) {
  const canvas = document.createElement('canvas');
  canvas.width = 314;
  canvas.height = 504;
  const ctx = canvas.getContext('2d')!;
  const random = foliageRandom(seed);
  ctx.fillStyle = '#392e21';
  ctx.fillRect(153,32,8,472);
  const spread = 0.72 + random()*0.24;
  for (let tier=38; tier>=0; --tier) {
    const y = 6+tier*10+random()*6;
    const reach = spread*(6+Math.pow(tier/38,0.78)*143);
    for (const side of [-1,1]) {
      const width = reach*(0.67+random()*0.33);
      const fall = 10+width*(0.15+random()*0.20);
      for (let layer=0;layer<3;layer++) {
        ctx.fillStyle = ['#142b17','#265224','#4f8532'][layer];
        ctx.globalAlpha = layer===2 ? (1-tier/52)*(side===1 ? 0.95 : 0.46) : 1;
        ctx.beginPath();
        const start = y+layer*2;
        ctx.moveTo(157,start+fall*(1.36-layer*0.49));
        // Break up the lower edge as well as the top of each bough.
        for (let i=1;i<=18;i++) {
          const t=i/18;
          const sag = (1-t)*fall*(1.36-layer*0.49);
          const x = 157+side*width*t;
          const edge = start+fall*t+sag;
          ctx.lineTo(x,edge+random()*10);
          ctx.lineTo(x+side*random()*8,edge-random()*8);
        }
        for (let i=18;i>=0;i--) {
          const t=i/18, x=157+side*width*t;
          const edge = start + fall*t + random()*10 + Math.sin(i*1.65+tier)*4;
          ctx.lineTo(x,edge+5);
          ctx.lineTo(x+side*(2+random()*9),edge-random()*Math.min(12,4+tier));
        }
        ctx.fill();
      }
    }
  }
  return canvas;
}

function atlasTexture(source: THREE.Texture, cuts: Rect[], ribbon:boolean, alpine:boolean) {
  const canvas = document.createElement('canvas');
  const w = canvas.width = ribbon ? 2048 : 1024;
  const h = canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const random = foliageRandom(920);
  const pines = alpine ? cuts.map((_,i)=>pineSprite(234+i)) : undefined;
  const draw = (cut:Rect,x:number,y:number,width:number,height:number) => {
    if (pines) ctx.drawImage(pines[cuts.indexOf(cut)],x,y,width,height);
    else drawSource(cut,x,y,width,height);
  };
  const drawSource = ([l,t,r,b]:Rect,x:number,y:number,width:number,height:number) =>
    ctx.drawImage(source.image,l,t,r-l,b-t,x,y,width,height);
  if (ribbon) {
    ctx.fillStyle = alpine ? '#142b17' : '#334328';
    ctx.fillRect(0, h-100, w, 100);
    for (let row=0;row<3;row++) {
      const count = 16+row*5;
      for (let i=0;i<count;i++) {
        const cut = cuts[Math.floor(random()*cuts.length)];
        const height = (0.76+random()*0.23)*(h-row*115);
        const width = alpine ? height*0.81 : height*(cut[2]-cut[0])/(cut[3]-cut[1]);
        const x = w*(i+random()*0.5)/count-width/2;
        for (const shift of [-w,0,w]) draw(cut,x+shift,h-height,width,height);
      }
    }
  } else {
    for (let i=0;i<3;i++) draw(cuts[i],i*330+8,4,314,504);
    ctx.fillStyle = '#684931';
    ctx.fillRect(994,0,30,h);
  }
  const pixels = new Uint8Array(ctx.getImageData(0,0,w,h).data.buffer);
  bleedLeaves(pixels,w);
  const map = new THREE.DataTexture(pixels,w,h);
  map.flipY = true;
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.wrapS = THREE.RepeatWrapping;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

export function treeGeometry() {
  const positions:number[] = [], normals:number[] = [], colors:number[] = [], uv:number[] = [], indices:number[] = [];
  const normal = new THREE.Vector3();
  for (let i=0;i<3;i++) {
    const angle = i*Math.PI/3;
    for (const trunk of [false,true]) {
      const first = positions.length/3;
      for (const [u,v] of [[0,0],[1,0],[1,1],[0,1]]) {
        const r = (u-0.5)*(trunk ? 0.034 : 0.60);
        const x = Math.cos(angle)*r, z = Math.sin(angle)*r, y = trunk ? v*0.46 : 0.035+v;
        positions.push(x,y,z);
        normal.set(x,y-0.55,z).normalize().toArray(normals,normals.length);
        const shade = trunk ? 0.63 : 0.39+v*0.86;
        colors.push(shade,shade,shade);
        uv.push(trunk ? 0.985 : (i*330+8+u*314)/1024, (4+504*v)/512);
      }
      indices.push(first,first+1,first+2,first,first+2,first+3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals,3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  return geo;
}

function canopy(map:THREE.Texture, hero:boolean, light?:THREE.Color) {
  const settings = {map, alphaTest:0.5, side:THREE.DoubleSide};
  const material = new THREE.MeshBasicMaterial({...settings, vertexColors:true, alphaToCoverage:true,
    depthWrite:true, transparent:false});
  if (light) material.color = light;
  const depth = new THREE.MeshDepthMaterial({...settings,depthPacking:THREE.RGBADepthPacking});
  prepareFoliage(material,depth,(shader,shadow)=>{
    if (!hero) {
      shader.vertexShader = 'attribute float groveEdge; varying float vEdge;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge = groveEdge;');
      shader.fragmentShader = 'varying float vEdge;\n' +
        shader.fragmentShader.replace('#include <alphatest_fragment>', `
          float edge = vEdge + (sampledDiffuseColor.g - 0.15) * 0.25;
          diffuseColor.a *= smoothstep(0.0, 0.07 + vMapUv.y * 0.19, edge);
          #include <alphatest_fragment>
        `);
    }
    if (shadow) return;
    if (hero) {
      shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', `#include <color_vertex>
        vec3 crownNormal = normalize(mat3(instanceMatrix) * normal);
        vColor.rgb *= 0.88 + 0.38 * max(0.0, dot(crownNormal, vec3(-0.62,0.64,0.45)));
      `);
    } else {
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
        float luminance = dot(diffuseColor.rgb, vec3(0.2126,0.7152,0.0722));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(luminance), 0.28 * smoothstep(0.0,0.35,vColor.b-vColor.r));
      `);
    }
  });
  material.customProgramCacheKey = () => hero ? 'fixed-crowns' : 'forest-shell';
  depth.customProgramCacheKey = () => hero ? 'forest-cutout' : 'forest-ridge-cutout';
  return {material,depth};
}

export function buildCircuitWoodland(id:string, data:Float32Array, atlas:THREE.Texture,
  track:TrackSpline, heightAt:(x:number,z:number)=>number,
  blocked:(x:number,z:number,radius:number)=>boolean, light?:THREE.Color) {
  const group = new THREE.Group();
  group.name = 'Circuit woodland';
  const regional = !!atlases[id];
  const cuts:Rect[] = atlases[id]?.trees ?? [[0,0,512,512],[512,0,1024,512],[0,512,512,1024],[512,512,1024,1024]];
  const {geometry,heroes} = forestShells(track,data,heightAt,blocked,regional,
    id === 'red-bull-ring' ? spielbergWooded : undefined);
  const ribbon = canopy(atlasTexture(atlas,cuts,true,id==='red-bull-ring'),false,light);
  const trees = canopy(atlasTexture(atlas,cuts,false,id==='red-bull-ring'),true,light);
  const shell = new THREE.Mesh(geometry,ribbon.material);
  shell.name = 'Forest shells';
  shell.customDepthMaterial = ribbon.depth;
  const hero = new THREE.InstancedMesh(treeGeometry(),trees.material,heroes.length);
  hero.name = 'Forest edge trees';
  hero.customDepthMaterial = trees.depth;
  const random = foliageRandom(834);
  const proxy = new THREE.Object3D(), tint = new THREE.Color();
  heroes.forEach(({x,y,z,height},i)=>{
    proxy.position.set(x,y-0.32,z);
    proxy.rotation.y = random()*Math.PI;
    const scale = height*(0.9+random()*0.2);
    proxy.scale.set(scale, height, scale);
    proxy.updateMatrix();
    hero.setMatrixAt(i,proxy.matrix);
    hero.setColorAt(i,tint.setRGB(0.83+random()*0.35,0.89+random()*0.23,0.67+random()*0.25));
  });
  if (geometry.index!.count) group.add(shell);
  if (heroes.length) group.add(hero);
  return {
    group, heroes,
    update(_camera: THREE.PerspectiveCamera, detail: 0 | 1 | 2) {
      hero.castShadow = detail === 2;
    },
    dispose() {
      hero.dispose();
      hero.geometry.dispose();
      geometry.dispose();
      for (const {material,depth} of [trees,ribbon]) {
        material.map!.dispose();
        material.dispose();
        depth.dispose();
      }
      if (regional) atlas.dispose();
      group.removeFromParent();
    },
  };
}
