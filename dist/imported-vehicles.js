import * as THREE from './vendor/three.module.js';
import {assetFromPack} from './asset-pack.js?v=29';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {MeshoptDecoder} from './vendor/meshopt_decoder.module.js';
import {wheelContactRig} from './wheel-contact.js?v=28';
import {makeBodyDamage} from './body-damage.js?v=28';
import {buildConsole,cabinStyle} from './cabin.js?v=31';
import {steeringWheel} from './vehicle-cockpits.js?v=31';
import {glassWeather} from './windscreen.js?v=29';
import {makeMirrors} from './mirrors.js?v=29';
import {normalizeTune,tuneOptions} from './tuning.js?v=29';

const assets=new URL('./assets/imported/',import.meta.url);
const key=name=>name.toLowerCase().replace(/[^a-z0-9]/g,'');
const midpoint=object=>new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());

export async function loadFleetModel(id){
  const local=assetFromPack(id+'.glb.gz');
  const response=local??await fetch(new URL(id+'.glb.gz?v=29',assets));
  if(!local&&!response.ok)throw new Error('Vehicle asset unavailable · '+id);
  let bytes=await response.arrayBuffer();
  const magic=new Uint8Array(bytes,0,2);
  if(magic[0]===31&&magic[1]===139)bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes,assets.href)).scene;
}

export function normalizeFleetModel(model,length,rotation,waterline=null){
  const root=new THREE.Group();
  root.add(model);
  model.rotation.y+=rotation;
  model.updateWorldMatrix(true,true);
  const box=new THREE.Box3().setFromObject(model),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
  const scale=length/size.z;
  if(!Number.isFinite(scale)||scale<=0)throw new Error('Invalid imported vehicle dimensions');
  model.scale.multiplyScalar(scale);
  model.position.x-=center.x*scale;
  model.position.y-=(waterline??box.min.y)*scale;
  model.position.z-=center.z*scale;
  root.updateMatrixWorld(true);
  return {root,size:{length,width:size.x*scale,height:size.y*scale}};
}

const dafWheels=[
  ['tyrexf01','rim01'],['tyrexf02','rim02'],['tyrexd01','tyrexd02','rim03'],['tyrexd03','tyrexd04','rim04'],
  ['tyretr01','rimtr01'],['tyretr02','rimtr02'],['tyretr03','rimtr03'],['tyretr04','rimtr04'],['tyretr05','rimtr05'],['tyretr06','rimtr06'],
];
const zedoneWheels=[['wheelfrontl007'],['wheelfrontl008'],['lr001'],['rr001']];

function wheelParts(body,lookup,groups) {
  const wheels=[];
  for(const [i,names] of groups.entries()){
    const parts=names.flatMap(name=>lookup.get(name)??[]);
    if(!parts.length)continue;
    const pivot=new THREE.Group(),spin=new THREE.Group();
    const center=midpoint(parts[0]);
    body.worldToLocal(center);
    pivot.position.copy(center);pivot.add(spin);body.add(pivot);
    spin.updateWorldMatrix(true,false);
    for(const part of parts)spin.attach(part);
    const minY=new THREE.Box3().setFromObject(spin).min.y;
    wheels.push({pivot,spin,front:i<2,side:Math.sign(center.x)||1,radius:Math.max(.20,center.y-minY)});
  }
  return wheels;
}

const textStyle={ink:'#09131c',accent:'#9ee2d9'};
function makeCluster(position,parent,compact=false){
  const canvas=document.createElement('canvas');
  canvas.width=1616;canvas.height=540;
  const ctx=canvas.getContext('2d');ctx.scale(2,2);
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  const screen=new THREE.Mesh(new THREE.PlaneGeometry(compact?.129:.297,compact?.043:.099),new THREE.MeshBasicMaterial({map:texture,toneMapped:false}));
  screen.position.copy(position);screen.rotation.set(-.11,Math.PI,0);parent.add(screen);
  let last=-Infinity;
  function draw(state,options,time,redline){
    if(time>=last&&time-last<.09)return;
    last=time;
    ctx.fillStyle=textStyle.ink;ctx.fillRect(0,0,808,270);
    ctx.fillStyle='#263944';ctx.fillRect(36,28,736,13);
    ctx.fillStyle=textStyle.accent;ctx.fillRect(36,28,736*Math.min(1,state.rpm/redline),13);
    ctx.fillStyle='#f2f8f9';ctx.font='700 98px system-ui';ctx.fillText(Math.round(Math.abs(state.v)*(options.units==='mph'?2.23694:3.6)),45,152);
    ctx.fillStyle='#98b1bf';ctx.font='700 31px system-ui';ctx.fillText(options.units==='mph'?'MPH':'KM/H',53,204);
    ctx.fillStyle='#f2f8f9';ctx.font='700 72px system-ui';ctx.fillText(state.parked?'P':state.gear<0?'R':state.gear,362,145);
    ctx.font='600 40px system-ui';ctx.fillText((state.fuelAmount??0).toFixed(0)+' '+(state.fuelUnit??'gal'),535,153);
    ctx.font='600 29px system-ui';ctx.fillStyle=textStyle.accent;
    ctx.fillText(state.driverAssist?.aeb==='Braking'?'EMERGENCY BRAKE':state.driverAssist?.lane==='Holding'?'LANE ASSIST ACTIVE':'',45,248);
    ctx.fillStyle='#82ffc2';ctx.font='750 34px system-ui';
    if(state.signalOn&&(state.signal===-1||state.signal===2))ctx.fillText('◀',55,78);
    if(state.signalOn&&(state.signal===1||state.signal===2))ctx.fillText('▶',717,78);
    ctx.fillStyle='#ffc87b';ctx.font='700 24px system-ui';
    ctx.fillText(state.absActive?'ABS':state.systems?.powertrain>.3?'ENGINE':state.fuel<.13?'LOW FUEL':state.snow>.12?'WINTER':'',541,239);
    texture.needsUpdate=true;
  }
  return {draw,screen};
}

export async function importedCommercial(car,cockpit){
  const truck=car.commercial==='semi',bus=!truck,id=truck?'daf-xf':'zedone';
  const raw=await loadFleetModel(id),discards=[];
  raw.traverse(node=>{if(bus&&/^prakash/.test(key(node.name)))discards.push(node);});
  discards.forEach(node=>node.removeFromParent());
  const {root:model,size}=normalizeFleetModel(raw,truck?16.95:11.80,truck?Math.PI/2:0);
  const root=new THREE.Group(),body=new THREE.Group();
  root.add(body);body.add(model);
  root.updateMatrixWorld(true);
  const lookup=new Map();
  model.traverse(node=>{
    const name=key(node.name);
    if(!lookup.has(name))lookup.set(name,[]);
    lookup.get(name).push(node);
  });
  const realWheel=(lookup.get('steeringwheel')??[])[0];
  const wheelSpot=realWheel?body.worldToLocal(midpoint(realWheel)):
    new THREE.Vector3(size.width*.265,size.height*.48,size.length*.402);
  let steering=null;
  if(realWheel){
    steering=new THREE.Group();steering.position.copy(wheelSpot);body.add(steering);
    steering.attach(realWheel);
  }
  const wheels=wheelParts(body,lookup,truck?dafWheels:zedoneWheels);
  if(wheels.filter(wheel=>wheel.front).length!==2)throw new Error('Imported front wheel geometry is incomplete');
  const wheelRig=wheelContactRig(root,wheels);
  const damage=makeBodyDamage(body,size);
  const paint=[],cloth=[],brakes=[],headlights=[],glass=[],seen=new Set();
  model.traverse(node=>{
    if(!node.isMesh)return;
    node.castShadow=true;node.receiveShadow=true;
    for(const mat of [].concat(node.material)){
      if(!mat?.isMeshStandardMaterial||seen.has(mat))continue;
      seen.add(mat);
      const name=key(mat.name);
      if(/cabsxf|zedonecolor|xfprote|xfside|cabmain/.test(name))paint.push([mat,mat.color.clone()]);
      if(/infab|seat/.test(name)&&truck)cloth.push([mat,mat.map]);
      if(/glassf|glassblack|doorglass|fakeglass|doorwindow/.test(name))glass.push([mat,mat.opacity,mat.transparent]);
      if(/rear(tail)?light|glassred|trlamp/.test(name))brakes.push(mat);
      if(/frontlight|headglass|lfy|projector/.test(name))headlights.push(mat);
      if(!/rubber|tyre|seat|inside|glass|upholstery|fab/.test(name))damage.add(mat);
    }
  });

  const driver=new THREE.Vector3(wheelSpot.x,wheelSpot.y+(truck?.36:.38),wheelSpot.z-(truck?.48:.45));
  const hood=new THREE.Vector3(0,size.height*.79,size.length*.51);
  let panel,media,wipers,mirrors;
  if(cockpit){
    const style=cabinStyle(car);
    if(!steering){steering=steeringWheel(body,wheelSpot,style,false);steering.scale.setScalar(1.35);}
    panel=makeCluster(wheelSpot.clone().add(new THREE.Vector3(0,truck?-.069:.09,truck?.39:.42)),body,truck);
    media=buildConsole(style,new THREE.Vector3(-wheelSpot.x*.40,wheelSpot.y-(truck?.20:.13),wheelSpot.z+.17),body);
    const windscreen=lookup.get(truck?'glassf':'frontglass002')?.[0];
    if(windscreen){
      const pane=new THREE.Box3().setFromObject(windscreen),center=pane.getCenter(new THREE.Vector3());
      const base=new THREE.Vector3(center.x,pane.min.y+.040,pane.max.z-.045);
      const top=new THREE.Vector3(center.x,pane.max.y-.065,pane.min.z-.045);
      if(top.y-base.y>.28&&pane.max.x-pane.min.x>1){
        wipers=glassWeather(base,top,(pane.max.x-pane.min.x)*.94,.54);
        body.add(wipers.group);
        for(const original of lookup.get('wipers')??[])original.visible=false;
      }
    }
    const namedMirrors=lookup.get('mirrorrglassf')??[];
    for(const node of namedMirrors)node.traverse(mesh=>{
      if(!mesh.isMesh||Array.isArray(mesh.material))return;
      mesh.material=mesh.material.clone();mesh.material.name='Mirror';
    });
    if(namedMirrors.length)mirrors=makeMirrors(body,model,driver,size,new THREE.Vector3(1,1,1),{rear:false});
  }
  const fabrics=new Map(),loader=new THREE.TextureLoader();
  function tune(value){
    const selected=normalizeTune(value);
    const finish=tuneOptions.paint.choices[selected.paint].color;
    const livery=tuneOptions.livery.choices[selected.livery].color;
    for(const [mat,initial] of paint){mat.color.copy(initial);if(finish!==undefined||livery!==undefined)mat.color.setHex(livery??finish);}
    let fabric=null;
    if(truck&&selected.cabinFabric!=='factory'){
      if(!fabrics.has(selected.cabinFabric)){
        const map=loader.load(new URL('daf-'+selected.cabinFabric+'.webp',assets).href);
        map.colorSpace=THREE.SRGBColorSpace;map.flipY=false;map.wrapS=map.wrapT=THREE.RepeatWrapping;map.anisotropy=8;
        fabrics.set(selected.cabinFabric,map);
      }
      fabric=fabrics.get(selected.cabinFabric);
    }
    for(const [mat,initialMap] of cloth){mat.map=fabric??initialMap;mat.needsUpdate=true;}
  }
  tune(car.tune);
  const steeringAxis=new THREE.Vector3(0,.44,-.898).normalize();
  const steeringRest=steering?.quaternion.clone(),steeringTurn=new THREE.Quaternion();
  let previous=-1;
  function update(state,camera,dt,time,options){
    const inside=cockpit&&camera===1;
    if(camera!==previous){
      previous=camera;
      for(const [mat,opacity,transparent] of glass){
        mat.transparent=inside||transparent;mat.opacity=inside?Math.min(.17,opacity):opacity;mat.depthWrite=!inside;mat.needsUpdate=true;
      }
      if(panel)panel.screen.visible=inside;
    }
    wheelRig.update(camera,state,options.groundHeight);
    for(const wheel of wheels)wheel.spin.rotation.x+=state.v/wheel.radius*dt;
    if(steering)steering.quaternion.copy(steeringTurn.setFromAxisAngle(steeringAxis,state.steer*7.8)).multiply(steeringRest);
    for(const mat of brakes){mat.emissive.setHex(0xe2190b);mat.emissiveIntensity=(options.lights?.43:.05)+state.brake*2.4;}
    for(const mat of headlights){mat.emissive.setHex(0xe0eeff);mat.emissiveIntensity=options.lights?1.75:.035;}
    if(inside)panel.draw(state,options,time,car.redline);
    wipers?.update(dt,options.rain??0,options.wipers??0,Math.abs(state.v),inside);
    mirrors?.visible(inside);
    media?.update(time,inside,state,options.navigation,options.units==='mph',options.nowPlaying,options.hasMusic,options.consolePage,options.minimap);
    damage.apply(state);
  }
  return {root,body,driver,hood,size,car,update,setTune:tune,mirrors,consoleSurfaces:media?[media.surface]:[]};
}
