import * as T from './vendor/three.module.js';
const up=new T.Vector3(0,1,0),right=new T.Vector3(1,0,0);
const axis=new T.Vector3(),q=new T.Quaternion(),parent=new T.Quaternion();
function flex(b,dir,angle){
  if(!b)return;
  b.parent.getWorldQuaternion(parent);
  b.quaternion.premultiply(q.setFromAxisAngle(axis.copy(dir).applyQuaternion(parent.invert()),angle));
}
export function jumpBody(){
  let prep=0,time=0,air=0,launch=0,land=0,held=false,lead=1,buffer=0;
  return {
    reset(){prep=time=air=land=launch=0;held=false;buffer=0;},
    step(actor,dt,press,speed,disabled){
      if(disabled)this.reset();
      else{
        buffer=press&&!held?.14:Math.max(0,buffer-dt);
        if(buffer&&!prep&&!launch&&!land){prep=.11;lead*=-1;buffer=0;}
      }
      held=press;
      let crouch=0;
      if(prep){
        prep=Math.max(0,prep-dt);
        crouch=Math.sin(Math.PI*(1-prep/.11));
        if(!prep){launch=3.46+Math.min(speed,5)*.092;time=0;}
      }else if(launch){
        time+=dt;
        air=Math.max(0,time*(launch-4.905*time));
        if(!air){land=Math.max(0,.26-(time-launch/4.905));launch=0;}
      }else if(land){
        land=Math.max(0,land-dt);crouch=Math.sin(Math.PI*Math.pow(land/.26,1.65));
      }
      const offset=air-(land?.153:.103)*crouch;
      if(!offset)return 0;
      actor.root.position.y+=offset;
      const tuck=T.MathUtils.smoothstep(air,0,.64);
      const forward=right.clone().applyQuaternion(actor.root.quaternion);
      for(const s of ['Left','Right']){
        const suffix=s[0],get=k=>actor.root.getObjectByName(k);
        flex(get(s+'UpLeg')||get('UpperLeg'+suffix),forward,-.38*crouch-tuck*(.39+(suffix==='R'?lead:-lead)*.19));
        flex(get(s+'Leg')||get('LowerLeg'+suffix),forward,.78*crouch+tuck*(.79+(suffix==='R'?-lead:lead)*.21));
        flex(get(s+'Foot')||get('Foot'+suffix),forward,-.47*crouch+.12*tuck);
        flex(get(s+'Arm')||get('Arm'+suffix),forward,(suffix==='L'?-1:1)*.42*tuck*lead);
      }
      return offset;
    }
  };
}

// Fixed-step Verlet particles at joint centres. Preserve bone lengths and
// shoulder/hip width while allowing individual limbs to hit the ground.
export function fallBody(actor,direction,ground,solid=null,glass=null){
  actor.grounded=false;
  const root=actor.root,nodes=[],edges=[],index=new Map();
  const twist=(Math.random()-.5)*.045,drive=.78+.42*Math.random(),phase=Math.random()*Math.PI*2;
  root.updateMatrixWorld(true);
  for(const name of ['Hips','Spine','Back','Chest','Neck','Head','ShoulderL','ShoulderR','ArmL','ElbowL','HandL','ArmR','ElbowR','HandR','UpperLegL','LowerLegL','FootL','UpperLegR','LowerLegR','FootR']){
    const aliases={
      ArmL:'LeftArm',ElbowL:'LeftForeArm',HandL:'LeftHand',
      ArmR:'RightArm',ElbowR:'RightForeArm',HandR:'RightHand',
      UpperLegL:'LeftUpLeg',LowerLegL:'LeftLeg',FootL:'LeftFoot',
      UpperLegR:'RightUpLeg',LowerLegR:'RightLeg',FootR:'RightFoot'
    };
    const bone=root.getObjectByName(name)||root.getObjectByName(aliases[name]||name);
    if(!bone)continue;
    const p=bone.getWorldPosition(new T.Vector3()),prev=p.clone().addScaledVector(direction,solid?-(.84+.14*Math.min(1.6,p.y-root.position.y))/90:-drive*(.008+.019*(p.y-root.position.y)));
    prev.x+=.003*Math.sin(phase+nodes.length*2.3)+twist*(p.z-root.position.z);
    prev.z-=twist*(p.x-root.position.x);if(!solid)prev.y-=.008*drive;
    const n={p,prev,bone,pose:bone.quaternion.clone(),r:name==='Hips'||name==='Chest'?.17:name==='Head'?.135:.064};
    index.set(name,n);nodes.push(n);
    let ancestor=bone.parent;
    while(ancestor&&ancestor!==root&&!nodes.some(n=>n.bone===ancestor))ancestor=ancestor.parent;
    const parent=nodes.find(node=>node.bone===ancestor);
    if(parent)edges.push([parent,n,parent.p.distanceTo(p),true]);
  }
  for(const [a,b] of [['ArmL','ArmR'],['UpperLegL','UpperLegR'],['Hips','Chest'],['Chest','Head'],['ArmL','UpperLegR'],['ArmR','UpperLegL']]){
    const x=index.get(a),y=index.get(b);if(x&&y)edges.push([x,y,x.p.distanceTo(y.p),false]);
  }
  for(const side of ['L','R']){
    for(const [base,mid,end] of [['UpperLeg','LowerLeg','Foot'],['Arm','Elbow','Hand']]){
      const a=index.get(base+side),b=index.get(mid+side),c=index.get(end+side);
      if(a&&b&&c)edges.push([a,c,(a.p.distanceTo(b.p)+b.p.distanceTo(c.p))*.39,false,true]);
    }
  }
  const delta=new T.Vector3(),temp=new T.Vector3(),w=new T.Vector3(),rotation=new T.Quaternion();
  const blendTime=T.MathUtils.clamp(.21-direction.length()*.01,.063,.18);
  let remainder=0,elapsed=0;
  return dt=>{
    if(elapsed>3.4)return;
    elapsed+=dt;remainder+=Math.min(dt,.18);
    while(remainder>=1/90){
      remainder-=1/90;
      for(const a of nodes){
        delta.subVectors(a.p,a.prev).multiplyScalar(solid?.994:.985);a.prev.copy(a.p);a.p.add(delta);a.p.y-=9.81/8100;
      }
      for(let i=0;i<6;i++){
        for(const [a,b,len,,limit] of edges){
          if(limit&&a.p.distanceToSquared(b.p)>=len*len)continue;
          delta.subVectors(b.p,a.p);delta.multiplyScalar(.5*(1-len/Math.max(.0001,delta.length())));
          a.p.add(delta);b.p.sub(delta);
        }
        for(const a of nodes){
          // Resolve the last projection against the same walls and street
          // obstacles as traffic. Keep the tangential component on glancing hits.
          if(i===5&&glass&&a.r>=.13&&a.p.distanceToSquared(a.prev)>.0016)glass(a.prev,a.p,a.r);
          if(i===5&&solid&&solid(a.p.x,a.p.z,a.p.y)){
            const p=a.p,old=a.prev,dx=p.x-old.x,dz=p.z-old.z;
            const blockX=solid(p.x,old.z,p.y),blockZ=solid(old.x,p.z,p.y);
            if(blockX||!blockZ){p.x=old.x;old.x+=dx*.15;}
            if(blockZ||!blockX){p.z=old.z;old.z+=dz*.15;}
          }
          const y=ground(a.p.x,a.p.z)+a.r;
          if(a.p.y<y){
            const impact=Math.max(0,a.prev.y-a.p.y);
            a.p.y=y;
            a.prev.y=y+Math.min(.018,impact*.07);
            a.prev.x=T.MathUtils.lerp(a.prev.x,a.p.x,.38);
            a.prev.z=T.MathUtils.lerp(a.prev.z,a.p.z,.38);
          }
        }
      }
    }
    const hips=index.get('Hips');
    if(!hips)return;
    const floor=ground(hips.p.x,hips.p.z);
    actor.grounded=hips.p.y-floor<.36;
    if(solid)root.position.set(hips.p.x,floor,hips.p.z);
    hips.bone.position.copy(hips.bone.parent.worldToLocal(temp.copy(hips.p)));
    for(const [a,b,,drive] of edges){
      if(!drive||/Shoulder|UpperLeg|UpLeg|^(Left|Right)?Arm/.test(b.bone.name))continue;
      const bone=a.bone;
      bone.getWorldPosition(temp);b.bone.getWorldPosition(w);
      rotation.setFromUnitVectors(w.sub(temp).normalize(),delta.subVectors(b.p,a.p).normalize());
      bone.parent.getWorldQuaternion(parent);
      rotation.multiply(parent).premultiply(parent.invert());
      bone.quaternion.premultiply(rotation).normalize();
      if(solid&&elapsed<blendTime)bone.quaternion.slerp(a.pose,1-T.MathUtils.smoothstep(elapsed,0,blendTime));
    }
  };
}
