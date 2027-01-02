import {placeModel,tabletop,clearSpace} from './city-models.js';
import * as THREE from './vendor/three.module.js';
import {plans} from './room-plans.js';

const models={};
let pending;
export function prepareFurniture(){
  return pending??=loadFurniture().catch(error=>{pending=null;throw error});
}
async function read(file){
  const response=await fetch(new URL('./assets/interiors/'+file,import.meta.url));
  if(!response.ok)throw Error('Missing furniture library '+file);
  return file.endsWith('.gz')?new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json():response.json();
}
let stocked=false,food=[],chairs=[],decor=[],dishes=[],storage=[];
async function readLibrary(){
 if(typeof Worker==='function'){
   let worker,timer;
   try{
     worker=new Worker(new URL('./furniture-worker.js',import.meta.url),{type:'module'});
     return await new Promise((resolve,reject)=>{
       timer=setTimeout(()=>reject(Error('Furniture decode timed out')),30000);
       worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve([data.base,data.props]);
       worker.onerror=e=>{e.preventDefault();reject(Error(e.message));};
       worker.onmessageerror=()=>reject(Error('Furniture transfer failed'));
       worker.postMessage('start');
     });
   }catch(error){console.warn('Furniture worker unavailable',error.message);}
   finally{clearTimeout(timer);worker?.terminate();}
 }
 return Promise.all([read('furniture.json'),read('props.gz')]);
}
async function loadFurniture(){
 if(stocked)return;
 const [base,pack]=await readLibrary();
 Object.assign(models,base);
 Object.assign(models,pack);
 const names=Object.keys(pack);
 food=names.filter(k=>k.startsWith('kenney-food-kit_')||k.includes('_food_'));
 chairs=names.filter(k=>/_(chair|armchair|sofa|couch|office_chair|stool)/.test(k));
 decor=names.filter(k=>/_(book_set|book_single|cactus|vase|plant|pictureframe_standing|lamp_table)/.test(k));
 dishes=names.filter(k=>/_(plate|bowl|pot_|pan_|stew_|cuttingboard|mustard|menu|ketchup)/.test(k));
 storage=names.filter(k=>/_(cabinet|closet|book_case|shelf_[ab]|bookcase|night_stand|short_closet)/.test(k));
 stocked=true;
}
const aliases={booth:'loungeSofa',cinema:'cabinetTelevisionDoors',register:'kitchenBar',coffee:'kitchenCabinet',trading:'desk',oven:'kitchenStove',cooler:'kitchenFridge',jukebox:'cabinetTelevision',arcade:'kitchenCabinet',vanity:'bathroomSink',atm:'kitchenCabinet',workbench:'table',gallery:'bookcaseOpenLow',weights:'bench'};
export function furniture(box,material,library,state){
 function asset(key){
   if(library.has(key))return library.get(key);
   const meshes=models[key].parts.map(a=>{
     const geo=new THREE.BufferGeometry();
     if(a.p instanceof Float32Array){
       geo.setAttribute('position',new THREE.BufferAttribute(a.p,3));
       geo.setAttribute('normal',new THREE.BufferAttribute(a.n,3,true));
       geo.setAttribute('color',new THREE.BufferAttribute(a.c,3));
       geo.setIndex(new THREE.BufferAttribute(a.idx,1));
       return {geo,name:a.name};
     }
     geo.setAttribute('position',new THREE.BufferAttribute(Float32Array.from(a.p,x=>x/1000),3));
     geo.setAttribute('normal',new THREE.BufferAttribute(new Int8Array(a.n),3,true));
     const linear=new Float32Array(a.c.length),rgb=new THREE.Color();
     for(let i=0;i<a.c.length;i+=3)rgb.setRGB(a.c[i]/255,a.c[i+1]/255,a.c[i+2]/255,THREE.SRGBColorSpace).toArray(linear,i);
     geo.setAttribute('color',new THREE.BufferAttribute(linear,3));
     geo.setIndex(a.idx);
     return {geo,name:a.name};
   });
   library.set(key,meshes);return meshes;
 }
 return function fill(r,index,id){
   let random=index+31;for(const c of id)random=(Math.imul(random,31)+c.charCodeAt(0))>>>0;
   function pick(pool){random=(Math.imul(1664525,random)+1013904223)>>>0;return pool[random%pool.length]}
   const plan=r.apartment?{...plans[index],focus:'cabinetTelevision',seat:['loungeSofa','loungeDesignSofa','loungeSofaLong'][index%3],top:index%2?'televisionVintage':'televisionModern',rear:'lampRoundFloor'}:plans[index],g=r.content,side=index%2?1:-1;
   const sockets=[],objects=[],ticks=[];
   r.portables=[];
   r.plan=plan;r.sockets=sockets;r.objects=objects;r.tick=dt=>{for(const fn of ticks)fn(dt)};
   function item(type,x,z,span=1.24,depth=1.02,y=0,angle=-Math.sign(x)*Math.PI/2,vertical=1,limit=2.58){
     const key=aliases[type]||type,m=models[key],node=new THREE.Group();
     const [w,h,d]=m.size.map(n=>n/1000);
     let scale=Math.min(span/w,depth/d,vertical,limit/h);
     g.add(node);node.name=type;node.position.set(x,y,z);node.rotation.y=angle;node.scale.setScalar(scale);
     if(!/^rug|^mat/i.test(type)){
       const anchored=/kitchen|chair|bed|table|cabinet|toilet|bath|shelf|bench|lounge|door|sofa/i.test(type);
       clearSpace(g,node,{x:w,y:h,z:d},id,anchored);
       x=node.position.x;z=node.position.z;angle=node.rotation.y;scale=node.scale.x;
     }
     const o={node,x,z,w:w*scale,h:h*scale,d:d*scale,type};
     for(const src of asset(key)){
       const b=new THREE.Mesh(src.geo,material);b.name=src.name;
       if(/^door/i.test(src.name)){
         const pivot=new THREE.Group();pivot.position.set(-w*.46,0,d*.4);
         b.position.copy(pivot.position).negate();pivot.add(b);node.add(pivot);
         (o.doors??=[]).push(pivot);
       }else node.add(b);
     }
     if(node.parent&&!y&&Math.abs(x)>1)objects.push(o);
     if(o.doors&&key.startsWith('kitchenFridge')){
       const sw=toggle(x,z,'fridge',false);
       ticks.push(dt=>o.doors.forEach(b=>b.rotation.y+=((sw.on?-1.24:0)-b.rotation.y)*Math.min(1,dt*9)));
     }
     if(node.parent&&(/^(chair|lounge|stool|bed|bench|booth)/.test(type)||chairs.includes(type))){
       sockets.push({kind:'seat_socket',angle,label:type.startsWith('bed')?'rest':'sit',x,z,height:type.startsWith('stool')?1.42:1.13});
     }
     return o;
   }
   function toggle(x,z,label,initial=true){
     const k=id+'/'+index+'/'+sockets.length;
     const sw={kind:label==='lights'?'light_socket':'use_socket',x,z,label,on:state.get(k)??initial,
       use(){this.on=!this.on;state.set(k,this.on)}};
     sockets.push(sw);return sw;
   }
   function screen(x,z,y,w,h,label){
     const sw=toggle(x,z,label);
     const pad=box(g,.08,h+.09,w+.09,x,y,z,'#101621');
     const mat=new THREE.ShaderMaterial({side:THREE.DoubleSide,uniforms:{time:{value:0}},
       vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
       fragmentShader:`precision highp float;varying vec2 v;uniform float time;void main(){
       float p=v.x+time*.022;float roof=.16+.42*fract(sin(floor(p*25.)*34.1)*134.);
       vec3 col=mix(vec3(.98,.46,.27),vec3(.06,.13,.42),v.y);
       if(length((v-vec2(.66,.65))*vec2(1.7,1.))<.135)col=vec3(1.,.91,.68);
       if(v.y<roof){col=vec3(.03,.065,.16);if(fract(p*100.)<.4&&fract(v.y*40.)<.5)col=vec3(.92,.74,.42);}
       gl_FragColor=vec4(col,1.);}`});
     const panel=new THREE.Mesh(new THREE.PlaneGeometry(w,h),mat);
     g.add(panel);panel.position.set(x-Math.sign(x)*.048,y,z);panel.rotation.y=Math.PI/2;
     panel.userData.screen=true;
     ticks.push(dt=>{panel.visible=sw.on;if(sw.on)mat.uniforms.time.value+=dt});
   }
   if(r.apartment){
     item('bedDouble',1.35,-6.77,2.2,1.63);
     item('toilet',-1.92,-6.05,.86,.83);
     item('bathtub',-1.59,-7.51,1.95,1.06,0,0);
     item('bathroomSink',-.75,-5.9,.81,.62,0,0);
     item('rugRectangle',0,-3.2,1.55,1.87,0,0);
     item('kitchenStove',-.65,-.69,.75,.68,0,Math.PI);
     item('kitchenFridge',.45,-.7,.78,.74,0,Math.PI);
     item('bookcaseOpen',1.45,-.56,1.05,.65,0,Math.PI);

   }
   const x=1.82*side,z=-2.98;
   const home=plan.category==='home',dining=['cafe','dining','shop','nightlife'].includes(plan.category);
   const extra=stocked&&random%3===0&&/^chair/.test(plan.seat);
   const station=plan.name==='Firehouse'||plan.name==='Auto repair garage';
   const seat=item(extra?pick(chairs):plan.seat,x,z,2.24,1.08,0,-side*Math.PI/2,extra?3:1,1.12);
   const big=plan.focus==='cinema';
   const focus=item(plan.focus,-x,z,2.19,1.07,0,side*Math.PI/2,big?1.4:1);
   const front=item(r.apartment?'kitchenCabinet':stocked&&home?'kaykit-restaurant-bits_kitchencounter_sink':plan.front,-x,-1.03,1.23,1.04,0,side*Math.PI/2,1,home?.95:2.42);
   if(r.apartment)placeModel(g,'kitchen_microwave',front.x,front.z,.53,front.h,side*Math.PI/2);
   const rear=plan.category==='penthouse'?item(plan.rear,x,-4.93,1.25,1.06):station?null:item(stocked&&plan.rear.startsWith('bookcase')?pick(storage):plan.rear,x,-4.93,1.25,1.06);
   const desk=/desk|workbench|trading|table|kitchenBar|coffee|register|cabinetTelevision/.test(plan.focus)&&!big;
   const shelf=desk||station?focus:item(index%2?'sideTable':'sideTableDrawers',-x,-4.86,1.06,.98);
   const top=item(plan.top,shelf.x,shelf.z,Math.min(1.12,shelf.w),.62,shelf.h,side*Math.PI/2);
   const art=plan.focus==='gallery';
   if(plan.seat==='booth'){
     for(let j=-4;j<=4;j++)box(g,.14,.74,.196,side*2.16,.74,z+j*.21,'#822E35');
   }
   if(plan.top==='computerScreen'||plan.top.startsWith('television')){
     screen(shelf.x-Math.sign(shelf.x)*(top.d*.5+.015),shelf.z,shelf.h+top.h*.59,top.w*.92,top.h*.68,plan.top==='computerScreen'?'PC':'TV');
   }
   if(plan.focus==='jukebox'||plan.focus==='arcade'){
     for(const s of [-1,1])box(g,.19,1.76,.075,-side*2.24,.89,z+s*.58,'#FFE3A7');
   }
   if(plan.focus==='oven'){
     const sw=toggle(-x,z,'oven',false);
     const fire=box(g,.04,.22,.44,-side*(1.79-focus.d/2),.4,z,'#FFE3A7');
     ticks.push(()=>fire.visible=sw.on);
   }
   if(big)screen(-side*2.31,z,1.59,2.94,1.65,'cinema TV');
   if(/arcade|atm|jukebox|vanity|trading/.test(plan.focus))
     screen(-side*2.25,z,1.54,1.02,.63,plan.focus);
   if(stocked){
     if(r.apartment){
       item('kitchenCabinetUpperDouble',-.64,-.31,1.04,.45,1.65,Math.PI);
       box(g,2.45,2.41,.10,-.08,1.205,-.06,'#e1dacf');
     }else if(home||dining){
       const counter=item(home?'kaykit-restaurant-bits_stove_multi_decorated':'kaykit-restaurant-bits_kitchencounter_straight_a_decorated',x,-1.02,1.23,.99,0,-side*Math.PI/2,1,1.15);
       if(home)item('kitchenCabinetUpperDouble',-side*2.17,-1.02,1.12,.43,1.62,side*Math.PI/2);
       for(const i of [0,2])r.portables.push(item(pick(i===0?dishes:food),x-side*.23,-1.31+i*.29,.25,.28,counter.h,0,2,.26));
       tabletop(r,g,'dining',id,x-side*.23,-1.02,counter.h,.22);
       if(home)item('kitchenCabinetUpper',side*2.18,-1,.97,.4,1.78);
     }else if(!station&&!['shop','industrial'].includes(plan.category))item(pick(decor),x,-1.04,.72,.73,0,0,1.5,1.24);
     if(plan.focus!=='cooler'&&shelf.h<1.4){
       const pool=dining||home||plan.category==='hotel'?food:decor;
       r.portables.push(item(pick(pool),shelf.x+side*.17,shelf.z-shelf.w*.37,Math.min(.19,shelf.w*.19),.22,shelf.h,0,2,.24));
       tabletop(r,g,home?'home':dining?'dining':plan.category,id,shelf.x+side*.17,shelf.z+shelf.w*.37,shelf.h,.21);
     }
     if(!station&&(plan.category==='shop'||plan.category==='industrial'))
       for(let j=0;j<2;j++)item('kaykit-restaurant-bits_crate_'+pick(['carrots','onions','ham','tomatoes','cheese','potatoes']),x,-1,.66,.65,j*.32,0,1,.32);
     if(station){
       for(const s of [-1,1]){
         box(g,.13,2.5,.2,2.29*s,1.25,-.32,'#B62119');
         box(g,.085,.012,4.65,1.12*s,.015,-2.72,'#F8C34A');
       }
       for(let i=0;i<3;i++){
         box(g,.34,1.8,.37,-side*2.15,.9,-4.56-i*.4,'#AB261A');
         box(g,.05,.06,.1,-side*1.96,.97,-4.56-i*.4,'#E9CA8E');
       }
       item('bench',side*1.77,-1.06,1.18,.72);
       box(g,3.85,.12,.22,0,2.61,-.34,'#B62119');
     }
   }
   if(plan.focus==='register')item('computerScreen',-x,z+.44,.45,.38,focus.h);
   if(plan.focus==='weights')for(let i=0;i<5;i++)box(g,.22,.14,.16,-x,focus.h+.07,z+(i-2)*.22,'#20272D');
   if(plan.focus==='trading')item('computerKeyboard',-side*1.53,z,.62,.21,focus.h+.01);
   if(plan.focus==='cooler')box(g,.04,1.22,.66,-side*1.49,1,z,'#395D70');
   if(plan.top==='kitchenCoffeeMachine'||plan.focus==='coffee'){
     const brew=toggle(-x,shelf.z,'coffee',false);
     const cup=box(g,.1,.13,.1,-side*1.56,shelf.h+.065,shelf.z+.18,'#EEE5DC');
     ticks.push(()=>cup.visible=brew.on);
   }
   if(/washer|dryer/.test(plan.focus)){
     const sw=toggle(-x,z,'laundry',false);
     const stripe=box(g,.04,.24,.036,-side*1.45,.48,z,'#CCDDE9');
     ticks.push(dt=>{if(sw.on)stripe.rotation.x+=dt*5});
   }
   if(plan.top==='books'||plan.top==='cardboardBoxOpen'){
     let speed=0;
     top.bump=()=>{speed=.68};
     ticks.push(dt=>{if(speed||top.node.position.y>shelf.h){
       speed-=dt*5;top.node.position.y=Math.max(shelf.h,top.node.position.y+speed*dt);
       if(top.node.position.y===shelf.h)speed=0;
     }});
     shelf.bump=top.bump;
   }
   item(['rugRounded','rugRound','rugRectangle','rugSquare'][index%4],0,-3,2.25,2.1,.005,0,1.3);
   if(!stocked)item('plantSmall'+(index%3+1),x,-.88,1,.84);
   const lights=toggle(side*1.16,-.54,'lights');
   box(g,.15,.23,.06,side*1.16,1.25,-.18,'#E5E3CF');
   const lamp=item(plan.light==='sconce'&&!r.apartment?'lampWall':'lampSquareCeiling',0,-3,.94,.78,2.42,0);
   if(r.apartment){
     box(g,.045,r.ceiling-2.48,.045,0,(r.ceiling+2.48)/2,-3,'#493934');
   }
   r.light.color.set(['troffer','recessed'].includes(plan.light)?'#CCEEFF':plan.light==='neon'?'#FF6886':'#FFDBA8');
   // The shared furniture material must never carry another suite's switch state.
   const fixture=material.clone();
   fixture.emissive.copy(r.light.color);
   lamp.node.traverse(m=>{if(m.isMesh)m.material=fixture;});
   lamp.node.userData.fixture=fixture;
   const bulbs=[];
   if(plan.light==='troffer'||plan.light==='recessed'||plan.light==='gallery'){
     for(const s of [-1,1])bulbs.push(box(g,plan.light==='troffer'?1.5:.35,.05,.3,0,2.7,z+s*1.35,'#FFE3A7'));
   }
   if(plan.light==='industrial')item('ceilingFan',0,-1.6,1.2,1.2,2.27,0);
   if(plan.category==='office')item('lampSquareTable',x,-1.12,.4,.4);
   const sign=plan.focus==='atm'?'24/7':plan.name.startsWith('Pizza')?'PIZZA':plan.category==='nightlife'?'BAR':plan.category==='shop'||plan.category==='cafe'?'OPEN':'';
   if(sign&&r.large){
     const font={P:[6,5,6,4,4],I:[7,2,2,2,7],Z:[7,1,2,4,7],A:[2,5,7,5,5],O:[7,5,5,5,7],E:[7,4,6,4,7],N:[5,7,7,7,5],B:[6,5,6,5,6],R:[6,5,6,5,5],2:[7,1,7,4,7],4:[5,5,7,1,1],7:[7,1,2,2,2],'/':[1,1,2,4,4]};
     const pixels=[];
     box(g,1.3,.42,.04,1.68,1.92,.015,'#142536');
     for(let j=0;j<sign.length;j++)for(let row=0;row<5;row++)for(let col=0;col<3;col++){
       if(font[sign[j]][row]&(4>>col))pixels.push(box(g,.05,.05,.024,1.68+(j*4+col-sign.length*2+1)*.058,2.04-row*.06,.05,'#FFE3A7'));
     }
     bulbs.push(...pixels);
   }
   if(plan.light==='crystal'||plan.light==='pendant'||plan.light==='lantern'){
     const count=plan.light==='crystal'?9:3;
     const ceiling=r.ceiling||2.86;
     box(g,.036,ceiling-2.49,.036,0,(ceiling+2.49)/2,-3,'#493934');
     for(let i=0;i<count;i++){
       const a=2*Math.PI*i/count;
       box(g,.017,.22,.017,.33*Math.sin(a),2.45,-3+.33*Math.cos(a),'#493934');
       bulbs.push(box(g,.085,.22+.15*(i%2),.085,.33*Math.sin(a),2.32,-3+.33*Math.cos(a),'#FFE3A7'));
     }
   }
   const switchLights=()=>{
     r.light.intensity=lights.on?9:0;
     fixture.emissiveIntensity=lights.on?.62:0;
     for(const b of bulbs)b.visible=lights.on;
   };
   const toggleLamp=lights.use.bind(lights);
   lights.use=()=>{toggleLamp();switchLights();};
   switchLights();
   // Framed skyline across the seating wall.
   const xx=(art?-1:1)*side;
   box(g,.045,.78,1.48,xx*2.37,1.86,-3,'#1C2938');
   box(g,.05,.69,1.39,xx*2.36,1.86,-3,'#CC996D');
   for(let i=0;i<9;i++){
     const height=.14+.32*Math.abs(Math.cos(i*7+index));
     box(g,.06,height,.13,xx*2.35,1.52+height/2,-3.58+i*.145,'#253B4B');
   }
   if(plan.focus==='coffee'||plan.focus==='register'||plan.focus==='workbench'){
     const mug=box(g,.1,.14,.1,-side*1.61,focus.h+.07,z-.28,'#EEE5DC');
     let v=0;focus.bump=()=>{v=.73};
     ticks.push(dt=>{if(v){v-=dt*6;mug.position.y+=v*dt;if(mug.position.y<focus.h+.07){mug.position.y=focus.h+.07;v=0}}});
   }
   r.tick(0);
 };
}
