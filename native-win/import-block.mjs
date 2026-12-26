// Offline adapter for triangulated NYC OBJ exports in game meters (Y up)
// and OSM GeoJSON projected into the same X,Z coordinate system.
import fs from 'node:fs';
import {gzipSync} from 'node:zlib';
const [file,osm,key]=process.argv.slice(2);
if(!/^-?\d+_-?\d+$/.test(key))throw Error('Expected OBJ GeoJSON tileX_tileZ');
const cells=new Map(),verts=[],positions=[],tags={};
const cell=v=>Math.floor(v/24);
for(const f of JSON.parse(fs.readFileSync(osm)).features){
 const g=f.geometry;
 if(!g)continue;
 for(const ring of g.type==='Polygon'?[g.coordinates[0]]:g.type==='MultiPolygon'?g.coordinates.map(p=>p[0]):g.type==='Point'?[[g.coordinates]]:[]){
   const x=ring.map(p=>p[0]),z=ring.map(p=>p[1]);
   for(let i=cell(Math.min(...x)-6);i<=cell(Math.max(...x)+6);i++)
   for(let j=cell(Math.min(...z)-6);j<=cell(Math.max(...z)+6);j++){
     const k=i+','+j;
     if(!cells.has(k))cells.set(k,[]);
     cells.get(k).push({ring,f});
   }
 }
}
function join(x,z){
 const result={};
 for(const {ring,f} of cells.get(cell(x)+','+cell(z))||[]){
   let hit=ring.length===1&&Math.hypot(x-ring[0][0],z-ring[0][1])<6;
   for(let i=0,j=ring.length-1;i<ring.length;j=i++){
     const [a,b]=ring[i],[c,d]=ring[j];
     if((b>z)!==(d>z)&&x<(c-a)*(z-b)/(d-b)+a)hit=!hit;
   }
   if(!hit)continue;
   const t=f.properties?.tags||f.properties||{};
   for(const k of ['building:levels','shop','amenity','office','landuse','name','addr:borough','addr:street'])if(t[k])result[k]=t[k];
   if(+t['building:levels']>0)result.levels=Math.min(200,Math.floor(+t['building:levels']));
   if(f.id)result.id=f.id;
 }
 return result;
}
let id;
for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){
 const [kind,...values]=line.trim().split(/\s+/);
 if(kind==='o'||kind==='g')id=values[0];
 if(kind==='v')verts.push(values.slice(0,3).map(Number));
 if(kind!=='f')continue;
 if(values.length!==3)throw Error('Triangulate OBJ first');
 const tri=values.map(v=>{const i=+v.split('/')[0];return verts[i<0?verts.length+i:i-1]});
 if(tri.some(v=>v?.length!==3||!v.every(Number.isFinite)))throw Error('Invalid vertex');
 const x=tri.reduce((n,v)=>n+v[0]/3,0),z=tri.reduce((n,v)=>n+v[2]/3,0);
 tags[positions.length]={...join(x,z),...(id?{id}:{})};
 positions.push(...tri.flat());
}
if(!positions.length)throw Error('Empty block');
fs.mkdirSync('native-win/blocks',{recursive:true});
fs.writeFileSync('native-win/blocks/'+key+'.gz',gzipSync(JSON.stringify({positions,tags})));
fs.writeFileSync('native-win/blocks/index.json',JSON.stringify(fs.readdirSync('native-win/blocks').filter(f=>f.endsWith('.gz'))));
