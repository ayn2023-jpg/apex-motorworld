import * as T from './vendor/three.module.js';

// Use the imported cycles with a stationary pelvis in X/Z. The game supplies
// travel in metres. Retain the vertical motion and authored limb rotations.
export function soldier(rig,clips,driver){
  const root=new T.Group(),mixer=new T.AnimationMixer(rig),bones={};
  root.name='Driver · '+driver.name;root.add(rig);
  rig.traverse(o=>{
    o.layers.enable(6);
    if(o.isBone)bones[o.name]=o;
    if(o.isMesh){o.castShadow=o.receiveShadow=true;o.frustumCulled=false;}
  });
  const [walk,run]=['walk','run'].map(name=>{
    const c=T.AnimationClip.findByName(clips,name);
    const hips=c.tracks.find(t=>t.name==='Hips.position');
    for(let i=0;i<hips.values.length;i+=3)hips.values[i]=hips.values[i+2]=0;
    return mixer.clipAction(c).play();
  });
  const rest=Object.values(bones).map(b=>[b,b.position.clone(),b.quaternion.clone()]);
  const from=new T.Vector3(),to=new T.Vector3(),q=new T.Quaternion(),parent=new T.Quaternion();
  function point(b,child,x,y,z,strength){
    b.getWorldPosition(from);child.getWorldPosition(to);
    root.getWorldQuaternion(parent);
    from.copy(to.sub(from).normalize());
    q.setFromUnitVectors(from,to.set(x,y,z).normalize().applyQuaternion(parent));
    b.parent.getWorldQuaternion(parent);
    q.multiply(parent).premultiply(parent.invert()).multiply(b.quaternion);
    b.quaternion.slerp(q,strength);
  }
  let phase=0,time=0,pace=0,sit=0,grip=0;
  function animate(dt,speed,seated,action={}){
    const {damp,smoothstep}=T.MathUtils;
    time+=dt;pace=damp(pace,speed,14,dt);
    sit=damp(sit,Number(seated)||action.board||0,14,dt);
    grip=damp(grip,action.carry?1:action.reach||0,15,dt);
    const blend=smoothstep(pace,1.85,4.45),move=smoothstep(pace,.025,1.42)*(1-sit);
    phase=(phase+dt*speed/(1.65+1.42*blend))%1;
    walk.time=phase*walk.getClip().duration;run.time=phase*run.getClip().duration;
    walk.setEffectiveWeight(move*(1-blend));run.setEffectiveWeight(move*blend);
    for(const [b,p,q] of rest){b.position.copy(p);b.quaternion.copy(q);}
    mixer.update(0);
    // Use the rest skeleton for idle and for seated/interaction offsets.
    bones.Hips.position.y+=.32*Math.sin(1.9*time)-42*sit;
    bones.Head.rotateY(.075*Math.sin(.78*time)*(1-move));
    for(const side of ['Left','Right']){
      const d=side==='Right'?1:-1;
      const use=d>0?grip:0;
      point(bones[side+'Arm'],bones[side+'ForeArm'],-d*.23,-1+use*.58,.03+use+.36*sit,Math.max(1-move,use));
      point(bones[side+'ForeArm'],bones[side+'Hand'],0,-1+use,.22+use+.82*sit,Math.max(1-move,use));
      if(sit>.001){
        point(bones[side+'UpLeg'],bones[side+'Leg'],-d*.1,-.08,1,sit);
        point(bones[side+'Leg'],bones[side+'Foot'],0,-1,.06,sit);
      }
    }
  }
  animate(0,0,false);
  // Heel and toe in each imported Foot joint's local centimetres, measured
  // from mason.glb's sole vertices. Do not infer ground from the ankle.
  const feet=['Left','Right'].map((s,i)=>({
    hip:bones[s+'UpLeg'],knee:bones[s+'Leg'],ankle:bones[s+'Foot'],
    pads:(i?[[.12,2.91,14.28],[2.58,23.24,-3.27]]:[[-.02,1.8,13.88],[-2.77,22.65,-2.93]]).map(p=>new T.Vector3(...p))
  }));
  const hip=new T.Vector3(),knee=hip.clone(),ankle=hip.clone(),pole=hip.clone(),goal=hip.clone(),axis=hip.clone(),sole=hip.clone();
  const orientation=new T.Quaternion();
  function plant(sample){
    let shift=-.07;
    for(const f of feet){
      f.ankle.updateWorldMatrix(true,false);
      let gap=-Infinity;
      for(const pad of f.pads){
        sole.copy(pad).applyMatrix4(f.ankle.matrixWorld);
        const y=sample(sole.x,sole.z);
        if(Number.isFinite(y))gap=Math.max(gap,y-sole.y);
      }
      f.lift=T.MathUtils.clamp(gap,-.07,.27);
      shift=Math.max(shift,Math.min(f.lift,.07));
    }
    root.position.y+=shift;
    for(const f of feet){
      const dy=f.lift-shift;
      if(dy<.001)continue; // preserve the swing leg's authored clearance
      f.hip.getWorldPosition(hip);f.knee.getWorldPosition(knee);f.ankle.getWorldPosition(ankle);
      f.ankle.getWorldQuaternion(orientation);
      const a=hip.distanceTo(knee),b=knee.distanceTo(ankle);
      ankle.y+=dy;axis.subVectors(ankle,hip);
      const d=T.MathUtils.clamp(axis.length(),Math.abs(a-b)+.001,a+b-.0001);
      axis.normalize();pole.set(0,0,1).applyQuaternion(root.quaternion);
      pole.addScaledVector(axis,-pole.dot(axis)).normalize();
      const mid=(a*a-b*b+d*d)/(2*d);
      goal.copy(hip).addScaledVector(axis,mid).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-mid*mid)));
      goal.sub(hip).applyQuaternion(parent.copy(root.quaternion).invert());
      point(f.hip,f.knee,goal.x,goal.y,goal.z,1);
      f.knee.getWorldPosition(knee);goal.subVectors(ankle,knee).applyQuaternion(parent.copy(root.quaternion).invert());
      point(f.knee,f.ankle,goal.x,goal.y,goal.z,1);
      f.ankle.parent.getWorldQuaternion(parent);f.ankle.quaternion.copy(parent.invert()).multiply(orientation);
    }
  }
  return {root,name:driver.name,animate,plant,arms:['Right','Left'].map(s=>[bones[s+'Arm'],bones[s+'ForeArm'],bones[s+'Hand']]),hand:bones.RightHand,dispose(){
    mixer.stopAllAction();mixer.uncacheRoot(rig);rig.traverse(o=>o.skeleton?.dispose());
  }};
}
