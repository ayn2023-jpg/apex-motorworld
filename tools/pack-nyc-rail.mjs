import {readFileSync,writeFileSync} from 'node:fs';

const source=process.argv[2];
if(!source)throw new Error('Pass the NYC DOT Subway Routes query export for route 7');
const {features}=JSON.parse(readFileSync(source,'utf8'));
const path=features.flatMap(feature=>feature.geometry.paths)
  .map(path=>path.filter(([x,y])=>x>=1006450&&x<=1028650&&y>208000))
  .sort((a,b)=>b.length-a.length)[0];
if(path.length<20)throw new Error('Mapped Queens elevated segment is missing');
const metres=path.map(([x,y])=>[(x-986000)*.3048,(208000-y)*.3048].map(v=>Math.round(v*100)/100));
if(metres[0][0]>metres.at(-1)[0])metres.reverse();
writeFileSync(new URL('../dist/assets/manhattan/rail-7.json',import.meta.url),JSON.stringify(metres));
