import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import * as THREE from '../dist/vendor/three.module.js';
import {GLTFLoader} from '../dist/vendor/loaders/GLTFLoader.js';
import {drivers,prepareDriver,createWalker} from '../dist/on-foot.js';
import {plans} from '../dist/room-plans.js';
import {prepareFurniture,furniture} from '../dist/room-furniture.js';
import {createRooms,carveDoorways,releaseDoorways} from '../dist/rooms-nyc.js';

assert.equal(new Set(drivers.map(d=>d.file)).size,16);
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
for(const [i,d] of drivers.entries()){
  images=0;
  const bytes=await fs.readFile(new URL('../dist/assets/people/'+d.file+'.glb',import.meta.url));
  const model=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  const actor=prepareDriver(i,model);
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
console.log('All sixteen driver rigs passed idle, walk, run and seat transitions.');
const previous=globalThis.fetch;
// Drive the real exit and re-entry state machine with a paired set of hinges.
{
  const doors=[1,-1].map(side=>({side,front:true,hinge:new THREE.Group()}));
  const vehicle={state:{x:0,z:0,yaw:0,road:{y:0},bodyWidth:2,bodyLength:4,parked:true}};
  const walker=createWalker({doors,vehicle,scene:new THREE.Scene(),course:{locate:()=>({y:0}),blocked:()=>false},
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
  walker.dispose();
}
globalThis.fetch=async url=>new Response(await fs.readFile(url));
try{await prepareFurniture();}finally{globalThis.fetch=previous;}
const material=new THREE.MeshStandardMaterial(),library=new Map();
const fill=furniture((group,w,h,d,x,y,z)=>{
  const g=new THREE.Group();g.position.set(x,y,z);group.add(g);return g;
},material,library,new Map());
assert.equal(new Set(plans.map(p=>p.name)).size,150);
for(let index=0;index<plans.length;index++){
  const room={content:new THREE.Group(),light:new THREE.PointLight()};
  fill(room,index,'sample/'+index);
  room.tick(.04);
  room.content.updateMatrixWorld(true);
  room.content.traverse(o=>assert.ok(o.matrixWorld.elements.every(Number.isFinite),plans[index].name));
  assert.ok(room.sockets.some(s=>s.label==='lights'));
  assert.ok(room.sockets.some(s=>s.kind==='seat_socket'),plans[index].name);
  for(const s of room.sockets)s.use?.();
  room.tick(.2);
}
const data={meta:{tileSize:240},getHeight:()=>0,getCell:(x,z)=>z>0?3:5};
const tile={x:0,z:0},scene=new THREE.Scene(),geo=new THREE.BufferGeometry();
geo.setAttribute('position',new THREE.Float32BufferAttribute([-4,-.2,0,4,-.2,0,4,26,0,-4,-.2,0,4,26,0,-4,26,0],3));
for(const [name,value] of [['facadeStyle',.543],['localRise',26]])geo.setAttribute(name,new THREE.Float32BufferAttribute(Array(6).fill(value),1));
carveDoorways(geo,tile,data);
const rooms=createRooms({scene,course:{data}}),p=new THREE.Vector3(0,0,2);
const move=()=>rooms.move(p.clone(),p,.2);
move();await new Promise(resolve=>setImmediate(resolve));
assert.match(move().notice,/Enter/);
rooms.interact(p);
assert.ok(move().inside);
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
assert.match(move().notice,/top floor/);
rooms.interact(p);assert.match(move().notice,/8\/8/);
assert.ok(p.y>20);
p.set(0,p.y,-.4);rooms.interact(p);move();
p.set(0,0,-.4);rooms.interact(p);
assert.ok(move().exited);assert.equal(p.z,2);
releaseDoorways(tile,data);rooms.dispose();assert.equal(scene.children.length,0);
console.log('150 interior plans, sockets, building entry, lift, street return and disposal passed.');
