import fs from 'node:fs/promises';
import * as T from '../dist/vendor/three.module.js';
import {streetCast} from '../dist/street-cast.js';
import assert from 'node:assert/strict';
globalThis.self=globalThis;
globalThis.ProgressEvent??=class extends Event{constructor(t,i){super(t);Object.assign(this,i)}};
// Node only. Verify reaction routing independently of the GPU and audio device.
globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
const request=globalThis.fetch;globalThis.fetch=async input=>input.url?.startsWith('file:')?new Response(await fs.readFile(new URL(input.url))):request(input);
const scene=new T.Scene(),events={shout:0,hurt:0,fire:0,blood:0,fall:0};
const crowd=streetCast({scene,course:{data:{getCell:()=>3,getHeight:()=>0}},audio:{shout(){events.shout++},rangePulse(){}},fx:{fire(){events.fire++},spatter(v,h,down){events.blood++;if(down)events.fall++;}},disposeScene(){},message(){},struck(){events.hurt++;}});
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
console.log(events);assert.ok(Object.values(events).every(Boolean));crowd.dispose();
