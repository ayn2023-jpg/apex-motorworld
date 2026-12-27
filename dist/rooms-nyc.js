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
// Keep the survey and all of its collision triangles intact. A doorway is a
// portal to a separate camera layer, so even narrow or sloping sites are safe.
// Collect references while driving. Only inspect the local walls on foot.
export function carveDoorways(geometry,tile,data){
  if(!sites.has(data))sites.set(data,new Map());
  sites.get(data).set(tile,{geometry});
}
export function releaseDoorways(tile,data){sites.get(data)?.delete(tile);}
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
      selected.set(id,{x,z,y,nx,nz,width,score,id:String(id),left:0,right:0,depth:0,levels:Math.max(1,Math.floor((rise+.45)/3.25))});
    }
  }
  }
  // Project the entire connected survey shell into doorway coordinates.
  // A short edge at a recessed entry is often part of a much larger tower.
  for(let i=0;i<p.length;i+=9){
    const d=selected.get(facadeStyle.array[i/3]);if(!d)continue;
    for(let j=i;j<i+9;j+=3){
      const dx=p[j]-d.x,dz=p[j+2]-d.z,x=dx*d.nz-dz*d.nx;
      d.left=Math.min(d.left,x);d.right=Math.max(d.right,x);
      d.depth=Math.max(d.depth,-dx*d.nx-dz*d.nz);
    }
  }
  const doors=Array.from(selected.values()),matches=new Map();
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
export function createRooms({scene,course,rayGlass=true}){
  if(typeof document!=='undefined'&&!course.data?.leftHandTraffic)loadFloors();
  let ride=null;
  let lift=null,exitWait=0,turn,stairWait=false;
  const display=globalThis.document?.getElementById('lift-panel');
  function showLift(){
    if(!display)return;
    display.hidden=!lift?.inside;
    if(!display.hidden)display.textContent=lift.trip?'▲   '+Math.round(lift.height)+'   /   '+lift.trip:
      'LIFT   '+level+' / '+active.levels+'     •     '+(lift.input||'Type floor')+'     ↵ Go    ·    E Exit';
  }
  function floorKey(code){
    if(!lift?.inside)return false;
    if(lift.trip)return true;
    const digit=/^(?:Digit|Numpad)([0-9])$/.exec(code);
    if(digit)lift.input=(lift.input+digit[1]).slice(-3);
    if(code==='Backspace')lift.input=lift.input.slice(0,-1);
    if(code==='KeyE'){lift.inside=false;lift.open=true;lift.exit=true;}
    if(code==='Enter'||code==='NumpadEnter'){
      const target=Number(lift.input);
      if(target<1||target>active.levels){lift.input='';showLift();return 'Choose a floor from 1 to '+active.levels;}
      if(target===level){lift.inside=false;lift.exit=true;}
      else{lift.trip=target;lift.open=false;lift.time=0;lift.height=level;}
    }
    showLift();return true;
  }
  const library=new Map(),palette=new Map(),state=new Map();
  const unit=new THREE.BoxGeometry(),paint=new THREE.MeshStandardMaterial({vertexColors:true,side:THREE.DoubleSide,roughness:.75});
  function box(group,w,h,d,x,y,z,color){
    if(!palette.has(color)){
      const lit=color==='#FFE3A7';
      palette.set(color,new THREE.MeshStandardMaterial({color,roughness:.61,emissive:lit?color:0,emissiveIntensity:lit?1.1:0}));
    }
    const m=new THREE.Mesh(unit,palette.get(color));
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
    if(!active||!room||chair)return;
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
  function destroyRoom(){
    putBack();
    ride=lift=null;showLift();
    if(!room)return;
    room.cleanup?.();
    if(room.shards){room.shards.dispose();room.shards.geometry.dispose();room.shards.material.dispose();}
    room.root.removeFromParent();
    room.root.traverse(o=>{if(o.userData.screen){o.geometry.dispose();o.material.dispose();}});
    room=null;
  }
  function groupAt(a,y){
    const g=new THREE.Group();g.position.set(a.x,y,a.z);g.rotation.y=Math.atan2(a.nx,a.nz);scene.add(g);return g;
  }
  function door(a){
    const g=groupAt(a,a.y),width=a.station?4.2:1.8;
    box(g,width+.24,2.62,.13,0,1.27,.09,'#17232C');
    const panels=[];
    for(const s of [-1,1]){
      const leaf=new THREE.Group();leaf.position.set(s*width*.25,0,.17);g.add(leaf);panels.push(leaf);
      box(leaf,width/2-.04,2.44,.04,0,1.22,0,a.station?'#AD2F2D':'#365262');
      box(leaf,.044,.6,.075,-s*(width*.25-.14),1.14,.06,'#DEC8A7');
      if(a.station)box(leaf,1.7,.54,.045,0,1.58,.04,'#304658');
    }
    box(g,width+.4,.13,.68,0,2.62,.32,a.station?'#B62119':'#222D36');
    box(g,width*.8,.05,.045,0,2.54,.54,'#FFE3A7');
    return {g,panels,width};
  }
  function scanStreet(p){
    const data=course.data?.usingSurvey?course.data.survey:course.data;
    const found=new Set(),size=data?.meta?.tileSize??240;
    let best=Infinity;nearest=null;
    for(const [tile,site] of sites.get(data)??[]){
      if(Math.abs((tile.x+.5)*size-p.x)>size*.5+42||Math.abs((tile.z+.5)*size-p.z)>size*.5+42)continue;
      site.doors??=entrances(site.geometry,data);
      for(const a of site.doors){
        const dist=Math.hypot(p.x-a.x,p.z-a.z);
        if(dist>25||Math.abs(p.y-a.y)>6)continue;
        found.add(a);
        if(!doorways.has(a))doorways.set(a,door(a));
        if(dist<best&&local(a,p)[1]>-.35){nearest=a;best=dist;}
      }
    }
    for(const [a,d] of doorways)if(!found.has(a)){d.g.removeFromParent();doorways.delete(a);}
    if(best<13&&!ready&&!failed&&!loading){
      loading=true;
      Promise.all([prepareFurniture(),course.data?.leftHandTraffic?null:loadFloors()]).then(()=>{ready=true}).catch(e=>{console.warn(e);failed=true}).finally(()=>{loading=false});
    }
  }
  function build(n){
    destroyRoom();level=n;
    const a=active,index=choose(a,n),plan=plans[index],wall=plan.wall;
    const {half,depth,step}=mallSize(a);
    const root=groupAt(a,a.y+step*(n-1));
    const light=new THREE.PointLight(0xffe4b0,9,8);light.position.set(0,2.43,-3);
    root.add(light,new THREE.HemisphereLight(0xfff8ed,0x9b8b78,1.15));
    const content=new THREE.Group();root.add(content);
    room={root,light,ramps:[],content,index,half,depth,step,rayGlass,large:half>3};
    if(room.large)makeAtrium(room,a,n,fill);
    else{
    const home=plan.category==='home'||plan.category==='penthouse';
    for(const [y,color,cut] of [[-.08,home?'#906848':'#7B7E80',n>1?-1:0],[2.92,'#E2E1DC',n<a.levels?1:0]]){
      if(!cut)box(root,5.25,.15,8.46,0,y,-4.16,color);
      else{
        box(root,5.25,.15,5.21,0,y,-2.535,color);
        box(root,3.7,.15,3.25,-cut*.775,y,-6.765,color);
        box(root,.31,.15,3.25,cut*2.47,y,-6.765,color);
        box(root,1.3,.17,3.25,cut*1.7,y+cut*3.2,-6.765,color);
      }
    }
    const pane=new THREE.Mesh(unit,new THREE.MeshPhysicalMaterial({color:0x96c6db,roughness:.13,clearcoat:.74,transparent:true,opacity:.44,depthWrite:false}));
    pane.position.set(-2.464,1.76,-3.8);pane.scale.set(.038,1.35,2.34);root.add(pane);room.panes=[pane];room.cleanup=()=>pane.material.dispose();
    for(const z of [-4.99,-3.8,-2.61])box(root,.08,1.43,.052,-2.435,1.76,z,'#574734');
    for(const s of [-1,1]){
      if(s===1)box(root,.13,3,8.5,s*2.55,1.43,-4.14,wall);
      else{
        for(const [h,d,y,z] of [[3,3.4,1.43,-6.69],[3,2.72,1.43,-1.25],[1.15,2.38,.506,-3.8],[.5,2.38,2.68,-3.8]])box(root,.13,h,d,-2.55,y,z,wall);
        box(root,.1,4,5,-4,1.7,-3.8,'#94aab8');
        for(let k=0;k<5;k++)box(root,.12,1.21,.5,-3.91,1.5,-5.4+k*.77,k%2?'#FFE3A7':'#4c626f');
      }
      box(root,.08,.13,8.45,s*2.46,.07,-4.18,'#312F30');
      if(s===1||a.levels===1)box(root,5.17,3,.14,0,1.43,s===1?.12:-8.34,wall);
      if(a.levels>1)box(root,1.62,3,.14,s*1.77,1.43,-8.34,wall);
    }
    box(root,1.92,2.53,.1,0,1.26,-.02,n===1?'#304756':'#534437');
    box(root,.06,.5,.07,.72,1.12,-.1,'#DEC8A7');
    if(a.levels>1){
      for(const sign of [-1,1]){
        if(n+sign<1||n+sign>a.levels)continue;
        for(let j=0;j<12;j++){
          const dz=-5.244-j*.2075;
          box(root,1.23,.272,.21,sign*1.71,sign*(j+.5)*step/12,dz,'#665E56');
          if(j%3===0)box(root,.04,.95,.04,sign*1.08,sign*(j+.5)*step/12+.48,dz,'#302F31');
        }
        box(root,.064,.06,4.1,sign*1.08,.97+sign*step/2,-6.39,'#DEC8A7').rotation.x=sign*.917;
      }
      box(root,1.8,.09,.11,0,2.57,-8.16,'#FFE3A7');
    }
    fill(room,index,a.id+'/'+n);
    }
    if(a.levels>1){
      lift={open:false,inside:false,panels:[],input:'',trip:0};
      for(const s of [-1,1]){
        lift.panels.push(box(root,.94,2.6,.11,.473*s,1.3,-depth+.03,'#887866'));
        box(root,.13,2.82,2.63,s*1.1,1.38,-depth-1.25,'#926c48');
        box(root,.054,2.65,.08,s*.97,1.33,-depth+.08,'#FFE3A7');
      }
      box(root,2.16,.12,2.65,0,-.06,-depth-1.26,'#434750');
      box(root,2.16,.12,2.65,0,2.75,-depth-1.26,'#FFE3A7');
      box(root,2.16,2.85,.15,0,1.37,-depth-2.52,'#384659');
    }
    root.traverse(o=>o.layers.set(layer));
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
      try{build(1)}catch(e){console.warn('Interior unavailable',e);leave();return 'Unable to enter this building';}
      transition='in';return room.plan.name;
    }
    const hit=near(...local(active,p));
    if(!hit)return '';
    if(hit.action==='exit'){transition='out';return 'Returning to street';}
    if(hit.action==='lift'){lift.open=true;return 'Walk inside · Type floor · Enter to go';}
    if(typeof hit.action==='number'){build(hit.action);transition='floor';return room.plan.name;}
    if(chair){chair=null;transition='stand';return 'Standing up';}
    if(hit.kind==='seat_socket'){putBack();chair=hit;returnTo=p.clone();return 'E · Stand up';}
    hit.use?.();return hit.label+' · '+(hit.on?'on':'off');
  }
  function move(from,to,dt){
    exitWait=Math.max(0,exitWait-dt);
    if(!active){
      scan-=dt;if(scan<=0){scanStreet(from);scan=.14;}
      const dist=nearest?Math.hypot(from.x-nearest.x,from.z-nearest.z):Infinity;
      for(const [a,{panels,width}] of doorways){
        const slide=(a===nearest&&dist<2.55)?.92:0;
        panels.forEach((m,i)=>{m.position.x+=((i?1:-1)*(width*.25+slide)-m.position.x)*(1-Math.exp(-10*dt));});
      }
      if(nearest&&ready&&!exitWait&&dist<2.36){
        const [x,z]=local(nearest,to);
        if(Math.abs(x)<(nearest.station?1.9:1.04)&&z<1.68&&z<local(nearest,from)[1]-.0001){
          const result=interact(from);
          if(active)return move(from,to,0);
          if(!nearest)return {inside:false,notice:result};
        }
      }
      const notice=dist<=3.35?(failed?'E · Retry interior':ready?'Walk in · '+(nearest.landmark||nearest.station||plans[choose(nearest,1)].name):'Preparing interior…'):'';
      return {inside:false,seated:false,notice};
    }
    if(transition==='out'){to.copy(entry);leave();exitWait=.6;return {inside:false,exited:true};}
    const a=active;
    room.tick(dt);
    if(room.shards?.visible){
      const g=room.shards,t=g.userData.age+=dt;
      g.visible=t<.64;
      for(let j=0;j<g.count;j++){
        const o=g.userData.part;
        o.position.set(Math.sin(j*43)*t*1.4,(Math.cos(j*17)+1.3)*t-5*t*t,Math.sin(j*12)*t);
        o.rotation.set(t*12+j,t*6,j+t*4);o.scale.setScalar(1-t/.72);o.updateMatrix();g.setMatrixAt(j,o.matrix);
      }
      g.instanceMatrix.needsUpdate=true;
    }
    if(transition==='stand')to.copy(returnTo);
    else if(transition)place(a,to,0,transition==='in'?-1.38:-room.depth+3,room.root.position.y);
    transition=null;
    let [x,z]=local(a,to);
    const {depth,half,large}=room;
    if(level===1&&z>-.44&&Math.abs(x)<1&&!chair){
      transition='out';return move(from,to,0);
    }
    if(lift){
      lift.panels.forEach((m,i)=>m.position.x=THREE.MathUtils.damp(m.position.x,(i?1:-1)*(lift.open?1.47:.473),10,dt));
      if(lift.exit){lift.exit=false;z=-depth+1.42;x=0;lift.input='';}
      else if(lift.open&&z< -depth-.57&&Math.abs(x)<.92&&!lift.inside){
        lift.inside=true;turn=room.root.rotation.y;showLift();
      }
      if(lift.inside){
        if(lift.trip){
          lift.time+=dt;
          const progress=THREE.MathUtils.smoothstep(lift.time,.52,1.02+Math.sqrt(Math.abs(level-lift.trip))*.46);
          lift.height=level+(lift.trip-level)*progress;
          room.root.position.y=a.y+(lift.height-1)*room.step;showLift();
          if(progress>=1){
            build(lift.trip);lift.open=true;lift.exit=true;
            return move(from,to,0);
          }
        }
        place(a,to,0,-depth-1.31,room.root.position.y);
        const face=turn;turn=undefined;
        return {inside:true,turn:face,notice:'Lift · '+level+' / '+a.levels+' · Number then Enter · E leave'};
      }
      if(z> -depth+3.6)lift.open=false;
    }
    if(!ride&&!chair&&large){
      for(const r of room.ramps){
        if(Math.abs(x-r.x)<.73&&Math.abs(z-r.start)<.32&&z<local(a,from)[1])ride={...r,t:0};
      }
    }
    if(ride){
      ride.t=Math.min(1,ride.t+dt/5.2);
      const {x:lane,t,s,start,run}=ride;
      if(t===1){build(level+s);place(a,to,lane,start-run-.52,room.root.position.y);}
      else place(a,to,lane,start-run*t,room.root.position.y+s*t*room.step);
      return {inside:true,notice:'Escalator   '+(t===1?level:level+s)+' / '+a.levels};
    }
    let stair=0;
    if(chair){x=chair.x;z=chair.z;}
    else{
      x=clamp(x,-half+(large?1.85:.33),half-(large?1.85:.33));
      z=clamp(z,-depth+(lift?.open&&Math.abs(x)<.86?-1.85:.54),-.39);
      if(room.void){
        const {gap,front,back}=room.void;
        if(Math.abs(x)<gap+.22&&z<front+.22&&z>back-.22)[x,z]=local(a,from);
      }
      for(const r of room.ramps)if(Math.abs(x-r.x)<.96&&z<r.start-.36&&z>r.start-r.run-.21)[x,z]=local(a,from);
      for(const o of room.objects){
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
        const t=clamp((-z-depth+run+(large?1.15:.57))/run,0,1);
        stair=t*room.step*(dir<0?-1:1);
        if(t>=.99){
          stairWait=true;build(level+dir);x=0;z=-depth+3.2;stair=0;
          turn=room.root.rotation.y;
        }
      }
    }
    const height=chair?(chair.height>1.2?.31:0):0;
    place(a,to,x,z,room.root.position.y+height+stair);
    const hit=near(x,z);
    const prop=carried?' · G put back':!chair&&nearbyProp(x,z)?' · G pick up':'';
    const face=turn;turn=undefined;
    return {inside:true,turn:face,seated:!!chair,yaw:chair?room.root.rotation.y+chair.angle:undefined,
      notice:(a.station&&level===1?a.station:room.plan.name)+' · '+level+'/'+a.levels+(hit?' · E '+hit.label:a.levels>1?' · Stairs and lift at rear':'')+prop};
  }
  function clampCamera(p){
    if(!active)return;
    const [x,z]=local(active,p),y=room.root.position.y;
    const cabin=lift?.inside;
    const edge=cabin?.94:room.half-.22;
    place(active,p,clamp(x,-edge,edge),clamp(z,-room.depth+(cabin?-2.4:.18),cabin?-room.depth-.1:-.24),
      clamp(p.y,y+(room.large?-3.9:-2.8),y+(room.large?7.9:4.85)));
  }
  function leave(){
    stairWait=false;turn=undefined;destroyRoom();active=nearest=chair=entry=returnTo=transition=null;scan=0;
    for(const d of doorways.values())d.g.removeFromParent();
    doorways.clear();
  }
  function dispose(){
    leave();shell.material.dispose();unit.dispose();paint.dispose();
    for(const list of library.values())for(const {geo} of list)geo.dispose();
    for(const m of palette.values())m.dispose();
    library.clear();state.clear();palette.clear();
  }
  const shell=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
  function wallHit(ray){
    if(room){
      room.root.updateMatrixWorld(true);
      const meshes=[];
      room.root.traverseVisible(m=>{if(m.isMesh&&!m.userData.glass&&!m.isInstancedMesh&&m.geometry===unit)meshes.push(m);});
      if(room.large)room.root.traverseVisible(m=>{if(m.isInstancedMesh&&m!==room.shards)meshes.push(m);});
      return ray.intersectObjects(meshes,false)[0];
    }
    const map=course.data?.usingSurvey?course.data.survey:course.data,hits=[];
    for(const {geometry} of sites.get(map)?.values()??[]){
      if(!geometry.boundingSphere)geometry.computeBoundingSphere();
      if(!ray.ray.intersectsSphere(geometry.boundingSphere))continue;
      shell.geometry=geometry;shell.raycast(ray,hits);
    }
    return hits.sort((a,b)=>a.distance-b.distance)[0];
  }
  function shatter(ray){
    if(!room?.panes)return false;
    const hit=ray.intersectObjects(room.panes.filter(o=>o.visible),false)[0];
    if(!hit)return false;
    hit.object.visible=false;
    if(!room.shards){
      const g=room.shards=new THREE.InstancedMesh(new THREE.TetrahedronGeometry(.046),new THREE.MeshStandardMaterial({color:0xa6e3f7,transparent:true,opacity:.67,roughness:.11,metalness:.35}),29);
      g.userData.part=new THREE.Object3D();g.frustumCulled=false;g.layers.set(layer);room.root.add(g);
    }
    room.shards.userData.age=0;room.shards.visible=true;
    room.shards.position.copy(room.root.worldToLocal(hit.point.clone()));
    return hit.point;
  }
  return {move,interact,leave,dispose,clampCamera,grab,followHand,putBack,floorKey,shatter,wallHit,
    get riding(){return !!ride;},get inLift(){return !!lift?.inside;},get carrying(){return !!carried;}};
}
