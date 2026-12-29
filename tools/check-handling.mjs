import assert from 'node:assert/strict';
import {cars} from '../dist/data.js';
import {createVehicle} from '../dist/physics.js';
import {tuneCar} from '../dist/tuning.js';
import {cityCourse} from '../dist/manhattan.js';

const dt=1/120,spawn=()=>({x:0,z:0,heading:0});
function run({car=cars[0],wet=0,ice=false,water=false,throttle=0,brake=0,v=24,steps=90,tyres='street',split=false,steer=0,abs=true}={}){
  const waterDepth=x=>water||ice&&(!split||x>=0)?2:0;
  const course={openWorld:true,data:{waterDepth,getCell:()=>2,getHeight:()=>0},contact:()=>null,spawn,
    locate:(x,z)=>({x,z,y:0,slopeX:0,slopeZ:0,surface:'road',offset:0,level:0,waterDepth:waterDepth(x)})};
  const vehicle=createVehicle(tuneCar(car,{tyres}),course);
  const s=vehicle.state;
  s.v=v;
  let active=false;
  for(let i=0;i<steps;i++){
    vehicle.update(dt,{throttle,steer,brake,hand:false},wet,false,false,true,abs,ice?.9:0,ice);
    active||=s.absActive;
  }
  for(const val of [s.v,s.x,s.yaw,s.sideG,s.roll,s.rpm,s.lateral,...s.patches.flatMap(w=>[w.spin,w.heat,w.load,w.slip])])assert(Number.isFinite(val),car.id);
  return {...s,active};
}
for(const car of cars){
  assert(!run({car,brake:.45}).active,car.id);
  run({car,steer:.4,wet:.84,throttle:.52});
}
const emergency=run({brake:1}),rain=run({brake:1,wet:1}),ice=run({brake:1,ice:true});
assert(emergency.active&&emergency.patches[0].heat>0);
assert(emergency.patches[0].load>emergency.patches[2].load);
assert(!run({brake:1,abs:false}).active);
assert(ice.v>rain.v&&rain.v>emergency.v);
assert(ice.waterDepth===0&&ice.ice&&ice.flood===0);
assert(run({ice:true,tyres:'winter',brake:1}).v<ice.v);
assert(run({water:true}).waterDepth>1);
const launch=run({split:true,ice:true,v:0,throttle:1,steps:28});
assert(launch.wheelSpin>0&&launch.patches[0].grip!==launch.patches[1].grip);
const city=cityCourse({meta:{spawns:[spawn()]},getHeight:()=>0,getCell:()=>2});
const release=city.addSolid({x:0,y:8,z:0,yaw:0,width:.42,depth:8,surveyDeck:true});
assert(!city.blocked(0,0,0,{roadY:0}));
assert(city.blocked(0,0,0,{roadY:8}));
release();
assert(!city.blocked(0,0,0,{roadY:8}));
console.log(cars.length,'cars, braking, split traction, water and bridge clearance passed');
