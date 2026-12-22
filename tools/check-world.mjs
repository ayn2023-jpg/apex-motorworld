// Run from the repository root with Playwright and Chromium installed.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';

const {chromium}=await import(process.env.GT_PLAYWRIGHT || 'playwright');
const server=spawn(process.execPath,['tools/serve.mjs'],{
  env:{...process.env, APEX_HOST:'127.0.0.1', PORT:'0'},windowsHide:true
});
let browser;
try {
  const [message]=await Promise.race([
    once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Local server failed to start')})
  ]);
  const url=message.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(url,'Expected a loopback game server');
  browser=await chromium.launch({
    executablePath:process.env.GT_CHROME || undefined,
    args:['--enable-unsafe-swiftshader','--ignore-gpu-blocklist']
  });
  const errors=[];
  const context=await browser.newContext();
  context.on('page',page=>page.on('pageerror',e=>errors.push(e.message)));
  await checkFleet(await context.newPage(),url);
  for(const [city,minimum] of [['minneapolis',4],['miami',4],['nyc',3]]){
    const page=await context.newPage();
    await page.goto(url);
    const stats=await checkBridges(page,city);
    console.log(city,stats.saved,'triangles skipped across two matching views,',stats.results.length,'bridges,',stats.props,'fixture samples,',stats.intrusions,'intrusions');
    assert.ok(stats.props>0 && stats.intrusions===0,'Obstruction check failed in '+city);
    assert.ok(stats.results.length>=minimum,'Too few crossings in '+city);
    for(const c of stats.results)assert.ok(c.entered&&c.exited&&!c.failed,JSON.stringify(c));
    await page.close();
  }
  assert.deepEqual(errors,[]);
} finally {
  try{await browser?.close()}finally{server.kill()}
}

async function checkFleet(page,url){
  await page.goto(url+'/data.js');
  const ids=await page.evaluate(async()=> (await import('/data.js')).cars.map(c=>c.id));
  assert.ok(ids.length>=26);
  for(const id of ids){
    await page.reload();
    await page.evaluate(async id=>{
      const [{cars},{loadVehicleVisual},{exhaustSockets}]=await Promise.all([
        import('/data.js'),import('/cars.js'),import('/powertrain.js')
      ]);
      const car=cars.find(c=>c.id===id);
      const v=await loadVehicleVisual(car,{cockpit:true});
      const points=exhaustSockets({...v,car});
      const rig=v.root.getObjectByName('Running gear');
      const hubs=rig.children.map(c=>c.position.clone());
      const state={v:15,rotation:.1,rpm:2500,gear:2,steer:.18,throttle:.2,brake:0,
        yaw:0,roll:0,pitch:0,road:{},slip:0,lateral:0};
      for(let i=0;i<7;i++)v.update(state,1,1/60,i/60,{rain:0,lights:true});
      const steering=v.root.getObjectByName('Original steering assembly');
      if(rig.children.length<4 || rig.children.some((c,i)=>
        !c.children[0].rotation.x || !(c.position.distanceTo(hubs[i])<=.0002))) {
        throw Error(id+' failed rolling hub stability');
      }
      if(!Number.isFinite(v.driver.y))throw Error(id+' invalid cockpit position');
      if(car.profile==='electric'&&points.length)throw Error(id+' EV emits exhaust');
      if(car.importedLength && id!=='mustang' && !steering?.children.length)
        throw Error(id+' steering assembly missing');
    },id);
  }
  console.log(ids.length,'vehicles checked');
  await page.close();
}

async function checkBridges(page,city){
 return page.evaluate(async city=>{
  const [{gtPack},{liveData,makeStreamWorld},{cityCourse},{qualityLevels,cars},{createVehicle},T]=await Promise.all([
   import('/gt-source.js'),import('/worldStreamer.js?v=2'),import('/manhattan.js?v=38'),import('/data.js?v=16'),import('/physics.js?v=38'),import('/vendor/three.module.js')]);
  const source=await gtPack(city),[lat,lon,name]=source.starts[0];
  const data=liveData([name,lat,lon],null,null,source),course=cityCourse(data,100);
  const scene=new T.Scene(),renderer=new T.WebGLRenderer();
  const world=await makeStreamWorld(scene,renderer,course,qualityLevels.balanced,{daylight:'day'});
  try{
   world.update(new T.PerspectiveCamera(),data.startPoint,2,0,0,{});
   await Promise.all([...data.chunks.values()].map(c=>c.task));
   // Compare the same frozen scene with and without visibility filtering.
   // Do not advance animation, traffic or lighting between captures.
   const filtered=[];
   scene.traverse(o=>{if(o.drawSceneryRanges)filtered.push([o,o.drawSceneryRanges]);});
   if(!filtered.length)throw Error('No clustered scenery for '+city);
   const gl=renderer.getContext();
   renderer.setSize(320,180,false);
   const camera=new T.PerspectiveCamera(61,320/180,.15,140000);
   const {x,z}=data.startPoint;
   const ground=data.getHeight(x,z);
   function capture(){
     world.render(camera,()=>renderer.render(scene,camera));
     const pixels=new Uint8Array(320*180*4);
     gl.readPixels(0,0,320,180,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
     if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR||!pixels.some(v=>v!==pixels[0]))
       throw Error('Invalid test frame in '+city);
     return [pixels,renderer.info.render.triangles];
   }
   let saved=0;
   for(const [height,dx,dz] of [[2,31,65],[135,-58,-31]]){
     camera.position.set(x,ground+height,z);
     camera.lookAt(x+dx,ground+1,z+dz);
     const [actual,visible]=capture();
     for(const [o] of filtered)o.drawSceneryRanges=null;
     const [expected,total]=capture();
     for(const [o,draw] of filtered)o.drawSceneryRanges=draw;
     if(actual.some((v,i)=>v!==expected[i]))throw Error('Visibility changed rendered pixels in '+city);
     saved+=total-visible;
   }
   if(gl.getExtension('WEBGL_multi_draw')&&saved<=0)throw Error('No triangles culled in '+city);
   const roads=[...data.chunks.values()].flatMap(c=>(c.features?.roads??[]).filter(r=>r.drivePoints).map(r=>({
    width:r.width,level:r.level,points:r.profile.map(p=>({x:p.x+c.ox,z:p.z+c.oz,y:p.y})),
   })));
   const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
   const heading=(a,b)=>Math.atan2(b.x-a.x,b.z-a.z);
   const turn=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
   const endpoints=new Map();
   const key=(x,z)=>x+','+z;
   for(const road of roads.filter(r=>r.level===0)){
    for(const path of [road.points,[...road.points].reverse()]){
     const p=path[0],k=key(Math.floor(p.x),Math.floor(p.z));
     if(!endpoints.has(k))endpoints.set(k,[]);
     endpoints.get(k).push(path);
    }
   }
   function join(start,second){
    let best=null,score=Infinity;
    for(let x=Math.floor(start.x)-2;x<=Math.floor(start.x)+2;x++)for(let z=Math.floor(start.z)-2;z<=Math.floor(start.z)+2;z++){
     for(const path of endpoints.get(key(x,z))??[]){
      if(path.length<4||distance(start,path[0])>1.25)continue;
      const angle=Math.abs(turn(heading(second,start),heading(path[0],path[Math.min(path.length-1,3)])));
      if(angle>.42)continue;
      const q=angle+distance(start,path[0])*.3;
      if(q<score){score=q;best=path;}
     }
    }
    return best;
   }
   function project(pos,a,b){
    const x=b.x-a.x,z=b.z-a.z,den=x*x+z*z;
    if(den<1e-5)return {gap:Infinity,t:0};
    const t=Math.min(1,Math.max(0,((pos.x-a.x)*x+(pos.z-a.z)*z)/den));
    return {gap:Math.hypot(pos.x-a.x-x*t,pos.z-a.z-z*t),t};
   }
   let intrusions=0,props=0;
   for(const tile of data.chunks.values())for(const p of tile.features?.fixtures??[]){
     const check=t=>{
       props++;
       const x=p.x+t*Math.cos(p.angle), z=p.z+t*Math.sin(p.angle);
       if(tile.features.surface(x,z,undefined,undefined,p.level))intrusions++;
     };
     check(0);
     if(p.hydrant)check(1.3);
     for(const t of p.rails??[])for(let j=-5;j<=5;j++)check(t+j);
   }
   const cases=[];
   for(const r of roads.filter(r=>r.level>0&&r.points.length>=12&&r.width>=6)){
    if(cases.length>=4)break;
    const bridge=r.points;
    const before=join(bridge[0],bridge[3]),after=join(bridge.at(-1),bridge.at(-4));
    if(!before||!after)continue;
    const entry=before.slice(1,8).reverse(),exit=after.slice(1,8);
    const path=[...entry,...bridge,...exit];
    const distances=[0];
    for(let i=1;i<path.length;i++)distances.push(distances.at(-1)+distance(path[i-1],path[i]));
    if(distances.at(-1)>230)continue;
    const spawn={...path[0],heading:heading(path[0],path[1])};
    course.spawn(spawn);
    const vehicle=createVehicle(cars[0],course),state=vehicle.state;
    if(distance(state,spawn)>5)continue;
    let segment=0,entered=false,exited=false,span=0,maxDelta=0,maxGap=0,failed=null;
    const coord=data.toGPS(bridge[0].x,bridge[0].z);
    for(let i=0;i<120*60;i++){
     let best={gap:Infinity,t:0},index=segment;
     for(let j=Math.max(0,segment-1);j<Math.min(path.length-1,segment+7);j++){
      const q=project(state,path[j],path[j+1]);
      if(q.gap<best.gap){best=q;index=j;}
     }
     segment=index;
     const progress=distances[index]+(distances[index+1]-distances[index])*best.t;
     if(progress>distances.at(-1)-4)break;
     const target=Math.min(distances.at(-1),progress+5);
     let j=index;
     while(j<path.length-2&&distances[j+1]<target)j++;
     const fraction=(target-distances[j])/(distances[j+1]-distances[j]||1);
     const goal={x:path[j].x+(path[j+1].x-path[j].x)*fraction,z:path[j].z+(path[j+1].z-path[j].z)*fraction};
     const steer=Math.max(-1,Math.min(1,turn(heading(state,goal),state.yaw)*2.9));
     const last=state.road.y;
     vehicle.update(1/120,{throttle:state.v<6.5?.28:0,brake:state.v>8?.12:0,steer,hand:false},0,false,true);
     const deck=state.road.level>0;
     if(deck&&!entered){entered=true;span=progress;}
     if(!deck&&entered&&progress>distances[entry.length+bridge.length-2])exited=true;
     maxDelta=Math.max(maxDelta,Math.abs(state.road.y-last));maxGap=Math.max(maxGap,best.gap);
     if(state.road.surface==='water'||best.gap>6||maxDelta>1){failed=state.road.surface;break;}
    }
    cases.push({coord,entered,exited,distance:Math.round(distances.at(-1)),bridgeTravel:Math.round(distances[segment]-span),maxDelta:+maxDelta.toFixed(3),maxGap:+maxGap.toFixed(2),failed});
   }
   return {city,roads:roads.length,props,intrusions,saved,results:cases};
  }finally{world.airports.dispose();world.dispose();renderer.dispose();}
 },city);
}
