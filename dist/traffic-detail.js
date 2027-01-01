import {cars} from './data.js';
import {tuneCar,trafficTune} from './tuning.js';
import {loadVehicleVisual} from './cars.js?v=38';

export function trafficSpec(n){
  const base=cars.find(c=>c.id===n.carId);
  if(!base)return;
  return tuneCar(base,n.trafficTune??trafficTune(n));
}

// Only upgrade sustained close encounters. Keep the instanced shell drawing
// until its replacement is ready and transfer ownership on entry, even mid-load.
export function trafficDetail(scene,retire,load=loadVehicleVisual){
  const cache=new Map(),failed=new WeakSet();
  let pending=false,next=0,candidate=null,since=0;
  const drop=(n,job)=>{
    cache.delete(n);n.nearVisual=null;
    job.abandoned=true;
    if(job.v)retire(job.v);
  };
  return {
    take(n){
      const job=cache.get(n);
      if(!job)return;
      cache.delete(n);n.nearVisual=null;
      return job.promise;
    },
    update(nearby,state,dt,time,scale,lights,camera){
      const limit=scale<.87?1:2;
      let pick=null;
      for(const n of nearby){
        const d=Math.hypot(n.x-state.x,n.z-state.z);
        if(!n.carId||n.entering||n.police||n.kind||failed.has(n)||d>14||Math.abs(n.speed)>15)continue;
        if(camera){
          const m=camera.matrixWorld.elements;
          if((n.x-m[12])*m[8]+(n.z-m[14])*m[10]>2)continue;
        }
        if(cache.has(n))continue;
        pick=n;break;
      }
      for(const [n,job] of cache){
        if(!nearby.includes(n)||Math.hypot(n.x-state.x,n.z-state.z)>22||n.police){
          drop(n,job);continue;
        }
        const v=job.v;
        if(!v||!n.seatFrame)continue;
        n.seatFrame.decompose(v.root.position,v.root.quaternion,v.root.scale);
        Object.assign(job.state,{v:n.speed,steer:n.renderSteer??n.wheelAngle??0,brake:Number(!!n.braking),signal:n.indicator,signalOn:n.indicatorOn});
        v.update(job.state,0,dt,time,{lights,rain:0});
      }
      if(pick!==candidate){candidate=pick;since=time;}
      if(!pick||pending||time<next||time-since<.84||Math.abs(state.v??0)>11||dt>.046||cache.has(pick))return;
      const spec=trafficSpec(pick);
      if(!spec)return;
      if(cache.size>=limit){
        const last=[...cache.keys()].sort((a,b)=>nearby.indexOf(b)-nearby.indexOf(a))[0];
        if(last.curbStop||nearby.indexOf(last)<nearby.indexOf(pick))return;
        drop(last,cache.get(last));
      }
      const job={state:{rotation:0,rpm:spec.idle,gear:1,throttle:0,roll:0,pitch:0,road:{},slip:0,lateral:0,patches:[],fuel:1,odometer:0}};
      cache.set(pick,job);pending=true;next=time+4;
      job.promise=load(spec,{cockpit:true});
      job.promise.then(v=>{
        if(job.abandoned){retire(v);return;}
        if(cache.get(pick)!==job)return;
        v.root.visible=false;scene.add(v.root);job.v=pick.nearVisual=v;
      },error=>{
        cache.delete(pick);failed.add(pick);console.warn('Traffic detail unavailable',error);
      }).finally(()=>{pending=false;});
    },
    dispose(){for(const [n,job] of cache)drop(n,job);}
  };
}
