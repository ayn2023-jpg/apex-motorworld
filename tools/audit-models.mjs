import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
const base=process.argv[2]||fileURLToPath(new URL('../dist/assets/',import.meta.url));
const totals={},parts=new Set(),props={files:0,bytes:0},all={files:0,bytes:0};
function count(row,bytes){row.files++;row.bytes+=bytes;}
for(const f of fs.readdirSync(base,{recursive:true})){
  const p=path.join(base,f),key=f.replaceAll('\\','/');
  if(f.endsWith('.glb.json')){
    const data=JSON.parse(fs.readFileSync(p));
    let sum=0;
    for(const part of data.parts){
      const file=path.join(path.dirname(p),part.name);
      if(fs.statSync(file).size!==part.size)throw Error(file);
      parts.add(file);sum+=part.size;
    }
    if(sum!==data.size)throw Error(p);
  }
  const type=/\.glb$/.test(f)?'GLB':/\.glb\.gz$/.test(f)?'gzipGLB':/\.glb\.part\d+$/.test(f)?'splitGLB':
    /^(cars|imported)\/traffic-.*\.bin.gz$/.test(key)?'trafficLOD':/^people\/seat-\d+\.bin$/.test(key)?'seat':
    /\.fleet\.gz$/.test(f)?'aircraft':/^interiors\/(props.gz|furniture.json)$/.test(key)?'collections':null;
  if(!type)continue;
  const size=fs.statSync(p).size;
  count(totals[type]??={files:0,bytes:0},size);count(all,size);
  if(/^(hudson|city|interiors|market|handheld|vegetation)\//.test(key)&&!key.includes('_Adult_'))count(props,size);
}
if(parts.size!==totals.splitGLB.files)throw Error('Split manifest mismatch');
console.log({totals,all,props});
for(const name of ['props.gz','furniture.json']){
 const data=fs.readFileSync(path.join(base,'interiors',name));
 console.log(name,Object.keys(JSON.parse(name.endsWith('.gz')?gunzipSync(data):data)).length);
}
