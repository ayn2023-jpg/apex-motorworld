import fs from 'node:fs/promises';
import {loadCityData,cityCourse,decodeSurveyTile} from '../build/survey.mjs';
import {loadJapan} from '../build/japan.mjs';
import {makeTraffic,loadTrafficModels} from '../build/traffic.mjs';
import {createVehicle} from '../dist/physics.js';
import {createPlaneFlight} from '../dist/flight.js';
import {cars,qualityLevels,japanRegions} from '../dist/data.js';
import {bytes} from './io.js';
globalThis.testRead=f=>fs.readFile('dist/assets/'+f);
const models=await loadTrafficModels();
if(!models.length)throw Error('traffic assets');
for(const region of ['nyc',...japanRegions.map(x=>x.id)]){
 const data=await (region==='nyc'?loadCityData():loadJapan(region));
 const course=cityCourse(data),p=course.spawn(),size=data.meta.tileSize;
 console.log(region,size,p.name,Math.round(p.x),Math.round(p.z),data.meta.tiles.length);
 const tile=data.meta.tiles.find(t=>t.x===Math.floor(p.x/size)&&t.z===Math.floor(p.z/size));
 if(tile?.faces){
 const points=data.readBuildings?await data.readBuildings(tile):decodeSurveyTile(await bytes('manhattan/b'+tile.x+'_'+tile.z+'.bin.gz'),tile,data);
 if(!points.length)throw Error('no buildings');
 }
 const ai=makeTraffic(null,course,qualityLevels.high,'normal',false,models);
 const v=createVehicle(cars[0],course,ai);
 const plane=createPlaneFlight(data,null,undefined,true);
 Object.assign(plane.state,{x:p.x,z:p.z,y:600});
 for(let n=0;n<120;n++){
   ai.update(1/120,v.state,n/120);
   v.update(1/120,{throttle:1,brake:0,hand:false,steer:0},0,false,true);
   plane.update(1/120,{throttle:0,brake:0,roll:0,pitch:0,rudder:0});
 }
 console.log('NPC',ai.count,'Flight',plane.state.y);
 if(!Number.isFinite(v.state.x+plane.state.y))throw Error(region);
}
