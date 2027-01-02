import {Object3D,Vector3,MathUtils,BufferGeometry,Float32BufferAttribute,BufferAttribute,MeshLambertMaterial,DoubleSide,InstancedMesh,Matrix4,DynamicDrawUsage} from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {prepareDriver,drivers} from './on-foot.js';
import {drivePose,cockpitArms} from './aim-rig.js';
import {rackFor,columnAngle} from './steering.js';
import {trafficDetail} from './traffic-detail.js';

// Distant occupants reuse six baked upper bodies, leaving animation time
// for the closest drivers. One instanced draw per outfit, no per-frame skinning.
async function seatedBatch(index){
  const response=await fetch(new URL('./assets/people/seat-'+index+'.bin',import.meta.url));
  if(!response.ok)throw Error('Driver LOD unavailable');
  const bytes=await response.arrayBuffer(),[count,size]=new Uint32Array(bytes,0,2);
  if(bytes.byteLength!==8+count*9+size*2||!count||size%3)throw Error('Invalid driver LOD');
  const geo=new BufferGeometry();
  geo.setAttribute('position',new Float32BufferAttribute(Float32Array.from(new Int16Array(bytes,8,count*3),v=>v/1000),3));
  geo.setIndex(new BufferAttribute(new Uint16Array(bytes,8+count*6,size),1));
  geo.setAttribute('color',new BufferAttribute(new Uint8Array(bytes,8+count*6+size*2,count*3),3,true));
  geo.computeVertexNormals();
  const batch=new InstancedMesh(geo,new MeshLambertMaterial({vertexColors:true,side:DoubleSide}),10);
  batch.count=0;batch.frustumCulled=false;batch.instanceMatrix.setUsage(DynamicDrawUsage);
  return batch;
}
export function streetSeats(scene,disposeScene,course,retire){
  const detail=retire?trafficDetail(scene,retire):null;
  const pose=new Matrix4(),offset=new Matrix4();
  let candidate=null,stable=0;
  const slots=[2,3,4,5,6,7].map(index=>({index}));
  const salt=Math.floor(Math.random()*6);
  const outfit=n=>slots[(n.id+salt)%slots.length];
  const disposeActor=slot=>{
    if(!slot.actor)return;
    const actor=slot.actor;
    cockpitArms(actor,false);
    for(const p of actor.cockpitParts??[]){p.arms.dispose();p.torso.dispose();}
    actor.root.removeFromParent();actor.dispose();disposeScene(actor.root);
    slot.actor=slot.car=null;
  };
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
    cockpitArms(actor,false);
    actor.root.visible=true;
    actor.root.position.set(n.x+x*c-.15*s,n.y+.14*(1-t),n.z-x*s-.15*c);
    actor.root.rotation.set(0,n.yaw+Math.sign(speed||1)*t*1.57,0);
    actor.animate(dt,Math.abs(speed),false,{board:1-t});
  }
  const batches=Promise.all(slots.map(slot=>seatedBatch(slot.index).then(batch=>{
      if(disposed){batch.geometry.dispose();batch.material.dispose();batch.dispose();return;}
      slot.batch=batch;scene.add(batch);
    }).catch(e=>console.warn('Traffic seat detail',e))));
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
    async preload(){
      await batches;
      if(!disposed&&!pending)await load(slots[0]);
    },
    take(n){return detail?.take(n);},
    displace(n){
      const slot=slots.find(s=>s.car===n);
      if(slot){slot.flee={n,d:n.bodyWidth*.53+.56,age:0};slot.car=null;}
    },
    update(traffic,visual,state,active,passenger,dt,time,scale=1,lights=false,camera){
      for(const slot of slots)if(slot.batch)slot.batch.count=0;
      let used=false;
      for(const slot of slots)if(slot.actor)slot.actor.root.visible=false;
      for(const slot of slots)if(slot.car?.curbStop&&(!active||!traffic?.cars?.includes(slot.car)||distance(slot.car,state)>32)){
        slot.car.curbStop=false;slot.car=null;
      }
      if(!active){detail?.dispose();return;}
      const nearby=traffic?.cars?.filter(n=>(n.seatVisible||n.entering)&&!n.kind&&!n.officerOut&&distance(n,state)<44)
        .sort((a,b)=>Number(b.entering)-Number(a.entering)||distance(a,state)-distance(b,state))||[];
      detail?.update(nearby,state,dt,time,scale,lights,camera);
      for(let i=nearby.length-1;i>=0;i--)if(nearby[i].curbStop)nearby.splice(i,1);
      // Stable identity across LOD changes. Bound full skins, and only evict
      // one for boarding when the passenger's particular driver is needed.
      if(!pending){
        const live=slots.filter(s=>s.actor);
        const wanted=passenger??nearby[0];
        const slot=live.length<2?[...(passenger?[passenger]:[]),...nearby].map(outfit).find(s=>!s.actor&&!s.failed)
          :wanted&&(passenger||wanted.entering)?outfit(wanted):null;
        // Keep the seated batch for passing traffic. Only promote a stable
        // close driver when there is spare frame time, or on entry.
        if(slot!==candidate){candidate=slot;stable=0;}
        if(Math.abs(state.v??0)<10&&dt<.043)stable+=dt;
        else stable=Math.max(0,stable-dt);
        if(slot&&!slot.failed&&!slot.actor&&(passenger||wanted?.entering||stable>.95)){
          const free=live.find(s=>!s.flee&&!s.car?.curbStop);
          if(live.length<2||free){if(live.length>=2)disposeActor(free);load(slot);}
        }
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
        if(!slot.car?.curbStop&&passenger&&!used&&outfit(passenger)===slot){
          slot.car=passenger;actor.root.visible=true;drivePose(actor,visual,dt,time,passenger.id);used=true;continue;
        }
        if(!slot.car?.curbStop){
          const old=nearby.indexOf(slot.car);
          const keep=old>=0&&!nearby[0].entering&&distance(slot.car,state)<distance(nearby[0],state)+4;
          const candidate=keep?old:nearby.findIndex(n=>outfit(n)===slot);
          slot.car=candidate<0?null:nearby.splice(candidate,1)[0];
        }
        const n=slot.car;
        if(!n)continue;
        const car=n.entryVisual??n.nearVisual;
        if(car?.doors?.some(d=>d.front&&d.side===1)&&time>nextStop&&!passenger&&!n.entering&&!n.turn&&!n.police&&!n.route?.highway&&n.speed<.12&&n.speed>=0){
          const d=sidewalk(n);
          if(d){n.curbStop=true;slot.start=time;slot.walk=d;nextStop=time+25;}
        }
        if(n.curbStop){
          const age=time-slot.start,u=Math.min(age,4.8-age);
          const door=car?.doors?.find(d=>d.front&&d.side===1);
          if(door)door.hinge.rotation.y=(door.swing??1)*MathUtils.smoothstep(u,0,.32)*(1-MathUtils.smoothstep(u,.91,1.32));
          if(u>0){
            out(slot,n,dt,MathUtils.smoothstep(u,.2,.91),Math.min(slot.walk,1.48+Math.max(0,u-.78)*1.55),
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
        cabin.steeringAngle=columnAngle(n.rack??=rackFor({id:n.carId}),n.renderSteer??n.wheelAngle);
        actor.root.visible=true;
        drivePose(actor,car??cabin,dt,time,n.id);
      }
      const batches=slots.filter(s=>s.batch);
      if(!batches.length)return;
      let remaining=Math.max(2,Math.round(10*scale*scale));
      for(const n of nearby){
        if(!n.seatVisible||!n.seatFrame||n.entering)continue;
        const b=outfit(n).batch;
        if(!b)continue;
        offset.makeTranslation(n.bodyWidth*.21,(n.bodyHeight||1.48)-.31,-.15);
        b.setMatrixAt(b.count++,pose.multiplyMatrices(n.seatFrame,offset));
        b.instanceMatrix.needsUpdate=true;
        if(--remaining===0)break;
      }
    },
    dispose(){disposed=true;detail?.dispose();for(const slot of slots){disposeActor(slot);if(slot.batch){slot.batch.removeFromParent();slot.batch.geometry.dispose();slot.batch.material.dispose();slot.batch.dispose();}}}
  };
}
