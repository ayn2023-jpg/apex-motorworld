import * as T from './vendor/three.module.js';
import {catalog} from './surface-catalog.js';

import {rough} from './surface-roughness.js';

const series=(kind,pattern)=>catalog[kind].filter(x=>pattern.test(x));
const palettes={
  plaster:series('stone',/^Plaster00[567]$/),concrete:series('stone',/Concrete/),
  panel:series('wood',/^(Wood\d|PaintedWood)/),ceramic:series('tile',/^Tiles(00[26789]|01[03]|02[56]|03[69]|04[036]|07[189]|09[68]|10[579]|136A|141)$/),
  carpet:series('floor',/^Carpet0(0[12]|1[46])$/),timber:series('floor',/^WoodFloor(003|011|02[123]|03[57]|041|050)$/),
  lobby:series('tile',/^Marble(00[3457]|01[024589]|02[145])$/)
};
const styles={
  home:[['timber','carpet','ceramic'],['plaster','panel','paper']],
  dining:[['timber','lobby','ceramic'],['ceramic','panel','plaster']],
  mall:[['lobby','ceramic','timber'],['panel','plaster','concrete']],
  station:[['ceramic','concrete'],['ceramic','concrete']],
  office:[['carpet','timber','lobby'],['plaster','panel','concrete']]
};
export function finishStyle(room,index=0){
  const options=(styles[room.kind]||styles.office)[index];
  let seed=index*71;
  for(const ch of room.key)seed=(Math.imul(31,seed)+ch.charCodeAt(0))>>>0;
  return options[seed%options.length];
}
export function surfaceId(key,kind){
  let hash=2166136261;
  for(const c of key+'|'+kind)hash=Math.imul(hash^c.charCodeAt(0),16777619);
  const choices=palettes[kind==='paper'?'plaster':kind]||catalog[kind];
  return choices[(hash>>>0)%choices.length];
}
// Keep one decode in flight. Skipping abandoned rooms avoids upload bursts
// when a driver passes several storefronts before the first request finishes.
const jobs=[];
let busy=false;
const drained=[];
export function settleFinishes(){
  return busy||jobs.length?new Promise(resolve=>drained.push(resolve)):Promise.resolve();
}
function pump(){
  if(busy||!jobs.length)return;
  busy=true;
  const next=async()=>{
    const task=jobs.shift();
    try{await task();}catch(e){console.warn('Room finish unavailable',e.message);}
    finally{busy=false;pump();if(!busy)drained.splice(0).forEach(resolve=>resolve());}
  };
  if(drained.length)setTimeout(next,0);
  else if(globalThis.requestIdleCallback)requestIdleCallback(next,{timeout:260});
  else setTimeout(next,32);
}
// Materials are immutable apart from the initial image upload. Keep recently
// used finishes resident across doorway swaps. Never evict a live reference.
const finishes=new Map();
let cachedBytes=0;
function trimFinishes(force=false){
  const cap=(globalThis.navigator?.deviceMemory<=4?12:30)*1024*1024;
  for(const [id,e] of finishes){
    if(e.refs)continue;
    if(!force&&e.bytes&&cachedBytes<=cap)continue;
    finishes.delete(id);cachedBytes-=e.bytes;
    e.cancel.abort();e.map.image?.close?.();e.map.dispose();
  }
}
export function clearFinishes(){trimFinishes(true);}
function retain(room,id,e){
  finishes.delete(id);finishes.set(id,e);e.refs++;
  let live=true;
  room.resources.push({dispose(){
    if(!live)return;
    live=false;e.refs--;trimFinishes();
  }});
  return e.map;
}
export function finishMap(room,kind,isRough=false){
  const normal=isRough==='normal';
  const name=surfaceId(room.key,kind);
  if(isRough===true&&!rough.has(name))return null;
  const id=(normal?'n':isRough?'r':'c')+name;
  if(finishes.has(id))return retain(room,id,finishes.get(id));
  const map=new T.Texture();
  map.name=name;
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.colorSpace=isRough?T.NoColorSpace:T.SRGBColorSpace;map.anisotropy=4;
  const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
  const ctx=canvas.getContext('2d');ctx.fillStyle=normal?'#8080ff':'#edeae6';ctx.fillRect(0,0,1,1);
  map.image=canvas;map.needsUpdate=true;map.flipY=false;
  const cancel=new AbortController();
  const entry={map,cancel,bytes:0,refs:0};
  retain(room,id,entry);
  jobs.push(async()=>{
    if(cancel.signal.aborted)return;
    try{
      const res=await fetch(new URL('./assets/surfaces/'+(normal?'normal/':isRough?'rough/':'')+name+'.webp',import.meta.url),{signal:cancel.signal});
      if(!res.ok)throw Error(name+' '+res.status);
      const bitmap=await createImageBitmap(await res.blob(),{imageOrientation:'flipY',colorSpaceConversion:isRough?'none':'default'});
      if(cancel.signal.aborted){bitmap.close();return;}
      map.dispose();map.image=bitmap;map.needsUpdate=true;
      entry.bytes=bitmap.width*bitmap.height*6;
      cachedBytes+=entry.bytes;trimFinishes();
    }catch(e){if(!cancel.signal.aborted)throw e;}
  });
  pump();
  return map;
}
export function dressFloor(room){
  if(typeof document==='undefined')return;
  const industrial=room.kind==='station',kind=finishStyle(room);
  if(room.kind!=='mall'||!room.large){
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
  }
  const finish=finishStyle(room,1);
  const accent=new T.MeshStandardMaterial({map:finishMap(room,finish),roughnessMap:finishMap(room,finish,true),
    normalMap:finishMap(room,finish,'normal'),normalScale:new T.Vector2(.62,.62),roughness:.68});
  accent.name=finish;
  accent.customProgramCacheKey=()=>finish==='paper'?'wall-paper':'wall-pbr';
  accent.onBeforeCompile=s=>{
    if(finish==='paper')s.fragmentShader=s.fragmentShader.replace('#include <map_fragment>',
      '#include <map_fragment>\ndiffuseColor.rgb*=mix(vec3(.76,.85,.88),vec3(.99,.94,.84),smoothstep(.43,.49,abs(fract(vMapUv.x*9.)-.5)));');
    s.vertexShader=s.vertexShader.replace('#include <uv_vertex>',
      '#include <uv_vertex>\nvec3 wp=vec3(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz),length(modelMatrix[2].xyz))*position;vMapUv=vec2(wp.x+wp.z,wp.y)*.28;\nvNormalMapUv=vMapUv;\n#ifdef USE_ROUGHNESSMAP\nvRoughnessMapUv=vMapUv;\n#endif\n');
  };
  room.resources.push(accent);
  for(const m of room.root.children){
    if(m.material===room.plaster||(!room.large&&m.geometry===room.unit&&m.scale.y>=2.98&&m.scale.z<.2))m.material=accent;
  }
}
