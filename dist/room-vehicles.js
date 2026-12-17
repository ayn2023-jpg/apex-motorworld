import * as THREE from './vendor/three.module.js';

const shapes={
  car:[[1.9,.55,4.3,.53],[1.47,.51,2.26,1.04]],
  boat:[[2.6,.72,6.4,.1],[1.56,.71,2.21,.78]],
  plane:[[1.3,1.25,8.8,0],[9.6,.13,2.2,0]],
};

export function roomVehicles(scene){
  const geometry=new THREE.BoxGeometry();
  const body=new THREE.MeshStandardMaterial({color:0x51a9dc,roughness:.5});
  const trim=new THREE.MeshStandardMaterial({color:0x283845,roughness:.37});
  const vehicles=new Map(),seen=new Set();
  const target=new THREE.Quaternion();
  function badge(name){
    const canvas=document.createElement('canvas');canvas.width=256;canvas.height=52;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#132234e8';ctx.fillRect(0,0,256,52);
    ctx.font='bold 23px sans-serif';ctx.textAlign='center';ctx.fillStyle='#f4f6f8';
    ctx.fillText(name,128,34,240);
    const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
    const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map,depthWrite:false}));
    sprite.scale.set(3.8,.78,1);return sprite;
  }
  function release(model){
    scene.remove(model);
    if(model.userData.badge){model.userData.badge.material.map.dispose();model.userData.badge.material.dispose();}
  }
  return {
    update(peers,region,position,dt){
      seen.clear();
      for(const peer of peers){
        if(peer.region!==region||Math.hypot(peer.x-position.x,peer.z-position.z)>700)continue;
        let model=vehicles.get(peer.id);
        if(!model){
          model=new THREE.Group();
          model.add(new THREE.Mesh(geometry,body),new THREE.Mesh(geometry,trim));
          model.position.set(peer.x,peer.y,peer.z);
          if(peer.quaternion)model.quaternion.fromArray(peer.quaternion);
          else model.rotation.y=peer.yaw??0;
          vehicles.set(peer.id,model);scene.add(model);
          if(peer.name){
            const label=badge(peer.name);label.position.y=2.9;model.add(label);model.userData.badge=label;
          }
        }
        if(model.userData.type!==peer.type){
          model.userData.type=peer.type;
          for(const [i,[x,y,z,height]] of shapes[peer.type].entries()){
            model.children[i].scale.set(x,y,z);model.children[i].position.y=height;
          }
        }
        const {x,y,z}=model.position;
        const dtFactor=Math.hypot(peer.x-x,peer.z-z)>100?1:1-Math.exp(-Math.max(dt,.01)*12);
        model.position.set(x+(peer.x-x)*dtFactor,y+(peer.y-y)*dtFactor,z+(peer.z-z)*dtFactor);
        if(peer.quaternion)model.quaternion.slerp(target.fromArray(peer.quaternion),dtFactor);
        else{
          const turn=peer.yaw-model.rotation.y;
          model.rotation.y+=Math.atan2(Math.sin(turn),Math.cos(turn))*dtFactor;
        }
        seen.add(peer.id);
      }
      for(const [id,model] of vehicles)if(!seen.has(id)){release(model);vehicles.delete(id);}
    },
    dispose(){
      for(const model of vehicles.values())release(model);
      vehicles.clear();geometry.dispose();body.dispose();trim.dispose();
    },
  };
}
