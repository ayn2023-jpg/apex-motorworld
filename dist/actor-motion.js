import * as THREE from './vendor/three.module.js';

const {sin,cos,PI}=Math, {clamp,smoothstep,damp,lerp}=THREE.MathUtils;
const up=new THREE.Vector3(1,0,0);
const forward=new THREE.Vector3(0,0,1);

// All six skins bind in the same coordinate frame. Correct for each segment's
// measured direction before applying the gait, including the arms-down suit.
function segment(parent,child,sign){
  const p=child.position;
  const relax=new THREE.Quaternion().setFromAxisAngle(forward,
    sign*(Math.atan2(-p.y,Math.abs(p.x))-PI/2));
  const world=new THREE.Quaternion(), inverse=new THREE.Quaternion();
  return (pitch,out,parentRotation)=>{
    world.setFromAxisAngle(up,pitch).multiply(inverse.setFromAxisAngle(forward,sign*out)).multiply(relax);
    parent.quaternion.copy(world);
    if(parentRotation)parent.quaternion.premultiply(inverse.copy(parentRotation).invert());
    return world;
  };
}

export function prepareActor(driver,rig){
  const root=new THREE.Group(), b={};
  root.name='Driver · '+driver.name;
  root.add(rig);rig.scale.setScalar(driver.file==='trevor'?1:driver.height);
  rig.traverse(node=>{
    node.layers.enable(6);
    if(node.isBone)b[node.name]=node;
    if(!node.isMesh)return;
    node.castShadow=node.receiveShadow=true;
    node.frustumCulled=false;
    if(node.material.name==='Body')node.material.roughness=.62;
  });
  if(!b.Hips||!b.Lids||!b.HandR)throw Error('Incomplete actor skeleton');
  const sides=['L','R'].map((key,i)=>{
    const sign=i?-1:1, arm=b['Arm'+key], elbow=b['Elbow'+key], hand=b['Hand'+key];
    return {sign,arm:segment(arm,elbow,sign),elbow:segment(elbow,hand,sign),hand,
      thigh:b['UpperLeg'+key],shin:b['LowerLeg'+key],foot:b['Foot'+key]};
  });
  const armPose=['ArmL','ArmR','ElbowL','ElbowR','HandL','HandR'].map(name=>[b[name],b[name].quaternion.clone()]);
  let first=true;
  const hipY=b.Hips.position.y, seed=driver.height*17.6;
  const spread=driver.spread??.18;
  let time=0,phase=0,pace=0,sit=0,reach=0,grip=0,nextBlink=1.2+seed%2.4;
  function animate(dt,speed,seated,action={}){
    time+=dt;
    pace=damp(pace,speed,14,dt);
    sit=action.driving?1:damp(sit,Number(seated),13,dt);
    reach=damp(reach,action.reach||0,19,dt);
    grip=damp(grip,action.carry?1:0,14,dt);
    const run=smoothstep(pace,1.7,4.7), moving=smoothstep(pace,.01,1.4)*(1-sit);
    const breath=sin(time*1.87+seed)+.24*sin(time*3.1);
    const wind=sin(time*2.24+seed)+.42*sin(time*4.57+seed)+.3*cos(time*.63);
    const boarding=action.board||0;
    phase=(phase+dt*PI*2*speed/(driver.height*lerp(.99,1.83,run)))%(2*PI);
    const swing=sin(phase)*moving, lift=cos(phase*2)*moving;
    const crouch=Math.max(sit,boarding);
    const scale=driver.height/rig.scale.y;
    b.Hips.position.y=hipY+(.003*breath+.008*lift+.006*run*lift)*(1-crouch)*scale
      -crouch*(hipY-.28*scale)-(reach*.012+.018*moving)*scale;
    b.Hips.position.x=.012*swing;
    b.Hips.rotation.set(0,-.09*swing,.033*swing);
    b.Spine.rotation.set(.035+.16*run+.22*reach+.21*boarding,.14*swing,-.022*swing);
    b.Chest.rotation.set(-.012*breath,.07*swing-.16*reach,0);
    b.Neck.rotation.set(-.05-.08*run,.082*sin(time*.88+seed)*(1-moving),0);
    b.Head.rotation.set(.012*breath-.018*lift,-.09*swing+.04*sin(time*1.34),.013*sin(time*1.55));
    if(time>nextBlink+.19)nextBlink=time+2.4+1.45*(1+sin(seed+time*2.32));
    const blink=clamp((time-nextBlink)/.18,0,1);
    b.Lids.scale.y=1-.94*sin(blink*PI)**2;
    const flex=driver.hair??1;
    b.HairMotion.rotation.set(flex*(wind*.026+.094*moving+.032*lift),.026*wind*flex,flex*(.033*wind-.04*swing));
    b.Hem.rotation.set(.06*wind+.23*moving,.12*swing,.04*wind);
    for(const s of sides){
      const cycle=sin(phase)*s.sign, recovery=Math.max(0,cos(phase)*s.sign);
      const bend=(.09+(.67+.58*run)*recovery**2)*moving;
      const thigh=-cycle*(.36+.19*run)*moving-bend*.51;
      s.thigh.rotation.set(lerp(thigh,action.driving?-1.81:-1.48,crouch),0,0);
      s.shin.rotation.set(lerp(bend,action.driving?.86:1.45,crouch),0,0);
      s.foot.rotation.set(lerp(-thigh-bend+recovery*.35*moving,action.driving?.66:0,crouch),0,0);
      const use=s.sign<0?reach:0, hold=s.sign<0?grip:0;
      const swingArm=cycle*moving*(.34+.34*run);
      const pitch=lerp(swingArm+.06-.25*crouch,-1.05,use);
      const upper=s.arm(pitch,spread+.025*breath+.08*run);
      s.elbow(lerp(pitch-.23-.8*run-.6*crouch,-1.52,Math.max(hold,use)),spread*.26,upper);
      s.hand.rotation.set(.065*sin(phase+.5)*moving+.12*hold,0,0);
      const drape=b[s.sign>0?'DrapeL':'DrapeR'];
      if(drape)drape.quaternion.copy(upper).invert().multiply(temp.setFromAxisAngle(up,.11*wind+moving*.28));
    }
    // The filtered base pose must never inherit a previous frame's IK,
    // weapon or jump offsets. Interpolate over the short quaternion arc.
    for(const [bone,last] of armPose){
      if(first)last.copy(bone.quaternion);
      else last.slerp(bone.quaternion,1-Math.exp(-26*dt)).normalize();
      bone.quaternion.copy(last);
    }
    first=false;
  }
  const temp=new THREE.Quaternion();
  animate(0,0,false);
  return {root,animate,feet:sides.map(s=>({...s,side:s.sign,offset:0})),name:driver.name,arms:[[b.ArmR,b.ElbowR,b.HandR],[b.ArmL,b.ElbowL,b.HandL]],hand:b.HandR,dispose(){
    const skins=new Set();
    rig.traverse(o=>{if(o.skeleton)skins.add(o.skeleton);});
    for(const skin of skins)skin.dispose();
  }};
}
