import {choose,plans} from './plans.js';
import {furniture} from './furnish.js';
// First-person exploration, in the local frame of the closest street entrance.
export function walking(scene,data,ox,oz,tiles,board,locals){
 const B=BABYLON, V=B.Vector3, key=globalThis.gtKey;
 const fill=furniture(scene,box);
 let preview=null,sitting=0;
 const palette=new Map(),near=new Map();
 let person,inside,chair,heading,speed=0,floor=1,target=1,lift='IDLE',clock=0,hint='';
 function box(parent,w,h,d,x,y,z,color){
   const b=B.MeshBuilder.CreateBox('fixture',{width:w,height:h,depth:d},scene);
   if(!palette.has(color)){
     const m=new B.StandardMaterial(color,scene);
     m.diffuseColor=B.Color3.FromHexString(color);if(color==='#395D70')m.alpha=.66;
     if(color==='#FFE3A7')m.emissiveColor=m.diffuseColor;
     palette.set(color,m);
   }
   b.material=palette.get(color);b.parent=parent;b.position.set(x,y,z);return b;
 }
 function room(a){
   const root=new B.TransformNode('entry',scene);
   root.position.set(a.x-ox,a.y,a.z-oz);root.rotation.y=Math.atan2(a.nx,a.nz);
   const glass=box(root,2,2.55,.06,0,1.27,0,'#395D70');
   box(glass,.05,.65,.09,.8,0,.07,'#FFE3A7');
   const r={root,glass,open:0};
   build(r,a,1);return r;
 }
 function build(r,a,n){
   r.content?.dispose();
   const group=r.content=new B.TransformNode('floor',scene);
   group.parent=r.root;group.position.y=(n-1)*3.25;
   let seed=n;
   for(const ch of String(a.id))seed=(Math.imul(seed,31)+ch.charCodeAt(0))>>>0;
   const index=inside===a&&preview!==null?preview:choose(a,n);
   const wall=plans[index].wall;
   box(group,5,.1,6,0,-.05,-3,'#644B40');
   box(group,5,.1,6,0,2.78,-3,'#DBD7CA');
   for(const side of [-1,1]){
     box(group,.1,2.8,6,2.45*side,1.4,-3,wall);
     box(group,1.5,2.8,.1,1.75*side,1.4,-.09,wall);
   }
   if(n>1)box(group,2,2.8,.1,0,1.4,-.09,wall);
   box(group,5,2.8,.1,0,1.4,-5.95,wall);

   r.light=new B.PointLight('light_socket',new V(0,2.35,-3),scene);
   r.light.parent=group;r.light.range=5;r.light.intensity=1.2;
   const side=seed%2?1:-1;
   fill(r,index,a.id+'/'+n);
   if(['shop','civic','office','dining','cafe'].includes(r.plan.category))locals.attendant(group,index%2?1:-1);
   r.panels=[];
   if(a.levels>=3)for(const s of [-1,1]){
     const panel=box(group,.85,2.35,.1,s*.43,1.18,-5.78,'#515E68');
     r.panels.push(panel);
   }
 }
 function local(a,x,z){return [(x-a.x)*a.nz-(z-a.z)*a.nx,(x-a.x)*a.nx+(z-a.z)*a.nz]}
 function visit(a,u,v){
   person.x=a.x+u*a.nz+v*a.nx;person.z=a.z-u*a.nx+v*a.nz;
 }
 function update(s,dt,tap,camera){
   const transition=board.update(s,person,heading,dt,tap,camera,inside);
   if(transition?.done){person=transition.person;heading=s.yaw;speed=0}
   if(board.busy)return transition.message;
   const p=person||s;
   let closest,dist=Infinity;
   for(const tile of tiles.values())for(const a of tile.doors||[]){
     const d=Math.hypot(a.x-p.x,a.z-p.z);
     if(person&&d<25&&!near.has(a))near.set(a,room(a));
     if(d<dist){dist=d;closest=a}
   }
   for(const [a,r] of near){
     const d=Math.hypot(a.x-p.x,a.z-p.z);
     if((!person||d>26)&&inside!==a){r.root.dispose();near.delete(a);continue}
     if(d<9||a===inside)r.tick(dt);
     r.open+=((person&&floor===1&&d<2.7?1:0)-r.open)*Math.min(1,dt*9);
     r.glass.position.x=-2.12*r.open;
   }
   if(!person)return '';
   const a=inside||closest,r=near.get(a),use=tap(69);
   heading+=(+key(37)-key(39))*dt*2.4;
   const fx=Math.sin(heading),fz=Math.cos(heading);
   let u=0,v=0;
   if(a)[u,v]=local(a,p.x,p.z);
   hint=transition?.message||'WASD walk | arrows turn | F / X by car';
   if(inside){
     const pgUp=tap(33),pgDown=tap(34),home=tap(36);
     if(!chair&&lift==='IDLE'&&(pgUp||pgDown||home)){
       preview=home?null:((preview??choose(a,floor))+(pgUp?1:-1)+plans.length)%plans.length;
       build(r,a,floor);visit(a,0,-2);u=0;v=-2;
     }
     hint=r.plan.name+' | Floor '+floor+' | PgUp/Dn browse';
     const nearSocket=r.sockets.map(s=>({s,d:Math.hypot(u-s.x,v-s.z)})).sort((a,b)=>a.d-b.d)[0];
     if(chair){
       hint+=' | E stand';
       if(use){visit(a,Math.sign(chair.x)*.78,chair.z);chair=null}
     }else if(a.levels>=3&&v< -4.25&&Math.abs(u)<1){
       hint+=' | E elevator';
       if(use&&lift==='IDLE'){lift='SELECT';target=floor}
       else if(lift==='SELECT'){
         target=Math.min(a.levels,Math.max(1,target+tap(38)-tap(40)));
         hint='Up / Down choose '+target+' | E confirm';
         if(use){lift='DOORS_CLOSING';clock=.55}
       }else if(lift!=='IDLE'){
         hint=lift+' | '+target;clock-=dt;
         if(clock<=0){
           if(lift==='DOORS_CLOSING'){lift='MOVING';clock=.5+.16*Math.abs(target-floor)}
           else if(lift==='MOVING'){preview=null;floor=target;build(r,a,floor);lift='DOORS_OPENING';clock=.55}
           else lift='IDLE';
         }
       }
       const open=lift==='SELECT'?1:lift==='DOORS_CLOSING'?clock/.55:lift==='DOORS_OPENING'?1-clock/.55:0;
       r.panels.forEach((b,i)=>b.position.x=(i?1:-1)*(.43+.8*open));
     }else if(nearSocket?.d<1.65){
       const s=nearSocket.s;hint+=' | E '+s.label;
       if(use){
         if(s.kind==='seat_socket'){
           chair=s;visit(a,s.x,s.z);heading=Math.atan2(-Math.sign(s.x)*a.nz,Math.sign(s.x)*a.nx);
         }else s.use();
       }
     }
   }
   const f=+key(87)-key(83),l=+key(65)-key(68);
   speed+=((f||l?(key(16)?5:2.55):0)-speed)*Math.min(1,dt*10);
   if(!chair&&lift==='IDLE'){
     const step=speed*dt/Math.max(1,Math.hypot(f,l));
     const x=p.x+(fx*f+fz*l)*step,z=p.z+(fz*f-fx*l)*step;
     if(r)[u,v]=local(a,x,z);
     const pass=r&&floor===1&&Math.abs(u)<.78&&r.open>.83&&v<1.6&&v>-.65;
     if(inside){
       if(pass&&v>0){inside=null;visit(a,u,v);if(preview!==null){preview=null;build(r,a,1)}}
       else if(v> -5.3&&(v<-.35||pass)&&Math.abs(u)<2.1){
         const hit=r.objects.find(o=>Math.abs(u-o.x)<o.d/2+.23&&Math.abs(v-o.z)<o.w/2+.23);
         if(hit)hit.bump?.();else visit(a,u,v);
       }
     }else if(pass){if(v<=0)inside=a;visit(a,u,v)}
     else if(![0,5,10].includes(data.getCell(x,z))&&!(r&&Math.abs(u)<2.5&&v<.28&&v>-.6)){p.x=x;p.z=z}
   }
   const y=inside?inside.y+(floor-1)*3.25:data.getHeight(p.x,p.z);
   sitting+=((chair?1.68-chair.height:0)-sitting)*Math.min(1,dt*8);
   camera.position.set(p.x-ox,y+1.68-sitting,p.z-oz);
   camera.setTarget(camera.position.add(new V(fx,-.12,fz)));
   return hint;
 }
 return {update,get person(){return person||board.busy}};
}
