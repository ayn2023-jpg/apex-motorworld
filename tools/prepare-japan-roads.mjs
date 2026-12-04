import {readFileSync,writeFileSync,readdirSync,unlinkSync} from 'node:fs';
import {deflateSync,gzipSync,gunzipSync,crc32} from 'node:zlib';

const assets=new URL('../dist/assets/',import.meta.url);
const maps=['sapporo','mutsu','ajigasawa','morioka','miyako','muroran','sarabetsu'];
const roadTypes=new Set([2,7]);
const key=(x,z,size)=>`${Math.floor(x/size)},${Math.floor(z/size)}`;
const area=poly=>Math.abs(poly.reduce((sum,[x,z],i)=>{
  const [nx,nz]=poly[(i+1)%poly.length];return sum+x*nz-z*nx;
},0))*.5;
const center=poly=>poly.reduce(([cx,cz],[x,z])=>[cx+x/poly.length,cz+z/poly.length],[0,0]);

function clip(poly,distance){
  const result=[];
  for(let i=0;i<poly.length;i++){
    const p=poly[i],q=poly[(i+1)%poly.length],a=distance(p),b=distance(q);
    if(a>=0)result.push(p);
    if((a>=0)!==(b>=0)){
      const t=a/(a-b);
      result.push([p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t]);
    }
  }
  return result;
}
function overview(cells,cols,rows){
  const size=1024,pixels=Buffer.alloc(size*(1+size*3)),head=Buffer.alloc(13);
  const colors=[[32,53,63],[111,110,103],[68,72,73],[152,149,139],[82,116,69],[122,122,116],[179,157,119],[69,73,75],[127,125,121],[119,117,111],[45,73,82]];
  for(let z=0;z<size;z++)for(let x=0;x<size;x++){
    const cell=cells[Math.floor(z*rows/size)*cols+Math.floor(x*cols/size)];
    pixels.set(colors[cell]??colors[1],z*(1+size*3)+1+x*3);
  }
  head.writeUInt32BE(size,0);head.writeUInt32BE(size,4);head[8]=8;head[9]=2;
  const chunk=(type,bytes)=>{
    const b=Buffer.alloc(bytes.length+12);b.writeUInt32BE(bytes.length);b.write(type,4);bytes.copy(b,8);
    b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4);return b;
  };
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',head),chunk('IDAT',deflateSync(pixels,{level:9})),chunk('IEND',Buffer.alloc(0))]);
}

function sidewalkEdges(cells,cols,rows){
  for(let z=1;z<rows-1;z++)for(let x=1;x<cols-1;x++){
    const i=z*cols+x;
    if(cells[i]!==1)continue;
    const sides=[i-1,i+1,i-cols,i+cols];
    if(sides.some(k=>roadTypes.has(cells[k])))cells[i]=3;
  }
}

for(const id of maps){
  const root=new URL(`${id}/`,assets);
  const read=name=>gunzipSync(readFileSync(new URL(name,root)));
  const save=(name,bytes)=>writeFileSync(new URL(name,root),gzipSync(bytes,{level:9}));
  const map=JSON.parse(read('map.json.gz'));
  if(map.streetClearance===2)continue;
  const original=read('surface.bin.gz'),cells=Buffer.from(original),roads=new Uint8Array(original.length);
  const {minX,minZ,resolution:r,width,depth,traffic,tileSize:tileSpan}=map,cols=width/r,rows=depth/r;
  function finishSurfaces(){
    sidewalkEdges(cells,cols,rows);
    map.streetClearance=2;
    save('map.json.gz',JSON.stringify(map));
    save('surface.bin.gz',cells);
    writeFileSync(new URL('overview.png',root),overview(cells,cols,rows));
    writeFileSync(new URL('credits.txt',root),`Source: Project PLATEAU, Ministry of Land, Infrastructure, Transport and Tourism, Japan. ${map.name} CityGML data was adapted for gameplay. The survey meshes use game materials. https://www.mlit.go.jp/plateau/\n`);
  }
  if(map.streetClearance===1){finishSurfaces();continue;}
  const index=(x,z)=>{
    const u=Math.floor((x-minX)/r),v=Math.floor((z-minZ)/r);
    return u>=0&&u<cols&&v>=0&&v<rows?v*cols+u:-1;
  };
  const roadBins=new Map(),tiles=new Map(map.tiles.map(t=>[`${t.x},${t.z}`,t])),span=64;
  const get=(x,z)=>cells[index(x,z)]??0;
  function range(x0,z0,x1,z1,visit){
    const l=Math.max(0,Math.floor((x0-minX)/r)),h=Math.min(cols-1,Math.floor((x1-minX)/r));
    const n=Math.max(0,Math.floor((z0-minZ)/r)),s=Math.min(rows-1,Math.floor((z1-minZ)/r));
    for(let z=n;z<=s;z++)for(let x=l;x<=h;x++)visit(minX+(x+.5)*r,minZ+(z+.5)*r,z*cols+x);
  }
  function paint(poly,type){
    const xs=poly.map(p=>p[0]),zs=poly.map(p=>p[1]);
    range(Math.min(...xs),Math.min(...zs),Math.max(...xs),Math.max(...zs),(x,z,i)=>{
      let inside=false;
      for(let a=0,b=poly.length-1;a<poly.length;b=a++){
        const [ax,az]=poly[a],[bx,bz]=poly[b];
        if((az>z)!==(bz>z)&&x<(bx-ax)*(z-az)/(bz-az)+ax)inside=!inside;
      }
      if(inside)cells[i]=type;
    });
  }
  for(const [u,v,,w] of traffic.edges){
    const [x,z]=traffic.points[u],[ex,ez]=traffic.points[v],len=Math.hypot(ex-x,ez-z);
    if(len<10)continue;
    const dx=(ex-x)/len,dz=(ez-z)/len,half=Math.max(3.35,w*.5+.55);
    // Require the historic centerline to follow surveyed pavement before reserving clearance.
    if([.12,.32,.5,.68,.88].filter(t=>roadTypes.has(original[index(x+dx*len*t,z+dz*len*t)])).length<4)continue;
    const box=[Math.min(x,ex)-half,Math.min(z,ez)-half,Math.max(x,ex)+half,Math.max(z,ez)+half];
    const line={x,z,dx,dz,len,half};
    for(let bx=Math.floor(box[0]/span);bx<=Math.floor(box[2]/span);bx++)for(let bz=Math.floor(box[1]/span);bz<=Math.floor(box[3]/span);bz++){
      const k=`${bx},${bz}`;
      if(!roadBins.has(k))roadBins.set(k,[]);
      roadBins.get(k).push(line);
    }
    range(...box,(px,pz,i)=>{
      const station=(px-x)*dx+(pz-z)*dz;
      if(station<-.5||station>len+.5||Math.abs((px-x)*dz-(pz-z)*dx)>half) return;
      if(original[i]!==10&&original[i]!==0)roads[i]=1;
    });
  }
  for(let i=0;i<cells.length;i++){
    if(cells[i]===5)cells[i]=1;
    if(roads[i])cells[i]=2;
  }
  const skyline=new Map();
  let adjusted=0,buildingCount=0,garageCount=0;
  for(const [tileKey,tile] of tiles){
    if(!tile.faces)continue;
    const file=`b${tileKey.replace(',','_')}.json.gz`;
    const parsed=JSON.parse(read(file));
    const records=Array.isArray(parsed)?parsed:parsed.buildings;
    let faces=0;
    for(const record of records){
      const [height,outline]=record;
      const [cx,cz]=center(outline),originalArea=area(outline);
      let poly=outline;
      const candidates=new Set();
      for(const [x,z] of [...outline,[cx,cz]])for(const line of roadBins.get(key(x,z,span))??[])candidates.add(line);
      for(const line of candidates){
        const {x,z,dx,dz,len,half}=line;
        const distance=([px,pz])=>(px-x)*dz-(pz-z)*dx;
        const side=Math.sign(distance([cx,cz]));
        if(!side||Math.abs(distance([cx,cz]))<half-.35)continue;
        const along=poly.map(([px,pz])=>(px-x)*dx+(pz-z)*dz);
        if(Math.max(...along)<2||Math.min(...along)>len-2)continue;
        if(!poly.some(p=>distance(p)*side<half+.5))continue;
        const next=clip(poly,p=>distance(p)*side-half-.5);
        if(next.length>=3&&area(next)>=originalArea*.68)poly=next;
      }
      if(poly!==outline){record[1]=poly.map(p=>p.map(v=>Math.round(v*100)/100));record[3]=[];adjusted++;}
      paint(record[1],5);
      buildingCount++;
      faces+=record[3]?.length?record[3].length/9:record[1].length*3-2;
      const xs=poly.map(p=>p[0]),zs=poly.map(p=>p[1]),[sx,sz]=center(poly);
      const w=Math.max(...xs)-Math.min(...xs),d=Math.max(...zs)-Math.min(...zs);
      const group=key(sx,sz,27);
      const item=[sx,sz,height,Math.min(28,w),Math.min(28,d)];
      if(!skyline.has(group)||height+w*d*.019>skyline.get(group).score)skyline.set(group,{item,score:height+w*d*.019});
    }
    tile.faces=faces;
    save(file,JSON.stringify(records));
  }
  const driveClear=(x,z,yaw)=>{
    const fx=Math.sin(yaw),fz=Math.cos(yaw);
    for(const forward of [0,4,8,14,22])for(const side of [-1.45,0,1.45])
      if(!roadTypes.has(get(x+fx*forward+fz*side,z+fz*forward-fx*side)))return false;
    return true;
  };
  map.spawns=map.spawns.filter(s=>s.id!==30);
  for(const spawn of map.spawns){
    let best=null;
    for(const [a,b,,w] of traffic.edges){
      const [x,z]=traffic.points[a],[ex,ez]=traffic.points[b],yaw=Math.atan2(ex-x,ez-z);
      for(const t of [.16,.45,.70]){
        const sx=x+(ex-x)*t,sz=z+(ez-z)*t,score=Math.hypot(sx-spawn.x,sz-spawn.z)-Math.min(w,14)*16;
        if(score>450||best&&score>=best.score)continue;
        const heading=[yaw,yaw+Math.PI].find(angle=>driveClear(sx,sz,angle));
        if(heading!==undefined)best={x:sx,z:sz,heading,score};
      }
    }
    if(best)Object.assign(spawn,{x:best.x,z:best.z,heading:best.heading});
    if(driveClear(spawn.x,spawn.z,spawn.heading))garageCount++;
  }
  for(const tile of map.tiles)tile.markings=(tile.markings??[]).filter(([x,z,yaw])=>{
    const s=Math.sin(yaw),c=Math.cos(yaw);
    return [0,-2.4,2.4].every(o=>roadTypes.has(get(x+c*o,z-s*o)));
  });
  finishSurfaces();
  save('skyline.bin.gz',Buffer.from(new Float32Array([...skyline.values()].flatMap(value=>value.item)).buffer));
  for(const name of readdirSync(root))if(/^t-?\d+_-?\d+_\d+\.(?:jpg|webp)$/.test(name))unlinkSync(new URL(name,root));
  console.log(`${id}: ${buildingCount} buildings, ${adjusted} footprint edges cleared, ${garageCount}/${map.spawns.length} verified road starts, ${skyline.size} distant buildings`);
}
