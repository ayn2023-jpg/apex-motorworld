import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import * as THREE from '../dist/vendor/three.module.js';
import {GLTFLoader} from '../dist/vendor/loaders/GLTFLoader.js';
import {drivers,prepareDriver} from '../dist/on-foot.js';
import {plans} from '../dist/room-plans.js';
import {prepareFurniture,furniture} from '../dist/room-furniture.js';
import {createRooms,carveDoorways,releaseDoorways} from '../dist/rooms-nyc.js';

assert.equal(new Set(drivers.map(d=>d.file)).size,10);
for(const [i,d] of drivers.entries()){
  const bytes=await fs.readFile(new URL('../dist/assets/people/'+d.file+'.glb',import.meta.url));
  const model=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  const actor=prepareDriver(i,model);
  for(const [speed,seated] of [[0,false],[1.6,false],[4,false],[0,true],[1.6,false]]){
    for(let j=0;j<12;j++)actor.animate(1/30,speed,seated);
    actor.root.updateMatrixWorld(true);
    actor.root.traverse(o=>assert.ok(o.matrixWorld.elements.every(Number.isFinite),d.name));
  }
  actor.dispose();
}
console.log('All ten driver rigs passed idle, walk, run and seat transitions.');
const previous=globalThis.fetch;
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
p.set(0,0,-7);
assert.match(move().notice,/top floor/);
rooms.interact(p);assert.match(move().notice,/8\/8/);
assert.ok(p.y>20);
p.set(0,p.y,-.4);rooms.interact(p);move();
p.set(0,0,-.4);rooms.interact(p);
assert.ok(move().exited);assert.equal(p.z,2);
releaseDoorways(tile,data);rooms.dispose();assert.equal(scene.children.length,0);
console.log('150 interior plans, sockets, building entry, lift, street return and disposal passed.');
