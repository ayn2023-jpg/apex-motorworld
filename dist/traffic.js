import {trafficTune,tuneOptions} from './tuning.js';
import {rackFor,steerRack} from './steering.js';
import {canSpot} from './city-operations.js';
import {crossSection,gapAvailable} from './road-rules.js';
import * as THREE from './vendor/three.module.js';
import { cars as garage, clamp, mix, random, wrapAngle } from './data.js';
import { commercialTraffic } from './commercial-traffic.js?v=26';
import { resolveImpact,vehicleOverlap } from './collisions.js?v=28';
import { GREEN,RED,YELLOW,commitOnYellow,followingSpeed,signalColor } from './traffic-control.js';

export const trafficSettings={off:{cars:0},light:{cars:17},normal:{cars:43},busy:{cars:79}};
const cell=120;
const k=(x,z)=>Math.floor(x/cell)*4096+Math.floor(z/cell);

const responseSize=[0,1,2,4,7,12,50];
const modelNames=['sport-sedan','executive-sedan','luxury-suv','hot-hatchback','muscle-coupe','electric-fastback','boxy-off-roader','grand-tourer'];
for(const car of garage){
  if(!car.commercial&&!['vesper','c44','lotus-77'].includes(car.id)&&!modelNames.includes(car.model))modelNames.push(car.model);
}
const importedTraffic=[
  {name:'zedone',kind:'bus',mass:12600,lamps:{headY:.91,tailY:.85,turnY:.93}},
  {name:'daf-xf',kind:'semi',mass:24100,lamps:{headY:1.05,tailY:.74,turnY:.83}},
];
let modelsPromise;
export function loadTrafficModels() {
  const sources=[...modelNames.map(name=>({name})),...importedTraffic];
  modelsPromise??=Promise.allSettled(sources.map(async spec=>{
    const {name,kind}=spec;
    const folder=kind?'imported':'cars';
    const res=await fetch(new URL('assets/'+folder+'/traffic-'+name+'.bin.gz',import.meta.url));
    if(!res.ok)throw new Error('Traffic model '+name+' returned '+res.status);
    let bytes=await res.arrayBuffer();
    if(new Uint8Array(bytes,0,1)[0]===31)bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const [vertices,indices]=new Uint32Array(bytes,0,2);
    const end=20+vertices*18+indices*2;
    const tagged=bytes.byteLength===end+vertices+64;
    if(vertices<100||vertices>65535||(!tagged&&bytes.byteLength!==end))throw new Error('Traffic geometry is incomplete');
    const size=Array.from(new Float32Array(bytes,8,3));
    const position=new Float32Array(bytes,20,vertices*3);
    const normal=new Int8Array(bytes,20+vertices*12,vertices*3);
    const color=new Uint8Array(bytes,20+vertices*15,vertices*3);
    const index=new Uint16Array(bytes,20+vertices*18,indices);
    const source=garage.find(c=>kind?c.commercial===kind:c.model===name);
    const labels=tagged?new Uint8Array(bytes,end,vertices):null;
    const pivots=tagged?new Float32Array(bytes.slice(end+vertices)):null;
    return {...spec,labels,pivots,carId:source?.id,weight:source?Math.max(1,Math.round(16*(260/source.hp)**3)):1,mass:source?.mass??spec.mass,size,position,normal,color,index};
  })).then(result=>{
    const assets=result.filter(item=>item.status==='fulfilled').map(item=>item.value);
    if(!assets.length){modelsPromise=null;return assets;}
    const available=new Set(assets.map(model=>model.kind));
    assets.push(...commercialTraffic().filter(model=>!available.has(model.kind)).map(model=>({...model,carId:garage.find(c=>c.commercial===model.kind)?.id})));
    return assets;
  });
  return modelsPromise;
}

const roadAxles={
  'sport-sedan':[.356,.825,-1.36,1.50],
  'executive-sedan':[.362,.820,-1.36,1.62],
  'luxury-suv':[.393,.885,-1.45,1.52],
  'hot-hatchback':[.340,.793,-1.30,1.31],
  'muscle-coupe':[.365,.842,-1.36,1.50],
  'electric-fastback':[.360,.824,-1.39,1.53],
  'boxy-off-roader':[.414,.808,-1.39,1.48],
  'grand-tourer':[.366,.823,-1.33,1.51],
};

const wheelGeometry=new WeakMap();
// Only the populated prefix is referenced by this frame's instanced draw.
function uploadInstances(attribute,count){
  if(!attribute||!count)return;
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0,count*attribute.itemSize);
  attribute.needsUpdate=true;
}

function setWheelAttributes(geometry,asset,capacity){
  geometry.setAttribute('motion',new THREE.InstancedBufferAttribute(new Float32Array(capacity*2),2).setUsage(THREE.DynamicDrawUsage));
  const cached=wheelGeometry.get(asset);
  if(cached){geometry.setAttribute('wheelHub',new THREE.BufferAttribute(cached,4));return;}
  const hubs=new Float32Array(asset.position.length/3*4);
  if(asset.labels){
    for(let i=0;i<asset.labels.length;i++){
      const hub=asset.labels[i];
      if(hub>0&&hub<=4)hubs.set(asset.pivots.subarray((hub-1)*4,hub*4),i*4);
    }
    wheelGeometry.set(asset,hubs);
    geometry.setAttribute('wheelHub',new THREE.BufferAttribute(hubs,4));return;
  }
  const layout=roadAxles[asset.name];
  // Tyre centres in metres, measured after normalizing the same DAF and Zedone meshes used by the player.
  const commercial=asset.axles?[...asset.axles].sort((a,b)=>a-b).map(z=>[z,asset.size[0]*.5-.08,asset.radius,asset.radius]):
    asset.name==='daf-xf'
    ? [[-5.346,1.04,.579,.573],[-4.025,1.04,.579,.573],[-2.704,1.04,.579,.573],[3.459,.98,.554,.552],[7.076,1.09,.553,.552]]
    : asset.name==='zedone' ? [[-2.308,.981,.62,.62],[3.47,1.19,.608,.523]] : null;
  const axles=commercial??(layout?[layout[2],layout[3]].map(z=>[z,layout[1],layout[0],layout[0]]):[]);
  for(let i=0,j=0;i<asset.position.length;i+=3,j+=4){
    const x=asset.position[i],y=asset.position[i+1],z=asset.position[i+2];
    for(let k=0;k<axles.length;k++){
      const [centreZ,track,centreY,radius]=axles[k];
      if(Math.abs(Math.abs(x)-track)>(commercial?.31:.193)||Math.hypot(y-centreY,z-centreZ)>radius+.023)continue;
      // Use the tyre footprint for material shading on the baked vehicle mesh.
      hubs.set([Math.sign(x)*track,centreY,centreZ,(k===axles.length-1?1:-1)/radius],j);
      break;
    }
  }
  // Don't shear body triangles that pass through the wheel wells. Only animate
  // connected mesh islands whose vertices all belong to the same wheel.
  const idx=asset.index;
  let changed=true;
  while(changed){
    changed=false;
    for(let j=0;j<idx.length;j+=3){
      const a=4*idx[j],b=4*idx[j+1],c=4*idx[j+2];
      if(!hubs[a+3]&&!hubs[b+3]&&!hubs[c+3])continue;
      if(hubs[a]===hubs[b]&&hubs[a]===hubs[c]&&hubs[a+2]===hubs[b+2]&&hubs[a+2]===hubs[c+2])continue;
      hubs.fill(0,a,a+4);hubs.fill(0,b,b+4);hubs.fill(0,c,c+4);changed=true;
    }
  }
  wheelGeometry.set(asset,hubs);
  geometry.setAttribute('wheelHub',new THREE.BufferAttribute(hubs,4));
}

function drawPool(scene,capacity,night,assets) {
  const anchor=new THREE.Group();scene.add(anchor);
  const paint=new THREE.MeshStandardMaterial({vertexColors:true,metalness:.20,roughness:.43,envMapIntensity:.96});
  paint.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
      attribute vec4 wheelHub;
      attribute float livery;
      varying float paintMask;
      attribute vec2 motion;
      varying float vTyre;
      vec3 wheelPose(vec3 v){
        float spin=motion.x*abs(wheelHub.w);
        v.yz=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*v.yz;
        float steer=wheelHub.w>0.?motion.y:0.;
        v.xz=mat2(cos(steer),-sin(steer),sin(steer),cos(steer))*v.xz;
        return v;
      }
    `).replace('#include <beginnormal_vertex>',`#include <beginnormal_vertex>
      if(abs(wheelHub.w)>.5)objectNormal=wheelPose(objectNormal);
    `).replace('#include <begin_vertex>',`#include <begin_vertex>
      paintMask=livery;
      vTyre=abs(wheelHub.w)>.5?1.:0.;
      if(vTyre>.5)transformed=wheelHub.xyz+wheelPose(transformed-wheelHub.xyz);
    `);
    shader.vertexShader=shader.vertexShader.replace('#include <color_vertex>',`#include <color_vertex>
      #ifdef USE_INSTANCING_COLOR
        vColor.rgb=mix(color.rgb,vColor.rgb,livery);
      #endif`);
    shader.fragmentShader='varying float vTyre; varying float paintMask;\n'+shader.fragmentShader.replace('#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\nfloat rubber=vTyre*(1.-smoothstep(.065,.20,max(max(vColor.r,vColor.g),vColor.b)));roughnessFactor=mix(roughnessFactor,.9,rubber);')
      .replace('#include <metalnessmap_fragment>','#include <metalnessmap_fragment>\nmetalnessFactor=mix(metalnessFactor,.39,paintMask)*(1.-rubber);');
  };
  const white=new THREE.MeshStandardMaterial({color:0xb4bec9,emissive:0xdcecff,emissiveIntensity:night?2.0:.04});
  const red=new THREE.MeshStandardMaterial({color:0x8d180e,emissive:0xe22210,emissiveIntensity:.75});
  const amber=new THREE.MeshStandardMaterial({color:0xf6a021,emissive:0xff7f0e,emissiveIntensity:1.54});
  const bulb=new THREE.BoxGeometry(.17,.049,.025).rotateZ(.03);
  const brake=new THREE.BoxGeometry(.20,.064,.035);
  const glazing=new THREE.MeshStandardMaterial({color:0x587890,roughness:.19,metalness:.26,transparent:true,opacity:.32,depthWrite:false});
  const shells=assets.map(asset=>{
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.BufferAttribute(asset.position,3));
    g.setAttribute('normal',new THREE.BufferAttribute(asset.normal,3,true));
    g.setAttribute('color',new THREE.BufferAttribute(asset.color,3,true));g.setIndex(new THREE.BufferAttribute(asset.index,1));
    setWheelAttributes(g,asset,capacity);
    const mesh=new THREE.InstancedMesh(g,paint,capacity);
    const labels=asset.labels;
    g.setAttribute('livery',new THREE.BufferAttribute(labels?Float32Array.from(labels,x=>x===32?1:0):new Float32Array(asset.position.length/3).fill(1),1));
    if(labels){
      const opaque=[],glass=[];
      for(let j=0;j<asset.index.length;j+=3){
        (labels[asset.index[j]]===16?glass:opaque).push(asset.index[j],asset.index[j+1],asset.index[j+2]);
      }
      if(glass.length){
        g.setIndex(opaque);
        const panes=new THREE.BufferGeometry();
        for(const k of ['position','normal'])panes.setAttribute(k,g.attributes[k]);
        panes.setIndex(glass);
        const windows=new THREE.InstancedMesh(panes,glazing,capacity);
        windows.instanceMatrix=mesh.instanceMatrix;windows.frustumCulled=false;windows.count=0;
        mesh.windows=windows;anchor.add(windows);
      }
    }
    mesh.castShadow=false;mesh.receiveShadow=true;return mesh;
  });
  const head=new THREE.InstancedMesh(bulb,white,capacity*2);
  const tail=new THREE.InstancedMesh(brake,red,capacity*2);
  const blink=new THREE.InstancedMesh(bulb,amber,capacity*4);
  const policeLights=[0xff2533,0x267aff].map(color=>new THREE.InstancedMesh(new THREE.BoxGeometry(.47,.11,.22),new THREE.MeshBasicMaterial({color}),capacity));
  const badge=document.createElement('canvas');
  badge.width=256;badge.height=64;
  const ctx=badge.getContext('2d');
  ctx.fillStyle='#eeeeed';ctx.fillRect(0,0,256,64);ctx.fillStyle='#22324b';ctx.fillRect(0,49,256,15);
  ctx.fillStyle='#174484';ctx.fillRect(0,0,256,5);
  ctx.font='italic bold 40px sans-serif';ctx.textAlign='center';ctx.fillText('POLICE',151,41);
  ctx.fillStyle='#efbf53';for(let i=0;i<36;i++)ctx.fillRect(9+Math.max(0,i-19),10+i,42-2*Math.max(0,i-19),1);
  ctx.fillStyle='#133269';ctx.font='bold 25px sans-serif';ctx.fillText('★',30,33);
  ctx.fillStyle='white';ctx.font='bold 12px sans-serif';ctx.fillText('CITY OF NEW YORK   •   911',128,61);
  const badgeMap=new THREE.CanvasTexture(badge);badgeMap.colorSpace=THREE.SRGBColorSpace;
  const decals=[-1,1].map(side=>new THREE.InstancedMesh(new THREE.PlaneGeometry(1.16,.29).rotateY(side*Math.PI/2),new THREE.MeshBasicMaterial({map:badgeMap}),capacity));
  const instances=[...shells,head,tail,blink,...policeLights,...decals],root=new THREE.Object3D(),part=new THREE.Object3D(),matrix=new THREE.Matrix4(),tint=new THREE.Color();
  for(const mesh of instances){
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.frustumCulled=false;mesh.count=0;anchor.add(mesh);
  }
  function mount(mesh,index,x,y,z) {
    part.position.set(x,y,z);part.updateMatrix();
    mesh.setMatrixAt(index,matrix.multiplyMatrices(root.matrix,part.matrix));
  }
  const view=new THREE.Frustum(),viewProjection=new THREE.Matrix4(),volume=new THREE.Sphere(new THREE.Vector3(),1);
  function render(cars,player,blend=1,dark=night,camera=null) {
    white.emissiveIntensity=dark?2.0:.04;
    anchor.position.set(Math.floor(player.x/256)*256,0,Math.floor(player.z/256)*256);
    for(const mesh of instances)mesh.count=0;
    if(camera){
      camera.updateMatrixWorld();
      view.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    for(const npc of cars){
      npc.seatVisible=false;
      if(npc.nearVisual)npc.nearVisual.root.visible=false;
      const distance=Math.hypot(npc.x-player.x,npc.z-player.z);
      if(distance>390||npc.detailed)continue;
      const asset=assets[npc.model],shell=shells[npc.model];
      const [w,h,l]=asset.size;
      if(camera&&distance>42){
        volume.center.set(npc.x,npc.y+h*.5,npc.z);
        volume.radius=l*.65+3;
        if(!view.intersectsSphere(volume))continue;
      }
      const x=mix(npc.oldX??npc.x,npc.x,blend),z=mix(npc.oldZ??npc.z,npc.z,blend);
      const yaw=wrapAngle((npc.oldYaw??npc.yaw)+wrapAngle(npc.yaw-(npc.oldYaw??npc.yaw))*blend);
      npc.renderSteer=mix(npc.oldSteer??npc.wheelAngle??0,npc.wheelAngle??0,blend);
      const y=mix(npc.oldY??npc.y,npc.y,blend);
      // A tall vehicle following the player can engulf the chase camera.
      // Cull only the obstructing instance, keeping its simulation intact.
      if(camera&&distance<22&&camera.position.y>y-.2&&camera.position.y<y+h+.42){
        const cx=camera.position.x-x,cz=camera.position.z-z;
        const sin=Math.sin(yaw),cos=Math.cos(yaw);
        if(Math.abs(cx*cos-cz*sin)<w*.5+.25&&Math.abs(cx*sin+cz*cos)<l*.5+.45)continue;
      }
      root.position.set(x-anchor.position.x,y+.04,z-anchor.position.z);
      root.rotation.set(mix(npc.oldPitch??npc.pitch,npc.pitch,blend),yaw,mix(npc.oldBank??npc.bank,npc.bank,blend),'YXZ');
      root.updateMatrix();
      if(distance<45){
        npc.seatVisible=true;
        const frame=npc.seatFrame??=new THREE.Matrix4();
        frame.copy(root.matrix);frame.setPosition(x,y+.04,z);
      }
      if(npc.nearVisual&&npc.seatVisible){npc.nearVisual.root.visible=true;continue;}
      shell.setMatrixAt(shell.count,root.matrix);
      const motion=shell.geometry.attributes.motion;
      motion.setXY(shell.count,mix(npc.oldRoll??npc.roll,npc.roll,blend),npc.renderSteer);
      const scale=1-npc.damage*.24;
      if(shell.windows)shell.windows.setColorAt(shell.count,tint.setScalar(.68+.32*npc.tint));
      const paint=[[1,.99,.97],[.52,.58,.64],[.41,.55,.84],[.86,.37,.31],[.3,.34,.41],[.88,.77,.60],[.37,.61,.54]][npc.paintIndex??0];
      shell.setColorAt(shell.count++,npc.police?tint.setRGB(.56,.69,.85):tint.setRGB(scale*paint[0]*(1+.09*npc.tint),scale*paint[1],scale*paint[2]*(1-.11*npc.tint)));
      if(npc.police){
        const light=policeLights[npc.lightPhase];
        if(!npc.patrol)mount(light,light.count++,(npc.lightPhase-.5)*.48,h*.95,-l*.07);
        for(const [i,decal] of decals.entries())mount(decal,decal.count++,(i-.5)*(w+.05),h*.45,0);
      }
      for(const side of [-1,1]){
        mount(head,head.count++,side*w*(asset.kind?.37:.31),asset.lamps?.headY??h*.45,l*(asset.kind?.501:.479));
        mount(tail,tail.count,side*w*(asset.kind?.39:.32),asset.lamps?.tailY??h*.49,-l*(asset.kind?.504:.491));
        tail.setColorAt(tail.count++,tint.setScalar(npc.braking?1:.44));
        if(npc.indicator===-side&&npc.indicatorOn){
          mount(blink,blink.count++,side*w*.44,asset.lamps?.headY??h*.46,l*(asset.kind?.504:.479));
          mount(blink,blink.count++,side*w*.39,asset.lamps?.turnY??h*.49,-l*(asset.kind?.504:.49));
        }
      }
    }
    for(const shell of shells){
      uploadInstances(shell.geometry.attributes.motion,shell.count);
      if(shell.windows){
        shell.windows.count=shell.count;
        uploadInstances(shell.windows.instanceColor,shell.count);
      }
    }
    for(const mesh of instances){
      uploadInstances(mesh.instanceMatrix,mesh.count);
      uploadInstances(mesh.instanceColor,mesh.count);
    }
  }
  return render;
}

function drawSignals(scene,course,nearSignal) {
  const maximum=232,anchor=new THREE.Group();
  scene.add(anchor);
  const mat=new THREE.MeshStandardMaterial({color:0xb68b25,roughness:.79,metalness:.16});
  const steel=new THREE.MeshStandardMaterial({color:0x899193,roughness:.75,metalness:.4});
  const dark=new THREE.MeshStandardMaterial({color:0x212527,roughness:.82});
  const body=new THREE.InstancedMesh(new THREE.BoxGeometry(.36,1.02,.23),mat,maximum);
  const plates=new THREE.InstancedMesh(new THREE.BoxGeometry(.5,1.13,.045),dark,maximum);
  const poles=new THREE.InstancedMesh(new THREE.CylinderGeometry(.10,.168,1,10),steel,maximum);
  const arms=new THREE.InstancedMesh(new THREE.BoxGeometry(1,.14,.14),steel,maximum);
  const shroud=new THREE.CylinderGeometry(.125,.14,.19,12,1,true,0,Math.PI*1.45).rotateX(Math.PI/2).rotateZ(-.8);
  const visors=new THREE.InstancedMesh(shroud,dark,maximum*3);
  const stripes=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,.34).rotateX(-Math.PI/2),new THREE.MeshStandardMaterial({color:0xd8d8cf,roughness:.81,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}),maximum);
  const lens=new THREE.CylinderGeometry(.115,.115,.025,16).rotateX(Math.PI/2);
  const lampColors=[0xff3021,0xffc433,0x32ff89];
  const dots=lampColors.map(()=>{
    const bulb=new THREE.MeshStandardMaterial({color:0xffffff,emissive:0xffffff,emissiveIntensity:1.36,onBeforeCompile(shader){
      shader.fragmentShader=shader.fragmentShader.replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n#if defined( USE_INSTANCING_COLOR ) || defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )\n totalEmissiveRadiance*=vColor.rgb;\n#endif');
    }});
    return new THREE.InstancedMesh(lens,bulb,maximum);
  });
  const bases=new THREE.InstancedMesh(new THREE.CylinderGeometry(.21,.29,.55,16),dark,maximum);
  const collars=new THREE.InstancedMesh(new THREE.CylinderGeometry(.183,.206,.16,16),steel,maximum);
  const braces=new THREE.InstancedMesh(new THREE.CylinderGeometry(.044,.064,1,8),steel,maximum);
  const solids=new Map(),up=new THREE.Vector3(0,1,0),brace=new THREE.Vector3();
  const meshes=[bases,collars,braces,body,plates,poles,arms,visors,stripes,...dots],o=new THREE.Object3D(),color=new THREE.Color();
  for(const mesh of meshes){mesh.frustumCulled=false;mesh.count=0;anchor.add(mesh);}
  let rendered=-Infinity,lastX=Infinity,lastZ=Infinity;
  const glow=new THREE.PointLight(0xffffff,0,14,2);
  anchor.add(glow);
  const renderHeads=(player,time,dark=0)=>{
    if(time>=rendered&&time-rendered<.12&&Math.hypot(player.x-lastX,player.z-lastZ)<3.5)return;
    rendered=time;lastX=player.x;lastZ=player.z;
    anchor.position.set(Math.floor(player.x/256)*256,0,Math.floor(player.z/256)*256);
    const ax=anchor.position.x,az=anchor.position.z;
    const all=nearSignal(player.x,player.z);
    const visible=all.filter(s=>Math.hypot(s.x-player.x,s.z-player.z)<285).sort((a,b)=>
      (a.x-player.x)**2+(a.z-player.z)**2-(b.x-player.x)**2-(b.z-player.z)**2).slice(0,maximum);
    const live=new Set();
    let heads=0,supports=0;
    const dusk=THREE.MathUtils.smoothstep(dark,.36,.78);
    glow.visible=dusk>0;
    glow.intensity=0;
    for(const dot of dots)dot.material.emissiveIntensity=1.36+dusk*1.7;
    for(const s of visible){
      if(heads+s.route.section.count>maximum)break;
      const i=supports++;
      const {route:r}=s,overhead=!course.data.leftHandTraffic;
      const height=course.data.getHeight(s.x,s.z);
      const along=(s.x-r.x)*r.fx+(s.z-r.z)*r.fz;
      const lanes=overhead?r.section.count:1;
      const shift=overhead?-r.section.home*r.section.pitch:0;
      const x=overhead?r.x+r.fx*along-r.fz*shift:s.x,z=overhead?r.z+r.fz*along+r.fx*shift:s.z;
      const deck=course.data.roadSurface?.(x,z,undefined,r.yaw,r.level)?.y??course.data.getHeight(x,z);
      const armY=Math.max(height,deck)+(overhead?6.55:4.6);
      live.add(s);
      if(!solids.has(s)&&course.addSolid)solids.set(s,course.addSolid({x:s.x,z:s.z,y:height,yaw:r.yaw,width:.53,depth:.53,radius:.254}));
      o.rotation.set(0,r.yaw,0);o.scale.set(1,1,1);
      o.position.set(s.x-ax,height+.275,s.z-az);o.updateMatrix();bases.setMatrixAt(i,o.matrix);
      o.position.y=height+.58;o.updateMatrix();collars.setMatrixAt(i,o.matrix);
      brace.set((x-s.x)*.48,.97,(z-s.z)*.48);
      o.position.set(s.x-ax,armY-.97,s.z-az).addScaledVector(brace,.5);
      o.scale.y=brace.length();o.quaternion.setFromUnitVectors(up,brace.normalize());o.updateMatrix();braces.setMatrixAt(i,o.matrix);
      o.rotation.set(0,r.yaw,0);o.scale.set(1,armY-height,1);
      o.position.set(s.x-ax,(height+armY)*.5,s.z-az);o.updateMatrix();poles.setMatrixAt(i,o.matrix);
      o.position.set((s.x+x)*.5-ax,armY,(s.z+z)*.5-az);o.scale.set(Math.hypot(x-s.x,z-s.z)+.21,1,1);
      o.updateMatrix();arms.setMatrixAt(i,o.matrix);
      const lit=signalColor(r,time);
      if(i===0&&lit>=0&&lit<3){
        glow.position.set(x-ax-r.fx*.42,armY-1.1,z-az-r.fz*.42);
        glow.color.setHex(lampColors[lit]);
        glow.intensity=36*dusk;
      }
      for(let k=0;k<lanes;k++){
        const i=heads++,delta=k*r.section.pitch;
        const hx=x-r.fz*delta,hz=z+r.fx*delta;
        o.scale.set(1,1,1);o.position.set(hx-ax,armY-.54,hz-az);o.updateMatrix();body.setMatrixAt(i,o.matrix);
        o.position.x-=r.fx*.06;o.position.z-=r.fz*.06;o.updateMatrix();plates.setMatrixAt(i,o.matrix);
        const offset=shift+delta;
        const lineX=r.x+r.fx*r.stop-r.fz*offset,lineZ=r.z+r.fz*r.stop+r.fx*offset;
        const line=course.data.roadSurface?.(lineX,lineZ,undefined,r.yaw,r.level);
        o.position.set(lineX-ax,(line?.y??course.data.getHeight(lineX,lineZ))+(line?.level===undefined?.034:.125),lineZ-az);
        o.rotation.x=line?-Math.atan(line.slopeX*r.fx+line.slopeZ*r.fz):0;
        o.scale.x=r.section.pitch*.95;o.updateMatrix();stripes.setMatrixAt(i,o.matrix);
        o.scale.x=1;o.rotation.x=0;
        for(let j=0;j<3;j++){
          o.position.set(hx-ax-r.fx*.125,armY-.24-.30*j,hz-az-r.fz*.125);
          o.updateMatrix();dots[j].setMatrixAt(i,o.matrix);
          o.position.x-=r.fx*.072;o.position.z-=r.fz*.072;o.updateMatrix();visors.setMatrixAt(i*3+j,o.matrix);
          dots[j].setColorAt(i,color.setHex(lampColors[j]).multiplyScalar(j===lit?1.52:.018));
        }
      }
    }
    for(const mesh of meshes){
      mesh.count=heads;
      uploadInstances(mesh.instanceMatrix,heads);
      uploadInstances(mesh.instanceColor,heads);
    }
    for(const [s,remove] of solids)if(!live.has(s)){remove();solids.delete(s);}
    poles.count=arms.count=bases.count=braces.count=collars.count=supports;
    visors.count=heads*3;
  };
  renderHeads.release=()=>{for(const remove of solids.values())remove();solids.clear();};
  return renderHeads;
}

export function makeTraffic(scene,course,quality,setting,night=false,assets=[],audio=null,camera=null,fleet=null) {
  const target=trafficSettings[setting]?.cars??trafficSettings.normal.cars;
  const max=Math.round(target*Math.min(1.23,quality.scenery+.23));
  const graph=course.data?.traffic,streaming=course.data.live&&!course.data.usingSurvey;
  const npcs=[],free=Array.from({length:max+responseSize[6]+4},()=>({})),quarantine=[];
  const cone=new THREE.Frustum(),vp=new THREE.Matrix4(),coverage=new THREE.Sphere();
  let births=0,retirements=0;
  function visible(x,y,z,length){
    if(!camera)return false;
    coverage.center.set(x,y+1,z);coverage.radius=length*.65+1;
    return cone.intersectsSphere(coverage);
  }
  function release(i){
    const n=npcs[i];
    if(retirements<=0||visible(n.x,n.y,n.z,n.bodyLength))return false;
    n.removedThisStep=true;npcs.splice(i,1);quarantine.push(n);retirements--;
    return true;
  }
  const regular=assets.flatMap((asset,i)=>asset.kind?[]:[i]);
  // The compact traffic exports correspond to the same models as the garage.
  // Power class serves as a price proxy since the garage has no price field.
  const weighted=regular.flatMap(i=>Array(Math.min(22,assets[i].weight||1)).fill(i));
  const compatible=(kind,route)=>kind==='semi'?route.highway||route.width>=8.2:
    kind==='bus'?route.width>=(route.highway?6:6.8):route.width>=4.4;
  const trafficSpeed=route=>route.limit;
  if(fleet)fleet.root.visible=false;
  if(!graph?.edges?.length)return {update(){},render(){},contact(){return null;},crossedRed(){return false;},inSight(){return false;},reset(){},get count(){return 0;}};
  const rng=random(527199);
  const adjacent=new Map(),incoming=new Map(),near=new Map();
  const actorCells=new Map(),actorCellSize=48;
  const routes=[],routeByKey=new Map();
  // Road graphs can change every few blocks. The fleet and its compiled
  // materials belong to the session and do not depend on graph topology.
  const renderPool=assets.length?(fleet?(fleet.render??=drawPool(fleet.root,max+responseSize[6]+1,night,assets)):
    drawPool(scene,max+responseSize[6]+1,night,assets)):()=>{};
  if(fleet)fleet.root.visible=true;
  let countLimit=assets.length?max:0;
  const signalBuckets=new Map(),signalAt=new Set(),arms=new Map();
  let lastSeen=null,clock=0,serial=0,pursuitLevel=0,dispatchTime=-Infinity,roadWetness=0;
  let pursuitCosts=new Map();
  let previousPosition=null,lastRed=-Infinity;
  const airside=(x,z,level)=>{
    const type=course.data.getCell?.(x,z,true);
    return (type===8||type===9)&&!(streaming&&course.data.roadSurface(x,z,undefined,undefined,level));
  };
  function routeClear(x,z,dx,dz,length,level) {
    if(!course.data.meta?.airports?.some(field=>Math.hypot(x-field.terminal[0],z-field.terminal[1])<4700+length))return true;
    const steps=Math.max(1,Math.ceil(length/6));
    for(let i=0;i<=steps;i++)if(airside(x+dx*i/steps,z+dz*i/steps,level))return false;
    return true;
  }
  function lane(start,end,width,limit,twoWay,priority,level,lanes) {
    const a=graph.points[start],b=graph.points[end],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
    if(length<.6)return;
    const fx=dx/length,fz=dz/length;
    const highway=priority===undefined?limit>=17.95:priority>=4;
    const section=crossSection(width,twoWay,highway,lanes,course.data.leftHandTraffic);
    const {offset}=section;
    const x=a[0]-fz*offset,z=a[1]+fx*offset;
    if(!routeClear(x,z,dx,dz,length,level))return;
    const id=[a[0],a[1],b[0],b[1]].map(Math.round).join('/')+'/'+level;
    const r={id,start,end,x,z,fx,fz,length,yaw:Math.atan2(fx,fz),limit,width,twoWay,priority,level,
      highway,section};
    routes.push(r);
    routeByKey.set(id,r);
    if(!adjacent.has(start))adjacent.set(start,[]);
    adjacent.get(start).push(r);
    if(!incoming.has(end))incoming.set(end,[]);
    incoming.get(end).push(r);
    const sectors=new Set(),samples=Math.max(1,Math.ceil(length/(cell*.55)));
    for(let i=0;i<=samples;i++)sectors.add(k(x+dx*i/samples,z+dz*i/samples));
    for(const id of sectors){
      if(!near.has(id))near.set(id,[]);
      near.get(id).push(r);
    }
  }
  for(const [a,b,mode,w,v,priority,level,lanes] of graph.edges) {
    if(!arms.has(a))arms.set(a,new Set());
    if(!arms.has(b))arms.set(b,new Set());
    arms.get(a).add(b);arms.get(b).add(a);
    if(mode!==2)lane(a,b,w,v,mode===0,priority,level,lanes);
    if(mode!==1)lane(b,a,w,v,mode===0,priority,level,lanes);
  }

  for(const r of routes){
    const connected=[...(adjacent.get(r.end)??[]),...(incoming.get(r.start)??[])];
    r.connector=r.priority===0||r.priority===undefined&&!r.highway&&(r.limit>=15||(!r.twoWay&&r.width>=7.2&&
      connected.some(next=>next.highway&&Math.abs(wrapAngle(next.yaw-r.yaw))<.73)));
    if(r.highway||r.level>0||r.connector||(arms.get(r.end)?.size??0)<3||r.width<6.6||r.length<9.5)continue;
    const approaches=incoming.get(r.end);
    if(streaming&&!approaches.some(next=>next.priority>=2&&next.priority<4))continue;
    const [cx,cz]=graph.points[r.end];
    // A sidewalk texel may cover the outer lane on a low-resolution tile.
    // Keep supports beyond the physical curb and off the intersecting street.
    const start=r.width*.5+.72;
    let marker=null;
    for(const back of [4.6,6.8,9.2,11.8,14.6]){
      if(back>=r.length-1)continue;
      for(let offset=start;offset<Math.min(15.3,r.width*.84+4.9);offset+=.69){
        const x=cx-r.fx*back-r.fz*offset*r.section.side,z=cz-r.fz*back+r.fx*offset*r.section.side;
        const type=course.data.getCell?.(x,z);
        if(type===5||type===0)break;
        if(type!==3&&type!==1)continue;
        if(course.data.roadSurface?.(x,z,undefined,undefined,0))continue;
        if(approaches.some(other=>{
          const dx=x-cx,dz=z-cz;
          return Math.abs(dx*other.fz-dz*other.fx)<other.width*.5+.5&&
            dx*other.fx+dz*other.fz<=.3;
        }))continue;
        marker={x,z,route:r};break;
      }
      if(marker)break;
    }
    if(!marker)continue;
    r.stop=Math.max(2.8,r.length-clamp(r.width*.43+1.3,4.6,11.7));
    const axis=approaches.reduce((a,b)=>a.width>=b.width?a:b);
    r.signalSide=Math.abs(r.fx*axis.fx+r.fz*axis.fz)>=Math.SQRT1_2?0:1;
    r.signalOffset=((Math.imul(Math.round(cx),73856093)^Math.imul(Math.round(cz),19349663))>>>0)%3200/100;
    signalAt.add(r);
    const key=k(marker.x,marker.z);
    if(!signalBuckets.has(key))signalBuckets.set(key,[]);
    const bucket=signalBuckets.get(key);
    const duplicate=bucket.find(other=>Math.hypot(marker.x-other.x,marker.z-other.z)<7&&Math.abs(wrapAngle(r.yaw-other.route.yaw))<.6);
    if(!duplicate)bucket.push(marker);
  }
  const renderSignals=drawSignals(scene,course,(x,z)=>nearbyRoutes(x,z,2,signalBuckets));

  function nearbyRoutes(x,z,extent,buckets=near) {
    const found=new Set();
    const bx=Math.floor(x/cell),bz=Math.floor(z/cell);
    for(let a=-extent;a<=extent;a++)for(let b=-extent;b<=extent;b++){
      const bucket=buckets.get((bx+a)*4096+bz+b);
      if(bucket)for(const route of bucket)found.add(route);
    }
    return [...found];
  }

  function indexActors(){
    actorCells.clear();
    for(const npc of npcs){
      const key=Math.floor(npc.x/actorCellSize)*4096+Math.floor(npc.z/actorCellSize);
      const bucket=actorCells.get(key);
      if(bucket)bucket.push(npc);
      else actorCells.set(key,[npc]);
    }
  }

  function nearbyActors(npc,x=npc.x,z=npc.z,radius=actorCellSize+2){
    const nearby=[];
    for(let column=Math.floor((x-radius)/actorCellSize);column<=Math.floor((x+radius)/actorCellSize);column++){
      for(let row=Math.floor((z-radius)/actorCellSize);row<=Math.floor((z+radius)/actorCellSize);row++){
        const bucket=actorCells.get(column*4096+row);
        if(bucket)for(const other of bucket)if(other!==npc&&!other.removedThisStep)nearby.push(other);
      }
    }
    return nearby;
  }

  function dispatch(player){
    const lead=clamp(player.v*2.2,0,112),heading=player.yaw-clamp((player.steer??0)*1.35,-.68,.68);
    const x=player.x+Math.sin(heading)*lead+Math.cos(heading)*(player.lateral??0)*.9;
    const z=player.z+Math.cos(heading)*lead-Math.sin(heading)*(player.lateral??0)*.9;
    const targets=nearbyRoutes(x,z,1).map(route=>{
      const t=clamp((x-route.x)*route.fx+(z-route.z)*route.fz,0,route.length);
      return {route,t,offset:Math.hypot(x-route.x-route.fx*t,z-route.z-route.fz*t)};
    }).sort((a,b)=>a.offset-b.offset).slice(0,8);
    const costs=new Map(),queue=[];
    function add(node,cost){
      if((costs.get(node)??Infinity)<=cost)return;
      costs.set(node,cost);
      let i=queue.length;queue.push({node,cost});
      while(i>0){
        const parent=(i-1)>>1;
        if(queue[parent].cost<=cost)break;
        queue[i]=queue[parent];i=parent;
      }
      queue[i]={node,cost};
    }
    for(const {route,t,offset} of targets)add(route.start,t/Math.max(route.limit,8)+offset*.24);
    while(queue.length){
      const {node,cost}=queue[0],last=queue.pop();
      if(queue.length){
        let i=0;
        while(i*2+1<queue.length){
          let child=i*2+1;if(queue[child+1]?.cost<queue[child].cost)child++;
          if(last.cost<=queue[child].cost)break;
          queue[i]=queue[child];i=child;
        }
        queue[i]=last;
      }
      if(cost!==costs.get(node)||cost>63)continue;
      for(const route of incoming.get(node)??[])add(route.start,cost+route.length/Math.max(route.limit,9)+.14);
    }
    pursuitCosts=costs;
  }

  function pickSpawn(player,initial,police=false) {
    if(births<=0||!free.length)return;
    const candidates=nearbyRoutes(player.x,player.z,2);
    if(!candidates.length)return;
    const forwardX=Math.sin(player.yaw),forwardZ=Math.cos(player.yaw);
    const highway=candidates.filter(route=>route.highway),onHighway=highway.some(route=>{
      const dx=player.x-route.x,dz=player.z-route.z;
      const along=dx*route.fx+dz*route.fz;
      return along>-30&&along<route.length+30&&Math.abs(dx*route.fz-dz*route.fx)<17;
    });
    const commercial=police?[]:assets.flatMap((asset,i)=>asset.kind&&(!onHighway||asset.kind!=='truck')&&
      npcs.filter(npc=>npc.kind===asset.kind).length<(onHighway?(setting==='busy'?6:4):(setting==='busy'?3:2))?[i]:[]);
    const requested=commercial.length&&rng()<(onHighway?.22:.095)?commercial[(serial+Math.floor(rng()*commercial.length))%commercial.length]:null;
    const attempts=police?68:requested==null?15:29;
    for(let tries=0;tries<attempts;tries++){
      const pool=onHighway&&highway.length&&!police&&tries<attempts-3?highway:candidates;
      const route=pool[Math.floor(rng()*pool.length)];
      const model=police?regular[0]:requested!=null&&tries<attempts-5?requested:weighted[Math.floor(rng()*weighted.length)];
      const asset=assets[model];
      if(!asset||route.length<(asset.kind?Math.min(asset.size[2]+3,route.highway?10:17):9)||asset.kind&&!compatible(asset.kind,route))continue;
      if(police&&pursuitCosts.size&&!pursuitCosts.has(route.end)&&tries<attempts*.84)continue;
      const s=3+rng()*Math.max(1,route.length-6);
      const x=route.x+route.fx*s,z=route.z+route.fz*s;
      if(airside(x,z,route.level))continue;
      const distance=Math.hypot(x-player.x,z-player.z);
      if(distance<(initial?24:police?pursuitLevel===6?73:118:83)||distance>(initial?225:police?400:365))continue;
      const forward=(x-player.x)*forwardX+(z-player.z)*forwardZ;
      if(initial&&tries<8&&forward<-14)continue;
      if(!initial&&!police&&(forward<-distance*.38||distance<145&&forward>distance*.68))continue;
      const [bodyWidth,bodyHeight,bodyLength]=asset.size;
      const y=roadHeight(x,z,route);
      if(visible(x,y,z,bodyLength))continue;
      if(course.blocked(x,z,route.yaw,{collisionWidth:bodyWidth,collisionLength:bodyLength,roadY:y})||
        npcs.some(n=>sameHeight(y,n.y)&&Math.hypot(n.x-x,n.z-z)<(pursuitLevel===6?8.2:12)))continue;
      const npc=Object.assign(free.pop(),{route,s,x,z,y,yaw:route.yaw,speed:trafficSpeed(route)*(police?.88+rng()*.36:.55+rng()*.25),vx:0,vz:0,
        desired:.92+rng()*.13,model,carId:asset.carId,paintIndex:Math.floor(rng()*7),bodyWidth,bodyHeight,bodyLength,id:serial++,tint:rng()*2-1,mass:asset.mass??(1380+rng()*560),kind:asset.kind,
        roll:0,damage:0,kickX:0,kickZ:0,pushX:0,pushZ:0,turn:null,laneShift:0,lean:0,
        braking:false,hold:0,choice:0,missing:0,indicator:0,hornAt:-8,planned:null,police,lightPhase:0,
        nextBusStop:clock+5+rng()*14});births--;
      ride(npc,1);npcs.push(npc);
      return;
    }
  }

  function chooseRoute(npc,player) {
    const available=adjacent.get(npc.route.end)||[];
    if(npc.police&&pursuitLevel&&!player.airborne){
      let best,score=Infinity;
      const forwardExit=available.some(r=>r.end!==npc.route.start&&pursuitCosts.has(r.end));
      for(const option of available){
        const heading=Math.abs(wrapAngle(option.yaw-npc.route.yaw));
        const base=pursuitCosts.get(option.end)??(125+Math.hypot(graph.points[option.end][0]-(lastSeen??player).x,graph.points[option.end][1]-(lastSeen??player).z)*.17);
        const cost=base+option.length/Math.max(8,option.limit)+heading*.7+(option.end===npc.route.start?(forwardExit?75:6):0);
        if(cost<score){score=cost;best=option;}
      }
      return best??null;
    }
    const options=available.filter(r=>r.end!==npc.route.start&&(!npc.kind||compatible(npc.kind,r)));
    if(!options.length){
      // Commercial vehicles need a larger turning envelope than a blind dead-end reversal.
      return available.find(r=>!npc.kind&&r.end===npc.route.start&&r.width>=8.4&&r.length>=9)??null;
    }
    let best=options[0],score=-100;
    for(const option of options) {
      const delta=Math.abs(wrapAngle(option.yaw-npc.route.yaw));
      const blocked=option.blockedUntil>clock;
      const queued=npcs.reduce((count,other)=>count+Number(other.route===option&&other.s<28&&other.speed<4&&Math.abs(other.laneShift)<2.15),0);
      const freight=npc.kind==='semi'?trafficSpeed(option)*.29+Math.min(150,option.length)*.023-delta*.94:
        npc.kind==='bus'?Math.min(100,option.length)*.016-delta*.51+(npc.route.highway&&option.highway?2.9:0):0;
      const scoreHere=2.05-(blocked?25:0)+freight-delta*(npc.choice%4===0?.35:1.12)+rng()*(.76+npc.desired*.61)-Math.min(3,queued)*1.65;
      if(scoreHere>score){score=scoreHere;best=option;}
    }
    npc.choice++;
    return best;
  }

  function footprintsOverlap(x,z,yaw,a,b) {
    if(!sameHeight(a.y,b.road?.y??b.y))return false;
    const radius=((a.bodyLength??4.7)+(b.bodyLength??4.7))*.58+1;
    if(Math.abs(x-b.x)>radius||Math.abs(z-b.z)>radius)return false;
    return !!vehicleOverlap({x,z,yaw,bodyWidth:a.bodyWidth,bodyLength:a.bodyLength},b);
  }

  function laneClear(npc,route,offset,obstacles){
    return gapAvailable(route,npc.s,offset,npc.speed,npc,obstacles);
  }

  function laneOpen(route,s,shift,body,distance){
    if(!shift)return false;
    const box={collisionWidth:body.bodyWidth,collisionLength:body.bodyLength,roadY:body.road?.y??body.y};
    for(const run of [0,.35,.7,1]){
      const t=s+run*distance,x=route.x+route.fx*t-route.fz*shift,z=route.z+route.fz*t+route.fx*shift;
      if(!course.data.roadSurface?.(x,z,box.roadY,route.yaw,route.level)&&![2,7].includes(course.data.getCell(x,z)))return false;
      if(course.blocked(x,z,route.yaw,box))return false;
    }
    return true;
  }

  function passShift(npc,route,remain,nearby,obstacles,time,canStart){
    if(time<(npc.passCheck??0))return npc.pass?.shift;
    npc.passCheck=time+.29+npc.id%4*.035;
    const pass=npc.pass;
    if(pass){
      const clearOfLeader=pass.leader.removedThisStep||npc.s-pass.leader.s>(npc.bodyLength+(pass.leader.bodyLength??4.7))*.5+5;
      if((remain<21||clearOfLeader||time>pass.until)&&laneClear(npc,route,0,obstacles)&&
        (pass.leader.route||clearOfLeader))npc.pass=null;
      return npc.pass?.shift;
    }
    if(!canStart)return;
    const shift=route.section.pass;
    let lead=null;
    for(const car of nearby){
      if(car.route!==route||car.s<npc.s+4||car.s>npc.s+Math.max(38,npc.speed*2.55)||
        car.speed>=trafficSpeed(route)*npc.desired*.82||Math.abs(car.laneShift)>1.6)continue;
      if(!lead||car.s<lead.s)lead=car;
    }
    // Check a short strip ahead of the bumper for a fixed obstruction, too.
    // Use the same height-aware footprint as movement so an underpass stays clear.
    if(!lead&&Math.abs(npc.laneShift)<.3){
      const box={collisionWidth:npc.bodyWidth,collisionLength:npc.bodyLength,roadY:npc.y};
      const look=Math.min(remain-12,Math.max(22,npc.speed*2.2));
      for(let t=6;t<look;t+=Math.max(3,npc.bodyLength*.85)){
        const s=npc.s+t;
        if(course.blocked(route.x+route.fx*s,route.z+route.fz*s,route.yaw,box)){
          lead={s,bodyLength:npc.bodyLength};break;
        }
      }
    }
    if(!lead)return;
    if(!laneClear(npc,route,shift,obstacles)||!laneOpen(route,npc.s,shift,npc,Math.min(remain-2,Math.max(26,lead.s-npc.s+9))))return;
    npc.pass={shift,leader:lead,until:time+8};
    return shift;
  }

  function busService(npc,time,roadside){
    const r=npc.route;
    let stop=npc.stop;
    if(stop&&stop.route!==r){npc.stop=stop=null;npc.nextBusStop=time+11;}
    if(stop){
      if(npc.s>=stop.at-.14&&npc.speed<.5)stop.leaveAt??=time+3.2+(npc.id%4)*.47;
      if(time<(stop.leaveAt??Infinity))return stop;
      npc.stop=null;npc.nextBusStop=time+25+npc.id%14;
    }
    if(time<npc.nextBusStop||npc.turn||r.limit>21||npc.s<9)return null;
    npc.nextBusStop=time+2.3;
    const at=npc.s+Math.max(17,npc.speed*npc.speed/5+5);
    if(at+16>(r.stop??r.length))return null;
    const box={collisionWidth:npc.bodyWidth,collisionLength:npc.bodyLength};
    for(const shift of [2.8,2.2,1.68,1.24].map(d=>d*roadside)){
      const x=r.x+r.fx*at-r.fz*shift,z=r.z+r.fz*at+r.fx*shift;
      const curb=course.data.getCell(x-r.fz*roadside*1.65,z+r.fx*roadside*1.65,true);
      if(curb!==1&&curb!==3&&curb!==4)continue;
      if(![2,7].includes(course.data.getCell(x,z,true))||course.blocked(x,z,r.yaw,box))continue;
      const empty=nearbyActors(npc,x,z).every(n=>!footprintsOverlap(x,z,r.yaw,npc,n));
      if(empty)return npc.stop={route:r,at,shift};
    }
    return null;
  }

  function blockPlayer(npc,x,z,yaw,player,time,fx,fz){
    const hit=vehicleOverlap(player,{...npc,x,z,yaw});
    if(!hit)return false;
    const before=vehicleOverlap(player,npc);
    if(before&&before.depth>hit.depth+.004)return false;
    if(player.panels&&time>=(npc.playerHitAt??0)&&npc.speed>1.7){
      const other=collidingActor(npc,player.x,player.z,player.yaw,fx*npc.speed,fz*npc.speed);
      resolveImpact(player,{mass:player.bodyMass??1550,wheelbase:player.bodyWheelbase??2.7},{...hit,other});
      npc.playerHitAt=time+.52;
    }
    npc.speed=Math.max(0,npc.speed-4.8);npc.braking=true;npc.vx=npc.vz=0;
    return true;
  }

  function directPursuit(npc,dt,player,time,emergency,nearby){
    const distance=Math.hypot(player.x-npc.x,player.z-npc.z);
    const box={collisionWidth:npc.bodyWidth*.94,collisionLength:npc.bodyLength*.93};
    if(!npc.direct&&(!emergency||distance>135))return null;
    const safe=(x,z,yaw)=>{
      const surface=course.data.getCell(x,z);
      return surface>0&&surface!==5&&surface!==8&&surface!==9&&surface!==10&&!course.blocked(x,z,yaw,box);
    };
    const lead=clamp(distance/Math.max(16,npc.speed)*.68,.15,1.55);
    const predictedYaw=Math.atan2(player.x+Math.sin(player.yaw)*player.v*lead-npc.x,player.z+Math.cos(player.yaw)*player.v*lead-npc.z);
    if(time>=(npc.directAt??0)||!emergency){
      npc.directAt=time+.18;
      npc.chaseHeading=null;
      if(emergency&&distance<170){
        const reach=Math.min(distance,Math.max(25,npc.speed*1.2));
        for(const offset of npc.direct?[0,-.30,.30,-.67,.67,-1,1,-1.55,1.55]:[0,-.17,.17]){
          const yaw=predictedYaw+offset,fx=Math.sin(yaw),fz=Math.cos(yaw);
          let clear=true;
          for(let d=3;d<=reach;d+=3){
            if(!safe(npc.x+fx*d,npc.z+fz*d,yaw)){clear=false;break;}
          }
          if(clear){npc.chaseHeading=yaw;break;}
        }
      }
      if(npc.chaseHeading===null&&!npc.direct)return null;
    }
    if(npc.chaseHeading==null){
      let nearest=null,gap=Infinity;
      for(const route of nearbyRoutes(npc.x,npc.z,1)){
        const t=clamp((npc.x-route.x)*route.fx+(npc.z-route.z)*route.fz,0,route.length);
        const x=route.x+route.fx*t,z=route.z+route.fz*t;
        const d=Math.hypot(x-npc.x,z-npc.z);
        if(d<gap&&d<19&&safe(x,z,route.yaw)){nearest={route,t,x,z};gap=d;}
      }
      if(nearest&&gap<1.55){
        Object.assign(npc,{route:nearest.route,s:nearest.t,direct:false,turn:null,planned:null,noExit:false,laneShift:0,directAt:time+.35});
        return true;
      }
      if(!nearest){npc.speed=0;npc.missing+=dt;return npc.missing<4;}
      npc.chaseHeading=Math.atan2(nearest.x-npc.x,nearest.z-npc.z);
    }
    npc.direct=true;
    const angle=wrapAngle(npc.chaseHeading-npc.yaw);
    const maximum=pursuitLevel===6?30:pursuitLevel>=3?35:28;
    const playerGap=distance-(npc.bodyLength+(player.bodyLength??4.7))*.5-(pursuitLevel===6?1.8:4.0);
    const desired=Math.min(maximum,Math.max(8,Math.abs(player.v)+4.5),
      5+maximum/(1+Math.abs(angle)*6),Math.sqrt(Math.max(0,playerGap)*8.4)+Math.abs(player.v)*.72);
    npc.speed=Math.max(0,npc.speed+clamp(desired-npc.speed,-13*dt,6.2*dt));
    const yaw=npc.yaw+clamp(angle,-dt*(1.86-npc.speed*.019),dt*(1.86-npc.speed*.019));
    const fx=Math.sin(yaw),fz=Math.cos(yaw);
    const x=npc.x+fx*npc.speed*dt,z=npc.z+fz*npc.speed*dt;
    if(!safe(x,z,yaw)){
      npc.speed=Math.max(0,npc.speed-16*dt);npc.yaw=yaw;npc.missing+=dt;npc.directAt=0;
      return npc.missing<5;
    }
    if(emergency&&blockPlayer(npc,x,z,yaw,player,time,fx,fz)){npc.yaw=yaw;return true;}
    const blocked=nearby.find(other=>footprintsOverlap(x,z,yaw,npc,other));
    if(blocked&&(blocked.police||pursuitLevel<6)){
      npc.speed=Math.max(0,npc.speed-14*dt);npc.chaseHeading=yaw+(npc.id%2?-.55:.55);npc.yaw=yaw;
      return true;
    }
    if(blocked&&time>=(npc.contactAt??0)){
      const kick=clamp(npc.speed*.56,3.5,12);
      blocked.kickX+=fx*kick;blocked.kickZ+=fz*kick;
      blocked.damage=clamp(blocked.damage+kick*.018,0,1);npc.contactAt=time+.35;npc.speed*=.79;
    }
    if(blocked){npc.speed*=.75;return true;}
    npc.braking=desired+1<npc.speed;npc.missing=0;npc.indicator=0;npc.turn=null;
    npc.vx=(x-npc.x)/dt;npc.vz=(z-npc.z)/dt;
    npc.x=x;npc.z=z;npc.yaw=yaw;npc.roll+=npc.speed*dt;
    return true;
  }

  function drive(npc,dt,player,time) {
    const route=npc.route,remain=route.length-npc.s;
    const lookahead=clamp(npc.speed*1.12+npc.speed*npc.speed/12,38,91);
    const nearby=nearbyActors(npc,npc.x,npc.z,lookahead+8).filter(other=>sameHeight(npc.y,other.y));
    const fx=Math.sin(npc.yaw),fz=Math.cos(npc.yaw);
    const playerNear=!player.airborne&&sameHeight(npc.y,player.road?.y);
    const pdx=player.x-npc.x,pdz=player.z-npc.z;
    const playerAlong=pdx*fx+pdz*fz,playerAcross=pdx*fz-pdz*fx;
    const playerVX=Math.sin(player.yaw)*player.v+Math.cos(player.yaw)*(player.lateral??0);
    const playerVZ=Math.cos(player.yaw)*player.v-Math.sin(player.yaw)*(player.lateral??0);
    const obstacles=playerNear?[{...player,vx:playerVX,vz:playerVZ},...nearby]:nearby;
    const closing=playerVX*fx+playerVZ*fz-npc.speed;
    const oncoming=playerNear&&playerAlong>0&&playerAlong<34&&Math.abs(playerAcross)<2.6&&closing<-8;
    const catching=playerNear&&playerAlong>-Math.min(100,17+closing*3.3)&&playerAlong<1.8&&Math.abs(playerAcross)<3.14&&closing>5.1;
    const emergency=npc.police&&pursuitLevel>0&&playerNear&&canSpot(course,npc,player);
    if(emergency||npc.direct){
      const result=directPursuit(npc,dt,player,time,emergency,nearby);
      if(result!==null)return result;
    }
    const ramming=emergency&&pursuitLevel===6&&!npc.turn&&playerAlong>0&&playerAlong<57&&Math.abs(playerAcross)<4.2;
    const yielding=!npc.police&&(oncoming||catching)&&!npc.turn&&remain>10;
    const roadside=(course.data.leftHandTraffic?-1:1);
    const respondingBehind=!npc.police&&pursuitLevel>0&&!npc.turn&&remain>7&&nearby.some(other=>{
      if(!other.police||other.retired!==undefined)return false;
      const dx=other.x-npc.x,dz=other.z-npc.z,along=dx*fx+dz*fz;
      return along<2&&along>-37&&Math.abs(dx*fz-dz*fx)<3.3&&Math.abs(wrapAngle(other.yaw-npc.yaw))<1;
    });
    const yieldLane=route.section.yieldTo;
    if((yielding||respondingBehind)&&!npc.pass&&yieldLane&&remain>(respondingBehind?12:22)&&time>=(npc.checkYield??0)){
      npc.checkYield=time+.4;
      if(laneClear(npc,route,yieldLane,obstacles)&&laneOpen(route,npc.s,yieldLane,npc,Math.min(32,remain-1)))
        npc.yieldUntil=time+3.6;
    }
    const holdingSide=yieldLane&&(time<npc.yieldUntil||Math.abs(npc.laneShift-yieldLane)<.45&&!laneClear(npc,route,0,obstacles));
    let targetShift=holdingSide?yieldLane:0;
    const busStop=npc.kind==='bus'?busService(npc,time,roadside):null;
    if(busStop)targetShift=busStop.shift;
    const stalled=npc.queueTime>3&&remain>23&&nearby.some(v=>v.route===route&&v.speed<.25&&v.s>npc.s&&v.s<npc.s+16&&!v.waitingRed);
    const canPass=!npc.police&&!npc.kind&&!npc.turn&&route.section.pass&&(remain>32||stalled)&&!holdingSide&&
      !yielding&&!respondingBehind&&(!signalAt.has(route)||(remain>45||stalled)&&signalColor(route,time)===GREEN);
    if(canPass||npc.pass)targetShift=passShift(npc,route,remain,nearby,obstacles,time,canPass)??targetShift;
    if(emergency&&!npc.turn&&remain>9){
      if(npc.tacticAt===undefined||time>=npc.tacticAt){
        npc.tacticAt=time+.18;
        const aim=ramming?clamp(-playerAcross+(playerVX*route.fz-playerVZ*route.fx)*-.16,-3.8,3.8):0;
        const available=[aim,0,-roadside*2.8,roadside*2.85,-roadside*4.3,roadside*4.3];
        const box={collisionWidth:npc.bodyWidth*.94,collisionLength:npc.bodyLength*.93};
        let best=Infinity,shift=0;
        for(const offset of available){
          let cost=Math.abs(offset-aim)*.38+Math.abs(npc.laneShift-offset)*.08;
          for(const ahead of [5,12,Math.min(remain-1,27)]){
            const position=npc.s+Math.min(ahead,remain-1);
            const x=route.x+route.fx*position-route.fz*offset,z=route.z+route.fz*position+route.fx*offset;
            const surface=course.data.getCell(x,z);
            if(!surface||surface===10||airside(x,z)||course.blocked(x,z,route.yaw,box)){cost+=32;continue;}
            if(surface!==2&&surface!==7)cost+=1.05;
            for(const car of nearby){
              const eta=clamp(ahead/Math.max(14,npc.speed),0,1.1);
              const dx=car.x+car.vx*eta-x,dz=car.z+car.vz*eta-z;
              if(Math.abs(dx*route.fx+dz*route.fz)<5.9&&Math.abs(dx*route.fz-dz*route.fx)<2.1)cost+=car.police?15:11;
            }
          }
          if(cost<best){shift=offset;best=cost;}
        }
        npc.tacticalShift=shift;
      }
      targetShift=npc.tacticalShift??0;
    }
    // Retry a temporary dead end once traffic clears or a new tile connects.
    if(!npc.turn&&remain<35&&(!npc.planned&&(!npc.noExit||time>=npc.replanAt)||emergency&&remain>10&&time>=(npc.replanAt??-Infinity))){
      npc.planned=chooseRoute(npc,player);
      npc.noExit=!npc.planned;
      npc.replanAt=time+(npc.noExit?1.5+.07*(npc.id%9):.38);
    }
    // Reconsider a blocked exit before entering the junction. Never replan mid-turn.
    if(!npc.turn&&npc.planned&&npc.speed<.85&&remain<27&&time>=(npc.rerouteAt??0)){
      npc.rerouteAt=time+2;
      if(npc.planned.blockedUntil>time||nearby.some(n=>n.route===npc.planned&&n.speed<1&&n.s<15&&Math.abs(n.laneShift)<2.15)){
        const alternative=chooseRoute(npc,player);
        if(alternative&&alternative.end!==route.start)npc.planned=alternative;
      }
    }
    const change=npc.planned?Math.abs(wrapAngle(npc.planned.yaw-route.yaw)):0;
    const turnStart=npc.planned?Math.min(change>.35?7.8:3.80,route.length*.40,npc.planned.length*.40):0;
    const nextLead=npc.planned?Math.min(6.8,npc.planned.length*.43):0;
    const waitForExit=!emergency&&!npc.turn&&npc.planned&&remain<29&&nearby.some(other=>other.route===npc.planned&&
      other.speed<2.8&&Math.abs(other.laneShift-npc.laneShift)<2.35&&other.s<nextLead+(npc.bodyLength+other.bodyLength)*.5+2.6);
    const junctionGap=Math.max(0,remain-turnStart-.40);
    if(!npc.turn){
      const shift=targetShift-npc.laneShift;
      const intent=Math.abs(shift)>.35?Math.sign(shift):change>.35?-Math.sign(wrapAngle(npc.planned.yaw-route.yaw)):0;
      if(intent!==npc.indicator){npc.indicator=intent;npc.signalSince=time;}
      if(!emergency&&Math.abs(shift)>.7&&time-npc.signalSince<.32)targetShift=npc.laneShift;
    }
    npc.indicatorOn=(time-(npc.signalSince??0))%.86<.42;
    if(playerNear&&Math.abs(playerAlong)<10&&Math.abs(playerAcross)<4.3&&Math.abs(player.v)>15&&Math.abs(closing)>6&&time-npc.hornAt>5.3){
      audio?.horn(npc.x,npc.z,player,.54+npc.tint*.11);npc.hornAt=time;
    }
    const pursuitSpeed=clamp(Math.max(route.limit*(1.18+pursuitLevel*.07),Math.abs(player.v)+4.7),0,pursuitLevel===6?32:39);
    let desired=(npc.police&&pursuitLevel?pursuitSpeed:trafficSpeed(route)*npc.desired)*(1-npc.damage*.28);
    if(!emergency)desired*=1-roadWetness*(route.limit>19?.19:.11);
    if(npc.kind)desired=Math.min(desired,npc.kind==='semi'?(route.highway?32:19):npc.kind==='bus'?(route.highway?26:16):22);
    if(busStop)desired=Math.min(desired,Math.sqrt(Math.max(0,busStop.at-npc.s)*4.8));
    if(oncoming&&yielding)desired*=.68;
    if(respondingBehind)desired*=.76;
    if(change>.38&&(npc.turn||remain<19)||npc.turn?.sharp)desired=Math.min(desired,change>1.1||npc.turn?.sharp?5.9:8.2);
    if(npc.noExit)desired=Math.min(desired,Math.sqrt(Math.max(0,remain-2.9)*5.5));
    const lineGap=(route.stop??route.length)-npc.bodyLength*.5-.55-npc.s;
    const signal=signalAt.has(route)?signalColor(route,time):GREEN;
    const heavy=npc.kind==='semi'||npc.kind==='bus';
    if(signal===YELLOW&&npc.yellowGo===undefined)npc.yellowGo=commitOnYellow(lineGap,npc.speed,roadWetness,heavy);
    if(signal!==YELLOW)npc.yellowGo=undefined;
    const stopAtLight=!emergency&&!npc.turn&&lineGap>=-.12&&(signal===RED||signal===YELLOW&&!npc.yellowGo);
    npc.waitingRed=stopAtLight;
    npc.queueTime=stopAtLight||npc.speed>.6?0:(npc.queueTime??0)+dt;
    if(stopAtLight)desired=Math.min(desired,Math.sqrt(Math.max(0,lineGap)*(heavy?5.4:7.2)*(1-roadWetness*.24)));
    if(waitForExit)desired=Math.min(desired,Math.sqrt(junctionGap*(5.5-roadWetness*.8)));
    if(npc.hold>0){npc.hold=Math.max(0,npc.hold-dt);desired=0;}
    let urgent=false;
    const changingLane=Math.abs(targetShift-npc.laneShift)>.25;
    const intendedShift=emergency||changingLane?clamp(targetShift-npc.laneShift,-1.3,1.3):0;
    for(const obj of obstacles){
      const dx=obj.x-npc.x,dz=obj.z-npc.z;
      if(Math.abs(dx)>lookahead||Math.abs(dz)>lookahead)continue;
      const ox=obj.vx,oz=obj.vz,isPlayer=obj===obstacles[0]&&playerNear;
      const along=dx*fx+dz*fz,across=dx*fz-dz*fx;
      const leadSpeed=ox*fx+oz*fz;
      const sameLane=Math.min(Math.abs(across),Math.abs(across+intendedShift))<(npc.bodyWidth+(obj.bodyWidth??1.93))*.51+.31;
      if(sameLane&&along>0&&along<lookahead){
        const gap=along-(npc.bodyLength+(obj.bodyLength??4.7))*.5-1.7-roadWetness*2.1;
        if(gap<Math.max(1.5,(npc.speed-Math.max(0,leadSpeed))**2/7.6))urgent=true;
        const keep=emergency&&pursuitLevel===6&&!isPlayer&&!obj.police?3.05:0;
        const stopping=Math.sqrt(Math.max(0,gap)*(6.1-roadWetness*1.1));
        const headway=(heavy?1.75:1.25)+(npc.desired-.76)*.39+roadWetness*.54;
        desired=Math.min(desired,emergency?Math.max(0,leadSpeed)+stopping+keep:followingSpeed(npc.speed,leadSpeed,gap,headway,heavy?2.9:3.8));
      }
      if(Math.abs(dx)>38||Math.abs(dz)>38)continue;
      const vx=ox-fx*npc.speed,vz=oz-fz*npc.speed;
      const travel=clamp(-(dx*vx+dz*vz)/(vx*vx+vz*vz+.1),0,2.05);
      const clearance=Math.hypot(dx+travel*vx,dz+travel*vz);
      const crossing=leadSpeed<.63*Math.hypot(ox,oz)||npc.turn||isPlayer;
      if(crossing&&travel>.14&&clearance<(emergency?2.65:4.23)&&along>-1.1&&Math.abs(across+intendedShift)<3.7){
        const yieldsAcross=!npc.turn&&npc.planned&&wrapAngle(npc.planned.yaw-route.yaw)*(course.data.leftHandTraffic?-1:1)>.38&&
          leadSpeed<-2&&Math.abs(across)<5;
        const contested=npc.queueTime>2&&obj.queueTime>2&&!obj.waitingRed&&!isPlayer;
        const priority=contested?(obj.queueTime>npc.queueTime||obj.queueTime===npc.queueTime&&obj.id<npc.id):isPlayer||yieldsAcross||!!obj.turn&&!npc.turn||
          Boolean(obj.turn)===Boolean(npc.turn)&&((obj.route?.priority??1)>(route.priority??1)||
          (obj.route?.priority??1)===(route.priority??1)&&obj.id<npc.id);
        if(priority)desired=Math.min(desired,Math.max(0,(travel-.64)*4.7));
      }
    }
    npc.braking=npc.speed>desired+.42;
    const accel=emergency?(ramming?11.4:8.6):heavy?1.28:2.2;
    const braking=heavy?5.8:9.0;
    const delta=desired-npc.speed;
    const hard=urgent||emergency||stopAtLight&&lineGap<npc.speed*npc.speed/6+1||waitForExit&&junctionGap<npc.speed*npc.speed/6+1;
    const request=clamp(delta*2.2,-(hard?braking:heavy?2.8:3.65)*(1-roadWetness*.2),accel);
    const prev=npc.accel??0;
    npc.accel=hard&&request<0?request:prev+clamp(request-prev,-8*dt,5*dt);
    npc.speed=Math.max(0,npc.speed+clamp(npc.accel*dt,Math.min(0,delta),Math.max(0,delta)));
    const advance=Math.min(npc.speed*dt,stopAtLight?Math.max(0,lineGap):Infinity,
      busStop?Math.max(0,busStop.at-npc.s):Infinity,waitForExit?junctionGap:Infinity);
    if(stopAtLight&&lineGap<=.042||waitForExit&&junctionGap<=.042){npc.speed=0;npc.braking=true;}
    let arc=npc.turn;
    if(!arc&&!stopAtLight&&!waitForExit&&npc.planned&&remain<=turnStart+advance){
      const next=npc.planned;
      const lead=nextLead;
      const aX=npc.x-npc.pushX,aZ=npc.z-npc.pushZ;
      const carry=change<.23&&next.section.count===route.section.count?
        clamp(targetShift,npc.laneShift-1,npc.laneShift+1):0;
      const endX=next.x+next.fx*lead-next.fz*carry,endZ=next.z+next.fz*lead+next.fx*carry;
      const junctionX=(route.x+route.fx*route.length+next.x)*.5,junctionZ=(route.z+route.fz*route.length+next.z)*.5;
      const base=Math.hypot(endX-aX,endZ-aZ);
      const arcLength=Math.max(1.3,(base+Math.hypot(junctionX-aX-route.fz*carry,junctionZ-aZ+route.fx*carry)+
        Math.hypot(endX-junctionX+route.fz*carry,endZ-junctionZ-route.fx*carry))*.5);
      arc={aX,aZ,junctionX:junctionX-route.fz*carry,junctionZ:junctionZ+route.fx*carry,endX,endZ,carry,next,lead,distance:0,length:arcLength,sharp:change>1.08};
    }
    let s=Math.min(route.length,npc.s+advance);
    let x=route.x+route.fx*s,z=route.z+route.fz*s,yaw=route.yaw,fraction=0,shift=npc.laneShift;
    if(arc){
      fraction=clamp((arc.distance+advance)/arc.length,0,1);
      const u=1-fraction,t=fraction;
      x=u*u*arc.aX+2*u*t*arc.junctionX+t*t*arc.endX;
      z=u*u*arc.aZ+2*u*t*arc.junctionZ+t*t*arc.endZ;
      yaw=Math.atan2(u*(arc.junctionX-arc.aX)+t*(arc.endX-arc.junctionX),
        u*(arc.junctionZ-arc.aZ)+t*(arc.endZ-arc.junctionZ));
    }else{
      const maxShift=Math.min(dt*(emergency?3.6:1.85),advance*.33);
      const step=clamp(targetShift-shift,-maxShift,maxShift);
      const next=shift+step;
      if(Math.abs(next)>.0001){
        const surface=course.data.getCell?.(x-route.fz*next,z+route.fx*next);
        if(surface===2||surface===7||route.level>0&&course.data.roadSurface?.(x-route.fz*next,z+route.fx*next,npc.y,yaw,route.level)||emergency&&(surface===1||surface===3||surface===4))shift=next;
      }else shift=next;
      x-=route.fz*shift;z+=route.fx*shift;
      yaw-=Math.atan2(shift-npc.laneShift,Math.max(.04,advance));
    }
    const pushX=clamp(npc.pushX*Math.exp(-.54*dt)+npc.kickX*dt,-3.5,3.5);
    const pushZ=clamp(npc.pushZ*Math.exp(-.54*dt)+npc.kickZ*dt,-3.5,3.5);
    npc.kickX*=Math.exp(-2.8*dt);npc.kickZ*=Math.exp(-2.8*dt);
    x+=pushX;z+=pushZ;
    const direction=wrapAngle(npc.yaw+wrapAngle(yaw-npc.yaw)*Math.min(1,dt*9.1));
    const obstacle=course.blocked(x,z,direction,{collisionWidth:npc.bodyWidth*.93,collisionLength:npc.bodyLength*.94,roadY:npc.y});
    if(!obstacle&&playerNear&&blockPlayer(npc,x,z,direction,player,time,fx,fz))return true;
    const occupied=nearby.find(obj=>footprintsOverlap(x,z,direction,npc,obj)&&
      (!footprintsOverlap(npc.x,npc.z,npc.yaw,npc,obj)||Math.hypot(x-obj.x,z-obj.z)<=Math.hypot(npc.x-obj.x,npc.z-obj.z)+.012));
    if(obstacle||occupied){
      if(!obstacle&&occupied!==player&&!occupied.police&&emergency&&pursuitLevel===6&&npc.speed>4&&time>=(npc.contactAt??0)){
        const impulse=clamp(npc.speed-Math.max(0,occupied.speed),2,13);
        occupied.kickX+=fx*impulse;occupied.kickZ+=fz*impulse;
        occupied.damage=clamp(occupied.damage+impulse*.017,0,1);
        npc.speed*=.79;npc.contactAt=time+.65;
      }
      npc.vx=npc.vz=0;npc.speed=Math.max(0,npc.speed-11*dt);npc.braking=true;
      npc.missing+=dt;
      if(obstacle){npc.pushX*=.86;npc.pushZ*=.86;if(npc.missing>1)(npc.turn?.next??route).blockedUntil=time+14;}
      return npc.missing<(npc.police?3.6:6.0)||Math.hypot(player.x-npc.x,player.z-npc.z)<(npc.police?35:95);
    }
    npc.missing=0;npc.pushX=pushX;npc.pushZ=pushZ;
    npc.lean=mix(npc.lean,clamp(-(shift-npc.laneShift)/dt*.022,-.08,.08),1-Math.exp(-8*dt));
    npc.laneShift=shift;
    npc.vx=(x-npc.x)/dt;npc.vz=(z-npc.z)/dt;
    npc.x=x;npc.z=z;npc.yaw=direction;
    npc.roll+=Math.hypot(x-npc.oldX,z-npc.oldZ);
    if(arc){
      if(fraction>=1){
        npc.route=arc.next;npc.s=arc.lead;npc.turn=null;npc.planned=null;npc.pass=null;npc.yellowGo=undefined;npc.noExit=false;npc.laneShift=arc.carry??0;
      }else{arc.distance+=advance;npc.turn=arc;}
    }else npc.s=s;
    return true;
  }

  function roadHeight(x,z,route){
    return course.data.roadSurface?.(x,z,undefined,route.yaw,route.level)?.y??course.data.getHeight(x,z);
  }
  function sameHeight(a,b){return !Number.isFinite(a)||!Number.isFinite(b)||Math.abs(a-b)<2.7;}
  function ride(npc,dt){
    const {x,z,yaw,route}=npc,sin=Math.sin(yaw),cos=Math.cos(yaw),l=assets[npc.model].size[2];
    const wheelbase=assets[npc.model].kind?l*.32:1.4,halfTrack=npc.bodyWidth*.38;
    const road=course.data.roadSurface?.(x,z,undefined,yaw,route.level);
    let h,slope,across;
    if(road){
      h=road.y;slope=road.slopeX*sin+road.slopeZ*cos;across=road.slopeX*cos-road.slopeZ*sin;
    }else{
      const front=roadHeight(x+sin*wheelbase,z+cos*wheelbase,route),rear=roadHeight(x-sin*wheelbase,z-cos*wheelbase,route);
      h=(front+rear)*.5;slope=(front-rear)/(wheelbase*2);
      across=(roadHeight(x+cos*halfTrack,z-sin*halfTrack,route)-roadHeight(x-cos*halfTrack,z+sin*halfTrack,route))/(halfTrack*2);
    }
    const blend=1-Math.exp(-dt*12);
    npc.y=mix(npc.y,h,blend);
    npc.pitch=mix(npc.pitch??0,-Math.atan(clamp(slope,-.43,.43)),blend);
    npc.bank=mix(npc.bank??0,Math.atan(clamp(across,-.18,.18))+(npc.lean??0),blend);
  }

  const interval=.05;
  let ready=false,acc=0,refresh=.4,rideStep=0;
  function crossedRed(player,time,airborne) {
    const before=previousPosition;
    previousPosition=airborne?null:{x:player.x,z:player.z};
    if(airborne||!before||time-lastRed<2)return false;
    const dx=player.x-before.x,dz=player.z-before.z;
    if(Math.hypot(dx,dz)>15)return false;
    for(const {route:r} of nearbyRoutes(player.x,player.z,1,signalBuckets)){
      if(signalColor(r,time)!==0||dx*r.fx+dz*r.fz<=0)continue;
      const along=(player.x-r.x)*r.fx+(player.z-r.z)*r.fz;
      const across=(player.x-r.x)*r.fz-(player.z-r.z)*r.fx;
      const stop=r.stop-(player.bodyLength??4.55)*.42;
      if(along>=stop&&along-dx*r.fx-dz*r.fz<stop&&Math.abs(across)<Math.min(2.2,r.width*.32)){
        lastRed=time;
        return true;
      }
    }
    return false;
  }

  function inSight(player){
    return npcs.some(n=>n.police&&!n.officerOut&&canSpot(course,n,player));
  }

  function update(dt,player,time,wanted=0,wet=0,patrol=false) {
    births=camera?3:Infinity;retirements=camera?3:Infinity;
    if(camera){
      camera.updateMatrixWorld();
      cone.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    while(quarantine.length){
      const n=quarantine.pop();
      if(passing===n)passing=null;
      for(const k of Object.keys(n))delete n[k];
      free.push(n);
    }
    clock=time;
    roadWetness=clamp(wet,0,1);
    pursuitLevel=wanted;
    if(wanted&&!player.airborne&&time-dispatchTime>.58){
      if(!lastSeen||inSight(player))lastSeen={...player};
      dispatch(lastSeen);dispatchTime=time;
    }
    if(!wanted){
      lastSeen=null;pursuitCosts.clear();dispatchTime=-Infinity;
      for(const n of npcs)if(n.police&&n.retired===undefined&&!patrol)n.retired=time;
    }else for(const n of npcs)if(n.police)n.retired=undefined;
    if(!ready){
      const slots=Math.min(countLimit-npcs.length,births);
      for(let i=0;i<slots;i++)pickSpawn(player,true);
      ready=!camera||npcs.length>=countLimit||births===3;
    }
    acc=Math.min(.18,acc+dt);refresh+=dt;
    while(acc>=interval){
      rideStep++;
      indexActors();
      for(let i=npcs.length-1;i>=0;i--){
        const n=npcs[i];
        n.patrol=!wanted;n.lightPhase=Math.floor(time*7+n.id)%2;
        n.oldSteer=n.wheelAngle;n.oldRoll=n.roll;n.oldX=n.x;n.oldZ=n.z;n.oldY=n.y;n.oldYaw=n.yaw;n.oldPitch=n.pitch;n.oldBank=n.bank;
        if(n.officerOut||n.entering||n.curbStop){n.speed=n.vx=n.vz=0;n.braking=true;continue;}
        if(Math.hypot(n.x-player.x,n.z-player.z)>510||n.retired!==undefined&&time-n.retired>8||!drive(n,interval,player,time)||airside(n.x,n.z,n.route.level)){
          if(!release(i)){n.speed=n.vx=n.vz=0;n.braking=true;}
        }
        else{
          const distance=n.roll-n.oldRoll;
          const angle=distance>.02?Math.atan(wrapAngle(n.yaw-n.oldYaw)*n.bodyLength*.6/distance):0;
          if(distance>.02){
            const rack=n.rack??=rackFor({id:n.carId});
            const tune=n.trafficTune??=trafficTune(n);
            n.wheelAngle=steerRack(rack,n.wheelAngle??0,clamp(angle/rack.lock,-1,1),rack.lock,
              Math.abs(n.speed),interval,tuneOptions.steering.choices[tune.steering].factor,0,'standard');
          }
          // Nearby contact stays at the physics rate. Stagger distant road
          // height probes and integrate the elapsed time in one sample.
          n.rideTime=(n.rideTime??0)+interval;
          // A catch-up frame can advance several steps before any of them
          // become visible. Sample the final pose once for distant vehicles.
          const close=Math.abs(n.x-player.x)+Math.abs(n.z-player.z)<85;
          if(!camera||close||acc<interval*2&&((rideStep+n.id)%4===0||n.rideTime>=interval*4)){
            ride(n,n.rideTime);n.rideTime=0;
          }
        }
      }
      acc-=interval;
    }
    if(refresh>.42){
      refresh=0;
      const police=npcs.filter(n=>n.police);
      const civilians=npcs.length-police.length;
      if(civilians>countLimit){
        const far=npcs.find(n=>!n.police&&!n.entering&&Math.hypot(n.x-player.x,n.z-player.z)>210);
        if(far)release(npcs.indexOf(far));
      }
      const response=wanted?responseSize[wanted]??0:patrol&&countLimit?1:0;
      if(regular.length&&(!player.airborne||wanted===6))for(let i=police.length;i<Math.min(response,police.length+(wanted===6?7:2));i++)pickSpawn(player,false,true);
      if(police.length>response){
        const departing=police.find(n=>Math.hypot(n.x-player.x,n.z-player.z)>135);
        if(departing)release(npcs.indexOf(departing));
      }
      if(!player.airborne||player.y-(course.data.getHeight?.(player.x,player.z)??0)<120)
        for(let i=0;i<Math.min(4,countLimit-civilians)&&npcs.length<max+responseSize[6];i++)pickSpawn(player,false);
    }
    if(wanted&&!player.airborne){
      const closest=npcs.find(n=>n.police&&time-n.hornAt>1.8&&Math.hypot(n.x-player.x,n.z-player.z)<120);
      if(closest){audio?.siren(closest.x,closest.z,player);closest.hornAt=time;}
    }
  }

  function contact(x,z,yaw,car,from) {
    const pose={x,z,yaw,collisionWidth:car.collisionWidth,collisionLength:car.collisionLength};
    for(const n of npcs){
      const radius=((car.collisionLength??4.6)+n.bodyLength)*.62+1;
      if(Math.abs(x-n.x)>radius||Math.abs(z-n.z)>radius||!sameHeight(n.y,from?.y))continue;
      const hit=vehicleOverlap(pose,n);
      if(!hit)continue;
      return {...hit,other:collidingActor(n,x,z,yaw)};
    }
    return null;
  }
  function collidingActor(n,x,z,yaw,vx=n.vx,vz=n.vz){
    return {
        id:n.id,mass:n.mass,vx,vz,police:n.police,
        applyImpulse(jx,jz,event){
          n.kickX+=clamp(jx/n.mass,-12,12);n.kickZ+=clamp(jz/n.mass,-12,12);
          n.speed*=Math.max(.20,1-event.speed*.035);
          n.damage=clamp(n.damage+event.speed*.024,0,1);
          n.hold=Math.min(2.4,n.hold+event.speed*.12);
          if(!n.police&&event.speed>2.8&&clock-n.hornAt>4){audio?.horn(n.x,n.z,{x,z,yaw},.61);n.hornAt=clock;}
        },
      };
  }
  const pathEdges=new WeakMap();
  let lastLane=null,passing=null;
  function scan(player,trip=null,assist=null){
    const fx=Math.sin(player.yaw),fz=Math.cos(player.yaw),body=player.bodyLength??4.7,wide=player.bodyWidth??1.9;
    const path=trip?.drivePath,index=trip?.driveIndex??0;
    let preferred=null;
    if(path){
      if(!pathEdges.has(path)){
        const order=new Map();
        for(let i=0;i<path.length;i++){
          const a=path[i-1],b=path[i];
          if(b.from!==undefined)order.set(b.from*1048576+b.to,i);
          if(a?.id!==undefined&&b.id!==undefined)order.set(a.id*1048576+b.id,i);
        }
        pathEdges.set(path,order);
      }
      preferred=pathEdges.get(path);
    }
    const rank=route=>preferred?.get(route.start*1048576+route.end)??Infinity;
    const onTrip=route=>{const i=rank(route);return i>=index-2&&i<=index+24;};
    const contenders=nearbyRoutes(player.x,player.z,1);
    let matched=null,progress=0,offset=0,best=Infinity;
    for(const r of contenders){
      if(player.road?.level!==undefined&&r.level!==undefined&&r.level!==player.road.level&&
        !sameHeight(roadHeight(player.x,player.z,r),player.road.y))continue;
      const alignment=r.fx*fx+r.fz*fz;
      const recover=assist?.seek&&(lastLane?.route===r||onTrip(r)||alignment>.5);
      if(!recover&&alignment<(path?.length ? .15 : .76))continue;
      const dx=player.x-r.x,dz=player.z-r.z,t=dx*r.fx+dz*r.fz;
      const along=clamp(t,0,r.length),across=dx*r.fz-dz*r.fx;
      const gap=Math.hypot(t-along,across);
      if(gap>(recover?17:Math.max(r.highway?5.2:4.8,r.section.pitch+.85)))continue;
      const cost=gap+(1-alignment)*(path?4:7)-(onTrip(r)?3.6:0)-
        (r===lastLane?.route&&t<r.length+1?.72:0);
      if(cost>=best)continue;
      best=cost;matched=r;progress=along;offset=across;
    }

    const enabled=assist?.active&&!player.manualSignal;
    if(!enabled||!matched||!matched.section.pass||Math.abs(matched.section.pass-(passing?.shift??0))>.4)passing=null;
    let lane=null;
    const corridor=[];
    if(matched){
      const speed=Math.max(0,player.v),look=passing&&speed<6?3.1+speed*.6:clamp(5+speed*.63,6.7,48);
      const distanceLimit=Math.max(95,speed*1.4+speed*speed/7+25);
      let r=matched,traveled=-progress,target=null,minimum=Infinity,stop=Infinity,turn=0,turnDistance=Infinity;
      let previous=null,validTrip=onTrip(r),bendId=null;
      for(let i=0;i<38&&traveled<distanceLimit;i++){
        corridor.push({route:r,traveled});
        if(signalAt.has(r)&&signalColor(r,clock)!==GREEN){
          const gap=traveled+r.stop-body*.5-.62;
          if(gap>=-.6&&(signalColor(r,clock)===RED||!commitOnYellow(gap,speed,roadWetness,body>6)))stop=Math.min(stop,Math.max(0,gap));
        }
        if(!target&&traveled+r.length>=look)target={r,t:look-traveled};
        let next=null,choice=Infinity;
        for(const option of adjacent.get(r.end)??[]){
          if(option.end===r.start||option===previous)continue;
          const angle=Math.abs(wrapAngle(option.yaw-r.yaw));
          const intended=onTrip(option);
          if(angle>(intended?2.07:r.highway?.71:.94))continue;
          const disconnect=r.highway&&!option.highway?.68:0;
          const cost=angle+disconnect-(intended?2.8:0);
          if(cost<choice){choice=cost;next=option;}
        }
        traveled+=r.length;
        if(!next){
          if(traveled<look)target={r,t:r.length};
          minimum=Math.min(minimum,Math.sqrt(Math.max(0,traveled-2)*6));
          break;
        }
        const angle=wrapAngle(next.yaw-r.yaw);
        const aligned=onTrip(next);
        validTrip||=aligned;
        if(Math.abs(angle)>.115){
          const radius=clamp(Math.min(r.length,next.length)*.30/Math.abs(angle),5.1,62);
          const cap=Math.sqrt(radius*(roadWetness>.40?2.25:3.1));
          minimum=Math.min(minimum,Math.sqrt(cap*cap+6.4*Math.max(0,traveled-5-(assist?.tier||0)*speed*.14)));
          if(turnDistance===Infinity){turn=angle;turnDistance=traveled;bendId=r.end;}
          if(Math.abs(angle)>.47&&traveled<look&&corridor.length<6){
            target={r:next,t:clamp(look-traveled,3.5,Math.min(8,next.length))};
          }
        }
        previous=r;r=next;
      }
      const aimAt=target??{r:matched,t:matched.length};
      const enhanced=assist?.enhanced,shift=matched.section.pass;
      const distance=enhanced?Math.max(42,speed*2.8):Math.max(48,speed*3.3);
      const occupants=enabled&&shift?nearbyActors(null,player.x,player.z,Math.max(95,distance)).filter(n=>sameHeight(n.y,player.road?.y)):[];
      const free=to=>gapAvailable(matched,progress,to,speed,player,occupants);
      const clearRun=enabled&&shift&&stop>distance&&turnDistance>distance&&traveled>=distance&&corridor.every(({route:r,traveled:d})=>
        d>distance||Math.abs(r.section.pass-shift)<.4&&Math.abs(wrapAngle(r.yaw-matched.yaw))<.22&&
        laneOpen(r,Math.max(0,-d),shift,player,Math.min(r.length-Math.max(0,-d),distance)));
      if(passing){
        const n=passing.leader,behind=(player.x-n.x)*matched.fx+(player.z-n.z)*matched.fz;
        if((!clearRun||n.removedThisStep||behind>(body+n.bodyLength)*.5+7||clock>passing.until)&&free(0))passing=null;
      }else if(enabled&&clearRun&&(speed>3||assist?.recovering||assist.target>5)&&free(shift)){
        let leader=null,nearest=Math.min(distance,enhanced?Math.max(46,speed*2.72):Math.max(36,speed*2.1));
        for(const n of occupants){
          const dx=n.x-player.x,dz=n.z-player.z,ahead=dx*matched.fx+dz*matched.fz;
          if(ahead<(body+n.bodyLength)*.5+(speed<3?4.6:1)||ahead>=nearest||Math.abs(dx*matched.fz-dz*matched.fx+offset)>1.7||n.turn||
             Math.abs(wrapAngle(n.yaw-matched.yaw))>.44||n.speed+(enhanced?1.1:2.1)>=assist.target)continue;
          leader=n;nearest=ahead;
        }
        if(leader)passing={leader,shift,until:clock+clamp(4+(nearest+body+8)/Math.max(2,assist.target-leader.speed),10,21)};
      }
      const goal=passing?.shift??0;
      const actual=-offset;
      // Bound the lateral target to prevent a snap when leaving the passing lane.
      const lateralReach=look*(Math.abs(offset)>4.35&&!passing ? .21 : speed<6?.75:enhanced?.145:.125);
      const aimShift=actual+clamp(goal-actual,-lateralReach,lateralReach);
      const x=aimAt.r.x+aimAt.r.fx*aimAt.t-player.x-aimAt.r.fz*aimShift,z=aimAt.r.z+aimAt.r.fz*aimAt.t-player.z+aimAt.r.fx*aimShift;
      lane={yaw:matched.yaw,offset,limit:matched.limit,highway:matched.highway,connector:matched.connector,
        aim:Math.hypot(x,z)>1?Math.atan2(x,z):matched.yaw,curveSpeed:minimum,stopGap:stop,onTrip:validTrip,
        turn,turnDistance,bendId,goal,escape:!!(clearRun&&free(shift)),passing:!!passing,
        preview:corridor.slice(0,14).map(({route:r})=>[r.x+r.fx*r.length-r.fz*goal,r.z+r.fz*r.length+r.fx*goal])};
      lastLane={route:matched};
    }else lastLane=null;

    let lead=null,left=false,right=false;
    for(const n of npcs){
      if(!sameHeight(n.y,player.road?.y))continue;
      const dx=n.x-player.x,dz=n.z-player.z;
      if(Math.abs(dx)>155||Math.abs(dz)>155)continue;
      const along=dx*fx+dz*fz,across=dx*fz-dz*fx,rel=n.vx*fx+n.vz*fz;
      const margin=(body+n.bodyLength)*.5;
      const lateralLimit=Math.max(1.2,(wide+n.bodyWidth)*.5+.28);
      let gap=Infinity,velocity=rel;
      if(!matched&&Math.abs(across)<lateralLimit&&rel>-5)gap=along-margin;
      for(const {route:r,traveled} of corridor){
        const px=n.x-r.x,pz=n.z-r.z,t=px*r.fx+pz*r.fz;
        const lateral=pz*r.fx-px*r.fz;
        const target=lane.goal;
        // Cover both lanes until the rear corners have cleared the lead vehicle.
        const actual=clamp(-offset,-4,4);
        if(t< -1.2||t>r.length+2.5||lateral<Math.min(actual,target)-lateralLimit||lateral>Math.max(actual,target)+lateralLimit)continue;
        const projected=n.vx*r.fx+n.vz*r.fz;
        const candidate=traveled+t-margin;
        if(projected< -5||candidate< -1.8||candidate>=gap)continue;
        gap=candidate;velocity=projected;
      }
      if(gap>=-1.8&&gap<(lead?.gap??150)&&along>0)lead={gap:Math.max(0,gap),speed:Math.max(0,velocity),passTarget:passing?.leader===n,from:n.route?.start,to:n.route?.end};
      if(along>-margin-5&&along<margin+.75&&Math.abs(across)>lateralLimit&&Math.abs(across)<5.1){
        if(across>0)left=true;else right=true;
      }
    }
    // Sweep the car's collision volume along the route, blending the first
    // few metres from its actual position. Sample each deck at its own height.
    if(enabled&&lane&&course.blocked){
      const speed=Math.max(0,player.v),range=clamp(12+speed*.62+speed*speed/10,14,150);
      const box={collisionWidth:wide*.92,collisionLength:body,roadY:player.road?.y};
      let segment=0;
      for(let d=body*.57;d<Math.min(range,lead?.gap??Infinity,lane.stopGap);d+=Math.max(1.7,body*.68)){
        while(segment<corridor.length&&corridor[segment].traveled+corridor[segment].route.length<d)segment++;
        if(!corridor[segment])break;
        const {route:r,traveled}=corridor[segment],along=d-traveled;
        const shift=mix(-lane.offset,lane.goal,clamp(d/(8+speed*.7),0,1));
        const x=r.x+r.fx*along-r.fz*shift,z=r.z+r.fz*along+r.fx*shift;
        box.roadY=roadHeight(x,z,r);
        if(course.blocked(x,z,r.yaw,box)){
          lead={gap:Math.max(0,d-body*.53),speed:0,obstacle:true,from:r.start,to:r.end};break;
        }
      }
    }
    if(lane?.stopGap<(lead?.gap??Infinity))lead={gap:lane.stopGap,speed:0,signal:true};
    return {lead,left,right,lane};
  }
  return {releaseSignals:renderSignals.release,get cars(){return npcs;},take(n){const i=npcs.indexOf(n);if(i<0)return false;npcs.splice(i,1);n.removedThisStep=true;
    // Ownership goes to the player. Replace the slot, never recycle a live reference.
    free.push({});return true;},density(scale){countLimit=assets.length?Math.round(max*scale*scale):0;},update,crossedRed,inSight,scan,render(player,dark,camera,borrowed){
      if(borrowed)npcs.push(borrowed);
      try{renderPool(npcs,player,Math.min(1,acc/interval),dark,camera);}
      finally{if(borrowed)npcs.pop();}renderSignals(player,clock,dark);},contact,
    transferTo(next){next.restore?.(npcs,serial,passing);},
    restore(previous,nextSerial,priorPass){
      passing=priorPass;
      for(const npc of previous){
        const route=routeByKey.get(npc.route.id);
        if(!route)continue;
        npc.route=route;
        if(npc.planned)npc.planned=routeByKey.get(npc.planned.id)??null;
        if(npc.turn){
          const exit=routeByKey.get(npc.turn.next.id);
          if(exit)npc.turn.next=exit;else npc.turn=null;
        }
        npcs.push(npc);
      }
      ready=npcs.length>0;serial=nextSerial;
    },
    reset(){quarantine.push(...npcs);npcs.length=0;ready=false;acc=0;refresh=.4;previousPosition=null;lastLane=passing=null;lastRed=dispatchTime=-Infinity;pursuitCosts.clear();},get count(){return npcs.length;}};
}
