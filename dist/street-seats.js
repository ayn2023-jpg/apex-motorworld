import {Object3D,Vector3,MathUtils} from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {prepareDriver,drivers} from './on-foot.js';
import {drivePose} from './aim-rig.js';

// Keep just two additional rigs. A passenger keeps the same driver throughout the ride.
export function streetSeats(scene,disposeScene,course){
  const slots=[{index:2},{index:5}];
  let disposed=false,pending=false,nextStop=7;
  const cabin={body:new Object3D(),driver:new Vector3(),wheelCenter:new Vector3(),steeringAxis:new Vector3(0,-.3,.954).normalize()};
  const distance=(n,p)=>Math.hypot(n.x-p.x,n.z-p.z);
  function sidewalk(n){
    const c=Math.cos(n.yaw),s=Math.sin(n.yaw);
    for(let d=1.5;d<=3.6;d+=.3){
      const cell=course.data?.getCell?.(n.x+c*d,n.z-s*d);
      if(cell===3)return d+.15;
      if(cell!==2)break;
    }
    return 0;
  }
  function out(slot,n,dt,t,d,speed){
    const {actor}=slot,s=Math.sin(n.yaw),c=Math.cos(n.yaw);
    const x=n.bodyWidth*.21*(1-t)+t*d;
    actor.root.visible=true;
    actor.root.position.set(n.x+x*c-.15*s,n.y+.14*(1-t),n.z-x*s-.15*c);
    actor.root.rotation.set(0,n.yaw+Math.sign(speed||1)*t*1.57,0);
    actor.animate(dt,Math.abs(speed),false,{board:1-t});
  }
  async function load(slot){
    pending=true;
    try{
      const file=drivers[slot.index].file;
      const data=await new GLTFLoader().loadAsync(new URL('./assets/people/'+file+'.glb',import.meta.url).href);
      if(disposed){disposeScene(data.scene);return;}
      slot.actor=prepareDriver(slot.index,data);
      slot.actor.root.visible=false;scene.add(slot.actor.root);
    }catch(error){slot.failed=true;console.warn('Driver unavailable',error);}
    finally{pending=false;}
  }
  return {
    displace(n){
      const slot=slots.find(s=>s.car===n);
      if(slot){slot.flee={n,d:n.bodyWidth*.53+.56,age:0};slot.car=null;}
    },
    update(traffic,visual,state,active,passenger,dt,time){
      let used=false;
      for(const slot of slots)if(slot.actor)slot.actor.root.visible=false;
      for(const slot of slots)if(slot.car?.curbStop&&(!active||!traffic?.cars?.includes(slot.car)||distance(slot.car,state)>32)){
        slot.car.curbStop=false;slot.car=null;
      }
      if(!active)return;
      const nearby=traffic?.cars?.filter(n=>(n.seatVisible||n.entering)&&!n.kind&&!n.officerOut&&!n.curbStop&&distance(n,state)<28)
        .sort((a,b)=>Number(b.entering)-Number(a.entering)||distance(a,state)-distance(b,state))||[];
      if(passenger||nearby.length){
        const slot=slots.find(s=>!s.actor&&!s.failed);
        if(slot&&!pending)load(slot);
      }
      for(const slot of slots){
        const actor=slot.actor;
        if(!actor)continue;
        if(slot.flee){
          const f=slot.flee;
          f.age+=dt;
          if(f.age<5){
            const next=f.d+dt*3.65,c=Math.cos(f.n.yaw),s=Math.sin(f.n.yaw);
            const clear=[2,3,7].includes(course.data?.getCell?.(f.n.x+next*c,f.n.z-next*s));
            if(clear)f.d=next;
            out(slot,f.n,dt,1,f.d,clear?3.65:0);continue;
          }
          slot.flee=null;
        }
        if(!slot.car?.curbStop&&passenger&&!used){
          slot.car=passenger;actor.root.visible=true;drivePose(actor,visual,dt,time,passenger.id);used=true;continue;
        }
        if(!slot.car?.curbStop){
          const old=nearby.indexOf(slot.car);
          const keep=old>=0&&!nearby[0].entering&&distance(slot.car,state)<distance(nearby[0],state)+4;
          slot.car=nearby.splice(keep?old:0,1)[0];
        }
        const n=slot.car;
        if(!n)continue;
        if(time>nextStop&&!passenger&&!n.entering&&!n.turn&&!n.police&&!n.route?.highway&&n.speed<.12&&n.speed>=0){
          const d=sidewalk(n);
          if(d){n.curbStop=true;slot.start=time;slot.walk=d;nextStop=time+25;}
        }
        if(n.curbStop){
          const age=time-slot.start,u=Math.min(age,4.8-age);
          if(u>0){
            out(slot,n,dt,MathUtils.smoothstep(u,0,.78),Math.min(slot.walk,1.48+Math.max(0,u-.78)*1.55),
              u>.78&&u<2.1?(age<2.4?1.55:-1.55):0);
            continue;
          }
          n.curbStop=false;
        }
        if(n.exitProgress){out(slot,n,dt,n.exitProgress,n.bodyWidth*.53+.56,1.3);continue;}
        if(!n.entering&&n.seatFrame)n.seatFrame.decompose(cabin.body.position,cabin.body.quaternion,cabin.body.scale);
        else{
          cabin.body.position.set(n.x,n.y+.04,n.z);
          cabin.body.rotation.set(n.pitch||0,n.yaw,n.bank||0,'YXZ');
        }
        cabin.driver.set(n.bodyWidth*.21,(n.bodyHeight||1.48)-.31,-.15);
        cabin.wheelCenter.copy(cabin.driver);
        cabin.wheelCenter.y-=.34;cabin.wheelCenter.z+=.58;
        cabin.steeringAngle=(n.wheelAngle||0)*-5;
        actor.root.visible=true;
        drivePose(actor,cabin,dt,time,n.id);
      }
    },
    dispose(){disposed=true;for(const slot of slots)slot.actor?.dispose();}
  };
}
