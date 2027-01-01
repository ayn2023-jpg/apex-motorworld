import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {loadCityData} from '../dist/manhattan.js';

const path=new URL('../dist/assets/manhattan/road-repairs.json.gz',import.meta.url);
const sourceFetch=globalThis.fetch;
globalThis.fetch=async url=>{
  const source=new URL(url);
  if(source.pathname.endsWith('/road-repairs.json.gz'))return new Response(null,{status:404});
  if(source.protocol!=='file:')return sourceFetch(url);
  try{return new Response(await readFile(fileURLToPath(source)));}
  catch(error){if(error.code!=='ENOENT')throw error;return new Response(null,{status:404});}
};
const data=await loadCityData(),{points,edges}=data.traffic;
const patched=new Map(),candidates=[];
const key=(x,z)=>Math.floor(x)*131072+Math.floor(z);
const road=(x,z)=>{const type=data.getCell(x,z,true);return type===2||type===7||patched.has(key(x,z));};
const hasRoadAhead=(x,z,dx,dz)=>{
  for(let distance=1;distance<=7;distance++)if(road(x+dx*distance,z+dz*distance))return true;
  return false;
};
for(const [a,b,,width] of edges){
  const [ax,az]=points[a],[bx,bz]=points[b];
  const length=Math.hypot(bx-ax,bz-az);
  if(length<.1)continue;
  const fx=(bx-ax)/length,fz=(bz-az)/length,steps=Math.ceil(length);
  for(let i=0;i<=steps;i++){
    const x=ax+fx*i*length/steps,z=az+fz*i*length/steps;
    const cell=data.getCell(x,z,true);
    // A waterfront lane may be half missing while its centreline is intact.
    if(cell!==0&&cell!==2||!data.isCoastalLand(x,z))continue;
    if(cell===2){
      const half=Math.min(6,Math.floor(width*.47));
      for(const side of [-1,1]){
        if(data.getCell(x+fz*half*side,z-fx*half*side,true)!==0)continue;
        for(let j=1;j<=half;j++){
          const u=Math.floor(x+fz*j*side)+.5,v=Math.floor(z-fx*j*side)+.5;
          const layer=data.getCell(u,v,true);
          if(layer===2)continue;
          if(layer!==0||!data.isCoastalLand(u,v))break;
          if(hasRoadAhead(x,z,fx,fz)&&hasRoadAhead(x,z,-fx,-fz))patched.set(key(u,v),[Math.floor(u),Math.floor(v)]);
        }
      }
      continue;
    }
    const extent=Math.min(6,Math.floor(width*.42));
    candidates.push([x,z,fx,fz]);
    for(let side=-extent;side<=extent;side++){
      const u=Math.floor(x+fz*side)+.5,v=Math.floor(z-fx*side)+.5;
      if(data.getCell(u,v,true)===0&&data.isCoastalLand(u,v))candidates.push([u,v,fx,fz]);
    }
  }
}
// A short repaired segment may restore support on the next map cell.
let previous=-1;
while(patched.size!==previous){
  previous=patched.size;
  for(const [x,z,fx,fz] of candidates){
    if(patched.has(key(x,z))||!hasRoadAhead(x,z,fx,fz)||!hasRoadAhead(x,z,-fx,-fz))continue;
    patched.set(key(x,z),[Math.floor(x),Math.floor(z)]);
  }
}
await writeFile(path,gzipSync(JSON.stringify([...patched.values()].sort((a,b)=>a[0]-b[0]||a[1]-b[1])),{level:9}));
console.log('Repaired '+patched.size+' surveyed road cells.');
