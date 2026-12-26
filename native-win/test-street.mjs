import fs from 'node:fs/promises';
import {loadCityData,decodeSurveyTile} from '../build/survey.mjs';
import {bytes} from './io.js';
import {entrances} from './streets.js';
globalThis.testRead=f=>fs.readFile('dist/assets/'+f);
const d=await loadCityData();
let total=0;for(const s of d.meta.spawns.slice(0,12)){
 const t=d.meta.tiles.find(t=>t.x===Math.floor(s.x/240)&&t.z===Math.floor(s.z/240));
 if(!t?.faces)continue;
 let b=await bytes('manhattan/b'+t.x+'_'+t.z+'.bin.gz'),p=decodeSurveyTile(b,t,d);
 console.log(s.name,t.faces,new Uint32Array(b,0,2),entrances(p,t,d).doors.length);
 const result=entrances(p,t,d);
 if(result.p.length!==p.length+36*result.doors.length||!result.p.every(Number.isFinite))throw Error('Invalid cut');
 total+=result.doors.length;
}

if(!total)throw Error('No entrances');
