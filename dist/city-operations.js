// Time in seconds, velocities in m/s. Keep ignition independent of the render rate.
export function ignition(car,forced=false){
 const ev=car.profile==='electric'&&!forced,crank=ev?.28:forced?1.46:car.profile==='truck'?1.18:.78;
 let age=0;
 return (s,dt)=>{
   age+=dt;
   const idle=car.idle||800;
   s.cranking=!ev&&age<crank;
   if(age<crank){
     s.rpm=ev?0:age<.12?0:225+45*Math.sin(age*31);
     s.throttle=0;s.gear=1;return true;
   }
   s.rpm=ev?idle:idle+Math.min(1050,idle*1.14)*Math.exp(-4*(age-crank));
   return age<crank+(ev?.06:.64);
 };
}

// Reverse only to create clearance for an available, legal passing lane.
export function escapeAssist(){
 let blocked=0,phase='',time=0,origin=null,cool=0;
 return (s,dt,scan,manual,free)=>{
   cool=Math.max(0,cool-dt);
   if(!manual&&phase&&(!scan?.lane||scan.lead?.signal||!scan.lane.escape))phase='stop';
   if(manual||!phase&&(!scan?.lane||scan.lead?.signal)||s.parked){
     blocked=0;if(phase&&s.gear<0){s.gear=1;s.reverseHold=0;cool=13;}phase='';return;
   }
   if(!phase){
     blocked=scan.lead?.gap<4&&scan.lead.speed<.35&&Math.abs(s.v)<.18&&scan.lane.escape&&cool<=0?blocked+dt:0;
     if(blocked<3||!free())return;
     phase='reverse';time=0;origin={x:s.x,z:s.z};blocked=0;
   }
   time+=dt;
   if(phase==='reverse'&&(time>2.7||Math.hypot(s.x-origin.x,s.z-origin.z)>2.3||!free()))phase='stop';
   if(phase==='stop'){
     if(s.v<-.12)return {steer:0,throttle:.7,brake:0,hand:false,assistedBrake:true,escapeReverse:true};
     s.gear=1;phase='';cool=13;return {steer:0,throttle:0,brake:.55,hand:false,assistedBrake:true};
   }
   s.gear=-1;return {steer:0,throttle:s.v<-1.6?.2:0,brake:s.v>-1.35?.18:0,hand:false,assistedBrake:true,escapeReverse:true};
 };
}

export function canSpot(course,n,p){
 if(!n||!p||p.airborne||p.inside)return false;
 const map=course.data?.usingSurvey?course.data.survey:course.data;
 const dx=p.x-n.x,dz=p.z-n.z,d=Math.hypot(dx,dz),y=n.y??0,dy=(p.road?.y??p.y??0)-y;
 if(!Number.isFinite(d)||d>85||Math.abs(dy)>3+d*.24||
   (d>2.4&&dx*Math.sin(n.yaw)+dz*Math.cos(n.yaw)<.42*d))return false;
 for(let s=.55;s<d;s+=.55){
   const t=s/d,x=n.x+dx*t,z=n.z+dz*t;
   if(map?.getCell?.(x,z)===5||map?.getHeight?.(x,z)>y+1.52+dy*t)return false;
 }
 return true;
}
export function decayWanted(heat,hiddenSeconds,visible,dt){
 return hiddenSeconds>24&&!visible?Math.max(0,heat-.16*dt):heat;
}
export function patrolUnit(scene,cast,course,message,arrest){
 let contact=0,stalled=0,unit,officer,loading=false,disposed=false,returning=false,elapsed=0;
 function board(){
   contact=stalled=0;if(unit)unit.officerOut=false;
   unit=null;returning=false;elapsed=0;
   if(officer)officer.root.visible=false;
 }
 function update(cars,p,wanted,dt){
   const distance=n=>Math.hypot(n.x-p.x,n.z-p.z);
   if(unit&&!cars.includes(unit))board();
   if(!unit&&wanted&&!p.airborne&&Math.abs(p.v)<5){
     const car=cars.find(n=>n.police&&!n.entering&&n.speed<3&&distance(n)<24&&canSpot(course,n,p)&&Math.abs(n.y-p.road.y)<2);
     if(!car)return;
     if(!officer){
       if(!loading){
         loading=true;
         cast.acquire().then(a=>{
           if(!a)return;
           if(disposed){cast.remove(a);return;}
           officer=a;a.root.name='Patrol officer';a.root.visible=false;a.fade.value=1;
           a.root.traverse(o=>{if(o.isMesh)for(const m of [].concat(o.material))m.color?.setHex(0x798ca9);});
           scene.add(a.root);
         }).catch(e=>console.warn('Patrol rig',e)).finally(()=>loading=false);
       }
       return;
     }
     const offset=(car.bodyWidth??1.92)/2+.9;
     const exit=[1,-1].map(side=>({x:car.x+Math.cos(car.yaw)*offset*side,z:car.z-Math.sin(car.yaw)*offset*side})).find(q=>
       [1,2,3,4,6,7].includes(course.data.getCell(q.x,q.z))&&Math.abs(course.data.getHeight(q.x,q.z)-car.y)<.48&&
       !course.blocked?.(q.x,q.z,car.yaw,{collisionWidth:.52,collisionLength:.52,roadY:car.y})&&
       !cars.some(c=>c!==car&&Math.hypot(c.x-q.x,c.z-q.z)<1.55));
     if(!exit)return;
     unit=car;unit.officerOut=true;officer.root.visible=true;
     officer.root.position.set(exit.x,car.y,exit.z);officer.root.rotation.y=car.yaw;
     message('Police · Officer approaching',2);
   }
   if(!unit)return;
   elapsed+=dt;
   if(!wanted||!inSight(p)&&elapsed>1.75||distance(unit)>34||p.airborne||Math.abs(p.v)>7||elapsed>24)returning=true;
   const q=officer.root.position,target=returning?unit:p,dx=target.x-q.x,dz=target.z-q.z,d=Math.hypot(dx,dz);
   if(returning&&(d<1.7||elapsed>36)){board();return;}
   const speed=d>1.6?Math.min(4.5,d*1.4):0,yaw=Math.atan2(dx,dz);
   officer.root.rotation.y=yaw;
   let moved=false;
   for(const offset of [0,.68,-.68]){
     const x=q.x+Math.sin(yaw+offset)*speed*dt,z=q.z+Math.cos(yaw+offset)*speed*dt;
     const y=course.data.getHeight(x,z);
     if(Math.abs(y-q.y)>.72||![1,2,3,4,6,7].includes(course.data.getCell(x,z)))continue;
     q.set(x,y,z);moved=true;break;
   }
   stalled=speed&&!moved?stalled+dt:0;
   if(stalled>1.8){if(returning){board();return;}returning=true;stalled=0;}
   contact=!returning&&p.onFoot&&d<1.68&&inSight(p)?contact+dt:0;
   if(contact>1.35&&arrest){arrest();returning=true;contact=0;}
   officer.animate(dt,moved?speed:0,false,{reach:!returning&&d<2?.8:0});
 }
 function inSight(p){return !!unit&&canSpot(course,{...officer.root.position,yaw:officer.root.rotation.y},p);}
 return {update,inSight,dispose(){disposed=true;board();if(officer)cast.remove(officer);}};
}

// Segment versus an expanded vehicle footprint, including the distance between frames.
export function sweptHit(v,p,dt){
 const sin=Math.sin(v.yaw),cos=Math.cos(v.yaw),dx=p.x-v.x,dz=p.z-v.z;
 const speed=v.v??v.speed,along=dx*sin+dz*cos,half=(v.bodyLength||4.6)*.5+.21;
 return Math.abs(speed)>1.45&&Math.abs((v.road?.y??v.y)-p.y)<1.48&&
   Math.abs(dx*cos-dz*sin)<(v.bodyWidth||1.86)*.5+.24&&
   along>=Math.min(0,-speed*dt)-half&&along<=Math.max(0,-speed*dt)+half;
}
