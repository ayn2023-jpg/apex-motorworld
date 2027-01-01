import {registerShell} from './frontage-plan.js';
import {streamStock,resetStock} from './hudson-props.js';
import {fenestration,frontage,opening,interiorBounds} from './city-front.js';
import {treeStand,streetDetails} from './city-models.js';
import {surveyBuildings,extrudeParcels} from './survey-buildings.js';
import {carveDoorways,releaseDoorways} from './rooms-nyc.js';
import {cycleLight} from './winter.js';
import {stitchJunctions,orientRoadSpawn} from './road-navigation.js?v=30';
import {ocean,seaCode,captureSea,waveCode} from './ocean.js';
import {dusk,lampPool} from './dusk.js';
import * as THREE from './vendor/three.module.js';
import { clamp, manhattan, mix, random, viewDistances } from './data.js?v=16';
import { makeSky } from './atmosphere.js?v=27';
import { softenGrade } from './terrain-grade.js?v=27';
import { makeEnvironment } from './landscape.js?v=15';
import { addHighwayFurniture } from './highways.js?v=23';
import { addStreetSigns } from './street-signs.js';
import { storefronts } from './storefronts.js';
import { addElevatedRail } from './rail.js';
import { makeMarinas } from './boats.js?v=38';
import { mergeGeometries } from './vendor/utils/BufferGeometryUtils.js';
import { cityServices, makeBridgeProps } from './urban.js?v=16';
import { makeDebris } from './debris.js';
import { makeAirports } from './airports.js?v=25';
import { loadAerialTexture, makeAerialTerrain } from './aerial.js?v=31';
import {paintOnSurface, roadGridDivisions, triangulatedSurface} from './nyc-road-surface.js?v=29';

export const waterLevel=.42;
const airportRoadStarts={
  'JFK Airport':{x:17246.785,z:10248.67,heading:-1.564243954},
  'LaGuardia Airport':{x:10373.96,z:-3751.295,heading:1.220504806},
};

const base=new URL('./assets/manhattan/',import.meta.url);
const mapFile=file=>new URL(file+'?world=9',base).href;
let dataPromise;

async function get(url,signal) {
  const res=await fetch(url,{signal});
  if(!res.ok) throw new Error(`Manhattan asset returned ${res.status}`);
  return res;
}
async function packed(filename,signal) {
  const response=await get(mapFile(filename),signal);
  const array=await response.arrayBuffer();
  const stamp=new Uint8Array(array,0,2);
  if(stamp[0]!==31||stamp[1]!==139) return array;
  return new Response(new Blob([array]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function loadTerrain(meta) {
  if(!meta.terrainParts)return [meta,await packed('terrain.bin.gz')];
  const chunks=[];
  let total=0;
  for(const [name,length] of meta.terrainParts){chunks.push({name,length,offset:total});total+=length;}
  const bytes=new Uint8Array(total);
  let next=0;
  await Promise.all(Array.from({length:5},async()=>{
    while(next<chunks.length){
      const {name,length,offset}=chunks[next++];
      const part=await packed(name);
      if(part.byteLength!==length)throw new Error('The elevation or road tiles are incomplete');
      bytes.set(new Uint8Array(part),offset);
    }
  }));
  return [meta,bytes.buffer];
}

async function loadDetail(meta) {
  if(!meta.compactDetail)return JSON.parse(new TextDecoder().decode(await packed('street-detail.json.gz')));
  const bytes=await packed('city-detail.bin.gz');
  const count=new Uint32Array(bytes,0,1)[0],length=count*5;
  const skyline=new Float32Array(bytes,4,length);
  return {skyline,strokes:new Int16Array(bytes,4+length*4)};
}

export function loadCityData() {
  if(dataPromise)return dataPromise;
  const metaRequest=packed('world.json.gz').then(bytes=>JSON.parse(new TextDecoder().decode(bytes)));
  dataPromise=Promise.all([
    metaRequest.then(loadTerrain),
    packed('traffic.json.gz').then(bytes=>JSON.parse(new TextDecoder().decode(bytes))).catch(()=>null),
    metaRequest.then(loadDetail).catch(()=>null),
    packed('shore-depth.bin.gz').catch(()=>null),
    packed('highways.json.gz').then(bytes=>JSON.parse(new TextDecoder().decode(bytes))).catch(()=>[]),
    get(mapFile('rail-7.json')).then(response=>response.json()).catch(()=>null),
    packed('street-signs.json.gz').then(bytes=>JSON.parse(new TextDecoder().decode(bytes))).catch(()=>null),
    packed('road-repairs.json.gz').then(bytes=>JSON.parse(new TextDecoder().decode(bytes))).catch(()=>[]),
  ]).then(([[meta,bytes],traffic,detail,shoreBytes,highways,rail,streetSigns,repairedCells])=>{
    for(const start of meta.spawns)if(airportRoadStarts[start.name])Object.assign(start,airportRoadStarts[start.name]);
    const {gridWidth,gridDepth,width,depth,minX,minZ,heightStep}=meta;
    const heightSize=gridWidth*gridDepth;
    const cells=width*depth;
    const area=meta.tileSize**2;
    const compact=meta.maskPacking===5;
    const stride=compact?area*5/8:area;
    const expected=meta.sparse?meta.tiles.length*stride:cells*2;
    if(bytes.byteLength!==heightSize*2+expected||meta.districtTriangles.some(n=>n<=0)||
        (meta.sparse&&meta.districtTriangles.length!==meta.districtCodes.length)) {
      throw new Error('The New York City terrain data is incomplete');
    }
    const heights=new Uint16Array(bytes,0,heightSize);
    if(meta.relativeElevation)for(let start=0;start<heightSize;start+=gridWidth){
      for(let i=start+1;i<start+gridWidth;i++)heights[i]+=heights[i-1];
    }
    const grades=softenGrade(heights,gridWidth,gridDepth,heightStep,100);
    const grid=new Uint8Array(bytes,heightSize*2,expected);
    const slots=new Map(meta.tiles.map(t=>[t.x*131072+t.z,t.slot]));
    const patched=new Set(repairedCells.map(([x,z])=>x*131072+z));
    function rawCell(x,z,render=false) {
      const i=Math.floor(x-minX),j=Math.floor(z-minZ);
      if(i<0||j<0||i>=width||j>=depth)return 0;
      if(!meta.sparse)return grid[(render?0:cells)+j*width+i];
      const tileSize=meta.tileSize,tx=Math.floor(x/tileSize),tz=Math.floor(z/tileSize);
      const slot=slots.get(tx*131072+tz);
      if(slot===undefined)return 0;
      const index=Math.floor(z-tz*tileSize)*tileSize+Math.floor(x-tx*tileSize),offset=slot*stride;
      if(compact){
        if(!render&&(grid[offset+(area>>1)+(index>>3)]&(1<<(index&7))))return 5;
        return (grid[offset+(index>>1)]>>>((index&1)<<2))&15;
      }
      const n=grid[offset+index];
      return !render&&(n&128)?5:n&15;
    }
    function getCell(x,z,render=false) {
      const value=rawCell(x,z,render);
      if(!render&&value===5){
        const street=rawCell(x,z,true);
        if(street===2||street===7)return street;
      }
      if(value!==0)return value;
      const i=Math.floor(x),j=Math.floor(z);
      if(patched.has(i*131072+j))return 2;
      const a=rawCell(i-1,j,true),b=rawCell(i+1,j,true);
      if(!a||!b||a===10||b===10)return 0;
      const c=rawCell(i,j-1,true),d=rawCell(i,j+1,true);
      if(!c||!d||c===10||d===10||shoreDistance(i+.5,j+.5)>.38)return 0;
      if(a===b&&a===c&&a===d)return a;
      if([a,b,c,d].filter(type=>type===2||type===7).length>=3)return 2;
      if(a===4||b===4||c===4||d===4)return 4;
      return 3;
    }
    // Sequential decode of a surveyed tile for terrain + building infill.
    // Resolve patched holes and the shared border through getCell as usual.
    // Bit 7 is the at-grade footprint, lower bits are the visible surface.
    function readDistrict(tile){
      if(!compact||!meta.sparse||tile.slot===undefined)return null;
      const result=new Uint8Array(area),offset=tile.slot*stride,mask=offset+(area>>1);
      for(let i=0;i<area;i++){
        const kind=(grid[offset+(i>>1)]>>>((i&1)<<2))&15;
        const blocked=kind!==2&&kind!==7&&(kind===5||(grid[mask+(i>>3)]&(1<<(i&7))));
        result[i]=kind|(blocked?128:0);
      }
      return result;
    }
    function terrainNode(x,z) {
      const px=clamp((x-minX)/heightStep,0,gridWidth-1.01);
      const pz=clamp((z-minZ)/heightStep,0,gridDepth-1.01);
      const i=Math.floor(px),j=Math.floor(pz),k=j*gridWidth+i;
      const smooth=t=>mix(t,t*t*(3-2*t),.22);
      const u=smooth(px-i),v=smooth(pz-j);
      const height=mix(mix(grades[k],grades[k+1],u),mix(grades[k+gridWidth],grades[k+gridWidth+1],u),v)*.01-6;
      if(height>waterLevel+1.1)return height;
      const type=getCell(x,z,true),distance=shoreDistance(x,z);
      const road=type===2||type===3||type>=7;
      if(road)return Math.max(height,waterLevel+.74);
      if(type)return Math.max(height,waterLevel+.31);
      // Grade a short shoulder into the beach without spanning narrow channels.
      if(distance<15){
        const roadside=distance<6&&[[5,0],[-5,0],[0,5],[0,-5]].some(([dx,dz])=>getCell(x+dx,z+dz,true)===2);
        return Math.max(height,waterLevel+(roadside?.55:.33)-distance*.078);
      }
      return height;
    }
    const getHeight=triangulatedSurface(terrainNode,meta.tileSize/roadGridDivisions);
    const shore=shoreBytes?new Uint8Array(shoreBytes):null;
    const sw=Math.floor(width/5),sd=Math.floor(depth/5);
    function shoreDistance(x,z) {
      if(!shore||shore.length!==sw*sd)return Infinity;
      const u=(x-minX)/5-.5,v=(z-minZ)/5-.5;
      if(u<0||v<0||u>=sw-1||v>=sd-1)return Infinity;
      const i=Math.floor(u),j=Math.floor(v),s=j*sw+i;
      return mix(mix(shore[s],shore[s+1],u-i),mix(shore[s+sw],shore[s+sw+1],u-i),v-j)*.25;
    }
    const isCoastalLand=(x,z)=>shoreDistance(x,z)<4.5;
    const isBeach=(x,z,type=getCell(x,z,true))=>{
      if(type===6)return true;
      if((type!==0&&type!==1&&type!==4)||!isCoastalLand(x,z)||getHeight(x,z)>waterLevel+3.6)return false;
      return shoreDistance(x+13,z)>4||shoreDistance(x-13,z)>4||
        shoreDistance(x,z+13)>4||shoreDistance(x,z-13)>4;
    };
    function waterDepth(x,z) {
      if(getCell(x,z)!==0)return 0;
      const distance=shoreDistance(x,z);
      if(!Number.isFinite(distance))return x<minX||z<minZ||x>=minX+width||z>=minZ+depth?8.5:0;
      if(distance<9&&getHeight(x,z)>waterLevel+.025)return 0;
      return clamp(.025+(distance-4)*.14,.025,8.5);
    }
    function boatDepth(x,z){
      const depth=waterDepth(x,z);
      if(depth||getCell(x,z,true)!==7||getHeight(x,z)<waterLevel+4.5)return depth;
      for(const [dx,dz] of [[17,0],[0,17],[13,13],[13,-13]]){
        const a=waterDepth(x+dx,z+dz),b=waterDepth(x-dx,z-dz);
        if(a>1.2&&b>1.2)return Math.min(a,b);
      }
      return 0;
    }
    // Loaded geometry refines physics only while the corresponding tile is visible.
    const buildingMasks=new Map();
    function buildingCell(x,z,k){
      if(k===2||k===7||k===8||k===9)return false;
      const size=meta.tileSize,tx=Math.floor(x/size),tz=Math.floor(z/size);
      const mask=buildingMasks.get(tx*131072+tz);
      return k===5&&(!mask||!!mask[Math.floor(z-tz*size)*size+Math.floor(x-tx*size)]);
    }
    let roofs;
    function obstacleHeight(x,z){
      if(!roofs){
        roofs=new Map();
        const skyline=detail?.skyline;
        if(skyline&&ArrayBuffer.isView(skyline))for(let i=0;i<skyline.length;i+=5){
          const a=Math.floor((skyline[i]-minX)/26),b=Math.floor((skyline[i+2]-minZ)/26);
          roofs.set(a*8192+b,skyline[i+1]+skyline[i+3]);
        }
      }
      return Math.max(10,(roofs.get(Math.floor((x-minX)/26)*8192+Math.floor((z-minZ)/26))??(getHeight(x,z)+13))-getHeight(x,z));
    }
    stitchJunctions(traffic,getCell);
    return {meta,getCell,readDistrict,buildingMasks,buildingCell,getHeight,waterDepth,boatDepth,obstacleHeight,isCoastalLand,isBeach,image:mapFile('map.webp'),
      aerial:mapFile('aerial.webp'),shore:meta.sparse?mapFile('shore.png'):null,traffic,detail,highways,rail,streetSigns};
  }).catch(error=>{dataPromise=null;throw error;});
  return dataPromise;
}

export function cityCourse(data,preferredSpawn=5) {
  const openWorld=true;
  const {meta,getCell,getHeight}=data;
  const getWetDepth=data.waterDepth??(()=>0);
  const labels=['water','plaza','road','sidewalk','park','building','sand','road','road','road'];
  const destinations=[...meta.spawns,...(meta.landmarks??[])];
  const spawnAt=destinations.find(s=>s.id===Number(preferredSpawn))||meta.spawns[4]||meta.spawns[0];
  let spawnPoint=orientRoadSpawn(data,spawnAt);
  const props=new Map();
  const propKey=(x,z)=>x*131072+z;
  function spawn(position) {
    if(position?.id) spawnPoint=orientRoadSpawn(data,destinations.find(s=>s.id===position.id)||spawnAt);
    if(position?.x!==undefined&&!blocked(position.x,position.z,position.heading||0)) spawnPoint=orientRoadSpawn(data,{...position});
    return spawnPoint;
  }
  const destination=id=>destinations.find(point=>point.id===id);
  function locate(x,z,previous,heading) {
    const pavement=data.roadSurface?.(x,z,previous??getHeight(x,z),heading);
    if(pavement)return {x,z,...pavement,waterDepth:0,heading:0,slope:0,bank:0,offset:0,s:0};
    const waterDepth=getWetDepth(x,z);
    if(waterDepth>0)return {x,z,y:data.getWaterLevel?.(x,z)??waterLevel,waterDepth,slopeX:0,slopeZ:0,heading:0,slope:0,bank:0,offset:0,s:0,surface:'water'};
    return {x,z,y:getHeight(x,z),slopeX:(getHeight(x+2,z)-getHeight(x-2,z))*.25,slopeZ:(getHeight(x,z+2)-getHeight(x,z-2))*.25,
      heading:0,slope:0,bank:0,offset:0,s:0,surface:labels[getCell(x,z)]};
  }
  function solid(x,z,altitude,heading) {
    if(data.surfaceOnly)return false;
    const k=getCell(x,z);
    const stream=data.live&&!data.usesSurvey?.(x,z);
    if(stream){
      const pavement=data.roadSurface(x,z,altitude,heading);
      // Imported airfield pixels and roof footprints can overlap a public road.
      // A mapped driving surface takes priority over those two-dimensional masks.
      if(!pavement&&data.buildingCell(x,z,k))return true;
      if(altitude===undefined)altitude=pavement?.y??getHeight(x,z);
    }else if((data.buildingCell?data.buildingCell(x,z,k):k===5)||((k===8||k===9)&&getCell(x,z,true)===5))return true;
    const tx=Math.floor(x/16),tz=Math.floor(z/16);
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const near=props.get(propKey(tx+i,tz+j));
      if(!near)continue;
      for(const s of near){
        const dx=x-s.x,dz=z-s.z;
        if(s.liveDeck&&!stream)continue;
        if(s.surveyDeck&&stream)continue;
        if(s.y!==undefined){
          const deck=s.y+(s.grade??0)*(dx*s.fx+dz*s.fz);
          const height=altitude??getHeight(x,z);
          if(height>deck+1.18||height+(s.liveDeck?1.45:1.1)<deck)continue;
        }else if(stream&&altitude>getHeight(x,z)+2.8)continue;
        if(Math.abs(dx*s.fz-dz*s.fx)<s.width*.5&&Math.abs(dx*s.fx+dz*s.fz)<s.depth*.5)return s;
      }
    }
    return false;
  }
  function contactPoint(x,z,yaw,car,from) {
    const length=car?.collisionLength??(car?.wheelbase??2.65)*1.39;
    const width=car?.collisionWidth??1.82;
    const fX=Math.sin(yaw),fZ=Math.cos(yaw),m=.43;
    const hit=[];
    // Exact circle vs oriented footprint. A slim pole can fall between all nine probes.
    const tx=Math.floor(x/16),tz=Math.floor(z/16),alt=from?.y??car?.roadY;
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
      const bucket=props.get(propKey(tx+i,tz+j));if(!bucket)continue;
      for(const p of bucket){
        if(!p.radius||alt!=null&&p.y!=null&&Math.abs(alt-p.y)>1.45)continue;
        const dx=p.x-x,dz=p.z-z;
        const forward=clamp(dx*fX+dz*fZ,-length*.5,length*.5),side=clamp(dx*fZ-dz*fX,-width*.5,width*.5);
        const xx=x+forward*fX+side*fZ,zz=z+forward*fZ-side*fX;
        if((xx-p.x)**2+(zz-p.z)**2<p.radius**2)return {x:xx,z:zz,breakable:p.breakable};
      }
    }
    for(const a of [length*.46,0,-length*.46])for(const b of [-width*m,0,width*m]){
      const xx=x+fX*a+fZ*b,zz=z+fZ*a-fX*b;
      const obstacle=solid(xx,zz,from?.y??car?.roadY,yaw);
      if(obstacle) {
        const priority=from?((xx-x)*(x-from.x)+(zz-z)*(z-from.z)):0;
        hit.push({x:xx,z:zz,priority,breakable:obstacle.breakable});
      }
    }
    if(!hit.length)return null;
    return hit.sort((a,b)=>b.priority-a.priority)[0];
  }
  function blocked(x,z,yaw,car) {
    return !!contactPoint(x,z,yaw,car);
  }
  function contact(x,z,yaw,car,from) {
    const point=contactPoint(x,z,yaw,car,from);
    if(!point)return null;
    const dx=from.x-x,dz=from.z-z;
    const movement=Math.hypot(dx,dz)||1;
    let nx=0,nz=0;
    for(const radius of [.5,1.09,1.67]){
      for(let i=0;i<12;i++){
        const a=i*Math.PI/6,ux=Math.sin(a),uz=Math.cos(a);
        if(!solid(point.x+ux*radius,point.z+uz*radius,from.y,yaw)){
          const weight=(.66+.34*Math.max(0,(ux*dx+uz*dz)/movement))/radius;
          nx+=ux*weight;nz+=uz*weight;
        }
      }
      if(Math.hypot(nx,nz)>.15)break;
    }
    if(Math.hypot(nx,nz)<.01) {nx=dx;nz=dz;}
    const normal=Math.hypot(nx,nz)||1;
    return {x:point.x,z:point.z,nx:nx/normal,nz:nz/normal,breakable:point.breakable};
  }
  function district(x,z) {
    let name=spawnAt.name,distance=Infinity;
    for(const p of destinations) {
      const d=(x-p.x)**2+(z-p.z)**2;
      if(d<distance) {distance=d;name=p.name;}
    }
    return name;
  }
  return {solidAt:solid,spec:data.spec??manhattan,openWorld,spawn,destination,locate,blocked,contact,district,data,brokenProps:new Set(),
    addSolid(s){
      const key=propKey(Math.floor(s.x/16),Math.floor(s.z/16));
      if(!props.has(key))props.set(key,new Set());
      const bucket=props.get(key),shape={...s,fx:Math.sin(s.yaw),fz:Math.cos(s.yaw)};
      bucket.add(shape);
      return ()=>{bucket.delete(shape);if(!bucket.size)props.delete(key);};
    }};
}

function cityRoadTextures(renderer, japan) {
  const loader=new THREE.TextureLoader();
  // The same full-resolution material set ships for the live world. Keep
  // the original NYC maps as an offline fallback for partial upgrades.
  const local=name=>{
    const original=new URL('./assets/nyc-pbr/'+name+'.jpg',import.meta.url).href;
    if(name.startsWith('facade-'))return loader.load(original);
    const map=loader.load(new URL('./assets/gt-materials/'+name+'.jpg',import.meta.url).href,
      undefined,undefined,()=>new THREE.ImageLoader().load(original,image=>{
        map.image=image;map.needsUpdate=true;
      }));
    return map;
  };
  const options={
    grain:japan?loader.load('assets/asphalt-color.webp'):local('asphalt-color'),
    asphaltNormal:japan?loader.load('assets/asphalt-normal.webp'):local('asphalt-normal'),
    sidewalk:japan?loader.load('assets/city-concrete.webp'):local('sidewalk-color'),
    grass:loader.load('assets/grass-color.webp'),
    sand:loader.load('assets/sand-color.webp'),
    masonry:japan?loader.load('assets/masonry.webp'):local('brick-color'),
    curtainWall:japan?loader.load('assets/facade-glass.webp'):local('facade-color'),
  };
  if(!japan)Object.assign(options,{facadeAtlas:loader.load(new URL('./assets/surfaces/facades.webp',import.meta.url).href),asphaltRoughness:local('asphalt-roughness'),
    masonryNormal:local('brick-normal'),masonryRoughness:local('brick-roughness'),
    curtainRoughness:local('facade-roughness')});
  for(const [name,t] of Object.entries(options)) {
    t.wrapS=t.wrapT=THREE.RepeatWrapping;
    if(!/(?:Normal|Roughness)$/.test(name))t.colorSpace=THREE.SRGBColorSpace;
    t.anisotropy=Math.min(japan?12:4,renderer.capabilities.getMaxAnisotropy());
  }
  return options;
}

const terrainVertex=`
  varying vec3 vStreet;
  varying vec2 vMapMask;
`;
const terrainFragment=`
  varying vec3 vStreet;
  varying vec2 vMapMask;
  uniform sampler2D zone;
  uniform sampler2D asphalt;
  uniform sampler2D walk;
  uniform sampler2D sod;
  uniform sampler2D sand;
  uniform float wetness;
`;
function groundGeometry(tile,data,quality,textures,weather,aerial,flightView,district) {
  const size=data.meta.tileSize;
  const detail=size+2;
  const originX=tile.x*size,originZ=tile.z*size;
  const channels=new Uint8Array(detail*detail*4);
  const fields=(data.meta.airports??[]).flatMap(field=>field.runways).filter(({a,b})=>
    Math.max(a[0],b[0])+300>=originX&&Math.min(a[0],b[0])-300<=originX+size&&
    Math.max(a[1],b[1])+300>=originZ&&Math.min(a[1],b[1])-300<=originZ+size);
  for(let z=0,i=0;z<detail;z++) for(let x=0;x<detail;x++,i+=4) {
    const raw=district&&x&&x<=size&&z&&z<=size?district[(z-1)*size+x-1]&15:0;
    const type=raw||data.getCell(originX+x-1,originZ+z-1,true);
    channels[i]=type===2||type>=7&&type<=9?255:0;
    const grass=type===4||type===1&&fields.some(({a,b,width})=>{
      const px=originX+x-1-a[0],pz=originZ+z-1-a[1],dx=b[0]-a[0],dz=b[1]-a[1];
      const t=clamp((px*dx+pz*dz)/(dx*dx+dz*dz),0,1);
      return Math.hypot(px-dx*t,pz-dz*t)<width*.5+155;
    });
    channels[i+1]=data.isBeach(originX+x-1,originZ+z-1,type)?103:grass?255:0;
    channels[i+2]=type===3?255:0;
    channels[i+3]=type===10?130:type!==0||channels[i+1]===103?255:0;
  }
  const mask=new THREE.DataTexture(channels,detail,detail,THREE.RGBAFormat);
  mask.needsUpdate=true;mask.generateMipmaps=true;mask.magFilter=THREE.LinearFilter;mask.minFilter=THREE.LinearMipmapLinearFilter;
  const mat=new THREE.MeshPhysicalMaterial({
    color:0xffffff,roughness:.89,clearcoat:.055,clearcoatRoughness:.49,envMapIntensity:.42,
    normalMap:textures.asphaltNormal,normalScale:new THREE.Vector2(.34,.34),
  });
  mat.userData.terrainMask=mask;
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{zone:{value:mask},asphalt:{value:textures.grain},walk:{value:textures.sidewalk},sod:{value:textures.grass},sand:{value:textures.sand},wetness:weather.wet,snowCover:weather.snow,
      zoneFrame:{value:new THREE.Vector3(originX,originZ,detail)},flightView,waterClock:weather.clock,
      aerialAtlas:{value:aerial??textures.grain},
      aerialDark:weather.night,
      aerialBounds:{value:new THREE.Vector4(data.meta.minX,data.meta.minZ,data.meta.width,data.meta.depth)}});
    if(textures.asphaltRoughness)shader.uniforms.asphaltRoughness={value:textures.asphaltRoughness};
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\n'+terrainVertex+'\nuniform vec3 zoneFrame;')
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        vStreet=position;
        vMapMask=(position.xz-zoneFrame.xy+1.)/zoneFrame.z;
      `);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\n'+terrainFragment+`
      uniform float flightView;
      uniform float snowCover;
      uniform float waterClock;
      uniform sampler2D aerialAtlas;
      ${textures.asphaltRoughness?'uniform sampler2D asphaltRoughness;':''}
      uniform vec4 aerialBounds;
      uniform float aerialDark;
    `)
      .replace('#include <color_fragment>',`#include <color_fragment>
        vec4 zones=texture2D(zone,vMapMask);
        if(zones.a<.39) discard;
        vec2 groundUV=vStreet.xz;
        float resurfacing=sin(dot(groundUV,vec2(.071,.083)))*sin(dot(groundUV,vec2(-.131,.032)));
        float asphaltVariation=.91+.18*smoothstep(-.58,.64,resurfacing);
        float grit=1.-smoothstep(.22,.55,max(fwidth(groundUV.x),fwidth(groundUV.y)));
        float roadMask=smoothstep(.16,.85,zones.r);
        float borderMask=1.-smoothstep(.09,.38,abs(zones.r-.53));
        vec3 asphaltColor=texture2D(asphalt,groundUV*.68).rgb*(.66-wetness*.18)+vec3(.012,.013,.015);
        float aggregate=texture2D(asphalt,groundUV*2.27).r;
        asphaltColor*=asphaltVariation*(1.+(aggregate-.34)*.29*grit);
        float shoulder=roadMask*(1.-smoothstep(.64,.99,zones.r));
        asphaltColor*=1.+shoulder*.14;
        vec3 sidewalk=texture2D(walk,groundUV*.73).rgb*.30+vec3(.112,.101,.088);
        vec2 slabUV=groundUV*.63+.25;
        vec2 joints=.5-abs(fract(slabUV)-.5);
        float slabEdge=min(joints.x,joints.y);
        float slabPixel=max(fwidth(slabUV.x),fwidth(slabUV.y));
        float seam=(1.-smoothstep(.007,.015+slabPixel,slabEdge))*(1.-smoothstep(.012,.09,slabPixel));
        ${textures.asphaltRoughness?'':'sidewalk*=1.-seam*.22;'}
        vec3 park=texture2D(sod,groundUV*.59).rgb*.74+vec3(.023,.037,.016);
        float sandMask=smoothstep(.07,.37,zones.g)*(1.-smoothstep(.49,.83,zones.g));
        float dampSand=max(wetness*.56,1.-smoothstep(.13,1.55,vStreet.y-${waterLevel.toFixed(2)}));
        vec3 sandColor=texture2D(sand,groundUV*.54).rgb;
        vec3 beach=mix(sandColor*.88+vec3(.052,.043,.028),sandColor*.50+vec3(.028,.026,.018),dampSand);
        vec3 bed=mix(vec3(.106,.103,.097),sidewalk,zones.b);
        bed=mix(bed,beach,sandMask);
        bed=mix(bed,park,smoothstep(.47,.89,zones.g));
        bed=mix(bed,asphaltColor,roadMask);
        bed=mix(bed,vec3(.27,.253,.224),borderMask*zones.b*.28);
        float river=1.-smoothstep(.034,.20,abs(zones.a-.51));
        float current=sin(groundUV.x*.48+groundUV.y*.36+waterClock*1.4)*sin(groundUV.y*.71-waterClock*.91);
        bed=mix(bed,vec3(.028,.108,.134)*(1.+current*.19),river);
        float drift=.53+.13*sin(dot(groundUV,vec2(.43,.12))+.8*sin(groundUV.y*.34))*sin(groundUV.y*.52)+.10*sin(dot(groundUV,vec2(-.16,.70)))+.15*(aggregate-.43);
        float ice=smoothstep(0.,.54,snowCover*(.32+drift)+snowCover*zones.g*.34)*(1.-river);
        vec3 powder=vec3(.76,.85,.94)*(.89+.19*aggregate);
        diffuseColor.rgb*=mix(bed,powder,ice);
        vec2 atlasUV=(vStreet.xz-aerialBounds.xy)/aerialBounds.zw;
        vec4 photo=texture2D(aerialAtlas,vec2(atlasUV.x,1.-atlasUV.y));
        float aerialBlend=max(smoothstep(105.,455.,length(cameraPosition.xz-vStreet.xz)),
          smoothstep(21.,89.,cameraPosition.y-vStreet.y));
        float photoMix=${aerial?'1.':'0.'}*smoothstep(.32,.73,photo.a)*flightView*aerialBlend*(1.-ice*.98);
        diffuseColor.rgb=mix(diffuseColor.rgb,photo.rgb*(.84-wetness*.22),photoMix);
      `).replace('#include <normal_fragment_maps>',`
        vec3 surfaceNormal=normal;
        #include <normal_fragment_maps>
        normal=normalize(mix(surfaceNormal,normal,.16+.84*roadMask*grit));
      `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
        float roadRoughness=clamp(${textures.asphaltRoughness?'mix(.64,.98,texture2D(asphaltRoughness,groundUV*.68).g)':'(.82+(aggregate-.34)*.18)'}-wetness*.22,.42,.97);
        float groundRoughness=mix(.94,.94-dampSand*.16,sandMask);
        float film=wetness*wetness*roadMask*(1.-ice)*smoothstep(.21,.73,aggregate);
        roadRoughness=mix(roadRoughness,.21,film);
        roughnessFactor=mix(mix(groundRoughness,roadRoughness,roadMask),.97,photoMix);
      `).replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
        material.clearcoat=(.023+wetness*.07+film*.32)*roadMask*(1.-photoMix*.98);
        material.clearcoatRoughness=mix(.49,.15,film);
      `).replace('#include <opaque_fragment>',`
        outgoingLight=mix(outgoingLight,photo.rgb*mix(vec3(1.),vec3(.14,.19,.27),aerialDark)*(1.-wetness*.28),photoMix);
        #include <opaque_fragment>
      `);
  };
  mat.customProgramCacheKey=()=> 'city-ground-'+Number(!!aerial)+'-'+Number(!!textures.asphaltRoughness);
  const coastal=data.leftHandTraffic&&Array.from({length:25},(_,i)=>data.isCoastalLand(originX+(i%5)*size/4,originZ+Math.floor(i/5)*size/4));
  const grid=coastal?(coastal.some(Boolean)&&!coastal.every(Boolean)?96:quality.terrain>190?60:30):roadGridDivisions;
  const geo=new THREE.PlaneGeometry(size,size,grid,grid);
  geo.rotateX(-Math.PI/2);
  geo.translate(originX+size/2,0,originZ+size/2);
  const pos=geo.getAttribute('position'),uv=geo.getAttribute('uv'),normal=geo.getAttribute('normal');
  const step=size/grid;
  // A one-sample halo keeps the edge normals continuous. Sample each
  // terrain node once instead of repeating the same five height queries.
  const side=grid+3,heights=new Float64Array(side*side);
  for(let j=-1;j<=grid+1;j++)for(let i=-1;i<=grid+1;i++){
    heights[(j+1)*side+i+1]=data.getHeight(originX+i*step,originZ+j*step);
  }
  for(let i=0;i<pos.count;i++) {
    const x=pos.getX(i),z=pos.getZ(i);
    const k=(Math.floor(i/(grid+1))+1)*side+i%(grid+1)+1;
    const surface=data.leftHandTraffic?data.getCell(x,z,true):0;
    pos.setY(i,heights[k]+(data.leftHandTraffic&&surface===3?.07:0));
    uv.setXY(i,x*.34,z*.34);
    // A shared elevation sample on both sides keeps adjoining tiles lit the same way.
    const dx=(heights[k-1]-heights[k+1])/(2*step);
    const dz=(heights[k-side]-heights[k+side])/(2*step);
    const length=Math.hypot(dx,1,dz);
    normal.setXYZ(i,dx/length,1/length,dz/length);
  }
  const surface=new THREE.Mesh(geo,mat);
  surface.receiveShadow=true;
  return surface;
}

function buildingMaterial(environment,textures,aerial,bounds,japan) {
  const wall=new THREE.MeshStandardMaterial({color:0xf9f7f2,roughness:.62,metalness:.11,envMapIntensity:.9,side:THREE.DoubleSide});
  wall.customProgramCacheKey=()=> 'city-facade-'+Number(japan)+'-'+Number(!!aerial);
  wall.onBeforeCompile=shader=>{
    shader.uniforms.nightAmount=environment.night;
    shader.uniforms.wetness=environment.wet;
    shader.uniforms.roofSnow=environment.snow;
    shader.uniforms.bricks={value:textures.masonry};
    shader.uniforms.curtainWall={value:textures.curtainWall};
    shader.uniforms.fenestration=fenestration;shader.uniforms.portalFrame=frontage;shader.uniforms.portalSize=opening;shader.uniforms.interiorBounds=interiorBounds;
    shader.uniforms.surveyRoof={value:aerial??textures.curtainWall};
    shader.uniforms.roofFrame={value:new THREE.Vector4(bounds.minX,bounds.minZ,bounds.width,bounds.depth)};
    if(!japan)Object.assign(shader.uniforms,{facadeAtlas:{value:textures.facadeAtlas},brickNormal:{value:textures.masonryNormal},
      brickRoughness:{value:textures.masonryRoughness},facadeRoughness:{value:textures.curtainRoughness}});
    shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
      varying vec3 vFacade;
      varying vec3 vFacadeNormal;
      varying float vStreetHeight;
      varying float vRise;
      attribute float facadeStyle;
      varying float vStyle;
      attribute float groundLevel;
      attribute float localRise;
    `).replace('#include <begin_vertex>',`#include <begin_vertex>
      vStyle=facadeStyle;
      vFacade=position;
      vFacadeNormal=normal;
      vStreetHeight=groundLevel;
      vRise=localRise;
    `);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
      varying vec3 vFacade;
      varying vec3 vFacadeNormal;
      varying float vStreetHeight;
      varying float vRise;
      varying float vStyle;
      uniform float nightAmount;
      uniform float wetness;
      uniform float roofSnow;
      uniform sampler2D bricks;
      uniform sampler2D curtainWall;
      uniform sampler2D surveyRoof;
      uniform vec4 fenestration,portalFrame,portalSize,interiorBounds;
      ${japan?'':'uniform sampler2D facadeAtlas,brickNormal,brickRoughness,facadeRoughness;'}
      uniform vec4 roofFrame;
      float facadeRandom(vec2 v) {
        vec3 q=fract(vec3(v.xyx)*.1031);
        q+=dot(q,q.yzx+31.81);
        return fract((q.x+q.y)*q.z);
      }
    `).replace('#include <color_fragment>',`#include <color_fragment>
      vec3 fn=normalize(vFacadeNormal);
      vec3 p=vFacade;
      if(portalSize.y>0.0){
        vec2 off=p.xz-portalFrame.xy;
        float heightHere=p.y-portalSize.x;
        float u=abs(dot(off,vec2(portalFrame.w,-portalFrame.z)));
        float inward=-dot(off,portalFrame.zw);
        if(u<interiorBounds.x&&inward>-.009&&inward<interiorBounds.y&&heightHere>-interiorBounds.w&&heightHere<interiorBounds.z)discard;
        float slab=fenestration.x;
        float dy=mod(heightHere,slab);
        bool door=portalSize.w>.5&&u<portalSize.z&&heightHere<2.62;
        bool bay=(heightHere>=slab||u>=portalSize.z)&&u<portalSize.y&&dy>fenestration.z&&dy<fenestration.w;
        if(abs(inward)<.18&&heightHere>-.025&&heightHere<slab*fenestration.y&&(door||bay))discard;
      }
      float vertical=1.-smoothstep(.16,.65,abs(fn.y));
      vec3 tangent=normalize(vec3(-fn.z+.00001,0.,fn.x));
      float seed=vStyle;
      float tower=smoothstep(37.,100.,vRise);
      float residential=1.-smoothstep(${japan?'8.,15.':'12.,20.'},vRise);
      float elevationTypology=fract(seed*6.731+.19);
      float bayType=smoothstep(.30,.58,elevationTypology);
      float floorHeight=mix(mix(2.91,3.76,bayType),mix(3.62,4.42,elevationTypology),tower);
      float height=max(0.,p.y-vStreetHeight);
      float bay=mix(mix(1.62,2.93,elevationTypology),mix(2.31,3.38,seed),tower);
      // The ESB spans two survey tiles. Keep its stone piers, setbacks
      // and lit floors aligned across both, including the elevated crown.
      vec2 esbOffset=p.xz-vec2(677.67,-1205.13);
      vec2 esbPlan=abs(vec2(dot(esbOffset,vec2(.873,.488)),dot(esbOffset,vec2(-.488,.873))));
      float empire=${japan?'0.':'step(esbPlan.x,69.)*step(esbPlan.y,34.)'};
      floorHeight=mix(floorHeight,3.73,empire);
      bay=mix(bay,2.29,empire);
      height=mix(height,max(0.,p.y-14.),empire);
      float along=dot(p,tangent);
      vec2 cell=vec2(along/bay,mix(max(0.,height-3.6)/floorHeight+.15,(height-.22)/2.86,residential));
      if(portalSize.y>0.){
        vec2 q=p.xz-portalFrame.xy;
        if(abs(dot(q,portalFrame.zw))<.18&&abs(dot(q,vec2(portalFrame.w,-portalFrame.z)))<portalSize.y){
          cell.y=(p.y-portalSize.x)/fenestration.x;
        }
      }
      vec2 f=fract(cell);
      vec2 cellPixel=fwidth(cell);
      vec2 aa=clamp(cellPixel,vec2(.004),vec2(.18));
      float pixelSpan=max(cellPixel.x,cellPixel.y);
      float unresolved=smoothstep(.22,.78,pixelSpan);
      float trim=1.-smoothstep(.032,.22,pixelSpan);
      float storeyDetail=1.-smoothstep(.05,.35,cellPixel.y);
      float floorPixel=fwidth(height);
      float highrise=max(smoothstep(61.,110.,height),tower*smoothstep(4.1,12.0,height));
      float stores=(1.-smoothstep(3.45,4.1,height))*${japan?'max(1.-residential,step(.81,seed)*.76)':'(1.-residential)'};
      float curtain=highrise*mix(.16,.98,smoothstep(.14,.62,elevationTypology));
      curtain*=1.-empire;
      float upperCeiling=1.-smoothstep(0.25,1.0,abs(height-vRise));
      float period=mix(mix(.22,.055,max(curtain,stores*.91)),.285,residential);
      vec2 windowDim=vec2(period,mix(.18+period*.25,.27,residential));
      vec2 border=abs(f-.5);
      vec2 cut=1.-smoothstep(.5-windowDim-aa,.5-windowDim+aa,border);
      float paneArea=(1.-2.*windowDim.x)*(1.-2.*windowDim.y);
      float glass=mix(cut.x*cut.y,paneArea,unresolved)*vertical;
      float shopGlass=stores*vertical*smoothstep(.48,.65,height)*(1.-smoothstep(3.37,3.65,height))*
        mix(1.-smoothstep(.385-aa.x,.445+aa.x,border.x),.83,unresolved);
      float reveal=mix(.7,smoothstep(.08,.24,f.y)*(1.-smoothstep(.76,.96,f.y)),storeyDetail);
      float coping=mix(.94,smoothstep(.014,.049,abs(fract(height/3.82)-.5)),storeyDetail);
      float detail=1.-smoothstep(.24,1.0,max(fwidth(along),floorPixel)*16.);
      float grain=mix(.5,facadeRandom(floor(vec2(along*16.,height*16.))),detail);
      float cornice=1.-smoothstep(.17,.28,abs(height-(4.08+seed*.17)));
      float lintel=(1.-smoothstep(.045,.078,abs(f.y-.79)))*(1.-smoothstep(.24,.30,abs(f.x-.5)));
      float windowSill=(1.-smoothstep(.021,.045,abs(f.y-.20)))*(1.-smoothstep(.28,.33,abs(f.x-.5)));
      float horizontalBand=(1.-smoothstep(.012,.040,abs(fract(height*1.89)-.5)))*(1.-smoothstep(.02,.15,floorPixel));
      float warmth=step(.41,seed);
      vec3 limestone=mix(vec3(.32,.32,.29),vec3(.48,.46,.41),seed);
      vec3 stone=mix(limestone,vec3(.46,.49,.49),warmth*.65);
      // 22 bricks by 46 courses per NYC texture. Keep the courses at
      // architectural scale and align the six facade bays to the actual glass.
      vec2 brickUV=${japan?'vec2(along*.53,height*1.06)':'vec2(along,height)*.25'};
      vec3 brick=texture2D(bricks,brickUV).rgb;
      ${japan?'':`// One material per shell. Explicit gradients avoid grid seams at
      // repeat boundaries, and the inset guards against neighbouring tiles.
      float bayId=floor(fract(seed*113.39)*64.)+64.*step(.44,seed);
      vec2 atlasSize=vec2(16.,8.);
      vec2 page=vec2(mod(bayId,16.),7.-floor(bayId/16.));
      vec2 gradX=dFdx(brickUV),gradY=dFdy(brickUV);
      float footprint=max(length(gradX),length(gradY));
      float inset=clamp(footprint*.8,.005,.12);
      vec2 pageUV=(page+mix(vec2(inset),vec2(1.-inset),fract(brickUV)))/atlasSize;
      vec3 finish=textureGrad(facadeAtlas,pageUV,gradX/atlasSize,gradY/atlasSize).rgb;
      float materialBlend=(1.-smoothstep(.055,.18,footprint))*.87;
      brick=mix(brick,finish,materialBlend);`}
      vec3 heritage=mix(vec3(.27,.125,.086),vec3(.38,.278,.192),seed);
      vec3 masonry=mix(heritage,stone,smoothstep(.22,.54,seed));
      masonry=mix(masonry,vec3(.13,.158,.18),.68*tower*step(.81,seed)*(1.-empire));
      masonry*=(.67+.66*brick)*(.83+.12*reveal+.11*grain)*(.74+coping*.26);
      ${japan?'':`float brickWall=(1.-smoothstep(.22,.53,seed))*(1.-curtain);
      masonry=mix(masonry,brick*mix(vec3(.72,.68,.58),vec3(1.18,1.08,.96),seed*2.)*(.84+.16*reveal),brickWall*.83);`}
      vec3 siding=mix(${japan?'vec3(.46,.43,.38),vec3(.28,.33,.34)':'vec3(.38,.35,.29),vec3(.22,.30,.32)'},smoothstep(.45,.92,seed));
      float sidingSeam=(1.-smoothstep(.04,.14,abs(fract(height*4.35)-.08)))*(1.-smoothstep(.022,.16,floorPixel));
      float lintelCourse=(1.-smoothstep(.025,.085,abs(fract(height/floorHeight)-.49)))*smoothstep(4.,10.,height);
      float pillar=1.-smoothstep(.075,.16,min(f.x,1.-f.x));
      float masonryOffice=vertical*bayType*(1.-curtain)*(1.-residential);
      masonry*=1.+masonryOffice*mix(.04,pillar*.10+lintelCourse*.09,1.-unresolved);
      masonry=mix(masonry,siding*(.88+.12*grain-.15*sidingSeam),residential*smoothstep(.44,.62,seed));
      masonry=mix(masonry,vec3(.075,.086,.090)*(1.+grain*.35),stores*.67*step(.31,seed));
      masonry*=1.+cornice*.58+(lintel*.33+windowSill*.43)*(1.-curtain)*trim-horizontalBand*(1.-curtain)*.085;
      masonry*=mix(.76,1.,smoothstep(.04,1.55,height));
      masonry=mix(masonry,vec3(.67,.601,.481)*(.79+.21*pillar+.05*grain),empire*vertical);
      float darkGlass=mix(facadeRandom(floor(cell)+vec2(22.3*seed,34.)),.5,unresolved);
      vec2 facadeUV=${japan?'vec2(along*.12,p.y*.106)':'(cell-.5)/6.'};
      vec3 facade=texture2D(curtainWall,facadeUV).rgb;
      vec3 reflection=vec3(.12,.22,.30)*(.34+.28*highrise+.36*darkGlass);
      vec3 view=normalize(cameraPosition-p);
      float glancing=pow(1.-clamp(abs(dot(view,fn)),0.,1.),3.1);
      vec3 skyReflect=mix(vec3(.095,.145,.179),vec3(.38,.48,.56),glancing*.79+highrise*.16);
      vec3 glassCol=mix(reflection,facade*.78,.31+curtain*.40);
      glassCol=mix(glassCol,skyReflect,.18+curtain*.63);
      // A shallow room behind each pane shifts with the viewing angle.
      float faceView=max(.30,abs(dot(view,fn)));
      vec2 recessed=f+vec2(dot(view,tangent),view.y)*.12/faceView;
      float interiorWall=smoothstep(.73,.91,abs(recessed.x-.5)*2.);
      float blindEdge=mix(.16,.74,darkGlass);
      float shade=step(.68,darkGlass)*smoothstep(blindEdge,blindEdge+.035,recessed.y)*(1.-unresolved);
      glassCol=mix(glassCol,vec3(.31,.29,.255),(.09*interiorWall+.25*shade)*(1.-glancing)*(1.-unresolved));
      glassCol*=mix(1.,mix(.93,1.08,smoothstep(.12,.77,recessed.y)),storeyDetail);

      float interiorBlind=smoothstep(.12,.28,1.-f.y)*step(.79,darkGlass)*(.42-.21*highrise);
      glassCol=mix(glassCol,vec3(.25,.238,.205),interiorBlind*.22);
      float frame=max(1.-smoothstep(.011+aa.x*.1,.031+aa.x,abs(f.x-.5)),
        residential*(1.-smoothstep(.012,.045+aa.y,abs(f.y-.53))))*trim;
      // Recessed jamb and head shadows give street-level windows depth.
      vec2 edge=(.5-windowDim)-border;
      vec2 interior=vec2(f.x,1.-f.y)-windowDim;
      float recess=smoothstep(.0,.055+aa.x,min(interior.x,interior.y));
      glassCol*=mix(.71,1.,mix(recess,.85,unresolved))*(1.-frame*.40);
      float casing=(1.-smoothstep(.012,.04+max(aa.x,aa.y),abs(min(edge.x,edge.y))))*vertical*trim;
      masonry+=casing*(1.-curtain)*vec3(.066,.061,.05);
      glassCol+=vec3(.26,.16,.071)*stores*(.13+.41*darkGlass);
      float sill=smoothstep(.18,.28,f.y)*smoothstep(.035,.095,abs(f.x-.5));
      glassCol*=mix(.58,1.,mix(sill,.84,unresolved));
      float mullion=mix(.04,1.-smoothstep(.012+aa.x*.5,.029+aa.x,abs(f.x-.5)),trim);
      float spandrel=mix(.15,1.-smoothstep(.045,.105,min(f.y,1.-f.y)),storeyDetail);
      float serviceFloor=1.-smoothstep(.16,.51,abs(fract(height/(floorHeight*12.))-.5));
      glassCol=mix(glassCol,vec3(.091,.113,.12),curtain*step(.42,serviceFloor)*spandrel*.27);
      glassCol=mix(glassCol,vec3(.084,.103,.114),curtain*max(mullion*.92,spandrel*.74));
      float useGlass=max(shopGlass,max(glass*mix(.92,1.,highrise),curtain*vertical*.80)*(1.-upperCeiling*.62));
      vec2 slab=abs(fract(p.xz*.39)-.5);
      vec2 roofPixel=fwidth(p.xz)*.39;
      float joints=mix(smoothstep(.468,.496,max(slab.x,slab.y)),.07,smoothstep(.035,.22,max(roofPixel.x,roofPixel.y)));
      vec3 roof=mix(vec3(.12,.132,.14),vec3(.34,.35,.31),seed)*(1.-joints*.22);
      ${japan?'roof=mix(roof,mix(vec3(.12,.145,.17),vec3(.31,.25,.22),seed)*(1.-.13*horizontalBand),residential*.75);':''}
      vec2 roofUV=(p.xz-roofFrame.xy)/roofFrame.zw;
      vec4 realRoof=texture2D(surveyRoof,vec2(roofUV.x,1.-roofUV.y));
      roof=mix(roof,realRoof.rgb,${aerial?'1.':'0.'}*realRoof.a*.83*(1.-vertical));
      roof=mix(roof,vec3(.71,.79,.85),smoothstep(.08,.80,roofSnow)*(1.-.11*grain));
      diffuseColor.rgb*=mix(roof,mix(masonry,glassCol,useGlass)*mix(1.,.63,nightAmount),vertical);
      float room=facadeRandom(floor(cell)+vec2(seed*26.,46.));
      float lamp=mix(step(.70,room),.30,unresolved)*(.71+.25*darkGlass);
      vec3 lampColor=mix(vec3(1.,.56,.23),vec3(.68,.83,1.),mix(step(.60,darkGlass),.40,unresolved));
    `).replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      roughnessFactor=${japan?'mix(.83+grain*.12,mix(.25,.15,wetness),useGlass)':
        'mix(mix(.88,mix(.58,.98,texture2D(brickRoughness,brickUV).g),vertical),mix(.19,.56,texture2D(facadeRoughness,facadeUV).g)-wetness*.09,useGlass)'};
    `).replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      ${japan?'':`vec3 brickRelief=texture2D(brickNormal,brickUV).xyz*2.-1.;
      vec3 wallTangent=mat3(viewMatrix)*tangent;
      vec3 wallUp=mat3(viewMatrix)*vec3(0.,1.,0.);
      normal=normalize(normal+(wallTangent*brickRelief.x+wallUp*brickRelief.y)*vertical*(1.-useGlass)*mix(.14,.024,materialBlend));`}
    `).replace('#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
      metalnessFactor=mix(.05,mix(.47,.72,curtain),useGlass);
    `).replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
      float pane=max(glass,curtain*vertical*(1.-max(mullion,spandrel))*mix(step(.22,f.y),.78,unresolved));
      float crown=smoothstep(269.,320.,height)*empire;
      totalEmissiveRadiance+=nightAmount*crown*vec3(1.,.81,.55)*(.28+.49*pillar);
      totalEmissiveRadiance+=nightAmount*(lamp*pane*(1.-.33*shade)*(1.-frame*.38)*mix(vec3(1.,.82,.62),lampColor,.47)*1.48+
        shopGlass*(.20+.30*darkGlass)*vec3(1.,.68,.37));
    `);
  };
  return wall;
}

function decodeSurveyTile(buffer,tile,data) {
  const {tileSize,quantization,heightOffset}=data.meta,view=new DataView(buffer);
  const x=tile.x*tileSize,z=tile.z*tileSize;
  if(data.meta.meshFormat!==2){
    if(buffer.byteLength!==tile.faces*18)throw new Error('Building geometry is truncated');
    const source=new Int16Array(buffer);
    const points=new Float32Array(source.length);
    for(let i=0;i<points.length;i+=3){
      points[i]=x+source[i]/quantization;
      points[i+1]=heightOffset+source[i+1]/quantization;
      points[i+2]=z+source[i+2]/quantization;
    }
    return points;
  }
  const meshBytes=view.getUint32(0,true),outlines=view.getUint32(4,true);
  const positions=new Float32Array(tile.faces*9);
  let used=0;
  if(meshBytes){
    const count=view.getUint32(8,true),indices=view.getUint32(12,true),wide=view.getUint8(16);
    const step=wide?4:2;
    if(indices%3||indices*3>positions.length||meshBytes!==9+count*6+indices*step)throw new Error('Invalid indexed survey mesh');
    const verts=new Float32Array(count*3),origin=[x,heightOffset,z];
    for(let axis=0;axis<3;axis++){
      let coord=0;
      for(let i=0;i<count;i++){
        coord+=view.getInt16(17+(axis*count+i)*2,true);
        verts[i*3+axis]=origin[axis]+coord/quantization;
      }
    }
    const start=17+count*6,faces=indices/3;
    const readIndex=(column,row)=>{
      const offset=start+(column*faces+row)*step;
      return wide?view.getInt32(offset,true):view.getInt16(offset,true);
    };
    for(let i=0;i<faces;i++){
      const a=readIndex(0,i),b=a+readIndex(1,i),c=b+readIndex(2,i);
      for(const index of [a,b,c]){
        if(index<0||index>=count)throw new Error('Survey vertex index outside mesh');
        positions[used++]=verts[index*3];
        positions[used++]=verts[index*3+1];
        positions[used++]=verts[index*3+2];
      }
    }
  }
  let offset=8+meshBytes;
  const emit=(a,y,b,v,c,w)=>{
    positions[used++]=a.x;positions[used++]=y;positions[used++]=a.y;
    positions[used++]=b.x;positions[used++]=v;positions[used++]=b.y;
    positions[used++]=c.x;positions[used++]=w;positions[used++]=c.y;
  };
  for(let b=0;b<outlines;b++){
    const count=view.getUint8(offset),height=view.getUint16(offset+1,true)/20;
    offset+=3;
    const outline=[];
    for(let j=0;j<count;j++,offset+=4){
      outline.push(new THREE.Vector2(x+view.getInt16(offset,true)/8,z+view.getInt16(offset+2,true)/8));
    }
    if(outline[0]?.equals(outline.at(-1)))outline.pop();
    if(outline.length<3)continue;
    if(!THREE.ShapeUtils.isClockWise(outline))outline.reverse();
    const grade=outline.map(p=>data.getHeight(p.x,p.y));
    const top=Math.max(grade.reduce((sum,y)=>sum+y,0)/outline.length+height,Math.max(...grade)+1.6);
    for(const [a,b,c] of THREE.ShapeUtils.triangulateShape(outline,[]))emit(outline[c],top,outline[b],top,outline[a],top);
    for(let j=0;j<outline.length;j++){
      const k=(j+1)%outline.length,a=outline[j],b=outline[k];
      emit(a,grade[j]-.22,b,grade[k]-.22,b,top);
      emit(a,grade[j]-.22,b,top,a,top);
    }
  }
  if(offset!==view.byteLength||used>positions.length)throw new Error('Survey outline data is truncated');
  return positions.subarray(0,used);
}

async function buildingsForTile(tile,data,mat,signal,makeFallback,district,yieldFrame) {
  let positions=new Float32Array();
  let surveyed=!tile.faces;
  if(tile.faces){
    try{
      if(data.readBuildings)positions=await data.readBuildings(tile,signal);
      else{
        const array=await packed(`b${tile.x}_${tile.z}.bin.gz`,signal);
        positions=decodeSurveyTile(array,tile,data);
      }
      surveyed=true;
    }catch(error){
      if(signal.aborted)throw error;
      console.warn('Using building footprints for unavailable survey mesh',tile.x,tile.z,error);
    }
  }
  if(!surveyed&&!makeFallback)return {mesh:null,surveyed};
  if(yieldFrame)await yieldFrame();
  signal.throwIfAborted();
  const size=data.meta.tileSize,originX=tile.x*size,originZ=tile.z*size,step=data.leftHandTraffic?4:1;
  const stride=Math.ceil(size/step),covered=new Uint8Array(stride*stride);
  const surveyedLength=positions.length;
  const surveyGrades=new Float32Array(positions.length/3);
  const buildingAt=surveyBuildings(positions,data,surveyGrades);
  const footprint=!data.leftHandTraffic&&step===1?new Uint8Array(stride*stride):null;
  const cell=(value,origin)=>Math.floor((value-origin)/step);
  for(let i=0;i<positions.length;i+=9){
    if(yieldFrame&&!(i%9216)){await yieldFrame();signal.throwIfAborted();}
    const parcel=buildingAt(i/9),keep=footprint&&!parcel?.roadOnly&&!parcel?.blocksStreet;
    const ax=positions[i],az=positions[i+2],bx=positions[i+3],bz=positions[i+5],cx=positions[i+6],cz=positions[i+8];
    const ux=bx-ax,uz=bz-az,vx=cx-ax,vz=cz-az;
    const area=ux*vz-uz*vx;
    if(Math.abs(area)<.02)continue;
    const minU=Math.max(0,cell(Math.min(ax,bx,cx),originX)),maxU=Math.min(stride-1,cell(Math.max(ax,bx,cx),originX));
    const minV=Math.max(0,cell(Math.min(az,bz,cz),originZ)),maxV=Math.min(stride-1,cell(Math.max(az,bz,cz),originZ));
    for(let v=minV;v<=maxV;v++){
      const z=originZ+(v+.5)*step-az;
      for(let u=minU;u<=maxU;u++){
        const index=v*stride+u;
        if(covered[index]&&(!keep||footprint[index]))continue;
        const x=originX+(u+.5)*step-ax;
        const a=(x*vz-z*vx)/area,b=(ux*z-uz*x)/area;
        if(a>=0&&b>=0&&a+b<=1){covered[index]=1;if(keep)footprint[index]=1;}
      }
    }
  }
  // A survey footprint and its one-metre raster can disagree at a diagonal wall.
  // Keep infill attached to a parcel interior, not to a one-cell rounding fringe.
  const fine=!data.leftHandTraffic&&step===1;
  let missing;
  if(fine){
    const candidates=new Uint8Array(stride*stride);
    missing=new Uint8Array(candidates.length);
    for(let v=0;v<stride;v++)for(let u=0;u<stride;u++){
      if(yieldFrame&&!u&&!(v%32)){await yieldFrame();signal.throwIfAborted();}
      const i=v*stride+u,x=originX+u+.5,z=originZ+v+.5;
      if(covered[i]||(district?district[i]<128:data.getCell(x,z)!==5))continue;
      if([2,7].includes(data.getCell(x,z,true)))continue;
      if(data.isCoastalLand(x,z))candidates[i]=1;
    }
    // Remove the rounding fringe only beside surveyed buildings. Isolated small
    // outbuildings and narrow parcels distant from a surveyed roof survive.
    for(let v=0;v<stride;v++)for(let u=0;u<stride;u++){
      if(yieldFrame&&!u&&!(v%32)){await yieldFrame();signal.throwIfAborted();}
      const i=v*stride+u;
      if(!candidates[i])continue;
      let near=false;
      for(let dz=-2;dz<=2&&!near;dz++)for(let dx=-2;dx<=2;dx++){
        const a=u+dx,b=v+dz;
        if(a<0||b<0||a>=stride||b>=stride)continue;
        const j=b*stride+a;
        if(covered[j]){near=true;break;}
      }
      if(!near)missing[i]=1;
    }
    for(let i=0;i<missing.length;i++)if(missing[i])footprint[i]=1;
  }
  const infill=[];
  let parcels,parcelIndex=0;
  if(yieldFrame)await yieldFrame();
  signal.throwIfAborted();
  if(missing)parcels=extrudeParcels(missing,stride,originX,originZ,data,infill);
  else if(!data.readBuildings||!positions.length){
    const resolution=data.leftHandTraffic?step:1,dimension=Math.ceil(size/resolution);
    const occupied=(u,v)=>{
      if(covered[Math.floor(v*resolution/step)*stride+Math.floor(u*resolution/step)])return false;
      const x=originX+(u+.5)*resolution,z=originZ+(v+.5)*resolution;
      return data.getCell(x,z)===5&&data.isCoastalLand(x,z);
    };
    const indexed=new THREE.BoxGeometry(1,1,1);
    const box=indexed.toNonIndexed(),vertices=box.attributes.position;
    indexed.dispose();
    function emit({left,right,front,back}){
      const minX=originX+left*resolution,maxX=originX+right*resolution;
      const minZ=originZ+front*resolution,maxZ=originZ+back*resolution;
      const cx=(minX+maxX)*.5,cz=(minZ+maxZ)*.5;
      const base=Math.min(data.getHeight(minX,minZ),data.getHeight(maxX,minZ),
        data.getHeight(minX,maxZ),data.getHeight(maxX,maxZ))-.5;
      const height=clamp(data.obstacleHeight(cx,cz),7,180);
      for(let j=0;j<vertices.count;j++){
        infill.push(cx+vertices.getX(j)*(maxX-minX),base+(vertices.getY(j)+.5)*height,cz+vertices.getZ(j)*(maxZ-minZ));
      }
    }
    // Merge matching runs down adjacent rows while tracing the actual collision footprint.
    let previous=new Map();
    for(let v=0;v<dimension;v++){
      const current=new Map();
      for(let u=0;u<dimension;u++){
        if(!occupied(u,v))continue;
        const left=u;
        while(u+1<dimension&&occupied(u+1,v))u++;
        const right=u+1,key=left*dimension+right;
        const run=previous.get(key)??{left,right,front:v,back:v};
        run.back=v+1;
        current.set(key,run);
        previous.delete(key);
      }
      for(const run of previous.values())emit(run);
      previous=current;
    }
    for(const run of previous.values())emit(run);
    box.dispose();
  }
  if(infill.length){
    const combined=new Float32Array(positions.length+infill.length);
    combined.set(positions);combined.set(infill,positions.length);positions=combined;
  }
  const groundLevels=new Float32Array(positions.length/3);
  const styles=new Float32Array(positions.length/3);
  const localRise=new Float32Array(positions.length/3);
  groundLevels.set(surveyGrades);
  for(let i=surveyedLength;i<positions.length;i+=3)groundLevels[i/3]=data.getHeight(positions[i],positions[i+2]);
  const foundation=data.leftHandTraffic?null:new Map();
  const column=i=>Math.round((positions[i]-originX)*6)*8192+Math.round((positions[i+2]-originZ)*6);
  if(foundation)for(let i=0;i<positions.length;i+=3){
    if(yieldFrame&&!(i%9216)){await yieldFrame();signal.throwIfAborted();}
    const key=column(i),y=positions[i+1],known=foundation.get(key);
    if(known){known.low=Math.min(known.low,y);known.high=Math.max(known.high,y);}
    else foundation.set(key,{low:y,high:y});
  }
  let kept=0;
  const offshore=(x,z)=>!data.getCell(x,z,true)&&!data.isCoastalLand(x,z)&&data.waterDepth(x,z)>2.4;
  for(let i=0;i<positions.length;i+=9){
    if(yieldFrame&&!(i%9216)){await yieldFrame();signal.throwIfAborted();}
    const cx=(positions[i]+positions[i+3]+positions[i+6])/3,cz=(positions[i+2]+positions[i+5]+positions[i+8])/3;
    if(parcels&&i>=surveyedLength)while(i-surveyedLength>=parcels[parcelIndex].end)parcelIndex++;
    const building=i<surveyedLength?buildingAt(i/9):parcels?.[parcelIndex];
    if(!data.leftHandTraffic&&(building?.roadOnly||building?.blocksStreet))continue;
    if(offshore(cx,cz)&&offshore(positions[i],positions[i+2])&&offshore(positions[i+3],positions[i+5])&&offshore(positions[i+6],positions[i+8]))continue;
    const top=Math.max(positions[i+1]-groundLevels[i/3],positions[i+4]-groundLevels[i/3+1],positions[i+7]-groundLevels[i/3+2]);
    const rise=building?Math.max(2,building.top-building.base):Math.max(top,data.obstacleHeight(cx,cz));
    for(let j=0;j<3;j++){
      const ground=groundLevels[i/3+j],index=i+j*3+1;
      const y=positions[index],wall=foundation?.get(column(index-1)),x=positions[index-1],z=positions[index+1];
      const footprint=wall&&y<ground+7.6&&wall.high-wall.low>1.75&&Math.abs(y-wall.low)<.31&&
        (data.getCell(x,z)===5||[[-.8,0],[.8,0],[0,-.8],[0,.8]].some(([a,b])=>data.getCell(x+a,z+b)===5));
      if(footprint&&Number.isFinite(ground))positions[index]=ground-.09;
      else if(y<ground+1.25)positions[index]=Math.min(y,ground-.09);
    }
    positions.copyWithin(kept,i,i+9);
    if(building)groundLevels.fill(building.base,kept/3,kept/3+3);
    else groundLevels.copyWithin(kept/3,i/3,i/3+3);
    styles.fill(building?.style??.45,kept/3,kept/3+3);
    localRise.fill(rise,kept/3,kept/3+3);
    kept+=9;
  }
  if(!kept)return {mesh:null,surveyed,footprint};
  if(yieldFrame)await yieldFrame();
  signal.throwIfAborted();
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(positions.subarray(0,kept),3));
  geometry.setAttribute('facadeStyle',new THREE.BufferAttribute(styles.subarray(0,kept/3),1));
  geometry.setAttribute('groundLevel',new THREE.BufferAttribute(groundLevels.subarray(0,kept/3),1));
  geometry.setAttribute('localRise',new THREE.BufferAttribute(localRise.subarray(0,kept/3),1));
  if(!data.leftHandTraffic)carveDoorways(geometry,tile,data);
  geometry.computeVertexNormals();
  const mesh=new THREE.Mesh(geometry,mat);
  // Shader and ray tests already honor the active portal while driving.
  geometry.userData.shaderPortal=true;
  registerShell(mesh);
  mesh.castShadow=true;mesh.receiveShadow=true;
  return {mesh,surveyed,footprint};
}

function makeMarkings(tile,data,mats) {
  if(!tile.markings.length) return null;
  const group=new THREE.Group();
  for(const style of [0,1]){
    const marks=tile.markings.filter(([x,z,yaw,type])=>(type??0)===style&&[-1.8,0,1.8].every(t=>{
      const cell=data.getCell(x+Math.sin(yaw)*t,z+Math.cos(yaw)*t,true);
      return cell===2||cell===7;
    }));
    if(!marks.length)continue;
    const coords=[],index=[];
    const halfWidth=style?.073:.083,halfLength=style?1.7:2.05;
    for(const [x,z,yaw] of marks) {
      const fx=Math.sin(yaw),fz=Math.cos(yaw);
      const point=(along,across)=>{
        const px=x+along*fx+across*fz,pz=z+along*fz-across*fx;
        return [px,pz];
      };
      if(!data.leftHandTraffic){
        paintOnSurface([
          point(-halfLength,-halfWidth),point(halfLength,-halfWidth),
          point(halfLength,halfWidth),point(-halfLength,halfWidth),
        ],data.meta.tileSize/roadGridDivisions,data.getHeight,coords,index);
        continue;
      }
      const corner=(along,across)=>{
        const [px,pz]=point(along,across);
        return [px,data.getHeight(px,pz)+.021,pz];
      };
      const count=2,base=coords.length/3;
      for(let i=0;i<=count;i++){
        const along=mix(-halfLength,halfLength,i/count);
        coords.push(...corner(along,-halfWidth),...corner(along,halfWidth));
        if(i>0){
          const v=base+i*2;
          index.push(v-2,v,v+1,v-2,v+1,v-1);
        }
      }
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    const mesh=new THREE.Mesh(geometry,mats[style]);
    mesh.receiveShadow=true;
    group.add(mesh);
  }
  return group;
}

function makeCurbs(tile,data,material) {
  const edges=data.detail?.curbs?.[`${tile.x},${tile.z}`];
  const lines=data.detail?.strokes;
  const compact=lines&&tile.curbs;
  if(!compact&&!edges?.length)return null;
  const coords=[],triangles=[];
  const originX=tile.x*data.meta.tileSize,originZ=tile.z*data.meta.tileSize;
  const count=compact?compact[1]:edges.length;
  for(let i=0;i<count;i++){
    const k=compact?(compact[0]+i)*4:0;
    const x=compact?originX+lines[k]*.025:edges[i][0];
    const z=compact?originZ+lines[k+1]*.025:edges[i][1];
    const u=compact?originX+lines[k+2]*.025:edges[i][2];
    const v=compact?originZ+lines[k+3]*.025:edges[i][3];
    const l=Math.hypot(u-x,v-z);
    if(l<.12)continue;
    const rx=(v-z)/l*.12,rz=-(u-x)/l*.12;
    const cx=(x+u)*.5,cz=(z+v)*.5;
    const aSide=data.getCell(cx+rx*3,cz+rz*3,true),bSide=data.getCell(cx-rx*3,cz-rz*3,true);
    const aRoad=aSide===2||aSide===7,bRoad=bSide===2||bSide===7;
    if(aSide===0&&bSide===0||aRoad&&bRoad)continue;
    const y=data.getHeight(x,z),h=data.getHeight(u,v);
    const n=coords.length/3,a=-.035,b=aRoad||bRoad?.128:.085;
    coords.push(x-rx,y+a,z-rz,x-rx,y+b,z-rz,x+rx,y+b,z+rz,x+rx,y+a,z+rz,
                u-rx,h+a,v-rz,u-rx,h+b,v-rz,u+rx,h+b,v+rz,u+rx,h+a,v+rz);
    for(let j=0;j<3;j++)triangles.push(n+j,n+j+4,n+j+1,n+j+1,n+j+4,n+j+5);
  }
  if(!coords.length)return null;
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
  geo.setIndex(triangles);geo.computeVertexNormals();
  const curb=new THREE.Mesh(geo,material);
  curb.receiveShadow=true;
  return curb;
}

function makeSkyline(scene,data,quality,environment) {
  const survey=data.skyline;
  const buildings=survey??data.detail?.skyline;
  if(!buildings?.length)return ()=>{};
  const packed=ArrayBuffer.isView(buildings);
  const buckets=new Map(),sector=960,size=data.meta.tileSize;
  const count=packed?buildings.length/5:buildings.length;
  const entry=(i,k)=>packed?buildings[i*5+k]:buildings[i][k];
  const tones=[0xa7a09a,0x849299,0x8f8e87,0xa79585,0x75858f,0x9a9d9a];
  const offsets=[[0,0],[5,0],[-5,0],[0,5],[0,-5],[7,7],[-7,7],[7,-7],[-7,-7],[12,0],[-12,0],[0,12],[0,-12]];
  for(let i=0;i<count;i++){
    const height=entry(i,survey?2:3),w=entry(i,survey?3:4),depth=survey?entry(i,4):w;
    if(height<15&&i%(survey?1:3))continue;
    const sourceX=entry(i,0),sourceZ=entry(i,survey?1:2);
    let anchor;
    for(const [dx,dz] of offsets){
      const x=sourceX+dx,z=sourceZ+dz;
      if(data.getCell(x,z)===5&&data.isCoastalLand(x,z)){anchor={x,z};break;}
    }
    if(!anchor)continue;
    const {x,z}=anchor,grade=data.getHeight(x,z),base=survey?grade:entry(i,1),y=Math.min(base,grade)-.35;
    const u=Math.floor(x/sector),v=Math.floor(z/sector),key=u*131072+v;
    if(!buckets.has(key))buckets.set(key,{x:(u+.5)*sector,z:(v+.5)*sector,items:[]});
    buckets.get(key).items.push({x,z,y,height,w,depth,roof:base+height,tone:tones[i%tones.length],
      tile:Math.floor(x/size)*131072+Math.floor(z/size)});
  }
  for(const bucket of buckets.values())bucket.items.sort((a,b)=>b.height-a.height);
  const capacity=quality.ratio>=2?16000:quality.ratio>=1.4?11200:6800;
  const shell=new THREE.MeshLambertMaterial({color:0xffffff});
  shell.onBeforeCompile=shader=>{
    shader.uniforms.cityNight=environment.night;
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 skylineWorld;\nvarying vec3 skylineNormal;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nskylineWorld=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz; skylineNormal=normal;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nuniform float cityNight;\nvarying vec3 skylineWorld;\nvarying vec3 skylineNormal;')
      .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
        vec2 window=vec2(dot(skylineWorld.xz,vec2(abs(skylineNormal.z),abs(skylineNormal.x)))/3.4,skylineWorld.y/3.35);
        vec2 w=abs(fract(window)-.5);
        float lamp=step(.72,fract(sin(dot(floor(window),vec2(33.7,17.3)))*7842.4));
        float unresolved=smoothstep(.19,.71,max(fwidth(window.x),fwidth(window.y)));
        float density=mix(lamp,.26,unresolved);
        float shape=mix(1.-smoothstep(.25,.39,max(w.x,w.y)),.42,unresolved);
        diffuseColor.rgb*=mix(vec3(1.),vec3(.57,.71,.82),shape*(1.-abs(skylineNormal.y)));
        totalEmissiveRadiance+=cityNight*(1.-abs(skylineNormal.y))*density*shape*vec3(.92,.65,.39)*.48;
      `);
  };
  const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),shell,capacity);
  let illumination;
  if(environment.night.value>0||environment.cycling){
    const positions=[],brightness=[];
    for(const bucket of buckets.values()){
      const cells=new Set();
      for(const p of bucket.items){
        const key=Math.floor(p.x/64)*8192+Math.floor(p.z/64);
        if(cells.has(key))continue;
        const sample=Math.abs(Math.sin((p.x+p.z*.34)*.137));
        if(sample<.38)continue;
        cells.add(key);
        positions.push(p.x,p.roof+1.35,p.z);
        brightness.push(.08+sample*.37);
      }
    }
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geometry.setAttribute('brightness',new THREE.Float32BufferAttribute(brightness,1));
    const material=new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,uniforms:{cityNight:environment.night},
      vertexShader:`uniform float cityNight; attribute float brightness; varying float light;
        void main(){
          vec4 view=modelViewMatrix*vec4(position,1.);
          gl_Position=projectionMatrix*view;
          gl_PointSize=clamp(2.8*pow(10000./max(2000.,-view.z),.26),1.6,4.);
          light=cityNight*brightness*smoothstep(80.,420.,-view.z);
        }`,
      fragmentShader:`varying float light;
        void main(){
          float r=length(gl_PointCoord-.5)*2.;
          float halo=1.-smoothstep(.04,1.,r);
          gl_FragColor=vec4(mix(vec3(.89,.47,.24),vec3(1.,.83,.56),halo),halo*light);
          #include <colorspace_fragment>
        }`,
    });
    illumination=new THREE.Points(geometry,material);illumination.visible=false;
    scene.add(illumination);
  }
  const pose=new THREE.Object3D(),color=new THREE.Color(),view=new THREE.Vector3();
  mesh.count=0;mesh.frustumCulled=false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);
  const previousView=new THREE.Vector3();
  let previous=null;
  return (camera,range,known,flying,detailScale)=>{
    if(illumination)illumination.visible=flying;
    let i=0;
    const limit=Math.floor(capacity*detailScale);
    const sectors=[]; const {x,z}=camera.position;
    camera.getWorldDirection(view);
    // Avoid rebuilding and uploading every skyline instance while parked.
    if(previous&&previous.limit===limit&&previous.flying===flying&&
      Math.abs(range-previous.range)<8&&Math.hypot(x-previous.x,z-previous.z)<6&&
      previousView.dot(view)>.998&&known.size===previous.known.size){
      let changed=false;
      for(const key of known)if(!previous.known.has(key)){changed=true;break;}
      if(!changed)return;
    }
    previous={x,z,range,limit,flying,known};
    previousView.copy(view);
    for(const bucket of buckets.values()){
      const distance=Math.hypot(bucket.x-x,bucket.z-z);
      if(distance>range+sector)continue;
      const forward=(bucket.x-x)*view.x+(bucket.z-z)*view.z;
      if(distance>1800&&forward<-.20*distance-920)continue;
      sectors.push({bucket,distance});
    }
    sectors.sort((a,b)=>a.distance-b.distance);
    function nearFootprint(item){
      if(item.near)return item.near;
      const extent=(dx,dz,size)=>{
        let radius=.5;
        for(let offset=1;offset<size*.5;offset++){
          if(data.getCell(item.x+dx*offset,item.z+dz*offset)!==5)break;
          radius=offset+.45;
        }
        return Math.min(size*.5,radius);
      };
      const left=extent(-1,0,item.w),right=extent(1,0,item.w);
      const front=extent(0,-1,item.depth),back=extent(0,1,item.depth);
      return item.near={x:item.x+(right-left)*.5,z:item.z+(back-front)*.5,w:left+right,depth:front+back};
    }
    function draw(item,nearby=false){
      const height=item.roof-item.y;
      const shape=nearby&&!data.leftHandTraffic?nearFootprint(item):item;
      pose.position.set(shape.x,item.y+height*.5,shape.z);
      pose.scale.set(shape.w,height,shape.depth);
      pose.updateMatrix();
      mesh.setMatrixAt(i,pose.matrix);mesh.setColorAt(i++,color.setHex(item.tone));
    }
    const drawn=new Set();
    if(!flying)for(const {bucket,distance} of sectors){
      if(distance>1100||i>=limit)break;
      for(const item of bucket.items){
        if(known.has(item.tile)||Math.hypot(item.x-x,item.z-z)>380)continue;
        draw(item,true);drawn.add(item);
        if(i>=limit)break;
      }
    }
    const allowance=Math.max(2,Math.min(flying?45:20,Math.floor(limit*.46/Math.max(1,sectors.length))));
    for(const {bucket,distance} of sectors){
      if(distance<900||i>=limit*.51)continue;
      let marks=0;
      for(const item of bucket.items){
        if(known.has(item.tile)||drawn.has(item)||item.height<(survey?4:Math.min(30,9+distance*.00075)))continue;
        draw(item);drawn.add(item);
        if(++marks>=allowance||i>=limit*.51)break;
      }
    }
    for(const {bucket,distance} of sectors){
      if(i>=limit)break;
      for(const item of bucket.items){
        if(known.has(item.tile)||drawn.has(item)||
          distance>2850&&item.height<(survey?5:(flying?14:24)+distance*.0007))continue;
        draw(item);
        if(i>=limit)break;
      }
      if(i>=limit)break;
    }
    mesh.count=i;
    if(i){
      mesh.instanceMatrix.clearUpdateRanges();mesh.instanceMatrix.addUpdateRange(0,i*16);mesh.instanceMatrix.needsUpdate=true;
      mesh.instanceColor.clearUpdateRanges();mesh.instanceColor.addUpdateRange(0,i*3);mesh.instanceColor.needsUpdate=true;
    }
  };
}

function makeStreetProps(tile,data,structures,course,debris) {
  if(!tile.markings.length) return null;
  const lamps=[],crossings=[],drains=[];
  const rng=random((tile.x*6823211)^(tile.z*391909));
  for(const [x,z,yaw] of tile.markings) {
    if(rng()<.073&&drains.every(p=>Math.hypot(p.x-x,p.z-z)>15))drains.push({x,z,yaw});
    if(rng()>.31)continue;
    const fX=Math.sin(yaw),fZ=Math.cos(yaw),side=rng()<.5?-1:1;
    let curb=null;
    for(let d=3;d<15;d+=.7) {
      const cx=x+fZ*d*side,cz=z-fX*d*side,surface=data.getCell(cx,cz);
      if(surface===5||surface===0) break;
      if(surface===3){curb={cx,cz,d};break;}
    }
    if(!curb||lamps.some(p=>Math.hypot(p.x-curb.cx,p.z-curb.cz)<27))continue;
    lamps.push({x:curb.cx,z:curb.cz,yaw:yaw+(side>0?Math.PI:0)});
    if(rng()>.17)continue;
    const cx=x+fX*3.8,cz=z+fZ*3.8;
    const strips=[];
    for(let j=-12;j<=12;j++) {
      const u=cx+fZ*j*.8,v=cz-fX*j*.8;
      if(data.getCell(u,v)===2&&data.getCell(u+fX*1.4,v+fZ*1.4)===2)strips.push({x:u,z:v,yaw});
    }
    if(strips.length>=9)crossings.push(...strips);
  }
  if(!lamps.length&&!drains.length) return null;
  const group=new THREE.Group();
  const poles=new THREE.InstancedMesh(structures.pole,structures.post,lamps.length);
  const bulbs=new THREE.InstancedMesh(structures.bulb,structures.light,lamps.length);
  const paint=crossings.length?new THREE.InstancedMesh(structures.stripe,structures.paint,crossings.length):null;
  const iron=drains.length?new THREE.InstancedMesh(structures.manhole,structures.iron,drains.length):null;
  const temp=new THREE.Object3D();
  function move(p,offset=0) {
    temp.position.set(p.x,data.getHeight(p.x,p.z)+offset,p.z);
    temp.rotation.set(0,p.yaw,0);
    temp.updateMatrix();
  }
  const releases=[];
  const hidden=new THREE.Matrix4().makeScale(0,0,0);
  for(const [i,point] of lamps.entries()){
    const key='lamp/'+tile.x+'/'+tile.z+'/'+i;
    move(point);
    const gone=course.brokenProps.has(key);
    poles.setMatrixAt(i,gone?hidden:temp.matrix);bulbs.setMatrixAt(i,gone?hidden:temp.matrix);
    if(gone)continue;
    const base={x:point.x,z:point.z,y:temp.position.y};
    const release=course.addSolid({...point,y:base.y,radius:.174,width:.32,depth:.32,breakable:{kind:'metal',threshold:9.8,mass:94,release(event){
      course.brokenProps.add(key);release();
      debris.breakParts([[poles,i],[bulbs,i]],base,event,94,5);
    }}});
    releases.push(release);
  }
  structures.lamps.sites.add(bulbs);
  group.userData.removeSolids=()=>{structures.lamps.sites.delete(bulbs);releases.forEach(fn=>fn());};
  for(const [i,point] of crossings.entries()){
    move(point,.05);paint.setMatrixAt(i,temp.matrix);
  }
  for(const [i,point] of drains.entries()){
    move(point,.035);iron.setMatrixAt(i,temp.matrix);
  }
  poles.castShadow=true;poles.receiveShadow=true;
  group.add(poles,bulbs);
  if(paint) group.add(paint);
  if(iron) group.add(iron);
  return group;
}

function makeTileTrees(tile,data,quality,mats,course,debris) {
  const rng=random((tile.x*73856093)^(tile.z*19349663));
  const positions=[],size=data.meta.tileSize;
  const n=Math.round(quality.scenery*471);
  for(let i=0;i<n;i++){
    const x=tile.x*size+rng()*size,z=tile.z*size+rng()*size;
    if(data.getCell(x,z)!==4||data.getCell(x+2.8,z)!==4||data.getCell(x,z+2.8)!==4||rng()>.50) continue;
    if(positions.some(p=>(p.x-x)**2+(p.z-z)**2<36)) continue;
    positions.push({x,z,y:data.getHeight(x,z),height:3.4+rng()*6.3,spread:1.10+rng()*1.14});
  }
  if(!positions.length) return null;
  const group=new THREE.Group();
  const wood=new THREE.InstancedMesh(new THREE.CylinderGeometry(.14,.23,1,7),mats.bark,positions.length);
  const foliage=new THREE.IcosahedronGeometry(1,quality.ratio>=2?2:quality.ratio>=1.4?1:0);
  const leafPos=foliage.getAttribute('position');
  for(let i=0;i<leafPos.count;i++){
    const x=leafPos.getX(i),y=leafPos.getY(i),z=leafPos.getZ(i);
    const warp=1+Math.sin(x*7+z*5)*.09+Math.sin(y*12-z*9)*.050;
    leafPos.setXYZ(i,x*warp,y*warp,z*warp);
  }
  foliage.computeVertexNormals();
  const leaves=new THREE.InstancedMesh(foliage,mats.leaves,positions.length*3);
  const temp=new THREE.Object3D();
  const shade=new THREE.Color();
  for(const [i,p] of positions.entries()){
    temp.position.set(p.x,p.y+p.height*.37,p.z);
    temp.scale.set(1,p.height*.74,1);temp.rotation.set(0,0,0);temp.updateMatrix();
    wood.setMatrixAt(i,temp.matrix);
    const species=Math.floor(Math.abs(Math.sin(p.x*.73+p.z*.17))*4)%4;
    for(let j=0;j<3;j++){
      temp.position.set(p.x+Math.sin(j*2.4)*p.spread*.45,p.y+p.height*(.74+j*.09),p.z+Math.cos(j*2.4)*p.spread*.49);
      temp.scale.set(p.spread*1.22,p.spread*(1.03+j*.05),p.spread*1.17);temp.rotation.set(j*.26,rng()*6.28,j*.41);temp.updateMatrix();
      if(species===1||species===2){
        const pine=species===1,k=p.spread*(pine?1.04-.23*j:.62+.09*j);
        temp.position.set(p.x,p.y+p.height*(.51+j*.194),p.z);
        temp.scale.set(k,p.height*(pine?.29:.326),k*.94);temp.rotation.set(0,j*1.9,0);
      }else if(species===3)temp.scale.multiply(new THREE.Vector3(1.12,.71,1.18));
      temp.updateMatrix();leaves.setMatrixAt(i*3+j,temp.matrix);
      leaves.setColorAt(i*3+j,shade.setRGB(.53+rng()*.27,.67+rng()*.29,.46+rng()*.26).multiplyScalar([1,.64,.86,1.18][species]));
    }
  }
  wood.castShadow=true;leaves.castShadow=true;
  wood.receiveShadow=true;leaves.receiveShadow=true;
  group.add(wood,leaves);
  const hidden=new THREE.Matrix4().makeScale(0,0,0);
  const treeParts=[];
  const release=positions.map((p,i)=>{
    const key='tree/'+tile.x+'/'+tile.z+'/'+i;
    const parts=treeParts[i]=[[wood,i],[leaves,i*3],[leaves,i*3+1],[leaves,i*3+2]];
    if(course.brokenProps.has(key)){
      p.broken=true;
      for(const [mesh,index] of parts)mesh.setMatrixAt(index,hidden);
      return ()=>{};
    }
    const mass=80+p.height*15;
    const remove=course.addSolid({x:p.x,z:p.z,width:.51,depth:.51,yaw:0,breakable:{kind:'wood',threshold:8+p.height*.9,mass,release(event){
      course.brokenProps.add(key);remove();
      p.broken=true;debris.breakParts(parts,p,event,mass,p.height);
    }}});
    return remove;
  });
  if(!data.leftHandTraffic)group.userData.detail=()=>{
    delete group.userData.detail;
    treeStand(group,positions,treeParts);
  };
  group.userData.removeSolids=()=>{group.userData.retired=true;release.forEach(fn=>fn());};
  return group;
}
const waterTint=`
  vec3 harborColor(float shoreDepth){
    vec3 deep=vec3(.009,.065,.155);
    vec3 shallows=vec3(.038,.285,.271);
    vec3 sandTint=vec3(.155,.207,.159);
    vec3 water=mix(shallows,deep,smoothstep(1.,15.,shoreDepth));
    return mix(water,sandTint,(1.-smoothstep(.2,3.4,shoreDepth))*.71);
  }
`;

function makeRiver(mood,env,data) {
  const shore=data.shore?new THREE.TextureLoader().load(data.shore):null;
  const m=data.meta;
  const shader=new THREE.ShaderMaterial({
    uniforms:{...ocean,waterSun:{value:new THREE.Vector3()},clock:{value:0},horizon:{value:new THREE.Color(mood.sky[1])},
      wetness:env.wet,nightAmount:env.night,shoreMap:{value:shore},shoreFrame:{value:new THREE.Vector4(m.minX,m.minZ,m.width,m.depth)},
      wakeCenter:{value:new THREE.Vector2()},travel:{value:new THREE.Vector2(0,1)},wakePower:{value:0},
      boatSize:{value:0},onBoat:{value:0},waveScale:{value:0},nearPatch:{value:0},patchActive:{value:0},
      horizonDistance:{value:6500},
      regionalAtlas:{value:null},regionalFrame:{value:new THREE.Vector4()},regionalEnabled:{value:0}},
    side:THREE.DoubleSide,
    defines:{HAS_SHORE:shore?1:0},
    vertexShader:`
      #include <common>
      #include <logdepthbuf_pars_vertex>
      ${waveCode}
      varying float fold;
      varying vec3 vRiver;
      uniform float clock;
      uniform float wetness;
      uniform float nearPatch;
      uniform float waveScale;
      uniform vec2 wakeCenter;
      void main(){
        vRiver=(modelMatrix*vec4(position,1.)).xyz;
        fold=0.;
        if(nearPatch>.5){
          vec2 p=vRiver.xz,q=abs(p-wakeCenter);
          float mask=(1.-freeze)*waveScale*(1.+wetness*.48)*(1.-smoothstep(36.,54.,max(q.x,q.y)));
          vRiver+=breakers(p,clock,fold)*mask;
          fold*=mask;
        }
        gl_Position=projectionMatrix*viewMatrix*vec4(vRiver,1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader:`
      #include <logdepthbuf_pars_fragment>
      varying float fold;
      varying vec3 vRiver;
      ${seaCode}
      uniform vec3 waterSun;
      uniform float clock;
      uniform vec3 horizon;
      uniform float wetness;
      uniform float nightAmount;
      uniform sampler2D shoreMap;
      uniform vec4 shoreFrame;
      uniform vec2 wakeCenter;
      uniform vec2 travel;
      uniform float wakePower;
      uniform float boatSize;
      uniform float onBoat;
      uniform float waveScale;
      uniform float nearPatch;
      uniform float horizonDistance;
      uniform float patchActive;
      ${waterTint}
      vec2 wake(vec2 p,vec2 d,float size,float phase){
        float angle=dot(p,d)*size;
        return d*cos(angle+phase)*(1.-smoothstep(.29,2.3,fwidth(angle)));
      }
      void main(){
        #include <logdepthbuf_fragment>
        vec2 p=vRiver.xz,q=p-wakeCenter;
        float patchExtent=max(abs(q.x),abs(q.y));
        if(patchActive>.5&&((nearPatch<.5&&patchExtent<57.)||(nearPatch>.5&&patchExtent>=57.)))discard;
        vec2 uv=(p-shoreFrame.xy)/shoreFrame.zw;
        float depth=64.;
        #if HAS_SHORE == 1
          if(uv.x>=0.&&uv.y>=0.&&uv.x<=1.&&uv.y<=1.)depth=texture2D(shoreMap,vec2(uv.x,1.-uv.y)).r*63.75;
        #endif
        float range=length(cameraPosition-vRiver);
        vec2 slope=wake(p,vec2(.78,.626),.17,clock*.91)*.091
           +wake(p,vec2(-.48,.876),.33,clock*1.32)*.065
           +wake(p,vec2(.945,-.327),.67,clock*1.77)*.043
           +wake(p,vec2(-.868,-.495),1.46,clock*2.15)*.027;
        slope+=wake(p,vec2(.302,-.953),4.3,clock*6.2)*.018;
        slope+=wake(p,vec2(.215,.977),10.9,clock*12.4)*(.012+wetness*.029);
        slope*=1.-smoothstep(940.,6300.,range);
        float current=sin(dot(p,vec2(.068,.043))+sin(p.y*.038)*1.8-clock*.53);
        float crosswind=sin(dot(p,vec2(.036,-.093))+current*.85-clock*.37);
        float wide=(current*.036+crosswind*.022)*(1.-smoothstep(900.,4200.,range));
        vec3 salt=harborColor(depth);
        float faces=clamp(.98+dot(slope,vec2(1.24,.84))+wide,.67,1.30);
        vec3 viewDir=normalize(cameraPosition-vRiver);
        slope+=swellSlope(p)+rippleSlope(p,clock);
        vec3 normalWave=normalize(vec3(-slope.x,1.,-slope.y));
        float nv=clamp(dot(normalWave,viewDir),0.,1.);
        vec3 reflected=reflect(-viewDir,normalWave);
        float pathLength=max(.0,depth)/sqrt(.44+.56*nv*nv);
        vec3 passLight=exp(-vec3(.31,.122,.077)*pathLength);
        vec3 volume=mix(mix(salt,vec3(.014,.11,.18),.52),salt,passLight);
        vec3 skyLight=mix(horizon,vec3(.06,.29,.67),sqrt(clamp(reflected.y,0.,1.)));
        float edgeFoam=0.;
        vec3 sky=coastalSky(skyLight,reflected,range);
        if(nearPatch>.5)sky=screenWater(vRiver,reflected,slope,sky,volume,passLight,edgeFoam);
        volume+=vec3(.006,.25,.29)*smoothstep(.045,.175,fold)*(.35+.65*max(0.,dot(-viewDir,waterSun)))*(1.-nightAmount);
        vec3 color=mix(volume*faces,sky,.021+.66*pow(1.-nv,5.));
        color+=vec3(1.,.78,.46)*pow(clamp(dot(reflected,waterSun),0.,1.),181.)*1.17*(1.-wetness)*(1.-nightAmount);
        float ripple=sin(depth*.92-clock*1.15+sin(p.x*.095+p.y*.103)*1.32);
        float shoreFoam=exp(-depth*.23)*smoothstep(.72,1.,ripple)*smoothstep(-.29,.74,crosswind)*.47;
        float breaking=edgeFoam+capFoam(p,clock,fold)*(.88+.08*crosswind+.16*wetness);
        float foam=(shoreFoam+breaking)*(1.-smoothstep(260.,1580.,range));
        float along=dot(q,travel),behind=max(0.,-along);
        float across=abs(dot(q,vec2(travel.y,-travel.x)));
        behind=max(0.,behind-boatSize*.36);
        float armDistance=(across-1.02-boatSize*.07-behind*.37)/(.45+behind*.028);
        float arms=exp(-armDistance*armDistance-behind*mix(.078,.037,onBoat))*smoothstep(.6,2.1,behind);
        float wash=exp(-across*.76-behind*mix(.15,.072,onBoat))*smoothstep(.4,2.,behind);
        float bowDistance=(length(vec2(across*1.28,along*.68))-1.76)/.38;
        float bow=exp(-bowDistance*bowDistance)*smoothstep(.2,2.8,along);
        float broken=.41+.35*sin(behind*2.9+p.x*.49+clock*6.)*sin(p.y*2.22-clock*3.);
        float propFoam=wakePower*(arms*broken+wash*.57+bow*.79);
        color=mix(color,vec3(.9,.98,1.),clamp(foam*.92+propFoam,0.,.83));
        if(!gl_FrontFacing)color=mix(color,vec3(.023,.087,.09),.55);
        color*=1.-nightAmount*.56-wetness*.12;
        float fog=smoothstep(horizonDistance*.12,horizonDistance,range);
        float absorption=mix(.37,.97,smoothstep(.6,9.,depth));
        float transmission=(1.-smoothstep(28.,56.,patchExtent))*(1.-smoothstep(.25,.94,1.-abs(normalize(cameraPosition-vRiver).y)));
        float alpha=1.-(1.-absorption)*transmission*nearPatch*(1.-clamp(foam+propFoam,0.,1.));
        gl_FragColor=vec4(mix(mix(color,sheetIce(vRiver.xz)*(1.-nightAmount*.76),freeze),horizon,fog),mix(alpha,1.,freeze));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const flightWater=new THREE.ShaderMaterial({
    uniforms:shader.uniforms,side:THREE.DoubleSide,defines:{HAS_SHORE:shore?1:0},
    vertexShader:`varying vec3 vRiver;
      void main(){
        vRiver=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(vRiver,1.);
      }`,
    fragmentShader:`varying vec3 vRiver;
      uniform float clock;
      uniform float wetness;
      uniform float nightAmount;
      uniform float horizonDistance;
      uniform vec3 horizon;
      uniform sampler2D shoreMap;
      uniform vec4 shoreFrame;
      uniform sampler2D regionalAtlas;
      uniform vec4 regionalFrame;
      uniform float regionalEnabled;
      ${waterTint}
      void main(){
        vec2 p=vRiver.xz;
        vec2 uv=(p-shoreFrame.xy)/shoreFrame.zw;
        bool local=all(greaterThanEqual(uv,vec2(0.)))&&all(lessThanEqual(uv,vec2(1.)));
        float depth=64.;
        #if HAS_SHORE == 1
          if(local)depth=texture2D(shoreMap,vec2(uv.x,1.-uv.y)).r*63.75;
        #endif
        float distanceToCamera=length(cameraPosition-vRiver);
        float swell=sin(dot(p,vec2(.037,.022))+sin(dot(p,vec2(-.012,.015)))*1.8+clock*.42);
        float wind=sin(dot(p,vec2(.015,-.043))+sin(dot(p,vec2(.018,.01)))*1.6-clock*.34);
        float tide=sin(p.x*.0029-p.y*.0042+clock*.056);
        float variation=(swell*.039+wind*.026)*(1.-smoothstep(440.,4400.,distanceToCamera))+tide*.044;
        vec3 waterColor=harborColor(depth);
        float foamLine=sin(depth*.69-clock*.96+wind*.6);
        float wash=(1.-smoothstep(1.3,10.4,depth))*smoothstep(.65,.95,foamLine)*
          smoothstep(-.12,.65,swell)*(1.-smoothstep(360.,4200.,distanceToCamera));
        waterColor=mix(waterColor,vec3(.46,.58,.50),wash*.40);
        float haze=smoothstep(horizonDistance*.15,horizonDistance,distanceToCamera);
        vec3 color=waterColor*(1.+variation)*(1.-nightAmount*.56-wetness*.12);
        if(regionalEnabled>.5&&!local){
          vec2 ruv=(p-regionalFrame.xy)/regionalFrame.zw;
          if(all(greaterThanEqual(ruv,vec2(0.)))&&all(lessThanEqual(ruv,vec2(1.)))){
            vec4 land=texture2D(regionalAtlas,vec2(ruv.x,1.-ruv.y));
            vec2 atlasEdge=min(ruv,1.-ruv);
            vec2 modelEdge=max(-uv,uv-1.)*shoreFrame.zw;
            float fade=smoothstep(.007,.105,min(atlasEdge.x,atlasEdge.y))*smoothstep(0.,1500.,max(modelEdge.x,modelEdge.y));
            color=mix(color,land.rgb*(.84-nightAmount*.60),land.a*fade*smoothstep(95.,175.,cameraPosition.y));
          }
        }
        gl_FragColor=vec4(mix(color,horizon*.84,haze),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const water=new THREE.Mesh(new THREE.PlaneGeometry(240000,240000).rotateX(-Math.PI/2),shader);
  const nearShader=shader.clone();
  nearShader.uniforms={...shader.uniforms,nearPatch:{value:1}};
  nearShader.onBeforeRender=captureSea;
  nearShader.transparent=true;nearShader.depthWrite=false;nearShader.forceSinglePass=true;
  nearShader.polygonOffset=true;
  nearShader.polygonOffsetFactor=-1;
  nearShader.polygonOffsetUnits=-2;
  const nearWater=new THREE.Mesh(new THREE.PlaneGeometry(128,128,96,96).rotateX(-Math.PI/2),nearShader);
  nearWater.visible=false;
  water.frustumCulled=false;
  water.renderOrder=2;
  nearWater.renderOrder=3;
  const river=new THREE.Group();
  river.add(water,nearWater);
  river.userData.shore=shore;
  river.setRegionalAtlas=(bounds,map)=>{
    shader.uniforms.regionalFrame.value.fromArray(bounds);
    shader.uniforms.regionalAtlas.value=map;
    shader.uniforms.regionalEnabled.value=1;
  };
  let previousTime=0,nextSurvey=-1,nearShore=false;
  river.update=(camera,position,time,horizon,state,fogFar)=>{
    const u=shader.uniforms;
    const elapsed=clamp(time-previousTime,0,.15);
    previousTime=time;
    u.clock.value=time;u.horizon.value.copy(horizon);
    water.position.set(camera.x,waterLevel,camera.z);
    const aerial=!!state?.aircraft;
    water.material=aerial?flightWater:shader;
    const depth=state?.waterDepth??0;
    const boating=!!state?.boat;
    if(time>=nextSurvey||time<nextSurvey-.45){
      nextSurvey=time+.38;nearShore=false;
      for(let x=-48;x<=48&&!nearShore;x+=16)for(let z=-48;z<=48;z+=16){
        if(data.getCell(position.x+x,position.z+z,true)===0){nearShore=true;break;}
      }
    }
    nearWater.visible=!aerial&&camera.y-waterLevel<105&&(boating||depth>0||nearShore);
    u.patchActive.value=Number(nearWater.visible);
    if(nearWater.visible)nearWater.position.set(position.x,waterLevel,position.z);
    u.onBoat.value=Number(boating);
    u.waveScale.value=nearWater.visible?(boating?1:.77):0;
    u.boatSize.value=boating?state.length:0;
    u.horizonDistance.value=state?.aircraft?Math.max(620,fogFar*.94):Math.min(6800,Math.max(85,fogFar*.95));
    u.wakeCenter.value.set(position.x,position.z);
    const yaw=(state?.yaw??0)+((state?.v??0)<-.5?Math.PI:0);
    u.travel.value.set(Math.sin(yaw),Math.cos(yaw));
    const speed=Math.abs(state?.v??0);
    const wake=depth>0?clamp(speed*.18+.19*(1-(state?.flood??0)),0,1):0;
    u.wakePower.value=mix(u.wakePower.value,wake,1-Math.exp(-elapsed*11));
  };
  river.userData.materials=[shader,flightWater,nearShader];
  return river;
}

function coastOverview(data,night){
  const {minX,minZ,width,depth}=data.meta;
  const step=32,margin=992,vertices=[],colors=[];
  const sand=new THREE.Color(night?0x68604d:0xae9675),grass=new THREE.Color(night?0x35483c:0x60774b);
  const tone=new THREE.Color();
  for(let z=minZ-margin;z<minZ+depth+margin;z+=step)for(let x=minX-margin;x<minX+width+margin;x+=step){
    if(x>=minX&&x<minX+width&&z>=minZ&&z<minZ+depth)continue;
    const edge=[[x,z],[x+step,z],[x+step,z+step],[x,z+step]];
    if(edge.every(([a,b])=>data.getCell(a,b)===0))continue;
    for(const i of [0,2,1,0,3,2]){
      const [px,pz]=edge[i],y=data.getHeight(px,pz);
      vertices.push(px,y-.071,pz);
      const type=data.getCell(px,pz);
      tone.copy(type===6||type===0?sand:grass);
      tone.multiplyScalar(.96+Math.sin(px*.035)*Math.cos(pz*.041)*.052);
      colors.push(tone.r,tone.g,tone.b);
    }
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geometry.computeVertexNormals();
  return new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({vertexColors:true,roughness:.97}));
}

export async function makeCityLandscape(scene,renderer,course,quality,options) {
  const data=course.data,{meta}=data;
  const night=options.daylight==='night';
  const day=options.daylight==='day';
  const mood=night?{sky:[0x101e39,0x456580,0xb4d3f5],sun:[.34,.40,-.75]}:day?
    {sky:[0x2577c5,0xb1e5ef,0xfffaf1],sun:[-.37,.91,.29]}:{sky:[0x515f99,0xf39994,0xffbd8c],sun:[-.64,.37,.62]};
  const cycling=options.daylight==='cycle';
  const environment={wet:{value:0},snow:{value:0},night:{value:night?1:0},clock:{value:0},cycling};
  const aerial=data.aerial?await loadAerialTexture(data.aerial,renderer).catch(error=>{
    console.warn('Could not load the New York aerial image',error);
    return null;
  }):null;
  const overview=data.overview?await loadAerialTexture(data.overview,renderer).catch(()=>null):null;
  const flightView={value:0};
  let snowSource=null;
  let reflections=makeEnvironment(renderer,mood.sky,night);
  scene.environment=reflections.texture;
  const baseFog=new THREE.Color(mood.sky[1]),wetFog=new THREE.Color(night?0x334c60:0x8c999f),denseFog=new THREE.Color(night?0x64717c:0xb1bbc2);
  scene.background=baseFog.clone();
  scene.fog=new THREE.Fog(baseFog,40,2450);
  const {sky,uni}=makeSky(mood,quality,night,14300);
  const dayHorizon=new THREE.Color(0xb1e5ef),duskHorizon=new THREE.Color(0xf18d97),nightHorizon=new THREE.Color(0x29394f);
  const daySky=new THREE.Color(0x2577c5),nightSky=new THREE.Color(0x0b142c);
  const noonSun=new THREE.Color(1,.96,.88),eveningSun=new THREE.Color(0xffa269);
  const river=makeRiver(mood,environment,data);
  river.visible=!data.readBuildings||data.edgeCoast;
  const debris=makeDebris(scene,data.getHeight);
  const updateSkyline=makeSkyline(scene,data,quality,environment);
  const sun=new THREE.DirectionalLight(mood.sky[2],day?3.55:2.7);
  if(day){sun.color.copy(noonSun);uni.lightColor.value.copy(noonSun);}
  const sunlight=new THREE.Vector3(...mood.sun).normalize().multiplyScalar(490);
  sun.castShadow=true;
  sun.shadow.mapSize.set(quality.shadow,quality.shadow);
  Object.assign(sun.shadow.camera,{left:-91,right:91,top:91,bottom:-91,near:8,far:995});
  sun.shadow.normalBias=.085;sun.shadow.radius=1.15;sun.shadow.bias=-.00017;
  const fill=new THREE.HemisphereLight(night?0x9bb3ea:0xc7e3ff,night?0x302a37:0x8b7666,night?.76:1.65);
  const coverage=!data.leftHandTraffic&&aerial?{
    columns:Math.ceil(meta.width/meta.tileSize),rows:Math.ceil(meta.depth/meta.tileSize),
    x:Math.floor(meta.minX/meta.tileSize),z:Math.floor(meta.minZ/meta.tileSize),
  }:null;
  if(coverage){
    coverage.pixels=new Uint8Array(coverage.columns*coverage.rows);
    coverage.texture=new THREE.DataTexture(coverage.pixels,coverage.columns,coverage.rows,THREE.RedFormat);
    coverage.texture.needsUpdate=true;
  }
  const distant=makeAerialTerrain(data,aerial??overview,environment.wet,environment.night,waterLevel,coverage,environment.snow);
  if(data.edgeCoast)distant.add(coastOverview(data,night));
  scene.add(sky,river,sun,sun.target,fill,distant);
  const textures=cityRoadTextures(renderer,!!data.leftHandTraffic);
  const mats={
    buildings:buildingMaterial(environment,textures,aerial,meta,!!data.leftHandTraffic),
    mark:new THREE.MeshStandardMaterial({color:0xc0aa6a,roughness:.81,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}),
    whiteMark:new THREE.MeshStandardMaterial({color:0xd4d7d6,roughness:.82,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}),
    curb:new THREE.MeshStandardMaterial({color:0xb4a895,roughness:.9,side:THREE.DoubleSide}),
    bark:new THREE.MeshStandardMaterial({color:0x5e5040,roughness:1}),
    leaves:new THREE.MeshStandardMaterial({color:0x52643a,roughness:.92}),
  };
  const postParts=[
    new THREE.CylinderGeometry(.056,.105,7,9).translate(0,3.5,0),
    new THREE.CylinderGeometry(.036,.047,1.8,8).rotateZ(Math.PI/2).translate(.9,6.90,0),
    new THREE.BoxGeometry(.45,.115,.24).translate(1.75,6.88,0),
  ];
  const structures={
    lamps:lampPool(scene),
    pole:mergeGeometries(postParts),
    bulb:new THREE.BoxGeometry(.30,.026,.13).translate(1.78,6.817,0),
    stripe:new THREE.PlaneGeometry(.45,2.8).rotateX(-Math.PI/2),
    manhole:new THREE.CylinderGeometry(.35,.38,.029,18),
    post:new THREE.MeshStandardMaterial({color:0x37434a,roughness:.58,metalness:.73}),
    light:new THREE.MeshStandardMaterial({color:0xffd2a3,emissive:0xffbc7e,emissiveIntensity:night?1.55:.05,roughness:.28}),
    paint:new THREE.MeshStandardMaterial({color:0xc4c4bd,roughness:.76,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1}),
    iron:new THREE.MeshStandardMaterial({color:0x3c3b38,metalness:.66,roughness:.67}),
  };
  structures.bulb.computeBoundingSphere();
  for(const geometry of postParts)geometry.dispose();
  const controller=new AbortController();
  let failedTiles=0,active=0,isDisposed=false,pumpTime=-1,lastTime=0,lastFlightMode=false,lastCoarseFlight=false;
  let detailScale=1,lastDetailChange=-Infinity;
  let region,regionRequested=false;
  const entries=new Map(meta.tiles.map(tile=>[tile.x*131072+tile.z,{tile,group:null,task:null,complete:false,failures:0,retryAt:0,distance:Infinity}]));
  const resident=new Set();
  function tilesNear(position,range){
    const size=meta.tileSize,near=[];
    const minX=Math.floor((position.x-range)/size),maxX=Math.floor((position.x+range)/size);
    const minZ=Math.floor((position.z-range)/size),maxZ=Math.floor((position.z+range)/size);
    for(let x=minX;x<=maxX;x++)for(let z=minZ;z<=maxZ;z++){
      const item=entries.get(x*131072+z);
      if(!item)continue;
      updateDistance(item,position);
      if(item.distance<range)near.push(item);
    }
    return near;
  }
  function setCoverage(item,visible){
    if(!coverage)return;
    const {x,z}=item.tile;
    const u=x-coverage.x,v=z-coverage.z,value=visible?255:0;
    if(u<0||v<0||u>=coverage.columns||v>=coverage.rows)return;
    const offset=v*coverage.columns+u;
    if(coverage.pixels[offset]===value)return;
    coverage.pixels[offset]=value;
    coverage.texture.needsUpdate=true;
  }
  const signBuildings=storefronts(data,night);
  function releaseBuilding(mesh) {
    mesh?.traverse(node=>{node.userData.release?.();node.geometry?.dispose();});
  }
  function retryBuilding(item) {
    failedTiles++;
    item.failures++;
    item.retryAt=performance.now()+1000*2**Math.min(5,item.failures-1);
  }
  // During play, spread decoding, parcel filling and GPU buffer creation
  // across frames. Starting/teleporting still awaits the complete 3x3 area.
  let sliceStart=0;
  function yieldFrame(){
    if(performance.now()-sliceStart<2.6)return;
    return new Promise(resolve=>requestAnimationFrame(()=>{sliceStart=performance.now();resolve();}));
  }
  function load(item,streaming=false) {
    if(item.task)return item.task;
    if(item.complete||isDisposed)return Promise.resolve();
    active++;
    const task=(async()=>{
      const district=data.readDistrict?.(item.tile);
      if(!item.group){
        const group=new THREE.Group();
        item.ground=groundGeometry(item.tile,data,quality,textures,environment,aerial,flightView,district);
        group.add(item.ground);
        item.group=group;
        resident.add(item);
        scene.add(group);
        setCoverage(item,item.ground.visible&&group.visible);
        if(streaming){await yieldFrame();if(isDisposed||item.group!==group)return;}
        const lines=makeMarkings(item.tile,data,[mats.mark,mats.whiteMark]);
        if(lines){item.lines=lines;group.add(lines);}
        if(streaming){await yieldFrame();if(isDisposed||item.group!==group)return;}
        const trees=makeTileTrees(item.tile,data,quality,mats,course,debris);
        if(trees){item.trees=trees;group.add(trees);}
        if(streaming){await yieldFrame();if(isDisposed||item.group!==group)return;}
        const props=makeStreetProps(item.tile,data,structures,course,debris);
        if(props){item.props=props;group.add(props);}
        if(streaming){await yieldFrame();if(isDisposed||item.group!==group)return;}
        const curbs=makeCurbs(item.tile,data,mats.curb);
        if(curbs){item.curb=curbs;group.add(curbs);}
      }
      const group=item.group;
      const {mesh,surveyed,footprint}=await buildingsForTile(item.tile,data,mats.buildings,controller.signal,!item.buildings,district,streaming===true?yieldFrame:null);
      if(isDisposed||item.group!==group){releaseBuilding(mesh);return;}
      if(footprint&&data.buildingMasks){
        const key=item.tile.x*131072+item.tile.z;
        data.buildingMasks.set(key,footprint);
        group.userData.release=()=>{if(data.buildingMasks.get(key)===footprint)data.buildingMasks.delete(key);};
      }
      if(surveyed&&!mesh&&item.buildings){
        if(!data.leftHandTraffic)releaseDoorways(item.tile,data);
        group.remove(item.buildings);releaseBuilding(item.buildings);item.buildings=null;
      }
      if(mesh){
        if(item.buildings){
          group.remove(item.buildings);
          releaseBuilding(item.buildings);
        }
        item.buildings=mesh;
        group.add(mesh);
        try{signBuildings(mesh,item.tile);}
        catch(error){console.warn('Could not mount storefronts for tile',item.tile.x,item.tile.z,error);}
      }
      item.complete=surveyed;
      if(surveyed){item.failures=0;item.retryAt=0;}
      else retryBuilding(item);
      pumpTime=-1;
    })().catch(error=>{
      if(error.name!=='AbortError'){
        retryBuilding(item);
        console.warn('New York district tile failed',item.tile.x,item.tile.z,error);
      }
    }).finally(()=>{active--;item.task=null;});
    item.task=task;
    return task;
  }
  const updateDistance=(item,pos)=>{
    const {x,z}=item.tile,size=meta.tileSize;
    item.distance=Math.hypot((x+.5)*size-pos.x,(z+.5)*size-pos.z);
  };
  function surrounding(position) {
    const nearby=tilesNear(position,meta.tileSize*4);
    return nearby.sort((a,b)=>a.distance-b.distance).slice(0,9);
  }
  const origin=course.spawn();
  const services=cityServices(scene,course,night);
  const highways=addHighwayFurniture(scene,course,night,services.garages);
  const streetSigns=addStreetSigns(scene,data,night);
  const railroad=addElevatedRail(scene,course,data.rail,night);
  const marinaMotion=data.leftHandTraffic?null:makeMarinas(scene,data,waterLevel);
  const airportTraffic=makeAirports(scene,course);
  makeBridgeProps(scene,course);
  const nearby=surrounding(origin);
  const [airports]=await Promise.all([airportTraffic,...nearby.map(load)]);
  if(!nearby[0]?.group)await Promise.all(nearby.filter(item=>!item.group).map(load));
  if(!nearby[0]?.group) {
    controller.abort();
    throw new Error('Could not load the starting district');
  }

  function update(camera,carPosition,clock,rain,fog,vehicle,flightTime=clock,frameRate=0) {
    const flying=vehicle?.aircraft===true;
    const detailNow=performance.now();
    if(!flying&&frameRate>0&&detailNow-lastDetailChange>620){
      const next=frameRate<22?Math.max(frameRate<16?.31:.43,detailScale-.23):frameRate>29?Math.min(1,detailScale+.04):detailScale;
      if(next!==detailScale){detailScale=next;lastDetailChange=detailNow;}
    }
    if(flying&&meta.regionBounds&&!regionRequested){
      regionRequested=true;
      loadAerialTexture(mapFile('region.webp'),renderer).then(map=>{
        if(isDisposed){map.dispose();return;}
        region=map;
        river.setRegionalAtlas(meta.regionBounds,map);
      }).catch(error=>console.warn('Surrounding aerial imagery is unavailable',error));
    }
    const surveyView=flying&&vehicle.surveyView;
    const altitude=flying?Math.max(0,vehicle.y-vehicle.ground):0;
    const distantFlight=flying&&(altitude>55||surveyView);
    distant.visible=!!coverage||distantFlight;
    const coarseFlight=distantFlight&&(altitude>(quality.performance?450:1150)||surveyView);
    if(flying!==lastFlightMode||coarseFlight!==lastCoarseFlight){
      lastFlightMode=flying;lastCoarseFlight=coarseFlight;pumpTime=-1;
    }
    flightView.value=flying?1:0;
    environment.clock.value=clock;
    environment.snow.value=snowSource?.value??0;
    sky.position.copy(camera.position);
    sky.scale.setScalar(flying?3.85:1);
    sky.visible=!surveyView;
    uni.airPass.value=!!camera.userData.cloudFlight;
    uni.clock.value=clock;
    if(cycling){
      const light=cycleLight(clock);
      environment.night.value=1-light.day;
      baseFog.copy(nightHorizon).lerp(dayHorizon,light.day).lerp(duskHorizon,light.twilight*.81);
      uni.night.value=environment.night.value;
      uni.sunDir.value.set(Math.cos(light.angle),Math.max(.06,Math.sin(light.angle)),.36).normalize();
      sunlight.copy(uni.sunDir.value).multiplyScalar(490);
      sun.color.copy(noonSun).lerp(eveningSun,light.twilight);
      uni.lightColor.value.copy(sun.color);
    }
    uni.storm.value=clamp(rain*.95+fog*.44,0,1);
    if(camera.userData.cloudFlight){
      (camera.userData.airOrigin??=new THREE.Vector3()).copy(camera.position);
      camera.userData.airSun=uni.sunDir.value;
      (camera.userData.airWeather??=new THREE.Vector4()).set(clock,uni.storm.value,uni.night.value,1-THREE.MathUtils.smoothstep(uni.sunDir.value.y,.08,.38));
    }
    const lowFog=clamp(fog*1.10,0,1);
    const airFog=lowFog*(1-THREE.MathUtils.smoothstep(camera.position.y,160,970));
    uni.mist.value=airFog;
    uni.horizon.value.copy(baseFog).lerp(wetFog,rain*.78).lerp(denseFog,airFog*.91);
    if(cycling)uni.zenith.value.copy(nightSky).lerp(daySky,1-environment.night.value);
    else uni.zenith.value.set(mood.sky[0]);
    uni.zenith.value.lerp(wetFog,rain*.45).lerp(denseFog,airFog*.46);
    scene.background.copy(surveyView?wetFog:uni.horizon.value);
    const haze=clamp(rain*.55+airFog*.94,0,1);
    scene.fog.near=mix(flying?mix(4500,680,haze):mix(120,12,haze),8,airFog);
    const horizonRange=quality.ratio>=2?7900:quality.ratio>=1.4?6500:4900;
    const distanceScale=viewDistances[options.viewDistance]??1;
    scene.fog.far=(flying?mix(night?47500:62000,29000,haze):mix(night?horizonRange*.93:horizonRange,1500,haze)*(.70+.30*detailScale))*distanceScale;
    scene.fog.far=mix(scene.fog.far,flying?560:240,airFog**.72);
    if(surveyView){scene.fog.near=camera.position.y*.96;scene.fog.far=camera.far*1.46;}
    scene.fog.color.copy(uni.horizon.value);
    const darkness=environment.night.value;
    const noon=day?1:cycling?THREE.MathUtils.smoothstep(uni.sunDir.value.y,.22,.85):0;
    sun.intensity=mix(mix(3.48,10,noon),.52,darkness)*(1-rain*.69-fog*.23);
    fill.intensity=mix(1.81,.72,darkness)*(1-rain*.29);
    const gold=4*darkness*(1-darkness)*(1-haze);
    fill.color.setRGB(.28-.15*darkness,.34-.17*darkness,.44-.12*darkness);
    fill.groundColor.setRGB(.55-.46*darkness+.22*gold,.44-.38*darkness+.056*gold,.30-.23*darkness);
    structures.light.emissiveIntensity=.05+4*dusk(darkness);
    structures.lamps.update(carPosition,clock,darkness);
    river.userData.materials[0].uniforms.waterSun.value.copy(sunlight).normalize();
    sun.target.position.copy(carPosition);
    sun.position.copy(carPosition).add(sunlight);
    river.update(camera.position,carPosition,clock,uni.horizon.value,vehicle,scene.fog.far);
    airports.update(carPosition,flightTime,environment.wet.value,vehicle?.aircraft?vehicle:null);
    railroad.update(carPosition,flightTime);
    streamStock(scene,camera.position,camera);
    if(!flying||altitude<45)streetSigns(carPosition);
    marinaMotion?.(clock,environment.wet.value);
    const elapsed=clamp(clock-lastTime,0,.13);
    lastTime=clock;
    debris.update(elapsed);
    environment.wet.value=mix(environment.wet.value,rain,1-Math.exp(-elapsed*(rain>.12?.43:.074)));
    if(clock<pumpTime||clock-pumpTime>.28) {
      pumpTime=clock;
      const visible=[],known=new Set();
      const rich=quality.ratio>=2,high=quality.ratio>=1.4;
      const altitude=flying?vehicle.y-vehicle.ground:0;
      const viewScale=flying?1:quality.performance?Math.min(.56,detailScale):detailScale;
      const detailedRange=(flying?(rich?1820:high?1350:950):rich?2550:high?1580:970)*viewScale*distanceScale;
      const retryTime=performance.now();
      const loadRange=Math.min(detailedRange,Math.max(1450,scene.fog.far+330));
      const empty=coarseFlight?[]:tilesNear(carPosition,loadRange).filter(item=>
        !item.complete&&!item.task&&item.retryAt<=retryTime);
      const detailedGround=!distantFlight||!(aerial||overview);
      for(const item of resident) {
        updateDistance(item,carPosition);
        if(item.group) {
          item.group.visible=item.distance<Math.min(detailedRange+720*viewScale,scene.fog.far+430*viewScale);
          if(item.group.visible&&!coarseFlight)visible.push(item);
          item.ground.visible=detailedGround;
          setCoverage(item,item.group.visible&&detailedGround);
          if(item.lines)item.lines.visible=item.ground.visible&&(!flying||altitude<43);
          const streetLevel=!flying||altitude<55;
          if(streetLevel&&item.distance<110&&!item.details){
            item.details=new THREE.Group();
            item.group.add(item.details);
            streetDetails(item.tile,data,item.details,course);
          }
          if(item.details)item.details.visible=streetLevel&&item.distance<165;
          if(item.curb)item.curb.visible=streetLevel&&item.distance<(rich?730:high?540:370)*viewScale;
          if(item.trees&&streetLevel&&item.distance<145)item.trees.userData.detail?.();
          if(item.trees)item.trees.visible=(!flying||altitude<120)&&item.distance<(rich?1120:high?760:490)*viewScale;
          if(item.props)item.props.visible=streetLevel&&item.distance<(rich?860:high?570:420)*viewScale;
          if(coarseFlight&&item.buildings)item.buildings.visible=false;
          if(!item.task&&item.distance>detailedRange+1200) {
            setCoverage(item,false);
            resident.delete(item);
            if(item.trees)item.trees.userData.retired=true;
            if(item.details){item.details.userData.retired=true;item.details.removeFromParent();item.details=null;}
            if(!data.leftHandTraffic)releaseDoorways(item.tile,data);
            item.group.traverse(o=>{
              o.userData.removeSolids?.();
              o.userData.release?.();
              if(!o.userData.cityTree)o.geometry?.dispose();
              if(o.isInstancedMesh)o.dispose();
              if(o.material?.userData.terrainMask){o.material.userData.terrainMask.dispose();o.material.dispose();}
            });
            scene.remove(item.group);
            item.group=null;item.ground=null;item.lines=null;item.curb=null;item.trees=null;item.props=null;item.buildings=null;
            item.complete=false;item.failures=0;item.retryAt=0;
          }
        }
      }
      visible.sort((a,b)=>a.distance-b.distance);
      let faces=0;
      const budget=(flying?(rich?215000:high?130000:62000):rich?335000:high?166000:73000)*viewScale;
      for(const item of visible){
        const cost=item.tile.faces;
        const detailed=item.distance<295||faces+cost<=budget;
        if(item.buildings){
          item.buildings.visible=detailed;
          item.buildings.castShadow=(!flying||altitude<90)&&item.distance<940*viewScale;
        }
        if(detailed&&item.buildings){faces+=cost;known.add(item.tile.x*131072+item.tile.z);}
      }
      const yaw=vehicle?.yaw??0,lead=Math.min(540,Math.max(0,vehicle?.v??0)*4);
      const nextX=carPosition.x+Math.sin(yaw)*lead,nextZ=carPosition.z+Math.cos(yaw)*lead;
      const priority=({tile})=>Math.hypot((tile.x+.5)*meta.tileSize-nextX,(tile.z+.5)*meta.tileSize-nextZ);
      empty.sort((a,b)=>Number(b.distance<295)-Number(a.distance<295)||priority(a)-priority(b));
      if(empty.length&&active<1)load(empty[0],true);
      updateSkyline(camera,flying?Math.min(72000,scene.fog.far):scene.fog.far,known,flying,viewScale);
    }
  }
  function dispose() {
    isDisposed=true;resetStock(scene);
    for(const item of resident)item.details?.removeFromParent();
    controller.abort();
    coverage?.texture.dispose();
    if(!data.leftHandTraffic)for(const item of resident)releaseDoorways(item.tile,data);
    for(const item of resident) item.group?.traverse(o=>{o.userData.removeSolids?.();o.userData.release?.();o.material?.userData?.terrainMask?.dispose();});
    for(const tex of Object.values(textures)) tex.dispose();
    for(const mat of Object.values(mats)) mat.dispose();
    for(const resource of Object.values(structures)) resource.dispose();
    river.userData.shore?.dispose();
    region?.dispose();
    for(const material of river.userData.materials)material.dispose();
    aerial?.dispose();
    overview?.dispose();
    highways.dispose();
    debris.dispose();
    services.dispose();
    reflections.dispose();
  }
  async function prepare(position) {
    const neighbors=surrounding(position);
    await Promise.all(neighbors.map(load));
    if(isDisposed)return;
    if(!neighbors[0]?.group)throw new Error('Could not load the requested district');
    pumpTime=-1;
  }
  return {railroad,update,dispose,prepare,services,airports,restoreGraphics(){
    reflections.dispose();reflections=makeEnvironment(renderer,mood.sky,night);scene.environment=reflections.texture;
  },setSnow(amount){snowSource=amount;},get night(){return environment.night.value>.48;},get wetness(){return environment.wet.value;},
    get missing(){return failedTiles;},get loaded(){return resident.size;}};
}
