import * as T from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {fallBody} from './body-physics.js';
import {poseGear} from './aim-rig.js';
import {buildRangeModel,rangeGear} from './range-gear.js';
import {drivers,prepareDriver} from './on-foot.js';

export function streetCast({scene,course,audio,disposeScene,message,fx,struck}){
  const actors=[],loader=new GLTFLoader(),point=new T.Vector3(),box=new T.Box3();
  let wait=0,next=0,loading=false,disposed=false,voice=0;
  const order=[2,5,3,7,4,6],body={collisionLength:.42,collisionWidth:.45,roadY:0};
  const data=()=>course.data?.usingSurvey?course.data.survey:course.data;
  function remove(a){if(a.gun){a.gun.userData.retired=true;a.gun.removeFromParent();disposeScene(a.gun);}a.root.removeFromParent();a.dispose();disposeScene(a.root);}
  function valid(x,z,y){
    const map=data();
    if(![1,3,4,6].includes(map?.getCell?.(x,z)))return false;
    body.roadY=map.getHeight(x,z);
    return Math.abs(body.roadY-y)<1.6&&!course.blocked?.(x,z,0,body);
  }
  async function spawn(p){
    const map=data();
    if(!map?.getCell||!map.getHeight)return;
    let found=false,x,z,y;
    for(let j=0;j<56;j++){
      const f=7+Math.random()*19,l=(next%2?-1:1)*(3+Math.random()*13);
      x=p.x+f*Math.sin(p.yaw)+l*Math.cos(p.yaw);z=p.z+f*Math.cos(p.yaw)-l*Math.sin(p.yaw);
      y=map.getHeight(x,z);
      if((j>34||map.getCell(x,z)===3)&&valid(x,z,y)&&!actors.some(a=>a.root.position.distanceToSquared(point.set(x,y,z))<9)){found=true;break;}
    }
    if(!found)return;
    const i=order[next++%order.length],driver=drivers[i];
    loading=true;
    try{
      const model=await loader.loadAsync(new URL('./assets/people/'+driver.file+'.glb',import.meta.url).href);
      const a=prepareDriver(i,model);
      if(disposed||map!==data()){remove(a);return;}
      a.root.position.set(x,y,z);a.root.rotation.y=p.yaw+Math.PI;
      Object.assign(a,{armed:i===5||i===7,cool:.67,life:2,female:[2,4,6].includes(i),yaw:a.root.rotation.y,mode:'walk',time:0,brave:i===7||i===5||Math.random()<.2,hit:0,pace:1.05+Math.random()*.54});
      actors.push(a);scene.add(a.root);
    }catch(err){console.warn('Pedestrian',err);}finally{loading=false;}
  }
  function shot(ray,p,maxDist=125){
    let hit=null,nearest=maxDist,speaker=null,dist=32;
    for(const a of actors){
      if(!a.root.visible||a.fall)continue;
      const v=a.root.position;
      box.min.set(v.x-.31,v.y,v.z-.31);box.max.set(v.x+.31,v.y+1.83,v.z+.31);
      if(!ray.intersectBox(box,point))continue;
      const d=point.distanceTo(ray.origin);
      if(d>=nearest)continue;
      let clear=true;
      for(let t=.5;t<d;t+=.55){
        ray.at(t,point);
        if(data().getCell(point.x,point.z)===5){clear=false;break;}
      }
      if(clear){nearest=d;hit=a;}
    }
    for(const a of actors){
      if(!a.root.visible||a.fall)continue;
      const d=Math.hypot(a.root.position.x-p.x,a.root.position.z-p.z);
      if(d>30&&a!==hit)continue;
      a.mode=a.armed?'return':a.brave&&a!==hit?'fight':'flee';a.time=4+Math.random()*5;
      if(a===hit){
        a.hit=.58;a.life--;fx.spatter(a.root.position,a.root.position.y);
        if(a.life<=0){
          a.fall=fallBody(a,ray.direction,(x,z)=>T.MathUtils.clamp(data().getHeight(x,z),a.root.position.y-.22,a.root.position.y+.22));
          a.down=0;if(a.gun)a.gun.visible=false;
        }
      }
      if(d<dist||a===hit){speaker=a;dist=a===hit?0:d;}
    }
    if(speaker&&voice<=0){
      voice=2.46;audio.shout(speaker.female,speaker.mode==='fight'||speaker.mode==='return'?1:speaker===hit?0:Math.random()<.5?2:3);
    }
    return !!hit;
  }
  function update(dt,p,hide=false){
    wait-=dt;voice-=dt;
    if(!hide&&!loading&&wait<=0&&actors.length<3&&Math.abs(p.v)<19){wait=1.4;spawn(p);}
    for(let i=actors.length-1;i>=0;i--){
      const a=actors[i],pos=a.root.position,dx=p.x-pos.x,dz=p.z-pos.z,d=Math.hypot(dx,dz);
      if(d>69){remove(a);actors.splice(i,1);continue;}
      a.root.visible=!hide;
      if(a.gun)a.gun.visible=false;
      if(hide)continue;
      if(a.fall){
        a.fall(dt);a.down+=dt;
        if(a.down>.74&&!a.pooled){a.pooled=true;fx.spatter(a.arms[0][0].getWorldPosition(point),pos.y,true);}
        if(a.down>19){remove(a);actors.splice(i,1);}continue;
      }
      for(const arm of a.arms)arm[2].userData.grip?.forEach(finger=>finger.quaternion.identity());
      if(a.mode==='return'&&a.time>0&&p.onFoot&&d<31){
        a.time-=dt;a.cool-=dt;const yaw=Math.atan2(dx,dz),angle=yaw-a.root.rotation.y;
        a.root.rotation.y+=Math.atan2(Math.sin(angle),Math.cos(angle))*(1-Math.exp(-11*dt));
        a.animate(dt,0,false);
        if(!a.gun){a.gun=buildRangeModel(rangeGear[1]);scene.add(a.gun);}
        a.gun.visible=true;poseGear(a,a.gun,1,1,0,a.cool>.96?.62:0);
        if(a.cool<=0){
          let clear=true;
          for(let t=.45;t<d;t+=.45)if(data().getCell(pos.x+dx*t/d,pos.z+dz*t/d)===5){clear=false;break;}
          a.cool=.91+Math.random()*.38;
          if(clear){fx.fire(a.gun,1,pos.y,false);audio.rangePulse(172);if(Math.random()<.78-d*.012)struck(14);}
        }
        continue;
      }
      if(a.mode==='return')a.mode='flee';
      a.time-=dt;a.hit=Math.max(0,a.hit-dt);
      if(a.time<=0)a.mode='walk';
      const fight=a.mode==='fight',walking=a.mode==='walk',punch=fight&&d<1.26;
      if(!walking)a.yaw=Math.atan2(dx,dz)+(fight?0:Math.PI);
      const speed=punch||a.hit>.29?0:walking?a.pace:fight?3.28:4.46;
      let travel=0;
      for(const offset of [0,1.1,-1.1,1.83,-1.83,Math.PI]){
        const dir=a.yaw+offset,u=Math.sin(dir),v=Math.cos(dir);
        if(!valid(pos.x+.46*u,pos.z+.46*v,pos.y))continue;
        a.yaw=dir;
        if((d<1.15&&!punch&&u*dx+v*dz>0)||actors.some(b=>b!==a&&Math.hypot(pos.x+u*.47-b.root.position.x,pos.z+v*.47-b.root.position.z)<.68)) {a.yaw+=1.27;break;}
        travel=speed;pos.x+=u*speed*dt;pos.z+=v*speed*dt;
        pos.y=T.MathUtils.damp(pos.y,data().getHeight(pos.x,pos.z),18,dt);break;
      }
      const angle=a.yaw-a.root.rotation.y;
      a.root.rotation.y+=Math.atan2(Math.sin(angle),Math.cos(angle))*(1-Math.exp(-11*dt));
      const reach=punch?Math.max(0,Math.sin(a.time*7)):0;
      if(reach>.9&&!a.strike){message('Struck · Move away',.68);audio.rangePulse(54);if(p.onFoot)struck(7);}
      a.strike=reach>.9;
      a.root.rotation.x=-.34*Math.sin(Math.PI*a.hit/.58);
      a.animate(dt,travel,false,{reach});
    }
  }
  return {update,shot,dispose(){disposed=true;actors.forEach(remove);actors.length=0;}};
}
