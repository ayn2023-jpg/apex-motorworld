import * as THREE from './vendor/three.module.js';
import { makeMirrors } from './mirrors.js?v=19';
import { integrateSignals } from './model-surfaces.js';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';
import { clamp } from './data.js';
import { glassWeather } from './windscreen.js?v=17';
import { cabinStyle, finishCabin, buildConsole } from './cabin.js?v=32';
import { steeringWheel } from './vehicle-cockpits.js?v=31';
import { commercialTraffic } from './commercial-traffic.js?v=26';
import { toMph } from './economy.js';
import { normalizeTune, tuneOptions } from './tuning.js?v=29';
import {importedCommercial} from './imported-vehicles.js?v=31';

import {makeBodyDamage} from './body-damage.js?v=28';
import {wheelContactRig} from './wheel-contact.js?v=28';

const carDirectory=new URL('./assets/cars/',import.meta.url);
async function loadCarModel(loader,name){
  const response=await fetch(new URL(name+'.glb.gz',carDirectory));
  if(!response.ok)throw new Error('Could not load car model '+name);
  let bytes=await response.arrayBuffer();
  const magic=new Uint8Array(bytes,0,2);
  if(magic[0]===31&&magic[1]===139){
    bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  return loader.parseAsync(bytes,carDirectory.href);
}
const cockpitMaterials=/^(trim|skin|seat|carpet|headliner|belt|pedal|screen|speaker|plastic|piano|seal|frit|glass|carbon|mirror)/i;
const black=new THREE.Color(0x17191c);
const hudCanvasSize=[768,240];

function rigWheels(gltf,custom,allowMissing=false) {
  const wheels=[];
  const {scene}=gltf;
  scene.updateMatrixWorld(true);
  for(const name of ['FL','FR','RL','RR']) {
    const front=name[0]==='F';
    const mesh=scene.getObjectByName((custom?'Sport_Wheel_':'Wheel_')+name);
    if(!mesh){if(allowMissing)continue;throw new Error('Model lacks wheel '+name);}
    const pivot=new THREE.Group();
    const spinner=new THREE.Group();
    if(custom) {
      pivot.position.set(name[1]==='L'?.90:-.90,front?.365:.38,front?1.35:-1.535);
      scene.add(pivot);
      pivot.add(spinner);
      scene.updateMatrixWorld(true);
      spinner.attach(mesh);
    } else {
      const parent=mesh.parent;
      pivot.position.copy(mesh.position);
      parent.add(pivot);
      pivot.add(spinner);
      mesh.position.set(0,0,0);
      spinner.add(mesh);
    }
    wheels.push({pivot,spin:spinner,front,side:name[1]==='L'?1:-1});
  }
  return wheels;
}

function fitCar(scene) {
  const bbox=new THREE.Box3().setFromObject(scene);
  return {width:bbox.max.x-bbox.min.x, length:bbox.max.z-bbox.min.z, height:bbox.max.y-bbox.min.y,bbox};
}

function makeDisplay(style) {
  const bitmap=document.createElement('canvas');
  [bitmap.width,bitmap.height]=hudCanvasSize.map(n=>n*2.5);
  const ctx=bitmap.getContext('2d');ctx.scale(2.5,2.5);
  const texture=new THREE.CanvasTexture(bitmap);
  texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=8;
  const mat=new THREE.MeshBasicMaterial({map:texture,toneMapped:false});
  const display=new THREE.Mesh(new THREE.PlaneGeometry(style.face==='panoramic'?.362:.304,style.face==='single'?.113:.096),mat);
  display.rotation.y=Math.PI;
  display.rotation.x=-.12;
  let last=-1;
  function draw(state,redline,isMph,time) {
    if(time>=last&&time-last<.055) return;
    last=time;
    const [w,h]=hudCanvasSize;
    const gradient=ctx.createLinearGradient(0,0,0,h);
    gradient.addColorStop(0,style.premium?'#342b3b':'#18232c');gradient.addColorStop(1,'#0a1014');
    ctx.fillStyle=gradient;ctx.fillRect(0,0,w,h);
    const speed=Math.round(Math.hypot(state.v,state.lateral??0)*(isMph?toMph:3.6));
    const rpm=clamp(state.rpm/redline,0,1),gear=state.parked?'P':state.gear<0?'R':String(state.gear);
    ctx.textAlign='center';ctx.textBaseline='middle';
    const ink=state.rpm>redline*.89?'#ff5945':style.accent;
    function gauge(x,y,r,value,label,number){
      ctx.lineWidth=4;ctx.strokeStyle='#3b4851';ctx.beginPath();ctx.arc(x,y,r,Math.PI*.76,Math.PI*2.24);ctx.stroke();
      ctx.strokeStyle=ink;ctx.lineWidth=7;ctx.beginPath();ctx.arc(x,y,r,Math.PI*.76,Math.PI*(.76+1.48*value));ctx.stroke();
      for(let i=0;i<=12;i++){
        const a=Math.PI*(.76+i*1.48/12);ctx.lineWidth=i%3===0?3:1;ctx.strokeStyle='#bfcbd4';
        ctx.beginPath();ctx.moveTo(x+Math.cos(a)*(r-5),y+Math.sin(a)*(r-5));ctx.lineTo(x+Math.cos(a)*(r-16),y+Math.sin(a)*(r-16));ctx.stroke();
      }
      const a=Math.PI*(.76+1.48*value);ctx.strokeStyle=ink;ctx.lineWidth=4;
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+Math.cos(a)*(r-20),y+Math.sin(a)*(r-20));ctx.stroke();
      ctx.font='600 19px sans-serif';ctx.fillStyle='#bec5cd';ctx.fillText(label,x,y+43);
      ctx.font='600 39px sans-serif';ctx.fillStyle='#edf6fa';ctx.fillText(number,x,y+68);
    }
    if(style.face==='single'){
      gauge(211,120,89,rpm,'×1000 RPM',(state.rpm/1000).toFixed(1));
      ctx.fillStyle='#eef7ff';ctx.font='750 76px sans-serif';ctx.fillText(speed,573,116);
      ctx.fillStyle='#a9bcc8';ctx.font='600 21px sans-serif';ctx.fillText(isMph?'MPH':'KM/H',573,176);
    }else if(style.face==='classic'||style.face==='touring'){
      gauge(190,115,82,clamp(speed/(isMph?200:320),0,1),isMph?'MPH':'KM/H',speed);
      gauge(578,115,82,rpm,'×1000 RPM',(state.rpm/1000).toFixed(1));
    }else{
      ctx.fillStyle='#313f47';ctx.fillRect(90,28,588,10);
      if(style.face==='sport'){
        for(let i=0;i<25;i++){ctx.fillStyle=i<25*rpm?ink:'#313f47';ctx.fillRect(90+24*i,28,19,11);}
      }else{ctx.fillStyle=ink;ctx.fillRect(90,28,588*rpm,10);}
      ctx.fillStyle='#eef7ff';ctx.font='600 104px sans-serif';ctx.fillText(speed,225,122);
      ctx.fillStyle='#a9bcc8';ctx.font='600 24px sans-serif';ctx.fillText(isMph?'MPH':'KM/H',225,192);
      ctx.fillText(style.face==='digital'?'POWER':'REV / MIN',555,187);
      ctx.font='600 56px sans-serif';ctx.fillText(style.face==='digital'?Math.round(rpm*100)+'%':Math.round(state.rpm),555,117);
    }
    const aids=state.driverAssist,sys=state.systems;
    const indicators=[
      [state.fuel<.13,'LOW FUEL',384,165,'#ffc07e'],
      [state.snow>.12,'❄',514,31,'#a7e6ff'],
      [state.headlights,'LIGHTS',248,31,'#8dfaca'],
      [state.signalOn&&(state.signal===-1||state.signal===2),'◀',33,52,'#75f8ba'],
      [state.signalOn&&(state.signal===1||state.signal===2),'▶',735,52,'#75f8ba'],
      [aids?.left,'BSM',52,201,'#ffc07e'],[aids?.right,'BSM',716,201,'#ffc07e'],
      [aids?.aeb==='Braking','BRAKE',384,25,'#ff715c'],
      [aids?.cruise&&aids.cruise!=='Off','ACC',300,208,'#86e8d2'],
      [aids?.lane==='Holding','LKA',464,208,'#86e8d2'],
    ];
    ctx.font='750 17px sans-serif';
    for(const [active,icon,x,y,color] of indicators)if(active){ctx.fillStyle=color;ctx.fillText(icon,x,y);}
    ctx.fillStyle=state.absActive?'#ffd685':ink;ctx.font='600 22px sans-serif';
    ctx.fillText(state.absActive?'ABS':sys?.powertrain>.30?'CHECK ENGINE':sys&&Math.max(sys.frontLeft,sys.frontRight,sys.rearLeft,sys.rearRight)>.21?'SUSPENSION':'GEAR',384,70,111);
    ctx.fillStyle='#f5f8f9';ctx.font='600 57px sans-serif';ctx.fillText(gear,384,125);
    ctx.fillStyle='#9badb9';ctx.font='600 18px sans-serif';
    ctx.fillText(`${(state.fuelAmount??0).toFixed(1)} ${state.fuelUnit??'gal'}`,384,201);
    if(state.efficiency!=null)ctx.fillText(`${state.efficiency.toFixed(1)} ${state.rateUnit}`,384,225);
    texture.needsUpdate=true;
  }
  return {display,draw};
}

function addCabinTrim(mount,wheel,size,style){
  const trim=new THREE.Group();trim.visible=false;mount.add(trim);
  const cabinLight=new THREE.PointLight(style.premium?0xffe1c1:0xd5e7ff,0,.94,2);
  cabinLight.position.set(wheel.x*.50,Math.min(size.height-.11,wheel.y+.43),wheel.z-.31);trim.add(cabinLight);
  const bright=new THREE.MeshBasicMaterial({color:style.accent,toneMapped:false});
  const metal=new THREE.MeshStandardMaterial({color:style.starlight?0x9e7c5d:0x828f96,roughness:.29,metalness:.66});
  const leather=new THREE.MeshStandardMaterial({color:style.leather,roughness:.60});
  function piece(w,h,d,x,y,z,material){
    const part=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);part.position.set(x,y,z);trim.add(part);return part;
  }
  const x=-size.width*.235,y=wheel.y+.008,z=wheel.z+.29;
  if(style.premium){
    piece(size.width*.31,.047,.037,x,y,z,leather);
    piece(size.width*.32,.008,.027,x,y+.023,z-.008,metal);
    piece(size.width*.32,.003,.004,x,y+.016,z-.026,bright);
  }else{
    const bezel=new THREE.Mesh(new THREE.TorusGeometry(.033,.0036,7,20),metal);
    bezel.position.set(x,y-.01,z);trim.add(bezel);
    for(let i=0;i<3;i++)piece(.048,.003,.009,x,y-.025+i*.011,z,metal);
  }
  if(style.starlight){
    const stars=[];
    for(let i=0;i<172;i++){
      const u=(i*.61803398875)%1,v=(i*.41421356237)%1;
      stars.push((u-.5)*size.width*.68,size.height-.10-Math.abs(u-.5)*.085,wheel.z+.18-v*1.48);
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(stars,3));
    trim.add(new THREE.Points(geometry,new THREE.PointsMaterial({color:0xffe0ae,size:.004,toneMapped:false})));
  }
  return {trim,cabinLight};
}

function applyInstruments(screen,material,media,wheelX) {
  const geometry=screen.geometry;
  const position=geometry.getAttribute('position');
  const links=Array.from({length:position.count},()=>new Set());
  const triangles=geometry.index;
  const count=triangles?.count??position.count;
  for(let i=0;i<count;i+=3) {
    const ids=[0,1,2].map(j=>triangles?triangles.getX(i+j):i+j);
    for(const a of ids) for(const b of ids) links[a].add(b);
  }
  const done=new Set(),uvs=new Float32Array(position.count*2),layout=new Uint8Array(position.count),point=new THREE.Vector3();
  const towardDriver=new THREE.Vector3(0,.007,-.036).applyMatrix3(new THREE.Matrix3().setFromMatrix4(screen.matrixWorld).invert());
  let embedded=false;
  for(let i=0;i<position.count;i++) {
    if(done.has(i)) continue;
    const island=[i];
    done.add(i);
    for(const v of island) for(const next of links[v]) {
      if(!done.has(next)) {done.add(next);island.push(next);}
    }
    const xs=island.map(j=>position.getX(j)),ys=island.map(j=>position.getY(j));
    const l=Math.min(...xs),r=Math.max(...xs),b=Math.min(...ys),t=Math.max(...ys);
    point.set((l+r)/2,(b+t)/2,position.getZ(i)).applyMatrix4(screen.matrixWorld);
    const isMedia=Math.abs(wheelX)>.12&&Math.abs(point.x)<Math.abs(wheelX)*.63;
    embedded||=isMedia;
    if(isMedia&&r-l>.05&&t-b>.025){
      const worldScale=screen.getWorldScale(new THREE.Vector3());
      media.userData.aspect=(r-l)*1.09*worldScale.x/((t-b)*1.12*worldScale.y);
    }
    for(const j of island) {
      uvs[j*2]=(r-position.getX(j))/Math.max(.001,r-l);
      uvs[j*2+1]=(position.getY(j)-b)/Math.max(.001,t-b);
      layout[j]=Number(isMedia);
      if(isMedia&&media.visible){
        position.setX(j,(l+r)*.5+(position.getX(j)-(l+r)*.5)*1.09+towardDriver.x);
        position.setY(j,(b+t)*.5+(position.getY(j)-(b+t)*.5)*1.12+towardDriver.y);
        position.setZ(j,position.getZ(j)+towardDriver.z);
      }
    }
  }
  geometry.setAttribute('uv',new THREE.BufferAttribute(uvs,2));
  if(embedded){position.needsUpdate=true;geometry.computeBoundingSphere();}
  for(const map of new Set([screen.material.map,screen.material.emissiveMap])) map?.dispose();
  screen.material.dispose();
  if(!embedded){screen.material=material;return false;}
  geometry.clearGroups();
  let start=0,previous=layout[triangles?triangles.getX(0):0];
  for(let i=3;i<=count;i+=3){
    const role=i<count?layout[triangles?triangles.getX(i):i]:-1;
    if(role===previous)continue;
    geometry.addGroup(start,i-start,previous);start=i;previous=role;
  }
  screen.material=[material,media];
  return true;
}

function windshield(scene,eye,roof,size) {
  scene.updateMatrixWorld(true);
  const point=new THREE.Vector3(),knots=[];
  scene.traverse(o=>{
    if(!o.isMesh||!/^Glass$/i.test(o.material?.name))return;
    const p=o.geometry.getAttribute('position');
    if(!p)return;
    for(let i=0;i<p.count;i++){
      point.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld);
      if(Math.abs(point.x)<.65&&point.y>eye.y-.23&&point.z>eye.z+.35)knots.push(point.clone());
    }
  });
  const low=knots.reduce((best,p)=>p.z>best.z?p:best,new THREE.Vector3(0,eye.y-.22,eye.z+1.06));
  const high=knots.reduce((best,p)=>p.y>best.y?p:best,new THREE.Vector3(0,roof-.105,eye.z+.49));
  const start=new THREE.Vector3(0,Math.max(eye.y-.31,low.y-.026),low.z);
  const finish=new THREE.Vector3(0,Math.max(start.y+.47,high.y),Math.min(start.z-.16,high.z));
  return glassWeather(start,finish,clamp(size.width*.83,1.35,1.77));
}

function paintGlb(group,custom,local=false) {
  const factory=new Map(),panelNames=local?/paint|bodywork|^body(?:[._-]|$)/i:/^Paint(?:_|$)/i,rimNames=/^Alloy|^Cap$|^Rim/i;
  const transformed=new Map();
  const paint={value:new THREE.Color('white')},rim={value:new THREE.Color('white')};
  const switches={value:new THREE.Vector2(0,0)};
  if(custom) group.traverse(o=>{
    if(!o.isMesh||!/^CarGeo|^Sport_Wheel_/.test(o.name))return;
    const isWheel=o.name.startsWith('Sport_Wheel_');
    const original=o.material;
    let m=transformed.get(isWheel);
    if(!m){
      m=original.clone();
      m.onBeforeCompile=shader=>{
        Object.assign(shader.uniforms,{customPaint:paint,customRim:rim,recolor:switches});
        shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
          varying vec3 vPanel;
        `).replace('#include <begin_vertex>',`#include <begin_vertex>
          vPanel=position;
        `);
        shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
          varying vec3 vPanel;
          uniform vec3 customPaint;
          uniform vec3 customRim;
          uniform vec2 recolor;
        `).replace('#include <color_fragment>',`#include <color_fragment>
          ${isWheel?`
            float axle=vPanel.y>0.?135.:-153.;
            float rr=length(vec2(vPanel.y-axle,vPanel.z+37.));
            float wheelColor=smoothstep(89.,99.,abs(vPanel.x))*(1.-smoothstep(23.,30.,rr));
            diffuseColor.rgb=mix(diffuseColor.rgb,customRim*(.40+diffuseColor.rgb*1.9),wheelColor*recolor.y*.84);
          `:`
            float outside=smoothstep(57.,83.,abs(vPanel.x));
            float cover=smoothstep(73.,108.,abs(vPanel.y));
            float body=max(outside,cover)*smoothstep(19.,47.,-vPanel.z);
            float lampZone=smoothstep(195.,257.,abs(vPanel.y))*smoothstep(57.,88.,abs(vPanel.x));
            float cabin=(1.-smoothstep(78.,110.,abs(vPanel.y+7.)))*smoothstep(72.,91.,-vPanel.z);
            float detail=clamp(.62+dot(diffuseColor.rgb,vec3(.2126,.7152,.0722))*3.0,0.,1.30);
            float selectedPaint=body*(1.-max(lampZone*.83,cabin))*recolor.x;
            diffuseColor.rgb=mix(diffuseColor.rgb,customPaint*detail,selectedPaint);
          `}
        `);
        if(!isWheel) {
          shader.fragmentShader=shader.fragmentShader.replace('#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
            metalnessFactor=mix(metalnessFactor,.46,selectedPaint);
          `);
        }
      };
      m.customProgramCacheKey=()=>isWheel?'upload-rims-v3':'upload-body-v3';
      transformed.set(isWheel,m);
      factory.set(m,{kind:isWheel?'upload-rim':'upload',color:m.color.clone(),roughness:m.roughness,metalness:m.metalness,coat:m.clearcoat});
      original.dispose();
    }
    o.material=m;
  });
  else group.traverse(o=>{
    if(!o.isMesh)return;
    for(const m of [].concat(o.material)) {
      if(factory.has(m)||!m?.color||!panelNames.test(m.name)&&!rimNames.test(m.name)) continue;
      const kind=panelNames.test(m.name)?'paint':'rim';
      factory.set(m,{kind,color:m.color.clone(),roughness:m.roughness,metalness:m.metalness,coat:m.clearcoat});
    }
  });
  function set(tune) {
    const values=normalizeTune(tune);
    const paintColor=tuneOptions.paint.choices[values.paint].color;
    const wheelColor=tuneOptions.rims.choices[values.rims].color;
    const finish=tuneOptions.finish.choices[values.finish];
    if(paintColor!==undefined) paint.value.setHex(paintColor);
    if(wheelColor!==undefined) rim.value.setHex(wheelColor);
    switches.value.set(Number(paintColor!==undefined),Number(wheelColor!==undefined));
    for(const [mat,opt] of factory){
      const {kind,color,metalness,roughness,coat}=opt;
      mat.color.copy(color);
      mat.metalness=metalness;mat.roughness=roughness;
      if(kind==='paint'||kind==='upload'){
        mat.roughness=Math.min(roughness,.39);
        mat.envMapIntensity=1.16;
      }
      if(coat!==undefined){mat.clearcoat=Math.max(coat,kind==='paint'?.52:0);mat.clearcoatRoughness=.23;}
      if(kind==='rim'&&wheelColor!==undefined) mat.color.setHex(wheelColor);
      if(kind==='paint'&&paintColor!==undefined) mat.color.setHex(paintColor);
      if((kind==='paint'||kind==='upload')&&finish.roughness!==undefined){
        mat.roughness=finish.roughness;mat.metalness=finish.metalness;
        if(coat!==undefined){mat.clearcoat=finish.clearcoat;mat.clearcoatRoughness=Math.max(.11,finish.roughness*.56);}
      }
    }
  }
  return {set};
}

function loadCommercialVisual(car,cockpit){
  const asset=commercialTraffic({separateWheels:true}).find(model=>model.kind===car.commercial);
  const [width,height,length]=asset.size,root=new THREE.Group(),body=new THREE.Group(),exterior=new THREE.Group();
  root.add(body);body.add(exterior);
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(asset.position,3));
  geometry.setAttribute('normal',new THREE.BufferAttribute(asset.normal,3,true));
  geometry.setAttribute('color',new THREE.BufferAttribute(asset.color,3,true));
  geometry.setIndex(new THREE.BufferAttribute(asset.index,1));
  const paint=new THREE.MeshStandardMaterial({vertexColors:true,metalness:.19,roughness:.46});
  const damage=makeBodyDamage(body,{width,length});
  damage.add(paint);
  const shell=new THREE.Mesh(geometry,paint);shell.castShadow=true;shell.receiveShadow=true;exterior.add(shell);
  const rubber=new THREE.MeshStandardMaterial({color:0x1c1e20,roughness:.94});
  const rim=new THREE.MeshStandardMaterial({color:0x889699,metalness:.72,roughness:.37});
  const lampMats=[0xe9efff,0xb6180b,0xff981d,0xfff6da].map(color=>
    new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:0,roughness:.30}));
  const turnLamps=[];
  for(const side of [-1,1]){
    function lens(w,h,x,y,z,material){
      const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,.034),material);m.position.set(x,y,z);exterior.add(m);damage.add(material);
    }
    lens(.22,.096,side*width*.37,asset.lamps.headY,length*.5004,lampMats[0]);
    lens(car.commercial==='bus'?.097:.139,.086,side*width*.397,asset.lamps.tailY,-length*.504,lampMats[1]);
    lens(.074,.067,side*width*.31,asset.lamps.tailY-.30,-length*.504,lampMats[3]);
    const indicator=lampMats[2].clone();
    turnLamps.push({side,indicator});
    lens(.068,.066,side*width*.447,asset.lamps.headY,length*.504,indicator);
    lens(.101,.078,side*width*.397,asset.lamps.turnY,-length*.504,indicator);
  }
  const axle=asset.axles[0],wheelGeometry=new THREE.CylinderGeometry(asset.radius,asset.radius,.29,24).rotateZ(Math.PI/2);
  const rimGeometry=new THREE.CylinderGeometry(asset.radius*.58,asset.radius*.58,.05,16).rotateZ(Math.PI/2);
  const wheels=[];
  for(const z of asset.axles)for(const side of [-1,1]){
    const steering=new THREE.Group(),spin=new THREE.Group();
    steering.position.set(side*(width*.5-.075),asset.radius,z);steering.add(spin);exterior.add(steering);
    const tyre=new THREE.Mesh(wheelGeometry,rubber),hub=new THREE.Mesh(rimGeometry,rim);
    tyre.castShadow=true;hub.position.x=side*.155;spin.add(tyre,hub);
    const hubCentre=new THREE.Mesh(new THREE.CylinderGeometry(asset.radius*.245,asset.radius*.245,.035,10).rotateZ(Math.PI/2),rubber);
    hubCentre.position.x=side*.19;spin.add(hubCentre);wheels.push({pivot:steering,spin,front:z===axle,side});
  }
  const wheelRig=wheelContactRig(root,wheels,cockpit);
  const cabin=new THREE.Group();cabin.visible=false;body.add(cabin);
  const eyeY=car.commercial==='bus'?2.35:car.commercial==='semi'?2.65:2.15;
  const eyeZ=length*.5-1.45;
  const driver=new THREE.Vector3(.53,eyeY,eyeZ);
  const hood=new THREE.Vector3(0,eyeY-.18,length*.5-.28);
  let panel,media,wheel;
  if(cockpit){
    const style=cabinStyle(car);
    const dash=new THREE.MeshStandardMaterial({color:0x283236,roughness:.81});
    const frame=new THREE.MeshStandardMaterial({color:0x383d41,roughness:.70});
    const seat=new THREE.MeshStandardMaterial({color:car.commercial==='bus'?0x365261:0x3a4246,roughness:.92});
    const bright=new THREE.MeshStandardMaterial({color:0x798185,metalness:.42,roughness:.48});
    const soft=new THREE.MeshStandardMaterial({color:0x202528,roughness:.98});
    function piece(w,h,d,x,y,z,mat){
      const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);m.position.set(x,y,z);cabin.add(m);return m;
    }
    piece(2.25,.65,.61,0,eyeY-.63,eyeZ+.66,dash);
    piece(1.95,.079,1.23,0,eyeY-.98,eyeZ+.19,soft);
    piece(2.11,.038,.25,0,eyeY-.29,eyeZ+.74,frame);
    for(const side of [-1,1])piece(.095,1.21,.12,side*1.03,eyeY+.13,eyeZ+.91,frame).rotation.z=side*.12;
    piece(2.27,.16,.33,0,eyeY+.73,eyeZ+1,frame);
    for(const side of [-1,1]){
      piece(.67,.039,.285,side*.55,eyeY+.57,eyeZ+.86,soft).rotation.x=-.22;
      piece(.099,.51,.86,side*1.02,eyeY-.59,eyeZ+.16,frame);
      piece(.18,.065,.55,side*.95,eyeY-.34,eyeZ+.16,soft);
      piece(.19,.045,.036,side*.88,eyeY-.26,eyeZ+.35,bright);
      for(let i=0;i<6;i++)piece(.105,.018,.026,side*.81,eyeY-.25+i*.019,eyeZ+.79,soft);
    }
    for(const x of car.commercial==='bus'?[.53]:[.53,-.52]){
      piece(.44,.132,.55,x,eyeY-.66,eyeZ-.16,seat);
      piece(.44,.57,.106,x,eyeY-.44,eyeZ-.45,seat).rotation.x=-.10;
      piece(.30,.19,.096,x,eyeY-.06,eyeZ-.43,seat);
    }
    piece(.083,.12,.023,.44,eyeY-.89,eyeZ+.45,bright).rotation.x=-.28;
    piece(.104,.09,.023,.61,eyeY-.90,eyeZ+.42,bright).rotation.x=-.28;
    wheel=steeringWheel(cabin,new THREE.Vector3(.53,eyeY-.31,eyeZ+.32),style,false);
    wheel.scale.setScalar(1.37);
    panel=makeDisplay(style);
    panel.display.geometry.dispose();panel.display.geometry=new THREE.PlaneGeometry(.44,.127);
    piece(.474,.16,.059,.53,eyeY-.065,eyeZ+.646,frame);
    panel.display.position.set(.53,eyeY-.065,eyeZ+.60);cabin.add(panel.display);
    const mediaMount=new THREE.Group();mediaMount.position.x=.22;cabin.add(mediaMount);
    media=buildConsole(style,new THREE.Vector3(.53,eyeY-.25,eyeZ+.60),mediaMount);
  }
  function setTune(tune){
    const selected=normalizeTune(tune),shade=tuneOptions.paint.choices[selected.paint]?.color;
    paint.color.setHex(shade??0xffffff);
  }
  setTune(car.tune);
  function update(state,camera,dt,time,options){
    exterior.visible=!cockpit||camera!==1;cabin.visible=!!cockpit&&camera===1;
    const power=1-(state.flood??0);
    const lit=!!options.lights,braking=state.parked?0:state.brake;
    lampMats[0].emissiveIntensity=(lit?3.8:.20)*power;
    lampMats[1].emissiveIntensity=((lit?.45:.07)+braking*3.5)*power;
    lampMats[3].emissiveIntensity=state.gear<0&&!state.parked?2.8*power:0;
    for(const {side,indicator} of turnLamps){
      indicator.emissiveIntensity=state.signalOn&&(state.signal===2||state.signal===-side)?3.1*power:0;
    }
    damage.apply(state);
    wheelRig.update(camera,state,options.groundHeight);
    for(const {spin} of wheels)spin.rotation.x+=state.v/car.radius*dt;
    if(!cabin.visible)return;
    wheel.rotation.z=-8.2*state.steer;
    panel.draw(state,car.redline,options.units==='mph',time);
    media.update(time,true,state,options.navigation,options.units==='mph',options.nowPlaying,options.hasMusic,options.consolePage,options.minimap);
  }
  return {root,body,driver,hood,size:{width,height,length},update,car,setTune,mirrors:null,consoleSurfaces:media?[media.surface]:[]};
}

export async function loadVehicleVisual(car,{cockpit=false}={}) {
  if(car.commercial==='semi'||car.commercial==='bus'){
    try{return await importedCommercial(car,cockpit);}
    catch(error){console.warn('Using backup commercial model',car.id,error);}
  }
  if(car.commercial)return loadCommercialVisual(car,cockpit);
  const loader=new GLTFLoader();
  const local=!!car.localAsset;
  const custom=!local&&car.model==='sport-car';
  const [asset,donor]=await Promise.all([
    local?car.localAsset.arrayBuffer().then(b=>loader.parseAsync(b,'')):loadCarModel(loader,car.model),
    cockpit&&(local||custom)?loadCarModel(loader,'mid-engine-supercar'):null,
  ]);
  const root=new THREE.Group(),body=new THREE.Group();
  root.add(body);
  let outer=asset.scene;
  const remove=[];
  outer.traverse(item=>{if(item.isCamera||item.isLight)remove.push(item);});
  for(const item of remove)item.removeFromParent();
  const wheels=rigWheels(asset,custom,local);
  if(local) {
    const transformed=new THREE.Group();
    transformed.add(outer);
    outer=transformed;
    asset.scene.rotation.y=({'+z':0,'-z':Math.PI,'+x':-Math.PI/2,'-x':Math.PI/2})[car.localFront??'+z'];
    const initial=fitCar(outer);
    if(!Number.isFinite(initial.length)||initial.length<=0||initial.width<=0||initial.height<=0)throw new Error('The car model needs visible 3D geometry');
    asset.scene.scale.multiplyScalar((car.localLength??4.55)/initial.length);
    const box=fitCar(outer).bbox,center=box.getCenter(new THREE.Vector3());
    asset.scene.position.add(new THREE.Vector3(-center.x,-box.min.y,-center.z));
  }
  const customization=paintGlb(outer,custom,local);
  customization.set(car.tune);
  const size=fitCar(outer);
  if(custom) outer.position.y=.01368;
  body.add(outer);
  const wheelRig=wheelContactRig(root,wheels,!!donor);
  const impactSurface=makeBodyDamage(body,size);
  const interior=donor?.scene||outer;
  const drivingWheel=interior.getObjectByName('Steering_Wheel');
  let detailedWheel;
  const wheelPoint=drivingWheel?.getWorldPosition(new THREE.Vector3())||new THREE.Vector3(.39,.63,.37);
  wheelPoint.x=Math.max(.28,Math.abs(wheelPoint.x));
  const interiorSize=donor?fitCar(interior):size;
  const cabin=new THREE.Group();
  const style=cabinStyle(car);
  const dashboard=cockpit?makeDisplay(style):null;
  const scale=donor?new THREE.Vector3(1.07,1.05,1.09):new THREE.Vector3(1,1,1);
  const driver=new THREE.Vector3(wheelPoint.x,Math.min(interiorSize.height-.13,wheelPoint.y+.31),wheelPoint.z-.47);
  const mirrors=cockpit?makeMirrors(body,interior,driver,interiorSize,scale):null;
  const hood=new THREE.Vector3(0,Math.max(.67,interiorSize.height*.61),size.length*.355);
  const wipers=cockpit?windshield(interior,driver,interiorSize.height,interiorSize):null;
  const signals=cockpit?integrateSignals(outer,size):null;
  const brakeLights=[],headlights=[],glass=[];
  function prepare(group) {
    group.traverse(o=>{
      if(!o.isMesh) return;
      o.castShadow=true;
      o.receiveShadow=true;
      const mats=[].concat(o.material);
      for(const m of mats){
        if(!m) continue;
        if(/glass|windshield/i.test(m.name)&&m.color&&!glass.some(g=>g[0]===m)) {glass.push([m,m.opacity,m.color.clone()]);o.castShadow=false;}
        if(/^LED_Red|^Lamp_Red/i.test(m.name)) brakeLights.push([m,m.emissiveIntensity]);
        if(/^LED$|^Projector/i.test(m.name)) headlights.push([m,m.emissiveIntensity]);
        if(/^Wiper$/i.test(m.name)&&wipers) o.visible=false;
      }
    });
  }
  prepare(outer);
  if(donor) {
    prepare(interior);
    interior.traverse(o=>{
      if(o.isMesh&&o.material&&!cockpitMaterials.test(o.material.name)&&
         !o.parent?.name?.includes('Steering_Wheel')) {
        const bbox=new THREE.Box3().setFromObject(o);
        if(bbox.max.y<.46) o.visible=false;
      }
    });
    cabin.add(interior);
    cabin.scale.copy(scale);
    body.add(cabin);
    cabin.visible=false;
  }
  let consoleDisplay;
  const consoleSurfaces=[];
  let cabinTrim;
  if(cockpit) {
    finishCabin(interior,style);
    if(drivingWheel)drivingWheel.visible=false;
    const mount=donor?cabin:body;
    detailedWheel=steeringWheel(mount,wheelPoint,style,custom);
    cabinTrim=addCabinTrim(mount,wheelPoint,interiorSize,style);
    const screens=[];
    consoleDisplay=buildConsole(style,wheelPoint,donor?cabin:body);
    interior.traverse(o=>{if(o.isMesh&&o.material?.name==='Screens') screens.push(o);});
    if(screens.length) {
      const portrait=style.consoleShape==='portrait';
      const inactiveScreen=portrait?new THREE.MeshBasicMaterial({visible:false}):null;
      let embedded=false;
      for(const screen of screens)embedded=applyInstruments(screen,dashboard.display.material,inactiveScreen??consoleDisplay.screenMaterial,wheelPoint.x)||embedded;
      if(embedded&&!portrait){consoleDisplay.useEmbedded();consoleSurfaces.push(...screens);}
      else consoleSurfaces.push(consoleDisplay.surface);
      if(!embedded)inactiveScreen?.dispose();
      dashboard.display.geometry.dispose();
    } else {
      consoleSurfaces.push(consoleDisplay.surface);
      dashboard.display.position.set(wheelPoint.x,wheelPoint.y+.12,wheelPoint.z+.23);
      (donor?cabin:body).add(dashboard.display);
    }
    (donor?cabin:body).add(wipers.group);
  }
  outer.traverse(mesh=>{
    if(!mesh.isMesh)return;
    for(const material of [].concat(mesh.material)){
      const name=material?.name??'';
      const exterior=/^(paint|gap|arch|under|bumper|body|lamp|lens|led|projector|reflector|grille|mesh_|carbon|plate|signal)/i.test(name);
      if(exterior||custom&&/^(CarGeo|NumberPlateGeo)/.test(mesh.name)||
        local&&/body|bumper|hood|fender|quarter|trunk/i.test(mesh.name))impactSurface.add(material);
    }
  });
  let selection=car.tune;
  function setTune(tune) {
    customization.set(tune);selection=normalizeTune(tune);
    const dark=tuneOptions.tint.choices[selection.tint].darken;
    for(const [m,,color] of glass)m.color.copy(color).multiplyScalar(1-dark);
  }
  setTune(selection);
  const steeringAxis=new THREE.Vector3(0,0,1);
  let view=-1;
  function update(state,camera,dt,gameTime,options) {
    if(view!==camera) {
      view=camera;
      if(donor){
        outer.visible=camera!==1;
        cabin.visible=camera===1;
      }
      if(cockpit){dashboard.display.visible=camera===1;cabinTrim.trim.visible=camera===1;detailedWheel.visible=camera===1||!donor;}
      for(const [m,opacity] of glass) m.opacity=camera===1?Math.min(opacity,.23):opacity;
    }
    wheelRig.update(camera,state,options.groundHeight);
    for(const {spin,front} of wheels) {
      const driven=car.type.endsWith('AWD')||front===car.type.endsWith('FWD');
      spin.rotation.x+=(state.v+(driven?(state.burnout||0)*21:0))/car.radius*dt;
    }
    if(detailedWheel)detailedWheel.quaternion.setFromAxisAngle(steeringAxis,-state.steer*3.2);
    if(cockpit){
      cabinTrim.cabinLight.intensity=options.lights?(style.premium?.42:.22):.075;
      mirrors.visible(camera===1);
      if(camera===1)dashboard.draw(state,car.redline,options.units==='mph',gameTime);
      consoleDisplay.update(gameTime,camera===1,state,options.navigation,options.units==='mph',options.nowPlaying,options.hasMusic,options.consolePage,options.minimap);
      wipers.update(dt,options.rain??0,options.wipers,Math.abs(state.v),camera===1);
    }
    const brake=state.gear>=0&&!state.parked?state.brake:0;
    const redLevel=((options.lights?.73:0)+brake*3.5)*(1-(state.flood??0));
    for(const [m,base] of brakeLights)m.emissiveIntensity=Math.min(base,.42)+redLevel;
    for(const [m,base] of headlights) m.emissiveIntensity=options.lights?Math.max(2.5,base):Math.min(base,.8);
    signals?.(state,camera,redLevel);
    impactSurface.apply(state);
  }
  return {root,body,driver:driver.multiply(scale),hood,size,update,car,setTune,mirrors,consoleSurfaces};
}
