import * as T from './vendor/three.module.js';

// Use each imported skeleton's own rest directions and joint lengths.
export function cityWalker(rig){
  const root=new T.Group(),bones={};
  root.add(rig);
  rig.traverse(o=>{
    if(o.isBone)bones[o.name.replace(/^Bip\d+_?/,'').replace(/[ _]/g,'')]=o;
    if(o.isMesh){
      o.frustumCulled=false;o.castShadow=true;
      if(o.material.transparent){
        o.material.transparent=false;o.material.alphaTest=.38;o.material.side=T.DoubleSide;
      }
    }
  });
  const aliases={Pelvis:'Hips',Spine:'Spine',Spine1:'Back',Spine2:'Chest',Neck:'Neck',Head:'Head'};
  const sides=['R','L'];
  for(const s of sides)for(const [k,name] of Object.entries({Clavicle:'Shoulder',UpperArm:'Arm',Forearm:'Elbow',Hand:'Hand',Thigh:'UpperLeg',Calf:'LowerLeg',Foot:'Foot'}))aliases[s+k]=name+s;
  for(const [key,name] of Object.entries(aliases))if(bones[key])bones[key].name=name;
  const hip=bones.Pelvis;
  root.updateMatrixWorld(true);
  const base=hip.position.clone(),step=new T.Vector3(0,1,0);
  step.applyMatrix4(hip.parent.matrixWorld.clone().invert()).sub(hip.parent.worldToLocal(new T.Vector3()));
  const start=new T.Vector3(),q=new T.Quaternion(),inv=new T.Quaternion(),goal=new T.Vector3();
  function limb(a,b){
    const rest=a.getWorldQuaternion(new T.Quaternion());
    const dir=b.getWorldPosition(new T.Vector3()).sub(a.getWorldPosition(start)).normalize();
    return (x,angle)=>{
      goal.set(x,-Math.cos(angle),Math.sin(angle)).normalize();
      q.setFromUnitVectors(dir,goal).multiply(rest).premultiply(root.quaternion);
      a.parent.getWorldQuaternion(inv);
      a.quaternion.copy(inv.invert().multiply(q));
    };
  }
  const arms=sides.map(s=>[bones[s+'UpperArm'],bones[s+'Forearm'],bones[s+'Hand']]);
  const chain=sides.map((s,i)=>({
    side:i?1:-1,thigh:limb(bones[s+'Thigh'],bones[s+'Calf']),
    shin:limb(bones[s+'Calf'],bones[s+'Foot']),arm:limb(arms[i][0],arms[i][1]),
    elbow:limb(arms[i][1],arms[i][2]),foot:limb(bones[s+'Foot'],bones[s+'Toe0'])
  }));
  const height=hip.getWorldPosition(start).y;
  const look=bones.Head.quaternion.clone();
  let pace=0,t=0,phase=0,sit=0;
  function animate(dt,speed,seated,action={}){
    pace=T.MathUtils.damp(pace,speed,12,dt);t+=dt;
    sit=T.MathUtils.damp(sit,+!!seated,14,dt);
    const run=T.MathUtils.smoothstep(pace,1.75,4.2),weight=Math.min(1,pace)*(1-sit);
    phase+=dt*pace*Math.PI*2/(1.62+1.38*run);
    const bounce=.004*Math.sin(t*2)+weight*(.02+.019*run)*Math.cos(phase*2);
    hip.position.copy(base).addScaledVector(step,bounce+sit*(.54-height));
    bones.Head.quaternion.copy(look);bones.Head.rotateY(.055*Math.sin(t*1.44));
    for(const c of chain){
      const stride=Math.sin(phase)*weight*c.side;
      const knee=weight*(.08+(.63+.57*run)*Math.max(0,Math.cos(phase)*c.side)**2);
      const thigh=stride*(.44+.18*run)+.48*knee+sit*1.51;
      c.thigh(.038*c.side,thigh);c.shin(.022*c.side,thigh-knee-1.53*sit);
      c.foot(.065*c.side,1.04-knee*.33);
      const reach=c.side<0?action.reach||0:0;
      const swing=-stride*(.34+.3*run)+sit*.27;
      c.arm(c.side*.18,swing+reach);
      c.elbow(-c.side*.04,swing+.29+run*.86+sit*1.12+reach);
    }
  }
  animate(0,0,false);
  return {root,arms,animate,dispose(){rig.traverse(o=>o.skeleton?.dispose());}};
}
