import {readFileSync,writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';

const source=process.argv[2];
if(!source)throw new Error('Pass the NYC street centerline export');
const splits=new Map(),streets=new Map();
const pt=([x,y])=>[(x-986000)*.3048,(208000-y)*.3048];
const clean=name=>name.toLowerCase().replace(/(?:^|[- /])\w/g,string=>string.toUpperCase());
function endpoint(x,z,side,name,length){
  const key=Math.round(x/6)+','+Math.round(z/6);
  if(!splits.has(key))splits.set(key,{x,z,blades:new Map()});
  const slot=splits.get(key),prev=slot.blades.get(name);
  if(!prev||length>prev.length)slot.blades.set(name,{side,length});
}
for(const {attributes,geometry} of JSON.parse(readFileSync(source,'utf8'))){
  const raw=(attributes.full_stree??'').trim();
  if(raw.length<3||raw.length>42||Number(attributes.rw_type)!==1||!['FT','TF','TW'].includes(attributes.trafdir)||/\b(RAMP|GREENWAY|UNNAMED)\b/.test(raw))continue;
  const name=clean(raw);
  for(const path of geometry?.paths??[]){
    if(path.length<2)continue;
    const points=path.map(pt),a=points[0],b=points[points.length-1],length=Math.hypot(b[0]-a[0],b[1]-a[1]);
    if(length<12)continue;
    const next=points[1],prev=points.at(-2),heading=Math.atan2(b[0]-a[0],b[1]-a[1]);
    endpoint(...a,Math.atan2(next[0]-a[0],next[1]-a[1]),name,length);
    endpoint(...b,Math.atan2(prev[0]-b[0],prev[1]-b[1]),name,length);
    if((streets.get(name)?.length??0)<length)streets.set(name,{length,x:(a[0]+b[0])/2,z:(a[1]+b[1])/2,side:heading});
  }
}
const names=[],ordinals=new Map(),present=new Set(),records=[];
const id=name=>{
  if(!ordinals.has(name)){ordinals.set(name,names.length);names.push(name);}
  present.add(name);return ordinals.get(name);
};
const num=yaw=>Math.round(yaw*100);
for(const {x,z,blades} of splits.values()){
  if(blades.size<2)continue;
  const distinct=[...blades].sort((a,b)=>b[1].length-a[1].length).slice(0,3);
  records.push([Math.round(x),Math.round(z),...distinct.flatMap(([name,blade])=>[id(name),num(blade.side)])]);
}
for(const [name,{x,z,side}] of streets){
  if(!present.has(name))records.push([Math.round(x),Math.round(z),id(name),num(side)]);
}
writeFileSync(new URL('../dist/assets/manhattan/street-signs.json.gz',import.meta.url),gzipSync(JSON.stringify({names,records}),{level:9}));
console.log(records.length+' sign locations for '+names.length+' named streets');
