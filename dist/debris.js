import * as THREE from './vendor/three.module.js';
import { clamp } from './data.js';

export function makeDebris(scene,getHeight) {
  const loose=[];
  const point=new THREE.Matrix4(),basis=new THREE.Matrix4(),tint=new THREE.Color();
  const hide=new THREE.Matrix4().makeScale(0,0,0);
  function remove(i) {
    const [item]=loose.splice(i,1);
    scene.remove(item.body);
    for(const mesh of item.body.children) {
      mesh.geometry.dispose();
      if(mesh.userData.ownMaterial)mesh.material.dispose();
    }
  }
  function breakParts(parts,base,event,mass,height) {
    while(loose.length>=38)remove(0);
    const body=new THREE.Group();
    body.position.set(base.x,base.y+.12,base.z);
    basis.makeTranslation(-base.x,-base.y,-base.z);
    for(const [mesh,index] of parts) {
      mesh.getMatrixAt(index,point);
      const geo=mesh.geometry.clone().applyMatrix4(basis.clone().multiply(point));
      const part=new THREE.Mesh(geo,mesh.material);
      if(mesh.instanceColor){
        mesh.getColorAt(index,tint);
        part.material=mesh.material.clone();
        part.material.color.multiply(tint);
        part.userData.ownMaterial=true;
      }
      part.castShadow=true;part.receiveShadow=true;
      body.add(part);
      mesh.setMatrixAt(index,hide);
      mesh.instanceMatrix.needsUpdate=true;
    }
    const vx=clamp(event.jx/mass*.56,-24,24),vz=clamp(event.jz/mass*.56,-24,24);
    const strength=Math.hypot(vx,vz);
    const axis=new THREE.Vector3(vz,0,-vx).normalize();
    loose.push({body,vx,vz,vy:clamp(strength*.19,.9,5),axis,angle:0,spin:clamp(strength/height*.65,.8,4.5),
      airborne:true,height,age:0});
    scene.add(body);
  }
  function update(dt) {
    for(let i=loose.length-1;i>=0;i--){
      const item=loose[i],p=item.body.position;
      item.age+=dt;
      if(item.age>29){remove(i);continue;}
      p.x+=item.vx*dt;p.z+=item.vz*dt;
      item.vx*=Math.exp(-dt*(item.airborne?.85:3.4));item.vz*=Math.exp(-dt*(item.airborne?.85:3.4));
      item.vy=Math.max(-20,item.vy-9.81*dt);
      p.y+=item.vy*dt;
      const floor=getHeight(p.x,p.z)+.10+Math.max(0,-Math.cos(item.angle))*item.height*.80;
      if(p.y<floor){
        p.y=floor;item.vy=Math.max(0,-item.vy*.23);
        item.airborne=item.vy>.85;
      }
      item.angle=Math.min(item.angle+item.spin*dt,Math.PI*.48);
      item.body.quaternion.setFromAxisAngle(item.axis,item.angle);
    }
  }
  return {breakParts,update,dispose(){while(loose.length)remove(loose.length-1);}};
}

