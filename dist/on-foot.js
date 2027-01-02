import {holdDoor} from './aim-rig.js';
import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';
import { keepChaseClear, orbitCamera } from './camera-rig.js';
import {prepareActor} from './actor-motion.js';
import {jumpBody} from './body-physics.js';
import {soldier} from './soldier.js';

export const drivers = [
  {name:'Trevor',file:'trevor',height:1.78,actor:true,hair:.28,spread:.18},
  {name:'Mason',file:'mason',height:1.80,soldier:true},
  {name:'Freya',file:'freya',height:1.72,actor:true,hair:1.1},
  {name:'Beau',file:'beau',height:1.81,actor:true,hair:.65,spread:.24},
  {name:'Belle',file:'belle',height:1.76,actor:true,hair:1.15,spread:.36},
  {name:'Miles',file:'miles',height:1.88,actor:true,hair:.21,spread:.105},
  {name:'Juno',file:'juno',height:1.69,actor:true,hair:.36,spread:.24},
  {name:'Golden Warrior',file:'golden',height:2.04,actor:true,hair:.33,spread:.27},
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
  if(drivers[index].soldier)return soldier(rig,animations,drivers[index]);
  if(drivers[index].actor)return prepareActor(drivers[index],rig);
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
  return {root,animate,name:driver.name,hand:rig.getObjectByName('WristR'),dispose(){mixer.stopAllAction();mixer.uncacheRoot(rig);}};
}

export function createWalker({scene,course,vehicle,traffic,rooms,message,disposeScene,doors=[],finishEntry,canEquip=()=>true}){
  let car=vehicle.state;
  const pos=new THREE.Vector3(), next=new THREE.Vector3(), target=new THREE.Vector3();
  const cache=new Map(), body={collisionWidth:.48,collisionLength:.46};
  const pose={x:0,y:0,z:0,yaw:0,v:0,lateral:0,onFoot:true};
  let current=null, loading=false, disposed=false, token=0, index=0;
  let bearing=0, facing=0, inside=false, seated=false, hint='', wasParked=false;
  const jump=jumpBody();let liftY=0,visualY=NaN;
  let passage=null,reachTime=0,swim=0,stroke=0;
  function swimMotion(speed,dt){
    stroke+=dt*(2.45+speed*2.14);
    const effort=smooth(speed,0,1.72),pitch=(.19+effort*.88)*swim;
    const root=current.root;
    root.rotation.set(pitch,facing,.095*Math.sin(stroke)*swim,'YXZ');
    root.position.y+=swim*(.045*Math.sin(stroke*2)+.13)-1.6*swim*Math.cos(pitch);
    const b=current.swimBones??=Object.fromEntries(['Head','Neck','ArmL','ArmR','ElbowL','ElbowR','UpperLegL','UpperLegR','LowerLegL','LowerLegR'].map(k=>{
      const side=k.endsWith('L')?'Left':'Right';
      const alt={Arm:'Arm',Elbow:'ForeArm',UpperLeg:'UpLeg',LowerLeg:'Leg'}[k.slice(0,-1)];
      return [k,root.getObjectByName(k)||(alt&&root.getObjectByName(side+alt))];
    }));
    b.Head?.rotateX(-pitch*.47);b.Neck?.rotateX(-pitch*.35);
    for(const side of ['L','R']){
      const phase=stroke+(side==='L'?0:Math.PI),sideSign=side==='L'?1:-1;
      b['Arm'+side]?.rotateZ(sideSign*swim*(.96-.36*effort+.28*Math.sin(phase)));
      b['Arm'+side]?.rotateX(swim*(-.6+effort*(1.58*Math.sin(phase)-.48)));
      b['Elbow'+side]?.rotateX(-swim*(.43+.53*Math.max(0,Math.cos(phase))));
      b['UpperLeg'+side]?.rotateX(swim*.31*sideSign*Math.sin(stroke*2));
      b['LowerLeg'+side]?.rotateX(swim*(.24+.22*sideSign*Math.cos(stroke*2)));
    }
  }
  const smooth=THREE.MathUtils.smoothstep;
  function clearDoor(){
    if(passage?.door)passage.door.hinge.rotation.y=0;
    passage=null;
  }
  function doorway(entering,route=[]){
    clearDoor();
    const end=route.at(-1)??pos;
    const side=Math.sign((end.x-car.x)*Math.cos(car.yaw)-(end.z-car.z)*Math.sin(car.yaw))||1;
    const door=doors?.find(d=>d.front&&d.side===side);
    const seat=new THREE.Vector3(car.x,car.road.y,car.z);
    const along=door?.entryZ??0;
    seat.x+=Math.sin(car.yaw)*along;seat.z+=Math.cos(car.yaw)*along;
    seat.y+=Math.max(0,(door?.seatY??1)-1);
    seat.x+=side*car.bodyWidth*.21*Math.cos(car.yaw);
    seat.z-=side*car.bodyWidth*.21*Math.sin(car.yaw);
    passage={door,seat,side,entering,time:0,route,seatSide:entering?1:car.exitSide||1};
  }
  function retire(model){
    for(const part of model.cockpitParts||[]){
      part.mesh.geometry=part.full;part.arms.dispose();part.torso.dispose();
    }
    model.dispose();scene.remove(model.root);disposeScene(model.root);
  }
  try{index=localStorage.getItem('gt11.driver')===drivers[1].name?1:0;}catch{}
  function ground(point,previousY,yaw,walking=false){
    const road=course.locate(point.x,point.z,previousY,yaw);
    if(!Number.isFinite(road?.y)||(!walking&&road.waterDepth>.1)||Math.abs(road.y-previousY)>(walking&&(road.waterDepth||swim>.03)?1.25:.54))return false;
    point.y=road.y;
    body.roadY=road.y;
    const dx=point.x-car.x,dz=point.z-car.z,fx=Math.sin(car.yaw),fz=Math.cos(car.yaw);
    if(Math.abs(road.y-car.road.y)<2.2&&Math.abs(dx*fz-dz*fx)<car.bodyWidth*.5+.25&&
       Math.abs(dx*fx+dz*fz)<car.bodyLength*.5+.25)return false;
    return !course.blocked(point.x,point.z,yaw,body)&&!traffic?.contact(point.x,point.z,yaw,body,point);
  }
  function doorPath(start){
    const fx=Math.sin(car.yaw),fz=Math.cos(car.yaw),half=car.bodyWidth*.5;
    const local=(x,z)=>new THREE.Vector3(car.x+fz*x+fx*z,car.road.y,car.z-fx*x+fz*z);
    const probe=new THREE.Vector3();
    function trace(a,b){
      const steps=Math.ceil(a.distanceTo(b)/.23);
      let y=a.y;
      for(let i=1;i<=steps;i++){
        if(!ground(probe.lerpVectors(a,b,i/steps),y,car.yaw))return false;
        y=probe.y;
      }
      b.y=y;return true;
    }
    const paths=[];
    for(const side of !start&&car.exitSide===-1?[-1,1]:[1,-1]){
      if(doors?.some(d=>d.front)&&!doors.some(d=>d.front&&d.side===side))continue;
      const z=doors?.find(d=>d.front&&d.side===side)?.entryZ??0;
      const end=local(side*(half+.75),z);
      if(![-.36,0,.36].every(d=>trace(local(side*(half+.25),z+d),local(side*(half+.76),z+d)))||!ground(end,car.road.y,car.yaw))continue;
      if(!start)return [end];
      const from=Math.sign((start.x-car.x)*fz-(start.z-car.z)*fx)||side;
      const routes=[[end]];
      for(const edge of [1,-1]){
        const corner=s=>local(s*(half+.66),edge*(car.bodyLength*.5+.65));
        routes.push([corner(from),corner(side),end]);
      }
      for(const points of routes){
        let prev=start,length=0;
        if(points.every(p=>{length+=prev.distanceTo(p);const ok=trace(prev,p);prev=p;return ok;}))paths.push({points,length});
      }
    }
    return paths.sort((a,b)=>a.length-b.length)[0]?.points;
  }
  function findExit(){
    const path=doorPath();
    if(!path)return false;
    pos.copy(path[0]);return true;
  }
  let warming;
  function warmSeat(){
    const which=index;
    if(!warming)warming=(async()=>{
      const url=new URL('./assets/people/'+drivers[which].file+'.glb',import.meta.url);
      const data=await new GLTFLoader().loadAsync(url.href);
      if(disposed){disposeScene(data.scene);return;}
      const model=prepareDriver(which,data);
      model.root.visible=false;scene.add(model.root);cache.set(which,model);
      return model;
    })().catch(error=>console.warn('Seat preview unavailable',error)).finally(()=>{warming=null;});
    return warming;
  }
  async function select(which){
    if(loading||disposed||passage?.entering)return;
    const epoch=++token;
    loading=true;
    try{
      if(warming)await warming;
      if(disposed||epoch!==token)return;
      if(!cache.has(which)){
        message('Loading '+drivers[which].name+'…');
        const url=new URL('./assets/people/'+drivers[which].file+'.glb',import.meta.url);
        const gltf=await new GLTFLoader().loadAsync(url.href);
        if(disposed||epoch!==token){disposeScene(gltf.scene);return;}
        const model=prepareDriver(which,gltf);
        model.root.visible=false;scene.add(model.root);cache.set(which,model);
        // Avoid retaining six full-resolution skins and their decoded maps.
        for(const [key,old] of cache){
          if(cache.size<=2)break;
          if(old!==model&&old!==current){cache.delete(key);retire(old);}
        }
      }
      if(!current){
        if(!findExit()){message('Both doors blocked · park in a clear spot');return;}
        wasParked=car.parked;
        if(!wasParked&&!vehicle.togglePark()){message('Stop on dry ground to step out');return;}
        car.throttle=car.brake=car.burnout=car.slip=0;
        bearing=facing=car.yaw;
        doorway(false);
      }else {rooms.putBack?.();current.root.visible=false;}
      index=which;current=cache.get(index);current.root.visible=true;
      current.root.position.copy(pos);current.root.rotation.set(0,facing,0);
      visualY=pos.y;
      try{localStorage.setItem('gt11.driver',current.name);}catch{}
      message(current.name+' · WASD walk · Shift run · '+(canEquip()?'Tab weapons':'LMB punch')+' · I switch',4);
    }catch(error){
      if(!disposed){console.warn('Driver unavailable',error);message('Driver unavailable · try again');}
    }finally{if(epoch===token)loading=false;}
  }
  function leave(force=false){
    if(!force&&passage?.entering)return false;
    if(current&&!force&&(inside||Math.hypot(pos.x-car.x,pos.z-car.z)>car.bodyLength*.5+1.8||Math.abs(pos.y-car.road.y)>2)){
      message('Approach your car or press R to return');return false;
    }
    token++;loading=false;
    if(!current)return true;
    if(!force&&finishEntry){
      const route=doorPath(pos);
      if(!route){message('No clear path to a door');return false;}
      doorway(true,route);message('Getting in…',1);
      return false;
    }
    clearDoor();jump.reset();visualY=NaN;liftY=reachTime=swim=stroke=0;
    current.root.visible=false;current=null;
    if(!wasParked&&car.parked)vehicle.togglePark();
    inside=seated=false;hint='';if(rooms.space||rooms.riding)rooms.leave?.();
    message('Back in your car');
    return true;
  }
  function step(dt,held,pad,yawOffset,armed=false){
    if(current?.arms)for(const arm of current.arms)arm[2].userData.grip?.forEach(finger=>{finger.quaternion.identity();finger.children[0]?.quaternion.identity();});
    if(passage){
      const p=passage;
      if(p.route.length){
        const target=p.route[0],distance=target.distanceTo(pos);
        if(distance>.035){
          next.copy(pos).lerp(target,Math.min(1,dt*1.95/distance));
          if(!ground(next,pos.y,car.yaw)){clearDoor();message('Door path blocked');return;}
          const yaw=Math.atan2(next.x-pos.x,next.z-pos.z);
          pos.copy(next);current.root.position.copy(pos);current.root.rotation.y=yaw;
          current.animate(dt,1.95,false);Object.assign(pose,{x:pos.x,y:pos.y,z:pos.z,yaw,v:1.95});return;
        }
        p.route.shift();if(p.route.length)return;
      }
      p.time+=dt;
      const t=clamp(p.time/(p.entering?1.08:.88),0,1);
      const progress=p.entering?t:1-t;
      const open=smooth(progress,0,.31)*(1-smooth(progress,.72,1));
      if(p.door)p.door.hinge.rotation.y=(p.door.swing??p.side)*open*1.03;
      const board=smooth(progress,.29,.78);
      current.root.position.lerpVectors(pos,p.seat,board);
      current.root.position.y+=.085*Math.sin(board*Math.PI);
      if(p.side!==p.seatSide){
        const across=p.seatSide*smooth(progress,.74,1)*car.bodyWidth*.42;
        current.root.position.x+=Math.cos(car.yaw)*across;
        current.root.position.z-=Math.sin(car.yaw)*across;
      }
      current.root.rotation.y=car.yaw-p.side*open*(1-board)*1.32;
      current.animate(dt,0,false,{board,reach:open*(1-board)});
      holdDoor(current,p.door,smooth(progress,.01,.14)*(1-smooth(progress,.35,.61)));
      Object.assign(pose,{x:pos.x,y:pos.y,z:pos.z,yaw:bearing,v:0});
      if(t<1)return;
      clearDoor();
      if(p.entering){finishEntry();return;}
    }
    const axis=i=>Math.abs(pad?.axes[i]||0)>.17?pad.axes[i]:0;
    bearing=(bearing+dt*2.45*(held('ArrowLeft')-held('ArrowRight')-axis(2)))%halfTurn;
    let yaw=bearing+yawOffset,turned=false;
    const ahead=held('KeyW','ArrowUp')-held('KeyS','ArrowDown')-axis(1);
    const right=held('KeyD')-held('KeyA')+axis(0);
    const depth=inside?0:course.locate(pos.x,pos.z,pos.y,yaw)?.waterDepth||0;
    swim=THREE.MathUtils.damp(swim,smooth(depth,.12,1.33),6.2,dt);
    if(swim<.002)swim=0;
    const fast=held('ShiftLeft','ShiftRight')||pad?.buttons[0]?.pressed;
    const pace=THREE.MathUtils.lerp(fast?4.9:1.67,fast?2.35:1.22,swim);
    const distance=pace*dt/Math.max(1,Math.hypot(ahead,right));
    const dx=distance*(ahead*Math.sin(yaw)-right*Math.cos(yaw));
    const dz=distance*(ahead*Math.cos(yaw)+right*Math.sin(yaw));
    const steps=Math.max(1,Math.ceil(Math.hypot(dx,dz)/.18));
    let traveled=0;
    for(let i=0;i<steps;i++){
      next.set(pos.x+dx/steps,pos.y,pos.z+dz/steps);
      const info=rooms.move(pos,next,dt/steps,yaw,liftY)??{};
      hint=info.notice||'';inside=!!info.inside;seated=!!info.seated;
      if(Number.isFinite(info.turn)){yaw=facing=info.turn;bearing=yaw-yawOffset;turned=true;}
      if(seated&&Number.isFinite(info.yaw))facing=info.yaw;
      if(!inside&&!info.exited&&(dx||dz||next.distanceToSquared(pos)>.000001)&&!ground(next,pos.y,yaw,true)){
        const x=next.x,z=next.z;
        next.set(x,pos.y,pos.z);
        if(!dx||!ground(next,pos.y,yaw,true)){
          next.set(pos.x,pos.y,z);
          if(!dz||!ground(next,pos.y,yaw,true))continue;
        }
      }
      traveled+=Math.hypot(next.x-pos.x,next.z-pos.z);pos.copy(next);
    }
    if(rooms.riding&&rooms.space){
      const angle=rooms.space.root.rotation.y+Math.PI-facing;
      facing+=Math.atan2(Math.sin(angle),Math.cos(angle))*(1-Math.exp(-9*dt));
      traveled=0;
    }else if(armed&&!seated)facing=yaw;
    else if(!seated&&!turned&&globalThis.document?.pointerLockElement&&traveled<.00001)
      facing+=Math.atan2(Math.sin(yaw-facing),Math.cos(yaw-facing))*(1-Math.exp(-10*dt));
    else if(!turned&&!seated&&traveled>.00001){
      const turn=Math.atan2(dx,dz)-facing;
      facing+=Math.atan2(Math.sin(turn),Math.cos(turn))*(1-Math.exp(-17*dt));
    }
    pose.x=pos.x;pose.y=pos.y;pose.z=pos.z;pose.yaw=yaw;pose.v=dt&&!seated?Math.min(pace,traveled/dt):0;
    current.root.position.copy(pos);current.root.rotation.set(0,facing,0);
    const pinned=seated||rooms.inLift||rooms.riding||swim>.14;
    visualY=pinned||inside||!Number.isFinite(visualY)||Math.abs(pos.y-visualY)>.46?pos.y:THREE.MathUtils.damp(visualY,pos.y,22,dt);
    current.root.position.y=visualY;
    reachTime=Math.max(0,reachTime-dt);
    current.animate(dt,pose.v*(1-swim),seated,{reach:Math.sin(Math.PI*reachTime/.56),carry:rooms.carrying});
    if(swim)swimMotion(pose.v,dt);
    liftY=jump.step(current,dt,held('Space')||!!pad?.buttons[1]?.pressed,pose.v,pinned);
    if(!pinned&&!liftY&&current.plant)current.plant((x,z)=>inside?(rooms.supportY?.(x,z)??pos.y):course.locate(x,z,pos.y,facing)?.y??pos.y);
    if(!pinned&&!liftY&&current.feet){
      const f=Math.sin(facing),c=Math.cos(facing);
      for(const foot of current.feet){
        const x=pos.x+foot.side*c*.14+f*.12,z=pos.z-foot.side*f*.14+c*.12;
        const y=inside?pos.y:course.locate(x,z,pos.y,facing)?.y;
        const offset=Number.isFinite(y)?clamp(y-visualY,-.09,.13):0;
        foot.offset=THREE.MathUtils.damp(foot.offset,offset,23,dt);
        const bend=Math.sqrt(Math.max(0,foot.offset)*4.4);
        foot.thigh.rotation.x-=bend*.5;foot.shin.rotation.x+=bend;foot.foot.rotation.x-=bend*.5;
      }
    }
    pose.y=visualY+liftY;
    rooms.followHand?.(current.hand,dt);
  }
  function clearVehicle(cam){
    if(inside||Math.hypot(pos.x-car.x,pos.z-car.z)>8||Math.abs(pos.y-car.road.y)>2.7)return;
    const f=Math.sin(car.yaw),r=Math.cos(car.yaw);
    let cover=0;
    for(let i=1;i<=6;i++){
      const t=i/6,x=pos.x-car.x+(cam.x-pos.x)*t,z=pos.z-car.z+(cam.z-pos.z)*t;
      const edge=Math.max(Math.abs(x*r-z*f)-car.bodyWidth*.5,Math.abs(x*f+z*r)-car.bodyLength*.5);
      cover=Math.max(cover,1-THREE.MathUtils.smoothstep(edge,.05,.74));
    }
    const clearance=car.road.y+Math.max(2.54,(car.bodyHeight||1.6)+1.05);
    cam.y+=Math.max(0,clearance-cam.y)*cover;
  }
  function cameraView(camera,pitch,floor,wall,aiming=false,armed=false,scope=false){
    camera.layers.set(0);
    if(rooms.nearby)camera.layers.enable(6);
    if(inside)camera.layers.enable(7);
    if(rooms.liftView?.(camera)){current.root.visible=false;return;}
    if(armed){
      camera.position.copy(pos);
      camera.position.y+=seated?1.05:1.61+liftY*.83-1.11*swim;
      const side=scope?0:(aiming?.46:.53),back=scope?0:(aiming?1.06:inside?1.62:2.48);
      camera.position.x-=Math.cos(pose.yaw)*side+Math.sin(pose.yaw)*back;
      camera.position.z+=Math.sin(pose.yaw)*side-Math.cos(pose.yaw)*back;
      camera.position.y+=Math.tan(clamp(pitch,-.75,.75))*back+(scope?0:.09);
      if(inside)rooms.clampCamera?.(camera.position,pos);
      else keepChaseClear(camera.position,pos,floor,wall,.18,.2);
      if(!scope)clearVehicle(camera.position);
      target.copy(camera.position);
      target.x+=Math.sin(pose.yaw)*12;
      target.z+=Math.cos(pose.yaw)*12;
      target.y-=Math.tan(clamp(pitch,-.75,.75))*12;
      camera.lookAt(target);
      current.root.visible=!scope&&Math.hypot(camera.position.x-pos.x,camera.position.z-pos.z)>.44;
      return;
    }
    target.copy(pos);target.y+=seated?.93:1.29+liftY*.67-.74*swim;
    if(!seated&&globalThis.document?.pointerLockElement){
      const shift=inside?.31:.51;
      target.x-=Math.cos(pose.yaw)*shift;target.z+=Math.sin(pose.yaw)*shift;
    }
    const distance=inside?1.8:3.55;
    camera.position.copy(target);
    camera.position.z-=distance;
    camera.position.y+=inside?.35:.76;
    orbitCamera(camera.position,target,pose.yaw,clamp(pitch,-.42,1.04));
    if(inside)rooms.clampCamera?.(camera.position,pos);
    else keepChaseClear(camera.position,target,floor,wall,.21,.23);
    clearVehicle(camera.position);
    camera.lookAt(target);
    current.root.visible=camera.position.distanceToSquared(target)>.32&&
      (!passage||(passage.entering?passage.time<.74:passage.time>.23));
  }
  return {
    punch(){reachTime=.56;},
    get active(){return !!current;},get loading(){return loading;},pose,position:pos,step,cameraView,leave,
    get notice(){return hint||current.name+' · E interact · I switch · Enter drive · R return';},
    get inside(){return inside;},
    get busy(){return !!passage||!!seated||rooms.carrying||!!rooms.inLift||rooms.riding;},
    bind(next,gates){clearDoor();vehicle=next;car=next.state;doors=gates??[];},
    get actor(){return current;},get inLift(){return rooms.inLift;},
    get space(){return rooms.space;},selectFloor:rooms.selectFloor,floorKey:code=>rooms.floorKey(code),wallHit:ray=>rooms.wallHit(ray),paneHit:rooms.paneHit,shatter:rooms.shatter,
    warmSeat,enter:()=>select(current?1-index:index),
    interact(){
      if(passage?.entering)return;
      const note=rooms.interact(pos,pose.yaw);
      if(note){reachTime=.56;message(note);}
    },
    grab(){
      if(passage||!current.hand)return;
      const point=rooms.grab(pos);
      if(!point){message('Stand beside a small item on a counter or side table');return;}
      facing=Math.atan2(point.x-pos.x,point.z-pos.z);reachTime=.56;
    },
    dispose(){
      disposed=true;leave(true);rooms.dispose();
      for(const model of cache.values())retire(model);
      cache.clear();
    }
  };
}
