import * as T from './vendor/three.module.js';
import {aerialTile} from './world-sources.js';

// Nine street-scale aerial tiles share a rolling texture. Missing cells stay transparent
// so every building can immediately use its coarse roof imagery.
export function roofImagery(){
  const canvas=new OffscreenCanvas(1024,1024),ctx=canvas.getContext('2d');
  const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;map.wrapS=map.wrapT=T.RepeatWrapping;
  const center=new T.Vector2(-Infinity,-Infinity),resident=new Map();
  function update(u,v){
    const x=Math.floor(u*262144),y=Math.floor(v*262144),now=performance.now();
    center.set(x,y);
    for(const [key,t] of resident)if(Math.abs(t.x-x)>1||Math.abs(t.y-y)>1){t.control.abort();resident.delete(key);}
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const tx=x+dx,ty=y+dy,key=tx+'/'+ty,old=resident.get(key);
      if(old && (!old.retry || now<old.retry))continue;
      const control=new AbortController(),cell={x:tx,y:ty,control};resident.set(key,cell);
      const px=(tx&3)*256,py=(ty&3)*256;
      ctx.clearRect(px,py,256,256);map.needsUpdate=true;
      aerialTile(18,tx,ty,control.signal,6).then(blob=>createImageBitmap(blob)).then(image=>{
        if(!control.signal.aborted){ctx.drawImage(image,px,py,256,256);map.needsUpdate=true;}
        image.close();
      }).catch(()=>{cell.retry=performance.now()+60000;});
    }
  }
  return {map,center,update,dispose(){for(const t of resident.values())t.control.abort();resident.clear();map.dispose();}};
}
