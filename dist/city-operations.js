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
     blocked=0;if(phase&&s.gear<0&&s.v>-.3)s.gear=1;phase='';return;
   }
   if(!phase){
     blocked=scan.lead?.gap<4&&scan.lead.speed<.35&&Math.abs(s.v)<.18&&scan.lane.escape&&cool<=0?blocked+dt:0;
     if(blocked<3||!free())return;
     phase='reverse';time=0;origin={x:s.x,z:s.z};blocked=0;
   }
   time+=dt;
   if(phase==='reverse'&&(time>2.7||Math.hypot(s.x-origin.x,s.z-origin.z)>2.3||!free()))phase='stop';
   if(phase==='stop'){
     if(s.v<-.12)return {steer:0,throttle:.7,brake:0,hand:false,assistedBrake:true};
     s.gear=1;phase='';cool=13;return {steer:0,throttle:0,brake:.55,hand:false,assistedBrake:true};
   }
   s.gear=-1;return {steer:0,throttle:s.v<-1.6?.2:0,brake:s.v>-1.35?.18:0,hand:false,assistedBrake:true};
 };
}

export function patrolUnit(scene,cast,course,message){
 let unit,officer,loading=false,disposed=false,returning=false,elapsed=0;
 function board(){
   if(unit)unit.officerOut=false;
   unit=null;returning=false;elapsed=0;
   if(officer)officer.root.visible=false;
 }
 function update(cars,p,wanted,dt){
   const distance=n=>Math.hypot(n.x-p.x,n.z-p.z);
   if(unit&&!cars.includes(unit))board();
   if(!unit&&wanted&&!p.airborne&&Math.abs(p.v)<5){
     const car=cars.find(n=>n.police&&!n.entering&&n.speed<3&&distance(n)<24&&Math.abs(n.y-p.road.y)<2);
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
     unit=car;unit.officerOut=true;officer.root.visible=true;
     officer.root.position.set(car.x+Math.cos(car.yaw)*1.5,car.y,car.z-Math.sin(car.yaw)*1.5);
     message('Police · Officer approaching',2);
   }
   if(!unit)return;
   elapsed+=dt;
   if(!wanted||distance(unit)>34||p.airborne||Math.abs(p.v)>7||elapsed>24)returning=true;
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
   officer.animate(dt,moved?speed:0,false,{reach:!returning&&d<2?.8:0});
 }
 return {update,dispose(){disposed=true;board();if(officer)cast.remove(officer);}};
}

// Segment versus an expanded vehicle footprint, including the distance between frames.
export function sweptHit(v,p,dt){
 const sin=Math.sin(v.yaw),cos=Math.cos(v.yaw),dx=p.x-v.x,dz=p.z-v.z;
 const speed=v.v??v.speed,along=dx*sin+dz*cos,half=(v.bodyLength||4.6)*.5+.21;
 return Math.abs(speed)>1.45&&Math.abs((v.road?.y??v.y)-p.y)<1.48&&
   Math.abs(dx*cos-dz*sin)<(v.bodyWidth||1.86)*.5+.24&&
   along>=Math.min(0,-speed*dt)-half&&along<=Math.max(0,-speed*dt)+half;
}
