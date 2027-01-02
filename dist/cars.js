import {rackFor,columnAngle} from './steering.js';
import {finishVehicleMaterial} from './vehicle-surfaces.js';
import * as THREE from './vendor/three.module.js';
import {panelDoors} from './door-panels.js';
import {frontDoors} from './street-doors.js';
import {splitFactoryWheel} from './steering-parts.js';
import { makeMirrors } from './mirrors.js?v=19';
import { integrateSignals } from './model-surfaces.js';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';
import { clamp } from './data.js';
import { glassWeather } from './windscreen.js?v=17';
import { cabinStyle, finishCabin } from './cabin.js?v=33';
import {createPanoramicDash} from './panoramic-dash.js?v=34';
import {cockpitLayout,createSeparateDash,historicDials} from './cockpit-layouts.js?v=34';
import {removeLegacyCowl} from './cabin-fit.js';
import {rigC44} from './c44-wheels.js';
import { steeringWheel } from './vehicle-cockpits.js?v=34';
import { commercialTraffic } from './commercial-traffic.js?v=26';
import { normalizeTune, tuneOptions } from './tuning.js?v=29';
import {importedCommercial} from './imported-vehicles.js?v=36';

import {makeBodyDamage} from './body-damage.js?v=28';
import {wheelContactRig} from './wheel-contact.js?v=28';
import {attachImportedBrakes,finishImportedTrim,modelXDoors} from './vehicle-trim.js';

const carDirectory=new URL('./assets/cars/',import.meta.url);
async function loadCarModel(loader,name,raw=false,signal){
  if(raw){
    const manifest=await fetch(new URL(name+'.glb.json',carDirectory),{signal});
    if(!manifest.ok)throw new Error('Could not load car manifest '+name);
    const {size,parts}=await manifest.json();
    const bytes=new Uint8Array(size);
    let offset=0;
    for(const part of parts){
      const response=await fetch(new URL(part.name,carDirectory),{signal});
      if(!response.ok)throw new Error('Missing car mesh data for '+name);
      const reader=response.body.getReader();
      const end=offset+part.size;
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        if(offset+value.length>end)throw new Error('Invalid car mesh size for '+name);
        bytes.set(value,offset);offset+=value.length;
      }
      if(offset!==end)throw new Error('Incomplete car mesh data for '+name);
    }
    if(offset!==size)throw new Error('Incomplete car model '+name);
    return loader.parseAsync(bytes.buffer,carDirectory.href);
  }
  const response=await fetch(new URL(name+'.glb.gz',carDirectory),{signal});
  if(!response.ok)throw new Error('Could not load car model '+name);
  let bytes=await response.arrayBuffer();
  const magic=new Uint8Array(bytes,0,2);
  if(magic[0]===31&&magic[1]===139){
    bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  return loader.parseAsync(bytes,carDirectory.href);
}
const cockpitMaterials=/^(trim|skin|seat|carpet|headliner|belt|pedal|screen|speaker|plastic|piano|seal|frit|glass|carbon|mirror)/i;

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

function seatTeslaTrim(model) {
  model.updateMatrixWorld(true);
  const bounds=new THREE.Box3(),center=new THREE.Vector3(),target=new THREE.Vector3();
  function place(name,x,y,z){
    const mesh=model.getObjectByName(name);
    if(!mesh)return;
    bounds.setFromObject(mesh).getCenter(center);
    target.set(x,y,z);
    mesh.parent.worldToLocal(target);
    mesh.parent.worldToLocal(center);
    mesh.position.add(target.sub(center));
  }
  for(const [corner,side] of [['FL',1],['FR',-1]]){
    place('Mirror_Top_'+corner,side*.768,.92,-.18);
    place('Mirror_glass_'+corner,side*.768,.91,-.225);
    place('Door_Glass_'+corner,side*.610,.963,-.622);
    place('Door_Glass_Frame_'+corner,side*.633,.793,-.626);
    place('Door_FixedGlass_'+corner,side*.616,.886,-.253);
    place('Interior_Door_'+corner,side*.57,.55,-.63);
    place('doorhandle00'+(side===1?2:3),side*.682,.744,-.88);
  }
  for(const [corner,side] of [['RL',1],['RR',-1]]){
    place('Door_Handle_'+corner,side*.665,.72,-1.20);
    place('Door_Glass_'+corner,side*.588,.992,-1.477);
    place('Door_Glass_Frame_'+corner,side*.588,.992,-1.477);
    place('Door_Glass_Roof_'+corner,side*.312,1.185,-1.46);
  }
}

function addCabinTrim(mount,wheel,size,style){
  const trim=new THREE.Group();trim.visible=false;mount.add(trim);
  const cabinLight=new THREE.PointLight(style.premium?0xffe1c1:0xd5e7ff,0,.94,2);
  cabinLight.position.set(wheel.x*.50,Math.min(size.height-.11,wheel.y+.43),wheel.z-.31);trim.add(cabinLight);
  if(style.premium){
    const glow=new THREE.MeshStandardMaterial({color:style.accent,emissive:style.accent,emissiveIntensity:.46,roughness:.39});
    for(const side of [-1,1]){
      const x=side*size.width*.363,y=wheel.y+.044,z=wheel.z-.18;
      const seam=new THREE.CatmullRomCurve3([
        new THREE.Vector3(x,y-.039,z-.36),new THREE.Vector3(x,y-.021,z-.16),
        new THREE.Vector3(x*.994,y+.009,z+.10),new THREE.Vector3(x*.980,y+.023,z+.27),
      ]);
      trim.add(new THREE.Mesh(new THREE.TubeGeometry(seam,30,.00155,6),glow));
    }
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
      if(material===lampMats[0]||material===lampMats[1])m.userData.lampEnd=Math.sign(z);
    }
    lens(.22,.096,side*width*.37,asset.lamps.headY,length*.5004,lampMats[0]);
    lens(car.commercial==='bus'?.097:.139,.086,side*width*.397,asset.lamps.tailY,-length*.504,lampMats[1]);
    lens(.074,.067,side*width*.31,asset.lamps.tailY-.30,-length*.504,lampMats[3]);
    const indicator=lampMats[2].clone();
    turnLamps.push({side,indicator});
    lens(.068,.066,side*width*.447,asset.lamps.headY,length*.504,indicator);
    lens(.101,.078,side*width*.397,asset.lamps.turnY,-length*.504,indicator);
  }
  const axle=asset.axles[0],wheelGeometry=new THREE.LatheGeometry([
    new THREE.Vector2(asset.radius*.53,-.145),new THREE.Vector2(asset.radius*.87,-.148),
    new THREE.Vector2(asset.radius*.97,-.125),new THREE.Vector2(asset.radius,-.091),
    new THREE.Vector2(asset.radius,.091),new THREE.Vector2(asset.radius*.97,.125),
    new THREE.Vector2(asset.radius*.87,.148),new THREE.Vector2(asset.radius*.53,.145)
  ],40).rotateZ(Math.PI/2);
  const rimGeometry=new THREE.CylinderGeometry(asset.radius*.58,asset.radius*.58,.05,32).rotateZ(Math.PI/2);
  const wheels=[];
  for(const z of asset.axles)for(const side of [-1,1]){
    const steering=new THREE.Group(),spin=new THREE.Group();
    steering.position.set(side*(width*.5-.075),asset.radius,z);steering.add(spin);exterior.add(steering);
    const tyre=new THREE.Mesh(wheelGeometry,rubber),hub=new THREE.Mesh(rimGeometry,rim);
    tyre.castShadow=true;hub.position.x=side*.155;spin.add(tyre,hub);
    const hubCentre=new THREE.Mesh(new THREE.CylinderGeometry(asset.radius*.245,asset.radius*.245,.035,10).rotateZ(Math.PI/2),rubber);
    hubCentre.position.x=side*.19;spin.add(hubCentre);wheels.push({pivot:steering,spin,front:z===axle,side});
  }
  const wheelRig=wheelContactRig(root,wheels,cockpit,car);
  const cabin=new THREE.Group();cabin.visible=false;body.add(cabin);
  const eyeY=car.commercial==='bus'?2.35:car.commercial==='semi'?2.65:2.15;
  const eyeZ=length*.5-1.45;
  const rack=rackFor(car);
  const driver=new THREE.Vector3(.53,eyeY,eyeZ);
  const hood=new THREE.Vector3(0,eyeY-.18,length*.5-.28);
  let panel,wheel;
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
    const column=new THREE.Vector3(.53,eyeY-.31,eyeZ+.32);
    wheel=steeringWheel(cabin,column,style,false);
    wheel.scale.setScalar(1.37);
    panel=createSeparateDash(cabin,column,new THREE.Vector3(.25,eyeY-.205,eyeZ+.57),style,car,{scale:1.18,details:false});
  }
  function setTune(tune){
    const selected=normalizeTune(tune),shade=tuneOptions.paint.choices[selected.paint]?.color;
    paint.color.setHex(tuneOptions.livery.choices[selected.livery].color??shade??0xffffff);
    const coat=tuneOptions.finish.choices[selected.finish];
    paint.roughness=coat.roughness??.46;paint.metalness=coat.metalness??.19;
    rim.color.setHex(tuneOptions.rims.choices[selected.rims].color??0x889699);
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
    wheelRig.update(camera,state,options.groundHeight,dt);
    if(wheel)wheel.rotation.z=columnAngle(rack,state.steer);
    if(!cabin.visible)return;
    panel.update(time,true,state,options);
  }
  return {root,body,get steeringAngle(){return wheel?.rotation.z??0;},wheelRadius:.214,doors:cockpit?panelDoors(body,exterior,car.id):[],wheelCenter:driver.clone().add(new THREE.Vector3(0,-.31,.32)),steeringAxis:new THREE.Vector3(0,-.3,.954),driver,hood,size:{width,height,length},update,car,setTune,mirrors:null,consoleSurfaces:panel?[panel.surface]:[]};
}

export async function loadVehicleVisual(car,{cockpit=false,signal}={}) {
  if(car.commercial==='semi'||car.commercial==='bus'){
    try{
      const visual=await importedCommercial(car,cockpit);
      if(cockpit)visual.doors=panelDoors(visual.body,visual.body,car.id);
      return visual;
    }
    catch(error){console.warn('Using backup commercial model',car.id,error);}
  }
  if(car.commercial)return loadCommercialVisual(car,cockpit);
  const loader=new GLTFLoader();
  const local=!!car.localAsset;
  const imported=!!car.importedLength;
  const custom=!local&&car.model==='sport-car';
  const formula=car.model==='c44'||car.model==='lotus-77'||local&&(/\b(?:formula(?:\s*one|\s*1)?|f[ -]?1|c44)\b/i.test(car.name)||car.cockpit==='center');
  const [asset,donor]=await Promise.all([
    local?car.localAsset.arrayBuffer().then(b=>loader.parseAsync(b,'')):loadCarModel(loader,car.model,imported,signal),
    cockpit&&!formula&&(local||custom)?loadCarModel(loader,'mid-engine-supercar'):null,
  ]);
  const root=new THREE.Group(),body=new THREE.Group();
  root.add(body);
  let outer=asset.scene;
  const remove=[];
  outer.traverse(item=>{
    if(item.isCamera||item.isLight)remove.push(item);
    // The supplied scenes include a 15 m studio cube and a 104-unit floor.
    // Neither should size the chassis, wheelbase, collision box or headlight spacing.
    if(car.id==='nissan-titan'&&/^Cube_Cube[._]?001$/i.test(item.name)||
       car.id==='toyota-supra'&&/^Plane[._]?028$/i.test(item.name))remove.push(item);
    if(imported&&/(?:^|_)Controller(?:_|$)/i.test(item.name))item.visible=false;
  });
  for(const item of remove)item.removeFromParent();
  if(car.id==='lotus-77'){
    const names={FL:'RR',FR:'RL',RL:'FR',RR:'FL'};
    const nodes=Object.keys(names).map(key=>outer.getObjectByName('Wheel_'+key));
    nodes.forEach((node,i)=>{node.name='Wheel_'+Object.values(names)[i];});
  }
  if(car.id==='tesla-model-x')seatTeslaTrim(outer);
  if(imported)finishImportedTrim(outer,car);
  const doors=car.id==='tesla-model-x'?modelXDoors(outer):[];
  const wheels=car.model==='c44'&&!local?rigC44(asset.scene):rigWheels(asset,custom,local||formula&&!imported);
  if(local||formula||imported) {
    const transformed=new THREE.Group();
    transformed.add(outer);
    outer=transformed;
    asset.scene.rotation.y=car.id==='lotus-77'?Math.PI:({'+z':0,'-z':Math.PI,'+x':-Math.PI/2,'-x':Math.PI/2})[car.localFront??'+z'];
    const initial=fitCar(outer);
    if(!Number.isFinite(initial.length)||initial.length<=0||initial.width<=0||initial.height<=0)throw new Error('The car model needs visible 3D geometry');
    asset.scene.scale.multiplyScalar((car.importedLength??car.localLength??(formula?5.62:4.55))/initial.length);
    const box=fitCar(outer).bbox,center=box.getCenter(new THREE.Vector3());
    asset.scene.position.add(new THREE.Vector3(-center.x,-box.min.y,-center.z));
  }
  const customization=paintGlb(outer,custom,local||imported);
  customization.set(car.tune);
  const size=fitCar(outer);
  if(custom) outer.position.y=.01368;
  body.add(outer);
  const wheelRig=wheelContactRig(root,wheels,!!donor,car);
  if(imported)attachImportedBrakes(outer,wheels);
  const impactSurface=makeBodyDamage(body,size);
  const interior=donor?.scene||outer;
  interior.updateWorldMatrix(true,true);
  const drivingWheel=interior.getObjectByName('Steering_Wheel');
  const nativeParts=[];
  if(drivingWheel)interior.traverse(o=>{
    if(o===drivingWheel||/^Steering_Wheel[._]?\d+$/i.test(o.name)||o.name==='Logo_Steeringwheel'||o.name==='steeringwheel_Cylinder014_1')nativeParts.push(o);
  });
  let detailedWheel;
  const measured=cockpit&&splitFactoryWheel(interior,car.id,nativeParts);
  const anchorPart=car.id==='mercedes-eqs'?nativeParts.at(-1):drivingWheel;
  const seat={
    'apex-van':[.418,1.123,1.313],'bentley-mulliner':[.391,.73,.44],
    'mercedes-amg-gt':[.384,.667,.17],mustang:[.405,.721,.405],
    'nissan-titan':[.442,1.013,.73],'toyota-supra':[.364,.665,.215]
  }[car.id];
  const wheelPoint=measured|| (anchorPart?new THREE.Box3().setFromObject(anchorPart).getCenter(new THREE.Vector3()):
    new THREE.Vector3(...(seat??(formula?[0,.66,.6]:[.39,.63,.37]))));
  if(!Number.isFinite(wheelPoint.y)||wheelPoint.y<.15)wheelPoint.set(formula?0:.39,formula?.66:.63,formula?.60:.37);
  // The original hub is on the column. A flat-bottom rim's bounding
  // centre is above it and causes the steering animation to orbit.
  if(drivingWheel&&!imported&&!formula&&!local)drivingWheel.getWorldPosition(wheelPoint);
  const interiorSize=donor?fitCar(interior):size;
  const cabin=new THREE.Group();
  const style=Object.assign(cabinStyle(car),{formula:formula&&car.id!=='lotus-77'});
  const scale=donor?new THREE.Vector3(1.07,1.05,1.09):new THREE.Vector3(1,1,1);
  const driver=new THREE.Vector3(wheelPoint.x,Math.min(interiorSize.height-.13,wheelPoint.y+(formula?.265:.34)),wheelPoint.z-.60);
  if(car.id==='mercedes-eqs')driver.set(.396,1.371,-.115);
  if(car.id==='toyota-supra'){driver.y=1.046;driver.z+=.09;}
  if(car.id==='nissan-titan')driver.z=.406;
  if(car.id==='apex-van')driver.set(.417,1.365,.737);
  const mirrors=cockpit&&!formula?makeMirrors(body,interior,driver,interiorSize,scale,{rear:!imported}):null;
  const hood=new THREE.Vector3(0,Math.max(.67,interiorSize.height*.61),size.length*.355);
  const wipers=cockpit&&!formula?windshield(interior,driver,interiorSize.height,interiorSize):null;
  const signals=cockpit&&!formula?integrateSignals(outer,size):null;
  const brakeLights=[],headlights=[],glass=[];
  function prepare(group) {
    group.traverse(o=>{
      if(!o.isMesh) return;
      o.castShadow=true;
      o.receiveShadow=true;
      if(imported&&!formula){
        const mapped=[].concat(o.material).map(m=>{
          if(!m?.emissive)return m;
          const label=o.name+' '+m.name;
          if(!/head.?light|front.?light|frntlight|head.?lamp|^light(?:cup|_|frnot)|_light_|tail.?light|back.?light|rear.?light|^lights?\b/i.test(label)||/turn|signal|orange|fog|interior|brake|side.?light/i.test(label))return m;
          const bounds=new THREE.Box3().setFromObject(o);
          const center=bounds.getCenter(new THREE.Vector3());
          if(Math.abs(center.z)<size.length*.285||bounds.max.z-bounds.min.z>size.length*.26)return m;
          const light=m.clone(),front=center.z>0;
          light.emissive.setHex(front?0xe0efff:0xb70d08);
          light.emissiveIntensity=front?.36:.22;
          light.roughness=.16;light.metalness=.22;
          light.name=front?'Projector_Original':'LED_Red_Original';
          if(front)light.color.lerp(new THREE.Color(0xcbd8e0),.40);
          return light;
        });
        o.material=Array.isArray(o.material)?mapped:mapped[0];
      }
      const mats=[].concat(o.material);
      for(const m of mats){
        if(!m) continue;
        if(finishVehicleMaterial(m)){
          o.castShadow=false;
          if(!glass.some(g=>g[0]===m))glass.push([m,m.opacity,m.color.clone()]);
        }
        if(/^LED_Red|^Lamp_Red/i.test(m.name)) brakeLights.push([m,m.emissiveIntensity]);
        if(/^LED$|^Projector/i.test(m.name)){
          if(m.emissive&&m.emissive.getHex()===0)m.emissive.setHex(0xe6f1ff);
          headlights.push([m,m.emissiveIntensity]);
        }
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
    const mount=donor?cabin:body;
    if(nativeParts.length){
      detailedWheel=new THREE.Group();detailedWheel.name='Original steering assembly';
      detailedWheel.position.copy(wheelPoint);
      interior.parent.updateWorldMatrix(true,true);
      // Preserve source transforms including the signed driver position.
      mount.add(detailedWheel);
      for(const part of nativeParts)detailedWheel.attach(part);
    }else detailedWheel=steeringWheel(mount,wheelPoint,style,custom);
    if(car.id==='c44'){
      const rubber=new THREE.MeshStandardMaterial({color:0x191e22,roughness:.71});
      for(const side of [-1,1]){
        const grip=new THREE.Mesh(new THREE.CapsuleGeometry(.019,.096,5,12),rubber);
        grip.position.set(.118*side,0,-.023);grip.rotation.z=-side*.09;detailedWheel.add(grip);
        for(let j=0;j<4;j++){
          const key=new THREE.Mesh(new THREE.CylinderGeometry(.007,.008,.006,12),
            new THREE.MeshStandardMaterial({color:[0xf74431,0x48cfff,0xffde35,0x68d084][j]}));
          key.rotation.x=Math.PI/2;key.position.set(side*(.086-j*.019),-.053,-.048);detailedWheel.add(key);
        }
      }
    }
    if(!formula)cabinTrim=addCabinTrim(mount,wheelPoint,interiorSize,style);
    const hidden=new THREE.MeshBasicMaterial({visible:false});
    let used=false,nearestBezel=Infinity;
    const oldMat=mat=>/^(?:screens?|screen.?edge|instrument.?display|infotainment)$/i.test(mat?.name??'');
    interior.traverse(node=>{
      if(!node.isMesh)return;
      const previous=[].concat(node.material);
      if(!previous.some(oldMat))return;
      nearestBezel=Math.min(nearestBezel,new THREE.Box3().setFromObject(node).min.z);
      const next=previous.map(mat=>oldMat(mat)?hidden:mat);
      node.material=Array.isArray(node.material)?next:next[0];used=true;
    });
    if(!used)hidden.dispose();
    if(!formula&&!imported)removeLegacyCowl(interior,wheelPoint,nearestBezel);
    const anchor=wheelPoint.clone();
    if(formula)anchor.set(0,.009,-.043);
    else {
      anchor.x-=style.premium?.13:.15;anchor.y+=style.premium?.185:.174;
      anchor.z=Math.min(anchor.z+.169,nearestBezel-.031);
    }
    const layout=cockpitLayout(car);
    // Calibrated fronts of the instrument binnacles, clear of the rotating rim.
    const face={
      'mercedes-eqs':[.153,1.087,.495],'toyota-supra':[.371,.887,.115],
      'mercedes-amg-gt':[.418,.851,.126],'bentley-mulliner':[.391,.981,.556],
      'nissan-titan':[.425,1.366,1.024]
    }[car.id];
    if(face)anchor.set(...face);
    if(layout==='van')anchor.set(driver.x,1.194,1.324);
    if(!formula){
      // Keep the top of the binnacle below the driver's horizontal sightline.
      anchor.y=Math.min(anchor.y,driver.y-(layout==='van'?.17:.184));
    }
    consoleDisplay=layout==='historic'?historicDials(interior):formula||layout==='glass'?createPanoramicDash(formula?detailedWheel:mount,anchor,style,car,{
      formula,width:formula?.145:car.id==='mercedes-eqs'?.77:style.premium?.88:clamp(interiorSize.width*.46,.86,1.02),
    }):createSeparateDash(mount,wheelPoint,anchor,style,car);
    if(consoleDisplay.surface)consoleSurfaces.push(consoleDisplay.surface);
    if(wipers)mount.add(wipers.group);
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
  if(cockpit&&!imported&&!formula&&!local&&!custom)doors.push(...frontDoors(outer,car.id));
  if(cockpit&&!formula&&!local&&!doors.length)doors.push(...panelDoors(body,outer,car.id));
  const steeringAxis=new THREE.Vector3(0,0,1);
  if(drivingWheel&&!formula&&!imported)steeringAxis.applyQuaternion(drivingWheel.quaternion);
  else if((drivingWheel||measured)&&!formula)steeringAxis.set(0,car.id==='apex-van'?-.65:-.29,.957).normalize();
  // The named Steering_Wheel node can be the hub alone. Measure the
  // assembled rim in metres, including any donor cabin scale.
  const wheelRadius=car.id==='c44'?.118:detailedWheel&&nativeParts.length&&!formula?
    clamp(new THREE.Box3().setFromObject(detailedWheel,true).getSize(new THREE.Vector3()).x*.5-.018,.139,.207):style.radius??.16;
  const rack=rackFor(car);
  let steeringAngle=0;
  let view=-1;
  function update(state,camera,dt,gameTime,options) {
    if(view!==camera) {
      view=camera;
      if(donor){
        outer.visible=camera!==1;
        for(const door of doors)door.hinge.visible=outer.visible;
        cabin.visible=camera===1;
      }
      if(cockpit){if(cabinTrim)cabinTrim.trim.visible=camera===1;detailedWheel.visible=camera===1||!donor;}
      for(const [m,opacity] of glass) m.opacity=camera===1?Math.min(opacity,.065):opacity;
    }
    wheelRig.update(camera,state,options.groundHeight,dt);
    if(detailedWheel){
      steeringAngle=columnAngle(rack,state.steer);
      detailedWheel.quaternion.setFromAxisAngle(steeringAxis,steeringAngle);
    }
    if(cockpit){
      if(cabinTrim)cabinTrim.cabinLight.intensity=options.lights?(style.premium?.42:.22):.075;
      mirrors?.visible(camera===1);
      consoleDisplay.update(gameTime,camera===1,state,options);
      wipers?.update(dt,options.rain??0,options.wipers,Math.abs(state.v),camera===1);
    }
    const brake=state.gear>=0&&!state.parked?state.brake:0;
    const redLevel=((options.lights?.73:0)+brake*3.5)*(1-(state.flood??0));
    for(const [m,base] of brakeLights)m.emissiveIntensity=Math.min(base,.42)+redLevel;
    for(const [m,base] of headlights) m.emissiveIntensity=options.lights?Math.max(2.5,base):Math.min(base,.8);
    signals?.(state,camera,redLevel);
    impactSurface.apply(state);
  }
  return {root,body,wheelRadius,steeringAxis,wheelCenter:wheelPoint.clone().multiply(scale),get steeringAngle(){return steeringAngle;},driver:driver.multiply(scale),hood,size,update,car,setTune,mirrors,consoleSurfaces,doors};
}
