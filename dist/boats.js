import * as THREE from './vendor/three.module.js';
import {clamp,wrapAngle} from './data.js';
import {loadFleetModel,normalizeFleetModel} from './imported-vehicles.js?v=29';

export const marinas=[
  {id:'hudson-marina',name:'Hudson River Boat Garage',x:-2108,z:3025,heading:-Math.PI/2,marina:true},
  {id:'east-river-marina',name:'East River Boat Garage',x:994,z:3500,heading:-3,marina:true},
  {id:'jamaica-bay-marina',name:'Jamaica Bay Boat Garage',x:14916,z:16414,heading:Math.PI,marina:true},
];

export const boats=[
  {id:'runabout',name:'Harbor Runabout',length:6.1,width:2.24,mass:1240,power:119000,top:19.6,draft:.39,response:1.22,color:'#23536d'},
  {id:'patrol',name:'Utility RIB',length:7.4,width:2.62,mass:1750,power:186000,top:23.5,draft:.44,response:1.38,color:'#a54b2a'},
  {id:'cruiser',name:'Aster Motor Yacht',length:17.2,width:4.7,mass:28800,power:1060000,top:15.4,draft:1.02,response:.62,color:'#243b49'},
  {id:'destroyer',name:'Sentinel Destroyer',length:118,width:13.8,mass:4700000,power:24500000,top:14.4,draft:3.25,response:.13,color:'#65727e'},
  {id:'superyacht',name:'Superyacht',model:'superyacht',length:95,width:20.85,mass:3450000,power:9800000,top:12.2,draft:4.2,response:.12,color:'#dae1e4',bridgeHeight:12.6,bridgeForward:.19},
  {id:'missouri',name:'Missouri',model:'missouri',length:265,width:33,mass:47500000,power:158000000,top:16.1,draft:6.25,response:.065,color:'#74818a',bridgeHeight:23.5,bridgeForward:.19},
];

export async function replaceBoatModel(spec,color){
  const raw=await loadFleetModel(spec.model);
  const {root}=normalizeFleetModel(raw,spec.length,-Math.PI/2,0);
  root.traverse(mesh=>{
    if(!mesh.isMesh)return;
    mesh.castShadow=true;mesh.receiveShadow=true;
    for(const mat of [].concat(mesh.material))if(/hull_main|yacht_body$/i.test(mat.name))mat.color.set(color);
  });
  return root;
}

export function waterWave(x,z,t,wet=0){
  const sway=x*.36+z*.26-t*1.55+Math.sin(-x*.102+z*.119+t*.42)*.56;
  return (.15*Math.sin(sway)+.029*Math.sin(sway*2+.45)+.079*Math.sin(-x*.32+z*.68+t*2.25)+.033*Math.sin(x*.86-z*.45-t*2.7))*(1+wet*.65);
}

export function hullClear(spec,depth,x,z,yaw,margin=0,lead=0){
  const fx=Math.sin(yaw),fz=Math.cos(yaw),halfLength=spec.length*.45,halfWidth=spec.width*.44;
  function wet(a,b){return depth(x+a*fx+b*fz,z+a*fz-b*fx)>spec.draft+margin;}
  return wet(0,0)&&wet(halfLength+lead,0)&&wet(-halfLength,0)&&
    wet(0,halfWidth)&&wet(0,-halfWidth)&&wet(halfLength*.74,halfWidth*.74)&&wet(halfLength*.74,-halfWidth*.74)&&
    wet(-halfLength*.74,halfWidth*.74)&&wet(-halfLength*.74,-halfWidth*.74);
}

export function boatBerth(spec,marina,data){
  const depth=data.boatDepth??data.waterDepth;
  const distances=spec.length<35?[0,9,18,33,55,90,130]:[108,140,180,230,295,375,520];
  for(const origin of [marina,...(data.marinas??marinas).filter(item=>item.id!==marina.id)]){
    for(const distance of distances)for(const offset of [0,.36,-.36,.70,-.70,1.1,-1.1,1.65,-1.65]){
      const heading=origin.heading+offset;
      const x=origin.x+Math.sin(heading)*distance,z=origin.z+Math.cos(heading)*distance;
      if(hullClear(spec,depth,x,z,heading,.16,Math.min(80,spec.length*.35)))return {x,z,heading,marina:origin};
    }
  }
  return null;
}

export function createBoat(spec,marina,data,level){
  const berth=boatBerth(spec,marina,data);
  if(!berth)throw new Error('No clear water for that hull near the marinas');
  const s={x:berth.x,z:berth.z,y:level,v:0,lateral:0,yaw:berth.heading,pitch:0,roll:0,heave:0,
    rate:0,rollRate:0,rudder:0,throttle:0,brake:0,waterDepth:1,flood:0,damage:0,hit:0,parked:false,boat:true,length:spec.length,travel:0};
  const damping=(x,y,k,dt)=>x+(y-x)*(1-Math.exp(-dt*k));
  const depth=data.boatDepth??data.waterDepth;
  function update(dt,input,wet,time){
    const brake=input.hand?1:input.brake;
    const throttle=input.throttle-(input.hand?0:input.brake*.52);
    const v=s.v,ground=Math.abs(v);
    const offshore=spec.length>=65,customHull=spec.length>=15;
    s.hit=Math.max(0,s.hit-dt*1.6);
    s.throttle=damping(s.throttle,Math.abs(throttle),3.5,dt);
    s.brake=brake;
    const drag=v*Math.abs(v)*(spec.power/(spec.top**3))*(1+wet*.05);
    const thrust=throttle*spec.power/Math.max(5,ground)*(1-s.damage*.62);
    const resistance=spec.mass*(offshore?.009:customHull?.059:.17);
    s.v=s.parked?0:clamp(v+(thrust-drag-v*(resistance+brake*(input.hand?spec.mass*(offshore?.21:1.6):0)))*dt/spec.mass,-spec.top*.26,spec.top*1.03);
    const rudderTarget=s.parked?0:clamp(input.steer,-1,1);
    s.rudder=damping(s.rudder,rudderTarget,offshore?.55:customHull?1.32:2.72,dt);
    const flow=ground+Math.abs(throttle)*(offshore?1.25:2.4);
    const radius=spec.length*(offshore?2.65:customHull?1.73:1.22)+ground*ground*(offshore?.13:.21);
    const yawTarget=s.rudder*Math.min(spec.response,flow/radius)*Math.sign(v||throttle||1);
    s.rate=damping(s.rate,yawTarget,offshore?.62:customHull?1.05:2.15,dt);
    s.lateral=s.parked?0:damping(s.lateral,-s.rate*s.v*(offshore?.68:.34),2.3+ground*.13,dt);
    const yaw=wrapAngle(s.yaw+s.rate*dt),fx=Math.sin(yaw),fz=Math.cos(yaw);
    const dx=(s.v*fx+s.lateral*fz)*dt,dz=(s.v*fz-s.lateral*fx)*dt;
    const x=s.x+dx,z=s.z+dz;
    if(hullClear(spec,depth,x,z,yaw)){
      s.x=x;s.z=z;s.yaw=yaw;s.travel+=Math.hypot(dx,dz);
    }else if(Math.abs(s.v)>.04||Math.abs(s.rate)>.04){
      if(ground>1.3){s.hit=Math.min(1,ground*.12);s.damage=clamp(s.damage+ground*.016,0,1);}
      s.v=ground>1?-s.v*.16:0;s.lateral*=.2;s.rate*=.25;
    }
    const px=s.x,pz=s.z,halfL=spec.length*.36,halfW=spec.width*.38;
    const wave=(a,b)=>waterWave(px+a*fx+b*fz,pz+a*fz-b*fx,time,wet);
    const bow=wave(halfL,0),stern=wave(-halfL,0),left=wave(0,-halfW),right=wave(0,halfW);
    const lift=clamp(ground/spec.top,0,1);
    const waveGain=offshore?.46:1;
    const rest=(data.getWaterLevel?.(px,pz)??level)-(customHull?0:spec.draft-.12)+(bow+stern+left+right)*.25*waveGain+lift*(offshore?.035:.13);
    s.heave+=(rest-s.y)*14*dt-s.heave*4.8*dt;s.y+=s.heave*dt;
    s.pitch=damping(s.pitch,-Math.atan2(bow-stern,halfL*2)*waveGain-s.throttle*lift*(offshore?.006:.033),offshore?1.5:4.2,dt);
    const heelLimit=offshore?.105:customHull?.17:.31;
    const heel=clamp(Math.atan2(right-left,halfW*2)*waveGain-Math.atan2(s.rate*s.v,9.81)*.51,-heelLimit,heelLimit);
    const stiffness=offshore?1.9:customHull?3.8:8.3;
    s.rollRate+=(stiffness*(heel-s.roll)-Math.sqrt(stiffness)*1.65*s.rollRate)*dt;
    s.roll=clamp(s.roll+s.rollRate*dt,-heelLimit,heelLimit);
    if(Math.abs(s.roll)>=heelLimit)s.rollRate=0;
  }
  function anchor(){if(Math.abs(s.v)>1.05)return false;s.parked=!s.parked;return true;}
  return {state:s,spec,marina:berth.marina,berth,update,anchor};
}

function part(group,material,size,x,y,z){
  const m=new THREE.Mesh(new THREE.BoxGeometry(...size),material);m.position.set(x,y,z);group.add(m);return m;
}
const paint=(color,roughness=.56)=>new THREE.MeshStandardMaterial({color,roughness,metalness:.12,side:THREE.DoubleSide});

export function boatVisual(spec,color){
  if(spec.length>=15)return shipVisual(spec.model?{...spec,id:spec.length>=65?'destroyer':'cruiser'}:spec,color);
  const group=new THREE.Group();
  const [l,w]=[spec.length,spec.width],shell=paint(color||spec.color,.35),deck=paint(0xd5d7cb),trim=paint(0x23282a),glass=paint(0x42616f,.24),rubber=paint(0x2e3030,.82);
  const points=[],indices=[];
  const profiles=[[-.50,.43,.82],[-.29,.5,1],[.09,.49,.94],[.34,.35,.70],[.49,.025,.18]];
  for(const [z,width,keel] of profiles)points.push(-w*width,.81,z*l,-w*width*.87,.34,z*l,0,.35*(1-keel),z*l,w*width*.87,.34,z*l,w*width,.81,z*l);
  for(let i=0;i<4;i++){
    for(let j=0;j<4;j++){const a=i*5+j,b=a+5;indices.push(a,b,a+1,b,b+1,a+1);}
    indices.push(i*5,i*5+4,i*5+5,i*5+4,i*5+9,i*5+5);
  }
  indices.push(0,1,2,0,2,4,2,3,4);
  const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(points,3));geo.setIndex(indices);geo.computeVertexNormals();
  group.add(new THREE.Mesh(geo,shell));
  part(group,deck,[w*.78,.12,l*.51],0,.82,-l*.14);
  part(group,trim,[w*.74,.14,l*.13],0,.96,-l*.33);
  for(const side of [-1,1]){
    part(group,deck,[w*.25,.25,l*.15],side*w*.21,1.01,-l*.14);
    part(group,trim,[w*.25,.34,.13],side*w*.21,1.16,-l*.20);
    part(group,trim,[.055,.087,l*.55],side*w*.487,.76,-l*.12);
    if(spec.id==='patrol'){
      const float=new THREE.Mesh(new THREE.CapsuleGeometry(.19,l*.67,4,10),rubber);
      float.rotation.x=Math.PI/2;float.position.set(side*w*.44,.72,-l*.08);group.add(float);
    }
    const nav=new THREE.Mesh(new THREE.SphereGeometry(.055,8,5),new THREE.MeshBasicMaterial({color:side<0?0xff3432:0x4ff4a2}));
    nav.position.set(side*w*.46,.84,l*.13);group.add(nav);
  }
  const cruiser=spec.id==='cruiser',consoleZ=l*.075;
  part(group,deck,[w*(cruiser?.77:.56),cruiser?.91:.32,l*.17],0,cruiser?1.27:.96,consoleZ);
  const shield=part(group,glass,[w*(cruiser?.69:.59),cruiser?.40:.30,.038],0,cruiser?1.68:1.24,consoleZ+l*.085);
  shield.rotation.x=-.29;
  if(cruiser){
    for(const side of [-1,1])part(group,glass,[.036,.35,l*.139],side*w*.387,1.67,consoleZ);
    part(group,deck,[w*.86,.13,l*.21],0,1.95,consoleZ);
  }
  part(group,trim,[w*.22,.55,l*.084],0,.59,-l*.51);
  part(group,deck,[w*.235,.20,l*.09],0,.91,-l*.51);
  return group;
}


function shipVisual(spec,tint){
  const group=new THREE.Group(),warship=spec.id==='destroyer',l=spec.length,w=spec.width;
  const topsides=paint(tint||spec.color,.33),bottom=paint(warship?0x423737:0x17262e,.64);
  const stripe=paint(warship?0x313939:0xc7cfd0,.51);
  const deck=paint(warship?0x5d6263:0xb98e65,.75),trim=paint(warship?0x626f76:0xe4e3d9,.37);
  const glass=paint(warship?0x283741:0x182e3c,.24),metal=paint(0x939fa1,.37),rubber=paint(0x24282a,.8);
  const freeboard=warship?4.4:.97;
  const ribs=[[-.50,.73,.17],[-.40,.94,.02],[-.28,1,-.06],[-.12,1,0],[.07,.96,.08],[.25,.81,.25],[.39,.56,.57],[.51,.038,1.05]];
  const shape=new THREE.CatmullRomCurve3(ribs.map(p=>new THREE.Vector3(...p)));
  const rings=shape.getPoints(warship?63:46);
  const outline=[];
  for(const r of rings){
    const z=r.x*l,beam=r.y*w*.5,sheer=freeboard+Math.max(0,r.z)*(warship?2.05:.34);
    outline.push({z,beam,sheer});
  }
  function surface(y,z,x,material){
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(x,3));g.setIndex(z);
    g.computeVertexNormals();const m=new THREE.Mesh(g,material);m.castShadow=y;m.receiveShadow=y;group.add(m);
  }
  const levels=[
    {y:-spec.draft*.96,width:.005},
    {y:-spec.draft*.73,width:.44},
    {y:-spec.draft*.21,width:.86},
    {y:.03,width:.93},
    {y:warship?.31:.12,width:.94},
    {y:freeboard*.64,width:.99},
    {y:freeboard,width:1},
  ];
  for(const side of [-1,1]){
    for(let k=1;k<levels.length;k++){
      const positions=[],idx=[];
      for(const {z,beam,sheer} of outline){
        for(const level of [levels[k-1],levels[k]]){
          const y=level.y+Math.max(0,level.y/freeboard)*(sheer-freeboard);
          positions.push(side*level.width*beam,y,z);
        }
      }
      for(let i=0;i<positions.length/3-2;i+=2)idx.push(i,i+2,i+1,i+1,i+2,i+3);
      surface(false,idx,positions,k<4?bottom:k===4?stripe:topsides);
    }
  }
  const deckPoints=[],deckIndex=[];
  for(const {z,beam,sheer} of outline)deckPoints.push(-beam,sheer,z,beam,sheer,z);
  for(let i=0;i<deckPoints.length/3-2;i+=2)deckIndex.push(i,i+2,i+1,i+1,i+2,i+3);
  surface(false,deckIndex,deckPoints,deck);
  const transom=outline[0];
  const back=new THREE.Shape().moveTo(-transom.beam,transom.sheer).lineTo(-transom.beam*.91,.06)
    .lineTo(-transom.beam*.48,-spec.draft*.72).lineTo(0,-spec.draft*.95).lineTo(transom.beam*.48,-spec.draft*.72)
    .lineTo(transom.beam*.91,.06).lineTo(transom.beam,transom.sheer).closePath();
  const stern=new THREE.Mesh(new THREE.ShapeGeometry(back),topsides);stern.position.z=transom.z;group.add(stern);

  function loft(y,depth,width,front,back,material,edge=.11){
    const p=new THREE.Shape().moveTo(-width*.42,back).lineTo(width*.42,back)
      .quadraticCurveTo(width*.5,back,width*.5,back+edge)
      .lineTo(width*.44,front-edge).quadraticCurveTo(width*.44,front,width*.34,front)
      .lineTo(-width*.34,front).quadraticCurveTo(-width*.44,front,-width*.44,front-edge)
      .lineTo(-width*.5,back+edge).quadraticCurveTo(-width*.5,back,-width*.42,back);
    const geometry=new THREE.ExtrudeGeometry(p,{depth,bevelEnabled:false,curveSegments:5}).rotateX(Math.PI/2);
    // The extrusion points down after the quarter turn so the upper edge is at y.
    const mesh=new THREE.Mesh(geometry,material);mesh.position.y=y;group.add(mesh);return mesh;
  }
  function tube(points,radius,material){
    const path=new THREE.CatmullRomCurve3(points);
    const mesh=new THREE.Mesh(new THREE.TubeGeometry(path,points.length*2,radius,5,false),material);group.add(mesh);
  }
  if(warship){
    const y=freeboard;
    loft(y+5.0,5.0,w*.78,l*.20,-l*.27,trim,1.5);
    loft(y+8.1,3.2,w*.66,l*.18,-l*.025,trim,1.24);
    loft(y+8.63,.65,w*.67,l*.194,-l*.044,metal,1.32);
    for(let i=-3;i<=3;i++){
      const m=part(group,glass,[w*.074,.68,.12],i*w*.077,y+7.45,l*.181);
      m.rotation.x=.14;
    }
    for(const side of [-1,1]){
      for(let i=0;i<9;i++)part(group,rubber,[.085,.55,1.56],side*w*.365,y+3.32,-l*.225+i*4.2);
      for(const z of [-l*.3,l*.243]){
        part(group,metal,[.14,.15,8],side*w*.38,y+1,z);
      }
    }
    const mast=new THREE.Mesh(new THREE.CylinderGeometry(.48,1.55,11,7),trim);mast.position.set(0,y+13.7,-l*.034);group.add(mast);
    part(group,glass,[6.4,.76,1.25],0,y+18.74,-l*.034);
    part(group,trim,[4.25,.3,1.8],0,y+17.7,-l*.034);
    for(const z of [-l*.10,-l*.165]){part(group,trim,[4.3,1.8,4.0],0,y+5.9,z);part(group,rubber,[3.6,.28,3.3],0,y+6.93,z);}
    const round=new THREE.Mesh(new THREE.TorusGeometry(w*.30,.095,6,56),metal);
    round.rotation.x=Math.PI/2;round.position.set(0,y+.177,-l*.362);group.add(round);
    part(group,metal,[1,.04,w*.39],0,y+.171,-l*.362);
    const mounts=[];
    for(const z of [l*.333,-l*.244]){
      const platform=new THREE.Mesh(new THREE.CylinderGeometry(1.48,1.58,.45,12),rubber);
      platform.position.set(0,y+.3,z);group.add(platform);
      const yaw=new THREE.Group();yaw.position.set(0,y+.62,z);group.add(yaw);
      const head=new THREE.Mesh(new THREE.CylinderGeometry(1.19,1.48,1.14,8).rotateY(Math.PI/8),trim);
      head.position.y=.49;yaw.add(head);
      const pitch=new THREE.Group();pitch.position.set(0,.71,.46);yaw.add(pitch);
      const prop=new THREE.Mesh(new THREE.CylinderGeometry(.105,.213,3.9,12).rotateX(Math.PI/2),metal);
      prop.position.z=1.96;pitch.add(prop);mounts.push({yaw,pitch});
    }
    group.userData.mounts=mounts;
  }else{
    const y=freeboard;
    loft(y+.56,.59,w*.82,l*.258,-l*.23,trim,.53);
    loft(y+1.21,.69,w*.74,l*.222,-l*.21,glass,.47);
    loft(y+1.46,.25,w*.80,l*.234,-l*.235,trim,.59);
    loft(y+1.92,.47,w*.57,l*.13,-l*.197,glass,.34);
    loft(y+2.09,.18,w*.64,l*.15,-l*.213,trim,.46);
    for(const side of [-1,1]){
      for(const z of [-2.50,-1.1,.35,1.8]){
        const pane=part(group,trim,[.038,.72,.095],side*w*.351,y+.86,z);
        pane.rotation.x=.24;
      }
      for(let i=0;i<5;i++)part(group,rubber,[.033,.137,.43],side*w*.46,y*.62,-l*.28+i*.64);
      for(let i=0;i<3;i++)part(group,metal,[w*.15,.098,1.13],side*w*.23,y+.09+i*.13,-l*.45+i*.23);
    }
    const seams=paint(0x735943,.89);
    for(let i=0;i<13;i++)part(group,seams,[.021,.014,l*.185],(i-6)*w*.053,y+.024,-l*.38);
    part(group,trim,[w*.76,.10,1.2],0,y*.48,-l*.516);
    part(group,trim,[w*.65,.21,l*.13],0,y+.188,-l*.32);
    part(group,metal,[.14,.67,.13],0,y+2.33,-l*.07);
    part(group,trim,[.86,.15,.28],0,y+2.65,-l*.07);
  }
  const spacing=warship?7:3.2;
  for(const side of [-1,1]){
    const rail=outline.filter((_,i)=>i%3===0||i===outline.length-1);
    tube(rail.map(p=>new THREE.Vector3(side*p.beam*.94,p.sheer+(warship?.83:.41),p.z)),warship?.055:.027,metal);
    for(let z=-l*.44;z<l*.43;z+=spacing){
      const p=outline.reduce((best,p)=>Math.abs(z-p.z)<Math.abs(z-best.z)?p:best);
      part(group,metal,[warship?.085:.04,warship?.83:.41,warship?.085:.04],side*p.beam*.94,p.sheer+(warship?.41:.20),p.z);
    }
    const m=new THREE.Mesh(new THREE.SphereGeometry(warship?.16:.065,8,5),new THREE.MeshBasicMaterial({color:side<0?0xff342e:0x23d78b}));
    m.position.set(side*w*.35,freeboard+(warship?6:1.8),l*.19);group.add(m);
  }
  return group;
}

export function makeMarinas(scene,data,level){
  const wood=paint(0x7a624d,.91),metal=paint(0x3d4b51,.81),rubber=paint(0x202429,.83);
  const floats=[];
  for(const [i,dock] of marinas.entries()){
    const g=new THREE.Group(),fx=Math.sin(dock.heading),fz=Math.cos(dock.heading);
    g.position.set(dock.x+fz*8,level,dock.z-fx*8);g.rotation.y=dock.heading;
    const pier=part(g,wood,[4.2,.28,25],0,.29,-7.4);
    for(const side of [-1,1]){
      part(g,rubber,[.14,.23,25],side*2.07,.31,-7.4);
      for(const z of [-18,-11,-4,3])part(g,metal,[.25,1.8,.25],side*1.83,.58,z);
    }
    const display=boatVisual(boats[i],boats[i].color);
    display.position.set(-4.2,-.29,-10);g.add(display);
    scene.add(g);floats.push(g);
  }
  return (time,wet)=>{for(const g of floats)g.position.y=level+waterWave(g.position.x,g.position.z,time,wet)*.48;};
}

