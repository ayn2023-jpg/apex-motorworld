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
  }
  const up = new THREE.Vector3(0, 1, 0);
  const steer = new THREE.Quaternion();
  const patch = new THREE.Vector3();
  function update(camera, state, ground) {
    assembly.visible = !hiddenInCabin || camera !== 1;
    if (!assembly.visible) return;
    root.updateWorldMatrix(true, false);
    for (const wheel of wheels) {
      const {pivot, front, side, rest, alignment, clearance} = wheel;
      const key = (front ? 'front' : 'rear') + (side > 0 ? 'Left' : 'Right');
      const toe = (state.systems?.[key] ?? 0) * side * .021;
      steer.setFromAxisAngle(up,(front ? state.steer : 0) + toe);
      pivot.quaternion.copy(steer).multiply(alignment);
      pivot.position.copy(rest);
      if (ground && (state.waterDepth ?? 0) < .04) {
        patch.set(rest.x, rest.y-clearance, rest.z).applyMatrix4(root.matrixWorld);
        const delta = ground(patch.x,patch.z) + .012 - patch.y;
        pivot.position.y += clamp(delta / Math.max(.85,root.matrixWorld.elements[5]),-.19,.19);
      }
    }
  }
  return {update};
}
