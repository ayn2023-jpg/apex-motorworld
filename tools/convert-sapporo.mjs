import {readdir,readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {deflateSync,gzipSync} from 'node:zlib';
import {textureIndex,detailedBuilding} from './citygml-appearance.mjs';
import {photoAtlases} from './photo-atlas.mjs';

const [source,destination]=process.argv.slice(2,4).map(p=>resolve(p));
const regions=JSON.parse(await readFile(new URL('./japan-regions.json',import.meta.url),'utf8'));
const region=regions.find(r=>r.id===(process.argv[4]??'sapporo'));
if(!region)throw new Error('Unknown Japan region');
const size=320,extent=region.extent,resolution=2,side=extent*2/resolution;
const origin=region.center,latScale=111132,lonScale=111320*Math.cos(origin[0]*Math.PI/180);
const grid=new Uint8Array(side*side).fill(region.id==='sarabetsu'?4:1);
const heightStep=40,hs=extent*2/heightStep+1;
const heightSum=new Float64Array(hs*hs),heightCount=new Uint16Array(hs*hs);
const buildings=[],roads=[],landuse=[];
const toLocal=([lat,lon,y])=>[(lon-origin[1])*lonScale,(origin[0]-lat)*latScale,y];
const within=(x,z)=>x>=-extent&&z>=-extent&&x<extent&&z<extent;
function elevation(x,z,y){
  if(!within(x,z)||!Number.isFinite(y)||y< -4||y>1800||(region.id==='sapporo'&&y<7))return;
  const u=Math.round((x+extent)/heightStep),v=Math.round((z+extent)/heightStep),k=v*hs+u;
  if(heightCount[k]<60000){heightCount[k]++;heightSum[k]+=y;}
}
async function list(dir){
  const files=[];
  for(const item of await readdir(dir,{withFileTypes:true})){
    const path=resolve(dir,item.name);
    if(item.isDirectory())files.push(...await list(path));
    else if(/_(?:bldg|tran|dem|luse|wtr)_.*\.gml$/i.test(item.name))files.push(path);
  }
  return files;
}
function rings(text){
  const result=[];
  for(const match of text.matchAll(/<gml:posList\b[^>]*>([^<]+)<\/gml:posList>/g)){
    const ordinates=match[1].trim().split(/\s+/).map(Number);
    const first=ordinates.slice(0,3);
    if(Math.abs(first[0]-origin[0])>.6||Math.abs(first[1]-origin[1])>.6||ordinates.length%3)continue;
    const points=[];
    for(let i=0;i<ordinates.length;i+=3)points.push(toLocal(ordinates.slice(i,i+3)));
    if(points.length>=3)result.push(points);
  }
  return result;
}
function polygonArea(points){
  let area=0;
  for(let i=0;i<points.length;i++){
    const a=points[i],b=points[(i+1)%points.length];
    area+=a[0]*b[1]-a[1]*b[0];
  }
  return Math.abs(area)/2;
}
function center(points){
  return [0,1].map(axis=>points.reduce((total,p)=>total+p[axis],0)/points.length);
}
function raster(points,kind){
  const min=Math.max(0,Math.floor((Math.min(...points.map(p=>p[1]))+extent)/resolution));
  const max=Math.min(side-1,Math.floor((Math.max(...points.map(p=>p[1]))+extent)/resolution));
  for(let row=min;row<=max;row++){
    const z=(row+.5)*resolution-extent,cross=[];
    for(let i=0;i<points.length;i++){
      const a=points[i],b=points[(i+1)%points.length];
      if((a[1]>z)!==(b[1]>z))cross.push((b[0]-a[0])*(z-a[1])/(b[1]-a[1])+a[0]);
    }
    cross.sort((a,b)=>a-b);
    for(let j=0;j+1<cross.length;j+=2){
      const lo=Math.max(0,Math.ceil((cross[j]+extent)/resolution-.5));
      const hi=Math.min(side-1,Math.floor((cross[j+1]+extent)/resolution-.5));
      for(let col=lo;col<=hi;col++)grid[row*side+col]=kind;
    }
  }
}
for(const path of await list(source)){
  const xml=await readFile(path,'utf8');
  if(path.includes('_luse_')||path.includes('_wtr_')){
    for(const entry of xml.matchAll(/<(?:luse:LandUse|wtr:WaterBody)(?=[\s>])[\s\S]*?<\/(?:luse:LandUse|wtr:WaterBody)>/g)){
      const text=entry[0],code=Number(text.match(/<luse:class\b[^>]*>(\d+)</)?.[1]);
      const kind=text.startsWith('<wtr:')||code===204?10:[201,202,203,205,217,220,260].includes(code)?4:0;
      if(!kind)continue;
      for(const r of rings(text))if(r.some(([x,z])=>within(x,z)))landuse.push([r,kind]);
    }
    continue;
  }
  if(path.includes('_dem_')){
    for(const match of xml.matchAll(/<gml:posList\b[^>]*>([^<]+)<\/gml:posList>/g)){
      const parts=match[1].trim().split(/\s+/).map(Number);
      for(let i=0;i+2<parts.length;i+=3){
        if(Math.abs(parts[i]-origin[0])>.6||Math.abs(parts[i+1]-origin[1])>.6)continue;
        const [x,z,y]=toLocal(parts.slice(i,i+3));
        elevation(x,z,y);
      }
    }
    continue;
  }
  if(path.includes('_tran_')){
    for(const points of rings(xml)){
      const [x,z]=center(points),area=polygonArea(points);
      if(within(x,z)&&area>12&&area<130000){
        roads.push(points);
        const y=points.reduce((sum,p)=>sum+p[2],0)/points.length;
        if(Math.abs(y)>1)elevation(x,z,y);
      }
    }
    continue;
  }
  const textureRefs=textureIndex(xml,path);
  for(const match of xml.matchAll(/<bldg:Building(?=[\s>])[\s\S]*?<\/bldg:Building>/g)){
    const geo=match[0];
    const lod=geo.match(/<bldg:lod1Solid\b[\s\S]*?<\/bldg:lod1Solid>/)?.[0]??geo;
    const faces=rings(lod);
    const candidate=faces.filter(p=>Math.max(...p.map(a=>a[2]))-Math.min(...p.map(a=>a[2]))<1.3)
      .map(p=>({p,area:polygonArea(p)})).sort((a,b)=>b.area-a.area)[0];
    if(!candidate||candidate.area<10||candidate.area>120000)continue;
    const [x,z]=center(candidate.p);
    if(!within(x,z))continue;
    const points=faces.flat();
    const altitude=points.reduce((pair,p)=>[Math.min(pair[0],p[2]),Math.max(pair[1],p[2])],[Infinity,-Infinity]);
    const measured=Number(geo.match(/<bldg:measuredHeight[^>]*>([^<]+)/)?.[1]);
    elevation(x,z,altitude[0]);
    const height=Math.min(190,Math.max(3,measured||altitude[1]-altitude[0]||6));
    const footprint=candidate.p.map(p=>p.slice(0,2));
    if(footprint[0].every((v,i)=>v===footprint.at(-1)[i]))footprint.pop();
    if(footprint.length>=3){
      const detailed=detailedBuilding(geo,textureRefs,toLocal);
      buildings.push({x,z,height,footprint,detailed,base:altitude[0]});
    }
  }
}
if(buildings.length<35||roads.length<12)throw new Error(`Insufficient ${region.name} data: ${buildings.length} buildings and ${roads.length} roads`);
const park=[[-1450,649],[-52,570],[-50,657],[-1441,731]];
for(const [ring,kind] of landuse)raster(ring,kind);
if(region.id==='sapporo')raster(park,4);
for(const road of roads)raster(road,2);
for(const b of buildings)raster(b.footprint,5);
let heights=Array.from(heightSum,(sum,i)=>heightCount[i]?sum/heightCount[i]:null);
for(let pass=0;pass<hs;pass++){
  const changes=[];
  for(let i=0;i<heights.length;i++){
    if(heights[i]!==null)continue;
    const adjacent=[i-hs,i+hs,...(i%hs?[i-1]:[]),...(i%hs<hs-1?[i+1]:[])].map(k=>heights[k]).filter(v=>v!=null);
    if(adjacent.length)changes.push([i,adjacent.reduce((a,b)=>a+b,0)/adjacent.length]);
  }
  if(!changes.length)break;
  for(const [i,v] of changes)heights[i]=v;
}
for(let pass=0;pass<4;pass++){
  const before=heights;
  heights=before.map((h,i)=>{
    const u=i%hs,v=Math.floor(i/hs);
    let sum=(h??18)*4,weight=4;
    for(let a=-2;a<=2;a++)for(let b=-2;b<=2;b++){
      if(!a&&!b||u+a<0||u+a>=hs||v+b<0||v+b>=hs)continue;
      const w=1/(a*a+b*b);
      sum+=(before[i+b*hs+a]??18)*w;weight+=w;
    }
    return sum/weight;
  });
}
const tiles=new Map();
for(let z=-extent/size;z<extent/size;z++)for(let x=-extent/size;x<extent/size;x++){
  tiles.set(`${x}_${z}`,{x,z,buildings:[],markings:[],trees:[],faces:0});
}
const round=n=>Math.round(n*20)/20;
const atlasJobs=[];
let polygons=0,texturedFaces=0;
for(const {x,z,footprint,height,detailed,base} of buildings){
  const tile=tiles.get(`${Math.floor(x/size)}_${Math.floor(z/size)}`);
  const xyz=detailed.flatMap(face=>face.xyz.map(round));
  const index=tile.buildings.length;
  tile.buildings.push([height,footprint.map(point=>point.map(round)),round(base),xyz]);
  tile.faces+=xyz.length?xyz.length/9:footprint.length*3-2;
  polygons+=detailed.length;
  if(detailed.some(face=>face.path)){
    tile.textures??=[];
    for(const face of detailed)if(face.path)tile.textures.push({index,x,z,...face});
  }
}
const getCell=(x,z)=>within(x,z)?grid[Math.floor((z+extent)/resolution)*side+Math.floor((x+extent)/resolution)]:0;
const points=[],edges=[],intersections=new Map(),edgeKeys=new Set();
function junction(x,z){
  const u=Math.floor(x/10),v=Math.floor(z/10);
  for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++){
    for(const id of intersections.get(`${u+i},${v+j}`)??[]){
      if(Math.hypot(x-points[id][0],z-points[id][1])<8)return id;
    }
  }
  const id=points.length,key=`${u},${v}`;
  points.push([x,z]);
  if(!intersections.has(key))intersections.set(key,[]);
  intersections.get(key).push(id);
  return id;
}
for(const footprint of roads){
  const [x,z]=center(footprint);
  let xx=0,xz=0,zz=0;
  for(const [px,pz] of footprint){xx+=(px-x)**2;zz+=(pz-z)**2;xz+=(px-x)*(pz-z);}
  const angle=.5*Math.atan2(2*xz,xx-zz),dx=Math.cos(angle),dz=Math.sin(angle);
  const projection=footprint.map(([px,pz])=>(px-x)*dx+(pz-z)*dz);
  const min=Math.min(...projection),max=Math.max(...projection),length=max-min;
  const width=Math.min(19,Math.max(4.8,polygonArea(footprint)/Math.max(length,1)));
  if(length<17||length>360||length<width*1.8)continue;
  const a=[x+dx*(min+2),z+dz*(min+2)],b=[x+dx*(max-2),z+dz*(max-2)];
  if(![.08,.25,.5,.75,.92].every(t=>getCell(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t)===2))continue;
  const u=junction(...a),v=junction(...b),key=[Math.min(u,v),Math.max(u,v)].join(',');
  if(u===v||edgeKeys.has(key))continue;
  edgeKeys.add(key);edges.push([u,v,0,Math.round(width*10)/10,width>12?16.7:11.1]);
  for(let t=9;t<length-7;t+=16){
    const mx=a[0]+dx*t,mz=a[1]+dz*t;
    const tile=tiles.get(`${Math.floor(mx/size)}_${Math.floor(mz/size)}`);
    if(tile&&getCell(mx,mz)===2)tile.markings.push([mx,mz,Math.atan2(dx,dz),1]);
  }
}
function spawn(id,name,x,z){
  let best=null;
  for(let dz=-480;dz<=480;dz+=4)for(let dx=-480;dx<=480;dx+=4){
    const d=dx*dx+dz*dz,px=x+dx,pz=z+dz;
    if(best&&d>=best.d)continue;
    if(getCell(px,pz)!==2||[-1,1].some(s=>getCell(px+s*2,pz)!==2||getCell(px,pz+s*2)!==2))continue;
    const scores=Array.from({length:16},(_,i)=>i*Math.PI/8).map(heading=>{
      const fx=Math.sin(heading),fz=Math.cos(heading);
      const cleared=[0,4,8,12,18,24,31].find(step=>[-1.3,0,1.3].some(offset=>getCell(px+fx*step+fz*offset,pz+fz*step-fx*offset)!==2))??32;
      return {heading,cleared};
    });
    const route=scores.sort((a,b)=>b.cleared-a.cleared)[0];
    if(route.cleared>=24)best={x:px,z:pz,heading:route.heading,d};
  }
  if(!best)throw new Error('No usable road for '+name);
  return {id,name,x:best.x,z:best.z,heading:best.heading};
}
const spawns=region.starts.map(([name,x,z],i)=>spawn([5,12,19,25][i],name,x,z));
const photoBuildings=buildings.filter(b=>b.detailed.some(face=>face.path));
if(photoBuildings.length){
  const sections=new Map(),cell=100,key=(x,z)=>`${x},${z}`;
  for(const b of photoBuildings){
    const index=key(Math.floor(b.x/cell),Math.floor(b.z/cell));
    if(!sections.has(index))sections.set(index,[]);
    sections.get(index).push(b);
  }
  let best;
  for(const [a,b,,width] of edges){
    if(width<4.8)continue;
    const [ax,az]=points[a],[bx,bz]=points[b],dx=bx-ax,dz=bz-az;
    for(const t of [.23,.52,.76]){
      const x=ax+dx*t,z=az+dz*t,u=Math.floor(x/cell),v=Math.floor(z/cell);
      if(getCell(x,z)!==2)continue;
      const candidates=[];
      for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)candidates.push(...sections.get(key(u+i,v+j))??[]);
      if(!candidates.length)continue;
      for(const direction of [-1,1]){
        const heading=Math.atan2(dx*direction,dz*direction),fx=Math.sin(heading),fz=Math.cos(heading);
        if(![0,5,9,13].every(step=>[-1.4,0,1.4].every(lateral=>
          getCell(x+fx*step+fz*lateral,z+fz*step-fx*lateral)===2)))continue;
        let score=0;
        for(const house of candidates){
          const a=house.x-x,b=house.z-z,forward=a*fx+b*fz,side=Math.abs(a*fz-b*fx);
          if(forward>6&&forward<95&&side<forward*.64)score+=1/(.8+Math.hypot(a,b)/18);
        }
        if(score>0&&(!best||score>best.score))best={x:round(x),z:round(z),heading,score};
      }
    }
  }
  if(best){const {score,...pose}=best;spawns.push({id:30,name:'Photographed streets',...pose});}
}
await mkdir(destination,{recursive:true});
const save=(name,data)=>writeFile(resolve(destination,name),gzipSync(data,{level:5}));
await Promise.all([...tiles].filter(([,tile])=>tile.buildings.length).map(([key,tile])=>{
  const layers=[],lookup=new Map();
  const paths=[...new Set((tile.textures??[]).map(face=>face.path))];
  for(const sheet of photoAtlases(paths,key)){
    const layer={name:sheet.name,faces:[]};
    atlasJobs.push(sheet);
    layers.push(layer);
    for(const image of sheet.images)lookup.set(image.path,{layer,image,width:sheet.width,height:sheet.height});
  }
  for(const {index,path,xyz,uv} of tile.textures??[]){
    const {layer,image,width,height}=lookup.get(path);
    const mapped=uv.map((n,i)=>{
      const t=Math.min(1,Math.max(0,n));
      return i%2?1-(image.y+.75+(1-t)*(image.h-1.5))/height:(image.x+.75+t*(image.w-1.5))/width;
    });
    layer.faces.push([index,xyz.map(round),mapped.map(n=>Math.round(n*100000)/100000)]);texturedFaces++;
  }
  return save(`b${key}.json.gz`,JSON.stringify({buildings:tile.buildings,layers}));
}));
const meta={tileSize:size,minX:-extent,minZ:-extent,width:extent*2,depth:extent*2,resolution,heightStep,hs,heights:heights.map(v=>Math.round((v??20)*10)/10),spawns,traffic:{points,edges},
  tiles:[...tiles.values()].map(({buildings,textures,...tile})=>tile),name:region.name};
function mapPNG(){
  const pixels=1024,raw=Buffer.alloc(pixels*(pixels*3+1)),header=Buffer.alloc(13);
  const palette=[[23,36,45],[40,51,53],[155,166,156],[103,114,108],[58,95,71],[70,87,98]];
  for(let y=0;y<pixels;y++)for(let x=0;x<pixels;x++){
    const type=grid[Math.floor(y*side/pixels)*side+Math.floor(x*side/pixels)];
    raw.set(type===10?[29,65,80]:palette[type],y*(pixels*3+1)+x*3+1);
  }
  header.writeUInt32BE(pixels,0);header.writeUInt32BE(pixels,4);header[8]=8;header[9]=2;
  const table=Uint32Array.from({length:256},(_,n)=>{
    for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;
    return n;
  });
  function chunk(type,bytes){
    const result=Buffer.alloc(bytes.length+12);result.writeUInt32BE(bytes.length);result.write(type,4);
    bytes.copy(result,8);
    let crc=0xffffffff;
    for(const byte of result.subarray(4,-4))crc=table[(crc^byte)&255]^(crc>>>8);
    result.writeUInt32BE((crc^0xffffffff)>>>0,result.length-4);
    return result;
  }
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
await Promise.all([save('map.json.gz',JSON.stringify(meta)),save('surface.bin.gz',grid),writeFile(resolve(destination,'map.png'),mapPNG()),
  writeFile(resolve(source,'atlas-jobs.json'),JSON.stringify(atlasJobs)),
  writeFile(resolve(destination,'credits.txt'),`Source: Project PLATEAU, Ministry of Land, Infrastructure, Transport and Tourism, Japan. ${region.name} dataset (${region.zip}). Converted for rendering and driving, with original appearance imagery where provided. https://www.mlit.go.jp/plateau/\n`)]);
console.log(JSON.stringify({region:region.id,buildings:buildings.length,roadPolygons:roads.length,lanes:edges.length,terrainSamples:heightCount.reduce((a,b)=>a+b,0),polygons,texturedFaces,atlases:atlasJobs.length,spawns}));
