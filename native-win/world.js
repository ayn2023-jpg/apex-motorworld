import {loadCityData,cityCourse,decodeSurveyTile} from '../build/survey.mjs';
import {loadJapan} from '../build/japan.mjs';
import {online} from './online.js';
import {bytes,decode} from './io.js';
import {makeTraffic,loadTrafficModels} from '../build/traffic.mjs';
import {qualityLevels} from '../dist/data.js';
import {createPlaneFlight} from '../dist/flight.js';

import {crowd} from './crowd.js';
import {boarding} from './boarding.js';
import {entrances} from './streets.js';
import {moreProps} from './furnish.js';
import {walking} from './walk.js';
import {finishes} from './finish.js';
const groundColors=[0x23546f,0x969384,0x34383e,0xaaa9a3,0x557e41,0x79736a,0xd6bd85,0x404246,0x353a40,0x55555b,0x28647a];
export async function openMap(scene,config,geometry,driver,car){
 const B=BABYLON, V=B.Vector3, place=Number(config.place);
 const data=config.kind==='japan'?await loadJapan(config.place):place<3?await loadCityData():await online(place);
 const {meta}=data, size=meta.tileSize,live=data.live;
 const destination=live?data.startPoint:config.kind==='world'?meta.spawns.find(p=>p.name===['Midtown','JFK Airport','LaGuardia Airport'][place]):meta.spawns[0];
 const course=cityCourse(data,destination?.id);
 const start=course.spawn(),ox=start.x,oz=start.z;
 const loaded=new Map(),pending=new Set(),failed=new Set();
 const nyc=config.kind==='world'&&!live;
 const replacements=new Set(nyc?JSON.parse(decode(await bytes('blocks/index.json').catch(()=>new Uint8Array([91,93])))):[]);
 const finish=nyc?finishes(scene):null;
 const locals=nyc?crowd(scene,data,ox,oz):null;
 const board=nyc?boarding(scene,driver,car,data,()=>traffic?.npcs||[],ox,oz):null;
 if(nyc)await moreProps();
 const walk=nyc?walking(scene,data,ox,oz,loaded,board,locals):null;
 const tiles=new Map(meta.tiles?.map(t=>[t.x+'/'+t.z,t]));
 const origin=(x,z)=>new V(x-ox,0,z-oz);
 const cache=new Map();
 function material(hex){
   if(cache.has(hex))return cache.get(hex);
   const m=new B.StandardMaterial('district',scene);
   m.diffuseColor=B.Color3.FromHexString('#'+hex.toString(16).padStart(6,'0'));
   m.specularColor=B.Color3.Black();m.backFaceCulling=false;m.twoSidedLighting=true;
   cache.set(hex,m);return m;
 }
 function mesh(parent,positions,indices,mat,normals,colors){
   if(!positions.length)return;
   if(!normals){
     normals=new Float32Array(positions.length);
     indices??=Uint32Array.from({length:positions.length/3},(_,i)=>i);
     B.VertexData.ComputeNormals(positions,indices,normals,{useRightHandedSystem:true});
   }
   const obj=geometry(scene,'district',positions,normals,indices,colors);
   obj.parent=parent;obj.material=mat;return obj;
 }
 const palette=groundColors.map(hex=>material(hex).diffuseColor);
 function ground(parent,tile){
   const n=live?112:96,p=new Float32Array((n+1)**2*3),colors=new Float32Array(p.length),idx=[];
   for(let z=0,i=0;z<=n;z++)for(let x=0;x<=n;x++,i++){
     const u=x*size/n,v=z*size/n,X=tile.ox+u,Z=tile.oz+v;
     const type=live?tile.features.cell(u,v):data.getCell(X,Z,true);
     const y=live?tile.height(u,v):data.getHeight(X,Z);
     const water=type===10||type===0&&!data.isCoastalLand?.(X,Z);
     p.set([u,!live&&water?(data.getWaterLevel?.(X,Z)??.42):y-(live?.14:0),v],3*i);
     const c=live&&!water&&type!==4?palette[1]:palette[type]??palette[1];
     c.toArray(colors,3*i);
     if(x<n&&z<n)idx.push(i,i+n+1,i+1,i+1,i+n+1,i+n+2);
   }
   mesh(parent,p,new Uint16Array(idx),finish?.ground??material(0xffffff),null,colors);
 }
 async function add(x,z,key){
   const tile=live?(data.chunks.get(key)??await data.load(x,z)):{...tiles.get(key),ox:x*size,oz:z*size};
   if(scene.isDisposed)return;
   const parent=new B.TransformNode(key,scene);parent.position=origin(tile.ox,tile.oz);
   loaded.set(key,{x,z,parent});ground(parent,tile);
   if(live){
     for(const obj of tile.group.children){
       const a=obj.geometry.attributes,c=obj.material.color;
       const mat=obj.material===tile.buildingMaterial?material(0xa89e91):material(c?.getHex?.()??0x346789);
       mesh(parent,a.position.array,obj.geometry.index?.array,mat,a.normal?.array,a.color?.itemSize===3?a.color.array:null);
     }
     tile.group.clear();data.refresh();resetTraffic();return;
   }
   const file=x+'_'+z+'.gz';
   if(tile.faces||replacements.has(file)){
     const patch=replacements.has(file)?JSON.parse(decode(await bytes('blocks/'+file))):null;
     if(patch)tile.tags=patch.tags;
     let p=patch?new Float32Array(patch.positions):data.readBuildings?await data.readBuildings(tile):decodeSurveyTile(await bytes('manhattan/b'+x+'_'+z+'.bin.gz'),tile,data);
     if(scene.isDisposed||parent.isDisposed())return;
     if(nyc){
       const result=entrances(p,tile,data);
       loaded.get(key).doors=result.doors;p=result.p;
     }
     const c=new Float32Array(p.length);
     for(let i=0;i<p.length;i+=3){
       p[i]-=tile.ox;p[i+2]-=tile.oz;
       const t=.62+.28*Math.sin(Math.floor((p[i+1]+.2)/3.3)*.19);
       c.set([t,t*.97,t*.94],i);
     }
     mesh(parent,p,null,finish?.wall??material(0xd4cebf),null,c);
   }
 }
 function coords(p){return live?data.tileAt(p.x,p.z):[Math.floor(p.x/size),Math.floor(p.z/size)]}
 let next=0;
 function stream(p,t){
   if(t<next||pending.size>=2)return;next=t+.08;
   const [a,b]=coords(p),r=live?1:2;
   let best=Infinity,request;
   for(let x=a-r;x<=a+r;x++)for(let z=b-r;z<=b+r;z++){
     const key=x+'/'+z,dist=(x-a)**2+(z-b)**2;
     if(dist>=best||!live&&!tiles.has(key)||pending.has(key)||loaded.has(key)||failed.has(key))continue;
     request=[x,z,key];best=dist;
   }
   for(const [k,item] of loaded)if(Math.max(Math.abs(item.x-a),Math.abs(item.z-b))>r+1){
     item.parent.dispose();loaded.delete(k);if(live)data.chunks.delete(k);
   }
   if(request){
     const k=request[2];pending.add(k);
     add(...request).catch(err=>{console.error(String(err));failed.add(k);setTimeout(()=>failed.delete(k),15000)}).finally(()=>pending.delete(k));
   }
 }
 const models=config.traffic==='off'?[]:await loadTrafficModels();
 let traffic,vehicle;
 const lamps=['#FF2210','#FFAA0E'].map(color=>{
   const bulb=B.MeshBuilder.CreateBox('rear lamp',{width:.26,height:.11,depth:.055},scene);
   bulb.material=new B.StandardMaterial('lens',scene);
   bulb.material.emissiveColor=B.Color3.FromHexString(color);bulb.isVisible=false;return bulb;
 });
 const actors=new Map(),templates=models.map(a=>{
   const m=geometry(scene,'traffic',a.position,Float32Array.from(a.normal,v=>v/127),a.index,Float32Array.from(a.color,v=>v/255));
   m.material=material(0xffffff);m.isVisible=false;return m;
 });
 function resetTraffic(){
   if(!models.length)return;
   const old=traffic;
   traffic=makeTraffic(null,course,qualityLevels.high,config.traffic,false,models);
   if(locals)traffic.pedestrians=locals.people;
   old?.transferTo?.(traffic);
 }
 const [a,b]=coords(start);
 await add(a,b,a+'/'+b);
 if(!live)resetTraffic();
 const proxy={contact:(...args)=>traffic?.contact(...args)??null};
 function update(p,t){
   stream(p,t);
   locals?.update(p,t,traffic?.npcs||[]);
   const visible=new Set();
   for(const n of traffic?.npcs??[]){
     if(Math.hypot(n.x-p.x,n.z-p.z)>300)continue;
     let obj=actors.get(n);
     if(!obj){obj=templates[n.model].createInstance('NPC');obj.isVisible=true;actors.set(n,obj)}
     visible.add(n);
     const close=locals&&Math.hypot(n.x-p.x,n.z-p.z)<85;
     if(close&&!obj.lights){
       obj.lights=[-1,1].flatMap(side=>lamps.map((src,i)=>{
         const lens=src.createInstance('lamp');lens.parent=obj;
         lens.position.set(side*n.bodyWidth*(i?.42:.29),n.kind?1:.69,-n.bodyLength/2-.014);
         lens.side=side;return lens;
       }));
     }
     obj.lights?.forEach((m,i)=>m.setEnabled(!!(close&&(i%2?n.indicatorOn&&n.indicator===m.side:n.braking))));
     obj.position.set(n.x-ox,n.y+.025,n.z-oz);obj.rotation.set(n.pitch,n.yaw,n.bank);
   }
   for(const [n,obj] of actors)if(!visible.has(n)){obj.dispose();actors.delete(n)}
 }
 function flight(p){
   const plane=createPlaneFlight(data,null,undefined,true);
   Object.assign(plane.state,{x:p.x,z:p.z,y:data.getHeight(p.x,p.z)+520,yaw:p.yaw});
   return plane;
 }
 return {walk,finish,course,ox,oz,proxy,update,flight,step(dt,p,t,wet){traffic?.update(dt,p,t,0,wet)}};
}
