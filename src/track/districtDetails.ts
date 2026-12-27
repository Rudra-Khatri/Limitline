import * as THREE from 'three';
import { getBarrierTextures } from './barrierTextures';
import { isPaintedApron } from './venueRunoff';
import { kerbStripeMap } from './circuitPaint';
import { getCircuitProfile } from './circuitProfiles';
import { buildingSite, buildingsOverlap, rectangleOutline, type BuildingSite } from './buildingSites';
import { circuitCatalog, corridorBlocker, districtMesh, modelRow } from './circuitAssets';
import { districts } from './districtAssets';
import type { TrackSpline } from './trackSpline';

// Reserve only the piers. The deck spans both rails and the complete runoff.
export function districtCrossing(track:TrackSpline, venue:string, buildings:BuildingSite[],
  heightAt:(x:number,z:number)=>number) {
  const asset = districts[venue]?.Crossing;
  if (!asset) return;
  const row = modelRow(asset,1,1);
  if (!row) return;
  const {width,depth} = circuitCatalog[asset];
  for (const sample of track.samples) {
    const {s,pos,right,tangent} = sample;
    if (s<track.pitLane.exitS+90 || s>track.pitLane.entryS-90 ||
        (venue==='buddh' && Math.abs(s-1150)<200) || (venue==='albert-park' && Math.abs(s-741)<100) ||
        [-24,0,24].some(d=>Math.abs(track.getSampleAtS(s+d).curvature)>0.001)) continue;
    const yaw = Math.atan2(-tangent.x,-tangent.z);
    const span = Math.max(-sample.leftBarrier,sample.rightBarrier)+6;
    const scale = 2*span/width;
    if (scale>2.3) continue;
    const footings = [-1,1].map(side=>{
      const x=pos.x+side*right.x*span*0.94, z=pos.z+side*right.z*span*0.94;
      return buildingSite('pier','Bridge support',rectangleOutline(5.6,depth+1),
        {x,z,lift:0,yaw:yaw*180/Math.PI});
    });
    if (footings.some(site=>corridorBlocker(track,site) || buildings.some(other=>buildingsOverlap(site,other)))) continue;
    const ground=footings.flatMap(site=>site.outline.map(p=>heightAt(p.x,p.z)));
    const top=Math.max(pos.y,...ground)+0.1;
    const h=top-Math.min(...ground)+0.5;
    if (h>3.5) continue;
    row.position.set(pos.x,top,pos.z);
    row.rotation.y=yaw;
    row.scale.x=scale;
    row.name='District crossing';
    row.userData.station=s;
    const geometry=new THREE.BoxGeometry(5/scale,h,depth);
    const concrete=new THREE.MeshStandardMaterial({color:0x888785});
    for(const side of [-1,1]) {
      const base=new THREE.Mesh(geometry,concrete);
      base.position.set(side*width*0.47,-h/2,0);
      row.add(base);
    }
    buildings.push(...footings);
    return row;
  }
}

// Preserve a painted shoulder beyond the raised blocks where there is
// paved space. Leave gravel traps and narrow verges alone.
export function kerbApronWidth(track: TrackSpline, sample: TrackSpline['samples'][number], side: number) {
  if (side < 0 ? sample.gravelLeft : sample.gravelRight) return track.kerbWidth + .05;
  return Math.min(3.15, track.apronWidth(sample, side));
}

// Deform the supplied 8 m sections along the driving spline so adjacent
// ends share the same longitudinal station, even around a hairpin.
// Applies each circuit's real-world kerb palette & banks heights accurately.
export function districtKerbs(track:TrackSpline,venue:string) {
  const source=districtMesh(venue,'Kerb8');
  const paint=districtMesh(venue,'Runoff8');
  if (!source || !paint) return;
  const profile=getCircuitProfile(venue);
  const stripes = kerbStripeMap(profile.kerbs.primary, profile.kerbs.secondary);
  const stripeUV: number[] = [];
  const geometry=source.geometry;
  const p=geometry.getAttribute('position');
  const width=geometry.boundingBox!.max.x*2;
  const positions:number[]=[], colors:number[]=[], indices:number[]=[];

  const {samples,totalLength}=track;
  const step=totalLength/samples.length;
  for(const side of [-1,1]) {
    for(let i=0;i<samples.length;i+=4) {
      const count=Math.min(4,samples.length-i);
      const active=samples.slice(i,i+count).some(s=>side<0?s.kerbLeft:s.kerbRight);
      if(!active) continue;
      const length=count*step;
      const start=i*step;
      const offset=positions.length/3;
      const frames = new Map<number,ReturnType<TrackSpline['getInterpolatedAtS']>>();
      for(let j=0;j<p.count;j++) {
        const x=p.getX(j);
        const sPos=start+length*(0.5+side*x/width);
        let frame=frames.get(x);
        if(!frame) {
          frame=track.getInterpolatedAtS(sPos);
          frames.set(x,frame);
        }
        const {pos,right,sample}=frame;
        const fraction=THREE.MathUtils.clamp((sPos % totalLength - sample.s)/step, 0, 1);
        const next=samples[(Math.round(sample.s/step)+1)%samples.length];
        const halfWidth=THREE.MathUtils.lerp(sample.halfWidth,next.halfWidth,fraction);
        const d=side*(halfWidth + (0.65 + p.getZ(j)) * (track.kerbWidth / 1.25));
        const bankY=Math.sin(sample.bankingRad)*d;
        positions.push(pos.x+right.x*d,pos.y+bankY+0.024+p.getY(j)*0.72,pos.z+right.z*d);
        stripeUV.push(sPos / 4, 0.5);
        const shade = 0.83 + 0.17 * Math.min(1, Math.max(0, p.getY(j) * 12));
        colors.push(shade, shade, shade);
      }
      for(let j=0;j<(geometry.index?.count??p.count);j++) indices.push(offset+(geometry.index?.getX(j)??j));
    }
  }
  return { positions, colors, indices, stripes, stripeUV, material: paint.material };
}

// Clip the coloured bands to the same smoothed verge used for the turf.
// Dedicated escape-zone graphics take precedence over the repeating band.
export function districtApron(track: TrackSpline, venue: string, edgeL: Float32Array, edgeR: Float32Array) {
  const apron: number[] = [], uv: number[] = [], faces: number[] = [];
  const { samples, totalLength } = track;
  const n = samples.length;
  for (const side of [-1, 1] as const) {
    const edges = side < 0 ? edgeL : edgeR;
    let previous = false;
    for (let row = 0; row <= n; row++) {
      const i = row % n;
      const f = samples[i];
      const active = side < 0 ? f.kerbLeft : f.kerbRight;
      const edge = Math.min(edges[i] - 0.06, kerbApronWidth(track, f, side));
      if (!active || edge < track.kerbWidth + .15 || isPaintedApron(venue, f.s, side)) {
        previous = false;
        continue;
      }
      const k = apron.length / 3;
      for (const d of [track.kerbWidth + .05, edge]) {
        const lateral = side * (f.halfWidth + d);
        const bank = side * (f.halfWidth + Math.min(2, edges[i]) * d / edges[i]) * Math.sin(f.bankingRad);
        apron.push(f.pos.x + f.right.x * lateral, f.pos.y + bank + 0.004, f.pos.z + f.right.z * lateral);
        uv.push(row * totalLength / n / 8, d === edge ? 1 : 0);
      }
      if (previous) faces.push(k - 2, k - 1, k, k, k - 1, k + 1);
      previous = true;
    }
  }
  // The two verges have opposite winding. Keep lighting consistent on both.
  for(let j=0;j<faces.length;j+=3) {
    const a=3*faces[j],b=3*faces[j+1],c=3*faces[j+2];
    if((apron[b+2]-apron[a+2])*(apron[c]-apron[a]) < (apron[b]-apron[a])*(apron[c+2]-apron[a+2]))
      [faces[j+1],faces[j+2]]=[faces[j+2],faces[j+1]];
  }
  return { apron, uv, faces };
}

// Follow the actual bend of the harbour tunnel and the grade of the 130R approach.
export function buildGradeStructures(track:TrackSpline, venue:string, terrainHeight?:(x:number,z:number)=>number) {
  const tunnel=venue==='district-04';
  if(!tunnel && venue!=='district-05') return;
  const group=new THREE.Group();
  group.name=tunnel?'Portier to the harbour':'Suzuka crossover';
  const hasCanvas=typeof document!=='undefined';
  const tex=hasCanvas?getBarrierTextures():undefined;
  const concrete=new THREE.MeshStandardMaterial({
    map:tex?.concreteMap??null,
    color:tunnel?0xb4aea4:0xa4a7a5,
    roughness:0.92,
    metalness:0.0,
  });
  const wallTile=new THREE.MeshStandardMaterial({color:0xd8d8d2,roughness:0.78,metalness:0.0});
  const skirting=new THREE.MeshStandardMaterial({color:0x32373d,roughness:0.86,metalness:0.0});
  const hazard=new THREE.MeshBasicMaterial({color:0xe5a922});
  const rail=new THREE.MeshStandardMaterial({color:0x3f474e,roughness:0.75,metalness:0.48});
  const lamp=new THREE.MeshBasicMaterial({color:0xfff0d4});
  const parts=new Map<THREE.Material,THREE.Matrix4[]>();
  const transform=new THREE.Object3D();
  const start=tunnel?1610:4632, end=tunnel?1880:4752;
  for(let s=start;s<end;s+=3) {
    const {pos,tangent,right,sample}=track.getInterpolatedAtS(s+1.5);
    const yaw=Math.atan2(-tangent.x,-tangent.z);
    const part=(x:number,y:number,w:number,h:number,d:number,material:THREE.Material)=>{
      transform.position.set(pos.x+right.x*x,pos.y+y,pos.z+right.z*x);
      transform.rotation.set(Math.asin(tangent.y),yaw,0,'YXZ');
      transform.scale.set(w,h,d);
      transform.updateMatrix();
      const bin=parts.get(material)??[];
      bin.push(transform.matrix.clone());
      parts.set(material,bin);
    };
    const left=tunnel?sample.leftBarrier-0.9:Math.min(sample.leftBarrier-0.4,-(sample.halfWidth+1.9));
    const edge=tunnel?sample.rightBarrier+0.9:Math.max(sample.rightBarrier+0.4,sample.halfWidth+1.9);
    const center=(left+edge)/2, width=edge-left+1;
    if(tunnel) {
      const groundR=terrainHeight?terrainHeight(pos.x+right.x*edge,pos.z+right.z*edge):pos.y-3;
      const groundL=terrainHeight?terrainHeight(pos.x+right.x*left,pos.z+right.z*left):pos.y-3;
      const wallBotR=Math.min(pos.y-1.6,groundR-2.2);
      const wallBotL=Math.min(pos.y-1.6,groundL-2.2);
      const wallTop=pos.y+7.2;
      const hR=Math.max(8.5,wallTop-wallBotR);
      const hL=Math.max(8.5,wallTop-wallBotL);
      part(center,7.5,width+0.6,1.4,3.5,concrete);
      part(left+1.0,6.65,2.2,0.9,3.5,concrete);
      part(edge-1.0,6.65,2.2,0.9,3.5,concrete);
      part(edge,wallBotR+hR*0.5-pos.y,0.95,hR,3.6,concrete);
      part(edge-0.5,2.15,0.08,1.9,3.3,wallTile);
      part(edge-0.48,0.65,0.12,1.1,3.3,skirting);
      if((s-start)%15===0) part(left,wallBotL+hL*0.5-pos.y,1.15,hL,1.4,concrete);
      part(left,6.3,1.15,1.5,3.6,concrete);
      part(left,0.42,0.9,0.92,3.4,skirting);
      if(s===start || s+3>=end) {
        part(center,8.45,width+1.4,1.25,1.1,concrete);
        part(center,6.88,width+0.2,0.28,0.55,hazard);
      }
      for(const side of [-1,1]) {
        part(side*3.8,6.72,0.62,0.18,3.15,rail);
        if((s-start)%6!==0) part(side*3.8,6.6,0.34,0.09,2.65,lamp);
      }
    } else {
      // Sleek realistic concrete overpass girder spanning the road cleanly (no giant mustard wedges!).
      part(center,-0.78,width+1.6,1.42,3.35,concrete);
      part(center,-1.52,width+0.4,0.18,3.35,skirting);
      for(const x of [left-0.6,edge+0.6]) part(x,0.38,0.42,1.05,3.35,concrete);
      for(const x of [left-0.6,edge+0.6]) part(x,1.02,0.18,0.24,3.35,rail);
      // Place clean twin concrete piers strictly outside the lower track (s=2322 at ~4692).
      if(Math.abs(s-4692)>24 && (s-start)%21===0) {
        const pierGround=terrainHeight?terrainHeight(pos.x+right.x*center,pos.z+right.z*center):pos.y-12;
        const pierH=Math.max(6,pos.y-1.4-Math.min(pos.y-6,pierGround-2.5));
        for(const pOff of [-width*0.32,width*0.32]) {
          part(center+pOff,-1.4-pierH*0.5,1.8,pierH,2.0,concrete);
        }
      }
    }
  }
  const box=new THREE.BoxGeometry();
  for(const [material,matrices] of parts) {
    const mesh=new THREE.InstancedMesh(box,material,matrices.length);
    matrices.forEach((matrix,i)=>mesh.setMatrixAt(i,matrix));
    mesh.receiveShadow=true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}
