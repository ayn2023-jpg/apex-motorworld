import * as THREE from './vendor/three.module.js';
import { clamp } from './data.js';

function signTexture(lines,{background='#161e29',accent='#ff684a'}={}) {
  const bitmap=document.createElement('canvas');
  bitmap.width=512;bitmap.height=192;
  const g=bitmap.getContext('2d');
  g.fillStyle=background;g.fillRect(0,0,512,192);
  g.fillStyle=accent;g.fillRect(0,0,512,10);g.fillRect(0,178,512,14);
  g.fillStyle='#f4f4f2';
  g.textAlign='center';g.textBaseline='middle';
  g.font='bold 64px Barlow, Arial';
  g.fillText(lines[0],256,86,468);
  g.fillStyle='#dce1e4';g.font='600 27px Barlow, Arial';
  g.fillText(lines[1],256,139,470);
  const texture=new THREE.CanvasTexture(bitmap);
  texture.colorSpace=THREE.SRGBColorSpace;
  return texture;
}
function block(group,w,h,d,x,y,z,mat) {
  const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
  o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;
  group.add(o);
  return o;
}
function sign(group,w,h,x,y,z,texture,night) {
  const mat=new THREE.MeshStandardMaterial({map:texture,emissiveMap:texture,emissive:0xffffff,
    emissiveIntensity:night?.30:.08,roughness:.58,side:THREE.DoubleSide});
  const face=new THREE.Mesh(new THREE.PlaneGeometry(w,h),mat);
  face.position.set(x,y,z);
  group.add(face);
}

function spot(data,spawn,side,garage=false,blocked=()=>false) {
  const fx=Math.sin(spawn.heading),fz=Math.cos(spawn.heading);
  const suitable=(x,z)=>{
    const y=data.getHeight(x,z);
    for(const a of [-4.5,0,4.5]) for(const b of [-4.5,0,4.5]) {
      const type=data.getCell(x+a,z+b);
      if(type!==1&&type!==3&&!(garage&&data.spec?.id==='sarabetsu'&&type===4))return false;
      if(garage&&Math.abs(data.getHeight(x+a,z+b)-y)>.92)return false;
    }
    return true;
  };
  for(let forward=garage?-265:-160;forward<(garage?285:210);forward+=7)for(const distance of (garage?[10,13,16,21,26,34,45]:[12,18,26,34])){
    const x=spawn.x+fx*forward+fz*distance*side,z=spawn.z+fz*forward-fx*distance*side;
    if(!suitable(x,z))continue;
    let entrance=false;
    for(let d=0;d<distance+2;d+=2){
      const type=data.getCell(x-fz*d*side,z+fx*d*side);
      if(type===0||type===5||type===8||type===9||type===10)break;
      if(type===2||type===7){entrance=true;break;}
    }
    const yaw=spawn.heading+(side>0?-Math.PI/2:Math.PI/2);
    if(entrance&&!blocked(x+Math.sin(yaw)*2.4,z+Math.cos(yaw)*2.4,yaw))return {x,z,y:data.getHeight(x,z),yaw};
  }
  return null;
}

export function cityServices(scene,course,night) {
  const {data}=course;
  const stations=[],garages=[];
  const aluminum=new THREE.MeshStandardMaterial({color:0x79828b,metalness:.56,roughness:.44});
  const painted=new THREE.MeshStandardMaterial({color:0xb3a99b,roughness:.79});
  const accents=new THREE.MeshStandardMaterial({color:0xa93221,roughness:.53});
  const glazing=new THREE.MeshStandardMaterial({color:0x293d4c,metalness:.32,roughness:.19,emissive:0x977043,emissiveIntensity:night?.19:.025});
  const lamp=new THREE.MeshStandardMaterial({color:0xf5ead4,emissive:0xffdeae,emissiveIntensity:night?1.4:.18});
  const textures=[
    signTexture(['APEX FUEL','FUEL  ·  SERVICE'],{accent:'#fc5b3d'}),
    signTexture(['CITY MARKET','FOOD  ·  DRINKS'],{background:'#1d3a31',accent:'#d3b77d'}),
    signTexture(['NIGHT SHIFT','APEX WEATHER MOTORCLUB'],{background:'#213344',accent:'#88bdcb'}),
  ];
  const roadSign=new THREE.MeshStandardMaterial({color:0x35443c,roughness:.73});
  const compass=['N','NE','E','SE','S','SW','W','NW'];
  for(const id of [5,12,19,25,35,42,46,51,55,57,60,61,63]){
    const origin=data.meta.spawns.find(p=>p.id===id);
    if(!origin)continue;
    const entry=spot(data,origin,1)||spot(data,origin,-1);
    if(!entry)continue;
    const targets=data.meta.spawns.map(p=>({p,d:Math.hypot(p.x-entry.x,p.z-entry.z)}))
      .filter(target=>target.d>750).sort((a,b)=>a.d-b.d);
    const next=targets[0]?.p;
    if(!next)continue;
    const angle=Math.atan2(next.x-entry.x,entry.z-next.z);
    const bearing=compass[(Math.round(angle/(Math.PI/4))+8)%8];
    const board=new THREE.Group();
    board.position.set(entry.x,entry.y,entry.z);board.rotation.y=origin.heading+Math.PI;
    const tex=signTexture([next.name,Math.round(targets[0].d/100)/10+' km  ·  '+bearing],{background:'#1b604b',accent:'#d9e6d9'});
    textures.push(tex);
    for(const side of [-1,1])block(board,.12,2.85,.12,side*1.38,1.42,0,roadSign);
    sign(board,3.4,1.25,0,2.7,.07,tex,night);
    scene.add(board);
  }
  for(const i of [3,5,9,13,14,16,18,22,26,29,34,39,42,46,47,51,53,57,60,61,62,63]) {
    const start=data.meta.spawns.find(p=>p.id===i);
    if(!start)continue;
    const entry=spot(data,start,i%2?1:-1)||spot(data,start,i%2?-1:1);
    if(!entry)continue;
    const group=new THREE.Group();
    group.position.set(entry.x,entry.y,entry.z);
    group.rotation.y=entry.yaw;
    block(group,8.8,.29,5.7,0,3.53,0,accents);
    block(group,8.8,.10,5.7,0,3.32,0,painted);
    for(const side of [-1,1]) {
      block(group,.25,3.4,.29,side*3.4,1.7,-.48,aluminum);
      block(group,.66,1.47,.60,side*2.45,.74,-.35,painted);
      block(group,.66,.36,.63,side*2.45,1.18,-.35,accents);
      block(group,.70,.045,3.90,side*1.54,3.25,0,lamp);
      const fx=Math.sin(entry.yaw),fz=Math.cos(entry.yaw);
      course.addSolid({
        x:entry.x+fz*side*2.45-fx*.35,z:entry.z-fx*side*2.45-fz*.35,
        width:.84,depth:.83,yaw:entry.yaw,
      });
    }
    block(group,8.8,2.72,3.0,0,1.36,-3.52,painted);
    block(group,7.95,1.38,.083,0,1.25,-1.98,glazing);
    course.addSolid({x:entry.x-Math.sin(entry.yaw)*3.52,z:entry.z-Math.cos(entry.yaw)*3.52,width:8.95,depth:3.00,yaw:entry.yaw});
    sign(group,4.6,.49,0,3.52,2.87,textures[0],night);
    sign(group,3.25,.60,0,2.30,-1.98,textures[1],night);
    scene.add(group);
    stations.push({x:entry.x+Math.sin(entry.yaw)*1.5,z:entry.z+Math.cos(entry.yaw)*1.5,name:'Apex Fuel'});
  }
  for(const id of [2,5,7,10,15,19,23,32,36,40]){
    const start=data.meta.spawns.find(p=>p.id===id);
    if(!start)continue;
    const entry=spot(data,start,id%2?-1:1);
    if(!entry||stations.some(s=>Math.hypot(s.x-entry.x,s.z-entry.z)<20))continue;
    const group=new THREE.Group();
    group.position.set(entry.x,entry.y,entry.z);
    group.rotation.y=entry.yaw;
    block(group,.18,2.12,.23,-.81,1.06,0,aluminum);
    block(group,.18,2.12,.23,.81,1.06,0,aluminum);
    block(group,2.1,1.26,.14,0,1.85,0,aluminum);
    sign(group,1.97,1.12,0,1.85,.08,textures[id%2?2:1],night);
    scene.add(group);
    course.addSolid({x:entry.x,z:entry.z,width:2.02,depth:.24,yaw:entry.yaw});
  }
  const garageSign=signTexture(['APEX GARAGE','VEHICLES  ·  TUNING'],{background:'#202b34',accent:'#df9250'});
  textures.push(garageSign);
  const garageStarts=data.leftHandTraffic?data.meta.spawns:data.meta.spawns.filter((point,i)=>i%3===0||point.name.includes('Airport'));
  for(const start of garageStarts){
    const alternatives=[start];
    if(data.leftHandTraffic)for(const shift of [-Math.PI/2,Math.PI/2,Math.PI])alternatives.push({...start,heading:start.heading+shift});
    const entry=alternatives.flatMap(anchor=>[-1,1].map(side=>spot(data,anchor,side,true,course.blocked))).find(p=>
      p&&!stations.some(s=>Math.hypot(s.x-p.x,s.z-p.z)<19)&&!garages.some(s=>Math.hypot(s.x-p.x,s.z-p.z)<70));
    if(!entry)continue;
    const group=new THREE.Group();group.position.set(entry.x,entry.y,entry.z);group.rotation.y=entry.yaw;
    block(group,8.6,.38,8.8,0,3.62,0,aluminum);
    block(group,8.6,.12,8.8,0,.04,0,painted);
    for(const side of [-1,1]){
      block(group,.35,3.4,8.8,side*4.12,1.7,0,painted);
      block(group,1.05,.07,4,side*2.1,3.35,0,lamp);
    }
    block(group,8.6,3.4,.4,0,1.7,-4.2,painted);
    sign(group,4,.50,0,3.68,4.43,garageSign,night);
    scene.add(group);
    const fx=Math.sin(entry.yaw),fz=Math.cos(entry.yaw);
    course.addSolid({x:entry.x-fx*4.2,z:entry.z-fz*4.2,width:8.65,depth:.45,yaw:entry.yaw});
    for(const side of [-1,1])course.addSolid({x:entry.x+fz*side*4.12,z:entry.z-fx*side*4.12,width:.45,depth:8.8,yaw:entry.yaw});
    garages.push({x:entry.x+fx*2.4,z:entry.z+fz*2.4,heading:entry.yaw,name:'Apex Garage · '+start.name});
  }
  return {
    stations,
    garages,
    nearestGarage(x,z){return garages.find(s=>Math.hypot(s.x-x,s.z-z)<8)??null;},
    nearest(x,z){return stations.find(s=>Math.hypot(s.x-x,s.z-z)<9)??null;},
    dispose(){for(const t of textures)t.dispose();},
  };
}

export function makeBridgeProps(scene,course) {
  const data=course.data;
  const steel=new THREE.MeshStandardMaterial({color:0x394249,metalness:.66,roughness:.46});
  const stone=new THREE.MeshStandardMaterial({color:0x777575,roughness:.84});
  const concrete=new THREE.MeshStandardMaterial({color:0x45464a,roughness:.84});
  const geometry=new THREE.BoxGeometry(1,1,1),buckets=new Map();
  const node=new THREE.Object3D();
  function part(x,y,z,width,height,depth,yaw,pitch,style) {
    const key=Math.floor(x/480)+','+Math.floor(z/480);
    if(!buckets.has(key))buckets.set(key,[[],[],[]]);
    node.position.set(x,y,z);node.rotation.set(pitch,yaw,0,'YXZ');
    node.scale.set(width,height,depth);node.updateMatrix();
    buckets.get(key)[style].push(node.matrix.clone());
  }
  const bridges=data.meta.bridges??[];
  const narrows=bridges.filter(bridge=>bridge.name.toLowerCase()==='verrazano brg').flatMap(bridge=>bridge.path);
  if(narrows.length>3){
    const ordered=narrows.toSorted((a,b)=>a[0]-b[0]);
    const a=ordered[0],b=ordered.at(-1),length=Math.hypot(b[0]-a[0],b[1]-a[1]);
    if(length>950){
      const fx=(b[0]-a[0])/length,fz=(b[1]-a[1])/length,yaw=Math.atan2(fx,fz);
      const at=(along,side=0)=>[a[0]+fx*along+fz*side,a[1]+fz*along-fx*side];
      const deck=along=>Math.max(...[-14,-6,0,6,14].map(side=>data.getHeight(...at(along,side))));
      const towers=[length*.24,length*.76],tops=towers.map(along=>deck(along)+82);
      for(const [i,along] of towers.entries()){
        const floor=deck(along);
        for(const side of [-1,1]){
          const [x,z]=at(along,side*23);
          part(x,12,z,13,25,19,yaw,0,1);
          part(x,(tops[i]+18)*.5,z,6.3,tops[i]-18,6.3,yaw,0,0);
        }
        const [x,z]=at(along);
        for(const y of [floor+13,tops[i]-21,tops[i]-3])part(x,y,z,46,4.1,4.7,yaw,0,0);
      }
      function cable(along){
        if(along<towers[0])return THREE.MathUtils.lerp(deck(0)+7,tops[0],(along/towers[0])**1.4);
        if(along>towers[1])return THREE.MathUtils.lerp(tops[1],deck(length)+7,((along-towers[1])/(length-towers[1]))**.72);
        const u=(along-towers[0])/(towers[1]-towers[0]);
        return THREE.MathUtils.lerp(tops[0],tops[1],u)-48*4*u*(1-u);
      }
      for(let d=0;d<length;d+=18){
        const end=Math.min(d+18,length),size=end-d;
        const y=cable(d),next=cable(end),pitch=-Math.atan2(next-y,size);
        for(const side of [-1,1]){
          const [x,z]=at((d+end)*.5,side*23);
          part(x,(y+next)*.5,z,1.25,1.25,Math.hypot(next-y,size)+.6,yaw,pitch,0);
          if(Math.round(d/18)%2!==0)continue;
          const below=deck((d+end)*.5);
          if((y+next)*.5>below+4)part(x,(y+next+2*below)*.25,z,.23,(y+next)*.5-below,.23,yaw,0,0);
        }
      }
    }
  }
  for(const bridge of bridges) {
    const {path,width}=bridge;
    const suspension=/verraz/i.test(bridge.name)&&!/approach| ap$/i.test(bridge.name);
    let distance=0,nextPier=16;
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
      if(length<.65)continue;
      const fx=dx/length,fz=dz/length,yaw=Math.atan2(fx,fz);
      for(let start=0;start<length;start+=14){
        const segment=Math.min(14,length-start);
        if(segment<.60)continue;
        const x=a[0]+fx*(start+segment/2),z=a[1]+fz*(start+segment/2);
        if(data.getCell(x,z,true)!==7)continue;
        const at=(a,b)=>data.getHeight(x+fx*a+fz*b,z+fz*a-fx*b);
        const y=at(0,0),pitch=-Math.atan2(at(segment*.48,0)-at(-segment*.48,0),segment*.96);
        let water=false;
        for(const side of [-1,1]) {
          const half=width*.477*side;
          const xx=x+fz*half,zz=z-fx*half;
          if(data.getCell(xx+fz*side*1.6,zz-fx*side*1.6,true)!==0)continue;
          water=true;
          course.addSolid({x:xx,z:zz,width:.24,depth:segment+.06,yaw});
          part(xx,y+1.02,zz,.18,.16,segment+.08,yaw,pitch,0);
          part(xx,y+.58,zz,.12,.12,segment+.08,yaw,pitch,0);
          for(let offset=-segment*.42;offset<segment*.49;offset+=2.9){
            part(xx+fx*offset,y+Math.tan(-pitch)*offset+.55,zz+fz*offset,.14,1.1,.15,yaw,0,0);
          }
        }
        if(water){
          part(x,y-.51,z,width+.07,.92,segment+.09,yaw,pitch,2);
          if(!suspension&&distance+start>=nextPier&&y>2){
            const height=y+2;
            part(x,y-height*.52,z,Math.min(5,width*.36),height,2.60,yaw,0,1);
            part(x,y-1.09,z,width*.76,.68,2.84,yaw,0,1);
            nextPier=distance+start+31;
          }
        }
      }
      distance+=length;
    }
  }
  for(const arrays of buckets.values())for(const [i,matrices] of arrays.entries()){
    if(!matrices.length)continue;
    const mesh=new THREE.InstancedMesh(geometry,[steel,stone,concrete][i],matrices.length);
    for(const [j,matrix] of matrices.entries())mesh.setMatrixAt(j,matrix);
    mesh.receiveShadow=true;
    mesh.computeBoundingSphere();
    scene.add(mesh);
  }
}
