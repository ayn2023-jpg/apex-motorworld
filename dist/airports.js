import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';
import { mergeGeometries } from './vendor/utils/BufferGeometryUtils.js';
import { clamp, mix, mod } from './data.js';
import { fleet } from './fleet.js';

const rgba=(color,intensity=1)=>new THREE.MeshStandardMaterial({color,roughness:.75,emissive:color,emissiveIntensity:intensity});
const xyz=(p,y=0)=>new THREE.Vector3(p[0],y,p[1]);
const easing=t=>t*t*(3-2*t);
let aircraft;
let contingencyAirframe;
function fallbackAirliner(){
  if(contingencyAirframe)return contingencyAirframe;
  const fuselage=new THREE.CapsuleGeometry(2.02,32,6,16).rotateX(Math.PI/2).translate(0,3.9,0);
  function surface(points,y){
    const outline=new THREE.Shape(points.map(([x,z])=>new THREE.Vector2(x,-z)));
    return new THREE.ExtrudeGeometry(outline,{depth:.38,bevelEnabled:false}).rotateX(-Math.PI/2).translate(0,y,0);
  }
  const parts=[fuselage,
    surface([[-16,-8],[-4,4],[4,4],[16,-8],[4,-6],[-4,-6]],3.2),
    surface([[-6,-15],[0,-9],[6,-15]],4.6),
    new THREE.BoxGeometry(.33,4.8,5.5).rotateX(-.26).translate(0,6.8,-13.4)];
  const triangles=parts.map(part=>part.index?part.toNonIndexed():part);
  const geometry=mergeGeometries(triangles);
  for(const part of new Set([...parts,...triangles]))part.dispose();
  const material=new THREE.MeshStandardMaterial({color:0xe8ebea,roughness:.45,metalness:.08});
  return contingencyAirframe={geometry,material,profile:fleet[1]};
}
async function loadAircraft() {
  aircraft??=new GLTFLoader().loadAsync(new URL('./assets/aircraft/airliner.glb',import.meta.url).href).then(({scene})=>{
    // The aircraft uses one opaque finish with different paint colors on its parts.
    // Share one mesh across every airframe while keeping the original vertex positions and colors.
    scene.updateMatrixWorld(true);
    const parts=[];
    scene.traverse(mesh=>{
      if(!mesh.isMesh)return;
      const from=mesh.geometry,geometry=new THREE.BufferGeometry(),color=mesh.material.color;
      geometry.setAttribute('position',from.attributes.position.clone());
      geometry.setAttribute('normal',from.attributes.normal.clone());
      geometry.setIndex(from.index.clone());
      if(mesh.matrixWorld.determinant()<0){
        const index=geometry.index.array;
        for(let i=0;i<index.length;i+=3){
          const first=index[i];index[i]=index[i+1];index[i+1]=first;
        }
      }
      const colors=new Float32Array(from.attributes.position.count*3);
      for(let i=0;i<colors.length;i+=3)color.toArray(colors,i);
      geometry.setAttribute('color',new THREE.BufferAttribute(colors,3));
      geometry.applyMatrix4(mesh.matrixWorld);
      parts.push(geometry);
    });
    const geometry=mergeGeometries(parts);
    for(const part of parts)part.dispose();
    geometry.computeBoundingSphere();
    return {geometry,material:new THREE.MeshStandardMaterial({vertexColors:true,metalness:.2,roughness:.8,side:THREE.DoubleSide})};
  }).catch(error=>{
    aircraft=null;throw error;
  });
  return aircraft;
}

async function loadFleetModel(profile) {
  if(profile.id==='classic')return loadAircraft();
  const base=new URL('./assets/aircraft/',import.meta.url);
  if(profile.id==='a320'){
    const {scene}=await new GLTFLoader().loadAsync(new URL('a320.glb',base).href);
    scene.updateMatrixWorld(true);
    let model;
    scene.traverse(o=>{if(o.isMesh)model=o;});
    if(!model)throw new Error('Missing A320 airframe');
    const geometry=model.geometry.clone().applyMatrix4(model.matrixWorld).rotateY(-Math.PI/2);
    geometry.computeBoundingBox();
    const {min,max}=geometry.boundingBox;
    geometry.translate(-(max.x+min.x)/2,-min.y,-(max.z+min.z)/2);
    const scale=profile.length/(max.z-min.z);
    geometry.scale(scale,scale,scale);
    const p=geometry.attributes.position,indices=geometry.index.array,body=[];
    for(let i=0;i<indices.length;i+=3){
      const a=indices[i],b=indices[i+1],c=indices[i+2];
      const low=Math.max(p.getY(a),p.getY(b),p.getY(c))<1.45;
      if(!low||Math.abs((p.getX(a)+p.getX(b)+p.getX(c))/3)>5.9)body.push(a,b,c);
    }
    geometry.setIndex(body);geometry.computeBoundingSphere();
    const material=model.material.clone();
    Object.assign(material,{side:THREE.DoubleSide,transparent:false,opacity:1,alphaTest:0,depthWrite:true,roughness:.36});
    return {geometry,material,profile};
  }
  const response=await fetch(new URL(profile.id+'.fleet.gz',base));
  if(!response.ok)throw new Error('Aircraft download failed');
  let bytes=await response.arrayBuffer();
  const magic=new Uint8Array(bytes,0,2);
  if(magic[0]===31&&magic[1]===139){
    bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  const header=new DataView(bytes),count=header.getUint32(0,true),length=header.getUint32(4,true),scale=header.getFloat32(8,true);
  if(bytes.byteLength!==12+count*9+length*2||count>65000||!Number.isFinite(scale))throw new Error('Incomplete airframe mesh');
  const source=new Int16Array(bytes,12,count*3),colors=new Uint8Array(bytes,12+count*6,count*3);
  const indexStart=12+count*9,indices=new Uint16Array(length);
  for(let i=0;i<length;i++)indices[i]=header.getUint16(indexStart+i*2,true);
  const vertices=new Float32Array(source.length),paints=new Float32Array(colors.length);
  for(let i=0;i<source.length;i++){
    vertices[i]=source[i]*scale;
    const channel=colors[i]/255;
    paints[i]=channel<.04045?channel/12.92:((channel+.055)/1.055)**2.4;
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(vertices,3));
  geometry.setAttribute('color',new THREE.BufferAttribute(paints,3));
  geometry.setIndex(new THREE.BufferAttribute(indices,1));
  geometry.computeVertexNormals();geometry.computeBoundingSphere();
  const material=new THREE.MeshStandardMaterial({vertexColors:true,color:0xffffff,side:THREE.DoubleSide,roughness:.52,metalness:.12});
  return {geometry,material,profile};
}

function makeFlaps(geometry,length) {
  geometry.computeBoundingBox();
  const {min,max}=geometry.boundingBox,span=(max.x-min.x)*.5,p=geometry.attributes.position;
  const material=new THREE.MeshStandardMaterial({color:0xadb9c2,metalness:.24,roughness:.51,side:THREE.DoubleSide});
  const flaps=[];
  const hinges=[.30,.64].map(portion=>{
      const x=span*portion,band=[];
      for(let i=0;i<p.count;i++)if(Math.abs(Math.abs(p.getX(i))-x)<span*.058&&p.getZ(i)>-length*.25&&p.getZ(i)<length*.07)band.push(i);
      band.sort((a,b)=>p.getZ(a)-p.getZ(b));
      const trailing=band.slice(Math.floor(band.length*.12),Math.max(1,Math.ceil(band.length*.30)));
      const y=trailing.length?trailing.reduce((total,i)=>total+p.getY(i),0)/trailing.length:length*.055;
      const z=trailing.length?trailing.reduce((total,i)=>total+p.getZ(i),0)/trailing.length:-length*(.04+portion*.13);
      return new THREE.Vector3(x,y,z+length*.012);
  });
  for(const side of [-1,1]){
    const points=hinges.map(point=>new THREE.Vector3(point.x*side,point.y,point.z));
    const [a,b]=points,d=b.clone().sub(a),pivot=new THREE.Group();
    pivot.position.copy(a);pivot.axis=d.clone().normalize().multiplyScalar(side);
    const chord=length*.044,coords=[0,0,0,d.x,d.y,d.z,d.x,d.y-.09,d.z-chord*.62,0,0,0,d.x,d.y-.09,d.z-chord*.62,0,-.12,-chord];
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));geo.computeVertexNormals();
    pivot.add(new THREE.Mesh(geo,material));flaps.push(pivot);
  }
  return flaps;
}

function stamp(ctx,label) {
  ctx.clearRect(0,0,256,128);ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillStyle='#ececea';ctx.font='900 95px sans-serif';ctx.fillText(label,128,68);
}

function airfieldMeshes(airport,data) {
  const group=new THREE.Group();
  const paint=rgba(0xfffcf1,.38);
  paint.side=THREE.DoubleSide;paint.depthWrite=false;
  paint.polygonOffset=true;paint.polygonOffsetFactor=-4;paint.polygonOffsetUnits=-8;
  const blue=rgba(0x395bb9,.66),white=rgba(0xf0efe0,.9),green=rgba(0x35b17b,.42);
  const asphalt=new THREE.MeshStandardMaterial({color:0x464748,roughness:.86,metalness:.09,polygonOffset:true,polygonOffsetFactor:-2});
  group.userData.asphalt=asphalt;
  const strips=[],rubber=[],lampPoints={white:[],green:[],blue:[]};
  const tireMarks=new THREE.MeshStandardMaterial({color:0x282a2b,roughness:.95,transparent:true,opacity:.34,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-2});
  const at=(x,z,bias=.20)=>[x,data.getHeight(x,z)+bias,z];
  function linePoint(a,dx,dz,n,side) {
    return [a[0]+dx*n+dz*side,a[1]+dz*n-dx*side];
  }
  function rectangle(a,dx,dz,start,len,side,width,target,bias) {
    const [p,q,r,s]=[[start,side-width*.5],[start+len,side-width*.5],[start+len,side+width*.5],[start,side+width*.5]]
      .map(([u,v])=>at(...linePoint(a,dx,dz,u,v),bias));
    target.push(...p,...q,...r,...p,...r,...s);
  }
  function batch(coords,material) {
    if(!coords.length)return;
    const [ox,oz]=data.tileSource?airport.terminal:[0,0];
    if(data.tileSource)for(let i=0;i<coords.length;i+=3){coords[i]-=ox;coords[i+2]-=oz;}
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));geo.computeVertexNormals();
    const mesh=new THREE.Mesh(geo,material);
    mesh.position.set(ox,0,oz);
    mesh.receiveShadow=true;
    if(material!==asphalt)mesh.renderOrder=4;
    group.add(mesh);
  }
  for(const spec of airport.runways){
    const {a,b,width}=spec,len=Math.hypot(b[0]-a[0],b[1]-a[1]),dx=(b[0]-a[0])/len,dz=(b[1]-a[1])/len;
    const road=[];
    for(let t=0;t<len;t+=10)rectangle(a,dx,dz,t,Math.min(len-t,10),0,width,road,.052);
    batch(road,asphalt);
    for(let t=116;t<len-146;t+=64)rectangle(a,dx,dz,t,31,0,.95,strips);
    for(const s of [-1,1]){
      for(let t=0;t<len;t+=12)rectangle(a,dx,dz,t,Math.min(len-t,12),s*(width*.48),.36,strips);
      for(let t=15;t<len;t+=49)lampPoints.white.push(linePoint(a,dx,dz,t,s*(width*.5+1.75)));
      for(const [i,start] of [15,len-55].entries()){
        for(let j=2;j<8;j++)rectangle(a,dx,dz,start,39,s*width*j*.049,width*.020,strips);
        const c=at(...linePoint(a,dx,dz,i===0?91:len-103,0),.102);
        if(s===1){
          const image=document.createElement('canvas');image.width=256;image.height=128;
          stamp(image.getContext('2d'),spec.name.split('/')[i]);
          const texture=new THREE.CanvasTexture(image);texture.colorSpace=THREE.SRGBColorSpace;
          const mat=new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-6});
          const marking=new THREE.Mesh(new THREE.PlaneGeometry(13.4,17).rotateX(-Math.PI/2),mat);
          marking.position.fromArray(c);marking.rotation.y=Math.atan2(dx,dz)+(i===0?0:Math.PI);group.add(marking);
        }
      }
      for(const start of [220,len-275]){
        rectangle(a,dx,dz,start,47,s*width*.175,width*.082,strips,.21);
        for(let offset=0;offset<135;offset+=13){
          const mark=start+offset-25;
          rectangle(a,dx,dz,mark,10+Math.sin(mark)*2,s*(4.2+Math.sin(mark*2)*.7),1.05,rubber,.119);
        }
      }
    }
    for(const n of [9,len-9])for(let s=-.45;s<.46;s+=.09)lampPoints.green.push(linePoint(a,dx,dz,n,s*width));
    for(const [start,dir] of [[0,-1],[len,1]]){
      for(let n=30;n<=270;n+=30){
        const p=linePoint(a,dx,dz,start+n*dir,0);
        if(data.getCell(...p,true))lampPoints.white.push(p);
      }
      for(let side=-14;side<=14;side+=7){
        const p=linePoint(a,dx,dz,start+120*dir,side);
        if(data.getCell(...p,true))lampPoints.white.push(p);
      }
    }
  }
  for(const taxi of [airport.taxiOut,airport.taxiIn]){
    const yellow=[],mark=rgba(0xffce26,.34);mark.side=THREE.DoubleSide;
    mark.polygonOffset=true;mark.polygonOffsetFactor=-5;mark.polygonOffsetUnits=-8;
    for(let i=1;i<taxi.length;i++){
      const a=taxi[i-1],b= taxi[i],len=Math.hypot(a[0]-b[0],a[1]-b[1]);
      if(len<.15)continue;
      const dx=(b[0]-a[0])/len,dz=(b[1]-a[1])/len;
      rectangle(a,dx,dz,0,len,0,.52,yellow,.19);
      if(i%4===0)for(const side of [-1,1])lampPoints.blue.push(linePoint(a,dx,dz,0,side*12.9));
    }
    batch(yellow,mark);
  }
  batch(strips,paint);
  batch(rubber,tireMarks);
  const pose=new THREE.Object3D();
  for(const [color,points] of Object.entries(lampPoints)){
    const mesh=new THREE.InstancedMesh(new THREE.CylinderGeometry(.12,.18,.20,5),{white,blue,green}[color],points.length);
    for(const [i,p] of points.entries()){
      pose.position.fromArray(at(...p,.17));pose.updateMatrix();mesh.setMatrixAt(i,pose.matrix);
    }
    group.add(mesh);
  }
  return group;
}

function runwayGear(widebody=true) {
  const gear=new THREE.Group(),pose=new THREE.Object3D();
  const alloy=new THREE.MeshStandardMaterial({color:0x757a81,metalness:.72,roughness:.43});
  const tire=new THREE.MeshStandardMaterial({color:0x242628,roughness:.79});
  const housing=new THREE.MeshStandardMaterial({color:0x54565a,roughness:.57});
  const stems=[],bogies=[],tires=[],rims=[];
  const stations=[[0,22,false],[-4.3,-5.7,true],[4.3,-5.7,true]];
  if(widebody)stations.push([-1.74,-10.1,true],[1.74,-10.1,true]);
  for(const [x,z,main] of stations){
    const radius=main?.67:.52,width=main?.42:.35;
    stems.push([x,1.86,z,.20,2.2,.20]);
    bogies.push([x,radius+.14,z,main?1.09:.94,.35,main?2.65:.57]);
    for(const along of main&&widebody?[-.89,.89]:[0])for(const offset of [-.42,.42]){
      tires.push([x+offset,radius,z+along,width,radius,radius]);
      rims.push([x+offset,radius,z+along,width+.04,radius*.53,radius*.53]);
    }
  }
  function batch(spec,geo,material) {
    const mesh=new THREE.InstancedMesh(geo,material,spec.length);
    for(const [i,[x,y,z,w,h,d]] of spec.entries()){
      pose.position.set(x,y,z);pose.scale.set(w,h,d);pose.updateMatrix();mesh.setMatrixAt(i,pose.matrix);
    }
    mesh.computeBoundingSphere();gear.add(mesh);
  }
  batch(stems,new THREE.CylinderGeometry(.76,1,1,10),alloy);
  batch(bogies,new THREE.BoxGeometry(1,1,1),housing);
  batch(tires,new THREE.CylinderGeometry(1,1,1,18).rotateZ(Math.PI/2),tire);
  batch(rims,new THREE.CylinderGeometry(1,1,1,14).rotateZ(Math.PI/2),alloy);
  return gear;
}

function makePlane(asset) {
  const model=new THREE.Mesh(asset.geometry,asset.material);
  const root=new THREE.Group(),skin=[model];
  model.receiveShadow=true;
  const scale=(asset.profile?.length??70)/70;
  model.position.y=asset.profile?0:1.86;
  const gear=runwayGear(!asset.profile||asset.profile.length>60);
  gear.scale.setScalar(scale);
  root.add(model,gear);
  const lampGeom=new THREE.SphereGeometry(.42,10,8);
  const lightLeft=new THREE.Mesh(lampGeom,rgba(0xc72019,2));
  const lightRight=new THREE.Mesh(lampGeom,rgba(0x22a058,2));
  const strobe=new THREE.Mesh(lampGeom,rgba(0xf3ede0,3));
  const beacon=new THREE.Mesh(lampGeom,rgba(0xaa261e,3));
  lightLeft.position.set(32.6,4.86,-4.6).multiplyScalar(scale);lightRight.position.set(-32.6,4.86,-4.6).multiplyScalar(scale);
  strobe.position.set(0,6.96,-34.5).multiplyScalar(scale);beacon.position.set(0,12.66,4).multiplyScalar(scale);
  root.add(lightLeft,lightRight,strobe,beacon);
  return {root,strobe,beacon,gear,skin,scale,shadow:false};
}

function flightPlan(airport,data) {
  const runway=airport.runways.find(r=>r.name===airport.active)??airport.runways[0];
  const taxiA=airport.taxiOut.map(p=>xyz(p,data.getHeight(...p)+.16));
  const taxiB=airport.taxiIn.map(p=>xyz(p,data.getHeight(...p)+.16));
  const start=xyz(runway.a,data.getHeight(...runway.a)+.15);
  const end=xyz(runway.b,data.getHeight(...runway.b)+.15);
  const forward=end.clone().sub(start);forward.y=0;
  const length=forward.length();forward.normalize();
  const side=new THREE.Vector3(-forward.z,0,forward.x);
  const threshold=start.clone().addScaledVector(forward,74);
  const touchdown=start.clone().addScaledVector(forward,360);
  const lift=start.clone().addScaledVector(forward,Math.min(length*.67,1785));
  const rollout=end.clone().addScaledVector(forward,-135);
  taxiA[taxiA.length-1]=threshold;
  taxiB[0]=rollout;
  const yaw=Math.atan2(forward.x,forward.z);
  function near(p){
    p.y=data.getHeight(p.x,p.z)+.17;
    return p;
  }
  function offset(p,d,s,height){
    return p.clone().addScaledVector(forward,d).addScaledVector(side,s).setY(height);
  }
  function curve(points){return new THREE.CatmullRomCurve3(points,false,'centripetal');}
  const stand=near(xyz(airport.gate));
  const pushback=near(stand.clone().addScaledVector(side,-32));
  if(taxiA[0].distanceTo(pushback)>3)taxiA.unshift(pushback);
  taxiA.unshift(stand);
  if(taxiB.at(-1).distanceTo(pushback)>3)taxiB.push(pushback);
  taxiB.push(stand);
  const taxiOut=curve(taxiA),taxiIn=curve(taxiB);
  const climb=curve([lift.clone(),offset(lift,460,0,lift.y+25),offset(lift,1650,60,lift.y+176),
    offset(lift,3340,440,lift.y+444),offset(lift,5050,1770,lift.y+740),offset(lift,6700,4060,lift.y+1000),
    offset(lift,8090,6750,lift.y+1300),offset(lift,8220,10100,lift.y+1610)]);
  const approach=curve([offset(start,-8300,-7600,1020),offset(start,-7200,-4200,710),offset(start,-6020,-1310,430),
    offset(start,-4550,-185,250),offset(start,-2670,-8,152),offset(start,-1140,0,69),
    offset(start,-228,0,22),offset(start,245,0,touchdown.y+4.8),touchdown]);
  const align=new THREE.Vector3(),ahead=new THREE.Vector3(),behind=new THREE.Vector3();
  const planTime={taxiOut:clamp(taxiOut.getLength()/12,24,145),takeoff:clamp(threshold.distanceTo(lift)*2/75,28,53),
    climb:climb.getLength()/135,approach:approach.getLength()/88,rollout:clamp(touchdown.distanceTo(rollout)/37,25,62),
    taxiIn:clamp(taxiIn.getLength()/10,36,160)};
  const departure=planTime.taxiOut+planTime.takeoff+planTime.climb;
  const arrival=planTime.approach+planTime.rollout+planTime.taxiIn;
  function run(pose,from,to,t,bank,pitch=0) {
    pose.root.position.copy(near(from.clone().lerp(to,t)));
    pose.root.rotation.set(-pitch,yaw,bank,'YXZ');
  }
  function follow(pose,path,u,airborne,turn=0) {
    const t=clamp(u,0,1);
    path.getPointAt(t,pose.root.position);
    path.getPointAt(Math.max(0,t-.006),behind);path.getPointAt(Math.min(1,t+.006),ahead);
    align.subVectors(ahead,behind);
    const heading=Math.atan2(align.x,align.z);
    const pitch=airborne?Math.atan2(align.y,Math.hypot(align.x,align.z)):0;
    if(!airborne)near(pose.root.position);
    pose.root.rotation.set(-pitch,heading,turn,'YXZ');
  }
  function depart(pose,t) {
    if(t<planTime.taxiOut){follow(pose,taxiOut,t/planTime.taxiOut,false);return;}
    t-=planTime.taxiOut;
    if(t<planTime.takeoff){
      const u=t/planTime.takeoff;
      run(pose,threshold,lift,u*u,0,.10*easing(clamp((u-.84)/.16,0,1)));
      return;
    }
    t-=planTime.takeoff;
    const u=t/planTime.climb;
    follow(pose,climb,u,true,-.21*Math.sin(Math.PI*clamp(u,0,1)));
  }
  function arrive(pose,t) {
    if(t<planTime.approach){const u=t/planTime.approach;follow(pose,approach,u,true,.11*Math.sin(Math.PI*clamp(u*1.39,0,1)));return;}
    t-=planTime.approach;
    if(t<planTime.rollout){
      const u=t/planTime.rollout;run(pose,touchdown,rollout,2*u-u*u,0,.065*Math.max(0,1-u*3));
      return;
    }
    t-=planTime.rollout;
    follow(pose,taxiIn,t/planTime.taxiIn,false);
  }
  return {departure,arrival,depart,arrive,heading:yaw,side,forward,length,taxiOut:planTime.taxiOut,
    takeoff:planTime.takeoff,approach:planTime.approach,rollout:planTime.rollout,stand};
}

function terminalStands(field,data,config,plan,course){
  const isJfk=config.code==='KJFK';
  const terminal=isJfk?'JFK · TERMINAL 4':'LAGUARDIA · TERMINAL B';
  const labels=isJfk?['B23','B25','B27','B29','B31']:['11','12','14','15','16'];
  const stands=[-44,0,43,83,125].map((x,i)=>({x,z:i===1?0:-13,label:labels[i]}));
  const origin=plan.stand.clone();
  origin.y=data.getHeight(origin.x,origin.z);
  const concourse=new THREE.Group();
  concourse.name=terminal+' boarding gates';
  concourse.position.copy(origin);concourse.rotation.y=plan.heading;field.add(concourse);
  const body=new THREE.MeshStandardMaterial({color:isJfk?0xc8bdb0:0xafb9c1,roughness:.65,metalness:.16});
  const metal=new THREE.MeshStandardMaterial({color:0x687780,roughness:.50,metalness:.36});
  const glazing=new THREE.MeshStandardMaterial({color:0x3c5b6a,roughness:.28,metalness:.31,
    emissive:0xb89352,emissiveIntensity:.03});
  const yellow=rgba(0xf5c331,.12);
  const white=rgba(0xe6e2d4,.045);
  const seam=new THREE.MeshStandardMaterial({color:0x6a6b65,roughness:.94});
  field.userData.gateLighting=glazing;
  const batches=new Map();
  const point=(x,z)=>new THREE.Vector3(x,0,z).applyAxisAngle(THREE.Object3D.DEFAULT_UP,plan.heading).add(origin);
  function altitude(x,z){const p=point(x,z);return data.getHeight(p.x,p.z)-origin.y;}
  function box(material,x,y,z,width,height,depth,yaw=0){
    if(!batches.has(material))batches.set(material,[]);
    batches.get(material).push([x,y,z,width,height,depth,yaw]);
  }
  const xCenter=43,zBack=-63,wallDepth=13,wallHeight=isJfk?12:10,front=zBack+wallDepth*.5;
  const foundation=Math.min(altitude(-43,zBack),altitude(42,zBack),altitude(128,zBack))-.26;
  box(body,xCenter,foundation+wallHeight*.5,zBack,178,wallHeight,wallDepth);
  box(metal,xCenter,foundation+wallHeight,zBack,180,.62,wallDepth+2.2);
  box(body,xCenter,foundation+7.37,front+.44,178,.46,.88);
  box(metal,xCenter,foundation+.64,front+.18,177,1.0,.52);
  for(let x=-42;x<132;x+=3.15){
    box(glazing,x,foundation+4.54,front+.13,2.92,4.42,.26);
    if(isJfk)box(glazing,x,foundation+9.24,front+.13,2.88,1.86,.26);
    box(glazing,x,foundation+4.32,zBack-wallDepth*.5-.08,2.92,3.65,.16);
  }
  const solid=point(xCenter,zBack);
  course.addSolid({x:solid.x,z:solid.z,width:178,depth:wallDepth,yaw:plan.heading});

  const deck=[];
  for(let z=-56;z<36;z+=4)for(let x=-78;x<156;x+=4){
    const corners=[[x,z],[x,z+4],[x+4,z+4],[x+4,z]];
    if(!corners.every(([a,b])=>{const p=point(a,b);return data.getCell(p.x,p.z,true)===9;}))continue;
    for(const i of [0,1,2,0,2,3]){
      const [a,b]=corners[i];deck.push(a,altitude(a,b)+.046,b);
    }
  }
  if(deck.length){
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(deck,3));
    geometry.computeVertexNormals();
    const concrete=new THREE.MeshStandardMaterial({color:0x9ca19f,roughness:.87,polygonOffset:true,polygonOffsetFactor:-1});
    const slab=new THREE.Mesh(geometry,concrete);slab.receiveShadow=true;concourse.add(slab);
  }
  for(let z=-48;z<=24;z+=12)for(let x=-62;x<=147;x+=12){
    const p=point(x,z);
    if(data.getCell(p.x,p.z,true)!==9)continue;
    const y=altitude(x,z)+.073;
    box(seam,x,y,z,7.8,.022,.034);
    box(seam,x+4,y,z-4,.034,.022,7.8);
  }

  // Each sign has its own atlas slot so both airports use one sign material.
  const canvas=document.createElement('canvas');canvas.width=2048;canvas.height=256;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#162834';ctx.fillRect(0,0,2048,256);
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#f5f4e8';
  ctx.font='bold 65px Arial, sans-serif';ctx.fillText(terminal,1024,55,1958);
  ctx.font='bold 75px Arial, sans-serif';
  for(const [i,stand] of stands.entries()){
    const center=2048*(i+.5)/stands.length;
    ctx.fillStyle='#e3b83e';ctx.fillRect(center-142,133,284,107);
    ctx.fillStyle='#141c22';ctx.fillText(stand.label,center,189);
  }
  const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=8;
  const placard=new THREE.MeshBasicMaterial({map});
  const signs=[];
  function sign(width,height,x,y,z,u0,v0,u1,v1,yaw=0){
    const geometry=new THREE.PlaneGeometry(width,height);
    const uv=geometry.attributes.uv;
    for(let i=0;i<uv.count;i++)uv.setXY(i,mix(u0,u1,uv.getX(i)),mix(v0,v1,uv.getY(i)));
    geometry.rotateY(yaw).translate(x,y,z);signs.push(geometry);
  }
  sign(39,2.14,xCenter,foundation+wallHeight-1.36,zBack-wallDepth*.5-.11,.01,.575,.99,.99,Math.PI);
  for(const [i,{x,z}] of stands.entries()){
    const head=altitude(x,z);
    const cabinZ=z-16,linkZ=(front+cabinZ)*.5,span=cabinZ-front;
    const aisle=foundation+4.58;
    box(body,x-4.7,aisle,linkZ,3.5,2.85,span);
    box(metal,x-4.7,aisle-1.46,linkZ,3.78,.46,span+.4);
    for(let p=front+1.5;p<cabinZ-1;p+=2.8){
      for(const side of [-1,1])box(glazing,x-4.7+side*1.77,aisle+.05,p,.15,1.38,2.57);
    }
    box(metal,x-3.4,aisle,cabinZ,4.76,3.13,4.48);
    box(glazing,x-3.4,aisle+.17,cabinZ+2.25,4.20,1.52,.16);
    const pedestal=altitude(x-4.7,linkZ);
    box(metal,x-4.7,(aisle+pedestal-1.1)*.5,linkZ,.52,aisle-pedestal-1.10,.65);
    box(metal,x-4.7,pedestal+.25,linkZ,1.15,.50,2.6);
    const tile=(i+.5)/stands.length;
    sign(3.8,1.5,x-3.4,aisle+2.34,cabinZ+2.25,tile-.071,.055,tile+.071,.488);
    for(let dz=-10;dz<20;dz+=4){
      box(yellow,x,altitude(x,z+dz)+.090,z+dz,.22,.03,4.02);
    }
    box(yellow,x,head+.095,z-9.8,6.9,.03,.26);
    for(const side of [-1,1])box(white,x+side*9,head+.09,z-13,.18,.029,6.8);
  }
  if(signs.length){
    const combined=mergeGeometries(signs);
    for(const geometry of signs)geometry.dispose();
    concourse.add(new THREE.Mesh(combined,placard));
  }
  const cube=new THREE.BoxGeometry(1,1,1),pose=new THREE.Object3D();
  for(const [material,items] of batches){
    const batch=new THREE.InstancedMesh(cube,material,items.length);
    for(const [i,[x,y,z,w,h,d,yaw]] of items.entries()){
      pose.position.set(x,y,z);pose.rotation.y=yaw;pose.scale.set(w,h,d);pose.updateMatrix();
      batch.setMatrixAt(i,pose.matrix);
    }
    batch.receiveShadow=true;batch.computeBoundingSphere();concourse.add(batch);
  }
  return {parked:[stands[0],stands.at(-1)],point};
}

export async function makeAirports(scene,course,night) {
  const data=course.data;
  const configs=data.meta.airports??[];
  const asset=configs.length?await loadAircraft().catch(fallbackAirliner):null;
  const scheduledAssets=asset?[asset,...await Promise.all(fleet.slice(1,6).map(profile=>loadFleetModel(profile).catch(()=>asset)))]:[];
  const pilots=new Map();
  let aviator,disposed=false,responseLoading,responders=[],responseStarted=null;
  const responseProfile=fleet.find(p=>p.id==='a380-x');
  function loadResponse(){
    responseLoading??=Promise.resolve(scheduledAssets[5]??loadFleetModel({...responseProfile,id:responseProfile.modelId})).then(airframe=>{
      if(disposed)return;
      responders=Array.from({length:2},()=>{
        const craft=makePlane(airframe);
        craft.root.name='Six-star A380 response aircraft';
        craft.gear.visible=false;craft.root.visible=false;scene.add(craft.root);
        return {craft,target:new THREE.Vector3(),course:0,pass:-1,struck:false};
      });
    }).catch(()=>{});
  }
  function updateResponse(target,time,active){
    if(!active||!target){
      for(const {craft} of responders)craft.root.visible=false;
      responseStarted=null;
      return null;
    }
    if(!responders.length){loadResponse();return null;}
    if(responseStarted===null){responseStarted=time;for(const response of responders)response.pass=-1;}
    let warning=null;
    for(const [i,jet] of responders.entries()){
      const elapsed=time-responseStarted+i*16;
      const cycle=Math.floor(elapsed/34),phase=elapsed%34;
      const {craft}=jet;
      if(cycle!==jet.pass){
        jet.pass=cycle;jet.struck=false;
        jet.course=(target.yaw??0)+Math.PI*.69+i*Math.PI*.92+cycle*.35;
      }
      const fx=Math.sin(jet.course),fz=Math.cos(jet.course);
      const ground=data.getHeight(target.x,target.z);
      if(phase<16||jet.newPass!==cycle){
        jet.newPass=cycle;
        const lead=Math.min(80,Math.max(-25,target.v*2.2));
        jet.target.set(target.x+Math.sin(target.yaw)*lead,target.aircraft?Math.min(target.y,Math.max(ground+60,6200)):ground,
          target.z+Math.cos(target.yaw)*lead);
      }
      const run=(phase-21)*157;
      const x=jet.target.x+fx*run,z=jet.target.z+fz*run;
      const bottom=target.aircraft?0:17.5;
      const altitude=jet.target.y+bottom+Math.min(470,(phase-21)**2*10.1);
      craft.root.visible=true;craft.root.position.set(x,altitude,z);
      const rise=Math.abs(phase-21)<6.8?20.2*(phase-21):0;
      craft.root.rotation.set(-Math.atan2(rise,157),jet.course,.07*Math.sin(phase*.61),'YXZ');
      craft.strobe.visible=phase%1.17<.10;
      if(phase>=16&&phase<21)warning={countdown:Math.ceil(21-phase)};
      if(!jet.struck&&phase>=20.7&&phase<=21.4){
        const across=Math.abs((target.x-x)*fz-(target.z-z)*fx),along=Math.abs((target.x-x)*fx+(target.z-z)*fz);
        const y=target.aircraft?target.y:ground;
        if(across<30&&along<36&&Math.abs(y-altitude)<33){
          jet.struck=true;return {hit:true,x:fx,z:fz};
        }
      }
    }
    return warning;
  }
  async function selectPilot(profile){
    let plane=pilots.get(profile.id);
    if(!plane){
      const chosen=profile.id==='classic'?(asset??await loadAircraft()):await loadFleetModel(profile.modelId?{...profile,id:profile.modelId}:profile);
      if(disposed){
        if(chosen!==asset){chosen.geometry.dispose();chosen.material.map?.dispose();chosen.material.dispose();}
        return;
      }
      plane=makePlane(chosen);
      const [model]=plane.skin;
      plane.flaps=makeFlaps(chosen.geometry,profile.length);
      model.add(...plane.flaps);
      plane.root.visible=false;
      scene.add(plane.root);
      pilots.set(profile.id,plane);
    }
    if(aviator)aviator.root.visible=false;
    aviator=plane;
  }
  const airports=configs.map((config,i)=>{
    const field=airfieldMeshes(config,data),plan=flightPlan(config,data);
    const {parked:berths,point}=terminalStands(field,data,config,plan,course);
    field.name=config.name;scene.add(field);
    const parked=[];
    for(const [berth,stand] of berths.entries()){
      const plane=makePlane(scheduledAssets[1+(berth+i)%3]);
      plane.root.position.copy(point(stand.x,stand.z));
      const p=plane.root.position;p.y=data.getHeight(p.x,p.z)+.14;
      plane.root.rotation.y=plan.heading+Math.PI;
      plane.root.name='At gate '+stand.label;
      scene.add(plane.root);parked.push(plane);
      course.addSolid({x:p.x,z:p.z,width:6.2,depth:41,yaw:plane.root.rotation.y});
    }
    const scheduled=scheduledAssets[3+i];
    const departing=makePlane(scheduled),arriving=makePlane(scheduled),overflight=makePlane(scheduledAssets[5]);
    scene.add(departing.root,arriving.root,overflight.root);
    const offset=i*74,last=plan.departure+48,cycle=last+plan.arrival+31;
    const known=data.meta.spawns??[];
    const origin=known.find(place=>place.name==='Midtown');
    const area=known.find(place=>place.name==='Brooklyn Heights');
    const c=xyz(config.terminal);
    const city=origin?new THREE.Vector3(origin.x,0,origin.z):c.clone().add(new THREE.Vector3(-7800,0,-2400));
    const brooklyn=area?new THREE.Vector3(area.x,0,area.z):city.clone().add(new THREE.Vector3(1350,0,4600));
    const south=brooklyn.clone().add(new THREE.Vector3(i?2700:-2800,0,5400)).setY(i?1190:1065);
    const overTown=city.clone().add(new THREE.Vector3(i?680:-170,0,170)).setY(i?1295:1140);
    const north=city.clone().add(new THREE.Vector3(i?-2010:1250,0,-8100)).setY(i?1450:1260);
    const path=new THREE.CatmullRomCurve3(i?[north,overTown,brooklyn.setY(1245),south]:[south,brooklyn.setY(1090),overTown,north]);
    const overDuration=path.getLength()/128;
    return {config,field,parked,plan,departing,arriving,overflight,offset,last,cycle,path,overDuration,mode:'',hold:0,lastTick:0};
  });
  const heading=new THREE.Vector3();
  function update(pos,time,wet=0,pilot=null) {
    for(const a of airports){
      const {plan,config,departing,arriving,overflight}=a;
      const step=clamp(time-a.lastTick,0,1.5);
      a.lastTick=time;if(time===0)a.hold=0;
      let local=mod(time+a.offset+plan.taxiOut*.72-a.hold,a.cycle);
      const active=pilot&&!pilot.crashed&&pilot.y-pilot.ground<29;
      if(active&&local<plan.taxiOut&&Math.hypot(pilot.x-departing.root.position.x,pilot.z-departing.root.position.z)<126){
        const queued=Math.min(step,local);
        a.hold+=queued;local-=queued;
      }
      const d=local,r=local-a.last;
      departing.root.visible=d<plan.departure;
      arriving.root.visible=r>=0;
      if(departing.root.visible){
        plan.depart(departing,d);
        a.mode=d<plan.taxiOut?'Taxiing to the runway':d<plan.taxiOut+plan.takeoff?'Taking off':'Departing';
      } else if(arriving.root.visible) {
        plan.arrive(arriving,Math.min(r,plan.arrival));
        a.mode=r<plan.approach?'On final approach':r<plan.approach+plan.rollout?'Landing':r<plan.arrival?'Taxiing to gate':'Aircraft at gate';
      } else a.mode='Aircraft at gates';
      const airborne=mod(time+40+a.offset,a.overDuration+116);
      overflight.root.visible=airborne<a.overDuration;
      if(overflight.root.visible){
        const u=airborne/a.overDuration;
        a.path.getPointAt(u,overflight.root.position);
        a.path.getTangentAt(u,heading);
        overflight.root.rotation.set(-Math.atan2(heading.y,Math.hypot(heading.x,heading.z)),Math.atan2(heading.x,heading.z),.065*Math.sin(u*6),'YXZ');
      }
      const near=Math.hypot(pos.x-config.terminal[0],pos.z-config.terminal[1])<5700;
      a.field.visible=near;
      a.field.userData.asphalt.roughness=mix(.86,.47,wet);
      a.field.userData.gateLighting.emissiveIntensity=mix(.025,.66,night?.value??0);
      for(const plane of a.parked)plane.root.visible=near&&plane.root.position.distanceToSquared(pos)<(pilot?1600:2600)**2;
      for(const plane of [departing,arriving,overflight]){
        if(plane.root.visible&&plane.root.position.distanceToSquared(pos)>8500**2)plane.root.visible=false;
      }
      for(const plane of [...a.parked,departing,arriving,overflight]){
        plane.strobe.visible=(time+.25)%1.11<.078;
        plane.beacon.visible=time%1.41<.13;
        if(!plane.root.visible)continue;
        const p=plane.root.position,altitude=p.y-data.getHeight(p.x,p.z);
        const retract=easing(clamp((altitude-21)/72,0,1));
        plane.gear.position.y=retract*2.85;
        plane.gear.scale.y=1-retract*.52;
        plane.gear.visible=retract<.98;
        const shadow=altitude<30&&p.distanceToSquared(pos)<218**2;
        if(shadow!==plane.shadow){
          plane.shadow=shadow;
          for(const mesh of plane.skin)mesh.castShadow=shadow;
        }

      }
    }
  }
  function status(x,z) {
    for(const a of airports)if(Math.hypot(x-a.config.terminal[0],z-a.config.terminal[1])<1550)return a.mode;
    return '';
  }
  function sound(pos){
    let level=0;
    for(const a of airports)for(const plane of [a.departing,a.arriving,a.overflight]){
      if(!plane.root.visible)continue;
      const p=plane.root.position,dist=p.distanceTo(pos);
      const power=plane===a.departing&&a.mode==='Taking off'?1:plane===a.arriving?.64:.49;
      level=Math.max(level,Math.exp(-dist/440)*power);
    }
    return level;
  }
  function nearest(x,z){return configs.find(a=>Math.hypot(x-a.terminal[0],z-a.terminal[1])<1560)??null;}
  function showPilot(state,time=0){
    if(!aviator)return;
    aviator.root.visible=!!state;
    if(!state)return;
    aviator.root.position.set(state.x,state.y,state.z);
    aviator.root.rotation.set(-state.pitch,state.yaw,state.bank,'YXZ');
    const retract=easing(1-state.gearExtension);
    aviator.gear.position.y=retract*2.85*aviator.scale;
    aviator.gear.scale.y=aviator.scale*(1-retract*.74);
    aviator.gear.visible=retract<.97;
    for(const flap of aviator.flaps){
      flap.visible=state.flaps>.4;
      flap.quaternion.setFromAxisAngle(flap.axis,-state.flaps*Math.PI/180);
    }
    aviator.strobe.visible=time%1.11<.078;aviator.beacon.visible=time%1.41<.13;
  }
  return {update,status,sound,nearest,showPilot,selectPilot,updateResponse,dispose(){disposed=true;}};
}

