import { softenGrade } from './terrain-grade.js?v=27';
import * as THREE from './vendor/three.module.js';
import {clamp,mix,japanRegions} from './data.js';

async function load(url,signal){
  const response=await fetch(url,{signal});
  if(!response.ok)throw new Error(`Map asset returned ${response.status}`);
  const bytes=await response.arrayBuffer(),stamp=new Uint8Array(bytes,0,2);
  if(stamp[0]!==31||stamp[1]!==139)return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
const pending=new Map();
export function loadJapan(id){
  const spec=japanRegions.find(region=>region.id===id)??japanRegions[0];
  if(!pending.has(spec.id)){
    const request=build(spec).catch(error=>{pending.delete(spec.id);throw error;});
    pending.set(spec.id,request);
    if(pending.size>2)pending.delete(pending.keys().next().value);
  }
  return pending.get(spec.id);
}
async function build(spec){
  const asset=name=>new URL(`./assets/${spec.id}/${name}?japan=3`,import.meta.url).href;
  const [raw,mask,distant]=await Promise.all([load(asset('map.json.gz')),load(asset('surface.bin.gz')),load(asset('skyline.bin.gz'))]);
  const meta=JSON.parse(new TextDecoder().decode(raw)),cells=new Uint8Array(mask);
  const {minX,minZ,width,depth,heightStep,hs,resolution,heights}=meta,cols=width/resolution;
  const coast=spec.id==='sapporo',sea=.42;
  if(cells.length!==cols*depth/resolution||heights.length!==hs*hs)throw new Error(`${spec.name} map data is incomplete`);
  const grades=softenGrade(heights,hs,hs,heightStep);
  const outside=(x,z)=>Math.hypot(x-clamp(x,minX,minX+width),z-clamp(z,minZ,minZ+depth));
  function surveyedCell(x,z){
    const col=Math.floor((x-minX)/resolution),row=Math.floor((z-minZ)/resolution);
    return col>=0&&row>=0&&col<cols&&row<depth/resolution?cells[row*cols+col]:0;
  }
  function elevation(x,z){
    const u=clamp((x-minX)/heightStep,0,hs-1.001),v=clamp((z-minZ)/heightStep,0,hs-1.001);
    const col=Math.floor(u),row=Math.floor(v),i=row*hs+col;
    return mix(mix(grades[i],grades[i+1],u-col),mix(grades[i+hs],grades[i+hs+1],u-col),v-row);
  }
  function coastDistance(x,z){
    const edge=elevation(x,z),variation=Math.sin(x*.004)*Math.cos(z*.003)*56+Math.sin((x-z)*.011)*26;
    return clamp(490+Math.max(0,edge-18)*3.2+variation,380,935);
  }
  function getCell(x,z){
    const d=outside(x,z);
    if(d<=0)return surveyedCell(clamp(x,minX,minX+width-.001),clamp(z,minZ,minZ+depth-.001));
    if(!coast)return 0;
    const shore=coastDistance(x,z);
    return d>shore?0:d>shore-82?6:4;
  }
  function getHeight(x,z){
    const h=elevation(x,z),d=outside(x,z);
    if(!coast||!d)return h;
    const shore=coastDistance(x,z);
    if(d>=shore)return sea-.23-Math.min(7,(d-shore)*.066);
    const t=clamp(d/Math.max(5,shore-82),0,1);
    return mix(h,sea+3.4,t*t*(3-2*t))-clamp((d-shore+82)/82,0,1)*3.3;
  }
  if(coast){
    const size=meta.tileSize,startX=Math.floor(minX/size),startZ=Math.floor(minZ/size);
    const endX=Math.ceil((minX+width)/size),endZ=Math.ceil((minZ+depth)/size);
    const registered=new Set(meta.tiles.map(tile=>`${tile.x},${tile.z}`));
    for(let z=startZ-3;z<endZ+3;z++)for(let x=startX-3;x<endX+3;x++){
      if(x>=startX&&x<endX&&z>=startZ&&z<endZ||registered.has(`${x},${z}`))continue;
      if(outside((x+.5)*size,(z+.5)*size)>1100)continue;
      meta.tiles.push({x,z,faces:0,markings:[],coastal:true});
    }
  }
  async function readBuildings(tile,signal){
    const bytes=await load(asset(`b${tile.x}_${tile.z}.json.gz`),signal);
    const data=JSON.parse(new TextDecoder().decode(bytes));
    const footprints=Array.isArray(data)?data:data.buildings,positions=[];
    const emit=(a,ay,b,by,c,cy)=>positions.push(a.x,ay,a.y,b.x,by,b.y,c.x,cy,c.y);
    const append=(buffer,xyz,offset,sourceBase)=>{
      for(let k=0;k<xyz.length;k+=3){
        const [x,y,z]=[xyz[k],xyz[k+1],xyz[k+2]];
        const base=y-sourceBase<.45;
        buffer.push(x,base?Math.min(y+offset,getHeight(x,z)-.18):y+offset,z);
      }
    };
    for(const [height,footprint,base,detail] of footprints){
      const outline=footprint.map(([x,z])=>new THREE.Vector2(x,z));
      const grade=outline.map(p=>getHeight(p.x,p.y)-.24);
      const offset=grade.reduce((a,b)=>a+b,0)/grade.length-(base??0);
      if(detail?.length){append(positions,detail,offset,base);continue;}
      if(!THREE.ShapeUtils.isClockWise(outline)){outline.reverse();grade.reverse();}
      const top=Math.max(...grade)+height;
      for(const [a,b,c] of THREE.ShapeUtils.triangulateShape(outline,[]))emit(outline[c],top,outline[b],top,outline[a],top);
      for(let i=0;i<outline.length;i++){
        const j=(i+1)%outline.length,a=outline[i],b=outline[j];
        emit(a,grade[i],b,grade[j],b,top);
        emit(a,grade[i],b,top,a,top);
      }
    }
    return new Float32Array(positions);
  }
  const skyline=new Float32Array(distant),roofIndex=new Map();
  for(let i=0;i<skyline.length;i+=5)roofIndex.set(`${Math.floor(skyline[i]/27)},${Math.floor(skyline[i+1]/27)}`,skyline[i+2]);
  function obstacleHeight(x,z){return roofIndex.get(`${Math.floor(x/27)},${Math.floor(z/27)}`)??9;}
  return {meta,spec,leftHandTraffic:true,edgeCoast:coast,image:asset('map.png'),overview:asset('overview.png'),skyline,getCell,getHeight,
    waterDepth:(x,z)=>getCell(x,z)===10?1.1:coast&&outside(x,z)>0&&getCell(x,z)===0?clamp(sea-getHeight(x,z),.16,7.2):0,
    getWaterLevel:(x,z)=>coast&&outside(x,z)>0?sea:getHeight(x,z)+.025,isCoastalLand:(x,z)=>getCell(x,z)!==0,
    isBeach:(x,z,type=getCell(x,z))=>type===6,obstacleHeight,readBuildings,traffic:meta.traffic};
}
