// All tile addressing in this module is XYZ (north-origin).
const usgs = name => 'https://basemap.nationalmap.gov/arcgis/rest/services/'+name+'/MapServer/tile/{z}/{y}/{x}';
const esri = name => 'https://services.arcgisonline.com/ArcGIS/rest/services/'+name+'/MapServer/tile/{z}/{y}/{x}';
export const sources = {
  imagery:usgs('USGSImageryOnly'), height:'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  normals:'https://s3.amazonaws.com/elevation-tiles-prod/normal/{z}/{x}/{y}.png', hydro:usgs('USGSHydroCached'),
  vector:'https://tiles.openfreemap.org/planet', satellite:esri('World_Imagery'), relief:usgs('USGSShadedReliefOnly'),
  topo:usgs('USGSTopo'), opentopo:'https://tile.opentopomap.org/{z}/{x}/{y}.png',
  transport:esri('Reference/World_Transportation'), hillshade:esri('Elevation/World_Hillshade'),
  osm:'https://tile.openstreetmap.org/{z}/{x}/{y}.png', secondary:'https://tiles.versatiles.org/tiles/osm/tiles.json',
  rail:'https://a.tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png',
  cover:'https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x.png'
};
export const tileURL=(template,z,x,y)=>template.replace('{z}',z).replace('{x}',x).replace('{y}',y);
export function mercator(lat,lon){
  const a=Math.max(-85.05112878,Math.min(85.05112878,lat))*Math.PI/180;
  return {u:(lon+180)/360,v:(1-Math.asinh(Math.tan(a))/Math.PI)/2};
}
export function geographic(u,v){return {lon:u*360-180,lat:Math.atan(Math.sinh(Math.PI*(1-2*v)))*180/Math.PI};}
export function coverURL(z,x,y){
  const {lat,lon}=geographic((x+.5)/2**z,(y+.5)/2**z);
  const label=(n,pos,neg,w)=>(n>=0?pos:neg)+String(Math.abs(n)).padStart(w,'0');
  const item='ESA_WorldCover_10m_2021_v200_'+label(3*Math.floor(lat/3),'N','S',2)+label(3*Math.floor(lon/3),'E','W',3);
  return tileURL(sources.cover,z,x,y)+'?collection=esa-worldcover&assets=map&item='+item+'&rescale=0,255';
}
let database;
function cache(){
  if(!database)database=new Promise(resolve=>{
    try{const open=indexedDB.open('ApexWorldCache',1);
      open.onupgradeneeded=()=>open.result.createObjectStore('tiles',{keyPath:'url'}).createIndex('time','time');
      open.onsuccess=()=>resolve(open.result);open.onerror=open.onblocked=()=>resolve(null);
    }catch{resolve(null);}
  });
  return database;
}
async function read(url){
  const db=await cache();if(!db)return null;
  return new Promise(resolve=>{try{const q=db.transaction('tiles').objectStore('tiles').get(url);
    q.onsuccess=()=>resolve(q.result??null);q.onerror=()=>resolve(null);
  }catch{resolve(null);}});
}
let writes=0;
async function save(url,blob,ttl,strict){
  const db=await cache();if(!db)return;
  try{const store=db.transaction('tiles','readwrite').objectStore('tiles'),time=Date.now();
    store.put({url,strict,time,expires:time+ttl,blob});
    if(++writes%40===0){const q=store.count();q.onsuccess=()=>{let excess=q.result-3200;if(excess<=0)return;
      const cursor=store.index('time').openCursor();cursor.onsuccess=()=>{const c=cursor.result;if(c&&excess-->0){c.delete();c.continue();}};};}
  }catch{/* Storage can be unavailable in private browsing. */}
}
const cooldown=new Map();
async function request(job){
  const host=new URL(job.url,globalThis.location?.href).host;
  const hit=job.disk&&await Promise.race([read(job.url),new Promise(r=>setTimeout(r,450,null))]);
  job.signal.throwIfAborted();
  if(hit?.expires>Date.now())return hit.blob;
  try{
    if(globalThis.navigator?.onLine===false||cooldown.get(host)>Date.now())throw Error('Map provider offline or cooling down');
    const signal=AbortSignal.any([job.signal,AbortSignal.timeout(6500)]);
    const res=await fetch(job.url,{mode:'cors',credentials:'omit',referrerPolicy:'strict-origin-when-cross-origin',signal});
    if(!res.ok){
      if([403,429,503].includes(res.status)){
        const after=res.headers.get('retry-after');
        const ms=after&&isNaN(+after)?Date.parse(after)-Date.now():Number(after)*1000;
        cooldown.set(host,Date.now()+Math.max(30000,ms||0));
      }
      throw Error('Map source returned '+res.status);
    }
    const blob=await res.blob();if(!blob.size||blob.type.includes('text/html'))throw Error('Tile has no map data');
    const policy=res.headers.get('cache-control')||'';
    if(job.disk&&!/no-store|no-cache/i.test(policy)){
      const seconds=Number(policy.match(/max-age=(\d+)/i)?.[1]??86400);
      void save(job.url,blob,Math.min(7*86400,seconds)*1000,/must-revalidate/i.test(policy));
    }
    return blob;
  }catch(e){
    job.signal.throwIfAborted();
    if(hit?.blob&&!hit.strict)return hit.blob;
    throw e;
  }
}
const pending=new Map(),queue=[];let active=0;
function pump(){
  while(active<6&&queue.length){
    queue.sort((a,b)=>a.priority-b.priority);
    const job=queue.shift();
    if(job.signal.aborted){job.reject(job.signal.reason);continue;}
    active++;
    request(job).then(job.resolve,job.reject).finally(()=>{active--;pump();});
  }
}
export function fetchTile(url,signal,priority=0,disk=true){
  signal.throwIfAborted();
  let job=pending.get(url);
  if(!job||job.controller.signal.aborted){
    const controller=new AbortController();job={controller,users:0};pending.set(url,job);
    job.promise=new Promise((resolve,reject)=>{queue.push({url,signal:controller.signal,priority,disk,resolve,reject});pump();})
      .finally(()=>{if(pending.get(url)===job)pending.delete(url);});
  }
  job.users++;
  return new Promise((resolve,reject)=>{
    const abort=()=>{reject(signal.reason);release();};
    let done=false;function release(){if(done)return;done=true;signal.removeEventListener('abort',abort);if(--job.users===0)job.controller.abort();}
    signal.addEventListener('abort',abort,{once:true});job.promise.then(resolve,reject).finally(release);
  });
}
export async function pixels(blob){
  const bitmap=await createImageBitmap(blob),canvas=new OffscreenCanvas(bitmap.width,bitmap.height);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(bitmap,0,0);bitmap.close();
  return ctx.getImageData(0,0,canvas.width,canvas.height);
}
export async function aerialTile(z,x,y,signal,priority){
  const {lat,lon}=geographic((x+.5)/2**z,(y+.5)/2**z);
  const us=lon>-171&&lon< -63&&lat>17&&lat<73;
  if(!us)return fetchTile(tileURL(sources.satellite,z,x,y),signal,priority,false);
  try{return await fetchTile(tileURL(sources.imagery,z,x,y),signal,priority);}
  catch(e){signal.throwIfAborted();return fetchTile(tileURL(sources.satellite,z,x,y),signal,priority,false);}
}
