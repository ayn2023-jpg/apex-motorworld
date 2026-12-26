// All sockets use the vehicle frame (+Z forward, meters).
export function boarding(scene,driver,car,data,traffic,ox,oz){
 const B=BABYLON,V=B.Vector3,clamp=t=>Math.min(1,Math.max(0,t)),ease=t=>clamp(t)**2*(3-2*clamp(t));
 const tall=!!car.commercial||/van|titan|suv/i.test(car.id),low=/sport|lotus|c44|supercar/i.test(car.id);
 const half=tall?1.14:.94,seat=tall?1.42:low?.78:1.02,z=car.commercial?car.commercial==='bus'?4.2:1.55:.18;
 const doors=[];
 function socket(parent,name,x,y,z){
   const node=new B.TransformNode(name,scene);node.parent=parent;node.position.set(x,y,z);return node;
 }
 const nodes=driver.getDescendants();
 for(const side of [1,-1]){
   const label=side===1?'FL':'FR';
   const hinge=socket(driver,'door_'+label.toLowerCase(),side*half,seat-.19,z+.57);
   const handle=socket(hinge,'door_handle_socket',side*.03,0,-.89);
   const pull=socket(hinge,'door_pull_socket',-side*.13,-.05,-.69);
   const chair=socket(driver,'seat_socket',side*.39,seat,z);
   if(car.id==='tesla-model-x'){
     const group=nodes.filter(n=>/door/i.test(n.name)&&n.name.endsWith('_'+label)&&!n.name.includes('Controller'));
     const panel=group.find(n=>n.name==='Door_'+label);
     if(panel){
       const bounds=panel.getHierarchyBoundingVectors(true);
       if(Number.isFinite(bounds.max.z)){
         hinge.position.x=(bounds.min.x+bounds.max.x)/2;
         hinge.position.z=bounds.max.z;
       }
       for(const part of group)if(group.indexOf(part.parent)<0)part.setParent(hinge);
     }
   }
   doors.push({hinge,handle,pull,chair,side:Math.sign(hinge.position.x)||side,angle:0,velocity:0});
 }
 doors.sort((a,b)=>b.side-a.side);
 const wheel=socket(driver,'steering_wheel_socket',.39,seat-.21,z+.45);
 let job;
 const arm=new B.TransformNode('reach',scene);arm.setEnabled(false);
 const skin=new B.StandardMaterial('hand',scene),coat=new B.StandardMaterial('sleeve',scene);
 skin.diffuseColor=B.Color3.FromHexString('#B78160');coat.diffuseColor=B.Color3.FromHexString('#233750');
 const bones=[0,1,2].map(i=>{
   const m=B.MeshBuilder.CreateSphere(i===2?'hand':'sleeve',{segments:6,diameter:1},scene);
   m.parent=arm;m.material=i===2?skin:coat;return m;
 });
 function reach(a,b){
   const delta=b.subtract(a),len=Math.min(.71,delta.length()),dir=delta.normalize();
   const elbow=a.add(dir.scale(len*.5)).add(V.Cross(dir,V.Cross(V.Down(),dir)).normalize().scale(Math.sqrt(.36**2-len*len*.25)));
   const hand=a.add(dir.scale(len));bones[2].position.copyFrom(hand);bones[2].scaling.set(.102,.1,.14);
   for(const [i,start,end] of [[0,a,elbow],[1,elbow,hand]]){
     const m=bones[i];m.position.copyFrom(V.Center(start,end));m.scaling.set(.115,.115,V.Distance(start,end)+.07);m.lookAt(end);
   }
 }
 function update(s,person,heading,dt,tap,camera,inside){
   wheel.rotation.z=-s.steer*2.5;
   const f=new V(Math.sin(s.yaw),0,Math.cos(s.yaw)),r=new V(f.z,0,-f.x);
   const pos=driver.position,request=tap(70)||tap(88);
   if(!job&&request&&!inside){
     if(Math.abs(s.v)>2.235)return {message:'Slow below 5 mph to exit'};
     for(const d of doors){
       const out=pos.add(r.scale(d.side*(half+.88))).add(f.scale(z-.36));
       const x=out.x+ox,z0=out.z+oz;
       if(person&&Math.hypot(x-person.x,z0-person.z)>3.8)continue;
       if([0,5,10].includes(data.getCell(x,z0))||Math.abs(data.getHeight(x,z0)-pos.y)>.65||
          traffic().some(n=>Math.hypot(n.x-x,n.z-z0)<2.4))continue;
       out.y=data.getHeight(x,z0)+1.63;
       job={d,out,enter:!!person,t:0,start:person?new V(person.x-ox,data.getHeight(person.x,person.z)+1.63,person.z-oz):null};
       break;
     }
     if(!job)return {message:person?'Approach a clear front door':'No clear exit'};
   }
   if(!job)return;
   const {d,out,enter,start}=job;
   job.t+=dt;
   const t=job.t,move=tall?1.12:.84,begin=enter?.72:.42,end=begin+move;
   const target=t>=(enter?.3:0)&&t<end?1.134:0;
   for(let left=dt;left>0;left-=.008){
     const h=Math.min(left,.008);
     d.velocity+=((target-d.angle)*145-18*d.velocity)*h;
     d.angle=Math.max(0,Math.min(1.16,d.angle+h*d.velocity));
   }
   d.hinge.rotation.y=-d.side*d.angle;
   for(const n of [d.hinge,d.handle,d.pull,d.chair])n.computeWorldMatrix(true);
   const q=ease((t-begin)/move),mix=enter?q:1-q;
   const seated=d.chair.getAbsolutePosition().clone();
   if(d.side<0)seated.addInPlace(r.scale(.78*ease((mix-.65)/.35)));
   const eye=V.Lerp(enter?V.Lerp(start,out,ease(t/.34)):out,seated,mix);
   eye.y+=Math.sin(mix*Math.PI)*(tall?.16:low?-.24:-.12);
   const handle=(mix>.5?d.pull:d.handle).getAbsolutePosition();
   const grabbing=ease((t-(enter?.19:0))/.18)*(1-ease((t-end-.08)/.29));
   camera.position.copyFrom(eye);
   camera.setTarget(V.Lerp(eye.add(f),handle,grabbing*.72));
   arm.setEnabled(grabbing>.2);
   if(grabbing>.2)reach(eye.add(new V(0,-.26,0)).add(r.scale((.5-mix)*.32*d.side)),handle);
   if(t>end+.51){
     d.hinge.rotation.y=d.angle=d.velocity=0;job=null;arm.setEnabled(false);
     return {done:true,person:enter?null:{x:out.x+ox,z:out.z+oz}};
   }
   return {message:enter?'Boarding':'Stepping out'};
 }
 return {update,get busy(){return !!job}};
}
