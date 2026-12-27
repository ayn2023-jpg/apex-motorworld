import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';
import { keepChaseClear, orbitCamera } from './camera-rig.js';

export const drivers = [
  { name:'Mara', file:'casual', height:1.72, palette:{ Orange:0xb55531, Grey:0x243b53 } },
  { name:'Theo', file:'casual_hoodie', height:1.83, palette:{ Purple:0x315e65, LightBlue:0x253d56 } },
  { name:'Inez', file:'f_suit', height:1.75, palette:{ Black:0x253146, Hair_Blond:0xad7539 } },
  { name:'Lewis', file:'m_casual_2', height:1.78, palette:{ Red_Dark:0x8c3135, LightBlue:0x485b72, Hair:0x231a18 } },
  { name:'Rae', file:'f_punk', height:1.67, palette:{ Pink:0x774665, Grey:0x303646, Hair_Brown:0x211810 } },
  { name:'Kai', file:'m_suit', height:1.86, palette:{ Suit:0x414552, Tie:0x51384d, Hair:0x271d16 } },
  { name:'Simone', file:'f_formal', height:1.78, palette:{ Red:0x1e5a50, LimeGreen:0xc1a665 } },
  { name:'Alex', file:'m_punk', height:1.74, palette:{ Red:0xb45931, Red_Dark:0x443841, LightBlue:0x333749 } },
  { name:'Eden', file:'f_adventurer', height:1.69, palette:{ Green:0x394d46, LightGreen:0x8b9162, Hair_Brown:0x5c3226 } },
  { name:'Noah', file:'m_worker', height:1.8, palette:{ Worker_Yellow:0xf7c245, Worker_Vest:0xf67737, Grey:0x37495b } }
];
const forward = new THREE.Vector3(0,0,1);
const halfTurn = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;

// Legs and feet in these two armatures are separate branches. Pose each once
// from the neutral clip, so an idle loop cannot gradually twist a seated rig.
function sit(rig) {
  const origin = new THREE.Vector3(), tip = new THREE.Vector3(), target = new THREE.Vector3();
  function aim(bone, childPoint, direction) {
    bone.getWorldPosition(origin);
    const q = new THREE.Quaternion().setFromUnitVectors(tip.copy(childPoint).sub(origin).normalize(),direction);
    bone.getWorldQuaternion(qWorld);
    bone.quaternion.copy(bone.parent.getWorldQuaternion(qParent).invert().multiply(q).multiply(qWorld));
  }
  const qWorld = new THREE.Quaternion(), qParent = new THREE.Quaternion();
  for(const side of ['L','R']){
    const hip=rig.getObjectByName('UpperLeg'+side), knee=rig.getObjectByName('LowerLeg'+side), foot=rig.getObjectByName('Foot'+side);
    const lowerLength=knee.getWorldPosition(origin).distanceTo(foot.getWorldPosition(tip));
    aim(hip,knee.getWorldPosition(target),forward);
    // Preserve the neutral shin's world-space orientation after bending the hip.
    knee.parent.getWorldQuaternion(qParent);
    knee.quaternion.copy(qParent.invert().multiply(knee.userData.rest));
    knee.getWorldPosition(target);target.y-=lowerLength;
    foot.position.copy(foot.parent.worldToLocal(target));
  }
}

export function prepareDriver(index, {scene:rig, animations}){
  const driver=drivers[index], root=new THREE.Group(), mixer=new THREE.AnimationMixer(rig);
  root.name='Driver · '+driver.name;
  root.add(rig);
  const clips=['Idle_Neutral','Walk','Run'].map(name=>THREE.AnimationClip.findByName(animations,name));
  if(!rig.getObjectByName('Hips')||clips.some(c=>!c))throw Error('Missing skeleton or locomotion clips');
  const actions=clips.map(c=>mixer.clipAction(c));
  actions[0].play();mixer.update(0);
  const box=new THREE.Box3().setFromObject(rig,true);
  rig.scale.setScalar(driver.height/(box.max.y-box.min.y));
  const offset=.017-box.min.y*rig.scale.y;
  rig.position.y=offset;
  rig.traverse(o=>{
    o.layers.enable(6);
    if(!o.isMesh)return;
    o.castShadow=o.receiveShadow=true;
    if(o.isSkinnedMesh)o.frustumCulled=false;
    const color=driver.palette[o.material.name];
    if(color!==undefined)o.material.color.setHex(color);
  });
  let active=0, seated=false;
  function animate(dt,speed,sitting){
    if(sitting){
      if(!seated){
        mixer.stopAllAction();actions[0].reset().play();mixer.update(0);
        for(const side of ['L','R']){
          const bone=rig.getObjectByName('LowerLeg'+side);
          bone.userData.rest=bone.getWorldQuaternion(new THREE.Quaternion());
        }
        // Work in character space even at world coordinates far from the origin.
        const yaw=root.rotation.y;root.rotation.y=0;
        sit(rig);
        root.rotation.y=yaw;
        rig.position.y=offset-.45;
        seated=true;
      }
      return;
    }
    if(seated){
      rig.position.y=offset;
      mixer.stopAllAction();actions[0].reset().play();
      active=0;seated=false;
    }
    const next=speed<.12?0:speed>2.5?2:1;
    if(active!==next){
      actions[active].fadeOut(.15);
      actions[next].reset().fadeIn(.15).play();
      active=next;
    }
    if(active)actions[active].timeScale=clamp(speed*clips[active].duration/(active===1?1.93:3.45),.45,2.2);
    mixer.update(dt);
  }
  return {root,animate,name:driver.name,dispose(){mixer.stopAllAction();mixer.uncacheRoot(rig);}};
}

export function createWalker({scene,course,vehicle,traffic,rooms,message,disposeScene}){
  const car=vehicle.state, pos=new THREE.Vector3(), next=new THREE.Vector3(), target=new THREE.Vector3();
  const cache=new Map(), body={collisionWidth:.48,collisionLength:.46};
  const pose={x:0,y:0,z:0,yaw:0,v:0,lateral:0,onFoot:true};
  let current=null, loading=false, disposed=false, token=0, index=0;
  let bearing=0, facing=0, inside=false, seated=false, hint='', wasParked=false;
  try{const saved=localStorage.getItem('gt11.driver');index=Math.max(0,drivers.findIndex(d=>d.name===saved));}catch{}
  function ground(point,previousY,yaw){
    const road=course.locate(point.x,point.z,previousY,yaw);
    if(!Number.isFinite(road?.y)||road.waterDepth>.1||Math.abs(road.y-previousY)>.54)return false;
    point.y=road.y;
    body.roadY=road.y;
    const dx=point.x-car.x,dz=point.z-car.z,fx=Math.sin(car.yaw),fz=Math.cos(car.yaw);
    if(Math.abs(road.y-car.road.y)<2.2&&Math.abs(dx*fz-dz*fx)<car.bodyWidth*.5+.25&&
       Math.abs(dx*fx+dz*fz)<car.bodyLength*.5+.25)return false;
    return !course.blocked(point.x,point.z,yaw,body)&&!traffic?.contact(point.x,point.z,yaw,body,point);
  }
  function findExit(){
    const fx=Math.sin(car.yaw),fz=Math.cos(car.yaw);
    for(const offset of [.75,1.25])for(const side of [1,-1]){
      const x=(car.bodyWidth*.5+offset)*side;
      next.set(car.x+fz*x,car.road.y,car.z-fx*x);
      if(ground(next,car.road.y,car.yaw)){pos.copy(next);return true;}
    }
    return false;
  }
  async function select(which){
    if(loading||disposed)return;
    const epoch=++token;
    loading=true;
    try{
      if(!cache.has(which)){
        message('Loading '+drivers[which].name+'…');
        const url=new URL('./assets/people/'+drivers[which].file+'.glb',import.meta.url);
        const gltf=await new GLTFLoader().loadAsync(url.href);
        if(disposed||epoch!==token){disposeScene(gltf.scene);return;}
        const model=prepareDriver(which,gltf);
        model.root.visible=false;scene.add(model.root);cache.set(which,model);
      }
      if(!current){
        if(!findExit()){message('Both doors blocked · park in a clear spot');return;}
        wasParked=car.parked;
        if(!wasParked&&!vehicle.togglePark()){message('Stop on dry ground to step out');return;}
        car.throttle=car.brake=car.burnout=car.slip=0;
        bearing=facing=car.yaw;
      }else current.root.visible=false;
      index=which;current=cache.get(index);current.root.visible=true;
      current.root.position.copy(pos);current.root.rotation.y=facing;
      try{localStorage.setItem('gt11.driver',current.name);}catch{}
      message(current.name+' · WASD walk · Shift run · Drag to look · I change driver',4);
    }catch(error){
      if(!disposed){console.warn('Driver unavailable',error);message('Driver unavailable · try again');}
    }finally{if(epoch===token)loading=false;}
  }
  function leave(force=false){
    if(current&&!force&&(inside||Math.hypot(pos.x-car.x,pos.z-car.z)>car.bodyLength*.5+1.8||Math.abs(pos.y-car.road.y)>2)){
      message('Approach your car or press R to return');return false;
    }
    token++;loading=false;
    if(!current)return true;
    current.root.visible=false;current=null;
    if(!wasParked&&car.parked)vehicle.togglePark();
    inside=seated=false;hint='';rooms.leave?.();
    message('Back in your car');
    return true;
  }
  function step(dt,held,pad,yawOffset){
    const axis=i=>Math.abs(pad?.axes[i]||0)>.17?pad.axes[i]:0;
    bearing=(bearing+dt*2.45*(held('ArrowLeft')-held('ArrowRight')-axis(2)))%halfTurn;
    const yaw=bearing+yawOffset;
    const ahead=held('KeyW','ArrowUp')-held('KeyS','ArrowDown')-axis(1);
    const right=held('KeyD')-held('KeyA')+axis(0);
    const pace=held('ShiftLeft','ShiftRight')||pad?.buttons[0]?.pressed?4.9:1.67;
    const distance=pace*dt/Math.max(1,Math.hypot(ahead,right));
    const dx=distance*(ahead*Math.sin(yaw)-right*Math.cos(yaw));
    const dz=distance*(ahead*Math.cos(yaw)+right*Math.sin(yaw));
    const steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.18));
    let traveled=0;
    for(let i=0;i<steps;i++){
      next.set(pos.x+dx/steps,pos.y,pos.z+dz/steps);
      const info=rooms.move(pos,next,dt/steps,yaw)??{};
      hint=info.notice||'';inside=!!info.inside;seated=!!info.seated;
      if(seated&&Number.isFinite(info.yaw))facing=info.yaw;
      if(!inside&&!info.exited&&(dx||dz||next.distanceToSquared(pos)>.000001)&&!ground(next,pos.y,yaw)){
        const x=next.x,z=next.z;
        next.set(x,pos.y,pos.z);
        if(!dx||!ground(next,pos.y,yaw)){
          next.set(pos.x,pos.y,z);
          if(!dz||!ground(next,pos.y,yaw))continue;
        }
      }
      traveled+=Math.hypot(next.x-pos.x,next.z-pos.z);pos.copy(next);
    }
    if(!seated&&traveled>.00001){
      const turn=Math.atan2(dx,dz)-facing;
      facing+=Math.atan2(Math.sin(turn),Math.cos(turn))*(1-Math.exp(-17*dt));
    }
    pose.x=pos.x;pose.y=pos.y;pose.z=pos.z;pose.yaw=yaw;pose.v=dt&&!seated?Math.min(pace,traveled/dt):0;
    current.root.position.copy(pos);current.root.rotation.y=facing;
    current.animate(dt,pose.v,seated);
  }
  function cameraView(camera,pitch,floor,wall,aiming=false){
    camera.layers.set(inside?6:0);
    if(aiming){
      camera.position.copy(pos);
      camera.position.y+=seated?1.05:1.61;
      if(inside)rooms.clampCamera?.(camera.position);
      target.copy(camera.position);
      target.x+=Math.sin(pose.yaw)*12;
      target.z+=Math.cos(pose.yaw)*12;
      target.y-=Math.tan(clamp(pitch,-.75,.75))*12;
      camera.lookAt(target);
      current.root.visible=false;
      return;
    }
    target.copy(pos);target.y+=seated?.93:1.29;
    const distance=inside?1.8:3.55;
    camera.position.copy(target);
    camera.position.z-=distance;
    camera.position.y+=inside?.35:.76;
    orbitCamera(camera.position,target,pose.yaw,clamp(pitch,-.42,1.04));
    if(inside)rooms.clampCamera?.(camera.position);
    else keepChaseClear(camera.position,target,floor,wall,.21,.23);
    camera.lookAt(target);
    current.root.visible=camera.position.distanceToSquared(target)>.32;
  }
  return {
    get active(){return !!current;},get loading(){return loading;},pose,position:pos,step,cameraView,leave,
    get notice(){return hint||current.name+' · E interact · I switch · Enter drive · R return';},
    enter:()=>select(current?(index+1)%drivers.length:index),
    interact(){const note=rooms.interact(pos,pose.yaw);if(note)message(note);},
    dispose(){
      disposed=true;leave(true);rooms.dispose();
      for(const model of cache.values()){model.dispose();scene.remove(model.root);disposeScene(model.root);}
      cache.clear();
    }
  };
}
