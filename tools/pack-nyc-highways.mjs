import {readFileSync,writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';

const source=process.argv[2];
if(!source)throw new Error('Pass the NYC street centerline export');
const major=/\b(EXP(?:WY|Y|RESSWAY)?|PKWY|PARKWAY|THRUWAY|FDR DRIVE|GCP|I [6789]\d{2})\b/;
const ramp=/\b(RAMP|ENTRANCE|EXIT|EN|ET|RP|SVC|SERVICE|GREENWAY|BIKE)\b/;
const records=[];
for(const {attributes:a,geometry} of JSON.parse(readFileSync(source,'utf8'))){
  const name=(a.full_stree??'').trim();
  if(Number(a.rw_type)!==2||!major.test(name)||ramp.test(name)||!['FT','TF','TW'].includes(a.trafdir))continue;
  const label=name.toLowerCase().replace(/\b\w/g,v=>v.toUpperCase()).replace(/\bExp(?:y|wy)?\b/g,'Expressway')
    .replace(/\bPkwy\b/g,'Parkway').replace(/\bFdr\b/g,'FDR');
  for(const points of geometry?.paths??[]){
    if(points.length<2)continue;
    const array=points.map(([x,z])=>[Math.round((x-986000)*30.48)/100,Math.round((208000-z)*30.48)/100]);
    if(a.trafdir==='TF')array.reverse();
    records.push([label,a.trafdir==='TW'?0:1,Math.max(6,Math.min(23,(Number(a.st_width)||34)*.3048)),array]);
  }
}
writeFileSync(new URL('../dist/assets/manhattan/highways.json.gz',import.meta.url),gzipSync(JSON.stringify(records),{level:9}));
console.log(`${records.length} named highway centerline sections`);
