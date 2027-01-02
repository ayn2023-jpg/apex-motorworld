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
for(const signalOffset of [0,1.37,12.59,29.26])for(let i=0;i<3200;i++){
  const a=signalColor({signalOffset,signalSide:0},i*.1),b=signalColor({signalOffset,signalSide:1},i*.1);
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
// Begin at rest after a bumper contact with cruise still engaged.
import {escapeAssist as cruiseEscape} from '../dist/city-operations.js';
{
  const {traffic}=movingTraffic(()=>false,{...highway,edges:[[0,1,1,7.32,29,4,0,2]]});
  const lead=npc(1,30,0);lead.x=-1.74;lead.curbStop=true;
  traffic.restore([lead],2);
  const course={openWorld:true,data:{traffic:highway,getCell:()=>2,getHeight:()=>0},
    spawn:()=>({x:-1.74,z:25,heading:0}),spec:{width:10.8},blocked:()=>false,contact:()=>null,locate:(x,z)=>({x,z,...flat})};
  const v=createVehicle(car,course),s=v.state,d=driverAssistance({cruiseMph:55},car);
  v.reset();s.v=10;d.setCruise(s);s.v=0;
  const recover=cruiseEscape(),manual={steer:0,hand:false,throttle:0,brake:0};
  let scan,back=0,clear=Infinity,resume=0;
  for(let i=0;i<3000;i++){
    const time=i/120;
    traffic.update(1/120,s,time);
    if(!(i%5))scan=traffic.scan(s,null,d.status);
    const reverse=recover(s,1/120,scan,!d.status.active,()=>time>2.4);
    if(reverse)resume=time+6;
    d.status.recovering=time<resume;
    const input=reverse??d.update(manual,s,scan,time,false);
    v.update(1/120,input,0,false,true);
    if(time<2.4)assert.ok(s.gear>0);
    back=Math.max(back,25-s.z);
    if(Math.abs(s.z-lead.z)<4.6)clear=Math.min(clear,Math.abs(s.x-lead.x));
  }
  console.log('Post-contact',{back,clear,x:s.x,z:s.z,gear:s.gear,active:d.status.active});
  assert.ok(back>1&&back<8.5&&clear>2&&s.z>45&&Math.abs(s.x+1.74)<.45&&s.gear>0&&d.status.active);
}

const yielding=npc(6,75,14);
const run=movingTraffic().traffic;
run.restore([yielding],7);
for(let i=0;i<40;i++)run.update(.05,{...observer,x:0,z:20+i*1.75,v:35},i*.05);
console.log('Yield lane',yielding.x);
assert.ok(yielding.x< -3);

// Test both crossings at the same XZ and the rise and fall of each ramp.
import {Vector3,Mesh,BoxGeometry} from '../dist/vendor/three.module.js';
import {roadProfile,roadSurfaces} from '../dist/world-road-surface.js';
import {wheelContactRig} from '../dist/wheel-contact.js';
const line=Array.from({length:41},(_,i)=>new Vector3(20+5*i,0,120));
const elevated=roadProfile(line,()=>0,true,1,256);
const surface=roadSurfaces([
  {profile:elevated,width:9,level:1},
  {profile:[{x:120,y:0,z:20},{x:120,y:0,z:220}],width:7,level:0}
],256);
assert.equal(surface(120,120,0,0).level,0);
assert.equal(surface(120,120,5.6,Math.PI/2).level,1);
let height=0;
for(let x=20;x<=220;x++){
  const deck=surface(x,120,height,Math.PI/2);
  assert.ok(deck&&deck.level===1&&Math.abs(deck.y-height)<.15);
  height=deck.y;
}
assert.ok(Math.abs(height)<1e-8);

// A moving car on a banked grade must keep all four tyre contacts on the
// plane even while steering. A single bump should move just its upright.
const chassis=new Group();
const hubs=[];
for(const x of [-.85,.85])for(const z of [-1.45,1.45]){
  const pivot=new Group(),spin=new Group();
  pivot.position.set(x,.34,z);chassis.add(pivot);pivot.add(spin);
  spin.add(new Mesh(new BoxGeometry(.21,.68,.68)));
  hubs.push({pivot,spin,front:z>0,side:Math.sign(x)});
}
const gear=wheelContactRig(chassis,hubs,false,car);
const ground=(x,z)=>.1*x+.17*z;
chassis.rotation.set(-Math.atan(.17),0,Math.atan(.1),'YXZ');
for(let i=0;i<240;i++){
  chassis.position.set(0,ground(0,i/4)+.017,i/4);
  gear.update(0,{v:15,steer:.14,rotation:.18},ground,1/60);
  for(const w of hubs){
    const pt=w.pivot.position.clone();pt.y-=w.clearance;chassis.localToWorld(pt);
    assert.ok(Math.abs(pt.y-.017-ground(pt.x,pt.z))<.005&&Number.isFinite(w.spin.rotation.x));
  }
}
gear.update(0,{v:15},(x,z)=>ground(x,z)+(x>0&&z>60?.08:0),1/60);
assert.ok(hubs[3].travel>.015&&hubs.slice(0,3).every(w=>Math.abs(w.travel)<.005));
console.log('Two-level crossing, both ramps, tyre contact and suspension bump passed');

function stopBehindTraffic(manual){
  const {traffic}=movingTraffic(()=>false,{...highway,edges:[[0,1,1,3.6,29,4,0,1]]});
  const leader=npc(1,92,0,60);traffic.restore([leader],2);
  const course={openWorld:true,data:{traffic:highway,getCell:()=>2,getHeight:()=>0},
    spawn:()=>({x:0,z:25,heading:0}),spec:{width:3.6},blocked:()=>false,contact:()=>null,locate:(x,z)=>({x,z,...flat})};
  const v=createVehicle(car,course),s=v.state,d=driverAssistance({cruiseMph:55,aeb:'on'},car);
  v.reset();s.v=19;s.bodyWheelbase=car.wheelbase;
  if(!manual)d.setCruise(s);
  let scan;
  for(let i=0;i<1440;i++){
    traffic.update(1/120,s,i/120);
    if(i%(manual?11:5)===0)scan=traffic.scan(s,null,d.status);
    const input=d.update({steer:0,hand:false,throttle:manual?1:0,brake:0},s,scan,i/120,false);
    v.update(1/120,input,0,false,true);
    if(s.z>87.1)break;
  }
  console.log(manual?'Emergency stop':'Cruise stop',{gap:leader.z-s.z-4.82,speed:s.v});
  assert.ok(leader.z-s.z-4.82>1&&Math.abs(s.v)<.1);
}
stopBehindTraffic(false);
stopBehindTraffic(true);

import {frameBudget} from '../dist/frame-budget.js';
const budget=frameBudget(60,true);
for(let i=0;i<6;i++)budget.observe(.65);
assert.equal(budget.scale,.67,'Severe stalls should require only one render target resize');
const fixed=frameBudget(60,false),stable=frameBudget(60,true);
for(let i=0;i<300;i++){fixed.observe(.08);stable.observe(1/60);}
assert.equal(fixed.scale,1);
assert.equal(stable.scale,1);
for(let i=0;i<500;i++)budget.observe(1/60);
assert.ok(budget.scale>.67,'Sustained headroom should restore quality');

// A percentage must follow the selected car, including both endpoints.
// Keep a route armed over a shoulder excursion, a missing lane and a slide.
{
  const neutral={steer:0,throttle:0,brake:0,hand:false};
  for(const model of cars){
    const d=driverAssistance({cruisePercent:50},model);
    const s={v:12,surface:'road',gear:1,yaw:0,road:flat};
    d.setCruise(s);d.update(neutral,s,null,1,false);
    assert.ok(Math.abs(d.status.target-model.top/7.2)<.001,model.id);
    d.setTarget(100);d.update(neutral,s,null,1.1,false);
    assert.ok(Math.abs(d.status.target-model.top/3.6)<.001);
    d.setTarget(0);d.update(neutral,s,null,1.2,false);
    assert.equal(d.status.active,false);
  }
  const trip={drivePath:[{x:0,z:0},{x:0,z:100}],meters:100,label:'Recovery'};
  const s={x:0,z:0,v:12,gear:1,surface:'road',yaw:0,road:flat};
  const pilot=driverAssistance({cruisePercent:60},car);pilot.setRoute(s,trip);
  pilot.update(neutral,s,{lane:{yaw:0,offset:0,aim:0,limit:11.2}},.1,false,trip);
  assert.ok(Math.abs(pilot.status.target-car.top/6)<.001,'Route uses the vehicle cruise setting');
  pilot.setTarget(45);
  pilot.update(neutral,s,{lane:{yaw:0,offset:0,aim:0,limit:11.2}},.2,false,trip);
  assert.ok(Math.abs(pilot.status.target-car.top/8)<.001,'Changing cruise speed updates the route');
  pilot.setTarget(60);
  s.surface='grass';
  const lane={yaw:0,offset:6,aim:-.36,limit:29};
  const result=pilot.update(neutral,s,{lane},1,false,trip);
  assert.ok(result.brake>0&&result.steer<0&&pilot.routing);
  s.v=0;
  for(let j=1;j<=40;j++)pilot.update(neutral,s,null,1+j/10,false,trip);
  assert.ok(pilot.routing);
  Object.assign(s,{ice:true,v:14,lateral:3,surface:'road',slip:.32});
  pilot.update(neutral,s,{lane},6,false,trip);
  assert.equal(pilot.status.lane,'Stabilizing');
  pilot.update({...neutral,brake:.6},s,{lane},7,false,trip);
  assert.equal(pilot.routing,false);
  const points=[[0,0],[0,100],[0,200]],edges=[[0,1,0,7,22,4,0],[1,2,0,7,22,4,0]];
  const course={openWorld:true,data:{traffic:{points,edges},getCell:()=>2,getHeight:()=>0},
    blocked:(x,z,yaw,box)=>z>28&&z<38&&box.roadY===0};
  const traffic=makeTraffic(new Group(),course,{scenery:1},'off');
  const scan=traffic.scan({...s,x:-1.75,z:7},{},{active:true,seek:true,target:19});
  assert.ok(scan.lead?.obstacle&&scan.lead.gap>10&&scan.lead.gap<26);
  console.log('Fleet percentage targets, shoulder recovery, winter slide and live obstruction passed');
}
