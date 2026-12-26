// Reuse CPU-side simulation and survey decoders. Stop if upstream boundaries change.
import fs from 'node:fs';
import {cars,tracks,japanRegions} from '../dist/data.js';
const read=name=>fs.readFileSync('dist/'+name+'.js','utf8').replaceAll('\r','');
function part(src,start,end){
 const i=src.indexOf(start),j=end?src.indexOf(end,i+1):src.length;
 if(i<0||j<0)throw Error('Missing module boundary '+start);
 return src.slice(i,j);
}
function write(name,src){
 fs.writeFileSync('build/'+name+'.mjs',src.replaceAll("from './","from '../dist/"));
}
const city=read('manhattan'),jp=read('sapporo'),traffic=read('traffic');
const io="import {bytes,decode} from '../native-win/io.js';\n";
write('survey',io+`
import {triangulatedSurface,roadGridDivisions} from './nyc-road-surface.js';
import {orientRoadSpawn} from './road-navigation.js';
import {clamp,mix,manhattan} from './data.js';
import {softenGrade} from './terrain-grade.js';
import * as THREE from './vendor/three.module.js';
const mapFile=f=>'manhattan/'+f, packed=f=>bytes(mapFile(f));
const get=async f=>({json:async()=>JSON.parse(decode(await bytes(f)))});
let dataPromise;
`+part(city,'export const waterLevel','const base=')+part(city,'async function loadTerrain','function cityRoadTextures').replaceAll('new TextDecoder().decode','decode')+
'export '+part(city,'function decodeSurveyTile','async function buildingsForTile'));
write('japan',io+part(jp,'import ','async function load(')+'const load=bytes;\n'+part(jp,'const pending=').replace(/const asset=name=>.*;/,"const asset=name=>spec.id+'/'+name;").replaceAll('new TextDecoder().decode','decode'));
write('traffic',io+"import {crossingLimit} from '../native-win/sensors.js';\n"+part(traffic,'import ','const res=await fetch')+
"const bytes=await loadBytes(''+folder+'/traffic-'+name+'.bin.gz');\n"+
part(traffic,'const [vertices,indices]','const wheelGeometry')+
part(traffic,'export function makeTraffic').replace(/const renderPool=.*;/,'const renderPool=()=>{};').replace(/const renderSignals=.*;/,'const renderSignals=()=>{};').replace('function makeTraffic(scene,course,quality,setting,night=false,assets=[],audio=null) {', 'function makeTraffic(scene,course,quality,setting,night=false,assets=[],audio=null) {let walkers=[];const pedestrianLimit=(n,d,x,z,w)=>crossingLimit(walkers,n,d,x,z,w);')
.replace('if(busStop)desired=', 'desired=pedestrianLimit(npc,desired,fx,fz,roadWetness);if(busStop)desired=')
.replace('return {update,crossedRed','return {npcs,set pedestrians(value){walkers=value},update,crossedRed')+'\nconst loadBytes=bytes;');
const dest=part(read('worldStreamer'),'export const destinations','const clamp');
write('places',dest);
const {destinations}=await import('../build/places.mjs');
const lines=[...destinations.map(([name],i)=>'world|'+i+'|'+name),...japanRegions.map(c=>'japan|'+c.id+'|'+c.name),...tracks.map((c,i)=>'track|'+i+'|'+c.name)];
fs.writeFileSync('build/places.txt',lines.join('\n'));
fs.writeFileSync('build/cars.txt',cars.map(c=>[c.name,c.type,c.hp,c.mass,c.model].join('|')).join('\n'));

const vector=read('world-vector'),live=read('worldStreamer');
write('vector',"import {Mask} from '../native-win/mask.js';\n"+
 part(vector,'import ','async function vectorBlob')+
 part(vector,'export function buildVectorTile').replaceAll('new OffscreenCanvas(dimension,dimension)', 'new Mask(dimension)')
 .replace(/  const roofCanvas=[\s\S]*?  const water=materials.water.clone/, '  const building=materials.building.clone();tile.buildingMaterial=building;\n  const water=materials.water.clone'));
write('live',"import {mercator,geographic} from './world-sources.js';\n"+
 part(live,'export const worldMap','  data.marinas=').replace(/    loadNYC\(\)[\s\S]*?    meta:/,'    meta:')+'  return data;\n}');
