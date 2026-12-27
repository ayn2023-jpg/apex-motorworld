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
  return {root,name:driver.name,animate,arms:['Right','Left'].map(s=>[bones[s+'Arm'],bones[s+'ForeArm'],bones[s+'Hand']]),hand:bones.RightHand,dispose(){
    mixer.stopAllAction();mixer.uncacheRoot(rig);rig.traverse(o=>o.skeleton?.dispose());
  }};
}
