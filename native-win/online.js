import {bytes,decode} from './io.js';
import {unzlibSync} from '../build/fflate.mjs';
import {buildVectorTile} from '../build/vector.mjs';
import {liveData,destinations} from '../build/live.mjs';
import {buildRoadGraph} from '../dist/world-road-graph.js';
import {Group,MeshStandardMaterial,ShaderMaterial} from '../dist/vendor/three.module.js';
import Pbf from '../dist/vendor/pbf.js';
import {VectorTile} from '../dist/vendor/vector-tile.js';

function terrarium(buffer,size){
 const b=new Uint8Array(buffer),view=new DataView(buffer);
 const n=view.getUint32(16),channels=b[25]===6?4:3;
 if(n!==256||view.getUint32(20)!==n||b[24]!==8||![2,6].includes(b[25]))throw Error('Unsupported elevation');
 let len=0;const packed=new Uint8Array(b.length);
 for(let i=8;i+12<=b.length;){
   const count=view.getUint32(i);
   if(view.getUint32(i+4)===0x49444154){packed.set(b.subarray(i+8,i+8+count),len);len+=count}
   i+=count+12;
 }
 const raw=unzlibSync(packed.subarray(0,len)),h=new Float32Array(n*n),stride=n*channels+1;
 for(let y=0;y<n;y++){
   const type=raw[y*stride];
   for(let x=0;x<n*channels;x++){
     const i=y*stride+1+x,a=x>=channels?raw[i-channels]:0,c=y?raw[i-stride]:0,d=y&&x>=channels?raw[i-stride-channels]:0;
     const p=a+c-d,da=Math.abs(p-a),dc=Math.abs(p-c),dd=Math.abs(p-d);
     raw[i]+=type===1?a:type===2?c:type===3?(a+c)>>1:type===4?(da<=dc&&da<=dd?a:dc<=dd?c:d):0;
     if(x%channels===2)h[y*n+(x-2)/channels]=Math.max(0,raw[i-2]*256+raw[i-1]+raw[i]/256-32768);
   }
 }
 return (x,z)=>{
   const u=Math.max(0,Math.min(254.999,x*255/size)),v=Math.max(0,Math.min(254.999,z*255/size));
   const i=Math.floor(u)+n*Math.floor(v),fx=u%1,fz=v%1;
   return (h[i]*(1-fx)+h[i+1]*fx)*(1-fz)+(h[i+n]*(1-fx)+h[i+n+1]*fx)*fz;
 };
}
const palette={building:0xaaa298,road:0x3b4048,walk:0xb7babc,roofVent:0x756d64,bridge:0x785341,white:0xffffff,yellow:0xffbb26,trim:0x777778};
export async function online(id){
 const d=liveData(destinations[id]);
 const url=JSON.parse(decode(await bytes('https://tiles.openfreemap.org/planet'))).tiles[0];
 if(!url.startsWith('https://tiles.openfreemap.org/'))throw Error('Unexpected vector source');
 const size=d.span/16384;
 d.meta.tileSize=size;
 d.tileAt=(x,z)=>{const {u,v}=d.uv(x,z);return [Math.floor(u*16384),Math.floor(v*16384)]};
 d.load=async(x,y)=>{
   const [raw,height]=await Promise.all([bytes(url.replace('{z}',14).replace('{x}',x).replace('{y}',y)),
     bytes('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/14/'+x+'/'+y+'.png').then(b=>terrarium(b,size)).catch(()=>()=>0)]);
   const origin=d.local(x/16384,y/16384);
   const tile={x,y,z:y,ox:origin.x,oz:origin.z,size,group:new Group(),height};
   const mats={water:new ShaderMaterial(),common:{}};
   for(const [key,color] of Object.entries(palette))mats[key]=new MeshStandardMaterial({color});
   tile.features=buildVectorTile(tile,new VectorTile(new Pbf(new Uint8Array(raw))).layers,mats);
   tile.waterMaterial.color={r:.03,g:.24,b:.32};
   d.chunks.set(x+'/'+y,tile);
   return tile;
 };
 d.refresh=()=>{d.traffic=buildRoadGraph(d.chunks.values());d.version++};
 const p=d.startPoint;
 await d.load(...d.tileAt(p.x,p.z));d.refresh();
 let best=Infinity,spawn;
 for(const [a,b] of d.traffic.edges){
   const [x,z]=d.traffic.points[a],[u,v]=d.traffic.points[b];
   const dist=Math.hypot((x+u)/2-p.x,(z+v)/2-p.z);
   if(dist<best){best=dist;spawn={x:(x+u)/2,z:(z+v)/2,heading:Math.atan2(u-x,v-z)}}
 }
 if(!spawn)throw Error('No road at this location');
 Object.assign(p,spawn);return d;
}
