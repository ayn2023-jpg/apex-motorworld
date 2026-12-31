import assert from 'node:assert/strict';
import {cars} from '../dist/data.js';
import {rackFor,steerRack,columnAngle} from '../dist/steering.js';
import {gripAt} from '../dist/rim-grip.js';
import {driverAssistance} from '../dist/driver-assist.js';
import {createVehicle} from '../dist/physics.js';
import {escapeAssist} from '../dist/city-operations.js';

const dt=1/120;
const course={openWorld:true,data:{waterDepth:()=>0,getCell:()=>2,getHeight:()=>0},contact:()=>null,
  spawn:()=>({x:0,z:0,heading:0}),locate:(x,z)=>({x,z,y:0,slopeX:0,slopeZ:0,surface:'road',offset:0,level:0,waterDepth:0})};
const racks=new Set();
for(const car of cars){
  const r=rackFor(car);
  racks.add(r.ratio);
  assert.equal(columnAngle(r,-10),-columnAngle(r,10));
  function simulate(start,axis,speed,feel,rate=120){
    let angle=start;
    for(let i=0;i<rate/10;i++)angle=steerRack(r,angle,axis,.09,speed,1/rate,1,0,feel);
    return angle;
  }
  assert(simulate(.09,0,35)<simulate(.09,0,1),car.id);
  assert(simulate(0,1,35)<simulate(0,1,1),car.id);
  assert(simulate(0,1,18,'direct')>simulate(0,1,18,'smooth'),car.id);
  assert(Math.abs(simulate(0,1,20,'standard',30)-simulate(0,1,20,'standard',120))<.006,car.id);
  const vehicle=createVehicle(car,course),s=vehicle.state,assist=driverAssistance({},car);
  const hold={brake:1,throttle:0,steer:0,hand:false};
  const step=input=>vehicle.update(dt,input,0,false,false,true,true,0,false);
  s.passenger=true;
  for(let i=0;i<480;i++){
    const cmd=assist.update({...hold,assistedBrake:true},s,null,i*dt,false);
    assert(cmd.assistedBrake);step(cmd);
    assert(s.gear>0&&Math.abs(s.v)<.05,car.id);
  }
  s.passenger=false;s.v=4;
  for(let i=0;i<360;i++)step(hold);
  assert(s.gear>0,car.id);
  for(let i=0;i<50;i++)step({...hold,brake:0});
  for(let i=0;i<120;i++)step(hold);
  assert(s.gear<0&&s.v<0,car.id);
}
assert(racks.size>=25);
for(let style=0;style<256;style++){
  let previous;
  for(let j=-800;j<=800;j++){
    const a=j*.02;
    const pair=[0,1].map(i=>gripAt({},a,i,style,5));
    assert(Math.min(...pair.map(p=>p.lift))<.001);
    for(let i=0;i<2;i++){
      assert(Math.abs(pair[i].a)<1.58);
      if(previous)assert(Math.abs(pair[i].a-previous[i].a)<.12);
    }
    previous=pair;
  }
}
const recovery=escapeAssist(),s={gear:1,v:0,x:0,z:0},scan={lane:{escape:true},lead:{speed:0,gap:1}};
for(let i=0;i<40;i++)recovery(s,.1,scan,false,()=>true);
assert.equal(s.gear,-1);
s.v=-1.3;recovery(s,.1,null,true,()=>true);assert.equal(s.gear,1);
console.log(cars.length,'steering racks, passenger braking, intentional reverse, recovery cancel and 256 grip styles passed');
