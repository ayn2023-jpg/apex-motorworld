import * as T from './vendor/three.module.js';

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
// Split the terminal wrist weights across one knuckle joint. Both source
// models have a single rigid palm. The original bind pose stays unchanged.
function knuckles(actor,wrist,side){
  const scale=wrist.getWorldScale(v()).length()/Math.sqrt(3);
  const finger=new T.Bone(),dir=wrist.userData.palm,sample=v(),old=new Set();
  finger.name='Grip'+side;finger.position.copy(dir).multiplyScalar(.093/scale);
  wrist.add(finger);wrist.userData.grip=finger;
  actor.root.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return;
    const sk=mesh.skeleton,i=sk.bones.indexOf(wrist),extra=sk.bones.length;
    if(i<0||extra>254)return;
    const {position,skinWeight:w,skinIndex:ix}=mesh.geometry.attributes;
    const inv=sk.boneInverses[i].clone().multiply(mesh.bindMatrix);
    let used=false;
    for(let j=0;j<position.count;j++){
      for(let k=0;k<4;k++){
        if(ix.getComponent(j,k)!==i||w.getComponent(j,k)<.51)continue;
        const length=sample.fromBufferAttribute(position,j).applyMatrix4(inv).dot(dir)*scale;
        if(length<.078)break;
        const mix=T.MathUtils.smoothstep(length,.078,.117);
        const empty=[0,1,2,3].find(slot=>w.getComponent(j,slot)===0);
        if(mix>=1||empty==null){
          if(mix>.5)ix.setComponent(j,k,extra);
        }else{
          const weight=w.getComponent(j,k);
          ix.setComponent(j,empty,extra);w.setComponent(j,empty,weight*mix);w.setComponent(j,k,weight*(1-mix));
        }
        used=true;break;
      }
    }
    if(!used)return;
    const p=finger.position;
    const bind=new T.Matrix4().makeTranslation(-p.x,-p.y,-p.z).multiply(sk.boneInverses[i]);
    mesh.skeleton=new T.Skeleton([...sk.bones,finger],[...sk.boneInverses,bind]);
    ix.needsUpdate=w.needsUpdate=true;old.add(sk);
  });
  for(const sk of old)sk.dispose();
}
// Calibrate the palm axis once from vertices painted to the wrist, even on
// imports that have no finger bones. Keep the grip centred as the elbow bends.
function palm(actor,side,direction){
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
  wrist.getWorldQuaternion(world);
  bend.set(side?-1:1,.12,-.26).applyQuaternion(orient).applyQuaternion(world.invert());
  bend.crossVectors(wrist.userData.palm,bend).normalize();
  wrist.userData.grip.quaternion.setFromAxisAngle(bend,1.37);
}
export function poseGear(actor,model,index,aim,pitch,kick){
  if(!actor?.arms||!model)return;
  const {root,arms}=actor,yaw=root.rotation.y;
  const angle=T.MathUtils.clamp(pitch,-.68,.65)+.24*(1-aim)-kick*.087;
  orient.setFromAxisAngle(up,yaw).multiply(delta.setFromAxisAngle(axis,angle));
  const heavy=index===5;
  goal.set(-.135,heavy?1.14:1.29+.13*aim,0).applyAxisAngle(up,yaw).add(root.position);
  goal.add(target.set(0,0,(index===1?.44:.32)-kick*.042).applyQuaternion(orient));
  reach(arms[0],goal,-1,yaw);
  palm(actor,0,target.set(.21,-.39,.91));
  arms[0][2].getWorldPosition(model.position);
  model.position.add(target.set(.027,-.035,.087).applyQuaternion(orient));
  model.quaternion.copy(orient).multiply(delta.setFromAxisAngle(up,Math.PI));
  goal.copy(model.position).add(target.set(.06,heavy?.13:-.027,index===1?-.027:.124).applyQuaternion(orient));
  reach(arms[1],goal,1,yaw);
  palm(actor,1,target.set(-.56,.38,.81));
  if(model.userData.rotor)model.userData.rotor.rotation.z+=kick*.73;
}
