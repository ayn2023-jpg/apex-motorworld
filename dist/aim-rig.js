import * as T from './vendor/three.module.js';

import {gripAt} from './rim-grip.js';
import {fittings} from './range-gear.js';
const v=()=>new T.Vector3(),q=()=>new T.Quaternion();
const base=v(),pivot=v(),end=v(),along=v(),bend=v(),goal=v(),upper=v(),fore=v(),target=v(),world=q(),parent=q(),rotation=q();
function direct(joint,child,towards){
  joint.getWorldPosition(pivot);
  child.getWorldPosition(end);
  rotation.setFromUnitVectors(end.sub(pivot).normalize(),towards.sub(pivot).normalize());
  joint.getWorldQuaternion(world);joint.parent.getWorldQuaternion(parent);
  joint.quaternion.copy(parent.invert().multiply(rotation).multiply(world));
}
// Two-bone solve in world space. Preserve the source limb lengths, including
// the centimetre skeleton. Fold the elbow below and outside the forearm.
export function holdDoor(actor,door,amount){
  if(!door?.handle||!door.hinge.parent||!actor?.arms||amount<.001)return;
  const hand=door.side>0?0:1,arm=actor.arms[hand];
  door.hinge.localToWorld(goal.copy(door.handle));
  arm[2].getWorldPosition(target);
  target.lerp(goal,Math.min(1,amount));
  reach(arm,target,hand?1:-1,actor.root.rotation.y);
}
function reach([arm,elbow,wrist],point,side,yaw){
  arm.getWorldPosition(base);elbow.getWorldPosition(pivot);wrist.getWorldPosition(end);
  const a=pivot.distanceTo(base),b=pivot.distanceTo(end);
  along.subVectors(point,base);
  const d=T.MathUtils.clamp(along.length(),Math.abs(a-b)+.001,a+b-.001);
  along.normalize();
  const h=(a*a-b*b+d*d)/(2*d);
  bend.set(side*.62,-1,-.46).applyAxisAngle(up,yaw);
  bend.addScaledVector(along,-bend.dot(along)).normalize();
  upper.copy(base).addScaledVector(along,h).addScaledVector(bend,Math.sqrt(Math.max(0,a*a-h*h)));
  fore.copy(base).addScaledVector(along,d);
  direct(arm,elbow,upper);direct(elbow,wrist,fore);
}
const up=new T.Vector3(0,1,0),axis=new T.Vector3(1,0,0),orient=q(),delta=q();
// Split the terminal wrist weights across four knuckle joints. Both source
// models have a single rigid palm. The original bind pose stays unchanged.
function knuckles(actor,wrist,side){
  const scale=wrist.getWorldScale(v()).length()/Math.sqrt(3);
  const finger=new T.Bone(),dir=wrist.userData.palm,sample=v(),old=new Set();
  finger.name='Grip'+side;finger.position.copy(dir).multiplyScalar(.093/scale);
  const lateral=v().crossVectors(dir,up).normalize();
  const fingers=Array.from({length:4},(_,digit)=>{
    const bone=new T.Bone();
    bone.name=finger.name+'Digit'+digit;
    bone.position.copy(finger.position).addScaledVector(lateral,(digit-1.5)*.017/scale);
    wrist.add(bone);
    return bone;
  });
  const tips=fingers.map(bone=>{
    const tip=new T.Bone();
    tip.name=bone.name+'Tip';tip.position.copy(dir).multiplyScalar(.032/scale);
    bone.add(tip);return tip;
  });
  wrist.userData.grip=fingers;
  actor.root.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return;
    const sk=mesh.skeleton,i=sk.bones.indexOf(wrist),extra=sk.bones.length;
    if(i<0||extra>248)return;
    const {position,skinWeight:w,skinIndex:ix}=mesh.geometry.attributes;
    const inv=sk.boneInverses[i].clone().multiply(mesh.bindMatrix);
    let used=false;
    for(let j=0;j<position.count;j++){
      for(let k=0;k<4;k++){
        if(ix.getComponent(j,k)!==i||w.getComponent(j,k)<.51)continue;
        sample.fromBufferAttribute(position,j).applyMatrix4(inv);
        const length=sample.dot(dir)*scale;
        const digit=T.MathUtils.clamp(Math.round(1.5+sample.dot(lateral)*scale/.017),0,3);
        const distal=length>.124,index=extra+digit+(distal?4:0);
        if(length<.078)break;
        const mix=distal?T.MathUtils.smoothstep(length,.124,.148):T.MathUtils.smoothstep(length,.078,.108);
        const empty=[0,1,2,3].find(slot=>w.getComponent(j,slot)===0);
        if(mix>=1||empty==null){
          if(mix>.5||distal)ix.setComponent(j,k,distal&&mix<=.5?index-4:index);
        }else{
          const weight=w.getComponent(j,k);
          if(distal)ix.setComponent(j,k,index-4);
          ix.setComponent(j,empty,index);w.setComponent(j,empty,weight*mix);w.setComponent(j,k,weight*(1-mix));
        }
        used=true;break;
      }
    }
    if(!used)return;
    const binds=fingers.map(({position:p})=>
      new T.Matrix4().makeTranslation(-p.x,-p.y,-p.z).multiply(sk.boneInverses[i]));
    tips.forEach((tip,k)=>binds.push(new T.Matrix4().makeTranslation(-tip.position.x,-tip.position.y,-tip.position.z).multiply(binds[k])));
    mesh.skeleton=new T.Skeleton([...sk.bones,...fingers,...tips],[...sk.boneInverses,...binds]);
    ix.needsUpdate=w.needsUpdate=true;old.add(sk);
  });
  for(const sk of old)sk.dispose();
}
// Calibrate the palm axis once from vertices painted to the wrist, even on
// imports that have no finger bones. Keep the grip centred as the elbow bends.
const grip={},handDirection=v(),shoulder=v(),elbowTip=v(),wristTip=v(),seatForward=v();
const contacts=[0,1].map(()=>({goal:v(),hand:v()}));
function palm(actor,side,direction,index,kick,contact=1,axis=null,angle=0){
  const wrist=actor.arms[side][2];
  if(!wrist.userData.palm){
    const axis=v(),sample=v();
    actor.root.traverse(mesh=>{
      if(!mesh.isSkinnedMesh)return;
      const i=mesh.skeleton.bones.indexOf(wrist);
      if(i<0)return;
      const {position,skinIndex,skinWeight}=mesh.geometry.attributes;
      const inv=mesh.skeleton.boneInverses[i].clone().multiply(mesh.bindMatrix);
      for(let j=0;j<position.count;j+=7){
        for(let k=0;k<4;k++)if(skinIndex.getComponent(j,k)===i&&skinWeight.getComponent(j,k)>.65){
          axis.add(sample.fromBufferAttribute(position,j).applyMatrix4(inv));break;
        }
      }
    });
    wrist.userData.palm=axis.normalize();
    knuckles(actor,wrist,side);
  }
  wrist.getWorldQuaternion(world);
  along.copy(wrist.userData.palm).applyQuaternion(world);
  rotation.setFromUnitVectors(along,direction.normalize().applyQuaternion(orient));
  wrist.parent.getWorldQuaternion(parent);
  wrist.quaternion.copy(parent.invert().multiply(rotation).multiply(world));
  if(index===0){
    const twist=actor.name==='Mason'?2.02:.32;
    wrist.quaternion.multiply(delta.setFromAxisAngle(wrist.userData.palm,side?twist:-twist));
  }
  wrist.getWorldQuaternion(world);
  bend.set(side?-1:1,.05,-.46);
  if(axis)bend.applyAxisAngle(axis,angle);
  bend.applyQuaternion(orient).applyQuaternion(world.invert());
  bend.crossVectors(wrist.userData.palm,bend).normalize();
  // The outer hand wraps around a roughly 35 mm rim. Keep the trigger
  // finger independent and limit the distal joint on the thicker glove.
  const steering=index===0;
  const curl=steering?[1.55,1.72,1.8,1.85]:side?[1.39,1.62,1.80,1.94]:[.82,1.58,1.73,1.89];
  const amount=(actor.name==='Mason'?.89:.96)*(side?[1,.89,.86,.79,.86,.89]:[1,.94,.89,.86,.91,.84])[index];
  wrist.userData.grip.forEach((finger,digit)=>{
    const angle=curl[digit]*amount*contact+(side===0&&digit===0?.24*kick:0);
    finger.quaternion.setFromAxisAngle(bend,angle*.76);
    finger.children[0].quaternion.setFromAxisAngle(bend,angle*(steering?.37:.46));
  });
}
// Reach the wheel in car space. Limit wrist rotation and feed the rim
// through the hands on larger turns, preserving both arm lengths.
// Reuse the original skin and animation. The driver's head would otherwise
// obscure the lens. Keep just the arm triangles in the first-person pass.
export function cockpitArms(actor,enabled,seated=false){
  if((enabled||seated)&&!actor.cockpitParts){
    actor.cockpitParts=[];
    actor.root.traverse(mesh=>{
      if(!mesh.isSkinnedMesh)return;
      const full=mesh.geometry,{skinWeight:w,skinIndex:ix}=full.attributes;
      const armBones=new Set();
      for(const arm of actor.arms||[])arm[0].traverse(b=>armBones.add(b));
      const mask=mesh.skeleton.bones.map(b=>armBones.has(b));
      // Footwells are opaque. Exclude leg triangles below the lap in
      // exterior views only, without changing the walking rig or its skin.
      const legs=mesh.skeleton.bones.map(b=>/leg|foot|toe|shin|thigh/i.test(b.name));
      const use=new Uint8Array(ix.count),hidden=new Uint8Array(ix.count);
      const hip=mesh.skeleton.bones.findIndex(b=>b.name==='Hips');
      if(hip>=0){
        const inv=mesh.skeleton.boneInverses[hip].clone().multiply(mesh.bindMatrix);
        const sample=v();
        for(let j=0;j<ix.count;j++){
          sample.fromBufferAttribute(full.attributes.position,j).applyMatrix4(inv);
          if(sample.y<-.065)hidden[j]=1;
        }
      }
      for(let j=0;j<use.length;j++)for(let k=0;k<4;k++){
        if(legs[ix.getComponent(j,k)]&&w.getComponent(j,k)>.22)hidden[j]=1;
        if(mask[ix.getComponent(j,k)]&&w.getComponent(j,k)>.36){use[j]=1;break;}
      }
      const indices=[],upper=[],idx=full.index?.array;
      for(let i=0;i<(idx?.length??ix.count);i+=3){
        const a=idx?.[i]??i,b=idx?.[i+1]??i+1,c=idx?.[i+2]??i+2;
        if(use[a]&&use[b]&&use[c])indices.push(a,b,c);
        if(!hidden[a]&&!hidden[b]&&!hidden[c])upper.push(a,b,c);
      }
      const arms=new T.BufferGeometry();
      for(const [key,attr] of Object.entries(full.attributes))arms.setAttribute(key,attr);
      const torso=new T.BufferGeometry();
      for(const [key,attr] of Object.entries(full.attributes))torso.setAttribute(key,attr);
      arms.setIndex(indices);torso.setIndex(upper);actor.cockpitParts.push({mesh,arms,torso,full});
    });
  }
  for(const part of actor.cockpitParts||[])part.mesh.geometry=enabled?part.arms:seated?part.torso:part.full;
}
export function drivePose(actor,visual,dt,time,style,seat=1){
  const {body,driver,wheelCenter}=visual;
  const root=actor.root;
  cockpitArms(actor,false,true);
  actor.animate(dt,0,true,{driving:true});
  const head=actor.head??=root.getObjectByName('Head');
  root.position.set(0,0,0);root.quaternion.identity();
  target.set(0,.98,0);
  head?.getWorldPosition(target);
  root.position.set(driver.x*seat,Math.min((visual.size?.height??10)-.224,driver.y+(visual.car?.id==='range'?.085:visual.car?.id==='bentley-mulliner'?-.148:-.069))-target.y,driver.z+.054+Math.max(0,Math.min(.075,(wheelCenter?.z??0)-driver.z-.58))-target.z);
  body.localToWorld(root.position);body.getWorldQuaternion(root.quaternion);
  const angle=visual.steeringAngle||0;
  head?.rotateY((visual.reverseLook||0)*1.01-.19*Math.tanh(angle)+.065*Math.sin(time*.84+style));
  if(!actor.arms||!wheelCenter||seat<0)return;
  const yaw=Math.atan2(body.matrixWorld.elements[8],body.matrixWorld.elements[10]);
  orient.copy(root.quaternion);
  seatForward.set(0,0,1).applyQuaternion(orient);
  let lean=0;
  for(let i=0;i<2;i++){
    const side=i?1:-1;
    const {rest:relax,a,lift,curl}=gripAt(grip,angle,i,style,time,visual.handsFree,
      visual.car?.id==='c44'||visual.car?.id==='lotus-77');
    // Place the first knuckles outside the leather, then solve back to
    // the wrist along the palm. Both offsets rotate with the tilted column.
    const axis=visual.steeringAxis;
    const radial=goal.set(side,0,0).applyAxisAngle(axis,a);
    const hand=handDirection.copy(axis).addScaledVector(radial,.26).normalize();
    goal.multiplyScalar((visual.wheelRadius||.15)+.022).add(wheelCenter)
      .addScaledVector(hand,actor.name==='Mason'?-.082:-.092)
      .addScaledVector(axis,-.031*lift-.055*relax);
    goal.y-=.105*relax;
    const c=contacts[i],bones=actor.arms[i];
    // Limit hand speed in wheel space, independent of world motion and frame rate.
    const last=(actor.rimPose??=[])[i]??=new T.Vector3();
    if(last.lengthSq()&&last.distanceToSquared(goal)<.65){
      goal.sub(last).clampLength(0,Math.min(.06,dt)*2.05).add(last);
    }
    last.copy(goal);body.localToWorld(goal);
    c.goal.copy(goal);c.hand.copy(hand);c.a=a;c.curl=curl;
    // Intersect each measured arm's reach sphere with the seat rail.
    // Move the shoulders together before solving either elbow.
    bones[0].getWorldPosition(shoulder);bones[1].getWorldPosition(elbowTip);bones[2].getWorldPosition(wristTip);
    const length=shoulder.distanceTo(elbowTip)+elbowTip.distanceTo(wristTip)-.012;
    const delta=goal.sub(shoulder),z=delta.dot(seatForward);
    lean=Math.max(lean,z-Math.sqrt(Math.max(0,length*length-delta.lengthSq()+z*z)));
  }
  const previous=actor.seatVisual===body.uuid?actor.seatLean:0;
  actor.seatVisual=body.uuid;
  actor.seatLean=Math.min(.155,Math.max(lean,previous*Math.exp(-dt*4)));
  root.position.addScaledVector(seatForward,actor.seatLean);
  for(let i=0;i<2;i++){
    const {goal,hand,curl,a}=contacts[i];
    reach(actor.arms[i],goal,i?1:-1,yaw);
    palm(actor,i,hand,0,0,curl,visual.steeringAxis,a);
  }
}
export function poseGear(actor,model,index,aim,pitch,kick){
  if(!actor?.arms||!model)return;
  const {root,arms}=actor,yaw=root.rotation.y;
  const angle=T.MathUtils.clamp(pitch,-.68,.65)+.24*(1-aim)-kick*.087;
  orient.setFromAxisAngle(up,yaw).multiply(delta.setFromAxisAngle(axis,angle));
  const heavy=index===5,pistol=index===1;
  goal.set(-.142,heavy?1.12:1.22+.128*aim,0).applyAxisAngle(up,yaw).add(root.position);
  goal.add(target.set(0,0,(pistol?.398:heavy?.26:.19)-kick*.042).applyQuaternion(orient));
  reach(arms[0],goal,-1,yaw);
  palm(actor,0,target.set(.35,-.25,.94),index,kick);
  arms[0][2].getWorldPosition(model.position);
  model.position.add(target.set(actor.name==='Mason'?.029:.038,heavy?.016:-.012,.069).applyQuaternion(orient));
  model.quaternion.copy(orient).multiply(delta.setFromAxisAngle(up,Math.PI));
  const glove=actor.name==='Mason';
  const offset=[0,-.065,.029,.004,.021,-.062][index];
  goal.copy(model.position).add(target.set(glove?.065:.050,heavy?.124:pistol?-.056:glove?-.037:-.023,
    fittings[index][5]+offset-(glove?.023:0)).applyQuaternion(orient));
  reach(arms[1],goal,1,yaw);
  palm(actor,1,target.set(-.77,heavy?.36:.58,.52),index,kick);
  if(model.userData.rotor)model.userData.rotor.rotation.z+=kick*.73;
}
