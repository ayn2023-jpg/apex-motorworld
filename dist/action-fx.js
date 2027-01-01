import * as T from './vendor/three.module.js';
import {fittings} from './range-gear.js';

export function actionFX(scene,hud,heightAt=()=>null,roomKey=()=>null){
  const group=new T.Group(),objects=[],assets=new Set();
  scene.add(group);
  const own=v=>(assets.add(v),v);
  const brass=own(new T.CylinderGeometry(.006,.006,.035,9));
  const clip=own(new T.BoxGeometry(.034,.135,.057)),spot=own(new T.CircleGeometry(1,16));
  const puff=own(new T.SphereGeometry(1,7,5));
  const metal=own(new T.MeshStandardMaterial({color:0xf6b249,roughness:.26,metalness:.61}));
  const black=own(new T.MeshStandardMaterial({color:0x1a2025}));
  const hole=own(new T.MeshBasicMaterial({color:0x171318,side:T.DoubleSide}));
  let heat=0,damage=0;
  const overlay=document.createElement('div');overlay.className='gt-damage';hud.append(overlay);
  function drop(i){
    const a=objects[i];a.mesh.removeFromParent();
    if(!assets.has(a.mesh.material))a.mesh.material.dispose();
    objects.splice(i,1);
  }
  function add(geometry,material,position,layer,life,tick){
    if(objects.length>=112)drop(0);
    const mesh=new T.Mesh(geometry,material);mesh.layers.set(layer);mesh.position.copy(position);
    group.add(mesh);objects.push({mesh,age:0,life,tick,layer});return mesh;
  }
  function bounce(geo,mat,origin,layer,floor,velocity){
    let stopped=false;
    return add(geo,mat,origin,layer,7,(m,t,dt)=>{
      if(stopped)return;
      m.position.addScaledVector(velocity,dt);velocity.y-=9.81*dt;
      m.rotation.z+=dt*13;m.rotation.x+=dt*4;
      const base=floor+(geo===clip?.019:.007);
      if(m.position.y<base){
        m.position.y=base;velocity.y=Math.abs(velocity.y)*.29;velocity.multiplyScalar(.71);
        if(velocity.y<.47){stopped=true;m.rotation.set(0,Math.random()*3,Math.PI/2);}
      }
    });
  }
  function fire(model,index,floor,indoor,empty=false){
    const layer=indoor?6:0,[,length,x,y,h]=fittings[index];
    const gun=(a,b,c)=>new T.Vector3(a,b,c).applyQuaternion(model.quaternion).add(model.position);
    const muzzle=gun(0,index===5?.045:length*[0,.70,.30,.18,.35][index]*(y-h),-length*(1-x));
    const flash=add(puff,new T.MeshBasicMaterial({color:0xffdc8c,transparent:true,depthWrite:false}),muzzle,layer,.074,
      (m,t)=>{m.material.opacity=1-t;m.scale.setScalar(.071*(1-.65*t));});
    flash.scale.setScalar(.06);
    eject(brass,metal,gun(.13,.055,-.09),layer,floor,new T.Vector3(1.25+Math.random(),1.3,.24).applyQuaternion(model.quaternion));
    if(empty)eject(clip,black,gun(0,-.26,index===1?0:-.135),layer,floor,new T.Vector3(.23,-.43,.15));
    heat=Math.min(1,heat+.32);
    if(heat>.45)for(let i=0;i<3;i++){
      const u=Math.random()*.28-.14;
      const m=add(puff,new T.MeshBasicMaterial({color:0xbac0c9,transparent:true,depthWrite:false,opacity:.16}),muzzle,layer,.61+i*.16,
        (m,t,dt)=>{m.position.y+=dt*.45;m.position.x+=dt*u;m.scale.setScalar(.035+t*.142);m.material.opacity=.17*(1-t);});
      m.scale.setScalar(.028);
    }
  }
  const debris=new Array(512),batches=new Map(),hidden=new T.Matrix4().makeScale(0,0,0);
  let cursor=0,stored=0,lastRoom;
  function put(d,i,key){
    const o=d.obj;
    if(d.key===key){o.updateMatrix();d.batch.setMatrixAt(i,o.matrix);}
    else d.batch.setMatrixAt(i,hidden);
    d.batch.instanceMatrix.needsUpdate=true;
  }
  function eject(geo,mat,p,layer,floor,v){
    const id=layer+(geo===clip?1:0);
    if(!batches.has(id)){
      const batch=own(new T.InstancedMesh(geo,mat,512));
      batch.layers.set(layer);batch.frustumCulled=false;batch.count=0;
      batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
      for(let j=0;j<512;j++)batch.setMatrixAt(j,hidden);
      batches.set(id,batch);group.add(batch);
    }
    const batch=batches.get(id),i=cursor++%512,old=debris[i];
    if(old){old.batch.setMatrixAt(i,hidden);old.batch.instanceMatrix.needsUpdate=true;}
    const obj=old?.obj??new T.Object3D();
    obj.position.copy(p);obj.rotation.set(0,Math.random()*6,0);
    const d=debris[i]={obj,batch,v,floor,layer,key:layer?roomKey():null,h:geo===clip?.019:.007};
    stored=Math.min(512,stored+1);batch.count=Math.max(i+1,batch.count);put(d,i,d.key);
  }
  function advance(dt){
    const room=roomKey();
    for(let i=0;i<stored;i++){
      const d=debris[i],p=d.obj.position;
      if(d.rest){if(d.layer&&room!==lastRoom)put(d,i,room);continue;}
      const v=d.v,t=Math.min(.07,dt);
      p.addScaledVector(v,t);v.y-=9.81*t;d.obj.rotation.z+=t*14;
      if(!d.layer&&p.y<=d.floor+.55){
        const y=heightAt(p.x,p.z,d.floor);
        if(Number.isFinite(y)&&Math.abs(y-d.floor)<.7)d.floor=y;
      }
      if(p.y<=d.floor+d.h){
        p.y=d.floor+d.h;v.y=Math.abs(v.y)*.24;v.multiplyScalar(.68);
        if(v.y<.35){d.rest=true;d.obj.rotation.z=Math.PI*.5;}
      }
      put(d,i,d.layer?room:null);
    }
    lastRoom=room;
  }
  function clearWeapons(){
    for(const b of batches.values()){
      for(let i=0;i<b.count;i++)b.setMatrixAt(i,hidden);
      b.count=0;b.instanceMatrix.needsUpdate=true;
    }
    debris.fill(undefined);stored=cursor=heat=0;
    while(objects.length)drop(0);
  }
  const lint=own(new T.MeshBasicMaterial({color:0xb4aba0}));
  const stain=own(new T.MeshBasicMaterial({color:0x631d20,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));
  function clearStains(){
    for(let i=objects.length-1;i>=0;i--)if(objects[i].mesh.material===stain)drop(i);
  }
  function impact(pos,ground,down=false,inside=false,marked=false){
    if(marked&&down)for(let i=0;i<5;i++){
      const s=add(spot,stain,pos,inside?6:0,18);
      s.rotation.x=-Math.PI/2;
      s.position.set(pos.x+(Math.random()-.5)*.37,ground+.012,pos.z+(Math.random()-.5)*.32);
      const radius=i?.024+.064*Math.random():.153;
      s.scale.set(radius,radius*(.62+Math.random()*.48),1);
    }
    for(let j=0;j<7;j++){
      const v=new T.Vector3(Math.random()-.5,Math.random(),Math.random()-.5);
      const m=add(puff,marked?stain:lint,pos,inside?6:0,.32,(o,t,dt)=>{
        o.position.addScaledVector(v,dt);v.y-=dt*6;o.scale.setScalar((1-t)*.015);
      });
      m.position.y+=down?.15:1.14;m.scale.setScalar(.012);
    }
  }
  const chip=own(new T.TetrahedronGeometry(.025));
  const crystal=own(new T.MeshStandardMaterial({color:0xb8d8df,transparent:true,opacity:.68,roughness:.18}));
  return {fire,impact,clearStains,clearWeapons,get stored(){return stored;},
    windowBreak(pane,floor){
      pane.updateWorldMatrix(true,false);
      const origin=new T.Box3().setFromObject(pane,true).getCenter(new T.Vector3());
      pane.visible=false;
      for(let i=0;i<24;i++){
        const velocity=new T.Vector3(Math.random()*3-1.5,Math.random()*2,Math.random()*3-1.5);
        const m=bounce(chip,crystal,origin,0,floor,velocity);
        m.scale.set(.35+Math.random(),.18,.45+Math.random()*1.4);
      }
    },
    hit(p){damage=1;impact(p,p.y);},
    mark(hit,inside){
      const normal=hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      const mark=add(spot,hole,hit.point,inside?6:0,24);
      mark.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),normal);
      mark.scale.setScalar(.042);mark.material.polygonOffset=true;mark.material.polygonOffsetFactor=-3;mark.material.polygonOffsetUnits=-4;
    },
    tick(dt,inside){
      heat=Math.max(0,heat-dt*.84);damage=Math.max(0,damage-dt*1.47);
      overlay.style.opacity=damage;advance(dt);
      for(let i=objects.length-1;i>=0;i--){
        const a=objects[i];a.age+=dt;
        if(a.age>=a.life||a.layer===6&&!inside){drop(i);continue;}
        a.tick?.(a.mesh,a.age/a.life,dt);
      }
    },
    dispose(){while(objects.length)drop(0);group.removeFromParent();assets.forEach(a=>a.dispose());overlay.remove();}
  };
}
