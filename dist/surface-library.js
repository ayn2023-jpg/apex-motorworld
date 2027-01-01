import * as T from './vendor/three.module.js';
import {catalog} from './surface-catalog.js';

import {rough} from './surface-roughness.js';

export function surfaceId(key,kind){
  let hash=2166136261;
  for(const c of key+'|'+kind)hash=Math.imul(hash^c.charCodeAt(0),16777619);
  return catalog[kind][(hash>>>0)%catalog[kind].length];
}
// Keep one decode in flight. Skipping abandoned rooms avoids upload bursts
// when a driver passes several storefronts before the first request finishes.
const jobs=[];
let busy=false;
function pump(){
  if(busy||!jobs.length)return;
  busy=true;
  const next=async()=>{
    const task=jobs.shift();
    try{await task();}catch(e){console.warn('Room finish unavailable',e.message);}
    finally{busy=false;pump();}
  };
  if(globalThis.requestIdleCallback)requestIdleCallback(next,{timeout:260});
  else setTimeout(next,32);
}
export function finishMap(room,kind,isRough=false){
  const normal=isRough==='normal';
  const name=surfaceId(room.key,kind);
  if(isRough===true&&!rough.has(name))return null;
  const map=new T.Texture();
  map.name=name;
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.colorSpace=isRough?T.NoColorSpace:T.SRGBColorSpace;map.anisotropy=4;
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
  const ctx=canvas.getContext('2d');ctx.fillStyle=normal?'#8080ff':'#edeae6';ctx.fillRect(0,0,1,1);
  map.image=canvas;map.needsUpdate=true;map.flipY=false;
  const cancel=new AbortController();
  room.resources.push({dispose(){cancel.abort();map.image?.close?.();map.dispose();}});
  jobs.push(async()=>{
    if(cancel.signal.aborted)return;
    try{
      const res=await fetch(new URL('./assets/surfaces/'+(normal?'normal/':isRough?'rough/':'')+name+'.webp',import.meta.url),{signal:cancel.signal});
      if(!res.ok)throw Error(name+' '+res.status);
      const bitmap=await createImageBitmap(await res.blob(),{imageOrientation:'flipY',colorSpaceConversion:isRough?'none':'default'});
      if(cancel.signal.aborted){bitmap.close();return;}
      map.dispose();map.image=bitmap;map.needsUpdate=true;
    }catch(e){if(!cancel.signal.aborted)throw e;}
  });
  pump();
  return map;
}
export function dressFloor(room){
  if(typeof document==='undefined')return;
  const home=room.kind==='home',industrial=room.kind==='station';
  const kind=home?'floor':industrial?'pave':room.kind==='dining'?'wood':'tile';
  const floor=new T.MeshStandardMaterial({map:finishMap(room,kind),roughnessMap:finishMap(room,kind,true),
    normalMap:finishMap(room,kind,'normal'),normalScale:new T.Vector2(.62,.62),roughness:industrial?.82:.47});
  floor.onBeforeCompile=s=>{
    s.vertexShader=s.vertexShader.replace('#include <uv_vertex>',
      '#include <uv_vertex>\nvMapUv=(modelMatrix*vec4(position,1.)).xz*.29;\nvNormalMapUv=vMapUv;\n#ifdef USE_ROUGHNESSMAP\nvRoughnessMapUv=vMapUv;\n#endif\n');
  };
  room.resources.push(floor);
  for(const m of room.root.children){
    if(m.geometry!==room.unit||!m.isMesh||m.scale.y>.19||m.scale.z<1||Math.abs(m.position.y+.08)>.01)continue;
    m.material=floor;
  }
  const finish=room.kind==='dining'?'brick':home?'wood':industrial?'metal':'stone';
  const accent=new T.MeshStandardMaterial({map:finishMap(room,finish),roughnessMap:finishMap(room,finish,true),
    normalMap:finishMap(room,finish,'normal'),normalScale:new T.Vector2(.62,.62),roughness:.68});
  accent.onBeforeCompile=s=>{
    s.vertexShader=s.vertexShader.replace('#include <uv_vertex>',
      '#include <uv_vertex>\nvec3 wp=(modelMatrix*vec4(position,1.)).xyz;vMapUv=vec2(wp.x+wp.z,wp.y)*.28;\nvNormalMapUv=vMapUv;\n#ifdef USE_ROUGHNESSMAP\nvRoughnessMapUv=vMapUv;\n#endif\n');
  };
  room.resources.push(accent);
  for(const m of room.root.children){
    if(m.material===room.plaster&&m.scale.x>1&&m.position.z< -room.depth+.32)m.material=accent;
  }
}
