import fs from 'node:fs';
fs.mkdirSync('build',{recursive:true});
const source=fs.readFileSync('dist/landscape.js','utf8');
const cpu=source.slice(source.indexOf('import * as THREE'),source.indexOf('export function makeEnvironment'));
fs.writeFileSync('build/native-landscape.mjs',cpu.replaceAll("from './","from '../dist/")+"\nexport {landscape,makeTerrain,makeRoad,makeScenery};");
const {generate}=await import('./track.mjs');
const {cars,tracks}=await import('../dist/data.js');
const {createVehicle}=await import('../dist/physics.js');
for(const track of tracks){
 const {course,map}=generate(track);
 for(const car of cars){
   const v=createVehicle(car,course);
   for(let i=0;i<240;i++)v.update(1/120,{throttle:1,brake:0,steer:0,hand:false},0,false,true);
   if(!(v.state.v>0&&Number.isFinite(v.state.x)))throw Error(car.name);
 }
 console.log(track.name,map.children.length,cars.length);
}
