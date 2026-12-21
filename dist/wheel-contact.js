import * as THREE from './vendor/three.module.js';
import {clamp} from './data.js';

// Root carries road pitch and camber. Body adds sprung motion. Uprights share
// the road frame and rotate independently of engine torque and body roll.
export function wheelContactRig(root,wheels,hiddenInCabin=false,car={}){
  const assembly=new THREE.Group();
  assembly.name='Running gear';
  root.add(assembly);
  root.updateMatrixWorld(true);
  const race=['lotus-77','c44'].includes(car.id);
  const utility=car.commercial||['range','summit','nissan-titan','apex-van'].includes(car.id);
  const travel=race?.042:utility?.145:car.profile==='super'?.068:.098;
  const rate=(race?42:utility?23:31)*(car.suspensionResponse??1);
  const wheelbase=car.wheelbase??2.75;
  for(const wheel of wheels){
    assembly.attach(wheel.pivot);
    const {pivot,spin}=wheel;
    const box=new THREE.Box3().setFromObject(spin);
    const center=box.getCenter(new THREE.Vector3());
    const r=(box.max.y-box.min.y)*.5;
    // Rebase an offset export pivot without shifting any source vertex.
    if(Number.isFinite(r)&&r>.14&&r<.95){
      const dy=center.y-pivot.position.y,dz=center.z-pivot.position.z;
      if(Math.hypot(dy,dz)>.001&&Math.hypot(dy,dz)<r*.6){
        const children=[...spin.children];
        for(const part of children)assembly.attach(part);
        pivot.position.y=center.y;pivot.position.z=center.z;
        for(const part of children)spin.attach(part);
      }
    }
    wheel.rest=pivot.position.clone();
    wheel.alignment=pivot.quaternion.clone();
    wheel.clearance=r>.14&&r<.95?r:wheel.radius??car.radius??.35;
    wheel.travel=0;
  }
  const up=new THREE.Vector3(0,1,0),steer=new THREE.Quaternion(),patch=new THREE.Vector3();
  function update(camera,state,ground,dt=1/60){
    assembly.visible=!hiddenInCabin||camera!==1;
    assembly.updateWorldMatrix(true,false);
    const response=-Math.expm1(-rate*clamp(dt,0,.1));
    const tangent=Math.tan(state.steer??0);
    for(const wheel of wheels){
      const {pivot,front,side,rest,alignment,clearance,spin}=wheel;
      const key=(front?'front':'rear')+(side>0?'Left':'Right');
      const toe=(state.systems?.[key]??0)*side*.021;
      const angle=front?Math.atan2(wheelbase*tangent,wheelbase-rest.x*tangent):0;
      steer.setFromAxisAngle(up,angle+toe);
      pivot.quaternion.copy(steer).multiply(alignment);
      pivot.position.copy(rest);
      let target=0;
      if(ground&&(state.waterDepth??0)<.04){
        patch.set(rest.x,rest.y-clearance,rest.z).applyMatrix4(assembly.matrixWorld);
        const height=ground(patch.x,patch.z);
        if(Number.isFinite(height))target=clamp(height+.017-patch.y,-travel,travel);
      }
      wheel.travel+=(target-wheel.travel)*response;
      pivot.position.y+=wheel.travel;
      const yawRate=state.rotation??0;
      const speed=((state.v??0)-rest.x*yawRate)*Math.cos(angle)+((state.lateral??0)+rest.z*yawRate)*Math.sin(angle);
      const driven=car.type?.endsWith('AWD')||front===!!car.type?.endsWith('FWD');
      const sign=alignment.w*alignment.w+alignment.x*alignment.x<.5?-1:1;
      const roll=sign*(speed+(driven?(state.burnout??0)*21:0))*dt/clearance;
      spin.rotation.x=(spin.rotation.x+roll)%(Math.PI*2);
    }
  }
  return {update,wheels};
}
