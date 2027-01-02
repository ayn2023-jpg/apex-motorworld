import {settleRetail} from './market.js';
import {settleModels} from './city-models.js';
import {dressFloor,settleFinishes,clearFinishes} from './surface-library.js';
import {validatePassages} from './frontage-plan.js';
import {windowDebris} from './window-debris.js';
import {expose,cutAt,frontWall,mountDoors,animateDoors,cabin} from './city-front.js';
import {district,furnishFloor,mallProps} from './city-floors.js';
import * as THREE from './vendor/three.module.js';
import {plans,choose} from './room-plans.js';
import {prepareFurniture,furniture} from './room-furniture.js';
import stations from './firehouses.js';
import {loadFloors,floorsFor} from './floor-records.js';
import {mallSize,makeAtrium} from './atrium.js';

const sites=new WeakMap(),clamp=THREE.MathUtils.clamp;
const layer=6;
const stationGrid=new Map();
for(const point of stations){
  const key=Math.floor(point[0]/64)+','+Math.floor(point[1]/64);
  if(!stationGrid.has(key))stationGrid.set(key,[]);
  stationGrid.get(key).push(point);
}
// Register survey walls for nearby facade cutouts and ray tests.
export function carveDoorways(geometry,tile,data){
  if(!sites.has(data))sites.set(data,new Map());
  releaseDoorways(tile,data);
  sites.get(data).set(tile,{geometry});
}
export function releaseDoorways(tile,data){
  const tiles=sites.get(data);
  for(const site of tiles?.get(tile)?.doors??[]){
    site.unloaded=true;site.evict?.();
  }
  tiles?.delete(tile);
}
export function entrances(geometry,data){
  const {position,facadeStyle,localRise}=geometry.attributes,p=position.array;
  const selected=new Map();
  const identify=(style,x,z)=>style===Math.fround(.45)?Math.floor(x/8)+','+Math.floor(z/8):style;
  for(let i=0;i<p.length;i+=9){
    const rise=localRise.array[i/3];
    if(rise<2.55)continue;
    // A lower wall triangle has two vertices near grade and a tall edge.
    let c=i;
    if(p[i+4]>p[c+1])c=i+3;
    if(p[i+7]>p[c+1])c=i+6;
    const a=i+(c-i+3)%9,b=i+(c-i+6)%9;
    if(p[c+1]-Math.max(p[a+1],p[b+1])<2.29||Math.abs(p[a+1]-p[b+1])>2.8)continue;
    if((p[c]!==p[a]||p[c+2]!==p[a+2])&&(p[c]!==p[b]||p[c+2]!==p[b+2]))continue;
    const dx=p[b]-p[a],dz=p[b+2]-p[a+2],width=Math.hypot(dx,dz);
    if(width<2.08)continue;
    const style=facadeStyle.array[i/3];
    const id=identify(style,(p[a]+p[b])/2,(p[a+2]+p[b+2])/2);
    for(const offset of (width>10?[0,-.28,.28]:[0])){
    const x=(p[a]+p[b])/2+offset*dx,z=(p[a+2]+p[b+2])/2+offset*dz,y=data.getHeight(x,z);
    if(Math.abs(y-(p[a+1]+p[b+1])*.5)>4.5)continue;
    for(const sign of [1,-1]){
      const nx=-sign*dz/width,nz=sign*dx/width;
      const cell=d=>data.getCell(x+nx*d,z+nz*d);
      const outside=[1.65,2.24,2.88].map(cell).find(v=>[1,3,4,6].includes(v));
      if(!outside)continue;
      const score=(cell(-1.8)===5?8:0)+(outside===3?6:0)+(cell(5)===2||cell(9)===2?3:0)+Math.min(width,16)*.1;
      if((selected.get(id)?.score??-1)>=score)continue;
      selected.set(id,{x,z,y,nx,nz,width,offset,score,rise,id:String(id),left:0,right:0,depth:0,levels:Math.max(1,Math.floor((rise+.45)/3.25))});
    }
  }
  }
  // Project the entire connected survey shell into doorway coordinates.
  // A short edge at a recessed entry is often part of a much larger tower.
  for(let i=0;i<p.length;i+=9){
    const d=selected.get(facadeStyle.array[i/3]);if(!d)continue;
    for(let j=i;j<i+9;j+=3){
      const dx=p[j]-d.x,dz=p[j+2]-d.z,x=dx*d.nz-dz*d.nx;
      d.rise=Math.max(d.rise,p[j+1]-d.y);
      d.left=Math.min(d.left,x);d.right=Math.max(d.right,x);
      d.depth=Math.max(d.depth,-dx*d.nx-dz*d.nz);
    }
  }
  const doors=Array.from(selected.values()),matches=new Map();
  for(const d of doors)d.geometry=geometry;
  for(const d of doors)if(geometry.userData.shop)d.shop=geometry.userData.shop;
  for(const d of doors){
    d.span=Math.max(d.width,d.right-d.left);
    const x=d.x-677.67,z=d.z+1205.13;
    if(Math.abs(x*.873+z*.488)<69&&Math.abs(z*.873-x*.488)<34){
      d.landmark='Empire State Building';d.levels=102;
    }
    if(d.width<5.25)continue;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const key=(Math.floor(d.x/64)+i)+','+(Math.floor(d.z/64)+j);
      for(const [x,z,name] of stationGrid.get(key)??[]){
        const dist=Math.hypot(x-d.x,z-d.z);
        if(dist<(matches.get(name)?.dist??31))matches.set(name,{d,dist});
      }
    }
  }
  for(const [name,{d}] of matches)d.station=name;
  return doors;
}
function local(a,p){const dx=p.x-a.x,dz=p.z-a.z;return [dx*a.nz-dz*a.nx,dx*a.nx+dz*a.nz];}
function place(a,p,x,z,y){p.set(a.x+x*a.nz+z*a.nx,y,a.z-x*a.nx+z*a.nz);}
export function createRooms({scene,course,rayGlass=true,enabled=true}){
  if(!enabled){
    const noop=()=>null;
    return {drive:noop,move:noop,selectFloor:noop,floorKey:noop,interact:noop,grab:noop,
      wallHit:noop,paneHit:noop,shatter:noop,dispose:noop,nearby:false,inLift:false,riding:false,carrying:false};
  }
  if(typeof document!=='undefined'&&!course.data?.leftHandTraffic)loadFloors();
  let ride=null,preview=null,fall=null,staged=null,queued=null,lastFront=null;
  const debris=windowDebris(scene);
  const broken=new Set();
  const glass=new THREE.MeshPhysicalMaterial({color:0xb2e6fa,transparent:true,opacity:.18,
    side:THREE.DoubleSide,roughness:.16,depthWrite:false,emissive:0x234853,emissiveIntensity:.16});
  const plaster=new THREE.MeshStandardMaterial({color:0xeee7db,roughness:.87});
  if(typeof document!=='undefined'){
    plaster.map=new THREE.TextureLoader().load(new URL('./assets/city/plaster.jpg',import.meta.url).href);
    plaster.map.colorSpace=THREE.SRGBColorSpace;
  }
  let lift=null,exitWait=0,turn,stairWait=false;
  const display=globalThis.document?.getElementById('lift-panel');
  function showLift(){
    if(!display)return;
    display.hidden=!lift?.inside;
    if(!display.hidden)display.textContent=lift.trip?'▲   '+Math.round(lift.height)+'   /   '+lift.trip:
      'LIFT   '+level+' / '+active.levels+'   ·   Select a floor   ·   E Exit';
  }
  function floorKey(code){
    if(!lift?.inside||lift.trip||lift.exit)return false;
    if(code==='KeyE'||code===level){
      lift.inside=false;lift.open=true;lift.exit=true;
    }else if(Number.isInteger(code)&&code>0&&code<=active.levels){
      lift.trip=code;lift.open=false;lift.time=0;lift.height=level;
      const cab=lift,site=active;
      const preload=()=>{
        if(lift!==cab||cab.trip!==code||staged)return;
        staged=takeFloor(code,site);staged.room.root.visible=false;
      };
      if(globalThis.requestIdleCallback)requestIdleCallback(preload,{timeout:320});else preload();
    }else return false;
    showLift();return true;
  }
  function selectFloor(camera,point){
    const choice=lift?.pick?.(camera,point);
    return floorKey(choice==='EXIT'?'KeyE':choice);
  }
  const library=new Map(),palette=new Map(),state=new Map();
  const unit=new THREE.BoxGeometry(),paint=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.75});
  function box(group,w,h,d,x,y,z,color){
    if(!palette.has(color)){
      const lit=color==='#FFE3A7';
      palette.set(color,new THREE.MeshStandardMaterial({color,roughness:.61,emissive:lit?color:0,emissiveIntensity:lit?1.1:0}));
    }
    const m=new THREE.Mesh(unit,palette.get(color));m.receiveShadow=true;
    m.scale.set(w,h,d);m.position.set(x,y,z);group.add(m);return m;
  }
  const fill=furniture(box,paint,library,state);
  let active,room,nearest,chair,entry,returnTo,level=1,transition,loading=false,ready=false,failed=false,scan=0;
  const doorways=new Map();
  let carried=null;
  const palm=new THREE.Vector3();
  function nearbyProp(x,z){
    let closest,range=1.14;
    for(const prop of room.portables){
      if(!prop.node.children.length)continue;
      const distance=Math.hypot(prop.x-x,prop.z-z);
      if(distance<range){closest=prop;range=distance;}
    }
    return closest;
  }
  function putBack(){
    if(carried)carried.node.position.copy(carried.origin);
    carried=null;
  }
  function grab(p){
    if(!active||!room||chair||ride)return;
    if(carried){carried.returning=true;return carried.origin.clone().applyMatrix4(carried.node.parent.matrixWorld);}
    const prop=nearbyProp(...local(active,p));
    if(!prop)return;
    carried={node:prop.node,origin:prop.node.position.clone(),height:prop.h,time:0};
    return prop.node.getWorldPosition(new THREE.Vector3());
  }
  function followHand(hand,dt){
    if(!carried||!hand)return;
    hand.getWorldPosition(palm);
    carried.node.parent.worldToLocal(palm);
    palm.y-=carried.height*.27;
    carried.time=clamp(carried.time+(carried.returning?-1:1)*dt*2.5,0,1);
    carried.node.position.lerpVectors(carried.origin,palm,THREE.MathUtils.smoothstep(carried.time,.26,1));
    if(carried.returning&&!carried.time)putBack();
  }
  const adjacent=new Map(),preparing=new Set();
  // Only the active storefront cuts the survey mesh. Keep nearby furnished
  // lobbies hidden until selected, preserving their shared GLB resources.
  const lobbies=new Map();
  let limit=globalThis.navigator?.deviceMemory<=4?2:4;
  let disposed=false,pendingSite,cacheEnabled=false;
  function cacheLobby(site,next){
    const root=next.room.root;
    root.visible=false;
    // Detach parked rooms so matrix and shadow traversals skip all children.
    root.userData.parked=true;
    root.removeFromParent();
    lobbies.set(site,next);
    site.evict=()=>{
      lobbies.delete(site);delete site.evict;releaseRoom(next.room);
    };
    if(lobbies.size>limit){
      const oldest=lobbies.keys().next().value;
      oldest.evict();
    }
  }
  function stageLobby(site){
    if(disposed||site.unloaded||site===room?.site||lobbies.has(site)||site.retryAfter>performance.now())return;
    try{site.levels=floorsFor(site);cacheLobby(site,construct(1,site));}
    catch(e){site.retryAfter=performance.now()+10000;console.warn('Lobby preload',site.id,e.message);}
  }
  async function preload(p,capacity=limit){
    try{
      await Promise.all([prepareFurniture(),course.data?.leftHandTraffic?null:loadFloors()]);
      ready=cacheEnabled=true;
    }catch(e){console.warn('Interior library',e);return;}
    const eye={x:p.x,z:p.z,y:p.road?.y??p.y};
    const near=scanStreet(eye,false,true);
    limit=capacity;
    const dx=Math.sin(p.yaw||0),dz=Math.cos(p.yaw||0);
    const score=a=>Math.hypot(a.x-p.x,a.z-p.z)-.48*((a.x-p.x)*dx+(a.z-p.z)*dz);
    near.sort((a,b)=>score(a)-score(b));
    for(const site of near.slice(0,limit)){
      await new Promise(resolve=>requestAnimationFrame(resolve));
      stageLobby(site);
    }
    await Promise.all([settleModels(),settleFinishes(),settleRetail()]);
  }
  function takeFloor(n,site){
    if(n===1&&lobbies.has(site)){
      const next=lobbies.get(site);lobbies.delete(site);
      delete site.evict;
      next.room.root.userData.parked=false;
      scene.add(next.room.root);return next;
    }
    const next=adjacent.get(n);
    if(next?.room.site!==site)return construct(n,site);
    adjacent.delete(n);return next;
  }
  function warmFloors(site,x,z){
    if(ride||lift?.trip)return;
    const near=z< -room.depth+(room.large?14:5)||room.ramps.some(r=>Math.hypot(x-r.x,z-r.start)<8);
    if(!near)return;
    const owner=room;
    for(const sign of [Math.sign(x)||1,-(Math.sign(x)||1)]){
      const n=level+sign;
      if(n<1||n>site.levels||adjacent.has(n)||preparing.has(n))continue;
      preparing.add(n);
      const warm=()=>{
        if(owner!==room)return;
        preparing.delete(n);
        if(active!==site||staged||adjacent.has(n)||ride||lift?.trip)return;
        try{
          const next=construct(n,site);
          next.room.root.visible=false;adjacent.set(n,next);
        }catch(e){console.warn('Adjacent floor',n,e.message);}
      };
      if(globalThis.requestIdleCallback)requestIdleCallback(warm,{timeout:sign>0?450:760});
      else setTimeout(warm,30);
    }
  }
  function clearAdjacent(){
    preparing.clear();
    for(const next of adjacent.values())releaseRoom(next.room);
    adjacent.clear();
  }
  function destroyRoom(){
    clearAdjacent();
    putBack();
    const savedLift=lift;
    ride=lift=null;showLift();
    queued=null;
    if(staged)releaseRoom(staged.room);
    staged=null;
    if(!room)return;
    expose(null);
    if(cacheEnabled&&preview&&!preview.unloaded&&!disposed&&room.floor===1&&!savedLift?.trip)cacheLobby(preview,{room,lift:savedLift});
    else releaseRoom(room);
    preview=null;room=null;
  }
  function releaseRoom(room){
    room.root.userData.retired=true;
    if(room.root.userData.parked){
      room.root.userData.parked=false;
      room.root.dispatchEvent({type:'retire'});
    }
    room.resources.forEach(r=>r.dispose());
    room.cleanup?.();
    room.root.removeFromParent();
    room.root.traverse(o=>{o.userData.fixture?.dispose();if(o.userData.screen){o.geometry.dispose();o.material.dispose();}});
  }
  function groupAt(a,y){
    const g=new THREE.Group();g.position.set(a.x,y,a.z);g.rotation.y=Math.atan2(a.nx,a.nz);scene.add(g);return g;
  }
  function door(a){
    const g=groupAt(a,a.y),width=a.station?4.2:1.88;
    mountDoors(g,district(a,1,plans[choose(a,1)])==='dining',width,a,broken);
    return {g,width};
  }
  function removeDoor(d){
    d.g.userData.retired=true;
    d.g.userData.local.forEach(m=>m.dispose());
    d.g.removeFromParent();
  }
  function drive(p,dt){
    if(active)return;
    debris.tick(dt);
    scan-=dt;
    if(scan<=0){scanStreet({x:p.x,z:p.z,v:p.v,y:p.road?.y??p.y,yaw:p.yaw},true);scan=.21;}
    for(const [a,{g}] of doorways)animateDoors(g,a.passing>performance.now(),dt);
    if(preview)room.tick(dt);
  }
  function scanStreet(p,driving=false,startup=false){
    const data=course.data?.usingSurvey?course.data.survey:course.data;
    const reach=driving?Math.min(68,38+Math.abs(p.v||0)*.9):38;
    const candidates=[];
    const speed=Math.abs(p.v||0),fast=driving&&speed>17;
    const radius=startup?185:reach+(fast?65:32);
    const forwardX=Math.sin(p.yaw||0),forwardZ=Math.cos(p.yaw||0);
    const found=new Set(),size=data?.meta?.tileSize??240;
    let best=Infinity;nearest=null;
    for(const [tile,site] of sites.get(data)??[]){
      if(Math.abs((tile.x+.5)*size-p.x)>size*.5+radius+4||Math.abs((tile.z+.5)*size-p.z)>size*.5+radius+4)continue;
      site.doors??=entrances(site.geometry,data);
      for(const a of site.doors){
        const dist=Math.hypot(p.x-a.x,p.z-a.z);
        if(dist>radius||Math.abs(p.y-a.y)>6)continue;
        const ahead=(a.x-p.x)*forwardX+(a.z-p.z)*forwardZ;
        if(ready&&(!fast||ahead>0)&&local(a,p)[1]>-.35)candidates.push({a,dist:dist-(fast?.45*ahead:0)});
        if(dist>reach)continue;
        found.add(a);
        const score=dist-(a===preview&&dist>5?Math.min(driving?6:1.5,dist*.28):0);
        if(score<best&&local(a,p)[1]>-.35){nearest=a;best=score;}
      }
    }
    for(const [a,d] of doorways)if(!found.has(a)||a!==nearest){removeDoor(d);doorways.delete(a);}
    if(preview&&(preview!==nearest||best>=reach-5))destroyRoom();
    if(!preview)for(const [a,d] of doorways){removeDoor(d);doorways.delete(a);}
    const stable=nearest===lastFront;
    lastFront=nearest;
    if(queued!==nearest)queued=null;
    if(ready&&best<reach-9&&!room&&nearest&&!(nearest.retryAfter>performance.now())&&(!driving||stable||best<7)){
      const site=nearest;
      const mount=()=>{
        if(disposed||site.unloaded||active||room||nearest!==site)return;
        queued=null;
        site.levels=floorsFor(site);
        try{
          build(1,site);preview=site;
          if(!doorways.has(site))doorways.set(site,door(site));
        }catch(error){
          destroyRoom();site.retryAfter=performance.now()+10000;
          console.warn('Skipped incomplete storefront',site.id,error);
        }
      };
      if(driving&&!lobbies.has(site)&&globalThis.requestIdleCallback){
        if(queued!==site){
          queued=site;
          requestIdleCallback(deadline=>{
            if(queued!==site)return;
            // Skip an obsolete high-speed preview if the frame has no idle
            // time. Walking and slow approach still mount immediately.
            if(fast&&!lobbies.has(site)&&deadline.timeRemaining()<4){queued=null;return;}
            mount();
          },{timeout:130});
        }
      }else mount();
    }
    if(ready){
      const near=candidates.sort((a,b)=>a.dist-b.dist).map(o=>o.a).filter(a=>a!==nearest);
      if(startup)return near;
      if(cacheEnabled&&!pendingSite&&!active&&globalThis.requestIdleCallback){
        // Evict out-of-range rooms before any closer prefetch can be displaced.
        const wanted=near.slice(0,limit);
        const stale=[...lobbies.keys()].find(a=>!wanted.includes(a));
        if(stale&&lobbies.size>=limit)stale.evict();
        const site=wanted.find(a=>!lobbies.has(a)&&!(a.retryAfter>performance.now()));
        if(site){
          pendingSite=site;
          requestIdleCallback(deadline=>{
            pendingSite=null;
            if(!disposed&&!active&&site!==nearest&&deadline.timeRemaining()>6)stageLobby(site);
          });
        }
      }
    }
    if(best<reach&&!ready&&!failed&&!loading){
      loading=true;
      Promise.all([prepareFurniture(),course.data?.leftHandTraffic?null:loadFloors()]).then(()=>{ready=true}).catch(e=>{console.warn(e);failed=true}).finally(()=>{loading=false});
    }
  }
  function build(n,site=active){
    const next=takeFloor(n,site);
    destroyRoom();level=n;
    ({room,lift}=next);room.root.visible=true;
    expose(site,room,!!active);
  }
  function construct(n,site){
    let lift=null;
    const a=site,index=choose(a,n),plan=plans[index],wall=plan.wall;
    const {half,depth,step}=mallSize(a);
    const root=groupAt(a,a.y+step*(n-1));
    const light=new THREE.PointLight(0xffe4b0,9,8);light.position.set(0,2.43,-3);
    root.add(light,new THREE.HemisphereLight(0xfff8ed,0x9b8b78,.68));
    const content=new THREE.Group();root.add(content);
    const room={root,light,ramps:[],content,index,half,depth,step,rayGlass,large:half>3};
    try{
    Object.assign(room,{site:a,floor:n,broken,unit,plaster,key:a.id+'/'+n,levels:a.levels,resources:[],panes:[],kind:district(a,n,plan,plans[choose(a,1)])});
    root.userData.floorKey=room.key;
    if(room.large){
      if(room.kind==='mall'){
        room.connects=dir=>district(a,n+dir,plans[choose(a,n+dir)],plans[choose(a,1)])==='mall';
        makeAtrium(room,a,n,fill);
        mallProps(room);
      }else furnishFloor(room,a,n,box,fill);
    }
    else{
    const home=plan.category==='home'||plan.category==='penthouse';
    for(const [y,color,cut] of [[-.08,home?'#906848':'#7B7E80',n>1?-1:0],[2.92,'#E2E1DC',n<a.levels?1:0]]){
      if(!cut)box(root,5.12,.15,8.36,0,y,-4.18,color);
      else{
        box(root,5.12,.15,5.14,0,y,-2.57,color);
        box(root,3.7,.15,3.25,-cut*.775,y,-6.765,color);
        box(root,.31,.15,3.25,cut*2.47,y,-6.765,color);
        box(root,1.3,.17,3.25,cut*1.7,y+cut*3.2,-6.765,color);
      }
    }
    for(const s of [-1,1]){
      const side=box(root,.13,3,8.34,s*2.55,1.43,-4.17,wall);
      side.material=plaster;
      box(root,.08,.13,8.45,s*2.46,.07,-4.18,'#312F30');
      if(s===-1&&a.levels===1)box(root,5.17,3,.14,0,1.43,s===1?.12:-8.34,wall);
      if(a.levels>1)box(root,1.62,3,.14,s*1.77,1.43,-8.34,wall);
    }
    if(a.levels>1){
      for(const sign of [-1,1]){
        if(n+sign<1||n+sign>a.levels)continue;
        for(let j=0;j<12;j++){
          const dz=-5.244-j*.2075;
          box(root,1.23,.272,.21,sign*1.71,sign*(j+1)*step/12-.136,dz,'#665E56');
          if(j%3===0)box(root,.04,.95,.04,sign*1.08,sign*(j+.5)*step/12+.48,dz,'#302F31');
        }
        box(root,.064,.06,4.1,sign*1.08,.97+sign*step/2,-6.39,'#DEC8A7').rotation.x=sign*.917;
      }
      box(root,1.8,.09,.11,0,2.57,-8.16,'#FFE3A7');
    }
    fill(room,index,a.id+'/'+n);
    }
    if(a.levels>1){
      lift={open:false,inside:false,panels:[],trip:0};
      cabin(room,lift);
    }
    frontWall(room,a,n,box,wall,glass,broken);
    dressFloor(room);
    validatePassages(room);
    room.panes.forEach((p,i)=>{
      p.userData.key??=room.key+'/pane/'+i;
      p.visible=!broken.has(p.userData.key);
    });
    // Keep changing indoor light counts out of the outdoor shader cache.
    root.traverse(o=>o.layers.set(o.isLight?7:layer));
    return {room,lift};
    }catch(error){releaseRoom(room);throw error;}
  }
  function near(x,z){
    if(chair)return {label:'stand',action:'stand'};
    if(z> -1.1&&Math.abs(x)<1.04)return {label:level===1?'return to street':'return to lobby',action:level===1?'exit':1};
    if(active.levels>1&&z< -room.depth+2.75){
      if(!room.large&&Math.abs(x)>1.02){
        const target=level+Math.sign(x);
        if(target>=1&&target<=active.levels)return {label:'stairs to floor '+target,action:target};
      }
      if(Math.abs(x)<1.25)return {label:lift.open?'walk into lift':'open lift',action:'lift'};
    }
    let best=1.45,hit;
    for(const socket of room.sockets){
      if(socket.occupied)continue;
      const distance=Math.hypot(x-socket.x,z-socket.z);
      if(distance<best){hit=socket;best=distance;}
    }
    return hit;
  }
  function interact(p){
    if(!active){
      if(!nearest||Math.hypot(p.x-nearest.x,p.z-nearest.z)>3.35)return '';
      if(failed){failed=false;scan=0;return 'Retrying room assets…';}
      if(!ready)return 'Preparing interior…';
      active=nearest;entry=p.clone();
      if(!course.data.leftHandTraffic)active.levels=floorsFor(active);
      if(local(active,entry)[1]<1.2)place(active,entry,0,1.7,active.y);
      try{if(preview!==active)build(1);preview=null;expose(active,room,true);}catch(e){console.warn('Interior unavailable',e);leave();return 'Unable to enter this building';}
      transition='in';return room.plan.name;
    }
    if(ride||lift?.inside||lift?.exit||lift?.trip)return '';
    const hit=near(...local(active,p));
    if(!hit)return '';
    if(hit.action==='exit'){transition='out';return 'Returning to street';}
    if(hit.action==='lift'){lift.open=true;return 'Walk inside · Click a floor button';}
    if(typeof hit.action==='number'){build(hit.action);transition='floor';return room.plan.name;}
    if(chair){chair.occupied=false;chair=null;transition='stand';return 'Standing up';}
    if(hit.kind==='seat_socket'){putBack();chair=hit;chair.occupied=true;returnTo=p.clone();return 'E · Stand up';}
    hit.use?.();return hit.label+' · '+(hit.on?'on':'off');
  }
  function brokenBay(x){
    if(!room||Math.abs(x)>room.half-(room.large?1.85:.33))return false;
    return room.panes.some(p=>p.userData.window&&!p.visible&&Math.abs(p.position.x-x)<p.scale.x*.5-.19);
  }
  function passage(x){
    if(room?.floor!==1)return 0;
    if(Math.abs(x)<room.door-.06)return 1;
    return brokenBay(x)?2:0;
  }
  function move(from,to,dt,yaw=0,jump=0){
    debris.tick(dt);
    if(fall){
      const f=fall;
      f.speed=Math.max(-53,f.speed-9.81*dt);
      f.z=Math.min(f.end,f.z+dt*3.7);
      place(f.site,to,f.x,f.z,Math.max(f.ground,from.y+f.speed*dt));
      if(to.y<=f.ground){fall=null;exitWait=.52;scan=0;}
      return {inside:false,exited:true,falling:!!fall};
    }
    exitWait=Math.max(0,exitWait-dt);
    if(!active){
      scan-=dt;if(scan<=0){scanStreet(from);scan=.14;}
      const dist=nearest?Math.hypot(from.x-nearest.x,from.z-nearest.z):Infinity;
      for(const [a,{g}] of doorways)animateDoors(g,a===nearest&&dist<2.55||a.passing>performance.now(),dt);
      if(preview)room.tick(dt);
      if(nearest&&ready&&!exitWait&&preview===nearest&&dist<room.front+2.36){
        const [x,z]=local(nearest,to);
        const portal=passage(x);
        if(portal&&z<1.68&&z<local(nearest,from)[1]-.0001){
          if(portal===2){
            active=nearest;preview=null;expose(active,room,true);entry=from.clone();
            place(active,entry,0,1.75,active.y);
            return move(from,to,0);
          }
          const result=interact(from);
          if(active){transition=null;return move(from,to,0);}
          if(!nearest)return {inside:false,notice:result};
        }
      }
      const notice=dist<=3.35?(failed?'E · Retry interior':ready?'Walk in · '+(nearest.landmark||nearest.station||plans[choose(nearest,1)].name):'Preparing interior…'):'';
      return {inside:false,seated:false,notice};
    }
    if(transition==='out'){to.copy(entry);leave();exitWait=.6;return {inside:false,exited:true};}
    const a=active;
    room.tick(dt);
    const doorGroup=doorways.get(a)?.g;
    if(doorGroup)animateDoors(doorGroup,level===1&&Math.abs(local(a,to)[1])<2.7,dt);
    if(transition==='stand'){
      to.copy(returnTo);transition=null;
      return {inside:true,seated:false,notice:'Standing'};
    }
    else if(transition)place(a,to,0,transition==='in'?-1.38:-room.depth+3,room.root.position.y);
    transition=null;
    let [x,z]=local(a,to);
    const {depth,half,large}=room;
    warmFloors(a,x,z);
    if(level>1&&!chair&&jump>.31&&z>-.385&&z>local(a,from)[1]&&brokenBay(x)){
      const map=course.data?.usingSurvey?course.data.survey:course.data;
      let end=1.85;
      const outside=to.clone();
      for(;end<5;end+=.35){
        place(a,outside,x,end,a.y);
        if(map.getCell(outside.x,outside.z)!==5)break;
      }
      const ground=map.getHeight(outside.x,outside.z);
      if(end<5&&Number.isFinite(ground)&&ground<from.y){
        fall={site:a,x,z:.32,end,ground,speed:1.2};
        place(a,to,x,.32,from.y+jump);
        destroyRoom();active=nearest=transition=null;
        return {inside:false,exited:true,falling:true};
      }
    }
    if(z>1.6&&passage(x)&&!chair){
      preview=active;active=null;expose(preview,room);scan=0;exitWait=.24;
      return {inside:false,exited:true};
    }
    if(lift){
      lift.panels.forEach((m,i)=>m.position.x=THREE.MathUtils.damp(m.position.x,(i?1:-1)*(lift.open?.68:.235),10,dt));
      if(lift.exit){
        if(lift.arriving&&lift.panels.some(m=>Math.abs(m.position.x)<.59)){
          place(a,to,0,-depth-1.31,room.root.position.y);return {inside:true,notice:'Lift · Opening'};
        }
        lift.exit=lift.arriving=false;z=-depth+1.42;x=0;
      }
      else if(lift.open&&z< -depth-.57&&Math.abs(x)<.92&&!lift.inside){
        lift.inside=true;turn=room.root.rotation.y;showLift();
      }
      if(lift.inside){
        if(lift.trip){
          lift.time+=dt;
          const progress=THREE.MathUtils.smoothstep(lift.time,.52,1.65+Math.abs(level-lift.trip)*room.step/4.2);
          lift.height=level+(lift.trip-level)*progress;
          lift.cabin.position.y=(lift.height-level)*room.step;showLift();
          if(progress>=1){
            const destination=lift.trip;
            staged??=takeFloor(destination,a);
            clearAdjacent();releaseRoom(room);({room,lift}=staged);staged=null;
            level=destination;room.root.visible=true;expose(a,room,true);
            lift.open=true;lift.exit=true;lift.arriving=true;
            return move(from,to,0);
          }
        }
        place(a,to,0,-depth-1.31,room.root.position.y+lift.cabin.position.y);
        const face=turn;turn=undefined;
        return {inside:true,turn:face,notice:'Lift · '+level+' / '+a.levels+' · Click a floor · E leave'};
      }
      if(z> -depth+3.6)lift.open=false;
    }
    if(!ride&&!chair&&large){
      for(const r of room.ramps){
        if(Math.abs(x-r.x)<.73&&z<=r.start+.08&&z>=r.start-.4&&z<local(a,from)[1]){
          const ticket=ride={...r,t:0,x0:x,z0:z,phase:room.beltPhase||0};
          const stage=()=>{
            if(ride!==ticket||staged)return;
            staged=takeFloor(level+r.s,a);
            staged.room.root.visible=false;
          };
          if(globalThis.requestIdleCallback)requestIdleCallback(stage,{timeout:650});else stage();
          break;
        }
      }
    }
    if(ride){
      // Match the moving treads, then carry the rider past the comb plate.
      ride.t=Math.min(5.32,ride.t+dt);
      const {x:lane,t,s,start,run,x0,z0}=ride;
      const align=THREE.MathUtils.smoothstep(t,0,.77);
      const u=Math.min(1,t/4.9+ride.phase);
      place(a,to,x0+(lane-x0)*align,z0+(start-z0)*align-run*(t/4.9+ride.phase*align),room.root.position.y+s*u*room.step);
      const target=level+s;
      if(t>=5.32){
        staged??=takeFloor(target,a);
        putBack();clearAdjacent();releaseRoom(room);
        ({room,lift}=staged);room.root.visible=true;
        level=target;ride=staged=null;expose(a,room,true);
      }
      return {inside:true,notice:'Escalator   '+target+' / '+a.levels};
    }
    let stair=0;
    if(chair){x=chair.x-Math.sin(chair.angle)*.065;z=chair.z-Math.cos(chair.angle)*.065;}
    else{
      x=clamp(x,-half+(room.kind==='mall'?.39:large?1.85:.33),half-(room.kind==='mall'?.39:large?1.85:.33));
      if(level===1&&z>-.39&&!passage(x)&&local(a,from)[1]>-.39)x=local(a,from)[0];
      z=clamp(z,-depth+(lift?.open&&Math.abs(x)<.86?-1.85:.54),passage(x)?1.65:-.39);
      if(room.void){
        const {gap,front,back}=room.void;
        if(Math.abs(x)<gap+.22&&z<front+.22&&z>back-.22&&(room.void.bridge===null||Math.abs(z-room.void.bridge)>1.14))[x,z]=local(a,from);
      }
      for(const r of room.ramps)if(Math.abs(x-r.x)<.96&&z<r.start-.36&&z>r.start-r.run-.21)[x,z]=local(a,from);
      for(const o of room.objects){
        if(o.pane&&!o.pane.visible)continue;
        if(large){
          if(Math.abs(x-o.x)<o.d*.5+.21&&Math.abs(z-o.z)<o.w*.5+.2)[x,z]=local(a,from);
          continue;
        }
        const edge=Math.abs(o.x)-o.d*.5-.21;
        if(x*Math.sign(o.x)>edge&&Math.abs(z-o.z)<o.w*.5+.23)x=Math.sign(o.x)*Math.max(0,edge);
      }
      const dir=Math.sign(x),lane=large?3.95:1.71,run=large?6.72:2.49;
      if(z> -depth+run+1.4||Math.abs(x)<.86)stairWait=false;
      if(!stairWait&&Math.abs(Math.abs(x)-lane)<(large?.89:.57)&&level+dir>=1&&level+dir<=a.levels){
        const count=large?24:12,pitch=large?.28:.2075;
        const distance=(large?7.8-depth:-5.244)-z+pitch*.5;
        const tread=clamp(1+Math.floor(distance/pitch),0,count);
        stair=dir*room.step*tread/count;
        if(distance>=run-pitch*.5){
          stairWait=true;build(level+dir);x=0;z=-depth+3.2;stair=0;
          turn=room.root.rotation.y;
        }
      }
    }
    const height=chair?(chair.height>1.2?.31:0):0;
    const sill=Math.abs(z)<.54&&passage(x)===2?(room.grid.sill+.01)*(1-THREE.MathUtils.smoothstep(Math.abs(z),.09,.54)):0;
    place(a,to,x,z,room.root.position.y+height+stair+sill);
    const hit=near(x,z);
    const prop=carried?' · G put back':!chair&&nearbyProp(x,z)?' · G pick up '+nearbyProp(x,z).type.split('_').join(' '):'';
    const face=turn;turn=undefined;
    return {inside:true,turn:face,seated:!!chair,yaw:chair?room.root.rotation.y+chair.angle:undefined,
      notice:(a.station&&level===1?a.station:room.plan.name)+' · '+level+'/'+a.levels+(hit?' · E '+hit.label:a.levels>1?' · Stairs and lift at rear':'')+prop};
  }
  const cameraRay=new THREE.Raycaster(),eye=new THREE.Vector3(),boom=new THREE.Vector3();
  cameraRay.layers.set(layer);
  function clampCamera(p,anchor){
    if(!active)return;
    const [x,z]=local(active,p),y=room.root.position.y;
    if(z>-.24&&passage(x))return;
    // An ascending flight on the next floor can sit between the chase
    // camera and the player stepping off the flight below it.
    for(const r of room.ramps){
      const cutaway=!ride&&r.s===1&&Math.abs(x-r.x)<1.08&&z<r.start-1&&z>r.start-r.run-.18&&
        p.y-y<(r.start-z)*room.step/r.run+1.1;
      r.belt.visible=!cutaway;
      if(r.model)r.model.visible=!cutaway;
    }
    const cabin=lift?.inside;
    const edge=cabin?.94:room.half-.22;
    place(active,p,clamp(x,-edge,edge),clamp(z,-room.depth+(cabin?-2.4:.18),cabin?-room.depth-.1:-.24),
      clamp(p.y,ride||cabin||stairWait?y-room.step:y+.12,ride||cabin||stairWait?y+2*room.step-.25:y+room.step*room.grid.deck-.22));
    if(anchor&&!cabin&&!ride){
      eye.copy(anchor);eye.y+=chair?1.0:1.37;
      boom.subVectors(p,eye);const length=boom.length();
      if(length<.21)return;
      cameraRay.set(eye,boom.normalize());cameraRay.near=.12;cameraRay.far=length+.14;
      room.root.updateWorldMatrix(true,true);
      const walls=room.cameraWalls??=room.root.children.filter(o=>o.isMesh&&!o.userData.glass&&(o.material===plaster||o.isInstancedMesh||o.geometry===unit));
      const hit=cameraRay.intersectObjects(walls,false)[0];
      if(hit)p.copy(eye).addScaledVector(boom,Math.max(.12,hit.distance-.16));
    }
  }
  function leave(){
    fall=null;stairWait=false;turn=undefined;destroyRoom();active=nearest=chair=entry=returnTo=transition=null;scan=0;
    for(const d of doorways.values())removeDoor(d);
    doorways.clear();
  }
  function dispose(){
    disposed=true;
    for(const site of lobbies.keys())site.evict();
    leave();clearFinishes();debris.dispose();glass.dispose();plaster.map?.dispose();plaster.dispose();shell.material.dispose();unit.dispose();paint.dispose();
    for(const list of library.values())for(const {geo} of list)geo.dispose();
    for(const m of palette.values())m.dispose();
    library.clear();state.clear();palette.clear();
  }
  const shell=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  function wallHit(ray){
    let interior;
    if(room){
      room.root.updateMatrixWorld(true);
      const meshes=[];
      room.root.traverseVisible(m=>{if(m.isMesh&&!m.userData.glass&&!m.isInstancedMesh&&m.geometry===unit)meshes.push(m);});
      if(room.large)room.root.traverseVisible(m=>{if(m.isInstancedMesh)meshes.push(m);});
      interior=ray.intersectObjects(meshes,false)[0];
    }
    const map=course.data?.usingSurvey?course.data.survey:course.data,hits=[];
    for(const {geometry} of sites.get(map)?.values()??[]){
      if(!geometry.boundingSphere)geometry.computeBoundingSphere();
      if(!ray.ray.intersectsSphere(geometry.boundingSphere))continue;
      shell.geometry=geometry;shell.raycast(ray,hits);
    }
    if(interior)hits.push(interior);
    return hits.sort((a,b)=>a.distance-b.distance).find(hit=>hit.object!==shell||!cutAt(hit.point));
  }
  function paneHit(ray){
    if(!room?.panes)return;
    room.root.updateMatrixWorld(true);
    const panes=room.panes.slice();
    if(room.floor===1)doorways.get(room.site)?.g.traverseVisible(o=>{if(o.userData.glass)panes.push(o);});
    return ray.intersectObjects(panes.filter(o=>o.visible),false)[0];
  }
  function shatter(ray,hit=paneHit(ray)){
    if(!hit)return false;
    hit.object.visible=false;broken.add(hit.object.userData.key);
    debris.emit(hit,ray.ray,room);
    return hit.point;
  }
  const sweep=new THREE.Raycaster();sweep.layers.enableAll();
  function contactGlass(from,to,radius=0){
    if(!room?.panes.length)return false;
    const [x,z]=local(room.site,to);
    const margin=radius+from.distanceTo(to);
    if(Math.abs(x)>room.half+margin||z>margin||z< -room.depth-margin)return false;
    const ray=sweep.ray;ray.origin.copy(from);ray.direction.subVectors(to,from);
    sweep.far=ray.direction.length()+radius;
    if(sweep.far<=radius+.0001)return false;
    ray.direction.normalize();
    return !!shatter(sweep);
  }
  const bumper=new THREE.Vector3(),before=bumper.clone();
  function carGlass(v,dt){
    const speed=v.v??v.speed;
    if(!room||!(Math.abs(speed)>4)||v.airborne||Math.abs((v.road?.y??v.y)-room.root.position.y)>1.5)return false;
    const c=Math.cos(v.yaw),s=Math.sin(v.yaw),nose=Math.sign(speed)*(v.bodyLength||4.6)*.5;
    let hit=false;
    for(const side of [0,-.45,.45]){
      const across=side*(v.bodyWidth||1.86);
      bumper.set(v.x+s*nose+c*across,(v.road?.y??v.y)+.89,v.z+c*nose-s*across);
      before.copy(bumper);before.x-=s*speed*dt;before.z-=c*speed*dt;
      if(contactGlass(before,bumper,.15))hit=true;
    }
    return hit;
  }
  function supportY(x,z){
    if(!active||!room)return;
    const [u,v]=local(active,{x,z}),dir=Math.sign(u),y=room.root.position.y;
    const large=room.large;
    if(Math.abs(Math.abs(u)-(large?3.95:1.71))>(large?.93:.615)||level+dir<1||level+dir>active.levels)return y;
    const pitch=large?.28:.2075,count=large?24:12;
    const distance=(large?7.8-room.depth:-5.244)-v+pitch*.5;
    return y+dir*room.step*clamp(1+Math.floor(distance/pitch),0,count)/count;
  }
  function liftView(camera){
    if(!lift?.inside)return false;
    const cab=lift.cabin;
    cab.updateWorldMatrix(true,false);
    camera.position.copy(cab.localToWorld(new THREE.Vector3(0,1.58,-.52)));
    camera.lookAt(cab.localToWorld(new THREE.Vector3(-.52,1.54,.79)));
    return true;
  }
  return {preload,prepared:()=>Array.from(lobbies.values(),v=>v.room.root),supportY,contactGlass,carGlass,drive,get lobby(){return preview?room:null;},move,interact,leave,dispose,clampCamera,selectFloor,liftView,
    get space(){return active?room:null;},get nearby(){return !!room;},grab,followHand,putBack,floorKey,paneHit,shatter,wallHit,
    get riding(){return !!ride||!!fall;},get inLift(){return !!(lift?.inside||lift?.exit);},get carrying(){return !!carried;}};
}
