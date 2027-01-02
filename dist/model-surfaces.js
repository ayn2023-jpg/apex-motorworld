import * as THREE from './vendor/three.module.js';

export function splitMeshSides(mesh){
  const geometry=mesh.geometry,position=geometry.getAttribute('position'),index=geometry.index;
  if(!position)return null;
  const world=new THREE.Vector3(),sides=new Uint8Array(position.count);
  for(let i=0;i<position.count;i++)sides[i]=Number(world.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld).x<0);
  const count=index?.count??position.count;
  geometry.clearGroups();
  let start=0,side=sides[index?index.getX(0):0];
  for(let i=3;i<=count;i+=3){
    const next=i<count?sides[index?index.getX(i):i]:-1;
    if(side!==next){geometry.addGroup(start,i-start,side);start=i;side=next;}
  }
  return sides;
}

export function integrateSignals(outer,size){
  outer.updateMatrixWorld(true);
  const parts=[];
  outer.traverse(mesh=>{
    const m=mesh.material;
    if(!mesh.isMesh||!m?.emissive||!/^(?:LED_Red|LED|Lamp_Amber)$/i.test(m.name))return;
    if(!splitMeshSides(mesh))return;
    const twin=m.clone(),base=m.emissive.clone(),gain=m.emissiveIntensity;
    mesh.material=[m,twin];
    parts.push({side:-1,mat:m,base,gain},{side:1,mat:twin,base,gain});
  });
  const modeled=parts.length>0;
  if(!modeled){
    // Find the front and rear body surfaces of combined or imported meshes.
    const ray=new THREE.Raycaster(),start=new THREE.Vector3(),along=new THREE.Vector3(),mounts=[];
    for(const side of [-1,1])for(const end of [-1,1]){
      const x=-side*size.width*.326,y=size.height*(end===1?.47:.48),corners=[];
      for(const [u,v] of [[-1,-1],[1,-1],[1,1],[-1,1]]){
        start.set(x+u*.106,y+v*.027,end*size.length*.67);along.set(0,0,-end);ray.set(start,along);
        const hit=ray.intersectObject(outer,true).find(item=>item.point.z*end>size.length*.30);
        if(hit){hit.point.z+=end*.009;corners.push(...outer.worldToLocal(hit.point));}
      }
      if(corners.length!==12)continue;
      const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(corners,3));
      geometry.setIndex([0,1,2,0,2,3]);geometry.computeVertexNormals();
      const mat=new THREE.MeshStandardMaterial({color:end>0?0xb65e20:0x691713,emissive:0x541006,emissiveIntensity:0,side:THREE.DoubleSide,roughness:.39});
      const patch=new THREE.Mesh(geometry,mat);patch.visible=false;patch.userData.lampEnd=end;
      mounts.push(patch);parts.push({side,mat,base:mat.emissive.clone(),gain:0,patch,rear:end<0});
    }
    if(mounts.length)outer.add(...mounts);
  }
  return (state,camera,brake)=>{
    for(const light of parts){
      const lit=camera!==1&&state.signalOn&&(state.signal===light.side||state.signal===2)&&state.flood<.94;
      if(light.patch)light.patch.visible=camera!==1&&(lit||light.rear&&brake>.04);
      light.mat.emissive.set(lit?0xff8b12:light.base);
      if(lit)light.mat.emissiveIntensity=3.4;
      else if(light.patch)light.mat.emissiveIntensity=light.rear?brake:0;
      else if(light.mat.name==='Lamp_Amber')light.mat.emissiveIntensity=Math.min(.1,light.gain);
    }
  };
}
