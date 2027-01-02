import * as T from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';
import {goods} from './market-stock.js';

const loader=new GLTFLoader(),waiting=[],cache=new Map();
let running=0;
const idle=fn=>globalThis.requestIdleCallback?requestIdleCallback(fn,{timeout:125}):setTimeout(fn,10);
function hash(text){
 let h=2166136261;
 for(const c of text)h=Math.imul(h^c.charCodeAt(0),16777619);
 return h>>>0;
}
export function retailPlan(site,n){
 const seed=hash(site.id+'@'+site.x+','+site.z);
 const theme=(seed+n-1)%5;
 return {seed,theme,shift:((seed>>>5)%3)*.58,spacing:5.8+((seed>>>11)%4)*.47,
   name:['Foundry Market','Canal Arcade','Grand Gallery','Orchard Hall','Mercer House'][theme],
   goods:['tools','games','decor','market','furniture'][theme]};
}
export async function loadGoods(key){
 const {scene}=await loader.loadAsync(new URL('./assets/market/'+key+'.glb',import.meta.url).href);
 const bounds=new T.Box3().setFromObject(scene),extent=bounds.getSize(new T.Vector3());
 if(!Number.isFinite(extent.length())||extent.length()===0)throw Error('Invalid bounds '+key);
 scene.position.sub(bounds.getCenter(new T.Vector3()));scene.position.y+=extent.y*.5;
 const images=new Map(),resources=new Set();
 scene.traverse(o=>{
   if(!o.isMesh)return;
   resources.add(o.geometry);
   for(const m of [].concat(o.material)){
     resources.add(m);
     for(const tex of Object.values(m))if(tex?.isTexture){
       resources.add(tex);if(!images.has(tex.image))images.set(tex.image,[]);images.get(tex.image).push(tex);
     }
   }
 });
 for(const [image,textures] of images){
   const ratio=512/Math.max(image.width,image.height);
   if(ratio>=1||!globalThis.createImageBitmap)continue;
   const thumb=await createImageBitmap(image,{resizeWidth:Math.max(1,Math.round(image.width*ratio)),resizeHeight:Math.max(1,Math.round(image.height*ratio)),resizeQuality:'medium',colorSpaceConversion:'none',premultiplyAlpha:'none'});
   for(const t of textures){t.image=thumb;t.needsUpdate=true;}
   image.close?.();
 }
 return {scene,extent,dispose(){
   const closed=new Set();
   for(const obj of resources){if(obj.isTexture)closed.add(obj.image);obj.dispose();}
   closed.forEach(image=>image?.close?.());
 }};
}
function trim(){
 for(const [k,e] of cache){
   if(cache.size<=12)break;
   if(!e.users&&e.asset){cache.delete(k);e.asset.dispose();}
 }
}
export async function settleRetail(){
 const until=performance.now()+12000;
 while((running||waiting.length)&&performance.now()<until)
   await new Promise(resolve=>setTimeout(resolve,20));
}
function pump(){
 if(!waiting.length||running>=2)return;
 running++;
 idle(async()=>{
   let e;
   try{
     while(waiting.length){
       e=waiting.shift();
       if(!e.users){cache.delete(e.key);continue;}
       e.asset=await loadGoods(e.key);
       for(const attach of e.pending)attach(e.asset);
       e.pending.clear();break;
     }
   }catch(err){if(e&&!e.asset){cache.delete(e.key);e.pending.clear();}console.warn('Retail asset',err);}
   finally{running--;trim();pump();}
 });
}
export function merchandise(room,group,x,z,y,width,yaw=0,carry=false,slot='',specific=null){
 const list=goods[group],key=specific??list[hash(room.key+':'+slot+':'+x+':'+z)%list.length];
 if(typeof document==='undefined')return;
 const node=new T.Group();node.name=key;node.position.set(x,y,z);node.rotation.y=yaw;room.root.add(node);
 const prop={node,type:key,x,z,h:0};
 if(carry)room.portables.push(prop);
 function attach({scene,extent}){
   if(room.root.userData.retired)return;
   const scale=Math.min(width/Math.max(extent.x,extent.z,.001),(carry?Math.min(.51,width*1.5):room.step-.35)/extent.y);
   node.scale.setScalar(scale);prop.h=extent.y*scale;
   const child=scene.clone(true);child.traverse(o=>o.layers.set(6));node.add(child);
 }
 let entry=cache.get(key);
 if(!entry){entry={key,users:0,pending:new Set()};cache.set(key,entry);waiting.push(entry);}
 entry.users++;
 if(entry.asset)attach(entry.asset);else entry.pending.add(attach);
 room.resources.push({dispose(){entry.pending.delete(attach);entry.users--;trim();}});
 pump();
 return prop;
}
