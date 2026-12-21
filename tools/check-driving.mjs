import assert from 'node:assert/strict';
import {Group} from '../dist/vendor/three.module.js';
import {cars} from '../dist/data.js';
import {makeTraffic} from '../dist/traffic.js';
import {createVehicle} from '../dist/physics.js';
import {driverAssistance} from '../dist/driver-assist.js';
import {crossSection,speedLimit,gapAvailable} from '../dist/road-rules.js';
import {orientRoadSpawn} from '../dist/road-navigation.js';
import {signalColor,RED} from '../dist/traffic-control.js';

const mph=.44704;
assert.equal(speedLimit({maxspeed:'45 MPH'},1),45*mph);
assert.equal(speedLimit({maxspeed:'90'},1),25);
assert.equal(speedLimit({},1,{lat:44.97,lon:-93.27}),20*mph);
assert.equal(speedLimit({},1,{lat:40.74,lon:-74}),25*mph);
assert.equal(crossSection(6.8,true,false).pass,0);
assert.ok(Math.abs(crossSection(10.8,false,true,3).yieldTo-3.48)<1e-6);
const r={x:0,z:0,fx:0,fz:1};
assert.equal(gapAvailable(r,50,-3.5,21,{},[{x:3.5,z:21,vx:0,vz:38}]),false);
assert.equal(gapAvailable(r,50,-3.5,21,{},[{x:3.5,z:140,vx:0,vz:27}]),true);
for(let i=0;i<320;i++){
  const a=signalColor({signalOffset:0,signalSide:0},i*.1),b=signalColor({signalOffset:0,signalSide:1},i*.1);
  assert.ok(a===RED||b===RED);
}
const car=cars.find(c=>c.id==='tesla-model-x');
const flat={y:0,level:0,surface:'road',waterDepth:0,slopeX:0,slopeZ:0,offset:0,bank:0};
function scenario(turn){
  const points=turn?[[0,0],[0,110],[130,110],[260,110]]:Array.from({length:48},(_,i)=>[0,70*i]);
  const edges=points.slice(1).map((p,i)=>[i,i+1,0,7,turn?13:31,turn?1:4,0]);
  const course={openWorld:true,data:{traffic:{points,edges},getCell:()=>2,getHeight:()=>0},
    spawn:()=>({x:0,z:10,heading:0}),spec:{width:7},blocked:()=>false,contact:()=>null,locate:(x,z)=>({x,z,...flat})};
  const seed=orientRoadSpawn(course.data,course.spawn());
  assert.equal(seed.x,-1.75);
  const traffic=makeTraffic(new Group(),course,{scenery:1},'off');
  const v=createVehicle(car,course),s=v.state;
  v.reset();s.v=9;s.bodyWheelbase=car.wheelbase;
  const d=driverAssistance({cruiseMph:120},car);
  const path=points.map(([x,z],id)=>({x,z,id})),trip=turn?{drivePath:path,driveIndex:0,meters:300,label:'Test'}:null;
  if(turn)d.setRoute(s,trip);else d.setCruise(s);
  let scan,maxError=0,maxSpeed=0;
  for(let i=0;i<(turn?2200:3750);i++){
    if(i%5===0)scan=traffic.scan(s,trip,d.status);
    const input=d.update({steer:0,hand:false,throttle:0,brake:0},s,scan,i/120,false,trip);
    v.update(1/120,input,0,false,true);
    if(i>440&&!turn)maxError=Math.max(maxError,Math.abs(s.x+1.75));
    maxSpeed=Math.max(s.v,maxSpeed);
    if(turn&&s.x>50)break;
  }
  console.log(turn?'90 degree turn':'120 mph cruise',{x:s.x,z:s.z,mph:maxSpeed/mph,maxError});
  if(turn)assert.ok(s.x>49&&Math.abs(s.z-111.75)<.65);
  else assert.ok(maxSpeed/mph>118&&maxError<.35);
}
scenario(false);
scenario(true);

import {readFile} from 'node:fs/promises';
import {loadTrafficModels} from '../dist/traffic.js';
import {updateShoreline} from '../dist/world-ground.js';
const shore=new Uint8Array(65536);
updateShoreline(shore,x=>x<20?1:10,256);
assert.ok(shore[19]===0&&shore[20]<shore[27]&&shore[70]===255);
const nativeFetch=globalThis.fetch;
globalThis.fetch=async url=>new Response(await readFile(url));
const fleet=await loadTrafficModels();
globalThis.fetch=nativeFetch;
assert.ok(fleet.length>=8);
globalThis.document={createElement:()=>({getContext:()=>({fillRect(){},fillText(){}})})};
const highway={points:[[0,0],[0,800]],edges:[[0,1,1,10.8,29,4,0,3]]};
function npc(id,z,speed,hold=0){
  return {route:{id:'0/0/0/800/0'},s:z,x:0,z,y:0,yaw:0,speed,vx:0,vz:speed,desired:1,model:0,bodyWidth:1.91,bodyLength:4.6,
    id,tint:0,mass:1600,roll:0,damage:0,kickX:0,kickZ:0,pushX:0,pushZ:0,turn:null,laneShift:0,lean:0,
    braking:false,hold,choice:0,missing:0,indicator:0,hornAt:-8,planned:null,police:false,lightPhase:0};
}
const observer={x:14,z:110,y:0,yaw:0,v:0,road:flat,bodyLength:4.7,bodyWidth:1.8};
function movingTraffic(blocked=()=>false,graph=highway){
  const scene=new Group();
  const traffic=makeTraffic(scene,{data:{traffic:graph,getCell:()=>2,getHeight:()=>0},blocked},{scenery:1},'off',false,fleet);
  return {traffic,scene};
}
const {scene}=movingTraffic();
const moving=[];
scene.traverse(o=>{
  const attr=o.geometry?.attributes.wheelHub;
  if(!attr)return;
  const hubs=new Set();
  for(let i=0;i<attr.count;i++)if(attr.getW(i))hubs.add([attr.getX(i),attr.getZ(i)].join('/'));
  moving.push(hubs.size);
});
console.log('NPC rotating hubs per model',moving);
for(const barrier of [true,false]){
  const {traffic}=movingTraffic((x,z)=>barrier&&Math.abs(x)<1.8&&Math.abs(z-100)<4);
  const follower=npc(1,48,14),leader=npc(2,100,0,30);
  traffic.restore(barrier?[follower]:[follower,leader],3);
  let side=0,closest=Infinity;
  for(let i=0;i<175;i++){
    traffic.update(.05,observer,i*.05);
    side=Math.max(side,follower.x);
    closest=Math.min(closest,Math.hypot(follower.z-100,follower.x));
  }
  console.log(barrier?'Obstruction':'Queue',{z:follower.z,x:follower.x,side,closest});
  assert.ok(side>3&&follower.z>150&&Math.abs(follower.x)<.2&&closest>2.5);
}
assert.ok(moving.length===fleet.length&&moving.every(n=>n>=4));
function overtake(car){
  const {traffic}=movingTraffic(()=>false,{...highway,edges:[[0,1,1,7.32,29,4,0,2]]});
  const leader=npc(1,72,8);leader.x=-1.74;
  leader.desired=8/29;
  traffic.restore([leader],2);
  const course={openWorld:true,data:{traffic:highway,getCell:()=>2,getHeight:()=>0},
    spawn:()=>({x:-1.74,z:25,heading:0}),spec:{width:10.8},blocked:()=>false,contact:()=>null,locate:(x,z)=>({x,z,...flat})};
  const v=createVehicle(car,course),s=v.state,d=driverAssistance({cruiseMph:55},car);
  v.reset();s.v=19;s.bodyWheelbase=car.wheelbase;
  d.setCruise(s);
  let scan,side=0,closest=Infinity,started=null;
  for(let i=0;i<1440;i++){
    traffic.update(1/120,s,i/120);
    if(i%5===0)scan=traffic.scan(s,null,d.status);
    if(scan.lane?.passing)started??=leader.z-s.z;
    const input=d.update({steer:0,hand:false,throttle:0,brake:0},s,scan,i/120,false);
    v.update(1/120,input,0,false,true);
    side=Math.max(side,s.x+1.74);
    closest=Math.min(closest,Math.hypot(s.x-leader.x,s.z-leader.z));
  }
  console.log(car.id,{started,side,closest,final:s.x,ahead:s.z-leader.z});

  assert.ok(side>3.2&&side<4.3&&closest>2.7&&s.z-leader.z>20&&Math.abs(s.x+1.74)<.35);
  return started;
}
assert.ok(overtake(car)>overtake(cars.find(c=>c.id==='toyota-supra'))+8);
const yielding=npc(6,75,14);
const run=movingTraffic().traffic;
run.restore([yielding],7);
for(let i=0;i<40;i++)run.update(.05,{...observer,x:0,z:20+i*1.75,v:35},i*.05);
console.log('Yield lane',yielding.x);
assert.ok(yielding.x< -3);
