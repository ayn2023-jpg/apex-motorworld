const {chromium}=await import(process.env.GT_PLAYWRIGHT||'playwright');
import {spawn} from 'node:child_process';

const server=spawn(process.execPath,['tools/serve.mjs'],{env:{...process.env,APEX_HOST:'127.0.0.1',PORT:'4197'},windowsHide:true});
let browser;
try{
 await new Promise((r,j)=>{server.stdout.once('data',r);server.once('exit',j)});
 browser=await chromium.launch({executablePath:process.env.GT_CHROME||undefined,headless:true,args:['--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required']});
 const p=await browser.newPage();p.on('response',r=>{if(!r.ok())console.log('missing',r.url())});
 p.on('console',m=>console.log(m.type(),m.text().slice(0,1100)));
 await p.route('**/manhattan.js',async route=>{const r=await route.fetch();await route.fulfill({response:r,body:(await r.text()).replace('async function buildingsForTile','export async function buildingsForTile')})});
 await p.goto('http://127.0.0.1:4197/on-foot.js');
 await p.evaluate(async()=>{
 const m=await import('/manhattan.js'),data=await m.loadCityData();
 for(const i of [4,18,46,13,60]){
 const s=data.meta.spawns[i],d=t=>Math.hypot((t.x+.5)*240-s.x,(t.z+.5)*240-s.z);
 const t=data.meta.tiles.filter(t=>t.faces).sort((a,b)=>d(a)-d(b))[0];
 const {mesh,surveyed}=await m.buildingsForTile(t,data,undefined,new AbortController().signal,true,data.readDistrict(t));
 const v=mesh.geometry.attributes.position;let snapped=0,invalid=0;
 for(let j=0;j<v.count;j++){const dy=v.getY(j)-data.getHeight(v.getX(j),v.getZ(j));if(!Number.isFinite(dy))invalid++;else if(Math.abs(dy+.09)<.003)snapped++;}
 console.log(JSON.stringify([s.name,surveyed,v.count,snapped,invalid]));mesh.geometry.dispose();if(!surveyed||!snapped||invalid)throw Error('Bad survey '+s.name);
 }
 });
 await p.evaluate(async()=>{
 const audio=(await import('/audio.js')).makeAudio(1);
 const actors=Array.from({length:6},()=>({root:{traverse(f){f({morphTargetDictionary:{jawOpen:0},morphTargetInfluences:this.jaw=[.3]})}}}));
 const r=await Promise.all(actors.map((a,i)=>audio.shout(!!(i%2),[0,2,4,7,0,1][i],a)));
 console.log(JSON.stringify(r));if(r.filter(Boolean).length!==4)throw Error('limiter');
 await new Promise(res=>setTimeout(res,3200));
 if(actors.some(a=>a.stopSpeech||a.root.jaw?.[0]))throw Error('reset');
 console.log('All jaws closed and slots released');audio.dispose();
 });
}finally{await browser?.close();server.kill()}
