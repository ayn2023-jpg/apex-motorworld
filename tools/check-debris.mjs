import assert from 'node:assert/strict';
import * as T from '../dist/vendor/three.module.js';
import {actionFX} from '../dist/action-fx.js';
import {allowShops,rangeShops} from '../dist/range-gear.js';
import {fetchTile} from '../dist/world-sources.js';
globalThis.document={createElement:()=>({style:{},remove(){}})};
const scene=new T.Scene(),gun=new T.Group();
let room='store/2';
const fx=actionFX(scene,{append(){}},()=>2.5,()=>room);
for(let i=0;i<620;i++){
  const y=i%2?2.5:8;
  gun.position.set(i/100,y+1.3,0);
  fx.fire(gun,1+i%5,y,y===8,i%5===0);fx.tick(1/60,true);
}
for(let j=0;j<250;j++)fx.tick(.016,true);
assert.equal(fx.stored,512);
function count(){
 let n=0;const m=new T.Matrix4();
 scene.traverse(o=>{
   if(!o.isInstancedMesh)return;
   for(let i=0;i<o.count;i++){
     o.getMatrixAt(i,m);assert.ok(m.elements.every(Number.isFinite));
     if(!m.elements[15]||!m.determinant())continue;
     const y=m.elements[13]-(o.layers.isEnabled(6)?8:2.5);
     assert.ok(y>.005&&y<.021);n++;
   }
 });
 return n;
}
assert.equal(count(),512);room='store/3';fx.tick(.02,true);
assert.ok(count()>0&&count()<512);room='store/2';fx.tick(.02,true);assert.equal(count(),512);
fx.clearWeapons();assert.equal(count(),0);fx.dispose();assert.equal(scene.children.length,0);
allowShops(false);assert.deepEqual(rangeShops({}),[]);allowShops(true);
let calls=0;
globalThis.fetch=async()=>{calls++;return new Response('denied',{status:403});};
const c=new AbortController();
for(let i=0;i<2;i++)await assert.rejects(fetchTile('https://example.invalid/'+i,c.signal,0,false));
assert.equal(calls,1);
console.log('512 settled objects, floor isolation, disabling, teardown and 403 cooldown passed.');
