import * as THREE from './vendor/three.module.js';
import { findRoadRoute,routeLength } from './road-navigation.js';
import { wrapAngle } from './data.js';

const paved=type=>type===2||type===7;

function guideBoard(title,direction){
  const canvas=document.createElement('canvas');canvas.width=1024;canvas.height=352;
  const g=canvas.getContext('2d');
  g.fillStyle='#0c533a';g.fillRect(0,0,1024,352);
  g.strokeStyle='#ebf2e8';g.lineWidth=8;g.strokeRect(17,17,990,318);
  g.fillStyle='#f5faf3';g.textBaseline='middle';g.textAlign='center';
  g.font='bold 108px Barlow, Arial, sans-serif';g.fillText(title,512,119,911);
  g.font='650 63px Barlow, Arial, sans-serif';g.fillText(direction,512,250,925);
  const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;map.anisotropy=8;
  return map;
}

export function addHighwayFurniture(scene,course,night,garages=[]){
  const {data}=course,{traffic,meta}=data;
  if(!traffic?.edges.length)return {dispose(){}};
  const candidates=[],degree=new Map(),japan=!!data.leftHandTraffic;
  for(const [a,b] of traffic.edges){degree.set(a,(degree.get(a)??0)+1);degree.set(b,(degree.get(b)??0)+1);}
  for(const [a,b,mode,width,speed] of traffic.edges){
    if(speed<(japan?16:17)||width<10)continue;
    const [x,z]=traffic.points[a],[ex,ez]=traffic.points[b],length=Math.hypot(ex-x,ez-z);
    if(length<22)continue;
    candidates.push({a,b,mode,width,x,z,fx:(ex-x)/length,fz:(ez-z)/length,length});
  }
  const surveyed=[];
  for(const [name,mode,width,path] of data.highways??[]){
    for(let i=1;i<path.length;i++){
      const [x,z]=path[i-1],[ex,ez]=path[i],length=Math.hypot(ex-x,ez-z);
      if(length<8)continue;
      surveyed.push({name,mode,width,x,z,fx:(ex-x)/length,fz:(ez-z)/length,length});
    }
  }
  const group=new THREE.Group();group.name='Highway medians and guide signs';scene.add(group);
  const concrete=new THREE.MeshStandardMaterial({color:0xb0afa5,roughness:.95});
  const metal=new THREE.MeshStandardMaterial({color:0x777d80,roughness:.57,metalness:.49});
  const medianShape=new THREE.Shape().moveTo(-.39,0).lineTo(.39,0).lineTo(.39,.14).lineTo(.21,.45)
    .lineTo(.14,.94).lineTo(-.14,.94).lineTo(-.21,.45).lineTo(-.39,.14).closePath();
  const medianGeo=new THREE.ExtrudeGeometry(medianShape,{depth:1,steps:1,bevelEnabled:false}).translate(0,0,-.5);
  const reflectorGeo=new THREE.BoxGeometry(.31,.09,.22);
  const reflectorMat=new THREE.MeshStandardMaterial({color:0xeac97b,emissive:0xffaa31,emissiveIntensity:night?.6:.08,roughness:.53});
  const detach=[],boards=[],occupied=new Set(),placements=[],pose=new THREE.Object3D();
  const point=(r,t)=>[r.x+r.fx*t,r.z+r.fz*t];
  const road=(r,t,o)=>paved(data.getCell(r.x+r.fx*t+r.fz*o,r.z+r.fz*t-r.fx*o,true));
  const twoSides=(r,t,space)=>[-space,space].every(o=>road(r,t,o));
  function place(x,z,dx,dz){
    const k=`${Math.round(x/3)},${Math.round(z/3)}`;
    const nearby=meta.spawns.some(p=>Math.hypot(p.x-x,p.z-z)<17)||garages.some(p=>Math.hypot(p.x-x,p.z-z)<12);
    if(occupied.has(k)||nearby||[0,5,8,9,10].includes(data.getCell(x,z,true)))return;
    const ay=data.getHeight(x-dx*2,z-dz*2),by=data.getHeight(x+dx*2,z+dz*2);
    if(Math.abs(by-ay)>1.2)return;
    occupied.add(k);
    placements.push({x,z,y:(ay+by)*.5-.035,yaw:Math.atan2(dx,dz),pitch:-Math.atan2(by-ay,4)});
  }
  // Only create a rail where a surveyed deck meets open water. Locate
  // the outside edge instead of assuming the nominal road width.
  if(!japan){
    for(const [a,b,,width] of traffic.edges){
      const [x,z]=traffic.points[a],[u,v]=traffic.points[b],len=Math.hypot(u-x,v-z);
      if(len<2||width<4||len>1400)continue;
      const dx=(u-x)/len,dz=(v-z)/len;
      const pieces=Math.ceil(len/3.94);
      for(let j=0;j<pieces;j++){
        const t=(j+.5)*len/pieces,X=x+t*dx,Z=z+t*dz;
        if(data.getCell(X,Z,true)!==7)continue;
        for(const side of [-1,1]){
          let r=Math.max(2.8,width*.42);
          const cell=d=>data.getCell(X+side*dz*d,Z-side*dx*d,true);
          while(r<width*.5+5&&paved(cell(r)))r+=.4;
          if(cell(r)!==0||cell(r+1)!==0||r>=width*.5+5)continue;
          const px=X+side*dz*r,pz=Z-side*dx*r;
          const key=Math.round(px/2)+','+Math.round(pz/2);
          if(occupied.has(key)||[-1.8,1.8].some(t=>paved(data.getCell(px+dx*t+side*dz,pz+dz*t-side*dx,true))))continue;
          const H=data.getHeight(X,Z);
          if(H<1||!Number.isFinite(H))continue;
          occupied.add(key);
          placements.push({x:px,z:pz,y:H-.04,yaw:Math.atan2(dx,dz),pitch:-Math.atan2(data.getHeight(X+dx,Z+dz)-data.getHeight(X-dx,Z-dz),2),length:len/pieces+.24});
        }
      }
    }
  }
  for(const r of (japan?candidates:surveyed)){
    if(r.mode!==0||r.width<(japan?15.5:12.4)||r.length<(japan?85:22))continue;
    const start=(degree.get(r.a)>2?14:6),end=r.length-(degree.get(r.b)>2?14:6);
    const margin=Math.min(4.7,r.width*.31);
    for(let t=start+2;t<end-2;t+=4){
      if(![t-2,t,t+2].every(s=>twoSides(r,s,margin)&&road(r,s,0)))continue;
      place(...point(r,t),r.fx,r.fz);
    }
  }
  const span=64,clusters=new Map(),bucket=(x,z)=>`${x},${z}`;
  for(const r of surveyed.filter(r=>r.mode===1)){
    const [ex,ez]=point(r,r.length);
    for(let x=Math.floor(Math.min(r.x,ex)/span);x<=Math.floor(Math.max(r.x,ex)/span);x++)
      for(let z=Math.floor(Math.min(r.z,ez)/span);z<=Math.floor(Math.max(r.z,ez)/span);z++){
        const key=bucket(x,z);
        if(!clusters.has(key))clusters.set(key,[]);
        clusters.get(key).push(r);
      }
  }
  for(const r of surveyed){
    if(r.mode!==1||r.length<15)continue;
    for(let t=5;t<r.length-5;t+=4){
      const [x,z]=point(r,t),cx=Math.floor(x/span),cz=Math.floor(z/span);
      if(!road(r,t,0))continue;
      let pair=null;
      for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(const opposite of clusters.get(bucket(cx+i,cz+j))??[]){
        if(opposite.name!==r.name||opposite.fx*r.fx+opposite.fz*r.fz>-.94)continue;
        const p=(x-opposite.x)*opposite.fx+(z-opposite.z)*opposite.fz;
        if(p<3||p>opposite.length-3||!road(opposite,p,0))continue;
        const [ox,oz]=point(opposite,p),d=Math.hypot(ox-x,oz-z);
        if(d<Math.max(7.1,(r.width+opposite.width)*.27)||d>23||pair&&d>=pair.d)continue;
        if(Math.abs(data.getHeight(x,z)-data.getHeight(ox,oz))>1.45)continue;
        pair={x:(ox+x)*.5,z:(oz+z)*.5,d};
      }
      if(pair)place(pair.x,pair.z,r.fx,r.fz);
    }
  }
  if(placements.length){
    const pieces=new Map();
    for(const p of placements){
      const key=bucket(Math.floor(p.x/320),Math.floor(p.z/320));
      if(!pieces.has(key))pieces.set(key,[]);
      pieces.get(key).push(p);
    }
    for(const list of pieces.values()){
      const mesh=new THREE.InstancedMesh(medianGeo,concrete,list.length);
      const reflectors=new THREE.InstancedMesh(reflectorGeo,reflectorMat,Math.ceil(list.length/2));
      for(const [i,p] of list.entries()){
        pose.position.set(p.x,p.y,p.z);pose.rotation.set(p.pitch,p.yaw,0,'YXZ');pose.scale.set(1,1,p.length??4.02);pose.updateMatrix();
        mesh.setMatrixAt(i,pose.matrix);
        detach.push(course.addSolid({x:p.x,y:p.y,z:p.z,width:.77,depth:p.length??4.05,yaw:p.yaw,grade:-Math.tan(p.pitch),surveyDeck:true}));
        if(i%2===0){
          pose.position.y+=.92;pose.scale.setScalar(1);pose.updateMatrix();
          reflectors.setMatrixAt(i/2,pose.matrix);
        }
      }
      mesh.receiveShadow=true;mesh.computeBoundingSphere();reflectors.computeBoundingSphere();group.add(mesh,reflectors);
    }
  }
  const destinations=japan?meta.spawns.map(p=>({...p,airport:false})):meta.airports.map(field=>{
    const access=meta.spawns.find(p=>p.name===field.name||p.name.startsWith(field.code==='KJFK'?'JFK':'LaGuardia'));
    return {name:field.code==='KJFK'?'JFK Airport':'LaGuardia Airport',x:access?.x??field.terminal[0],z:access?.z??field.terminal[1],airport:true};
  });
  function addBoard(r,t,target){
    const [x,z]=point(r,t),dirX=target.x-x,dirZ=target.z-z;
    const flip=r.mode===2||r.mode===0&&dirX*r.fx+dirZ*r.fz<0?-1:1;
    const fx=r.fx*flip,fz=r.fz*flip,side=dirX*fz-dirZ*fx,along=dirX*fx+dirZ*fz;
    if(along<0)return;
    let route=null,turn='↑ AHEAD';
    if(!japan){
      route=findRoadRoute(data,{x,z,yaw:Math.atan2(fx,fz)},target);
      if(!route||route.length<3)return;
      let distance=0;
      for(let i=1;i<route.length-1&&distance<400;i++){
        const a=route[i-1],b=route[i],c=route[i+1];
        distance+=Math.hypot(b.x-a.x,b.z-a.z);
        const angle=wrapAngle(Math.atan2(c.x-b.x,c.z-b.z)-Math.atan2(b.x-a.x,b.z-a.z));
        if(distance>12&&Math.abs(angle)>.65&&Math.abs(angle)<2.38){turn=angle>0?'← LEFT':'RIGHT →';break;}
      }
    }else if(Math.abs(side)>along*.95)turn=side>0?'← LEFT':'RIGHT →';
    const distance=route?routeLength(route):Math.hypot(dirX,dirZ);
    const copy=`${turn}   ${r.name&&r.name.length<36?r.name:japan?(distance/1000).toFixed(1)+' km':(distance/1609.344).toFixed(1)+' mi'}`;
    const board=new THREE.Group(),y=data.getHeight(x,z);
    board.position.set(x,y,z);board.rotation.y=Math.atan2(fx,fz);group.add(board);
    const edge=Math.min(15,Math.max(7.5,r.width*.53+1.4));
    const part=(w,h,d,px,py,pz)=>{
      const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),metal);mesh.position.set(px,py,pz);board.add(mesh);
    };
    for(const s of [-1,1]){
      part(.24,7.4,.24,s*edge,3.7,0);
      const pX=x+fz*s*edge,pZ=z-fx*s*edge;
      if(!paved(data.getCell(pX,pZ,true))&&!garages.some(p=>Math.hypot(p.x-pX,p.z-pZ)<9))detach.push(course.addSolid({x:pX,y:data.getHeight(pX,pZ),z:pZ,width:.26,depth:.26,yaw:board.rotation.y,surveyDeck:true}));
    }
    part(2*edge+.3,.31,.32,0,6.28,0);
    const map=guideBoard(target.name,copy);
    const mat=new THREE.MeshStandardMaterial({map,emissive:0xffffff,emissiveMap:map,emissiveIntensity:night?.67:.13,roughness:.75});
    const plate=new THREE.Mesh(new THREE.PlaneGeometry(japan?7.3:8.7,japan?2.51:2.99),mat);
    plate.position.set(0,7.11,-.21);plate.rotation.y=Math.PI;board.add(plate);
    boards.push({x,z,map});
  }
  for(const target of destinations){
    const choices=(japan?candidates:surveyed).map(r=>({r,d:Math.hypot(r.x+r.fx*r.length*.5-target.x,r.z+r.fz*r.length*.5-target.z)}))
      .filter(({r,d})=>r.length>38&&d>(japan?105:380)&&d<(japan?1800:8000)).sort((a,b)=>a.d-b.d);
    let added=0;
    for(const {r} of choices){
      const t=r.length*.5,[x,z]=point(r,t);
      if(boards.some(p=>Math.hypot(x-p.x,z-p.z)<(japan?345:590))||!twoSides(r,t,3.2))continue;
      const before=boards.length;addBoard(r,t,target);
      if(boards.length>before&&++added>=(japan?2:8))break;
    }
  }
  return {dispose(){
    detach.forEach(remove=>remove());
    for(const board of boards)board.map.dispose();
    if(!placements.length){medianGeo.dispose();concrete.dispose();reflectorGeo.dispose();reflectorMat.dispose();}
    if(!boards.length)metal.dispose();
  }};
}
