import * as THREE from './vendor/three.module.js';
import {plans,choose} from './room-plans.js';
import {prepareFurniture,furniture} from './room-furniture.js';
import stations from './firehouses.js';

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
  for(let i=0;i<p.length;i+=9){
    const rise=localRise.array[i/3];
    if(rise<2.8)continue;
    // A lower wall triangle has two vertices near grade and a tall edge.
    let c=i;
    if(p[i+4]>p[c+1])c=i+3;
    if(p[i+7]>p[c+1])c=i+6;
    const a=i+(c-i+3)%9,b=i+(c-i+6)%9;
    if(p[c+1]-Math.max(p[a+1],p[b+1])<2.65||Math.abs(p[a+1]-p[b+1])>1.5)continue;
    if((p[c]!==p[a]||p[c+2]!==p[a+2])&&(p[c]!==p[b]||p[c+2]!==p[b+2]))continue;
    const dx=p[b]-p[a],dz=p[b+2]-p[a+2],width=Math.hypot(dx,dz);
    if(width<2.35)continue;
    const x=(p[a]+p[b])/2,z=(p[a+2]+p[b+2])/2,y=data.getHeight(x,z);
    if(Math.abs(y-(p[a+1]+p[b+1])*.5)>2.5)continue;
    const style=facadeStyle.array[i/3];
    const id=style===Math.fround(.45)?Math.floor(x/8)+','+Math.floor(z/8):String(style);
    for(const sign of [1,-1]){
      const nx=-sign*dz/width,nz=sign*dx/width;
      const cell=d=>data.getCell(x+nx*d,z+nz*d);
      const outside=cell(2.2);
      if(!outside||outside===5||outside===2||![1,3,4,6].includes(outside))continue;
      const score=(cell(-1.8)===5?8:0)+(outside===3?6:0)+(cell(5)===2||cell(9)===2?3:0)+Math.min(width,16)*.1;
      if((selected.get(id)?.score??-1)>=score)continue;
      selected.set(id,{x,z,y,nx,nz,width,score,id,levels:Math.max(1,Math.floor((rise+.45)/3.25))});
    }
  }
  const doors=Array.from(selected.values()),matches=new Map();
  for(const d of doors){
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
export function createRooms({scene,course}){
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
    if(carried){carried.returning=true;return carried.origin.clone().applyMatrix4(room.content.matrixWorld);}
    const prop=nearbyProp(...local(active,p));
    if(!prop)return;
    carried={node:prop.node,origin:prop.node.position.clone(),height:prop.h,time:0};
    return prop.node.getWorldPosition(new THREE.Vector3());
  }
  function followHand(hand,dt){
    if(!carried||!hand)return;
    hand.getWorldPosition(palm);
    room.content.worldToLocal(palm);
    palm.y-=carried.height*.27;
    carried.time=clamp(carried.time+(carried.returning?-1:1)*dt*2.5,0,1);
    carried.node.position.lerpVectors(carried.origin,palm,THREE.MathUtils.smoothstep(carried.time,.26,1));
    if(carried.returning&&!carried.time)putBack();
  }
  function destroyRoom(){
    putBack();
    if(!room)return;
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
      prepareFurniture().then(()=>{ready=true}).catch(e=>{console.warn(e);failed=true}).finally(()=>{loading=false});
    }
  }
  function build(n){
    destroyRoom();level=n;
    const a=active,index=choose(a,n),plan=plans[index],wall=plan.wall;
    const root=groupAt(a,a.y+3.25*(n-1));
    const light=new THREE.PointLight(0xffe4b0,9,8);light.position.set(0,2.43,-3);
    root.add(light,new THREE.HemisphereLight(0xfff8ed,0x9b8b78,1.15));
    const content=new THREE.Group();root.add(content);
    room={root,light,content};
    const home=plan.category==='home'||plan.category==='penthouse';
    box(root,5.25,.15,8.46,0,-.08,-4.16,home?'#906848':'#7B7E80');
    box(root,5.25,.15,8.46,0,2.92,-4.16,'#E2E1DC');
    for(const s of [-1,1]){
      box(root,.13,3,8.5,s*2.55,1.43,-4.14,wall);
      box(root,.08,.13,8.45,s*2.46,.07,-4.18,'#312F30');
      box(root,5.17,3,.14,0,1.43,s===1?.12:-8.34,wall);
    }
    box(root,1.92,2.53,.1,0,1.26,-.02,n===1?'#304756':'#534437');
    box(root,.06,.5,.07,.72,1.12,-.1,'#DEC8A7');
    if(a.levels>1){
      for(const sign of [-1,1]){
        if(n+sign<1||n+sign>a.levels)continue;
        for(let j=0;j<12;j++){
          const dz=-5.72-j*.22;
          box(root,1.23,.142,.23,sign*1.71,j*.138+.03,dz,'#665E56');
          if(j%3===0)box(root,.04,.95,.04,sign*1.08,j*.138+.48,dz,'#302F31');
        }
        box(root,.064,.06,3.11,sign*1.08,1.72,-6.94,'#DEC8A7').rotation.x=.56;
      }
      for(const s of [-1,1])box(root,.84,2.54,.12,.44*s,1.26,-8.17,'#687481');
      box(root,1.8,.09,.11,0,2.57,-8.16,'#FFE3A7');
    }
    fill(room,index,a.id+'/'+n);
    root.traverse(o=>o.layers.set(layer));
  }
  function near(x,z){
    if(chair)return {label:'stand',action:'stand'};
    if(z> -1.1&&Math.abs(x)<1.04)return {label:level===1?'return to street':'return to lobby',action:level===1?'exit':1};
    if(active.levels>1&&z< -5.45){
      if(Math.abs(x)>1.02){
        const target=level+Math.sign(x);
        if(target>=1&&target<=active.levels)return {label:'stairs to floor '+target,action:target};
      }
      if(Math.abs(x)<1&&z< -6.4)return {label:level===active.levels?'lift to lobby':'lift to top floor',action:level===active.levels?1:active.levels};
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
      try{build(1)}catch(e){console.warn('Interior unavailable',e);leave();return 'Unable to enter this building';}
      transition='in';return room.plan.name;
    }
    const hit=near(...local(active,p));
    if(!hit)return '';
    if(hit.action==='exit'){transition='out';return 'Returning to street';}
    if(typeof hit.action==='number'){build(hit.action);transition='floor';return room.plan.name;}
    if(chair){chair=null;transition='stand';return 'Standing up';}
    if(hit.kind==='seat_socket'){putBack();chair=hit;returnTo=p.clone();return 'E · Stand up';}
    hit.use?.();return hit.label+' · '+(hit.on?'on':'off');
  }
  function move(from,to,dt){
    if(!active){
      scan-=dt;if(scan<=0){scanStreet(from);scan=.14;}
      const dist=nearest?Math.hypot(from.x-nearest.x,from.z-nearest.z):Infinity;
      for(const [a,{panels,width}] of doorways){
        const slide=(a===nearest&&dist<2.55)?.92:0;
        panels.forEach((m,i)=>{m.position.x+=((i?1:-1)*(width*.25+slide)-m.position.x)*(1-Math.exp(-10*dt));});
      }
      const notice=dist<=3.35?(failed?'E · Retry interior':ready?'E · Enter '+(nearest.landmark||nearest.station||plans[choose(nearest,1)].name):'Preparing interior…'):'';
      return {inside:false,seated:false,notice};
    }
    if(transition==='out'){to.copy(entry);leave();return {inside:false,exited:true};}
    const a=active;
    room.tick(dt);
    if(transition==='stand')to.copy(returnTo);
    else if(transition)place(a,to,0,transition==='in'?-1.38:-5.2,room.root.position.y);
    transition=null;
    let [x,z]=local(a,to);
    if(chair){x=chair.x;z=chair.z;}
    else{
      x=clamp(x,-2.17,2.17);z=clamp(z,-7.62,-.39);
      for(const o of room.objects){
        const edge=Math.abs(o.x)-o.d*.5-.21;
        if(x*Math.sign(o.x)>edge&&Math.abs(z-o.z)<o.w*.5+.23)x=Math.sign(o.x)*Math.max(0,edge);
      }
      if(Math.abs(x)>1&&a.levels>1)z=Math.max(z,-6.03);
    }
    const height=chair?(chair.height>1.2?.31:0):0;
    place(a,to,x,z,room.root.position.y+height);
    const hit=near(x,z);
    const prop=carried?' · G put back':!chair&&nearbyProp(x,z)?' · G pick up':'';
    return {inside:true,seated:!!chair,yaw:chair?room.root.rotation.y+chair.angle:undefined,
      notice:(a.station&&level===1?a.station:room.plan.name)+' · '+level+'/'+a.levels+(hit?' · E '+hit.label:a.levels>1?' · Stairs and lift at rear':'')+prop};
  }
  function clampCamera(p){
    if(!active)return;
    const [x,z]=local(active,p),y=room.root.position.y;
    place(active,p,clamp(x,-2.26,2.26),clamp(z,-7.92,-.24),clamp(p.y,y+.27,y+2.62));
  }
  function leave(){
    destroyRoom();active=nearest=chair=entry=returnTo=transition=null;scan=0;
    for(const d of doorways.values())d.g.removeFromParent();
    doorways.clear();
  }
  function dispose(){
    leave();unit.dispose();paint.dispose();
    for(const list of library.values())for(const {geo} of list)geo.dispose();
    for(const m of palette.values())m.dispose();
    library.clear();state.clear();palette.clear();
  }
  return {move,interact,leave,dispose,clampCamera,grab,followHand,putBack,get carrying(){return !!carried;}};
}
