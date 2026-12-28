import {cityWalker} from './city-walker.js';
import * as T from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {fallBody} from './body-physics.js';
import {poseGear} from './aim-rig.js';
import {buildRangeModel,rangeGear} from './range-gear.js';


export function streetCast({scene,course,audio,disposeScene,message,fx,struck}){
  const actors=[],loader=new GLTFLoader(),point=new T.Vector3(),box=new T.Box3();
  let wait=0,next=0,loading=false,disposed=false,voice=0;
  let space=null,previousLine=-1;
  const local=new T.Vector3(),body={collisionLength:.42,collisionWidth:.45,roadY:0};
  const data=()=>course.data?.usingSurvey?course.data.survey:course.data;
  function remove(a){if(a.seat)a.seat.occupied=false;if(a.gun){a.gun.userData.retired=true;a.gun.removeFromParent();disposeScene(a.gun);}a.root.removeFromParent();a.dispose();disposeScene(a.root);}
  function valid(x,z,y){
    if(space){
      space.root.worldToLocal(local.set(x,y,z));
      const {half,depth,objects,ramps}=space;
      if(Math.abs(local.x)>half-1.95||local.z>-.84||local.z< -depth+2.65)return false;
      const gap=space.void;
      if(gap&&Math.abs(local.x)<gap.gap+.32&&local.z<gap.front+.32&&local.z>gap.back-.32)return false;
      if(ramps.some(r=>Math.abs(local.x-r.x)<1.1&&local.z<r.start+.2&&local.z>r.start-r.run-.35))return false;
      return !objects.some(o=>Math.abs(local.x-o.x)<o.d/2+.29&&Math.abs(local.z-o.z)<o.w/2+.29);
    }
    const map=data();
    if(map?.getCell?.(x,z)!==3)return false;
    body.roadY=map.getHeight(x,z);
    return Math.abs(body.roadY-y)<1.6&&!course.blocked?.(x,z,0,body);
  }
  async function spawn(p){
    const map=data();
    if(!map?.getCell||!map.getHeight)return;
    const floor=space;
    const seat=floor?.seats?.find(s=>!s.occupied&&!actors.some(a=>a.seat===s));
    let found=false,x,z,y;
    if(seat&&actors.length<5){
      floor.root.localToWorld(point.set(seat.x,0,seat.z));
      ({x,y,z}=point);found=true;
    }
    for(let j=0;!found&&j<56;j++){
      const f=7+Math.random()*19,l=(next%2?-1:1)*(3+Math.random()*13);
      x=p.x+f*Math.sin(p.yaw)+l*Math.cos(p.yaw);z=p.z+f*Math.cos(p.yaw)-l*Math.sin(p.yaw);
      y=floor?floor.root.position.y:map.getHeight(x,z);
      if(valid(x,z,y)&&!actors.some(a=>a.root.position.distanceToSquared(point.set(x,y,z))<9)){found=true;break;}
    }
    if(!found)return;
    const i=next++%30,female=i%2===0;
    const file=(female?'Female':'Male')+'_Adult_'+String(1+Math.floor(i/2)).padStart(2,'0');
    const sitting=seat&&actors.length<5?seat:null;
    loading=true;
    try{
      const model=await loader.loadAsync(new URL('./assets/city/'+file+'.glb',import.meta.url).href);
      const a=cityWalker(model.scene);
      if(disposed||map!==data()||floor!==space){remove(a);return;}
      a.root.position.set(x,y,z);a.root.rotation.y=sitting?floor.root.rotation.y+sitting.yaw:p.yaw+Math.PI;
      if(sitting){if(sitting.occupied){remove(a);return;}sitting.occupied=true;a.animate(1,0,true);}
      Object.assign(a,{seat:sitting,armed:!floor&&(i%6===1||i%13===5),cool:.67,life:2,female,yaw:a.root.rotation.y,mode:'walk',time:0,brave:i===7||i===5||Math.random()<.2,hit:0,pace:1.05+Math.random()*.54});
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
      for(let t=.5;!space&&t<d;t+=.55){
        ray.at(t,point);
        if(data().getCell(point.x,point.z)===5){clear=false;break;}
      }
      if(clear){nearest=d;hit=a;}
    }
    for(const a of actors){
      if(!a.root.visible||a.fall)continue;
      const d=Math.hypot(a.root.position.x-p.x,a.root.position.z-p.z);
      if(d>30&&a!==hit)continue;
      if(a.seat){
        const seat=a.seat;seat.occupied=false;a.seat=null;
        space.root.localToWorld(point.set(seat.x,0,seat.z+.82));
        a.root.position.copy(point);
      }
      a.mode=a.armed?'return':a.brave&&a!==hit?'fight':'flee';a.time=4+Math.random()*5;
      if(a===hit){
        a.hit=.58;a.life--;fx.spatter(a.root.position,a.root.position.y);
        if(a.life<=0){
          a.fall=fallBody(a,ray.direction,(x,z)=>space?space.root.position.y:T.MathUtils.clamp(data().getHeight(x,z),a.root.position.y-.22,a.root.position.y+.22));
          a.down=0;if(a.gun)a.gun.visible=false;
        }
      }
      if(d<dist||a===hit){speaker=a;dist=a===hit?0:d;}
    }
    if(speaker&&voice<=0){
      voice=2.5;
      const pool=speaker.mode==='fight'||speaker.mode==='return'?[0,1,5]:speaker===hit?[0,3,6]:[2,3,4,5,6,7];
      const choices=pool.filter(k=>k!==previousLine);
      previousLine=choices[Math.floor(Math.random()*choices.length)];
      audio.shout(speaker.female,previousLine);
    }
    return !!hit;
  }
  function update(dt,p,hide=false,interior=null){
    if(space!==interior){
      actors.forEach(remove);actors.length=0;space=interior;wait=0;
    }
    const capacity=space?(space.large?10:1):14;
    wait-=dt;voice-=dt;
    if(!hide&&!loading&&wait<=0&&actors.length<capacity&&Math.abs(p.v)<19){wait=.48;spawn(p);}
    for(let i=actors.length-1;i>=0;i--){
      const a=actors[i],pos=a.root.position,dx=p.x-pos.x,dz=p.z-pos.z,d=Math.hypot(dx,dz);
      if(d>69){remove(a);actors.splice(i,1);continue;}
      a.root.visible=!hide;
      if(a.gun)a.gun.visible=false;
      if(hide)continue;
      if(a.seat){a.animate(dt,0,true);continue;}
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
      const desired=walking?a.yaw:Math.atan2(dx,dz)+(fight?0:Math.PI);
      const speed=punch||a.hit>.29?0:walking?a.pace:fight?3.28:4.46;
      let travel=0;
      a.routeTime=(a.routeTime||0)-dt;
      if(a.routeTime<=0||!valid(pos.x+Math.sin(a.yaw)*.4,pos.z+Math.cos(a.yaw)*.4,pos.y)){
        let best=-Infinity;
        const previous=a.yaw;
        for(let j=0;j<16;j++){
          const yaw=desired+j*Math.PI/8,u=Math.sin(yaw),v=Math.cos(yaw);
          let range=0;
          for(let t=.36;t<=6;t+=.45){
            if(!valid(pos.x+t*u,pos.z+t*v,pos.y))break;
            range=t;
          }
          if(range<.35)continue;
          const score=range+Math.cos(yaw-desired)*(walking?2.8:5)+Math.cos(yaw-previous)*1.5;
          if(score>best){best=score;a.yaw=yaw;}
        }
        a.routeTime=walking?1.25:.44;
      }
      const u=Math.sin(a.yaw),v=Math.cos(a.yaw),step=Math.min(dt,.1)*speed;
      const busy=actors.some(b=>b!==a&&Math.hypot(pos.x+u*.5-b.root.position.x,pos.z+v*.5-b.root.position.z)<.66);
      if(!busy&&!(d<1.15&&!punch&&u*dx+v*dz>0)&&valid(pos.x+u*step,pos.z+v*step,pos.y)){
        travel=speed;pos.x+=u*step;pos.z+=v*step;
        if(!space)pos.y=T.MathUtils.damp(pos.y,data().getHeight(pos.x,pos.z),18,dt);
        a.blocked=0;
      }else if(busy&&(a.blocked=(a.blocked||0)+dt)>.75){
        a.yaw+=Math.PI*.5;a.blocked=0;a.routeTime=0;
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
