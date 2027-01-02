import {makeStreamWorld} from './worldStreamer.js';
import {roomVehicles} from './room-vehicles.js';

import * as THREE from './vendor/three.module.js';
import { clamp, mix, mod, qualityLevels, random, viewDistances } from './data.js?v=16';
import { loadVehicleVisual } from './cars.js?v=38';
import { createHelm } from './vehicle-cockpits.js?v=34';
import {ocean} from './ocean.js';
import { makeWinter } from './winter.js';
import { makeLandscape, makeEnvironment } from './landscape.js?v=32';
import { makeCityLandscape,waterLevel } from './manhattan.js?v=38';
import {boats,marinas,createBoat,boatVisual,replaceBoatModel,waterWave} from './boats.js?v=38';
import { createVehicle } from './physics.js?v=38';
import { createPlaneFlight } from './flight.js?v=29';
import { fleet } from './fleet.js';
import { loadTrafficModels, makeTraffic } from './traffic.js?v=32';
import { makeVehicleEffects } from './vehicle-effects.js?v=28';
import { keepChaseClear, lookAround, mouseFlightAxis, orbitCamera } from './camera-rig.js';

import { driverAssistance } from './driver-assist.js?v=31';
import {ignition,escapeAssist,patrolUnit,decayWanted} from './city-operations.js';
import {nearestStreet} from './road-navigation.js?v=30';
import {watchRenderer} from './render-watch.js';
import { frameBudget } from './frame-budget.js';
import { rangeGear, rangeShops, allowShops, weaponDial, buildRangeModel } from './range-gear.js';
import { readController } from './controller.js';
import {setModelXDoors} from './vehicle-trim.js';
import {createWalker} from './on-foot.js';
import {actionFX} from './action-fx.js';
import {preloadStock} from './hudson-props.js';
import {settleModels,prepareCanopy} from './city-models.js';
import {streetCast} from './street-cast.js';
import {holdDoor,poseGear} from './aim-rig.js';
import {hudsonLight} from './hudson-light.js';
import {createRooms} from './rooms-nyc.js';

const HANDLED=new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','KeyC','KeyR','KeyQ','KeyE','KeyH','KeyV','KeyM','KeyF','KeyB','KeyZ','KeyX','KeyK','KeyJ','KeyP','KeyL','KeyI','KeyU','KeyO','Comma','Period','KeyG','KeyT','KeyY','KeyN','Home']);
for(const key of ['Enter','ShiftLeft','ShiftRight'])HANDLED.add(key);
import {drivePose,cockpitArms} from './aim-rig.js';
import {trafficSpec} from './traffic-detail.js';
import {streetSeats} from './street-seats.js';
import {vehicleLog} from './vehicle-history.js';
const PHYSICS_STEP=1/120;
const fade=(value,target,rate,dt)=>mix(value,target,1-Math.exp(-rate*dt));

function rendererFor(quality,host,logarithmicDepthBuffer=false,post=false) {
  // The HDR path draws the scene into its own target. The canvas only ever
  // sees a full-screen quad, where multisampling adds a redundant resolve.
  const renderer=new THREE.WebGLRenderer({antialias:!post&&!quality.performance,powerPreference:'high-performance',logarithmicDepthBuffer});
  renderer.setPixelRatio(Math.min(quality.ratio,Math.max(1,window.devicePixelRatio)*(quality.ratio>1.5?1.36:1)));
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.10;
  host.append(renderer.domElement);
  return renderer;
}
function disposeScene(root) {
  const geometries=new Set(),materials=new Set(),textures=new Set();
  root.traverse(o=>{
    if(o.geometry) geometries.add(o.geometry);
    if(o.material) for (const m of [].concat(o.material)) materials.add(m);
    if(o.shadow?.map) o.shadow.map.dispose();
    if(o.isInstancedMesh) o.dispose();
  });
  for(const m of materials) {
    for(const value of Object.values(m)) if(value?.isTexture) textures.add(value);
    m.dispose();
  }
  for(const t of textures) t.dispose();
  for(const g of geometries) g.dispose();
}

export function makeShowroom(host,initial) {
  const renderer=rendererFor({ratio:1.4},host);
  renderer.setClearColor(0x111827);
  const scene=new THREE.Scene();
  scene.background=new THREE.Color(0x121824);
  scene.fog=new THREE.Fog(0x121824,14,31);
  const camera=new THREE.PerspectiveCamera(36,1,.12,100);
  const environment=makeEnvironment(renderer,[0x555762,0x939393],false,true);
  scene.environment=environment.texture;
  const floor=new THREE.Mesh(new THREE.PlaneGeometry(80,80),new THREE.MeshPhysicalMaterial({color:0x202838,metalness:.34,roughness:.56}));
  floor.rotation.x=-Math.PI/2;
  floor.receiveShadow=true;
  scene.add(floor);
  const pad=new THREE.Mesh(new THREE.CylinderGeometry(3.12,3.15,.09,100),new THREE.MeshPhysicalMaterial({color:0x323b4b,metalness:.48,roughness:.43}));
  pad.position.y=-.012;
  pad.receiveShadow=true;scene.add(pad);
  const stripe=new THREE.Mesh(new THREE.RingGeometry(3.0,3.018,96),new THREE.MeshBasicMaterial({color:0x61d2c1,side:THREE.DoubleSide}));
  stripe.rotation.x=-Math.PI/2;stripe.position.y=.04;scene.add(stripe);
  const key=new THREE.DirectionalLight(0xfff2e3,3.33);
  key.position.set(-4,7,-3);key.castShadow=true;
  key.shadow.mapSize.set(1536,1536);key.shadow.normalBias=.02;
  Object.assign(key.shadow.camera,{left:-4,right:4,top:4,bottom:-4});
  const rim=new THREE.DirectionalLight(0xc4d9ff,2.3);rim.position.set(4,2,4);
  const fill=new THREE.DirectionalLight(0xa3eddf,.68);fill.position.set(-5,1.8,4);
  scene.add(key,rim,fill,new THREE.HemisphereLight(0xe9f0ff,0x4e536c,1.16));
  let object=null,carId='',active=false,frame=0,angle=-2.28,elevation=.285,drag=null,previous=0;
  let selection=0,requestedCar=initial,loadingCar;
  let frontOpen=0,rearOpen=0,frontTarget=0,rearTarget=0,nightStudio=false,autoRotate=true;
  const frontButton=document.getElementById('studio-front-doors'),rearButton=document.getElementById('studio-rear-doors');
  function toggleButton(id,pressed){
    document.getElementById(id)?.setAttribute('aria-pressed',String(pressed));
  }
  document.getElementById('studio-light')?.addEventListener('click',()=>{
    nightStudio=!nightStudio;
    toggleButton('studio-light',nightStudio);
    key.intensity=nightStudio?1.65:3.33;
    rim.intensity=nightStudio?3.4:2.3;
    fill.intensity=nightStudio?1.6:.68;
    scene.environmentIntensity=nightStudio?.68:1;
    renderer.shadowMap.needsUpdate=true;
  });
  document.getElementById('studio-spin')?.addEventListener('click',()=>{
    autoRotate=!autoRotate;toggleButton('studio-spin',autoRotate);
  });
  frontButton?.addEventListener('click',()=>{frontTarget=1-frontTarget;toggleButton(frontButton.id,frontTarget===1);});
  rearButton?.addEventListener('click',()=>{rearTarget=1-rearTarget;toggleButton(rearButton.id,rearTarget===1);});
  renderer.shadowMap.autoUpdate=false;
  renderer.shadowMap.needsUpdate=true;
  const target=new THREE.Vector3(0,.62,0);
  async function setCar(car) {
    requestedCar=car;
    if(car.id===carId){
      if(object?.car.id===car.id){object.body.position.y=car.rideHeight??0;renderer.shadowMap.needsUpdate=true;}
      if(object?.car.id===car.id)object.setTune(car.tune);
      return;
    }
    carId=car.id;
    frontOpen=rearOpen=frontTarget=rearTarget=0;
    for(const button of [frontButton,rearButton])if(button){button.hidden=true;toggleButton(button.id,false);}
    const request=++selection;
    loadingCar?.abort();
    loadingCar=new AbortController();
    const caption=host.querySelector('.showroom-caption');
    if(caption) caption.textContent='LOADING '+car.name.toUpperCase();
    try {
      const next=await loadVehicleVisual(car,{signal:loadingCar.signal});
      if(request!==selection){disposeScene(next.root);return;}
      if(object) {scene.remove(object.root);disposeScene(object.root);}
      object=next;
      if(next.doors?.length===4)for(const button of [frontButton,rearButton])if(button)button.hidden=false;
      object.setTune(requestedCar.tune);
      object.body.position.y=requestedCar.rideHeight??0;
      object.root.position.y=.036;
      scene.add(object.root);
      renderer.shadowMap.needsUpdate=true;
      if(caption) caption.textContent='3D SHOWROOM · DRAG TO ROTATE';
    } catch(error) {
      if(request!==selection)return;
      carId='';
      if(caption)caption.textContent='CAR PREVIEW COULD NOT LOAD';
      console.error(error);
    }
  }
  function render(now) {
    if(!active) return;
    const w=host.clientWidth,h=host.clientHeight;
    if(w>0&&h>0) {
      const dt=previous?Math.min((now-previous)/1000,.05):0;
      if(!drag&&autoRotate) angle+=dt*.16;
      if(object?.doors?.length&&(frontOpen!==frontTarget||rearOpen!==rearTarget)){
        const ease=(current,target)=>Math.abs(current-target)<.002?target:current+(target-current)*(1-Math.exp(-4.8*dt));
        frontOpen=ease(frontOpen,frontTarget);rearOpen=ease(rearOpen,rearTarget);
        setModelXDoors(object.doors,frontOpen,rearOpen);
        renderer.shadowMap.needsUpdate=true;
      }
      if(camera.aspect!==w/h||!renderer.domElement.style.width) {
        camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);
        renderer.domElement.style.width='100%';renderer.domElement.style.height='100%';
      }
      const r=Math.max(7.3,6.85/Math.max(.68,camera.aspect))*(object?Math.max(.85,object.size.length/4.65):1);
      camera.position.set(Math.sin(angle)*r,Math.tan(elevation)*r,Math.cos(angle)*r);
      camera.lookAt(target);
      renderer.render(scene,camera);
    }
    previous=now;
    frame=requestAnimationFrame(render);
  }
  function setActive(value) {
    if(active===value) return;
    active=value;
    cancelAnimationFrame(frame);previous=0;
    if(value) {
      const w=host.clientWidth,h=host.clientHeight;
      if(w&&h){renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
      frame=requestAnimationFrame(render);
    }
  }
  host.addEventListener('pointerdown',e=>{drag={id:e.pointerId,x:e.clientX,y:e.clientY};host.setPointerCapture(e.pointerId);});
  host.addEventListener('pointermove',e=>{
    if(drag?.id!==e.pointerId) return;
    angle-=(e.clientX-drag.x)*.012;
    elevation=clamp(elevation+(e.clientY-drag.y)*.007,.08,.77);
    drag.x=e.clientX;drag.y=e.clientY;
  });
  host.addEventListener('lostpointercapture',()=>drag=null);
  setCar(initial);
  return {setActive,setCar};
}

export { makeAudio } from './audio.js';

function rainEffect(scene,count) {
  const drops=new Float32Array(count*3),positions=new Float32Array(count*6);
  const rng=random(358272);
  const scatter=(i,fresh)=>{
    drops[i]=(rng()-.5)*62;
    drops[i+1]=fresh?rng()*26:16+rng()*9;
    drops[i+2]=(rng()-.5)*73;
  };
  for(let i=0;i<drops.length;i+=3) scatter(i,true);
  const g=new THREE.BufferGeometry();
  const attr=new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position',attr);
  const m=new THREE.LineBasicMaterial({color:0xc1d9ee,transparent:true,opacity:.29,depthWrite:false});
  const streaks=new THREE.LineSegments(g,m);
  streaks.frustumCulled=false;
  scene.add(streaks);
  return (camera,dt,intensity,speed)=>{
    streaks.visible=intensity>.08;
    if(!streaks.visible) return;
    m.opacity=clamp(intensity*.36,.03,.30);
    streaks.position.copy(camera);
    for(let i=0,j=0;i<drops.length;i+=3,j+=6) {
      drops[i]+=dt*2.8;drops[i+1]-=dt*22;
      if(drops[i+1]<-5) scatter(i,false);
      positions[j]=drops[i];positions[j+1]=drops[i+1];positions[j+2]=drops[i+2];
      positions[j+3]=drops[i]-.15;
      positions[j+4]=drops[i+1]+.84+speed*.006;
      positions[j+5]=drops[i+2]-.20;
    }
    attr.needsUpdate=true;
  };
}

function makeTyreParticles(scene,quality) {
  const count=Math.round(quality.rain*.55);
  const positions=new Float32Array(count*3),opacities=new Float32Array(count),radii=new Float32Array(count);
  const particles=[];
  const rng=random(60173);
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('alpha',new THREE.BufferAttribute(opacities,1).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('radius',new THREE.BufferAttribute(radii,1).setUsage(THREE.DynamicDrawUsage));
  const mat=new THREE.ShaderMaterial({
    depthWrite:false,transparent:true,
    uniforms:{dust:{value:new THREE.Color(0xb9c6cc)},scale:{value:490}},
    vertexShader:`attribute float alpha;attribute float radius;varying float opacity;uniform float scale;
      void main(){vec4 p=modelViewMatrix*vec4(position,1.);gl_PointSize=clamp(radius*scale/max(1.,-p.z),1.,96.);opacity=alpha;gl_Position=projectionMatrix*p;}`,
    fragmentShader:`varying float opacity;uniform vec3 dust;
      void main(){float r=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(dust,opacity*pow(clamp(1.-r*r,0.,1.),3.));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  });
  const spray=new THREE.Points(geometry,mat);
  spray.frustumCulled=false;
  spray.visible=false;
  scene.add(spray);
  let pending=0;
  function update(pos,state,dt,rain) {
    const speed=Math.abs(state.v);
    const wet=rain>.16;
    const loose=state.surface==='gravel';
    const slip=Math.max(0,state.slip-.13);
    const powder=state.ice?0:state.snow||0;
    const emission=powder>.1?powder*clamp(speed*.039+state.wheelSpin*.073+slip*2,0,1.48):speed>4?clamp((wet?rain*speed*.056:0)+(loose?.65:0)+slip*.93,0,1.9):0;
    mat.uniforms.dust.value.set(powder>.1?0xe9f3fc:wet?0xafc1d1:loose?0xa18f77:0xc4ccd0);
    pending+=emission*dt*117;
    if(pending>=1) {
      const fx=Math.sin(state.yaw),fz=Math.cos(state.yaw);
      while(pending>=1) {
        const spinning=state.patches?.reduce((best,w)=>Math.abs(w.spin)>Math.abs(best.spin)?w:best);
        const s=spinning&&Math.abs(spinning.spin)>2&&rng()<.64?spinning.side*.83:rng()<.5?-.83:.83;
        const axle=spinning?.front&&Math.abs(spinning.spin)>2?-1.24:1.29;
        if(particles.length>=count) particles.shift();
        particles.push({x:pos.x-fx*axle+fz*s,y:pos.y+.09,z:pos.z-fz*axle-fx*s,
          vx:fx*speed*.24+(rng()-.5)*2,vz:fz*speed*.24+(rng()-.5)*2,life:.42+rng()*.30,age:0,size:.09+rng()*.14});
        pending--;
      }
    }
    let index=0;
    for(const p of particles) {
      p.age+=dt;
      if(p.age>=p.life) continue;
      p.x+=p.vx*dt;p.z+=p.vz*dt;p.y+=dt*(powder>.1?1.46:wet?.49:.77);
      positions[index*3]=p.x;positions[index*3+1]=p.y;positions[index*3+2]=p.z;
      opacities[index]=.24*(1-p.age/p.life);radii[index]=p.size+p.age*.87;
      particles[index++]=p;
    }
    particles.length=index;
    spray.visible=index>0;
    geometry.setDrawRange(0,index);
    for(const attr of Object.values(geometry.attributes)) attr.needsUpdate=true;
  }
  return {update,resize(height){mat.uniforms.scale.value=height*.85;},clear(){particles.length=0;pending=0;}};
}

function raceWeather(mode,trackWeather,time) {
  const choice=mode==='circuit'?trackWeather:mode;
  if (choice==='snow') return {rain:0,snow:.88,fog:.24,label:'Snow'};
  if (choice==='rain') return {rain:.88,fog:.12,label:'Rain'};
  if (choice==='fog') return {rain:.05,fog:.89,label:'Fog'};
  if (choice==='clear') return {rain:0,fog:0,label:'Clear'};
  const t=mod(time,100);
  const rain=t<23?0:t<43?(t-23)/20:t<72?1:Math.max(0,1-(t-72)/22);
  const fog=.14+.16*Math.sin(time*.045)+rain*.18;
  return {rain,fog:clamp(fog,0,.45),label:rain>.58?'Rain':rain>.12?'Light rain':'Clearing'};
}

// Find the measured lens centre per side. Large combined meshes can
// contain both lenses. Keep the actual local attachment as the source,
// including when the cockpit camera hides the outer shell.
function lampSockets({body,size}){
  body.updateWorldMatrix(true,true);
  const inv=body.matrixWorld.clone().invert(),p=new THREE.Vector3(),sockets=new Map();
  body.traverse(mesh=>{
    if(!mesh.isMesh||mesh.isSkinnedMesh)return;
    const materials=[].concat(mesh.material),geometry=mesh.geometry;
    const lens=materials.map(m=>/^(LED_Red|LED$|Lamp_Red|Projector)|head.?lamp|head.?light|tail.?light/i.test(m?.name));
    if(!mesh.userData.lampEnd&&!lens.some(Boolean))return;
    const matrix=new THREE.Matrix4().multiplyMatrices(inv,mesh.matrixWorld);
    const bounds=new Map(),attr=geometry.attributes.position,idx=geometry.index;
    if(!attr)return;
    const groups=materials.length>1?geometry.groups:[{start:0,count:idx?.count??attr.count,materialIndex:0}];
    for(const g of groups){
      if(!mesh.userData.lampEnd&&!lens[g.materialIndex])continue;
      for(let j=g.start;j<g.start+g.count;j++){
        p.fromBufferAttribute(attr,idx?idx.getX(j):j).applyMatrix4(matrix);
        if(Math.abs(p.z)<size.length*.27||Math.abs(p.x)<size.width*.08)continue;
        const key=Math.sign(p.x)*(p.z>0?1:2);
        if(!bounds.has(key))bounds.set(key,new THREE.Box3());
        bounds.get(key).expandByPoint(p);
      }
    }
    for(const [key,b] of bounds){
      const point=b.getCenter(new THREE.Vector3()),score=(mesh.userData.lampEnd?0:size.length)+Math.abs(point.z);
      if(score>(sockets.get(key)?.score??0))sockets.set(key,{mesh,score,point:point.applyMatrix4(matrix.clone().invert())});
    }
  });
  return sockets;
}
function makeLamps(scene,visual) {
  const sockets=lampSockets(visual),body=visual.body;
  const source=(light,key)=>{
    const ref=sockets.get(key);
    if(!ref)return false;
    ref.mesh.updateWorldMatrix(true,false);
    light.position.copy(ref.point).applyMatrix4(ref.mesh.matrixWorld);
    body.worldToLocal(light.position);
    return true;
  };
  const lights=new THREE.Group();
  const front=[],back=[];
  for(const side of [-1,1]) {
    const head=new THREE.SpotLight(0xe9eeff,0,96,.34,.54,2);
    head.userData.side=side;
    head.target.position.set(side*1.48,.03,28);
    const tail=new THREE.PointLight(0xef261b,0,8,2);
    tail.userData.side=side;
    const reverse=new THREE.SpotLight(0xf2f3ff,0,17,.56,.61,2);
    reverse.position.copy(tail.position);
    reverse.target.position.set(side*1.02,.05,-13);
    front.push(head);back.push({tail,reverse});
    lights.add(head,head.target,tail,reverse,reverse.target);
  }
  body.add(lights);
  let on=false;
  function update(position,rotation,state,enabled,high){
    on=enabled;
    const electrical=1-clamp(state.flood??0,0,1);
    for(const [i,head] of front.entries()){
      head.intensity=enabled&&source(head,head.userData.side)?(high?2130:1040)*electrical:0;
      head.angle=high?.31:.34;head.distance=high?142:87;
      head.target.position.y=high?.60:.025;
      head.target.position.z=high?60:27;
      const follow=clamp(state.steer*14+state.rotation*2,-3.5,3.5);
      head.target.position.x=(i===0?-1:1)*(high?1.46:2.48)+follow;
      head.target.position.y+=clamp(state.load*.023,-.19,.17);
      head.penumbra=high?.42:.61;
    }
    for(const {tail,reverse} of back){
      const brake=!state.parked&&state.gear>=0?state.brake:0;
      if(!source(tail,tail.userData.side*2)){tail.intensity=reverse.intensity=0;continue;}
      reverse.position.copy(tail.position);
      tail.intensity=((enabled?2.8:0)+brake*15)*electrical;
      reverse.intensity=state.gear<0&&!state.parked?28*electrical:0;
    }
  }
  return {update,dispose(){lights.removeFromParent();},get on(){return on;}};
}

function contactShadow() {
  const bitmap=document.createElement('canvas');
  bitmap.width=bitmap.height=96;
  const ctx=bitmap.getContext('2d');
  const gradient=ctx.createRadialGradient(48,48,4,48,48,46);
  gradient.addColorStop(0,'#020508c0');
  gradient.addColorStop(.43,'#020508a0');
  gradient.addColorStop(1,'#02050800');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,96,96);
  const texture=new THREE.CanvasTexture(bitmap);
  texture.colorSpace=THREE.SRGBColorSpace;
  const geometry=new THREE.PlaneGeometry(3.06,5.8);
  geometry.rotateX(-Math.PI/2);
  return new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,opacity:.78,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}));
}

export async function makeSession({host,course,car,audio,options,updateHud,readNavigation=()=>null,readConsole=()=>undefined,readMinimap=()=>null,reportLoad=()=>{},requestConsole,consoleControl,requestPause,requestMap,requestGarage,requestBoatGarage,isDialogOpen,bestLap,lost,readRoomPeers=()=>[],roomRegion}) {
  const drawHud=updateHud;
  const automatic=options.quality==='auto';
  const hardware=await window.gtGraphics?.resources?.().catch(()=>null);
  const cores=hardware?.threads??navigator.hardwareConcurrency??8;
  const modestHardware=cores<=4||(hardware?.totalGB??navigator.deviceMemory??8)<=4;
  const quality=qualityLevels[automatic?(modestHardware?'performance':'balanced'):options.quality];
  function tuneAutomatic(scale){
    if(!automatic)return;
    options.resolution=1080;
    options.viewDistance=scale<.84||navigator.connection?.saveData?'compact':'standard';
    options.foliageDensity=scale<.84?'low':'normal';
    // Keep shader keys stable under load. Adapt shadow cadence instead.
    options.shadowDetail='on';
  }
  tuneAutomatic(1);
  let [visual,trafficModels]=await Promise.all([
    loadVehicleVisual(car,{cockpit:true}),
    course.openWorld?loadTrafficModels():[],
  ]);
  const renderer=rendererFor(quality,host,!!course.data?.tileSource,true);
  const gl=renderer.getContext(),gpuInfo=gl.getExtension('WEBGL_debug_renderer_info');
  const chip=gpuInfo?String(gl.getParameter(gpuInfo.UNMASKED_RENDERER_WEBGL)):'';
  const sharedGPU=/Intel|Iris|Vega|Radeon\(TM\) Graphics|SwiftShader/i.test(chip);
  const smallCache=modestHardware||/SwiftShader/i.test(chip)||(hardware?.freeGB??8)<5;
  const warmCount=smallCache?3:sharedGPU?4:7;
  const roomy=!smallCache&&!sharedGPU;
  options.prefetchBlocks=roomy?32:smallCache?12:18;
  const lighting=hudsonLight(renderer,quality),monitor=watchRenderer(renderer,automatic);
  let suspended=false,recoveryTimer,safeDraw=false;
  renderer.shadowMap.enabled=options.shadowDetail!=='off';
  const canvas=renderer.domElement;
  canvas.tabIndex=-1;
  canvas.setAttribute('aria-label','3D driving view');
  const scene=new THREE.Scene();
  const open=course.openWorld===true;
  const camera=new THREE.PerspectiveCamera(57,1,.055,open?15600:2390);
  renderer.shadowMap.autoUpdate=!open;
  renderer.shadowMap.needsUpdate=true;
  const contact=contactShadow();
  const flightDeck=course.openWorld?createHelm(scene,true):null,boatDeck=course.openWorld&&!course.data.leftHandTraffic?createHelm(scene,false):null;
  scene.add(visual.root,contact);
  let world;
  reportLoad('terrain');
  try {
    world=course.data?.live?await makeStreamWorld(scene,renderer,course,quality,options):open?await makeCityLandscape(scene,renderer,course,quality,options):makeLandscape(scene,renderer,course,quality,options);
  } catch(error) {
    disposeScene(scene);renderer.dispose();renderer.forceContextLoss();canvas.remove();
    throw error;
  }
  const winter=makeWinter(scene,quality,course.data?.getHeight??world.surfaceHeight,(x,z)=>{
    if(open){const type=course.data.getCell(x,z);return type>0&&type<8&&type!==5&&!course.data.waterDepth?.(x,z);}
    return true;
  });
  world.setSnow(winter.amount);
  const rain=rainEffect(scene,quality.rain);
  const tyreParticles=makeTyreParticles(scene,quality);
  let effects=makeVehicleEffects(scene,quality,{...visual,car});
  let lamps=makeLamps(scene,visual);
  const trafficRoot=new THREE.Group();scene.add(trafficRoot);
  const trafficFleet={root:new THREE.Group()};
  if(open)scene.add(trafficFleet.root);
  const createTraffic=()=>makeTraffic(trafficRoot,course,quality,options.traffic,world.night,trafficModels,audio,camera,trafficFleet);
  let activeTraffic=open?createTraffic():null,trafficGraph=course.data?.traffic,
    trafficCenter=null,trafficRegion=course.data?.usingSurvey;
  const traffic=open?new Proxy({},{get:(_,prop)=>activeTraffic[prop]}):null;
  
  let vehicle=createVehicle({...car,collisionWidth:visual.size.width,collisionLength:visual.size.length},course,traffic);
  let state=vehicle.state;
  let otherVehicles;
  let driver=driverAssistance(options,car);
  let radar=null,nextScan=0;
  state.damageEnabled=options.damageModel!=='off';
  state.driverAssist=driver.status;
  function setDrivingOptions(settings){
    for(const key of ['aeb','laneAssist','blindSpot','damageModel','cruisePercent','steeringFeel'])options[key]=settings[key];
    driver.setTarget(options.cruisePercent);
    state.damageEnabled=options.damageModel!=='off';
    if(!state.damageEnabled){
      for(const part in state.systems)state.systems[part]=0;
      state.panels.fill(0);state.damagePoints.set([0,1,0,-1,1,0,-1,0]);state.damage=0;state.repairing=false;
    }
  }
  const tyreGround=course.data?.roadSurface?(x,z)=>{
    const {y,level,slopeX=0,slopeZ=0}=state.road;
    const road=course.data.roadSurface(x,z,y,state.yaw,level);
    if(road)return road.y;
    return level>0?y+(x-state.x)*slopeX+(z-state.z)*slopeZ:course.data.getHeight(x,z);
  }:course.data?.getHeight;
  const screenRay=new THREE.Raycaster(),screenPointer=new THREE.Vector2();
  state.bodyWidth=visual.size.width;state.bodyLength=visual.size.length;
  let logbook=vehicleLog(car.id);
  state.odometer=logbook.meters;
  state.bodyMass=car.mass;state.bodyWheelbase=car.wheelbase;
  const trial=!open&&options.mode==='trial';
  const manual=options.transmission==='manual',assist=options.assist==='on';
  const keys=new Set();
  let controllerButtons=0;
  let cruisePressed=null;
  const target=new THREE.Vector3(),eye=new THREE.Vector3(),focus=new THREE.Vector3(),position=new THREE.Vector3(),anchor=new THREE.Vector3();
  const cameraFloor=open?(x,z)=>course.data.getCell(x,z,true)||course.data.isCoastalLand(x,z)?course.data.getHeight(x,z):.42:world.surfaceHeight;
  const cameraWall=open?(x,z,y,margin)=>course.data.getCell(x,z)===5&&y<course.data.getHeight(x,z)+course.data.obstacleHeight(x,z)+margin:null;
  let orbitYaw=0,orbitPitch=0,drag=null,mouseArmed=false,mousePitch=0,mouseRoll=0;
  const pointerEvents=new AbortController();
  let cameraMode=Number(options.camera),cameraFresh=true;
  let controlsLocked=false,disposed=false,frame=0,previous=0,accumulator=0,gameTime=0,flightTime=0,time=0,lap=1,lapDistance=0,checkpoint=0,invalid=false;
  let frameTimer=0,timerFallback=false,slowFrames=0,normalFrames=0;
  let lastS=25,notice='',noticeTime=0,hudTime=0,countdown=trial?3:0,fps=0,drawTimes=[],travel=0;
  let viewportWidth=0,viewportHeight=0;
  let blockedFor=0;
  let autoSignal=0,autoStarted=0,autoUntil=0;
  let lampsForced=null,wiperMode=0,highBeam=false,signal=0,signalYaw=null,signalStarted=0,signalTurned=false;
  let lastGrade=0,headBump=0,headVelocity=0;
  let shellHeight=0,wasInWater=false,lookUp=0;
  let shadowX=Infinity,shadowZ=Infinity,shadowYaw=Infinity;
  let wantedHeat=0,lastOffense=-Infinity,impactCooldown=0;
  const heatLimit=()=>options.pursuit==='six'?6:5;
  const addHeat=amount=>{if(options.pursuit!=='off'){wantedHeat=Math.min(heatLimit(),wantedHeat+amount);lastOffense=gameTime;}};
  let walker=null;
  const interiors=open?createRooms({scene,course,enabled:options.buildingInteriors!=='off',rayGlass:options.rayGlass!=='off'}):null;
  let gearIndex=0, gearUnlocked=localStorage.getItem('gt11.minigun')==='1', gearAim=false, gearModel=null;
  let lastCycle=-Infinity,lastPulse=-Infinity;
  const rangeHud=document.getElementById('range-gear');
  const rangeName=rangeHud.querySelector('strong');
  scene.add(camera);
  let firearms=options.firearms!=='off',lastPunch=-Infinity;
  allowShops(firearms);
  const fx=actionFX(scene,rangeHud,(x,z,y)=>course.locate(x,z,y,0)?.y,()=>interiors?.space?.key??null);
  const tip=rangeHud.querySelector('.range-card small');
  function helpGear(){tip.textContent=firearms?'Tab wheel · RMB aim · LMB fire / punch':'LMB punch · Firearms off';}
  helpGear();
  function setFirearms(value){
    firearms=value!=='off';allowShops(firearms);cast?.setFirearms(firearms);
    if(!firearms){
      if(dial.open)dial.close();
      setGear(0);aimBlend=kickBack=0;lastPulse=hitTime=-Infinity;fx.clearWeapons();
      updateGear();
    }
    helpGear();
  }
  const capacity=[0,17,30,5,20,120],ammo=capacity.slice();
  let reloadUntil=0,kickBack=0,health=100;
  const count=document.createElement('span');rangeName.after(count);
  function reload(){if(armed()&&!reloadUntil&&ammo[gearIndex]<capacity[gearIndex]){
    reloadUntil=performance.now()+(gearIndex===5?2280:1280);audio.rangeSelect();
  }}
  function struck(amount){
    if(!walker?.active||walker.inside)return;
    fx.hit(walker.pose);health-=amount;kickBack=.048;
    if(health<=0){backToCar();health=100;message('Recovered at your vehicle',3);}
  }
  const dial=weaponDial(rangeHud),cast=open?streetCast({crowds:options.pedestrians!=='off',scene,renderer,camera,course,audio,disposeScene,message,fx,struck,firearms,stains:options.impactStains!=='off',report:()=>addHeat(.25)}):null;
  const shotRay=new THREE.Raycaster(),center=new THREE.Vector2();
  let trigger=false,lookYaw=0,lookPitch=0,aimBlend=0,hitTime=-Infinity;
  const limit=()=>!firearms?1:rangeGear.length-(gearUnlocked?0:1);
  const patrol=open?patrolUnit(scene,cast,course,message,()=>{wantedHeat=0;backToCar();message('Detained · Returned to vehicle',3);}):null;
  let startMotor=open?ignition(car):null,borrowed=null,entry=null,ride=null,recovery=escapeAssist(),resumeUntil=0;
  const home={car,visual,vehicle,driver};
  const seats=streetSeats(scene,disposeScene,course,retireCab);
  let passenger=null,seatActor=null,routeRequested=null;
  function retireCab(v){
    v.root.removeFromParent();v.mirrors?.dispose();disposeScene(v.root);
  }
  function switchCab(next){
    if(visual!==home.visual)retireCab(visual);
    else visual.root.visible=false;
    effects.dispose();lamps.dispose();logbook.close();
    ({car,visual,vehicle,driver}=next);state=vehicle.state;
    if(!visual.root.parent)scene.add(visual.root);
    visual.root.visible=true;
    effects=makeVehicleEffects(scene,quality,{...visual,car});effects.resize(canvas.height);
    lamps=makeLamps(scene,visual);
    logbook=vehicleLog(car.id);
    Object.assign(state,{odometer:logbook.meters,bodyWidth:visual.size.width,bodyLength:visual.size.length,
      bodyMass:car.mass,bodyWheelbase:car.wheelbase,driverAssist:driver.status,damageEnabled:options.damageModel!=='off'});
    walker?.bind(vehicle,visual.doors);
    recovery=escapeAssist();resumeUntil=blockedFor=accumulator=0;
    radar=null;nextScan=0;
  }
  function restoreGarage(){
    cancelEntry();passenger=routeRequested=borrowed=null;
    if(visual!==home.visual)switchCab(home);
  }
  function cancelEntry(){
    if(entry){
      const {n,preview}=entry;n.entering=n.detailed=false;n.exitProgress=0;n.entryVisual=null;
      if(preview)retireCab(preview);
    }
    entry=null;
  }
  function nearbyVehicle(){
    if(!walker?.active||walker.inside||walker.busy||ride)return;
    const p=walker.pose;
    let best=null,gap=3.25;
    for(const n of traffic?.cars??[]){
      if(n.curbStop||!n.carId||Math.abs(n.speed)>.85||Math.abs(p.y-n.y)>1.55)continue;
      const along=n.kind?Math.max(0,n.bodyLength*.5-1.16):0;
      const d=Math.hypot(n.x+Math.sin(n.yaw)*along-p.x,n.z+Math.cos(n.yaw)*along-p.z);
      if(d<gap){best=n;gap=d;}
    }
    return best;
  }
  function access(dt){
    const n=nearbyVehicle(),taxi=enabled('KeyJ')&&!n?.police;
    if(!n||(!enabled('KeyH')&&!taxi)){cancelEntry();return;}
    if(entry?.n!==n||entry.taxi!==taxi){
      cancelEntry();
      const spec=trafficSpec(n);
      if(!spec)return;
      const job=entry={n,taxi,time:0,spec,origin:walker.actor?.root.position.clone()};n.entering=true;
      (seats.take(n)??loadVehicleVisual(spec,{cockpit:true})).then(v=>{
        if(entry!==job||disposed){retireCab(v);return;}
        job.preview=n.entryVisual=v;n.detailed=true;v.root.visible=true;
        if(!v.root.parent)scene.add(v.root);
        v.root.position.set(n.x,n.y+.04,n.z);v.root.rotation.set(n.pitch||0,n.yaw,n.bank||0,'YXZ');
        job.side=(taxi?-1:1)*(Math.sign(v.driver.x)||1);
        job.door=v.doors?.find(d=>d.front&&d.side===job.side);
      }).catch(()=>{if(entry===job){cancelEntry();message('Car unavailable');}});
    }
    if(!entry.preview){message('Loading cabin…',.3);return;}
    const duration=taxi?1.45:n.police?6.8:2.35;
    const t=Math.min(1,(entry.time+=dt)/duration);
    const ramp=THREE.MathUtils.smoothstep;
    if(!entry.opened&&t>.17){
      entry.opened=true;audio.doorSound(!taxi);
      if(!taxi){
        const pane=entry.door?.hinge.children.find(o=>o.name==='Front door Glass');
        if(pane){fx.windowBreak(pane,n.y);audio.glass();}
        addHeat(n.police?3:1);
      }
    }
    if(entry.door)entry.door.hinge.rotation.y=(entry.door.swing??entry.side)*ramp(t,.16,.38)*(1-ramp(t,.82,1))*1.05;
    if(!taxi)n.exitProgress=ramp(t,.37,.68);
    const board=ramp(t,.63,.96);
    const actor=walker.actor;
    if(actor){
      const side=entry.side*(n.bodyWidth*.5+.58),z=entry.door?.entryZ??0;
      const x0=n.x+Math.sin(n.yaw)*z,z0=n.z+Math.cos(n.yaw)*z;
      actor.root.position.lerpVectors(entry.origin??walker.pose,new THREE.Vector3(x0+Math.cos(n.yaw)*side,n.y,z0-Math.sin(n.yaw)*side),ramp(t,0,.28));
      actor.root.position.lerp(new THREE.Vector3(x0+Math.cos(n.yaw)*entry.side*.38,n.y+Math.max(0,entry.preview.driver.y-1),z0-Math.sin(n.yaw)*entry.side*.38),board);
      actor.root.rotation.y=n.yaw-entry.side*1.38*(1-ramp(t,.58,.91));
      actor.root.position.y+=.095*Math.sin(board*Math.PI);
      actor.animate(dt,0,false,{board,reach:ramp(t,.14,.33)*(1-board)});
      holdDoor(actor,entry.door,ramp(t,.05,.18)*(1-ramp(t,.39,.64)));
    }
    message((taxi?'Passenger · Hold J':'Enter · Hold H')+' · '+Math.floor(t*100)+'%',.3);
    if(t<1)return;
    if(!traffic.take(n)){cancelEntry();return;}
    if(!taxi)seats.displace(n);
    const {spec,preview:v}=entry;entry=null;
    n.entering=false;n.detailed=false;n.entryVisual=null;
    audio.doorSound(false);backToCar(true);
    const next=createVehicle({...spec,collisionWidth:v.size.width,collisionLength:v.size.length},course,traffic);
    switchCab({car:spec,visual:v,vehicle:next,driver:driverAssistance(options,spec)});
    borrowed=n;passenger=taxi?n:null;routeRequested=null;startMotor=ignition(car,!taxi);
    Object.assign(state,{x:n.x,z:n.z,yaw:n.yaw,road:course.locate(n.x,n.z,n.y,n.yaw),passenger:taxi});
    cameraMode=0;cameraFresh=true;message(taxi?'Passenger · M destination · Cruise target in Settings':'Forced ignition · starting',3);
  }
  function rearClear(){
    for(let d=1;d<6;d++){
      const x=state.x-d*Math.sin(state.yaw),z=state.z-d*Math.cos(state.yaw);
      if(![2,7].includes(course.data.getCell(x,z))||!cast.clearBehind(x,z,state.road.y)||
        course.blocked(x,z,state.yaw,{roadY:state.road.y,collisionLength:state.bodyLength||4.6,collisionWidth:state.bodyWidth||2})||
        traffic.cars?.some(n=>Math.abs(n.y-state.road.y)<2&&Math.hypot(x-n.x,z-n.z)<n.bodyLength*.5+2))return false;
    }
    return true;
  }
  const armed=()=>firearms&&!!(walker?.active&&!ride&&!entry&&!walker.busy&&gearIndex&&!controlsLocked&&!isDialogOpen());
  function pointAt(x=0,y=0){
    if(center.x===x&&center.y===y)return;
    center.set(x,y);
    rangeHud.style.setProperty('--look-x',(50+x*50)+'%');
    rangeHud.style.setProperty('--look-y',(50-y*50)+'%');
  }
  let capturePending=false,wantLook=false;
  function lockLook(){
    wantLook=true;
    if(capturePending)return;
    if(!document.pointerLockElement&&!controlsLocked&&!isDialogOpen()){
      if(!canvas.requestPointerLock)return;
      capturePending=true;
      try{canvas.requestPointerLock()?.catch(()=>{capturePending=false;if(wantLook)message('Click the game view to capture the mouse');});}
      catch{capturePending=false;pointAt();}
    }
  }
  function releaseLook(){wantLook=false;lookYaw=orbitYaw;lookPitch=orbitPitch;if(document.pointerLockElement===canvas)document.exitPointerLock();}
  function shoot(){
    if(!armed()||dial.open)return;
    const now=performance.now(),g=rangeGear[gearIndex];
    if(now-lastPulse<g.gap)return;
    if(reloadUntil)return;
    if(!ammo[gearIndex]){reload();return;}
    lastPulse=now;addHeat(gameTime-lastOffense>2?1:.12);audio.rangePulse(g.pitch,gearIndex,walker.inside);ammo[gearIndex]--;
    kickBack=Math.min(.085,kickBack+[0,.033,.026,.071,.029,.014][gearIndex]*(.89+.22*Math.random()));
    fx.fire(gearModel,gearIndex,walker.position.y,walker.inside,!ammo[gearIndex]);
    if(!ammo[gearIndex])reload();
    camera.updateMatrixWorld();shotRay.layers.set(0);shotRay.layers.enable(6);shotRay.setFromCamera(center,camera);
    shotRay.far=145;const wall=walker.wallHit(shotRay);
    shotRay.far=wall?.distance??145;
    const pane=walker.paneHit(shotRay);
    if(cast?.shot(shotRay.ray,walker.pose,pane?.distance??shotRay.far))hitTime=now;
    else if(pane&&walker.shatter(shotRay,pane)){hitTime=now;audio.glass();}
    else if(wall)fx.mark(wall,walker.inside);
  }
  function setGear(index){
    if(!firearms)index=0;
    reloadUntil=0;
    gearAim=trigger=false;
    if(gearModel){
      gearModel.userData.retired=true;gearModel.removeFromParent();
      disposeScene(gearModel);
    }
    gearIndex=index;
    gearModel=index?buildRangeModel(rangeGear[index]):null;
    if(gearModel){
      gearModel.traverse(o=>o.layers.enable(6));
      scene.add(gearModel);
    }
    rangeName.textContent=rangeGear[index].name;
  }
  function updateGear(){
    if(reloadUntil&&performance.now()>=reloadUntil){ammo[gearIndex]=capacity[gearIndex];reloadUntil=0;audio.rangeSelect();}
    const caption=(gearIndex?(reloadUntil?'Reloading':ammo[gearIndex]+' / '+capacity[gearIndex]+'    F reload')+'   |   ':'')+health+' HP';
    if(count.textContent!==caption)count.textContent=caption;
    rangeHud.hidden=!!ride||!walker?.active||walker.busy||controlsLocked||isDialogOpen();
    if(rangeHud.hidden){gearAim=trigger=false;if(dial.open)dial.close();}
    if(isDialogOpen())releaseLook();
    rangeHud.toggleAttribute('data-hit',performance.now()-hitTime<185);
    const locked=document.pointerLockElement===canvas&&!dial.open&&!rangeHud.hidden;
    rangeHud.toggleAttribute('data-locked',locked);
    if(!locked||gearAim&&gearIndex===3)pointAt();
    rangeHud.toggleAttribute('data-armed',!!gearIndex&&!dial.open);
    rangeHud.toggleAttribute('data-aim',!rangeHud.hidden&&gearAim&&gearIndex>0);
    rangeHud.toggleAttribute('data-scope',gearAim&&gearIndex===3);
    rangeHud.toggleAttribute('data-pulse',!rangeHud.hidden&&performance.now()-lastPulse<75);
    if(gearModel)gearModel.visible=!rangeHud.hidden&&!(gearAim&&gearIndex===3);
  }
  function nearbyRangeShop(){
    return rangeShops(course.data).find(p=>Math.hypot(p.x-walker.position.x,p.z-walker.position.z)<18);
  }
  function cycleGear(event){
    if(!firearms)return;
    if(!walker?.active||walker.busy||controlsLocked||isDialogOpen()||!event.deltaY)return;
    event.preventDefault();
    const now=performance.now();
    if(now-lastCycle<96)return;
    if(dial.open){dial.scroll(Math.sign(event.deltaY));lastCycle=now;return;}
    lastCycle=now;gearAim=false;
    setGear((gearIndex+Math.sign(event.deltaY)+limit())%limit());
    audio.rangeSelect();
    updateGear();
  }
  updateHud=race=>{
    if(walker?.active){
      const {x,z,yaw,v}=walker.pose;
      Object.assign(race,{onFoot:true,x,z,yaw,speed:v,camera:0,canFly:false,district:course.district(x,z),
        notice:noticeTime?notice:ride?ride.note:world.railroad?.near?.(walker.pose)>=0?'7 Line · J to board':nearbyVehicle()?'Hold H · Drive   /   Hold J · Passenger':cast?.pickup(walker.position)?'E · Pick up sidearm':(!walker.inside&&!gearUnlocked&&nearbyRangeShop()?'Range shop · Press E to equip':walker.notice),
        engineRPM:0,rpm:0,parked:false,driverAssist:null});
    }
    drawHud({...race,renderHeight:canvas.height,wanted:Math.ceil(wantedHeat),wantedLimit:heatLimit()});
  };
  let lastImpact=-1;
  let padNeutralRequired=true,flight=null,boat=null,boatMesh=null,boatCabin=false;
  let displayMount=0,displayAngles=[],boatEpoch=0;
  const docks=course.data?.live?course.data.marinas:open&&!course.data.leftHandTraffic?marinas:[];
  let flightCamera=0;
  let selectedPlane=fleet[0],boarding=false,boardingEpoch=0;
  const uncapped=()=>!!course.data?.tileSource&&options.gtPremium&&options.frameLimit==='1000';
  const frames=new MessageChannel();
  frames.port1.onmessage=()=>{
    if(disposed)return;
    const now=performance.now();
    if(!uncapped()||document.hidden){scheduleFrame();return;}
    if(now-previous>=1)step(now);
    else frameTimer=setTimeout(()=>frames.port2.postMessage(0),1);
  };
  function graphicsBudget() {
    if(automatic)return frameBudget(Math.min(sharedGPU||modestHardware?60:120,Math.max(60,options.refreshHint||60)),true,2/3);
    const selected=Number(options.frameLimit);
    const target=uncapped()?1000:selected===1000?60:selected?Math.min(selected,options.refreshHint??selected):0;
    return frameBudget(target,options.adaptiveResolution==='on');
  }
  let budget=graphicsBudget(),lastShadow=-Infinity;

  function resize() {
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h||w===viewportWidth&&h===viewportHeight) return;
    viewportWidth=w;viewportHeight=h;
    const height=(Number(options.resolution)||720)*budget.scale;
    const cap=Math.min(renderer.capabilities.maxTextureSize,renderer.getContext().getParameter(renderer.getContext().MAX_RENDERBUFFER_SIZE));
    const ratio=Math.min(height/h,(height*16/9)/w,cap/w,cap/h);
    if(!Number.isFinite(ratio)||ratio<=0)return;
    renderer.setDrawingBufferSize(w,h,ratio);
    tyreParticles.resize(h*renderer.getPixelRatio());
    effects.resize(h*renderer.getPixelRatio());
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
  }
  function message(text,time=2) {notice=text;noticeTime=time;}
  function prepareWalker(){
    return walker??=createWalker({scene,course,vehicle,traffic,rooms:interiors,message,disposeScene,
      doors:visual.doors,canEquip:()=>firearms,finishEntry:()=>backToCar(true)});
  }
  async function stepOut(){
    if(!open||flight||boat||boarding||walker?.loading)return;
    if(Math.hypot(state.v,state.lateral)>.6||state.waterDepth>0){
      message('Stop on dry ground to step out');return;
    }
    prepareWalker();
    clearInput();driver.clear();radar=null;
    const previousSeat=seatActor;
    state.exitSide=(Math.sign(visual.driver.x)||1)*(passenger?-1:1);
    if(seatActor){cockpitArms(seatActor,false);seatActor.root.visible=false;}
    seatActor=null;
    lockLook();await walker.enter();
    if(walker.active){state.passenger=false;passenger=null;audio.doorSound(false);}
    else if(!disposed)seatActor=previousSeat;
    if(!walker.active||disposed)releaseLook();
    if(!disposed&&walker.active){
      recenter();accumulator=0;hudTime=-Infinity;effects.reset();tyreParticles.clear();
      renderer.shadowMap.needsUpdate=true;
    }
  }
  function backToCar(force=true){
    if(ride&&!force)return;
    if(!walker?.active&&!walker?.loading)return;
    cancelEntry();ride=null;
    const avatar=walker.actor;
    if(walker.leave(force)){
      seatActor=avatar;audio.doorSound(false);
      setGear(0);releaseLook();
      camera.layers.set(0);recenter();clearInput();accumulator=0;hudTime=-Infinity;
      renderer.shadowMap.needsUpdate=true;
    }
  }
  function neutralMouse() {mousePitch=mouseRoll=0;}
  function recenter() {orbitYaw=orbitPitch=lookYaw=lookPitch=0;cameraFresh=true;neutralMouse();}
  function stopDrag(e) {
    if(!e||drag?.id===e.pointerId)gearAim=trigger=false;
    if(drag&&(!e||drag.id===e.pointerId)){
      const id=drag.id;drag=null;
      if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
    }
    neutralMouse();
  }
  function disarmMouse() {
    mouseArmed=false;
    canvas.classList.remove('mouse-flight');
    stopDrag();
  }
  function pointerDown(e) {
    if(controlsLocked||isDialogOpen())return;
    if(walker?.inLift){
      if(e.button===0){
        const rect=canvas.getBoundingClientRect();
        screenPointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
        walker.selectFloor(camera,screenPointer);
        if(!walker.inLift)lockLook();
      }
      return;
    }
    if(walker?.active){lockLook();return;}
    const screens=flight?(flightCamera===1&&flightDeck.consoleSurfaces):boat?(boatCabin&&boatDeck.consoleSurfaces):cameraMode===1&&visual.consoleSurfaces;
    if(!walker?.active&&e.button===0&&screens?.length){
      const rect=canvas.getBoundingClientRect();
      screenPointer.set((e.clientX-rect.left)/rect.width*2-1,1-(e.clientY-rect.top)/rect.height*2);
      screenRay.setFromCamera(screenPointer,camera);
      for(const {object,face,uv} of screenRay.intersectObjects(screens,false)){
        const mat=Array.isArray(object.material)?object.material[face.materialIndex]:object.material;
        if(!mat?.userData.console)continue;
        consoleControl?.(mat.userData.control?.(uv)??'open');return;
      }
    }
    if(e.button===2||(!flight&&e.button===0)){
      e.preventDefault();canvas.focus({preventScroll:true});neutralMouse();
      drag={id:e.pointerId,x:e.clientX,y:e.clientY};
      canvas.setPointerCapture(e.pointerId);
    }else if(flight&&e.button===0&&e.pointerType==='mouse'){
      canvas.focus({preventScroll:true});
      mouseArmed=!mouseArmed;
      canvas.classList.toggle('mouse-flight',mouseArmed);
      neutralMouse();
    }
  }
  function pointerMove(e) {
    if(controlsLocked||isDialogOpen()){disarmMouse();return;}
    if(walker?.active&&e.pointerType==='mouse'){
      if(walker.inLift||document.pointerLockElement!==canvas)return;
      if(dial.open){dial.move(e.movementX,e.movementY);return;}
      const speed=gearAim?(gearIndex===3?.00085:.0021):.0035;
      pointAt();
      lookYaw-=clamp(e.movementX,-180,180)*speed;
      lookPitch=clamp(lookPitch+clamp(e.movementY,-180,180)*speed,-.58,1.02);return;
    }
    if(drag?.id===e.pointerId){
      orbitYaw=(orbitYaw-(e.clientX-drag.x)*.006)%(Math.PI*2);
      orbitPitch=clamp(orbitPitch+(e.clientY-drag.y)*.005,-1.3,1.3);
      drag.x=e.clientX;drag.y=e.clientY;
    }else if(flight&&mouseArmed&&e.pointerType==='mouse'){
      const rect=canvas.getBoundingClientRect();
      mousePitch=mouseFlightAxis((rect.top+rect.height*.5-e.clientY)/(rect.height*.32));
      mouseRoll=mouseFlightAxis((e.clientX-rect.left-rect.width*.5)/(rect.width*.32));
    }
  }
  function setCameraLens(fov,near,far){
    if(Math.abs(camera.fov-fov)<.18&&camera.near===near&&camera.far===far)return;
    camera.fov=fov;camera.near=near;camera.far=far;
    camera.updateProjectionMatrix();
  }
  function resetCar() {
    backToCar();
    recenter();disarmMouse();winter.breakTrail();
    if(flight){flight.reset();keys.clear();effects.reset();message('Aircraft reset on '+flight.runway.name.split('/')[0]);return;}
    const s=open?undefined:state.road.s;
    restoreGarage();startMotor=open?ignition(car):null;vehicle.reset(s);
    driver.clear();radar=null;nextScan=0;
    keys.clear();padNeutralRequired=true;
    lastS=state.road.s;cameraFresh=true;
    if (trial&&countdown<=0) invalid=true;
    signal=0;signalYaw=null;wasInWater=false;
    effects.reset();traffic?.reset();
    message(trial&&invalid?'Car reset · lap invalid':'Car reset and repaired');
  }
  async function toggleFlight(unauthorizedBoarding=false){
    if(walker?.active||walker?.loading)return;
    if(controlsLocked||isDialogOpen()||!open||boarding)return;
    if(flight){
      if(!flight.flyover&&(!flight.state.grounded||flight.state.v>4)){message('Land and stop to return to your car');return;}
      flight=null;world.airports.showPilot(null);recenter();disarmMouse();accumulator=0;keys.clear();effects.reset();
      message('Back in your car');return;
    }
    const airport=world.airports?.nearest(state.x,state.z),flyover=!!course.data.leftHandTraffic||course.data.live&&!airport;
    if(!airport&&!flyover){message('Drive to JFK or LaGuardia to fly');return;}
    if(!state.parked&&!vehicle.togglePark()){message('Stop the car before boarding');return;}
    const plane=selectedPlane,epoch=++boardingEpoch;
    boarding=true;
    message('Loading '+plane.name,15);
    try{
      await world.airports.selectPilot(plane);
    }catch(error){
      console.warn('Could not prepare aircraft',error);
      if(!disposed&&epoch===boardingEpoch)message('Aircraft could not load · try boarding again',4);
      return;
    }finally{boarding=false;}
    if(disposed||controlsLocked||epoch!==boardingEpoch||isDialogOpen())return;
    flight=createPlaneFlight(course.data,airport,plane,flyover);if(course.data.live&&flyover){Object.assign(flight.state,{x:state.x,z:state.z,y:course.data.getHeight(state.x,state.z)+580});}flightCamera=0;recenter();disarmMouse();accumulator=0;keys.clear();effects.reset();
    if(unauthorizedBoarding&&airport)addHeat(3);
    message(flyover?'Scenic flight · C cycles cameras':'Runway '+flight.runway.name.split('/')[0]+' · Hold W for thrust, ↑ to rotate',4.0);
  }
  function togglePark(){
    if(walker?.active)return;
    if(controlsLocked||isDialogOpen())return;
    if(!vehicle.togglePark()){message(state.road.waterDepth>0?'Parking brake needs solid ground':'Slow down to set the parking brake');return;}
    message(state.parked?'Parking brake set':'Parking brake released',1.9);
  }
  function changeCamera() {
    if(boat){boatCabin=!boatCabin;recenter();return;}
    if(flight)flightCamera=(flightCamera+1)%4;
    else cameraMode=(cameraMode+1)%3;
    recenter();
  }
  function toggleSignal(next){
    if(controlsLocked||flight||isDialogOpen())return;
    autoSignal=0;autoUntil=0;
    signal=signal===next?0:next;
    signalYaw=state.yaw;
    signalStarted=gameTime;
    signalTurned=false;
    hudTime=-Infinity;
  }
  function toggleCruise(){
    if(walker?.active)return;
    if(controlsLocked||flight||boat||isDialogOpen())return;
    message(driver.setCruise(state),2.1);
  }
  function toggleRoute(){
    if(walker?.active)return;
    if(controlsLocked||flight||boat||isDialogOpen())return;
    message(driver.setRoute(state,readNavigation()),3);
    nextScan=0;
  }
  function toggleAutoland(destination){
    if(!flight||controlsLocked||isDialogOpen())return;
    disarmMouse();clearInput();message(flight.toggleAutoland(destination??options.landingAirport??'KJFK'),4);
  }
  function keydown(e) {
    if(walker?.active&&!controlsLocked&&!isDialogOpen()&&ride&&e.code!=='KeyR'&&e.code!=='KeyM'){
      if(e.code==='KeyJ'&&!e.repeat){
        const exit=ride.exit();
        if(exit){
          walker.position.copy(exit);walker.actor.root.visible=true;ride=null;recenter();message('7 Line · Street exit');
        }else message('Exit at a station when doors open');
      }
      return;
    }
    if(walker?.active&&!controlsLocked&&!isDialogOpen()&&!e.altKey&&!e.ctrlKey&&!e.metaKey){
      if(walker.inLift&&e.code==='KeyE'){
        e.preventDefault();if(!e.repeat){const result=walker.floorKey(e.code);if(!walker.inLift)lockLook();if(typeof result==='string')message(result);}return;
      }
      if(e.code==='Tab'){
        e.preventDefault();if(!firearms)return;if(!e.repeat&&!walker.busy){trigger=gearAim=false;lockLook();pointAt();dial.show(gearIndex,limit());audio.rangeSelect();}return;
      }
    }
    if(!HANDLED.has(e.code)||isDialogOpen()||e.target?.closest?.('select,input')||e.ctrlKey||e.metaKey||e.altKey) return;
    if(e.code==='Enter'&&(!open||flight||boat||e.target?.closest?.('button,a')))return;
    if (!controlsLocked||e.target===canvas) e.preventDefault();
    if(controlsLocked) return;
    if(e.repeat&&!keys.has(e.code))return;
    audio.wake();
    keys.add(e.code);
    if(e.repeat) return;
    if(e.code==='Enter'){
      if(walker?.active)backToCar(false);else stepOut();
      return;
    }
    if(walker?.active){
      if(e.code==='KeyJ'&&!walker.inside&&!walker.busy&&world.railroad?.near?.(walker.pose)>=0){
        ride=world.railroad.board(walker.pose);
        if(ride){cancelEntry();setGear(0);recenter();clearInput();message('7 Line · Boarding',1);}
        else message('7 Line · Wait for the train to stop');
        return;
      }
      if(e.code==='KeyE'){
        if(!walker.busy&&cast?.pickup(walker.position,true)){setGear(1);ammo[1]=capacity[1];audio.rangeSelect();return;}
        const shop=nearbyRangeShop();
        if(shop&&!gearUnlocked&&!walker.inside){
          gearUnlocked=true;
          localStorage.setItem('gt11.minigun','1');setGear(rangeGear.length-1);
          audio.rangeSelect();
          message('Minigun unlocked · Hold Tab to select',4);
        }else walker.interact();
      }
      if(e.code==='KeyF')reload();
      if(e.code==='KeyI')walker.enter();
      if(e.code==='KeyG')walker.grab();
      if(e.code==='KeyR')backToCar();
      if(e.code==='Home')recenter();
      if(e.code==='KeyM')requestMap();
      if(e.code==='KeyO')audio.toggleMusic();
      if(e.code==='Comma'||e.code==='Period')audio.skipTrack(e.code==='Comma'?-1:1);
      return;
    }
    if(e.code==='KeyY'){requestConsole?.();return;}
    if(e.code==='KeyN'){if(!flight&&!boat)cruisePressed=performance.now();return;}
    if(e.code==='Home'){recenter();disarmMouse();return;}
    if(boat){
      if(e.code==='KeyC')changeCamera();
      if(e.code==='KeyM')requestMap();
      if(e.code==='KeyP')message(boat.anchor()?(boat.state.parked?'Anchor lowered':'Anchor raised'):'Slow down before dropping anchor');
      if(e.code==='KeyR')launchBoat(boat.marina);
      if(e.code==='KeyT')openBoatGarage();
      if(e.code==='KeyH')adjustDisplayMount('select');
      if(e.code==='KeyO')audio.toggleMusic();
      if(e.code==='Comma'||e.code==='Period')audio.skipTrack(e.code==='Comma'?-1:1);
      return;
    }
    if(e.code==='KeyG'){toggleFlight(e.shiftKey);return;}
    if(e.code==='KeyT'&&!flight){
      const garage=world.services?.nearestGarage(state.x,state.z);
      if(!garage){message('Drive to a marked Apex Garage');return;}
      if(Math.abs(state.v)>1.4){message('Stop before entering the garage');return;}
      requestGarage?.(garage);
      return;
    }
    if(flight){
      if(e.code==='KeyI'){toggleAutoland();return;}
      if(e.code==='KeyO')audio.toggleMusic();
      if(e.code==='Comma'||e.code==='Period')audio.skipTrack(e.code==='Comma'?-1:1);
      if(e.code==='KeyC')changeCamera();
      if(e.code==='KeyR')resetCar();
      if(e.code==='KeyM')requestMap();
      if(e.code==='KeyL')message(flight.toggleGear());
      if(e.code==='KeyF'||e.code==='KeyV')message(flight.changeFlaps(e.code==='KeyF'?1:-1));
      return;
    }
    if(e.code==='KeyC') changeCamera();
    if(e.code==='KeyR') resetCar();
    if(e.code==='KeyP') togglePark();
    if(e.code==='KeyL') {highBeam=!highBeam;if(highBeam)lampsForced=true;message(highBeam?'High beams on':'Low beams on',1.5);}
    if(e.code==='KeyM'&&open) requestMap();
    if(e.code==='KeyF'&&open) {
      if(Math.abs(state.v)>1.1) message('Stop at a fuel pump to refuel',1.8);
      else if(world.services?.nearest(state.x,state.z)) {vehicle.refuel();message(state.fuelUnit==='kWh'?'Battery charged':'Tank filled',2);}
      else message('Fuel stations are marked F on the map',1.8);
    }
    if(e.code==='KeyH'){
      lampsForced=!(lampsForced??lamps.on);
      message(lampsForced?'Headlights on':'Headlights off',1.5);
    }
    if(e.code==='KeyV'){
      wiperMode=(wiperMode+1)%4;
      message(['Wipers · Auto','Wipers · Off','Wipers · Normal','Wipers · Fast'][wiperMode],1.5);
    }
    if(e.code==='Comma'||e.code==='Period')audio.skipTrack(e.code==='Comma'?-1:1);
    if(e.code==='KeyO')audio.toggleMusic();
    if(e.code==='KeyZ'||e.code==='KeyX'||e.code==='KeyK') {
      const next=e.code==='KeyZ'?-1:e.code==='KeyX'?1:2;
      toggleSignal(next);
    }
    if(e.code==='KeyJ')audio.horn(state.x,state.z,state,.72);
    if(manual&&e.code==='KeyQ') vehicle.changeGear(-1);
    if(manual&&e.code==='KeyE') vehicle.changeGear(1);
  }
  const keyup=e=>{
    if(e.code==='Tab'&&dial.open){const i=dial.close();pointAt();lockLook();if(i>=0)setGear(i);else message('Find a range shop on the map');audio.rangeSelect();}
    keys.delete(e.code);
    if(e.code!=='KeyN'||cruisePressed===null)return;
    const held=performance.now()-cruisePressed;
    cruisePressed=null;
    if(held>=3000)toggleRoute();else toggleCruise();
  };
  const clearInput=()=>{releaseLook();dial.close();keys.clear();cruisePressed=null;padNeutralRequired=true;disarmMouse();};
  const enabled=(...codes)=>codes.some(c=>keys.has(c));
  function pollController() {
    const pad=readController();
    let mask=0;
    if(pad) for(const index of [1,2,3,4,5,9,12,13]) {
      if(pad.buttons[index]?.pressed)mask|=1<<index;
    }
    const pressed=mask&~controllerButtons;
    controllerButtons=mask;
    if(!pad){padNeutralRequired=true;return null;}
    if(isDialogOpen())return null;
    if(pressed&(1<<9))requestPause?.();
    if(controlsLocked)return null;
    if(pressed&1<<3&&!walker?.active)changeCamera();
    if(open&&(pressed&(1<<2)))requestMap();
    if(isDialogOpen())return null;
    if(walker?.active){
      if(pressed&1<<3)walker.interact();
      if(pressed&1<<1)backToCar(false);
      return walker.active?pad:null;
    }
    if(flight){
      if(pressed&1<<1)message(flight.toggleGear());
      if(pressed&1<<4)message(flight.changeFlaps(-1));
      if(pressed&1<<5)message(flight.changeFlaps(1));
    }else if(!boat&&manual){
      if(pressed&1<<4)vehicle.changeGear(-1);
      if(pressed&1<<5)vehicle.changeGear(1);
    }
    if(!boat&&(pressed&(1<<12)))toggleFlight();
    if(!flight&&(pressed&(1<<13))){
      if(boat)message(boat.anchor()?(boat.state.parked?'Anchor lowered':'Anchor raised'):'Slow down before dropping anchor');
      else togglePark();
    }
    if((pad.buttons[7]?.value??0)<.08&&(pad.buttons[6]?.value??0)<.08&&
       !pad.buttons[0]?.pressed&&Math.abs(pad.axes[0]||0)<.12&&Math.abs(pad.axes[1]||0)<.12)padNeutralRequired=false;
    return padNeutralRequired?null:pad;
  }
  function getInput(pad) {
    let steer=Number(enabled('KeyD','ArrowRight'))-Number(enabled('KeyA','ArrowLeft'));
    let throttle=Number(enabled('KeyW','ArrowUp'));
    let brake=Number(enabled('KeyS','ArrowDown'));
    let hand=enabled('Space');
    if(!boat&&enabled('KeyB')&&Math.abs(state.v)<7.4) {throttle=1;hand=true;}
    if(pad) {
      const axis=pad.axes[0]||0;
      const button=n=>pad.buttons[n]?.value||0;
      steer=steer||(Math.abs(axis)>.105?Math.sign(axis)*(Math.abs(axis)-.105)/.895:0);
      throttle=Math.max(throttle,clamp((button(7)-.06)/.94,0,1));
      brake=Math.max(brake,clamp((button(6)-.06)/.94,0,1));
      hand=hand||button(0)>.5;
    }
    const curve=options.steeringFeel==='smooth'?1.35:options.steeringFeel==='direct'?.85:1;
    return {steer:-Math.sign(steer)*Math.abs(steer)**curve,throttle,brake,hand};
  }
  function syncVisibility(){
    audio.setActive(!document.hidden);
    if(document.hidden){previous=0;accumulator=0;clearInput();}
  }
  function setPause(value) {
    controlsLocked=value;
    if(value&&boarding)boardingEpoch++;
    clearInput();
    budget.reset();
    drawTimes.length=0;
    syncVisibility();
  }
  function restart() {
    backToCar();
    if(flight){resetCar();return;}
    restoreGarage();startMotor=open?ignition(car):null;vehicle.reset();
    driver.clear();radar=null;nextScan=0;
    gameTime=0;flightTime=0;time=0;lap=1;lapDistance=0;checkpoint=0;invalid=false;travel=0;
    lastS=25;countdown=trial?3:0;notice='';noticeTime=0;cameraFresh=true;
    accumulator=0;clearInput();padNeutralRequired=true;tyreParticles.clear();effects.reset();traffic?.reset();
  }
  function progress(dt) {
    travel=state.tripMeters;
    if(open){time+=dt;return;}
    const s=state.road.s;
    const delta=mod(s-lastS+course.length/2,course.length)-course.length/2;
    if(trial) {
      const startRelative=mod(s-25,course.length);
      const previousStart=mod(lastS-25,course.length);
      if(Math.abs(delta)<9) {
        lapDistance+=delta;
        if(delta>0&&startRelative>course.length*(checkpoint+1)/4&&startRelative<course.length*(checkpoint+1)/4+16&&checkpoint<3&&lapDistance>course.length*(checkpoint+.74)/4) checkpoint++;
        if(delta>0&&previousStart>course.length-12&&startRelative<12&&checkpoint===3&&lapDistance>course.length*.80) {
          if(!invalid) {bestLap(time);message('Lap completed',2.4);}
          else message('New lap started',2.4);
          lap++;time=0;lapDistance=startRelative;checkpoint=0;invalid=false;
        }
      }
      if(delta<-.055&&state.v>4&&noticeTime<=0) message('Wrong way',.4);
    }
    lastS=s;
    time+=dt;
  }
  function flightInput(pad){
    const axis=i=>Math.abs(pad?.axes[i]??0)>.13?pad.axes[i]:0;
    const mouseActive=mouseArmed&&!drag&&!isDialogOpen();
    return {throttle:clamp(Number(enabled('KeyW'))-Number(enabled('KeyS'))+(pad?.buttons[7]?.value??0)-(pad?.buttons[6]?.value??0),-1,1),
      pitch:clamp((Number(enabled('ArrowUp'))-Number(enabled('ArrowDown'))-axis(1))||(mouseActive?mousePitch:0),-1,1),
      roll:clamp((Number(enabled('ArrowRight'))-Number(enabled('ArrowLeft'))+axis(0))||(mouseActive?mouseRoll:0),-1,1),
      rudder:clamp(Number(enabled('KeyD'))-Number(enabled('KeyA'))+axis(2),-1,1),
      brake:enabled('Space')||pad?.buttons[0]?.pressed?1:0};
  }
  function setFlightVisual(dt,weather){
    const p=flight.state,fx=Math.sin(p.yaw),fz=Math.cos(p.yaw),h=p.y;
    const altitude=h-p.ground;
    const scale=flight.plane.length/70;
    visual.root.visible=false;contact.visible=false;
    position.set(p.x,h,p.z);world.airports.showPilot(flightCamera===1?null:p,flightTime);
    lamps.update(position,visual.root.rotation,state,false,false);
    const reveal=flightCamera===3,range=viewDistances[options.viewDistance]??1;
    p.surveyView=reveal;
    if(reveal)camera.userData.cloudFlight=false;
    if(reveal){
      const {minX,minZ,width,depth}=course.data.meta;
      const x=course.data.live?p.x:minX+width*.5,z=course.data.live?p.z:minZ+depth*.5;
      const distance=course.data.live?15000:Math.max(depth,width/Math.min(1,camera.aspect))*.99;
      camera.position.set(x,distance,z+distance*.16);
      camera.lookAt(x,0,z);
      setCameraLens(64,Math.max(4,distance*.002),distance*1.55);
      world.update(camera,position,gameTime,weather.rain,weather.fog,p,flightTime);
      return;
    }
    if(flightCamera===1){
      eye.set(p.x+fx*38*scale,h+8.9*scale,p.z+fz*38*scale);
      target.set(eye.x+fx*125,eye.y+Math.tan(p.pitch)*124-.8,eye.z+fz*125);
    }else if(flightCamera===2){
      eye.set(p.x+(fz*53-fx*22)*scale,h+19*scale,p.z+(-fx*53-fz*22)*scale);
      target.set(p.x+fx*18*scale,h+4.2*scale,p.z+fz*18*scale);
    }else{
      const distance=103*scale+p.v*.11;
      eye.set(p.x-fx*distance,h+(27+p.v*.045+clamp(altitude*.028,0,16))*scale,p.z-fz*distance);
      target.set(p.x+fx*38*scale,h+(7.5-clamp(altitude*.014,0,9))*scale,p.z+fz*38*scale);
    }
    if(flightCamera===1)lookAround(eye,target,orbitYaw,orbitPitch);
    else{
      anchor.set(p.x,h+7*scale,p.z);
      orbitCamera(eye,anchor,orbitYaw+visual.reverseLook*Math.PI,orbitPitch);
      if(Math.abs(orbitYaw)>.02||Math.abs(orbitPitch)>.02)target.lerp(anchor,.8);
      keepChaseClear(eye,anchor,cameraFloor,cameraWall,1.2,4);
    }
    if(cameraFresh||flightCamera===1||drag){camera.position.copy(eye);focus.copy(target);cameraFresh=false;}
    else{camera.position.lerp(eye,1-Math.exp(-7*dt));focus.lerp(target,1-Math.exp(-7.2*dt));}
    if(flightCamera!==1)keepChaseClear(camera.position,anchor,cameraFloor,cameraWall,1.2,4);
    camera.lookAt(focus);
    setCameraLens(63,flightCamera===1?.16:3.2,Math.max(52000,66000*range));
    if(flightCamera===1)flightDeck.update(camera,p,gameTime,audio,readConsole(),readMinimap());
    world.update(camera,position,gameTime,weather.rain,weather.fog,p,flightTime);
    rain(camera.position,dt,weather.rain,p.v);
    effects.update(position,p,dt,{wet:world.wetness??weather.rain,electric:true,aircraft:true});
  traffic?.render(p,world.night,camera);
  }
  function setBoatVisual(dt,weather){
    const b=boat.state,fx=Math.sin(b.yaw),fz=Math.cos(b.yaw);
    visual.root.visible=false;contact.visible=false;
    position.set(b.x,b.y,b.z);boatMesh.position.copy(position);boatMesh.rotation.set(b.pitch,b.yaw,b.roll,"YXZ");
    boatMesh.visible=!boatCabin;
    lamps.update(position,visual.root.rotation,state,false,false);
    const l=boat.spec.length,ship=l>=65;
    for(let i=0;i<displayAngles.length;i++){
      const mount=boatMesh.userData.mounts?.[i];
      if(mount){mount.yaw.rotation.y=displayAngles[i].azimuth;mount.pitch.rotation.x=-displayAngles[i].tilt;}
    }
    anchor.set(b.x,b.y+(ship?6:1.2),b.z);
    if(boatCabin){
      const height=boat.spec.bridgeHeight??(ship?13:boat.spec.id==='cruiser'?3.55:1.96);
      const forward=l*(boat.spec.bridgeForward??(ship?.183:.061));
      eye.set(b.x+fx*forward,b.y+height,b.z+fz*forward);
      target.set(eye.x+fx*42,eye.y-.20,eye.z+fz*42);lookAround(eye,target,orbitYaw,orbitPitch);
    }else{
      eye.set(b.x-fx*(l+3),b.y+l*.43+1,b.z-fz*(l+3));target.set(b.x+fx*l*.24,b.y+(ship?5:.92),b.z+fz*l*.24);
      orbitCamera(eye,anchor,orbitYaw+visual.reverseLook*Math.PI,orbitPitch);keepChaseClear(eye,anchor,cameraFloor,cameraWall,.3,.6);
    }
    if(cameraFresh||boatCabin||drag){camera.position.copy(eye);focus.copy(target);cameraFresh=false;}
    else{camera.position.lerp(eye,1-Math.exp(-7*dt));focus.lerp(target,1-Math.exp(-8*dt));}
    camera.lookAt(focus);setCameraLens(boatCabin?65:59,.12,13500);
    if(boatCabin)boatDeck.update(camera,b,gameTime,audio,readConsole(),readMinimap());
    world.update(camera,position,gameTime,weather.rain,weather.fog,b,flightTime);
    rain(camera.position,dt,weather.rain,b.v);
    traffic?.render(b,world.night,camera);
  }
  function setVisual(dt,weather) {
    if(flightDeck)flightDeck.cockpit.visible=false;
    if(boatDeck)boatDeck.cockpit.visible=false;
    if(boat){setBoatVisual(dt,weather);return;}
    if(flight){setFlightVisual(dt,weather);return;}
    visual.root.visible=true;
    const fx=Math.sin(state.yaw),fz=Math.cos(state.yaw);
    const water=state.waterDepth;
    const wave=waterWave(state.x,state.z,gameTime,weather.rain);
    const bottom=state.road.y+state.road.bank*state.road.offset+.032;
    const desiredY=water>.035?state.road.y+.032+wave*Math.min(1,water/.5)-Math.min(.73,water*.82)-state.flood*Math.min(2.85,water*.81):bottom;
    // The tyres follow the road immediately. Suspension motion belongs to the sprung body.
    shellHeight=cameraFresh||!water&&!wasInWater?desiredY:fade(shellHeight,desiredY,water>0?4.4:16,dt);
    wasInWater=water>0;
    const h=shellHeight;
    const slope=open?state.road.slopeX*fx+state.road.slopeZ*fz:state.road.slope;
    const bank=open?state.road.slopeX*fz-state.road.slopeZ*fx:state.road.bank;
    const smoothPitch=cameraFresh?-Math.atan(slope):fade(visual.root.rotation.x,-Math.atan(slope),25,dt);
    const smoothBank=cameraFresh?Math.atan(bank):fade(visual.root.rotation.z,Math.atan(bank),25,dt);
    position.set(state.x,h,state.z);
    visual.root.position.copy(position);
    visual.root.rotation.set(smoothPitch,state.yaw,smoothBank,'YXZ');
    contact.visible=water===0;
    contact.position.copy(position);
    contact.position.y-=.012;
    contact.rotation.copy(visual.root.rotation);
    visual.body.position.y=car.rideHeight??0;
    const compliance=car.id==='c44'?.32:car.id==='lotus-77'?.52:car.profile==='super'?.64:car.profile==='commercial'?.83:1;
    visual.body.rotation.set(state.pitch*compliance,0,state.roll*compliance);
    const lightsOn=state.flood<.94&&(lampsForced??(world.night||weather.fog>.32||weather.rain>.4));
    lamps.update(position,visual.root.rotation,state,lightsOn,highBeam);
    state.headlights=lightsOn;
    const wipers=wiperMode===0?(weather.rain>.64?2:weather.rain>.15?1:0):wiperMode-1;
    visual.update(state,walker?.active?0:cameraMode,dt,gameTime,{...options,lights:lightsOn,rain:weather.rain,wipers,hasMusic:audio.hasMusic,navigation:readNavigation(),consolePage:readConsole(),minimap:readMinimap(),canOpenMap:open,trial,lap,groundHeight:tyreGround,nowPlaying:audio.nowPlaying});
    visual.reverseLook=fade(visual.reverseLook||0,state.gear<0&&!state.parked&&!passenger&&!drag&&Math.abs(orbitYaw)<.08?1:0,5,dt);
    updateGear();
    // The Vesper's solid rear deck completely masks the seated driver in chase view.
    const rearDeck=car.id==='vesper'&&cameraMode===0&&Math.abs(orbitYaw)<.38&&Math.abs(orbitPitch)<.27;
    const visibleSeat=!walker?.active&&!flight&&!boat&&!rearDeck;
    if(open&&!walker&&!flight&&!boat&&dt>0){
      prepareWalker().warmSeat().then(actor=>{
        if(!disposed&&actor&&!walker.active&&!walker.loading&&!seatActor)seatActor=actor;
      });
    }
    if(seatActor){
      if(visibleSeat){
        seatActor.root.visible=true;
        visual.handsFree=driver.status.active&&state.v>6&&!state.brake;
        drivePose(seatActor,visual,dt,gameTime,borrowed?.id??0,passenger?-1:1);
        cockpitArms(seatActor,cameraMode===1,true);
      }else if(!walker?.active)seatActor.root.visible=false;
    }
    if(walker?.active){
      if(walker.inLift)releaseLook();
      setCameraLens(gearAim?rangeGear[gearIndex].zoom:61,.05,16000*(viewDistances[options.viewDistance]??1));
      if(ride){
        ride.view(camera,orbitYaw,orbitPitch);
        world.update(camera,walker.position,gameTime,weather.rain,weather.fog,walker.pose,flightTime,fps);
        ride.view(camera,orbitYaw,orbitPitch);traffic?.render(walker.pose,world.night,camera);return;
      }
      walker.cameraView(camera,orbitPitch-kickBack,cameraFloor,cameraWall,gearAim,armed(),gearAim&&gearIndex===3);
      aimBlend=THREE.MathUtils.damp(aimBlend,gearAim?1:0,19,dt);
      if(trigger&&rangeGear[gearIndex].auto)shoot();
      if(gearModel&&armed()){
        const kick=Math.max(0,1-(performance.now()-lastPulse)/115);
        poseGear(walker.actor,gearModel,gearIndex,aimBlend,orbitPitch-kickBack,kick);
        if(reloadUntil)gearModel.rotateX(-.51*Math.sin(Math.PI*Math.min(1,(reloadUntil-performance.now())/(gearIndex===5?2280:1280))));
        gearModel.visible=walker.actor.root.visible&&!(gearAim&&gearIndex===3);
      }
      world.update(camera,walker.position,gameTime,weather.rain,weather.fog,walker.pose,flightTime,fps);
      rain(camera.position,dt,weather.rain,walker.pose.v);
      traffic?.render(walker.pose,world.night,camera);
      return;
    }
    const speed=Math.abs(state.v);
    if(cameraMode===0) {
      const distance=options.chaseDistance==='close'?.84:options.chaseDistance==='wide'?1.21:1;
      const length=(Math.max(6.25,visual.size.length*1.48)+speed*.023)*distance;
      anchor.set(state.x,Math.max(h+1.25,cameraFloor(state.x,state.z)+.57),state.z);
      eye.set(state.x-fx*length+fz*.23,h+Math.max(2.76,visual.size.height+1.15)+speed*.007,state.z-fz*length-fx*.23);
      target.set(state.x+fx*(3.1+speed*.037),h+.82+clamp(slope*3.0,-1.4,1.4),state.z+fz*(3.1+speed*.037));
      orbitCamera(eye,anchor,orbitYaw+visual.reverseLook*Math.PI,orbitPitch);
      target.lerp(anchor,clamp((Math.abs(orbitYaw)+visual.reverseLook+Math.abs(orbitPitch))*1.5,0,.9));
    } else {
      eye.copy(cameraMode===1?visual.driver:visual.hood);
      if(cameraMode===1){
        if(passenger)eye.x=-eye.x;
        const step=Math.min(dt,.05);
        if(cameraFresh){lastGrade=slope;headBump=headVelocity=0;}
        headVelocity+=clamp((slope-lastGrade)*speed,-.6,.6)*.32-(15*headVelocity+93*headBump)*step;
        headBump=clamp(headBump+headVelocity*step,-.023,.023);
        lastGrade=slope;
        eye.x-=clamp(state.sideG,-1,1)*.032;
        eye.z-=clamp(state.load/10,-1,1)*.042;
        eye.y+=headBump+.002*Math.sin(state.tripMeters*1.64)*Math.min(speed/10,1)*(state.surface==='road'?1:3);
      }
      visual.body.localToWorld(eye);
      target.set(eye.x+fx*24,eye.y+slope*18-.78,eye.z+fz*24);
    }
    lookUp=fade(lookUp,enabled('KeyU')?(speed<2?1.16:.69):0,7.8,dt);
    lookAround(eye,target,cameraMode===0?0:orbitYaw+visual.reverseLook*(cameraMode===1?2.48:Math.PI),(cameraMode===0?0:orbitPitch)+lookUp);
    if(state.hit>0&&dt>0) {
      eye.y+=Math.sin(gameTime*75)*state.hit*.18;
      eye.x+=Math.sin(gameTime*63)*state.hit*.09;
    }
    if(cameraMode===0)keepChaseClear(eye,anchor,cameraFloor,cameraWall);
    if(cameraFresh||cameraMode!==0||drag){camera.position.copy(eye);focus.copy(target);cameraFresh=false;}
    else{
      camera.position.lerp(eye,1-Math.exp(-(cameraMode===0?8:26)*dt));
      focus.lerp(target,1-Math.exp(-(cameraMode===0?7.8:20)*dt));
    }
    if(cameraMode===0)keepChaseClear(camera.position,anchor,cameraFloor,cameraWall);
    camera.lookAt(focus);
    if(cameraMode===1)camera.rotateZ(clamp(smoothBank*.76+state.sideG*.014,-.135,.135));
    const cockpitFov=Math.max(67,Math.min(89,2*Math.atan(Math.tan(.72)/Math.max(camera.aspect,.76))*180/Math.PI));
    const fov=(cameraMode===0?54:cameraMode===1?cockpitFov:60)+(cameraMode===1?5.8*THREE.MathUtils.smoothstep(speed,6,65):speed*.10);
    setCameraLens(fov,cameraMode===0?.14:.055,open?16000*(viewDistances[options.viewDistance]??1):2390);
    world.update(camera,position,gameTime,weather.rain,weather.fog,state,flightTime,fps);
    rain(camera.position,dt,weather.rain,speed);
    tyreParticles.update(position,state,dt,world.wetness??weather.rain);
    effects.update(position,state,dt,{wet:world.wetness??weather.rain,electric:car.profile==='electric'});
    traffic?.render(state,world.night,camera);
  }
  function scheduleFrame(start=performance.now()) {
    if(uncapped()&&!document.hidden){frames.port2.postMessage(0);return;}
    frame=requestAnimationFrame(now=>{
      clearTimeout(frameTimer);frameTimer=0;
      if(timerFallback&&++normalFrames>=12){timerFallback=false;slowFrames=0;}
      if(budget.allow(now))step(now);
      else scheduleFrame(start);
    });
    // A foreground WebView may briefly deliver animation callbacks just once per second.
    if(timerFallback&&document.visibilityState==='visible')frameTimer=setTimeout(()=>{
      cancelAnimationFrame(frame);frameTimer=0;normalFrames=0;
      step(performance.now());
    },Math.max(8,Math.ceil(start+1000/30-performance.now())));
  }
  function step(now) {
    if(disposed||suspended)return;
    monitor.begin();try{runFrame(now);}finally{monitor.end();}
  }
  function runFrame(now){
    const measured=previous?Math.max(0,(now-previous)/1000):0;
    if(!timerFallback&&document.visibilityState==='visible'){
      slowFrames=measured>.72&&measured<1.4?slowFrames+1:0;
      if(slowFrames>=3){timerFallback=true;normalFrames=0;}
    }
    const raw=Math.min(measured,.18);
    previous=now;
    const pad=pollController();
    let input=flight?flightInput(pad):getInput(pad);
    const dt=document.hidden||controlsLocked?0:raw;
    gameTime+=dt;
    if(!document.hidden&&!controlsLocked)flightTime+=Math.min(measured,1.5);
    const weather=raceWeather(options.weather,course.spec.weather,gameTime);
    const freezing=!!weather.snow;
    ocean.freeze.value=freezing&&!boat?1:0;
    state.snow=winter.amount.value;state.snowGrip=car.gripSnow??.46;
    if(walker?.active){
      if(center.lengthSq()>1e-7){const decay=Math.exp(-17*dt);pointAt(center.x*decay,center.y*decay);}
      else pointAt();
      orbitYaw=THREE.MathUtils.damp(orbitYaw,lookYaw,29,dt);orbitPitch=THREE.MathUtils.damp(orbitPitch,lookPitch,29,dt);
      if(ride){
        ride.age+=dt;walker.actor.root.visible=false;
        walker.position.copy(ride.car.position);Object.assign(walker.pose,{x:walker.position.x,z:walker.position.z,y:walker.position.y,v:0,yaw:ride.car.rotation.y});
      }else{
        walker.step(dt,enabled,pad,orbitYaw,armed()||document.pointerLockElement===canvas);
        if(dt>0)access(dt);
      }
    }
    kickBack*=Math.exp(-dt*11);fx.tick(dt,walker?.inside);
    if(interiors&&!walker?.active){
      if(dt>0&&!flight&&!boat)interiors.drive(state,dt);
      if(!flight&&!boat&&interiors.nearby)camera.layers.enable(6);else camera.layers.disable(6);
    }
    if(dt>0)cast?.update(dt,walker?.active?walker.pose:state,!!(flight||boat||ride||walker?.inLift),walker?.space,interiors?.lobby,traffic?.cars,state);
    if(dt>0&&open&&!walker?.active){
      const targetState=flight?.state??boat?.state??state;
      const airResponse=world.airports?.updateResponse(targetState,gameTime,options.pursuit==='six'&&wantedHeat>5);
      if(airResponse?.hit){
        if(flight){
          targetState.damage=clamp(targetState.damage+.30,0,1);
          targetState.v*=.70;targetState.vertical-=8;
        }else if(boat){
          targetState.damage=clamp(targetState.damage+.38,0,1);targetState.v*=.42;targetState.hit=1;
        }else{
          if(state.parked)vehicle.togglePark();
          const fx=Math.sin(state.yaw),fz=Math.cos(state.yaw);
          state.v*=.48;state.lateral+=8*(airResponse.x*fz-airResponse.z*fx);
          if(state.damageEnabled){state.damage=clamp(state.damage+.36,0,1);state.panels[0]=Math.min(1,state.panels[0]+.42);}
          state.hit=1;
        }
        message('A380 low-pass impact',3);
      }else if(airResponse?.countdown&&(!noticeTime||notice.startsWith('A380 incoming'))){
        message('A380 incoming · '+airResponse.countdown+' s',1.06);
      }
    }
    if(dt>0&&traffic){
      const pose=walker?.active?walker.pose:flight?.state??boat?.state??state;
      const regionChanged=trafficRegion!==course.data?.usingSurvey;
      if(course.data.live&&course.data.traffic!==trafficGraph&&(regionChanged||!trafficCenter||
        Math.hypot(pose.x-trafficCenter.x,pose.z-trafficCenter.z)>420||!trafficGraph?.edges?.length)){
        const prior=activeTraffic;prior?.releaseSignals?.();
        disposeScene(trafficRoot);trafficRoot.clear();
        activeTraffic=createTraffic();
        if(automatic)activeTraffic.density?.(budget.scale);
        if(!regionChanged)prior.transferTo?.(activeTraffic);
        trafficGraph=course.data.traffic;trafficRegion=course.data.usingSurvey;trafficCenter={x:pose.x,z:pose.z};
      }
      if(!walker?.active&&traffic.crossedRed(state,gameTime,!!flight||!!boat))addHeat(1);
      const subject=walker?.active?{...walker.pose,onFoot:true,road:{y:walker.pose.y},bodyWidth:.6,bodyLength:.6,airborne:!!ride||walker.inside}:state;
      if(wantedHeat&&gameTime-lastOffense>24)wantedHeat=decayWanted(wantedHeat,gameTime-lastOffense,traffic.inSight(subject)||patrol?.inSight(subject),dt);
      traffic.update(dt,flight?{...flight.state,airborne:true}:boat?{...boat.state,airborne:true}:subject,gameTime,Math.ceil(wantedHeat),Math.max(world.wetness??weather.rain,winter.amount.value*.70),options.pursuit!=='off');
      if(!flight&&!boat){
        const cars=traffic.cars??[];
        patrol.update(cars,subject,Math.ceil(wantedHeat),dt,state);
        if(!ride&&!walker?.inside){
          const glass=(a,b,r)=>{if(interiors?.contactGlass(a,b,r))audio.glass();};
          cast.impacts(cars,walker?.active?null:state,dt,addHeat,glass);
          if(interiors?.nearby){
            if(!walker?.active&&interiors.carGlass(state,dt))audio.glass();
            for(const car of cars)if(interiors.carGlass(car,dt))audio.glass();
          }
        }
      }
    }
    if(dt>0&&!walker?.active){
      if(cruisePressed!==null&&keys.has('KeyN')&&performance.now()-cruisePressed>=3000){
        cruisePressed=null;toggleRoute();
      }
      if(passenger&&!flight&&!boat){
        const nav=readNavigation();
        if(!nav?.drivePath?.length)routeRequested=null;
        if(nav?.drivePath?.length&&nav.meters>5&&routeRequested!==nav.label&&!startMotor){
          driver.clear();state.parked=false;
          message(driver.setRoute(state,nav),2);
          if(driver.routing)routeRequested=nav.label;
        }
        input={...input,steer:0,throttle:0,brake:driver.routing?input.brake:1,assistedBrake:true,hand:false};
      }
      const trip=driver.routing?readNavigation():null;
      if(!flight&&!boat&&gameTime>=nextScan){
        radar=traffic?.scan?.(state,trip,driver.status)??null;
        nextScan=gameTime+(driver.status.active?(.055-driver.status.tier*.015):.09);
      }
      const obstacle=radar?.lead;
      const blocked=driver.routing&&trip?.avoidEdge&&obstacle&&!obstacle.signal&&obstacle.speed<.45&&
        (obstacle.obstacle||Math.abs(state.v)<.7&&obstacle.gap<12&&radar.lane?.stopGap>24);
      blockedFor=blocked?blockedFor+dt:0;
      if(blockedFor>(obstacle?.obstacle ? .45:7)){
        trip.avoidEdge(obstacle.from,obstacle.to);blockedFor=0;
      }
      const manualOverride=!driver.status.active||driver.routing&&!trip?.drivePath||flight||boat||controlsLocked||input.brake>.1||input.throttle>.2||input.hand||Math.abs(input.steer)>.16;
      const escape=recovery(state,dt,radar,manualOverride,rearClear);
      if(escape){resumeUntil=gameTime+6;nextScan=0;message('Drive assist · backing clear',.4);}
      driver.status.recovering=gameTime<resumeUntil&&driver.status.active;
      const assisted=escape??driver.update(input,state,flight||boat?null:radar,gameTime,!!flight||!!boat||countdown>0,trip);
      if(!flight&&!boat){
        input=assisted;
        if(driver.status.event)message(driver.status.event,3.5);
        if(driver.status.cruise==='Arrived')vehicle.togglePark();
      }
    }
    if(startMotor&&dt>0&&!walker?.active&&!flight&&!boat){
      if(startMotor(state,dt)){
        input={steer:0,throttle:0,brake:1,hand:false,assistedBrake:true};
        if(state.cranking)message('Ignition · starting',.27);
      }else startMotor=null;
    }
    if(countdown>0) {
      countdown=Math.max(0,countdown-dt);
      if(countdown===0) message('Go',1.1);
    } else if(dt>0&&!walker?.active) {
      accumulator+=dt;
      while(accumulator>=PHYSICS_STEP) {
        if(boat){
          boat.update(PHYSICS_STEP,input,world.wetness??weather.rain,gameTime);
          if(displayAngles.length){
            const mount=displayAngles[displayMount];
            mount.azimuth=clamp(mount.azimuth+(Number(keys.has('KeyJ'))-Number(keys.has('KeyL')))*PHYSICS_STEP,-1.98,1.98);
            mount.tilt=clamp(mount.tilt+(Number(keys.has('KeyI'))-Number(keys.has('KeyK')))*PHYSICS_STEP*.65,-.08,.55);
          }
          time+=PHYSICS_STEP;accumulator-=PHYSICS_STEP;continue;
        }
        if(flight){
          flight.update(PHYSICS_STEP,input);time+=PHYSICS_STEP;travel+=flight.state.v*PHYSICS_STEP;
          accumulator-=PHYSICS_STEP;continue;
        }
        input.feel=options.steeringFeel;
        const gripWet=clamp((world.wetness??weather.rain)*.82+weather.rain*.18+weather.fog*.075,0,1);
        const startRPM=startMotor?state.rpm:null;
        const beforeTrip=state.tripMeters;
        vehicle.update(PHYSICS_STEP,input,gripWet,manual,assist,options.repair!=='off'&&!trial,options.abs!=='off',winter.amount.value,freezing);
        state.odometer=logbook.record(Math.max(0,state.tripMeters-beforeTrip),state,PHYSICS_STEP);
        if(startRPM!==null)state.rpm=startRPM;
        if(state.submergedFor>6.2){
          vehicle.recover();cameraFresh=true;wasInWater=false;signal=0;signalYaw=null;
          driver.clear();radar=null;nextScan=0;keys.clear();padNeutralRequired=true;effects.reset();message('Recovered to dry ground',2.8);
          accumulator=0;break;
        }
        progress(PHYSICS_STEP);
        accumulator-=PHYSICS_STEP;
      }
    }
    if(Math.abs(signal)===1){
      if(signalYaw===null)signalYaw=state.yaw;
      const turn=Math.atan2(Math.sin(state.yaw-signalYaw),Math.cos(state.yaw-signalYaw));
      if(turn*signal<-.36)signalTurned=true;
      if(signalTurned&&Math.abs(state.steer)<.065&&Math.abs(state.v)>1.3){signal=0;signalYaw=null;}
    }
    state.manualSignal=signal;
    const lane=radar?.lane;
    let intent=0;
    if(!signal&&!walker?.active&&!flight&&!boat&&state.v>.8){
      if(driver.status.active&&lane){
        if(Math.abs(lane.goal+lane.offset)>.84&&(lane.passing||driver.status.wasPassing))intent=Math.sign(lane.goal+lane.offset);
        else if(Math.abs(lane.turn)>.32&&lane.turnDistance<Math.max(19,state.v*2.5))intent=-Math.sign(lane.turn);
      }else if(Math.abs(state.steer)>.095)intent=-Math.sign(state.steer);
    }
    if(lane?.passing)driver.status.wasPassing=true;
    else if(!lane||Math.abs(lane.offset)<.45)driver.status.wasPassing=false;
    if(intent){
      if(intent!==autoSignal)autoStarted=gameTime;
      autoSignal=intent;autoUntil=gameTime+.92;
    }else if(gameTime>autoUntil||signal)autoSignal=0;
    state.signal=signal||autoSignal;
    state.signalOn=state.signal!==0&&(gameTime-(signal?signalStarted:autoStarted))%.82<.42;
    noticeTime=Math.max(0,noticeTime-dt);
    if(state.impact&&state.impact.id!==lastImpact){
      lastImpact=state.impact.id;
      if(driver.status.active&&state.impact.kind==='car'){
        resumeUntil=gameTime+6;driver.realign();nextScan=0;
      }
      if(open&&state.impact.kind==='car'&&state.impact.speed>=6&&gameTime>=impactCooldown){
        addHeat(state.impact.speed>=15?2:1);
        impactCooldown=gameTime+1.5;
      }
      if(state.impact.speed>3.7)message((state.impact.kind==='wood'?'Tree impact':state.impact.kind==='metal'?'Lamp impact':'Impact')+' · '+Math.round(state.impact.speed*(options.units==='mph'?2.237:3.6))+(options.units==='mph'?' mph':' km/h'),1.62);
    }
    if(!document.hidden||!viewportWidth) {
      if(!controlsLocked&&budget.observe(measured,monitor.cost)){
        viewportWidth=0;
        tuneAutomatic(budget.scale);
        if(automatic||quality.performance){lighting.setBudget?.(budget.scale);cast?.density(budget.scale);traffic?.density?.(budget.scale);}
        if(automatic){
          renderer.shadowMap.enabled=!safeDraw&&options.shadowDetail!=='off';
          renderer.shadowMap.needsUpdate=renderer.shadowMap.enabled;
        }
      }
      resize();
      camera.userData.cloudFlight=!!((flight||open)&&!safeDraw&&lighting.volumes);
      camera.userData.groundClouds=open&&!flight;;
      setVisual(dt,weather);
      seats.update(traffic,visual,walker?.active?walker.pose:state,!flight&&!boat&&!ride,passenger,dt,gameTime,Math.min(1,budget.scale),world.night,camera);
      winter.update(camera.position,dt,weather,flight||boat?null:state);
      const jet=world.airports?.sound(position)??0;
      if(flight){
        const p=flight.state;
        audio.tick({...state,rpm:0,v:0,lateral:0,throttle:0,brake:0,slip:0,burnout:0,impact:p.impact},weather,car,
          Math.max(jet,p.crashed?0:.16+p.throttle*.67),flightCamera===1);
      }else if(boat){const b=boat.state;audio.tick({...b,rpm:700+b.throttle*3000,slip:0,burnout:0,surface:"water"},weather,car,jet,boatCabin);}
      else audio.tick(state,weather,car,jet,!walker?.active&&cameraMode===1);
      const pose=walker?.active?walker.pose:flight?.state??boat?.state??state;
      const peers=readRoomPeers();
      if(peers.length&&!otherVehicles)otherVehicles=roomVehicles(scene);
      otherVehicles?.update(peers,roomRegion,position,dt);
      if(open&&(!automatic||now-lastShadow>=(budget.scale<.85?180:sharedGPU?90:55))&&(!quality.performance||now-lastShadow>=100)&&(Math.hypot(pose.x-shadowX,pose.z-shadowZ)>(flight?23:.95)||Math.abs(pose.yaw-shadowYaw)>.038)){
        lastShadow=now;renderer.shadowMap.needsUpdate=true;shadowX=pose.x;shadowZ=pose.z;shadowYaw=pose.yaw;
      }
      if(!safeDraw&&!borrowed&&!flight&&!boat&&!walker?.active&&cameraMode===1)visual.mirrors?.render(renderer,scene,visual.root,gameTime,Math.abs(state.v));
      const draw=()=>safeDraw?renderer.render(scene,camera):lighting.draw(scene,camera,weather.fog,gameTime);
      try{
        if(world.render)world.render(camera,draw);else draw();
      }catch(error){
        monitor.report('Draw failed: '+error.message);
        if(renderer.getContext().isContextLost())return;
        if(safeDraw){lost();return;}
        safeDraw=true;renderer.setRenderTarget(null);renderer.shadowMap.enabled=false;
        message('Graphics fallback · reduced effects',5);
      }
      if(measured>0&&!document.hidden) {drawTimes.push(measured);if(drawTimes.length>40) drawTimes.shift();}
    }
    if(now-hudTime>63) {
      if(drawTimes.length>7) {
        fps=Math.round(drawTimes.length/drawTimes.reduce((sum,v)=>sum+v,0));
      }
      const label=world.night&&weather.label==='Clear'?'Clear night':weather.label;
      const garage=world.services?.nearestGarage(state.x,state.z);
      const readable=noticeTime?notice:state.absActive?'ABS active':state.flood>.95?'Engine flooded · recovering':state.waterDepth>.58?'Deep water · engine losing power':state.waterDepth>0?'Shallow water':state.stall>0?'Engine stalled':state.repairing?'Damage slowly repairing':state.burnout>.65?'Burnout':garage?'T · Enter '+garage.name:world.services?.nearest(state.x,state.z)&&Math.abs(state.v)<1.1?'F · Refuel':world.airports?.status(state.x,state.z)??'';
      if(flight){
        const p=flight.state;
        const flightNotice=p.crashed?p.strike+' · R to reset':p.stall?'Stall · lower the nose':noticeTime?notice:p.flare>0?'Touchdown':p.grounded&&p.v>flight.plane.rotate*.96?'Rotate · hold ↑':p.grounded?'On the ground':p.boost?'Experimental boost active':flight.plane.experimental?'Boost above 1,200 m AGL with gear and flaps up, full thrust':'';
        updateHud({flying:true,canFly:true,airborne:!p.grounded,altitude:p.y,speed:p.v,gear:1,rpm:p.throttle,mouseFlight:mouseArmed,
          plane:flight.plane,runway:p.autoland?.strip??flight.runway,autoland:p.autoland,availableAutoland:!course.data.leftHandTraffic,pitch:p.pitch,bank:p.bank,vertical:p.vertical,indicated:p.indicated,
          gearDown:p.gearDown,gearExtension:p.gearExtension,flaps:p.flaps,flapNotch:p.flapNotch,
          throttle:p.throttle,brake:p.brake,weather:label,camera:flightCamera,notice:flightNotice,lap,time,travel,
          district:course.district(p.x,p.z),x:p.x,z:p.z,yaw:p.yaw,fps,countdown:'',fuel:1,damage:p.damage,hit:p.crashed?.52:0,water:0});
    }else if(boat){
      const b=boat.state,near=nearestMarina();
      updateHud({boat:true,boatName:boat.spec.name,displayMount:displayAngles.length?displayMount:null,displayAngles:displayAngles[displayMount],boatCabin,dock:!!near,canFly:false,speed:Math.hypot(b.v,b.lateral),gear:b.v<-.2?-1:1,rpm:b.throttle,throttle:b.throttle,brake:b.brake,weather:label,notice:noticeTime?notice:b.hit>.15?"Shallow water · slow down":near?"T · Boat garage":"",lap,time,travel:b.travel,district:boat.marina.name,x:b.x,z:b.z,yaw:b.yaw,fps,countdown:"",damage:b.damage,hit:b.hit,water:0,parked:b.parked});
    }else updateHud({canFly:course.data?.live||!!course.data?.leftHandTraffic||!!world.airports?.nearest(state.x,state.z),flyover:!!course.data?.leftHandTraffic,boarding,speed:Math.hypot(state.v,state.lateral),gear:state.gear,rpm:state.rpm/car.redline,steer:state.steer,engineRPM:state.rpm,throttle:state.throttle,brake:state.brake,weather:label,camera:cameraMode,notice:noticeTime?notice:readable,lap,time,travel,district:open?course.district(state.x,state.z):'',x:state.x,z:state.z,yaw:state.yaw,fps,countdown:countdown?String(Math.ceil(countdown)):'',fuel:state.fuel,fuelAmount:state.fuelAmount,fuelUnit:state.fuelUnit,efficiency:state.efficiency,rateUnit:state.rateUnit,damage:state.damage,condition:state.repairing?'Repairing':state.systems.powertrain>.30?'Powertrain warning':Math.max(state.systems.frontLeft,state.systems.frontRight,state.systems.rearLeft,state.systems.rearRight)>.21?'Suspension warning':state.panels.some(d=>d>.12)?'Body damage':'Normal',driverAssist:driver.status,hit:state.hit,water:state.flood,parked:state.parked,signalSetting:state.signal,signal:state.signalOn?state.signal:0});
      hudTime=now;
    }
    scheduleFrame(now);
  }
  function contextLost(event) {
    event.preventDefault();
    if(disposed||suspended)return;
    suspended=true;monitor.report('Graphics context lost');
    cancelAnimationFrame(frame);clearTimeout(frameTimer);audio.setActive(false);clearInput();
    recoveryTimer=setTimeout(()=>{if(!disposed&&suspended)lost();},12000);
  }
  function restored(){
    if(disposed||!suspended)return;
    clearTimeout(recoveryTimer);monitor.reset();suspended=false;safeDraw=true;
    previous=accumulator=viewportWidth=0;drawTimes.length=0;budget.reset();renderer.shadowMap.enabled=false;
    try{world.restoreGraphics?.();}catch(e){monitor.report('Reflection recovery: '+e.message);}
    syncVisibility();message('Graphics restored · reduced effects',5);scheduleFrame();
  }
  function dispose() {
    disposed=true;clearTimeout(recoveryTimer);monitor.dispose();
    canvas.removeEventListener('webglcontextrestored',restored);
    activeTraffic?.releaseSignals?.();logbook.close();releaseLook();dial.dispose();patrol?.dispose();cast?.dispose();fx.dispose();if(walker)walker.dispose();else interiors?.dispose();
    setGear(0);
    rangeHud.hidden=true;
    
    world.airports?.dispose();
    pointerEvents.abort();disarmMouse();
    cancelAnimationFrame(frame);
    clearTimeout(frameTimer);
    frames.port1.close();frames.port2.close();
    window.removeEventListener('keydown',keydown);
    window.removeEventListener('keyup',keyup);
    window.removeEventListener('blur',clearInput);
    document.removeEventListener('visibilitychange',syncVisibility);
    host.removeEventListener('pointerdown',audio.wake);
    canvas.removeEventListener('webglcontextlost',contextLost);
    cancelEntry();seats.dispose();
    if(visual!==home.visual)home.visual.mirrors?.dispose();
    visual.mirrors?.dispose();
    otherVehicles?.dispose();
    disposeScene(scene);
    world.dispose();
    lighting.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
    audio.dispose();
  }
  try {
    resize();
    const initial=raceWeather(options.weather,course.spec.weather,0);
    setVisual(0,initial);
    if(open){
      reportLoad('interiors');
      const [rigs=[],canopy]=await Promise.all([cast?.preload(roomy?9:6),prepareCanopy(),interiors?.preload?.(state,warmCount),seats.preload()]);
      // Populate the actual instance attributes before compiling their variants.
      for(let i=0;i<8;i++)traffic.update(0,state,0,0,initial.rain,options.pursuit!=='off');
      if(interiors?.nearby)camera.layers.enable(6);
      camera.userData.cloudFlight=!!lighting.volumes;
      camera.userData.groundClouds=true;
      setVisual(0,initial);
      await Promise.all([settleModels(),preloadStock(scene,camera.position)]);
      reportLoad('shaders');
      await lighting.warm?.(scene,camera,[canopy,...rigs,...(interiors?.prepared?.()??[])],smallCache?24:sharedGPU?48:128);
      // Exercise actual skinned color and shadow variants before displaying
      // the world. These rigs remain in the pool until normal spawning.
      if(rigs.length||canopy.children.length){
        const group=new THREE.Group();
        group.add(canopy);
        group.position.set(state.x,state.road?.y??0,state.z);
        scene.add(group);
        const visibility=rigs.map(root=>root.visible);
        try{
          for(const root of rigs){root.visible=true;group.add(root);}
          renderer.shadowMap.needsUpdate=true;
          lighting.draw(scene,camera,initial.fog,0);
        }finally{
          group.removeFromParent();group.clear();
          for(const instance of canopy.children)instance.dispose();
          rigs.forEach((root,i)=>root.visible=visibility[i]);
          renderer.shadowMap.needsUpdate=true;
        }
      }
      cast?.update(.001,state,false,null,interiors?.lobby,traffic?.cars,state);
      const orientation=camera.quaternion.clone();
      try{
        for(const angle of [Math.PI/2,Math.PI,-Math.PI/2,0]){
          await new Promise(resolve=>requestAnimationFrame(resolve));
          camera.quaternion.copy(orientation);camera.rotateY(angle);
          traffic.render(state,world.night,camera);
          lighting.draw(scene,camera,initial.fog,0);
        }
      }finally{camera.quaternion.copy(orientation);camera.updateMatrixWorld();}
      // Keep the first drive from queuing behind the four startup views.
      if(gl.fenceSync&&!gl.isContextLost()){
        const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
        if(fence){
          gl.flush();
          const until=performance.now()+8000;
          try{
            while(performance.now()<until&&!gl.isContextLost()&&gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED)
              await new Promise(resolve=>setTimeout(resolve,16));
          }finally{gl.deleteSync(fence);}
        }
      }
    }
    reportLoad('finalize');
    if(course.data?.tileSource)await world.precompile?.(camera);
    if(course.data?.tileSource&&world.render)world.render(camera,()=>lighting.draw(scene,camera));
    else lighting.draw(scene,camera);
  } catch (error) {
    dispose();
    throw error;
  }
  window.addEventListener('keydown',keydown);
  window.addEventListener('keyup',keyup);
  window.addEventListener('blur',clearInput);
  document.addEventListener('visibilitychange',syncVisibility);
  host.addEventListener('pointerdown',audio.wake);
  const pointerOptions={signal:pointerEvents.signal};
  canvas.addEventListener('pointerdown',pointerDown,pointerOptions);
  canvas.addEventListener('mousedown',e=>{
    if(dial.open||document.pointerLockElement!==canvas)return;
    if(e.button===0&&!gearIndex&&walker?.active&&!walker.busy&&!controlsLocked&&!entry&&!ride&&!isDialogOpen()){
      const now=performance.now();if(now-lastPunch<560)return;
      lastPunch=now;walker.punch();
      const {x,y,z,yaw}=walker.pose;
      shotRay.ray.origin.set(x,y+1.18,z);shotRay.ray.direction.set(Math.sin(yaw),0,Math.cos(yaw));
      shotRay.layers.set(0);shotRay.layers.enable(6);shotRay.far=1.45;
      const limit=Math.min(1.45,walker.wallHit(shotRay)?.distance??Infinity,walker.paneHit(shotRay)?.distance??Infinity);
      if(cast?.shot(shotRay.ray,walker.pose,limit,true)){audio.rangePulse(54);addHeat(1);hitTime=now;}
      return;
    }
    if(!armed())return;
    if(e.button===2){gearAim=true;pointAt();}
    if(e.button===0){trigger=true;shoot();}
  },pointerOptions);
  window.addEventListener('mouseup',e=>{if(e.button===0)trigger=false;if(e.button===2)gearAim=false;},pointerOptions);
  document.addEventListener('pointerlockerror',()=>{capturePending=false;},pointerOptions);
  document.addEventListener('pointerlockchange',()=>{
    capturePending=false;
    const locked=document.pointerLockElement===canvas;
    if(locked&&(!wantLook||controlsLocked||isDialogOpen()||walker?.inLift)){releaseLook();return;}
    if(!locked){lookYaw=orbitYaw;lookPitch=orbitPitch;wantLook=false;}
    canvas.style.cursor=locked?'none':'';
    if(!locked){trigger=gearAim=false;pointAt();if(dial.open)dial.close();}
  },pointerOptions);
  canvas.addEventListener('wheel',cycleGear,{...pointerOptions,passive:false});
  canvas.addEventListener('pointermove',pointerMove,pointerOptions);
  canvas.addEventListener('pointerup',e=>{if(drag)stopDrag(e);},pointerOptions);
  canvas.addEventListener('pointercancel',stopDrag,pointerOptions);
  canvas.addEventListener('lostpointercapture',stopDrag,pointerOptions);
  canvas.addEventListener('pointerleave',neutralMouse,pointerOptions);
  canvas.addEventListener('contextmenu',e=>e.preventDefault(),pointerOptions);
  canvas.addEventListener('webglcontextlost',contextLost,false);
  canvas.addEventListener('webglcontextrestored',restored);
  scheduleFrame();
  function nearestMarina(){
    if(!boat)return null;
    const berthDistance=Math.hypot(boat.berth.x-boat.state.x,boat.berth.z-boat.state.z);
    if(berthDistance<(boat.spec.length>=35?65:38))return boat.marina;
    if(boat.spec.length>=35)return null;
    return docks.find(dock=>Math.hypot(dock.x-boat.state.x,dock.z-boat.state.z)<38);
  }
  function openBoatGarage(){
    const dock=nearestMarina();
    if(!dock||Math.abs(boat.state.v)>1.2){message("Stop near your marina berth to open the boat garage");return;}
    requestBoatGarage?.(dock);
  }
  function removeBoat(){
    boatEpoch++;boat=null;
    if(boatMesh){scene.remove(boatMesh);disposeScene(boatMesh);boatMesh=null;}
    cameraFresh=true;
  }
  async function launchBoat(dock,model=undefined,paint=undefined){
    backToCar();
    const epoch=++boatEpoch;
    const spec=boats.find(item=>item.id===(model??localStorage.getItem('apex-boat')))??boats[0];
    const color=paint??localStorage.getItem('apex-boat-paint')??spec.color;
    let next,mesh;
    try{
      next=createBoat(spec,dock,course.data,waterLevel);
      mesh=spec.model?await replaceBoatModel(spec,color):boatVisual(spec,color);
    }catch(error){
      if(epoch===boatEpoch&&!disposed)message('Launch unavailable · '+spec.name,4);
      console.warn('Could not launch vessel',error);
      return false;
    }
    if(disposed||epoch!==boatEpoch){disposeScene(mesh);return false;}
    removeBoat();flight=null;world.airports?.showPilot(null);boatCabin=false;accumulator=0;
    boat=next;boatMesh=mesh;
    const {x,y,z,yaw}=boat.state;
    mesh.position.set(x,y,z);mesh.rotation.set(0,yaw,0,'YXZ');scene.add(mesh);
    displayMount=0;displayAngles=(mesh.userData.mounts??[]).map(()=>({azimuth:0,tilt:0}));
    if(model)localStorage.setItem('apex-boat',spec.id);
    if(paint)localStorage.setItem('apex-boat-paint',paint);
    recenter();clearInput();message(next.marina.name,2.6);
    return true;
  }
  function adjustDisplayMount(command){
    if(controlsLocked||!boat||!displayAngles.length)return;
    if(command==='select'){displayMount=(displayMount+1)%displayAngles.length;return;}
    const mount=displayAngles[displayMount];
    if(command==='center'){mount.azimuth=mount.tilt=0;return;}
    if(command==='left'||command==='right')mount.azimuth=clamp(mount.azimuth+(command==='left'?1:-1)*.11,-1.98,1.98);
    if(command==='up'||command==='down')mount.tilt=clamp(mount.tilt+(command==='up'?1:-1)*.065,-.08,.55);
  }
  function returnToCar(){if(boat){removeBoat();recenter();clearInput();message("Returned to your car",1.8);}}
  async function respawn(point) {
    if(!open)return;
    if(point?.marina){
      const dock=docks.find(item=>item.id===point.id);
      if(!dock)throw new Error("Unknown boat garage");
      if(course.data.live)await world.prepare({...dock});
      if(!await launchBoat(dock))throw new Error('Boat launch did not complete');
      return;
    }
    boardingEpoch++;
    const location=point?.rangeShop?rangeShops(course.data).find(p=>p.id===point.id):point.kind&&String(point.id).startsWith('nyc-')?{...point}:course.data.live&&point.livePoint?point:point?.garage?world.services.garages.find(p=>p.x===point.x&&p.z===point.z):course.destination(point.id);
    if(!location)throw new Error('Unknown city district');
    await world.prepare(location);
    if(disposed)return;
    const trip={fuel:state.fuel,fuelAmount:state.fuelAmount,efficiency:state.efficiency,tripEnergy:state.tripEnergy,tripMeters:state.tripMeters};
    if(location.kind&&course.blocked(location.x,location.z,location.heading||0,car)){
      const snap=nearestStreet(course.data,location);
      if(snap)Object.assign(location,snap);
    }
    if(course.data.live&&course.blocked(location.x,location.z,location.heading||0,car))throw Error("Choose a clear street or another point");
    course.spawn(location);
    removeBoat();
    if(flight){flight=null;world.airports.showPilot(null);}
    resetCar();
    Object.assign(state,trip);
    message(location.rangeShop?'Range shop · Stop, press Enter, then E to equip':location.name,3);
  }
  return {cancelWaypoint(){
    if(driver.routing)driver.clear();
    routeRequested=radar=null;nextScan=blockedFor=resumeUntil=0;recovery=escapeAssist();
    message('Navigation ended',1.8);
  },setPause,restart,clearInput,dispose,respawn,togglePark,toggleFlight,toggleSignal,toggleCruise,toggleRoute,toggleAutoland,setDrivingOptions,music:audio,openBoatGarage,launchBoat,returnToCar,adjustDisplayMount,docks,
    roomPose(){
      const {x,y,z}=position;
      const pose=flight?.state??boat?.state??state;
      const quaternion=new THREE.Quaternion().setFromEuler(new THREE.Euler(pose.pitch??0,pose.yaw,pose.roll??0,'YXZ')).toArray();
      return {region:roomRegion,x,y,z,yaw:pose.yaw,quaternion,type:flight?'plane':boat?'boat':'car'};
    },
    setGraphics(settings){
      Object.assign(options,{resolution:settings.resolution,viewDistance:settings.viewDistance,
        frameLimit:settings.frameLimit,adaptiveResolution:settings.adaptiveResolution,refreshHint:settings.refreshHint,gtPremium:settings.gtPremium,
        lightingStyle:settings.lightingStyle,foliageDensity:settings.foliageDensity,chaseDistance:settings.chaseDistance,shadowDetail:settings.shadowDetail});
      tuneAutomatic(1);
      renderer.shadowMap.enabled=options.shadowDetail!=='off';
      renderer.shadowMap.needsUpdate=renderer.shadowMap.enabled;
      budget=graphicsBudget();viewportWidth=0;resize();
    },
    selectLandingAirport(code){options.landingAirport=code;},
    setStains(value){cast?.setStains(value!=='off');},
    setFirearms,
    setPursuit(value){options.pursuit=value;wantedHeat=value==='off'?0:Math.min(wantedHeat,heatLimit());},
    selectAircraft(id){selectedPlane=fleet.find(plane=>plane.id===id)??fleet[0];},
    stations:[...(world.services?.stations??[]),...(world.services?.garages??[])]};
}
