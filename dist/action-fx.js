import * as T from './vendor/three.module.js';
import {fittings} from './range-gear.js';

export function actionFX(scene,hud,blood){
  const group=new T.Group(),objects=[],assets=new Set();
  scene.add(group);
  const own=v=>(assets.add(v),v);
  const brass=own(new T.CylinderGeometry(.006,.006,.035,9));
  const clip=own(new T.BoxGeometry(.034,.135,.057)),spot=own(new T.CircleGeometry(1,16));
  const puff=own(new T.SphereGeometry(1,7,5));
  const metal=own(new T.MeshStandardMaterial({color:0xf6b249,roughness:.26,metalness:.61}));
  const black=own(new T.MeshStandardMaterial({color:0x1a2025}));
  const stain=own(new T.MeshBasicMaterial({color:0x740f17})),hole=own(new T.MeshBasicMaterial({color:0x171318,side:T.DoubleSide}));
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
    bounce(brass,metal,gun(.04,.055,-.09),layer,floor,new T.Vector3(1.25+Math.random(),1.3,.24).applyQuaternion(model.quaternion));
    if(empty)bounce(clip,black,gun(0,-.09,index===1?0:-.135),layer,floor,new T.Vector3(.23,-.43,.15));
    heat=Math.min(1,heat+.32);
    if(heat>.45)for(let i=0;i<3;i++){
      const u=Math.random()*.28-.14;
      const m=add(puff,new T.MeshBasicMaterial({color:0xbac0c9,transparent:true,depthWrite:false,opacity:.16}),muzzle,layer,.61+i*.16,
        (m,t,dt)=>{m.position.y+=dt*.45;m.position.x+=dt*u;m.scale.setScalar(.035+t*.142);m.material.opacity=.17*(1-t);});
      m.scale.setScalar(.028);
    }
  }
  function spatter(pos,ground,down=false){
    if(!blood)return;
    const p=new T.Vector3(pos.x,ground+.012,pos.z);
    if(down){
      const pool=add(spot,stain,p,0,19,(m,t)=>{const r=Math.min(1,t*8);m.scale.set(.48*r,.29*r,1);});
      pool.rotation.x=-Math.PI/2;pool.scale.setScalar(.03);
    }
    for(let j=0;j<8;j++){
      const v=new T.Vector3(Math.random()*1.7-.85,Math.random()*1.8,Math.random()*1.7-.85);
      const m=add(spot,stain,new T.Vector3(p.x,p.y+1.19,p.z),0,10,(m,t,dt)=>{
        if(m.position.y<=p.y)return;
        v.y-=dt*9.81;m.position.addScaledVector(v,dt);
        if(m.position.y<=p.y){m.position.y=p.y;m.rotation.x=-Math.PI/2;m.scale.x*=1.61;}
      });
      m.rotation.y=Math.random()*Math.PI;m.scale.setScalar(.014+Math.random()*.026);
    }
  }
  const chip=own(new T.TetrahedronGeometry(.025));
  const crystal=own(new T.MeshStandardMaterial({color:0xb8d8df,transparent:true,opacity:.68,roughness:.18}));
  return {fire,spatter,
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
    hit(p){damage=1;spatter(p,p.y);},
    mark(hit,inside){
      const normal=hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
      const mark=add(spot,hole,hit.point,inside?6:0,24);
      mark.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),normal);
      mark.scale.setScalar(.042);mark.material.polygonOffset=true;mark.material.polygonOffsetFactor=-3;mark.material.polygonOffsetUnits=-4;
    },
    tick(dt,inside){
      heat=Math.max(0,heat-dt*.84);damage=Math.max(0,damage-dt*1.47);
      overlay.style.opacity=damage;overlay.classList.toggle('blood',blood);
      for(let i=objects.length-1;i>=0;i--){
        const a=objects[i];a.age+=dt;
        if(a.age>=a.life||a.layer===6&&!inside){drop(i);continue;}
        a.tick?.(a.mesh,a.age/a.life,dt);
      }
    },
    dispose(){while(objects.length)drop(0);group.removeFromParent();assets.forEach(a=>a.dispose());overlay.remove();}
  };
}
