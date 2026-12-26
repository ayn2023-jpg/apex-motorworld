// Bounded local navigation graph. Share only edges with a walkable midpoint.
export function crowd(scene,data,ox,oz){
 const B=BABYLON,V=B.Vector3,people=[],sources=new Map();
 let next=0,seed=73;
 const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
 function part(parent,color,x,y,z,w,h,d,round=false){
   const k=color+round;
   if(!sources.has(k)){
     const m=round?B.MeshBuilder.CreateSphere(k,{segments:5,diameter:1},scene):B.MeshBuilder.CreateBox(k,{},scene);
     m.material=new B.StandardMaterial(k,scene);m.material.diffuseColor=B.Color3.FromHexString(color);
     m.isVisible=false;sources.set(k,m);
   }
   const b=sources.get(k).createInstance('pedestrian');b.parent=parent;b.position.set(x,y,z);b.scaling.set(w,h,d);return b;
 }
 function actor(parent,x,z){
   const root=new B.TransformNode('resident',scene);root.parent=parent;
   const coat=['#386576','#A66A42','#372F40','#D1B889','#883842'][Math.floor(random()*5)];
   const head=part(root,random()<.5?'#AB7355':'#E0AF88',0,1.59,0,.22,.28,.236,true);
   part(root,'#272025',0,1.71,-.02,.235,.12,.25,true);
   part(root,coat,0,1.16,0,.416,.62,.26);
   const limbs=[];
   for(const side of [-1,1]){
     for(const leg of [true,false]){
       const pivot=new B.TransformNode('joint',scene);pivot.parent=root;pivot.position.set(side*(leg?.11:.25),leg?.89:1.4,0);
       part(pivot,leg?'#202938':coat,0,leg?-.4:-.29,0,leg?.16:.11,leg?.8:.58,.15);
       if(leg)part(pivot,'#191B22',0,-.835,.05,.17,.1,.27);
       else if(side===1&&random()<.42)part(pivot,'#8D6742',0,-.75,0,.13,.32,.36);
       limbs.push({pivot,sign:leg?side:-side});
     }
   }
   root.position.set(x-(parent?0:ox),0,z-(parent?0:oz));root.scaling.setAll(.89+random()*.2);
   return {root,head,limbs,x,z,phase:0,angle:random()*6.28,v:1+random()*.66,vx:0,vz:0,wait:0};
 }
 const cells=new Map();
 function valid(x,z){
   const i=Math.floor(x),j=Math.floor(z),k=i*131072+j;
   if(!cells.has(k)){
     if(cells.size>6000)cells.clear();
     const c=data.getCell(i+.5,j+.5);
     cells.set(k,c===3||c===4||c===1&&[1,-1].some(s=>data.getCell(i+s*3,j)===2||data.getCell(i,j+s*3)===2));
   }
   return cells.get(k);
 }
 const blood=globalThis.gtConfig?.split('|')[6]==='1';
 const drops=[];
 function strike(p,fx,fz,kick){
   let hit,range=kick?2.05:1.55;
   for(const a of people){
     const dx=a.x-p.x,dz=a.z-p.z,d=Math.hypot(dx,dz);
     if(d<range&&dx*fx+dz*fz>d*.72){hit=a;range=d}
   }
   if(!hit)return;
   hit.impact={fx,fz,t:0,kick};hit.wait=1;
   if(blood)for(let i=0;i<7;i++){
     const m=part(null,'#891D24',hit.root.position.x,hit.root.position.y+(kick?1:1.45),hit.root.position.z,.032,.032,.032,true);
     drops.push({m,v:new V(random()-.5,random()*1.4,random()-.5),life:.32});
   }
 }
 function update(p,t,cars){
   if(t<next)return;
   const dt=Math.min(.1,t-next+.05);next=t+.05;
   for(let i=drops.length-1;i>=0;i--){
     const d=drops[i];d.v.y-=9.8*dt;d.m.position.addInPlace(d.v.scale(dt));
     if((d.life-=dt)<=0){d.m.dispose();drops.splice(i,1)}
   }
   for(let i=people.length-1;i>=0;i--){
     const a=people[i];if(Math.hypot(a.x-p.x,a.z-p.z)>76){a.root.dispose();people.splice(i,1)}
   }
   for(let i=0;i<32&&people.length<32;i++){
     const x=p.x+random()*100-50,z=p.z+random()*100-50;
     if(Math.hypot(x-p.x,z-p.z)>9&&valid(x,z)&&!people.some(a=>Math.hypot(x-a.x,z-a.z)<2))people.push(actor(null,x,z));
   }
   for(const a of people){
     let vx=Math.sin(a.angle)*a.v,vz=Math.cos(a.angle)*a.v;
     const avoid=(b,r)=>{
       const dx=a.x-b.x,dz=a.z-b.z,d=Math.hypot(dx,dz);
       if(d<r&&d>.001){vx+=dx*(r-d)/d*1.6;vz+=dz*(r-d)/d*1.6}
     };
     for(const b of people)if(a!==b)avoid(b,1.18);
     avoid(p,p.v===undefined?1.5:3);
     for(const b of cars)if(Math.abs(b.x-a.x)<4)avoid(b,3.1);
     a.wait-=dt;
     if(random()<.001)a.wait=1+random()*3;
     if(a.wait>0)vx=vz=0;
     if(a.impact){
       const h=a.impact;h.t+=dt;
       const push=Math.max(0,1-3*h.t)*(h.kick?4:2);
       vx=h.fx*push;vz=h.fz*push;
       a.root.rotation.x=-Math.sin(Math.min(1,h.t/.7)*Math.PI)*(h.kick?.61:.34);
       if(h.t>=.7){a.root.rotation.x=0;a.impact=null}
     }
     const scale=Math.max(1,Math.hypot(vx,vz)/2.4);vx/=scale;vz/=scale;
     if(!valid(a.x+vx*.55,a.z+vz*.55)||!valid(a.x+vx*dt,a.z+vz*dt)){
       a.angle+=(random()<.5?-1:1)*(1+random());vx=vz=0;
     }
     a.vx=vx;a.vz=vz;a.x+=vx*dt;a.z+=vz*dt;
     a.root.position.set(a.x-ox,data.getHeight(a.x,a.z),a.z-oz);
     if(vx||vz){
       const diff=Math.atan2(vx,vz)-a.root.rotation.y;
       a.root.rotation.y+=Math.atan2(Math.sin(diff),Math.cos(diff))*.35;
     }
     a.phase+=Math.hypot(vx,vz)*dt*5;
     for(const l of a.limbs)l.pivot.rotation.x=l.sign*(vx||vz?.34:0)*Math.sin(a.phase);
     a.head.rotation.y=a.wait>0?.48*Math.sin(t*2):0;
   }
 }
 function attendant(group,side){
   const a=actor(group,-side*1.52,-4.63);a.root.rotation.y=side*.49;
   const observer=scene.onBeforeRenderObservable.add(()=>{
     const t=Date.now()*.001;
     a.head.rotation.y=.4*Math.sin(t*.85);a.limbs[1].pivot.rotation.x=-.7+.32*Math.cos(t*2);
   });
   group.onDisposeObservable.add(()=>scene.onBeforeRenderObservable.remove(observer));
 }
 return {people,update,attendant,strike};
}
