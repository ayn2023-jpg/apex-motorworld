import * as THREE from './vendor/three.module.js';
import {clamp} from './data.js';

// Keep wheel hubs in the road-aligned frame independently of sprung-body pitch and roll.
export function wheelContactRig(root, wheels, hiddenInCabin = false) {
  const assembly = new THREE.Group();
  root.add(assembly);
  root.updateMatrixWorld(true);
  for (const wheel of wheels) {
    assembly.attach(wheel.pivot);
    const box = new THREE.Box3().setFromObject(wheel.pivot);
    wheel.rest = wheel.pivot.position.clone();
    wheel.alignment = wheel.pivot.quaternion.clone();
    wheel.clearance = wheel.rest.y - box.min.y;
    wheel.travel = 0;
  }
  const up = new THREE.Vector3(0, 1, 0);
  const steer = new THREE.Quaternion();
  const heading = new THREE.Quaternion();
  const patch = new THREE.Vector3();
  function update(camera, state, ground, dt=1/60) {
    assembly.visible = !hiddenInCabin || camera !== 1;
    if (!assembly.visible) return;
    // Keep axle positions independent of the shell's pitch and body roll.
    heading.setFromAxisAngle(up,state.yaw??0);
    assembly.quaternion.copy(root.quaternion).invert().multiply(heading);
    assembly.updateWorldMatrix(true,false);
    const response=1-Math.exp(-14*clamp(dt,0,.05));
    for (const wheel of wheels) {
      const {pivot, front, side, rest, alignment, clearance} = wheel;
      const key = (front ? 'front' : 'rear') + (side > 0 ? 'Left' : 'Right');
      const toe = (state.systems?.[key] ?? 0) * side * .021;
      steer.setFromAxisAngle(up,(front ? state.steer : 0) + toe);
      pivot.quaternion.copy(steer).multiply(alignment);
      pivot.position.copy(rest);
      let target=0;
      if(ground&&(state.waterDepth??0)<.04){
        patch.set(rest.x,rest.y-clearance,rest.z).applyMatrix4(assembly.matrixWorld);
        const height=ground(patch.x,patch.z);
        if(Number.isFinite(height)){
          const {slopeX=0,slopeZ=0}=state.road??{};
          const grade=clamp((patch.x-root.position.x)*slopeX+(patch.z-root.position.z)*slopeZ,-.32,.32);
          target=grade+clamp(height+.026-patch.y-grade,-.14,.16);
        }
      }
      wheel.travel+=(target-wheel.travel)*response;
      pivot.position.y+=wheel.travel;
    }
  }
  return {update};
}
