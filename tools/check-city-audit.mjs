import fs from "node:fs/promises";
import {prepareFurniture,furniture} from '../dist/room-furniture.js';
const previous=globalThis.fetch;
globalThis.fetch=async url=>new Response(await fs.readFile(url));
try{await prepareFurniture();}finally{globalThis.fetch=previous;}
import assert from 'node:assert/strict';
import * as T from '../dist/vendor/three.module.js';
import {registerShell} from '../dist/frontage-plan.js';
import {createRooms,carveDoorways,releaseDoorways} from '../dist/rooms-nyc.js';
const scene=new T.Scene(),tile={x:0,z:0},data={meta:{tileSize:240},getHeight:()=>0,getCell:(x,z)=>z*Math.cos(angle)+x*Math.sin(angle)>0?3:5};
let angle=0;
const rooms=createRooms({scene,course:{data}}),base=scene.children.length;
for(let i=0;i<24;i++){
 angle=i<2?0:i*.247;
 const H=i%2?195:9.75,g=new T.BufferGeometry(),w=4;
 g.setAttribute('position',new T.Float32BufferAttribute([-w,0,0,w,0,0,w,H,0,-w,0,0,w,H,0,-w,H,0],3));
 for(const [name,value] of [['facadeStyle',.543],['localRise',H]])g.setAttribute(name,new T.Float32BufferAttribute(Array(6).fill(value),1));
 g.setAttribute('uv',new T.Float32BufferAttribute([0,0,1,0,1,1,0,0,1,1,0,1],2));
 g.computeVertexNormals();g.rotateY(angle);
 const m=new T.Mesh(g,new T.MeshBasicMaterial({side:T.DoubleSide}));registerShell(m);carveDoorways(g,tile,data);
 const n=new T.Vector3(Math.sin(angle),0,Math.cos(angle)),p=n.clone().multiplyScalar(2);
 const step=(z,y=p.y)=>rooms.move(p.clone(),z===undefined?p:p.copy(n).multiplyScalar(z).setY(y),.2);
 if(!i){
   await rooms.preload(p);
   const lobby=rooms.lobby;assert.ok(lobby,'spawn lobby ready before gameplay');
   rooms.drive(n.clone().multiplyScalar(55),.5);
   assert.equal(rooms.nearby,false);assert.equal(lobby.root.parent,null);
   assert.ok(rooms.prepared().includes(lobby.root));
   rooms.drive(p,.5);assert.equal(rooms.lobby,lobby,'reuse furnished lobby');
 }
 step();await new Promise(r=>setImmediate(r));step();step();assert.ok(rooms.lobby,'preview '+i);
 assert.equal(new T.Raycaster(p.clone().setY(1.45),n.clone().negate(),0,4).intersectObject(m).length,0);
 assert.ok(m.geometry.attributes.uv.array.every(Number.isFinite));
 assert.ok(step(1.35).inside);
 const chair=rooms.space.sockets.find(s=>s.kind==='seat_socket'&&s.z< -1.1&&s.z> -rooms.space.depth+2.8);
 if(chair){
   p.set(chair.x,0,chair.z+.08).applyAxisAngle(new T.Vector3(0,1,0),angle);
   const start=p.clone();assert.match(rooms.interact(p),/Stand/);
   assert.ok(step().seated);assert.ok(chair.occupied);
   assert.match(rooms.interact(p),/Standing/);step();
   assert.ok(!chair.occupied&&p.distanceTo(start)<.001);
 }
 const eye=new T.Vector3(500,500,500).applyAxisAngle(new T.Vector3(0,1,0),angle);
 rooms.clampCamera(eye,p);assert.ok(eye.y<10&&eye.length()<130);

 if(i<2){
   const top=i?60:3;assert.equal(rooms.space.levels,top);
   for(const target of [top,1]){
     const depth=rooms.space.depth;step(1.2-depth);rooms.interact(p);step(-depth-1);assert.ok(rooms.floorKey(target));
     for(let k=0;k<280&&rooms.inLift;k++){
       const y=p.y;assert.equal(rooms.floorKey('KeyE'),false);step();assert.ok(Math.abs(y-p.y)<1.5);
     }
     assert.equal(rooms.space.floor,target);assert.ok(!rooms.inLift);
   }
 }
 step(-.4);assert.ok(step(2).exited);rooms.drive(n.clone().multiplyScalar(55),.5);
 assert.equal(rooms.nearby,false);releaseDoorways(tile,data);assert.equal(rooms.prepared().length,0);assert.equal(m.geometry,g);
 assert.equal(scene.children.length,base);m.material.dispose();g.dispose();
}
rooms.dispose();assert.equal(scene.children.length,0);console.log('24 entrances and unloads, angled cuts, 3/60 floor round trips passed.');
