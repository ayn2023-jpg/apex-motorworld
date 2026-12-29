import * as T from './vendor/three.module.js';

// Measure command submission and GPU work independently. Never block on a query.
export function watchRenderer(renderer,auto){
 const gl=renderer.getContext(),direct=renderer.renderBufferDirect;
 const checked=new WeakMap(),reported=new Set();
 let timer,query,measuring=false,cpu=0,gpu=0,start=0,frame=0;
 const fallback=new T.IcosahedronGeometry(.22),matte=new T.MeshBasicMaterial({color:0x7e858a});
 const neutral=new T.DataTexture(new Uint8Array([180,180,180,255]),1,1);neutral.needsUpdate=true;
 function report(reason,o){
   const key=reason+' '+(o?.name||o?.geometry?.id||'frame');
   if(reported.size>=20||reported.has(key))return;
   reported.add(key);console.warn('[GT graphics]',key,{frame,cpu,gpu,resources:renderer.info.memory});
 }
 renderer.renderBufferDirect=function(camera,scene,g,m,o,group){
   const p=g?.attributes?.position,idx=g?.index;
   if(!m||!g||!o)return report('Missing draw resource',o);
   if(o.isInstancedMesh&&(!o.instanceMatrix||o.count>o.instanceMatrix.count||o.count<0))return report('Invalid instance count',o);
   if(p){
     if(!p.count||!Number.isInteger(p.count))return;
     let cache=checked.get(g);
     if(!cache||cache.p!==p||cache.i!==idx||cache.version!==idx?.version){
       let valid=true;
       if(idx)for(let i=0;i<idx.count;i++)if(idx.array[i]>=p.count){valid=false;break;}
       cache={p,i:idx,version:idx?.version,valid};checked.set(g,cache);
     }
     if(!cache.valid){
       report('Invalid vertex index',o);
       if(o.isMesh&&!o.isSkinnedMesh&&!o.isInstancedMesh){o.geometry=fallback;o.material=matte;}
       return;
     }
   }
   const image=m.map?.image;
   if(image&&image.width===0&&!m.map.isRenderTargetTexture&&image.complete!==false&&image.readyState===undefined){
     report('Empty texture',o);m.map=neutral;m.needsUpdate=true;
   }
   direct.call(renderer,camera,scene,g,m,o,group);
 };
 function reset(){
   query=null;measuring=false;gpu=0;timer=auto&&gl.getExtension('EXT_disjoint_timer_query_webgl2');
 }
 reset();
 return {report,reset,get cost(){return Math.max(cpu,gpu);},
   begin(){
     start=performance.now();frame++;
     if(!timer||frame%12)return;
     if(query&&gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE)){
       if(!gl.getParameter(timer.GPU_DISJOINT_EXT))gpu=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
       gl.deleteQuery(query);query=null;
     }
     if(!query&&!gl.getQuery(timer.TIME_ELAPSED_EXT,gl.CURRENT_QUERY)){
       query=gl.createQuery();if(query){gl.beginQuery(timer.TIME_ELAPSED_EXT,query);measuring=true;}
     }
   },
   end(){
     if(measuring&&!gl.isContextLost())gl.endQuery(timer.TIME_ELAPSED_EXT);
     measuring=false;cpu+=.13*(performance.now()-start-cpu);
   },
   dispose(){renderer.renderBufferDirect=direct;if(query&&!gl.isContextLost())gl.deleteQuery(query);fallback.dispose();matte.dispose();neutral.dispose();}
 };
}
