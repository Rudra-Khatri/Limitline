import * as THREE from 'three';
import { extendSurface } from '../graphics/specularAntialiasing';

type Tree = { x:number; z:number; height:number };

// Rasterise once in world XZ. Shared by the mapped ground and its overlapping verges.
export function bakeTreeShade(trees: readonly Tree[]) {
  const size = 2048;
  const bounds = new THREE.Box2();
  const p = new THREE.Vector2();
  for (const {x,z,height} of trees) {
    bounds.expandByPoint(p.set(x-height,z-height));
    bounds.expandByPoint(p.set(x+height,z+height));
  }
  const {min,max} = bounds;
  const transform = new THREE.Vector4(min.x,min.y,1/(max.x-min.x),1/(max.y-min.y));
  const sx = size * transform.z, sz = size * transform.w;
  const data = new Uint8Array(size*size).fill(255);
  for (const {x,z,height} of trees) {
    const u = (x-min.x)*sx, v = (z-min.y)*sz;
    const radius = Math.max(2.4, height*0.29);
    for (let j=Math.max(0,Math.floor(v-radius*sz)); j<Math.min(size,v+radius*sz); j++) {
      for (let i=Math.max(0,Math.floor(u-radius*sx)); i<Math.min(size,u+radius*sx); i++) {
        const d = Math.hypot((i+0.5-u)/sx,(j+0.5-v)/sz);
        const light = 0.21 + 0.79 * THREE.MathUtils.smoothstep(d, radius*0.16, radius);
        data[j*size+i] = Math.min(data[j*size+i], Math.round(light*255));
      }
    }
  }
  const map = new THREE.DataTexture(data,size,size,THREE.RedFormat);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return {map,transform};
}

// The verge only reaches the barrier. Bake its broad variation and any
// overlapping shadow edges into existing vertices, leaving one blade lookup.
export function shadeVerge(geometry: THREE.BufferGeometry, meadow:THREE.DataTexture, shade:ReturnType<typeof bakeTreeShade>) {
  const pos = geometry.getAttribute('position'), color = geometry.getAttribute('color');
  const cover = geometry.getAttribute('groundCover');
  const {map,transform:t} = shade;
  const {data,width,height} = map.image;
  for (let i=0; i<pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const u = Math.floor(THREE.MathUtils.euclideanModulo(x/50,1)*meadow.image.width);
    const v = Math.floor(THREE.MathUtils.euclideanModulo(z/50,1)*meadow.image.height);
    const field = meadow.image.data[(v*meadow.image.width+u)*4+3]/255;
    const a = Math.floor((x-t.x)*t.z*width), b = Math.floor((z-t.y)*t.w*height);
    const ao = a>=0 && b>=0 && a<width && b<height ? data[b*width+a]/255 : 1;
    const gain = ao*(1+(field-0.5)*0.62*cover.getX(i));
    color.setXYZ(i,color.getX(i)*gain,color.getY(i)*gain,color.getZ(i)*gain);
  }
}

export function receiveTreeShade(material: THREE.MeshStandardMaterial, shade: ReturnType<typeof bakeTreeShade>) {
  extendSurface(material,'tree-shade',shader => {
    shader.uniforms.treeShade = {value:shade.map};
    shader.uniforms.treeBounds = {value:shade.transform};
    shader.fragmentShader = 'uniform sampler2D treeShade; uniform vec4 treeBounds;\n' +
      shader.fragmentShader.replace('#include <opaque_fragment>', `
        outgoingLight *= texture2D(treeShade, (vSpaGround.xy-treeBounds.xy)*treeBounds.zw).r;
        #include <opaque_fragment>`);
  });
}
