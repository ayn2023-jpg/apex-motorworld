import fs from 'node:fs/promises';
import * as T from '../dist/vendor/three.module.js';
import {streetCast} from '../dist/street-cast.js';
import assert from 'node:assert/strict';
globalThis.self=globalThis;
globalThis.ProgressEvent??=class extends Event{constructor(t,i){super(t);Object.assign(this,i)}};
// Node only. Verify reaction routing independently of the GPU and audio device.
globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
const request=globalThis.fetch;globalThis.fetch=async input=>input.url?.startsWith('file:')?new Response(await fs.readFile(new URL(input.url))):request(input);
const scene=new T.Scene(),events={shout:0,hurt:0,fire:0,impact:0,fall:0};
const crowd=streetCast({scene,course:{data:{getCell:()=>3,getHeight:()=>0}},audio:{shout(){events.shout++},rangePulse(){}},fx:{fire(){events.fire++},impact(v,h,down){events.impact++;if(down)events.fall++;}},disposeScene(){},message(){},struck(){events.hurt++;}});
const p={x:0,y:0,z:0,v:0,yaw:0,onFoot:true};
Math.random=()=>.2;
for(let j=0;j<2;j++){
 crowd.update(1.6,p);
 for(let q=0;q<160&&scene.children.length<=j;q++)await new Promise(r=>setTimeout(r,40));
}
const a=scene.children[0],old=a.position.clone(),ray=new T.Ray(new T.Vector3(0,1,0),new T.Vector3(0,0,-1));
crowd.shot(ray,p);
for(let j=0;j<80;j++)crowd.update(1/60,p);
assert.ok(a.position.distanceTo(old)>2);
ray.direction.set(a.position.x,0,a.position.z).normalize();
assert.ok(crowd.shot(ray,p));assert.ok(crowd.shot(ray,p));
for(let j=0;j<90;j++)crowd.update(1/60,p);
console.log(events);assert.ok(Object.values(events).every(Boolean));
const shots=events.fire;
crowd.setFirearms(false);crowd.shot(ray,p,1.45,true);
for(let j=0;j<140;j++)crowd.update(1/60,p);
assert.equal(events.fire,shots);
assert.equal(crowd.pickup(a.position,true),false);
// Exercise the actual downloaded skeleton against a wall on a flat street.
const {fallBody}=await import('../dist/body-physics.js');
const dummy=await crowd.acquire();
dummy.root.position.set(0,0,0);
let contacts=0,peak=0;
const step=fallBody(dummy,new T.Vector3(8,4,0),()=>0,x=>{if(x<3)return false;contacts++;return true;});
const hip=dummy.root.getObjectByName('Hips'),point=new T.Vector3();
for(let i=0;i<150;i++){
  step(1/60);
  hip.getWorldPosition(point);
  peak=Math.max(peak,point.y);
  assert.ok(point.x<3.001&&Number.isFinite(point.y));
}
assert.ok(peak>1.35&&contacts>0&&dummy.grounded&&dummy.root.position.x>.4,JSON.stringify({peak,contacts,point}));
crowd.remove(dummy);
crowd.dispose();

// Follow a narrow, uninterrupted sidewalk. Avoid replanning or reversing
// on each frame, then recycle the same rig after changing floors.
const lane=new T.Scene();
let probes=0;
const test=streetCast({scene:lane,course:{data:{getCell:x=>{probes++;return Math.abs(x-5.6)<.8?3:2;},getHeight:()=>0}},disposeScene(){}});
test.update(.016,p);
for(let i=0;i<160&&!lane.children.length;i++)await new Promise(r=>setTimeout(r,40));
assert.equal(lane.children.length,1);
const first=lane.children[0],start=first.position.clone();
for(let i=0;i<600;i++){
  test.update(1/60,{...p,v:42});
  assert.ok(Math.abs(first.position.x-5.6)<.8);
}
assert.ok(first.position.z<start.z-9,'pedestrian keeps a straight heading');
assert.ok(probes<1000,'clear paths do not need a full search each frame');
const floor={root:new T.Group(),large:true,seats:[{x:3,z:-2,yaw:0}]};
test.update(.016,p,false,floor);
await new Promise(r=>setImmediate(r));
assert.equal(lane.children[0],first);
assert.ok(floor.seats[0].occupied);
test.dispose();
assert.equal(lane.children.length,0);
assert.equal(floor.seats[0].occupied,false);
console.log('Straight sidewalk, route budget, rig reuse and seat cleanup passed.');

import {sidewalks,crossing} from '../dist/street-life.js';
const block={getCell:(x,z)=>z>0&&z<9?2:3,getHeight:()=>0};
const curb=(x,z)=>block.getCell(x,z)===3;
const points=sidewalks(block,p,curb);
assert.ok(points.length&&points.every(q=>curb(q.x,q.z)));
assert.deepEqual(points,sidewalks(block,{...p,yaw:2},curb));
const player={x:65,y:0,z:1,yaw:0,v:0};
assert.ok(crossing(block,p,0,[],player,curb));
assert.ok(!crossing(block,p,0,[{x:-18,y:0,z:5,yaw:Math.PI/2,speed:8}],player,curb));
