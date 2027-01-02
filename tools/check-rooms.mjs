import {goods} from '../dist/market-stock.js';
import {retailPlan} from '../dist/market.js';
import {cutAt} from '../dist/city-front.js';
import {registerShell,assertNoShellInteriorOverlap,frontagePlan} from '../dist/frontage-plan.js';
import {stock} from '../dist/handheld-stock.js';
import {cityWalker} from '../dist/city-walker.js';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import * as THREE from '../dist/vendor/three.module.js';
import {GLTFLoader} from '../dist/vendor/loaders/GLTFLoader.js';
import {drivers,prepareDriver,createWalker} from '../dist/on-foot.js';
import {poseGear} from '../dist/aim-rig.js';
import {rangeGear,rangeShops,buildRangeModel} from '../dist/range-gear.js';
import {floorsFor} from '../dist/floor-records.js';
import {jumpBody,fallBody} from '../dist/body-physics.js';
import {plans} from '../dist/room-plans.js';
import {prepareFurniture,furniture} from '../dist/room-furniture.js';
import {createRooms,carveDoorways,releaseDoorways} from '../dist/rooms-nyc.js';

const selection=Object.values(goods).flat();
assert.ok(new Set(selection).size>=200);
for(const file of selection)assert.ok((await fs.stat(new URL('../dist/assets/market/'+file+'.glb',import.meta.url))).size>100);
assert.equal(new Set(Array.from({length:64},(_,x)=>retailPlan({id:x,x,z:0},1).theme)).size,5);
const handheld=Object.values(stock).flat();
assert.ok(new Set(handheld).size>=300);
for(const file of [...handheld.map(name=>'handheld/'+name),'gear/pistol_3','gear/assault_rifle_2','gear/assault_rifle2_1','gear/sniper',
  ...['classic_laptop','computer_keyboard','computer_mouse','computer_screen','modern_ceiling_lamp_01','lightbulb_01','prop_computer'].map(f=>'interiors/'+f)]){
  const bytes=await fs.readFile(new URL('../dist/assets/'+file+'.glb',import.meta.url));
  assert.equal(bytes.readUInt32LE(8),bytes.length,file);
  const meta=JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
  assert.ok(meta.meshes.length&&meta.buffers.every(b=>!b.uri),file);
}
assert.equal(new Set(drivers.map(d=>d.file)).size,18);
// Node lacks an image decoder. Verify embedded image headers here. Decoding
// and sampling the images requires the separate renderer smoke test.
globalThis.self=globalThis;
globalThis.ProgressEvent??=class extends Event{
  constructor(type,init){super(type);Object.assign(this,init);}
};
let images=0;
globalThis.createImageBitmap=async blob=>{
  const bytes=new Uint8Array(await blob.arrayBuffer());
  assert.ok(bytes.length>100&&((bytes[0]===255&&bytes[1]===216)||(bytes[0]===137&&bytes[1]===80)));
  images++;
  return {width:1,height:1,close(){}};
};
for(const sex of ['Female','Male'])for(let n=1;n<=15;n++){
  images=0;
  const file=sex+'_Adult_'+String(n).padStart(2,'0');
  const bytes=await fs.readFile(new URL('../dist/assets/city/'+file+'.glb',import.meta.url));
  const {scene}=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  assert.ok(images>0,file);
  const actor=cityWalker(scene);
  for(const speed of [0,1.35,4.2,0]){
    actor.animate(.5,speed,!speed);
    actor.root.updateMatrixWorld(true);
    actor.root.traverse(o=>{if(o.isBone)assert.ok(o.matrixWorld.elements.every(Number.isFinite),file);});
  }
  actor.dispose();
}
console.log('30 textured NYC civilian rigs passed seating, walking and running checks.');
for(const [i,d] of drivers.entries()){
  images=0;
  const bytes=await fs.readFile(new URL('../dist/assets/people/'+d.file+'.glb',import.meta.url));
  const model=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  const actor=prepareDriver(i,model);
  if(i<2){
    const jump=jumpBody();
    let peak=0;
    for(let j=0;j<105;j++){
      actor.animate(1/60,4,false);actor.root.position.y=0;
      const y=jump.step(actor,1/60,j<12,4,false);
      peak=Math.max(peak,y);
    }
    assert.ok(peak>.69&&peak<.84);
    if(!i){
      for(const side of ['L','R']){
        const foot=actor.root.getObjectByName('Foot'+side).getWorldPosition(new THREE.Vector3());
        assert.ok(foot.y>-.025&&foot.y<.48,'ankle still twisted after landing');
        const shin=actor.root.getObjectByName('LowerLeg'+side);
        assert.ok(Math.abs(shin.rotation.z)<.01&&Math.abs(shin.rotation.y)<.01,'jump rotation leaked into gait');
      }
    }else{
      actor.animate(1,0,false);
      actor.plant(()=>.045);
      assert.ok(actor.root.position.y>.02&&actor.root.position.y<=.07,'Mason sole ground correction');
      actor.root.position.y=0;
    }
    assert.equal(actor.root.position.y,0);
    actor.root.rotation.y=1.8;
    for(let j=1;j<rangeGear.length;j++){
      const gear=buildRangeModel(rangeGear[j]);
      actor.animate(.02,3.8,false);
      poseGear(actor,gear,j,1,-.24,.2);
      const hand=actor.hand.getWorldPosition(new THREE.Vector3());
      assert.ok(hand.distanceTo(gear.position)<.12);
      const forward=new THREE.Vector3(0,0,-1).applyQuaternion(gear.quaternion);
      assert.ok(forward.dot(new THREE.Vector3(0,0,1).applyQuaternion(actor.root.quaternion))>.9);
      assert.ok(new THREE.Box3().setFromObject(gear).getSize(new THREE.Vector3()).length()>.18);
    }
  }
  if(i===5){
    actor.animate(.01,0,false);
    let contacts=0;
    const fall=fallBody(actor,new THREE.Vector3(6,2,1),()=>0,()=>false,(from,to)=>{
      if(from.x<.7&&to.x>=.7)contacts++;
    });
    for(let j=0;j<160;j++)fall(1/60);
    const head=actor.root.getObjectByName('Head').getWorldPosition(new THREE.Vector3());
    assert.ok(head.y>.03&&head.y<.72,'Fallen head height '+head.y);
    assert.ok(contacts&&actor.root.position.x>.7,'impact momentum and swept glass checks');
  }
  if(d.actor){
    assert.ok(actor.hand?.isBone);
    if(d.file!=='juno')assert.ok(images>0,d.file);
    actor.root.traverse(o=>{
      if(!o.isSkinnedMesh)return;
      const {skinWeight:w,skinIndex:ix}=o.geometry.attributes;
      for(let j=0;j<w.count;j+=31){
        assert.ok(Math.abs(w.getX(j)+w.getY(j)+w.getZ(j)+w.getW(j)-1)<1e-5,d.name);
        assert.ok(Math.max(ix.getX(j),ix.getY(j),ix.getZ(j),ix.getW(j))<o.skeleton.bones.length);
      }
    });
    const home=actor.hand.getWorldPosition(new THREE.Vector3());
    for(let k=0;k<25;k++)actor.animate(1/60,0,false,{reach:1,carry:true});
    assert.ok(home.distanceTo(actor.hand.getWorldPosition(new THREE.Vector3()))>.16,d.name);
  }
  for(const [speed,seated] of [[0,false],[1.6,false],[4,false],[0,true],[1.6,false]]){
    for(let j=0;j<12;j++)actor.animate(1/30,speed,seated);
    actor.root.updateMatrixWorld(true);
    actor.root.traverse(o=>assert.ok(o.matrixWorld.elements.every(Number.isFinite),d.name));
  }
  actor.dispose();
}
console.log('Both players and all sixteen pedestrian rigs passed idle, walk, run and seat transitions.');
const previous=globalThis.fetch;
// Drive the real exit and re-entry state machine with a paired set of hinges.
{
  let blockedSide=false;
  const doors=[1,-1].map(side=>({side,front:true,hinge:new THREE.Group()}));
  const vehicle={state:{x:0,z:0,yaw:0,road:{y:0},bodyWidth:2,bodyLength:4,parked:true}};
  const walker=createWalker({doors,vehicle,scene:new THREE.Scene(),course:{locate:()=>({y:0}),blocked:(x,z)=>blockedSide&&x>1&&x<1.59&&Math.abs(z)<.65},
    rooms:{move:()=>({}),dispose(){}},message(){},disposeScene(){},finishEntry:()=>walker.leave(true)});
  globalThis.fetch=async input=>input.url?.startsWith('file:')?new Response(await fs.readFile(new URL(input.url))):previous(input);
  try{await walker.enter();}finally{globalThis.fetch=previous;}
  assert.ok(walker.active);
  const advance=n=>{for(let i=0;i<n&&walker.active;i++)walker.step(1/60,()=>false,null,0);};
  advance(25);assert.ok(doors[0].hinge.rotation.y>.9);assert.equal(doors[1].hinge.rotation.y,0);
  advance(35);assert.equal(doors[0].hinge.rotation.y,0);
  assert.equal(walker.leave(false),false);
  advance(32);assert.ok(doors[0].hinge.rotation.y>.9);
  advance(36);assert.ok(!walker.active);assert.equal(doors[0].hinge.rotation.y,0);
  blockedSide=true;
  await walker.enter();advance(25);
  assert.ok(doors[1].hinge.rotation.y<-.9&&walker.position.x<0);
  advance(35);
  walker.position.set(1.75,0,0);
  walker.leave(false);
  let swapped=false;
  for(let i=0;i<550&&walker.active;i++){
    advance(1);swapped||=doors[1].hinge.rotation.y<-.9;
    assert.ok(!walker.active||Math.abs(walker.position.x)>1||Math.abs(walker.position.z)>2);
  }
  assert.ok(swapped&&!walker.active);
  walker.dispose();
}
globalThis.fetch=async url=>new Response(await fs.readFile(url));
try{await prepareFurniture();}finally{globalThis.fetch=previous;}
const material=new THREE.MeshStandardMaterial(),library=new Map();
const fill=furniture((group,w,h,d,x,y,z)=>{
  const g=new THREE.Group();g.position.set(x,y,z);group.add(g);return g;
},material,library,new Map());
for(const i of [10,11]){
  const suite={apartment:true,content:new THREE.Group(),light:new THREE.PointLight()};
  fill(suite,i,'apartment/'+i);
  suite.tick(.04);
  assert.ok(suite.content.getObjectByName('toilet')&&suite.content.getObjectByName('bedDouble'));
}
assert.equal(new Set(plans.map(p=>p.name)).size,150);
for(let index=0;index<plans.length;index++){
  const room={content:new THREE.Group(),light:new THREE.PointLight()};
  fill(room,index,'sample/'+index);
  room.tick(.04);
  room.content.updateMatrixWorld(true);
  room.content.traverse(o=>assert.ok(o.matrixWorld.elements.every(Number.isFinite),plans[index].name));
  assert.ok(room.sockets.some(s=>s.label==='lights'));
  assert.ok(room.sockets.some(s=>s.kind==='seat_socket'),plans[index].name);
  const lamp=room.sockets.find(s=>s.kind==='light_socket');
  let fixture;room.content.traverse(o=>{fixture??=o.userData.fixture;});
  assert.ok(fixture);
  const initial=room.light.intensity;
  for(const s of room.sockets)s.use?.();
  assert.notEqual(room.light.intensity,initial);
  assert.equal(fixture.emissiveIntensity>0,room.light.intensity>0);
  lamp.use();assert.equal(room.light.intensity,initial);
  fixture.dispose();
  room.tick(.2);
}
const data={meta:{tileSize:240},getHeight:()=>0,getCell:(x,z)=>z>0?3:5};
const tile={x:0,z:0},scene=new THREE.Scene(),geo=new THREE.BufferGeometry();
geo.setAttribute('position',new THREE.Float32BufferAttribute([-4,-.2,0,4,-.2,0,4,26,0,-4,-.2,0,4,26,0,-4,26,0],3));
for(const [name,value] of [['facadeStyle',.543],['localRise',26]])geo.setAttribute(name,new THREE.Float32BufferAttribute(Array(6).fill(value),1));
geo.computeVertexNormals();
const facade=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
registerShell(facade);
carveDoorways(geo,tile,data);
const rooms=createRooms({scene,course:{data}}),p=new THREE.Vector3(0,0,2);
const move=()=>rooms.move(p.clone(),p,.2);
move();await new Promise(resolve=>setImmediate(resolve));
assert.match(move().notice,/Walk in/);
assert.notEqual(facade.geometry,geo);
for(const x of [-.72,0,.72])for(const h of [.15,1.45,2.36]){
  const ray=new THREE.Raycaster(new THREE.Vector3(x,h,1),new THREE.Vector3(0,0,-1),0,2);
  assert.equal(ray.intersectObject(facade).length,0,'survey triangle blocking door');
}
assert.ok(new THREE.Raycaster(new THREE.Vector3(0,10,1),new THREE.Vector3(0,0,-1)).intersectObject(facade).length);
const bad=new THREE.Mesh(new THREE.BoxGeometry());
assert.throws(()=>assertNoShellInteriorOverlap([bad],.94),/clearance/);
for(const width of [2.08,3.5,6,14,42,100])for(const offset of [0,.28])for(const n of [1,2,51]){
  if(offset&&width<=10)continue;
  const g=frontagePlan({width,offset,levels:51},{step:3.22,half:width/2,large:true,kind:'mall'},n);
  assert.ok(g.front>0&&g.deck===(n===51?1:2));
  assert.ok(g.windows.every(p=>p.floor>1||Math.abs(p.x)-p.w/2>=g.door-.001));
}
const windowRay=new THREE.Raycaster(new THREE.Vector3(1.30,1.4,2),new THREE.Vector3(0,0,-1),0,3);
windowRay.layers.enable(6);
const incoming={x:1.30,z:2.34,yaw:Math.PI,y:0,bodyLength:4.6,bodyWidth:1.65,v:2};
assert.equal(rooms.carGlass(incoming,.04),false,'slow contact should leave pane intact');
incoming.v=18;
assert.ok(rooms.carGlass(incoming,.04),'bumper sweep breaks street-facing pane before entry');
assert.equal(rooms.shatter(windowRay),false,'a broken window must stay open');
assert.ok(!rooms.wallHit(windowRay),'no opaque wall behind a broken pane');
windowRay.ray.origin.x=-1.30;
assert.ok(rooms.shatter(windowRay),'one broken window must leave the next intact');
p.set(1.30,0,1.8);
assert.ok(rooms.move(p.clone(),p.set(1.30,0,1.45),.2).inside);
assert.ok(rooms.move(p.clone(),p.set(1.30,0,0),.2).inside&&p.y>.34);
assert.ok(rooms.move(p.clone(),p.set(1.30,0,1.65),.2).exited);
p.set(0,0,2);move();move();
assert.ok(rooms.move(p.clone(),p.set(0,0,1.35),.2).inside);
let picked=false;
for(const x of [-.94,.94])for(const z of [-1,-2.8,-4.8]){
  p.set(x,0,z);
  const start=rooms.grab(p);
  if(!start)continue;
  const hand=new THREE.Group();hand.position.set(0,1,0);
  rooms.followHand(hand,.5);assert.ok(rooms.carrying);
  rooms.grab(p);rooms.followHand(hand,.5);assert.ok(!rooms.carrying);
  picked=true;
}
assert.ok(picked);
p.set(0,0,-7);
assert.match(move().notice,/open lift/);rooms.interact(p);
p.z=-9;move();assert.ok(rooms.inLift);
assert.equal(rooms.floorKey(9),false);
assert.equal(rooms.floorKey(8),true);
for(let j=0;j<44;j++)move();
assert.match(move().notice,/8\/8/);assert.ok(p.y>20);
p.set(0,p.y,-.4);rooms.interact(p);move();
p.set(0,0,2);
assert.ok(move().exited);assert.equal(p.z,2);
// A high window stays solid until broken and requires a jump.
p.set(0,0,2);move();move();move();
rooms.move(p.clone(),p.set(0,0,1.2),.2);
p.z=-7;move();rooms.interact(p);p.z=-9;move();
assert.ok(rooms.floorKey(3));for(let i=0;i<23;i++)move();
const pane=rooms.space.panes.find(m=>m.userData.window&&m.position.x>.5);
const walkX=pane.position.x;
windowRay.ray.origin.set(walkX,p.y+1.38,-1);
windowRay.ray.direction.set(0,0,1);
assert.ok(rooms.shatter(windowRay));
p.set(walkX,p.y,-.45);
assert.ok(rooms.move(p.clone(),p.set(walkX,p.y,-.31),.1,0,0).inside);
assert.ok(rooms.move(p.clone(),p.set(walkX,p.y,-.29),.1,0,.44).falling);
for(let i=0;i<32;i++)rooms.move(p.clone(),p,.06);
assert.ok(p.y===0&&p.z>1.5);
releaseDoorways(tile,data);rooms.dispose();assert.equal(scene.children.length,0);
console.log('150 interior plans, sockets, building entry, lift, street return and disposal passed.');
assert.equal(rangeShops({meta:{spawns:Array.from({length:64},(_,id)=>({id}))}}).length,15);
assert.equal(floorsFor({landmark:'Empire State Building'}),102);
const tower=createRooms({scene,course:{data}});
const shell=geo.clone();shell.userData.shop='mall';
// Short front segment and distant rear edge on a shared survey shell.
shell.setAttribute('position',new THREE.Float32BufferAttribute([-3,0,0,3,0,0,3,42,0,-13,0,-44,13,0,-44,13,42,-44],3));
carveDoorways(shell,tile,data);
p.set(0,0,2);
const go=(x,z)=>tower.move(p.clone(),p.set(x,p.y,z),.15);
tower.drive({x:0,z:19,road:{y:0}},.3);
await new Promise(resolve=>setImmediate(resolve));
tower.drive({x:0,z:17,road:{y:0}},.3);
const lobby=tower.lobby;
assert.ok(lobby&&!tower.space);
assert.ok(lobby.shops.length>=6);
for(const shop of lobby.shops){
  const ray=new THREE.Raycaster(new THREE.Vector3(shop.x-shop.s*1.25,1.45,shop.z),new THREE.Vector3(shop.s,0,0),0,3.28);
  ray.layers.set(6);lobby.root.updateMatrixWorld(true);
  assert.equal(ray.intersectObjects(lobby.panes).length,0,'shop opening obstructed by glass');
  assert.equal(tower.wallHit(ray),undefined,'retail doorway is open');
}
assert.ok(cutAt(new THREE.Vector3(0,1.5,-4)),'preview must suppress the same shell seen from indoors');
assert.ok(!cutAt(new THREE.Vector3(0,1.5,1)),'street is outside the lobby');
go(0,2);
assert.ok(go(0,1.42).inside);
assert.equal(tower.space,lobby);
assert.ok(cutAt(new THREE.Vector3(0,1.5,-4)));
assert.ok(!cutAt(new THREE.Vector3(15,1.5,-4)));
for(let step=0;step<24;step++){
  const contact=tower.supportY(3.95,7.8-lobby.depth-step*.28);
  assert.ok(Math.abs(contact-lobby.step*(step+1)/24)<1e-5,'stair collision disagrees with tread');
}
function rideBelt(dir){
  for(let j=0;j<36;j++){
    const last=p.clone();
    go(p.x,p.z);
    assert.ok(dir*(p.y-last.y)>=-1e-5&&p.distanceTo(last)<.35,'continuous escalator');
  }
  assert.ok(p.z< -12.25&&!tower.riding);
}
scene.updateMatrixWorld();
const ray=new THREE.Raycaster(new THREE.Vector3(0,1.4,-2.65),new THREE.Vector3(1,0,0));
ray.layers.set(6);
{
const pane=tower.paneHit(ray);
assert.ok(pane,'atrium side-facing pane is reachable');
assert.ok(tower.contactGlass(pane.point.clone().addScaledVector(ray.ray.direction,-.16),
  pane.point.clone().addScaledVector(ray.ray.direction,.16),.08));
assert.equal(pane.object.visible,false);
}
for(let j=2;j<=42;j++)go(0,-j);
assert.equal(p.z,-42);
assert.match(go(0,-42).notice,/open lift/);
go(3.95,-36);go(3.95,-39);assert.ok(p.y>1);
assert.match(go(3.95,-43).notice,/2\/8/);
go(0,-35);go(-3.95,-36);assert.match(go(-3.95,-43).notice,/1\/8/);
go(0,-3);go(3.87,-4.6);
assert.ok(tower.riding);
rideBelt(1);
assert.ok(!tower.riding&&Math.abs(p.y-4.3)<.01);
assert.match(go(p.x,p.z).notice,/2\/8/);
go(0,-12);
assert.ok(p.x>2.73,'guardrail blocks central void');
go(0,-3);go(-3.87,-4.6);
rideBelt(-1);
assert.equal(p.y,0);
tower.dispose();releaseDoorways(tile,data);
assert.equal(scene.children.length,0);
console.log('Atrium depth, glass, stairs both ways, weapon mounts and shop count passed.');
