import {mercator} from './world-sources.js';
import {roadsInView} from './road-navigation.js?v=30';
const index=new WeakMap();
const aliases={avenue:'av',ave:'av',street:'st',east:'e',west:'w',north:'n',south:'s',road:'rd',boulevard:'blvd',bridge:'brg',expressway:'expy',parkway:'pkwy',place:'pl'};
const normalize=s=>s.toLowerCase().replace(/(\d+)(st|nd|rd|th)\b/g,'$1').replace(/[a-z]+/g,t=>aliases[t]||t).replace(/[^a-z0-9]+/g,' ').trim();
const landmarks=[
 ['Empire State Building',40.74843,-73.98565],['Times Square',40.758,-73.9855],['Grand Central Terminal',40.7527,-73.9772],
 ['One World Trade Center',40.713,-74.0134],['Barclays Center',40.6826,-73.9754],['Yankee Stadium',40.8296,-73.9262],
 ['Brooklyn Bridge',40.7061,-73.9969],['Manhattan Bridge',40.7075,-73.9908],['Williamsburg Bridge',40.7133,-73.9724],
 ['Queensboro Bridge',40.7568,-73.9542],['Verrazzano Narrows Bridge',40.6066,-74.0447],
 ['Hugh L Carey Tunnel · Brooklyn approach',40.6815,-74.006],['Queens Midtown Tunnel · Manhattan approach',40.7464,-73.9724],
 ['Lincoln Tunnel · approach',40.758,-73.9957],['Holland Tunnel · approach',40.7247,-74.0068]
];
export function directory(data){
 const city=data.survey||data;
 if(index.has(city))return index.get(city);
 const rows=[],cells=new Map(),key=(x,z)=>Math.floor(x/128)*65536+Math.floor(z/128);
 function add(name,x,z,kind){
   if(!name||!Number.isFinite(x+z))return;
   const row={name,x,z,kind,terms:normalize(name),id:'nyc-'+rows.length};rows.push(row);
   if(kind==='Street'){const k=key(x,z);if(!cells.has(k))cells.set(k,[]);cells.get(k).push(row);}
 }
 if(city.streetSigns){
   for(const p of [...city.meta.spawns,...city.meta.landmarks||[],...city.railStops||[]])add(p.name,p.x,p.z,'Area');
   if(data.uv)for(const [name,lat,lon] of landmarks){
     const {u,v}=mercator(lat,lon),{x,z}=data.local(u,v);add(name,x,z,'Landmark');
   }
   const used=new Set();
   for(const {name,path} of [...city.meta.bridges||[]].sort((a,b)=>b.path.length-a.path.length)){
     if(!path.length||used.has(name))continue;used.add(name);
     const [x,z]=path[Math.floor(path.length/2)];add(name.replace(/\bBrg\b/g,'Bridge'),x,z,'Bridge');
   }
   for(const [name,,,points] of city.highways||[])if(!used.has(name)&&points.length){
     used.add(name);const [x,z]=points[Math.floor(points.length/2)];add(name,x,z,'Highway');
   }
   const {names,records}=city.streetSigns;
   for(const [x,z,...ids] of records)add(ids.filter((_,i)=>!(i%2)).map(i=>names[i]).join(' & '),x,z,'Street');
 }
 const api={search(input,p){
   const terms=normalize(input).split(' ').filter(Boolean);
   if(!terms.length)return [];
   return rows.filter(r=>terms.every(t=>/^\d+$/.test(t)?r.terms.split(' ').includes(t):r.terms.includes(t)))
     .sort((a,b)=>Number(b.kind!=='Street')-Number(a.kind!=='Street')||Math.hypot(a.x-p.x,a.z-p.z)-Math.hypot(b.x-p.x,b.z-p.z)).slice(0,24);
 },near(x,z,r=90){
   const found=[];
   for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(const row of cells.get(key(x,z)+i*65536+j)||[])
     if((row.x-x)**2+(row.z-z)**2<r*r)found.push(row);
   return found.sort((a,b)=>(a.x-x)**2+(a.z-z)**2-(b.x-x)**2-(b.z-z)**2);
 }};
 if(city.streetSigns)index.set(city,api);return api;
}
export function atlasSearch(dialog,data,choose,signal,player){
 const input=document.createElement('input'),list=document.createElement('div');
 input.type='search';input.placeholder='Search NYC streets & places';input.setAttribute('aria-label',input.placeholder);
 input.style.cssText='min-width:105px;flex:1;color:white;background:#132331;border:1px solid #507580;border-radius:8px;padding:8px';
 list.style.cssText='position:absolute;z-index:12;max-height:45vh;overflow:auto;background:#101e2c;padding:6px;border-radius:8px;box-shadow:0 10px 40px #0008';
 dialog.querySelector('.atlas-toolbar').prepend(input);dialog.append(list);list.hidden=true;
 let timer;
 input.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{
   list.replaceChildren();list.hidden=!input.value.trim();if(list.hidden)return;
   list.style.top=input.offsetTop+input.offsetHeight+'px';list.style.left=input.offsetLeft+'px';
   for(const p of directory(data).search(input.value,player||{x:0,z:0})){
     const b=document.createElement('button');b.textContent=p.name+' · '+p.kind;b.style.cssText='display:block;width:100%;text-align:left;padding:10px';
     b.onclick=()=>{choose(p);list.hidden=true;input.value=p.name;};list.append(b);
   }
   if(!list.childElementCount)list.textContent='No matching NYC streets or places';
 },150);};
 input.onkeydown=e=>{if(e.key==='Enter'&&!list.hidden)list.querySelector('button')?.click();};
 signal.addEventListener('abort',()=>{clearTimeout(timer);input.remove();list.remove();},{once:true});
}
export function navigatorDisplay(){
 let yaw,scale=.68,lastCue='',lastAt=-Infinity,trip;
 function draw(g,data,p,d,now,voice){
   const delta=p.yaw-(yaw??p.yaw);yaw=(yaw??p.yaw)+Math.atan2(Math.sin(delta),Math.cos(delta))*.42;
   scale+=((d.turnMeters<65?1.02:Math.max(.32,.83-p.speed*.013))-scale)*.19;
   const c=Math.cos(yaw),s=Math.sin(yaw),xy=a=>[120+scale*((a.z-p.z)*s-(a.x-p.x)*c),121-scale*((a.x-p.x)*s+(a.z-p.z)*c)];
   g.save();g.fillStyle='#0e1d29';g.fillRect(0,0,240,184);g.lineCap='round';g.lineJoin='round';
   const edges=roadsInView(data,p.x,p.z,180/scale);
   for(const border of [true,false])for(const [a,b,e] of edges){
     g.beginPath();g.moveTo(...xy(a));g.lineTo(...xy(b));g.lineWidth=Math.max(2,(e.width||7)*scale)+(border?2:0);
     g.strokeStyle=border?'#162e41':e.limit>17?'#7893a8':'#445f72';g.stroke();
   }
   g.font='bold 10px system-ui';g.textAlign='center';g.fillStyle='#dcebf1';
   const labels=[];
   for(const a of directory(data).near(p.x,p.z,140/scale)){
     const [x,y]=xy(a);if(y<25||y>151||x<35||x>205||Math.abs(y-121)<15||labels.some(v=>Math.abs(y-v)<18))continue;
     g.fillText(a.name,x,y,110);labels.push(y);
   }
   g.beginPath();for(const a of d.points){g.lineTo(...xy(a));if(Math.hypot(a.x-p.x,a.z-p.z)>290/scale)break;}
   g.lineWidth=9;g.strokeStyle='#00365c';g.stroke();g.lineWidth=5;g.strokeStyle='#47dafa';g.stroke();
   g.fillStyle='#0b141fee';g.fillRect(0,158,240,26);g.fillRect(0,0,240,21);
   g.fillStyle='#acf9da';g.font='bold 11px system-ui';
   g.fillText(d.maneuver+'  ·  '+Math.round(d.turnMeters)+' m',120,15);
   g.fillText(Math.ceil(d.eta/60)+' min  ·  '+(d.meters/1000).toFixed(1)+' km  ·  '+d.label,120,175,222);
   g.translate(120,121);g.rotate(yaw-p.yaw);g.beginPath();g.moveTo(0,-12);g.lineTo(8,9);g.lineTo(0,6);g.lineTo(-8,9);g.closePath();
   g.fillStyle='white';g.fill();g.rotate(-(p.steer||0));g.beginPath();g.moveTo(0,-14);g.lineTo(0,-21);g.strokeStyle='#ffd093';g.lineWidth=3;g.stroke();g.restore();
   if(!voice||!globalThis.speechSynthesis)return;
   const changed=trip!==d.drivePath,reroute=changed&&trip&&d.rerouted;trip=d.drivePath;
   const cue=reroute?'I found another way.':d.turnMeters<32?d.maneuver:d.turnMeters<135?'In about '+Math.max(30,Math.round(d.turnMeters/10)*10)+' meters, '+d.maneuver.toLowerCase():changed?'Follow the highlighted route.':'';
   if(cue&&cue!==lastCue&&now-lastAt>4000&&!speechSynthesis.speaking){
     const msg=new SpeechSynthesisUtterance(cue);msg.volume=voice;msg.lang='en-US';msg.rate=.98;msg.pitch=1.04;
     const voices=speechSynthesis.getVoices().filter(v=>v.lang.startsWith('en')&&v.localService);
     msg.voice=voices.find(v=>/natural|premium/i.test(v.name))||voices.find(v=>/Aria|Jenny|Zira|Samantha|Ava/i.test(v.name))||voices.find(v=>v.lang===msg.lang)||null;
     speechSynthesis.speak(msg);lastAt=now;lastCue=cue;
   }else if(!cue)lastCue='';
 }
 draw.reset=()=>{if(trip)globalThis.speechSynthesis?.cancel();trip=null;lastCue='';lastAt=-Infinity;yaw=undefined;};
 return draw;
}
