import {worldMap,liveData,destinations} from './worldStreamer.js';
import {openAtlas} from './live-atlas.js';
import { cars, cameraNames, cityDistricts, clamp, formatTime, japan, japanRegions, viewDistances } from './data.js?v=33';
import { factoryTune, normalizeTune, tuneCar, tuneOptions } from './tuning.js?v=31';
import { makeAudio } from './audio.js?v=27';
import { addMusic,readMusic,clearMusic } from './music-library.js?v=21';
import { deleteMod, listMods, modVehicle, readMod, saveMod } from './mods.js?v=33';
import { fleet, flapAngles, flapLimits } from './fleet.js';
import { createCityMap } from './city-map.js?v=23';
import { boats } from './boats.js?v=38';
import { makeGuidance,findRoadRoute,roadsInView } from './road-navigation.js?v=30';
import { metersPerMile,toMph } from './economy.js';
import { mapBearing, mapEdgePoint, sameRunway } from './navigation.js';

import {chooseAssetPack} from './asset-pack.js?v=29';
import { setupInfotainment } from './infotainment.js?v=30';
import { controllerMenus } from './controller.js';
import { setupRooms } from './rooms.js';
import { setupGT } from './gt-editions.js';

const $=id=>document.getElementById(id);
for(const plane of fleet)$('aircraft-choice').add(new Option(plane.name,plane.id));
const settingsKey='apex-weather-settings-v2';
const defaults={quality:'high',camera:'0',units:'kmh',weather:'circuit',daylight:'golden',traffic:'normal',transmission:'auto',assist:'on',repair:'on',volume:'62',track:'usa',car:'vesper',mode:'free',spawn:'5'};
const locations=[worldMap,japan];
const usDepartures=destinations.slice(3);
const choices={quality:['performance','balanced','high','ultra'],camera:['0','1','2'],units:['kmh','mph'],weather:['circuit','dynamic','clear','rain','fog','snow'],daylight:['golden','day','night','cycle'],traffic:['off','light','normal','busy'],transmission:['auto','manual'],assist:['on','off'],repair:['on','off'],track:locations.map(x=>x.id),car:cars.map(x=>x.id),mode:['free'],spawn:[...cityDistricts.map((_,i)=>String(i+1)),...usDepartures.map((_,i)=>'live:'+i)]};
function read(key) {
  for(const source of [key,key+'-recovery']){
    try{
      const parsed=JSON.parse(localStorage.getItem(source));
      if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))return parsed;
    }catch{ /* A previous launch may have interrupted a write. */ }
  }
  return {};
}
function save(key,value) {
  let stored=false;
  try{
    const encoded=JSON.stringify(value);
    localStorage.setItem(key,encoded);stored=true;
    if(key===settingsKey||key==='apex-weather-tunes')localStorage.setItem(key+'-recovery',encoded);
  }catch{ /* Keep playing with session preferences if storage is unavailable. */ }
  if(key===settingsKey)document.dispatchEvent(new CustomEvent('gt-preferences',{detail:{stored}}));
}
const old=read('apex-weather-settings');
Object.assign(defaults,{resolution:'720',viewDistance:'standard',abs:'on',pursuit:'on',sapporoSpawn:'5',japanRegion:'sapporo',consolePage:'media',shuffle:'off',aeb:'on',laneAssist:'off',blindSpot:'on',damageModel:'on',ducking:'on',musicMix:'82',engineMix:'78',effectsMix:'80',cruisePercent:'40',pedestrians:'on',buildingInteriors:'on',landingAirport:'KJFK'});
Object.assign(choices,{resolution:['720','1080','1440','2160'],viewDistance:Object.keys(viewDistances),abs:['on','off'],pursuit:['on','six','off'],sapporoSpawn:['5','12','19','25'],japanRegion:japanRegions.map(r=>r.id),consolePage:['media','navigation','vehicle','audio']});
Object.assign(defaults,{frameLimit:'60',adaptiveResolution:'on',lightingStyle:'blue',firearms:'on',impactStains:'on',rayGlass:'on',shadowDetail:'on',foliageDensity:'normal',chaseDistance:'standard',steeringFeel:'standard'});
const graphicsOptions=['resolution','viewDistance','frameLimit','adaptiveResolution','lightingStyle','rayGlass','shadowDetail','foliageDensity','chaseDistance'];
choices.quality.unshift('auto');
Object.assign(choices,{frameLimit:['30','60','120','display','1000'],adaptiveResolution:['on','off'],
  lightingStyle:['blue','natural','warm'],firearms:['on','off'],impactStains:['on','off'],rayGlass:['on','off'],shadowDetail:['on','off'],foliageDensity:['low','normal','dense'],chaseDistance:['close','standard','wide'],steeringFeel:['smooth','standard','direct']});
if (/\bXbox\b/i.test(navigator.userAgent)) {
  Object.assign(defaults,{quality:'balanced',resolution:'720',viewDistance:'compact',frameLimit:'30'});
}
choices.landingAirport=['KJFK','KLGA'];
for(const key of ['pedestrians','buildingInteriors','shuffle','aeb','laneAssist','blindSpot','damageModel','ducking'])choices[key]=['on','off'];
const savedProfile=read(settingsKey)??{};
const preferences={...defaults,...old,...savedProfile};
if(preferences.track==='sapporo')preferences.track='japan';
const savedCar=preferences.car;
for (const [key,values] of Object.entries(choices)) if (!values.includes(preferences[key])) preferences[key]=defaults[key];
if (!Number.isFinite(Number(preferences.volume))) preferences.volume=defaults.volume;
for(const key of ['musicMix','engineMix','effectsMix'])preferences[key]=String(clamp(Number(preferences[key])||0,0,100));
const oldSpeed=savedProfile.cruisePercent==null?Number(preferences.cruiseMph):NaN;
if(!Number.isFinite(Number(preferences.cruisePercent)))preferences.cruisePercent=defaults.cruisePercent;
const legacyTarget=oldSpeed*160.9344/(cars.find(c=>c.id===preferences.car)?.top||260);
preferences.cruisePercent=String(clamp(Math.round(Number.isFinite(oldSpeed)?legacyTarget:Number(preferences.cruisePercent)),0,100));
delete preferences.cruiseMph;
const storedTunes=read('apex-weather-tunes');
const tunes=Object.fromEntries(cars.map(car=>[car.id,normalizeTune(storedTunes[car.id])]));
const currentCar=()=>tuneCar(cars.find(car=>car.id===preferences.car),tunes[preferences.car]);
const persist=()=>save(settingsKey,preferences);
let session=null,showroom=null,tab='drive',loadId=0,toastTimer;
const rooms=setupRooms({get:$,preferences,save:persist,session:()=>session,
  canChat:()=>!!session&&$('paused').hidden&&!document.querySelector('dialog[open]')});
const gt=setupGT({get:$,session:()=>session,
  launch:async edition=>{if(!$('game').hidden)leaveGame();await start(edition);},
  onGraphics:apply=>session?.setGraphics(apply({...preferences,refreshHint}))});
let activeCity=null,returnToPause=false,lastRace=null,waypoint=null,midtown=null;
let garageReturn=null;
const audioMix=prefs=>({music:Number(prefs.musicMix)/100,engine:Number(prefs.engineMix)/100,effects:Number(prefs.effectsMix)/100,duck:prefs.ducking==='on'});
const infotainment=setupInfotainment({get:$,session:()=>session,openMap,drawRoads:drawGpsRoads,settings:preferences,save:persist,apply(settings){
  session?.music.setMix(audioMix(settings));
  session?.setDrivingOptions(settings);
}});
const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
let refreshHint;
async function estimateDisplayCadence() {
  const intervals=[];
  let previous=await nextFrame();
  for(let sample=0;sample<23;sample++){
    const time=await nextFrame(),interval=time-previous;
    if(interval>4&&interval<42)intervals.push(interval);
    previous=time;
  }
  if(intervals.length<12)return;
  intervals.sort((a,b)=>a-b);
  refreshHint=Math.round(1000/intervals[Math.floor(intervals.length/2)]);
  const label=$('frameLimit').closest('label').querySelector('small');
  label.textContent=`Launcher estimate: ${refreshHint} Hz. Actual FPS depends on the scene.`;
}
estimateDisplayCadence();
function reportSessionLoad(stage) {
  document.dispatchEvent(new CustomEvent('apex-session-load', {detail: stage}));
}

function toast(message) {
  $('toast').textContent=message;
  $('toast').hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('toast').hidden=true,4300);
}
let libraryTracks=[];
function showMusic(tracks){
  libraryTracks=tracks;
  session?.music.setTracks(tracks);
  infotainment.library(tracks);
  $('music-library-status').textContent=tracks.length?`${tracks.length} local ${tracks.length===1?'track':'tracks'} · O to play`:'No local tracks loaded';
  $('clear-music').disabled=!tracks.length;
  $('music-list').replaceChildren(...tracks.map(file=>{
    const item=document.createElement('li');item.textContent=file.name.replace(/\s*\[[^\]]+\](?=\.[^.]+$)|\.[^.]+$/g,'');return item;
  }));
}
readMusic().then(showMusic).catch(()=>{});
$('music-picker').onchange=$('drive-music-picker').onchange=async event=>{
  if(!event.target.files.length)return;
  try{const tracks=await addMusic(event.target.files);showMusic(tracks);}catch(error){toast(error.message);}
  event.target.value='';
};
$('clear-music').onclick=async()=>{try{await clearMusic();showMusic([]);}catch(error){toast(error.message);}};

const activeJapan=()=>japanRegions.find(region=>region.id===preferences.japanRegion)??japanRegions[0];
const regionStarts={
  sapporo:['Sapporo Station','Odori Park','Soseigawa','Hokkaido University'],
  mutsu:['Central Mutsu','Shimokita'],ajigasawa:['Ajigasawa waterfront','Western town'],
  morioka:['Central Morioka','Station district'],miyako:['Central Miyako','Miyako waterfront'],
  muroran:['Central Muroran','Harbor district'],sarabetsu:['Sarabetsu village','Country roads'],
};
for(const region of japanRegions){
  $('japanRegion').add(new Option(region.name,region.id));
  $('travel-city').add(new Option(region.name,region.id));
}
function refreshJapan(){
  const region=activeJapan();
  $('japanRegion').value=region.id;
  $('sapporoSpawn').replaceChildren(...regionStarts[region.id].map((name,i)=>new Option(name,[5,12,19,25][i])));
  $('sapporoSpawn').value=preferences.sapporoSpawn;
  if(!$('sapporoSpawn').value)$('sapporoSpawn').value=preferences.sapporoSpawn='5';
}
function selectTrack(id) {
  preferences.track=id;
  $('city-options').hidden=id!=='usa';
  $('sapporo-options').hidden=id!=='japan';
  const selection=id==='japan'?activeJapan():locations.find(place=>place.id===id);
  $('drive-region').textContent=selection.name;
  $('drive-location').textContent=selection.name;
  $('drive-eyebrow').textContent=id==='japan'?'Japan open world':selection.kind;
  $('drive-intro').textContent=id==='japan'?'Explore seven surveyed cities and towns. Use the city selector here or travel from the map while driving.':
    'Drive the five surveyed NYC boroughs offline, or use the live atlas to travel worldwide.';
  for (const el of document.querySelectorAll('[data-track]')) {
    const active=el.dataset.track===id;
    el.classList.toggle('selected',active);
    el.setAttribute('aria-pressed',active);
    el.querySelector('em').textContent=active?'Selected':locations.find(place=>place.id===el.dataset.track).tag;
  }
  persist();
}
for (const spec of locations) {
  const btn=document.createElement('button');
  btn.className='track-card city-card';
  btn.dataset.track=spec.id;
  btn.style.setProperty('--art',spec===japan?'url(assets/sapporo/map.png)':'url(assets/manhattan/map.webp)');
  const description=spec===worldMap?'Bundled NYC · Live world atlas':'Sapporo and six more locations';
  btn.innerHTML=`<span><span class="track-kind">${spec.kind}</span><strong>${spec.name}</strong><small>${description}</small></span><em></em>`;
  btn.addEventListener('click',()=>selectTrack(spec.id));
  $('track-list').append(btn);
}
refreshJapan();
selectTrack(preferences.track);
$('japanRegion').onchange=()=>{preferences.japanRegion=$('japanRegion').value;preferences.sapporoSpawn='5';refreshJapan();selectTrack('japan');};
function addCarCard(car) {
  const btn=document.createElement('button');
  btn.className='car-card';
  btn.dataset.car=car.id;
  btn.style.setProperty('--paint',car.shade);
  if(car.model!=='sport-car'&&car.model!=='c44'&&!car.localAsset&&!car.commercial&&!car.importedLength) {
    const image=document.createElement('img');image.src='assets/cars/'+car.model+'.webp';image.alt='';image.loading='lazy';btn.append(image);
  }
  const text=document.createElement('span'),title=document.createElement('strong'),label=document.createElement('small');
  title.textContent=car.name;label.textContent=car.isMod?'Local mod':car.model==='sport-car'?'Uploaded model':car.type;
  text.append(title,label);btn.append(document.createElement('i'),text);
  btn.addEventListener('click',()=>selectCar(car));
  $('car-list').append(btn);
}
for(const car of cars)addCarCard(car);

function selectCar(car) {
  preferences.car=car.id;
  updateTuning();
  persist();
}
function updateTuning() {
  const car=currentCar();
  $('car-class').textContent=car.type;
  $('car-name').textContent=car.name;
  $('car-description').textContent=car.description;
  $('remove-mod').hidden=!car.isMod;
  $('spec-list').innerHTML=[
    ['Power',`${car.hp} hp`],['Weight',`${car.mass.toLocaleString('en-US')} kg`],['Top speed',`${car.top} km/h`],['Gears',car.gears.length===1?'Single speed':car.gears.length],
  ].map(([key,value])=>`<div><dt>${key}</dt><dd>${value}</dd></div>`).join('');
  for (const btn of document.querySelectorAll('[data-car]')) {
    const active=btn.dataset.car===car.id;
    btn.classList.toggle('selected',active);
    btn.setAttribute('aria-pressed',active);
  }
  const tuning=tunes[car.id];
  for(const swatch of $('garage-paint-swatches').children){
    swatch.setAttribute('aria-pressed',String(swatch.dataset.paint===tuning.paint));
  }
  for(const part of Object.keys(tuneOptions)){
    const select=$('tune-'+part);
    if(select){
      select.value=tuning[part];
      const fleet=car.commercial==='semi'||car.commercial==='bus';
      select.parentElement.hidden=part==='livery'&&!fleet||part==='cabinFabric'&&car.commercial!=='semi'||part==='exhaust'&&car.profile==='electric';
    }
  }
  showroom?.setCar(car);
}
for(const [value,paint] of Object.entries(tuneOptions.paint.choices)){
  const swatch=document.createElement('button');
  swatch.type='button';swatch.dataset.paint=value;
  swatch.title=paint.label;swatch.setAttribute('aria-label',paint.label);
  if(paint.color!==undefined)swatch.style.setProperty('--swatch','#'+paint.color.toString(16).padStart(6,'0'));
  swatch.onclick=()=>{
    const select=$('tune-paint');select.value=value;select.dispatchEvent(new Event('change'));
  };
  $('garage-paint-swatches').append(swatch);
}
for(const [part,config] of Object.entries(tuneOptions)){
  const label=document.createElement('label'),name=document.createElement('span'),select=document.createElement('select');
  select.id='tune-'+part;
  label.htmlFor=select.id;
  name.textContent=config.label;
  for(const [value,item] of Object.entries(config.choices)) select.append(new Option(item.label,value));
  label.append(name,select);
  $('tuning-controls').append(label);
  select.addEventListener('change',()=>{
    tunes[preferences.car][part]=select.value;
    save('apex-weather-tunes',tunes);
    updateTuning();
  });
}
$('factory-reset').onclick=()=>{
  tunes[preferences.car]={...(currentCar().defaultTune??factoryTune)};
  save('apex-weather-tunes',tunes);
  updateTuning();
};
selectCar(currentCar());

function showMod(entry) {
  const car=modVehicle(entry,cars);
  if(!car||cars.some(c=>c.id===car.id))return null;
  cars.push(car);tunes[car.id]=normalizeTune(storedTunes[car.id]??entry.tune);
  addCarCard(car);
  return car;
}
listMods().then(entries=>{
  for(const entry of entries){
    const added=showMod(entry);
    if(added?.id===savedCar&&preferences.car===defaults.car)selectCar(added);
  }
  updateTuning();
}).catch(()=>{});
$('import-mod').onclick=()=>$('mod-files').click();
$('mod-files').addEventListener('change',async()=>{
  const input=$('mod-files'),files=Array.from(input.files);
  input.value='';
  if(!files.length)return;
  $('import-mod').disabled=true;
  try {
    const entry=await readMod(files,cars);
    await saveMod(entry);
    const car=showMod(entry);
    if(car)selectCar(car);
    toast('Added '+entry.name+' to this browser’s garage');
  } catch(error) {toast(error.message);}
  finally {$('import-mod').disabled=false;}
});
$('remove-mod').onclick=async()=>{
  const car=currentCar();
  if(!car.isMod)return;
  $('remove-mod').disabled=true;
  try {
    await deleteMod(car.id);
    const index=cars.findIndex(c=>c.id===car.id);
    if(index>=0)cars.splice(index,1);
    for(const button of $('car-list').children)if(button.dataset.car===car.id){button.remove();break;}
    delete tunes[car.id];save('apex-weather-tunes',tunes);
    selectCar(cars[0]);
    toast('Removed '+car.name+' from this garage');
  } catch(error) {toast(error.message);}
  finally {$('remove-mod').disabled=false;}
};

async function go(next) {
  tab=next;
  for (const el of document.querySelectorAll('.menu-page')) el.hidden=el.id!==next;
  for (const btn of document.querySelectorAll('[data-tab]')) {
    const active=btn.dataset.tab===next;
    btn.classList.toggle('selected',active);
    if (active) btn.setAttribute('aria-current','page');
    else btn.removeAttribute('aria-current');
  }
  showroom?.setActive(false);
  if (next==='garage') {
    try {
      const {makeShowroom}=await import('./sim.js?v=41');
      if (tab!=='garage'||!$('game').hidden) return;
      showroom??=makeShowroom($('showroom'),currentCar());
      showroom.setActive(true);
    } catch {
      $('showroom').querySelector('.showroom-caption').textContent='3D SHOWROOM REQUIRES WEBGL 2';
    }
  }
}
for (const btn of document.querySelectorAll('[data-tab]')) btn.onclick=()=>go(btn.dataset.tab);
$('home').onclick=()=>go('drive');
const spawnGroups=new Map();
const countryStarts=document.createElement('optgroup');
countryStarts.label='World destinations · Internet required';
countryStarts.append(...usDepartures.map(([name],index)=>new Option(name,'live:'+index)));
$('spawn').append(countryStarts);
for(const [i,label] of cityDistricts.entries()){
  const id=i+1;
  const borough=label.endsWith('Airport')?'Airports':id>=61?'Staten Island':id>=47?'Queens':
    id===46?'Brooklyn':id>=35||id>=14&&id<=16?'The Bronx':id>=18?'Brooklyn':'Manhattan';
  if(!spawnGroups.has(borough)){
    const group=document.createElement('optgroup');group.label=borough;
    spawnGroups.set(borough,group);$('spawn').append(group);
  }
  spawnGroups.get(borough).append(new Option(label,String(id)));
}
for (const name of [...graphicsOptions,'firearms','impactStains','quality','abs','camera','units','weather','daylight','traffic','pursuit','pedestrians','buildingInteriors','transmission','assist','steeringFeel','repair','volume','spawn','sapporoSpawn']) {
  const el=$(name);
  el.value=preferences[name];
  const update=()=>{
    preferences[name]=el.value;
    $('volume-readout').textContent=preferences.volume+'%';
    persist();
    if(graphicsOptions.includes(name)){
      const settings={...preferences,refreshHint};
      session?.setGraphics(gt.settings()?.(settings)??settings);
    }
    if(name==='impactStains')session?.setStains(preferences.impactStains);
    if(name==='firearms')session?.setFirearms(preferences.firearms);
    if(name==='pursuit')session?.setPursuit(preferences.pursuit);
    if(name==='steeringFeel')session?.setDrivingOptions(preferences);
  };
  el.addEventListener('input',update);
}
$('volume-readout').textContent=preferences.volume+'%';
$('asset-pack-picker').onchange=event=>{
  const total=chooseAssetPack(event.target.files);
  $('asset-pack-status').textContent=total?total+' full-quality models loaded for this tab.':'Choose the asset-pack folder from the desktop ZIP.';
  if(total)event.target.value='';
};
$('fullscreen').onclick=async()=>{
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { toast('Fullscreen is unavailable in this window.'); }
};
const dialog=$('controls');
const mapDialog=$('city-map');
const cityMap=createCityMap();
const boatDialog=$("boat-garage");
let selectedDock=null;
for(const boat of boats)$("boat-model").append(new Option(boat.name,boat.id));
function describeBoat(resetPaint=false){
  const spec=boats.find(boat=>boat.id===$("boat-model").value)??boats[0];
  $("boat-spec").textContent=spec.length.toFixed(1)+" m · "+Math.round(spec.top*3600/1852)+" kn · "+spec.mass.toLocaleString()+" kg";
  if(resetPaint)$("boat-paint").value=spec.color;
}
$("boat-model").onchange=()=>describeBoat(true);
$('boat-apply').onclick=async()=>{
  if(!session||!selectedDock)return;
  const button=$('boat-apply');
  button.disabled=true;button.textContent='Preparing berth…';
  try{
    if(await session.launchBoat(selectedDock,$('boat-model').value,$('boat-paint').value))boatDialog.close();
    else $('boat-spec').textContent='Launch failed. Choose another boat or berth.';
  }finally{button.disabled=false;button.textContent='Launch boat';}
};
$("boat-garage-button").onclick=()=>session?.openBoatGarage();
$("boat-return").onclick=()=>session?.returnToCar();
for(const button of document.querySelectorAll("[data-mount]"))button.onclick=()=>session?.adjustDisplayMount(button.dataset.mount);
boatDialog.addEventListener("close",()=>{selectedDock=null;if(session)session.setPause(!$("paused").hidden);});
for (const btn of document.querySelectorAll('[data-open="controls"]')) btn.onclick=()=>{ session?.clearInput(); dialog.showModal(); };
$('close-controls').onclick=()=>dialog.close();
dialog.addEventListener('click',event=>{ if (event.target===dialog) dialog.close(); });

import {navigatorDisplay} from './nyc-guide.js';
const drawGuidance=navigatorDisplay();
const minimap=$('minimap').getContext('2d');
let mapCache=null,flightMapCache=null,mapScale,mapX,mapZ,lastMap=-Infinity,guidance=null,directions=null;
function prepareMinimap(course) {
  waypoint=null;$('end-route').hidden=true;drawGuidance.reset();
  guidance=course.openWorld?makeGuidance(course.data):null;directions=null;
  cityMap.reset();
  lastMap=-Infinity;
  if(course.openWorld) {
    activeCity=course.data;
    midtown=activeCity.meta.spawns.find(point=>point.name==='Midtown');
    const image=new Image();
    flightMapCache=null;
    image.onload=()=>{
      if(mapCache!==image)return;
      const copy=document.createElement('canvas');
      copy.height=960;copy.width=Math.round(960*image.naturalWidth/image.naturalHeight);
      copy.getContext('2d').drawImage(image,0,0,copy.width,copy.height);
      flightMapCache=copy;
    };
    mapCache=image;
    const source=course.data.image??course.data.survey?.image;
    if(source)image.src=source;
    return;
  }
  activeCity=null;
  midtown=null;
  const xs=course.samples.map(p=>p.x),zs=course.samples.map(p=>p.z);
  const minX=Math.min(...xs),minZ=Math.min(...zs),maxX=Math.max(...xs),maxZ=Math.max(...zs);
  mapScale=Math.min(193/(maxX-minX),145/(maxZ-minZ));
  mapX=120+(minX+maxX)*mapScale/2;
  mapZ=92+(maxZ+minZ)*mapScale/2;
  mapCache=document.createElement('canvas');
  mapCache.width=240; mapCache.height=184;
  const ctx=mapCache.getContext('2d');
  ctx.beginPath();
  course.samples.filter((_,i)=>i%4===0).forEach(p=>ctx.lineTo(mapX-p.x*mapScale,mapZ-p.z*mapScale));
  ctx.closePath();
  ctx.strokeStyle='#11141a';
  ctx.lineWidth=12;
  ctx.stroke();
  ctx.strokeStyle='#abb1ba';
  ctx.lineWidth=4;
  ctx.stroke();
  const start=course.sample(25);
  ctx.fillStyle='#f1f1f4';
  ctx.fillRect(mapX-start.x*mapScale-4,mapZ-start.z*mapScale-4,8,8);
}
function drawGpsRoads(ctx,race,route){
  if(!activeCity||race.flying||race.boat)return false;
  const width=ctx.canvas.width,height=ctx.canvas.height;
  const scale=clamp(1.28-race.speed*.013,.67,1.28);
  const toX=p=>width/2+(p.x-race.x)*scale,toY=p=>height/2+(p.z-race.z)*scale;
  const roads=roadsInView(activeCity,race.x,race.z,width*.58/scale);
  if(!roads.length)return false;
  ctx.fillStyle='#14242e';ctx.fillRect(0,0,width,height);
  ctx.beginPath();
  for(const [a,b] of roads){ctx.moveTo(toX(a),toY(a));ctx.lineTo(toX(b),toY(b));}
  ctx.lineCap='round';ctx.strokeStyle='#29434f';ctx.lineWidth=12;ctx.stroke();
  ctx.strokeStyle='#57737e';ctx.lineWidth=4;ctx.stroke();
  if(route?.points?.length>1){
    ctx.beginPath();route.points.forEach(p=>ctx.lineTo(toX(p),toY(p)));
    ctx.strokeStyle='#1d394b';ctx.lineWidth=14;ctx.stroke();
    ctx.strokeStyle='#7ee7d8';ctx.lineWidth=8;ctx.stroke();
  }
  ctx.fillStyle='#c4d8dd';ctx.font='bold 20px system-ui';ctx.fillText('N',17,30);
  ctx.save();ctx.translate(width/2,height/2);ctx.rotate(Math.PI-race.yaw);ctx.scale(1.65,1.65);drawMapArrow(ctx);ctx.restore();
  return true;
}

function drawMinimap(race,now) {
  if (now-lastMap<(race.flying?115:45)) return;
  lastMap=now;
  minimap.clearRect(0,0,240,184);
  if(activeCity&&directions?.points?.length&&!race.flying&&!race.boat)
    return drawGuidance(minimap,activeCity,race,directions,now,!race.onFoot&&Number(preferences.volume)/100);
  if(activeCity){
    const survey=activeCity.usingSurvey&&activeCity.survey;
    const meta=survey?.meta??activeCity.meta;
    if(survey?.image&&!mapCache.getAttribute('src'))mapCache.src=survey.image;
    const target=waypoint??(race.flying?midtown:null);
    const targetDistance=target?Math.hypot(race.x-target.x,race.z-target.z):0;
    const scale=race.flying?105/Math.max(1200,race.altitude*2.1,Math.min(13500,targetDistance)):
      clamp(.88-race.speed*.009,.37,.88);
    const map=race.flying&&flightMapCache?flightMapCache:mapCache;
    const width=map.naturalWidth??map.width,height=map.naturalHeight??map.height;
    const sx=(race.x-meta.minX)/meta.width*width;
    const sy=(race.z-meta.minZ)/meta.depth*height;
    const sw=240/scale*width/meta.width;
    const sh=184/scale*height/meta.depth;
    minimap.fillStyle='#141d27';minimap.fillRect(0,0,240,184);
    const bearing=race.yaw-Math.PI;
    minimap.save();minimap.translate(120,92);minimap.rotate(bearing);minimap.translate(-120,-92);
    if(survey&&mapCache.complete&&mapCache.naturalWidth){
      // Use the NYC raster's own bounds. The live atlas spans the whole planet.
      minimap.save();
      minimap.globalAlpha=.74;
      minimap.drawImage(map,sx-sw,sy-sh,sw*2,sh*2,-120,-92,480,368);
      minimap.restore();
    }else if(activeCity.live){
      // Survey streets and live road graphs remain available independently of aerial imagery.
      minimap.save();
      minimap.globalAlpha=.46;
      for(const zoom of [12,14,15])for(const tile of activeCity.images.values()){
        if(tile.z!==zoom||!tile.texture?.image)continue;
        const s=tile.size*scale,x=120+(tile.ox-race.x)*scale,y=92+(tile.oz-race.z)*scale;
        if(x>275||y>247||x+s< -35||y+s< -63)continue;
        minimap.save();minimap.transform(1,0,0,-1,x,y+s);minimap.drawImage(tile.texture.image,0,0,s,s);minimap.restore();
      }
      minimap.restore();
    }
    else if(mapCache.complete&&mapCache.naturalWidth)minimap.drawImage(map,sx-sw,sy-sh,sw*2,sh*2,-120,-92,480,368);
    if(!race.flying&&!race.boat){
      const nearby=roadsInView(activeCity,race.x,race.z,145/scale);
      minimap.save();minimap.lineCap='round';
      const layers=new Map();
      for(const [a,b,edge] of nearby){
        const width=clamp(Math.round((edge.width||7)*scale),2,16);
        if(!layers.has(width))layers.set(width,new Path2D());
        const path=layers.get(width);
        path.moveTo(120+(a.x-race.x)*scale,92+(a.z-race.z)*scale);
        path.lineTo(120+(b.x-race.x)*scale,92+(b.z-race.z)*scale);
      }
      for(const border of [true,false])for(const [width,path] of layers){
        minimap.lineWidth=width+(border?2:0);minimap.strokeStyle=border?'#0b1523':'#98abba';minimap.stroke(path);
      }
      if(!nearby.length&&activeCity.live){
        minimap.font='bold 11px sans-serif';minimap.fillStyle='#c7e4ef';minimap.fillText('No local roads loaded',9,171);
      }
      minimap.restore();
    }
    if(race.flying){
      minimap.save();
      minimap.lineWidth=1.4;
      for(const airport of meta.airports??[])for(const runway of airport.runways){
        const selected=sameRunway(runway,race.runway);
        minimap.strokeStyle=selected?'#8de1cc':'#a3b1c4';
        minimap.beginPath();
        minimap.moveTo(120+(runway.a[0]-race.x)*scale,92+(runway.a[1]-race.z)*scale);
        minimap.lineTo(120+(runway.b[0]-race.x)*scale,92+(runway.b[1]-race.z)*scale);
        minimap.stroke();
      }
      minimap.restore();
    }
    if(!race.flying&&directions?.points?.length>1){
      minimap.beginPath();
      for(const p of directions.points)minimap.lineTo(120+(p.x-race.x)*scale,92+(p.z-race.z)*scale);
      minimap.strokeStyle='#10243e';minimap.lineWidth=7;minimap.stroke();
      minimap.strokeStyle='#62c9ff';minimap.lineWidth=3.4;minimap.stroke();
    }else if(target&&targetDistance>24){
      const edge=mapEdgePoint((target.x-race.x)*scale,(target.z-race.z)*scale,107,78);
      const x=120+edge.x,y=92+edge.y;
      minimap.save();
      minimap.beginPath();minimap.moveTo(120,92);minimap.lineTo(x,y);
      minimap.setLineDash([5,5]);minimap.strokeStyle='#f6c18b';minimap.globalAlpha=.8;minimap.lineWidth=1.4;minimap.stroke();
      minimap.restore();
      minimap.fillStyle='#ffd2a1';
      minimap.beginPath();minimap.moveTo(x,y-5);minimap.lineTo(x+5,y);minimap.lineTo(x,y+5);minimap.lineTo(x-5,y);
      minimap.closePath();minimap.fill();
    }
    const pilot=race.driverAssist;
    if(pilot?.active&&pilot.preview?.length){
      minimap.save();minimap.lineJoin='round';minimap.lineCap='round';minimap.beginPath();
      minimap.moveTo(120,92);
      for(const [x,z] of pilot.preview)minimap.lineTo(120+(x-race.x)*scale,92+(z-race.z)*scale);
      minimap.strokeStyle='#082d33';minimap.lineWidth=7;minimap.stroke();
      minimap.strokeStyle='#49ffcb';minimap.lineWidth=3;minimap.stroke();
      minimap.resetTransform();const label=(pilot.enhanced?'FSD ULTRA':'PILOT')+'   '+(pilot.reason||pilot.cruise).toUpperCase();
      minimap.font='bold 11px "Instrument Sans",sans-serif';
      minimap.fillStyle='#06161fea';minimap.fillRect(6,158,Math.ceil(minimap.measureText(label).width)+14,20);
      minimap.fillStyle='#6cffda';minimap.fillText(label,13,172);minimap.restore();
    }
    if(target&&!race.flying&&targetDistance>1){
      const pin=mapEdgePoint((target.x-race.x)*scale,(target.z-race.z)*scale,107,78);
      minimap.beginPath();minimap.arc(120+pin.x,92+pin.y,4.6,0,Math.PI*2);
      minimap.fillStyle='#ffc17c';minimap.fill();minimap.strokeStyle='#1b2631';minimap.lineWidth=2;minimap.stroke();
    }
    minimap.restore();
    minimap.fillStyle='#fff';minimap.font='bold 11px sans-serif';minimap.fillText('N',116+107*Math.sin(bearing),96-78*Math.cos(bearing));
    minimap.save();
    minimap.translate(120,92);
    minimap.rotate(-(race.steer||0)*.3);
    drawMapArrow(minimap);
    minimap.restore();
    return;
  }
  minimap.drawImage(mapCache,0,0);
  minimap.save();
  minimap.translate(mapX-race.x*mapScale,mapZ-race.z*mapScale);
  minimap.rotate(-race.yaw);
  drawMapArrow(minimap);
  minimap.restore();
}

function drawMapArrow(ctx) {
  ctx.beginPath();
  ctx.moveTo(0,-10);ctx.lineTo(6,6);ctx.lineTo(0,3);ctx.lineTo(-6,6);ctx.closePath();
  ctx.fillStyle='#ff654f';ctx.fill();
}

function updateHud(race) {
  if(activeCity?.tileSource&&session)gt.tick(session.roomPose(),activeCity.toGPS(race.x,race.z));
  const music=session?.music,playing=music?.nowPlaying;
  $('music-play').hidden=!music?.hasMusic;
  const playLabel=playing&&!playing.paused&&!playing.error?'Pause music':'Play My Music';
  if($('music-play').textContent!==playLabel)$('music-play').textContent=playLabel;
  if($('music-track').textContent!==(playing?.title??''))$('music-track').textContent=playing?.title??'';
  const stars=$('wanted-stars');
  stars.hidden=!race.wanted;
  if(race.wanted){
    stars.textContent='★'.repeat(race.wanted)+'☆'.repeat((race.wantedLimit??5)-race.wanted);
    stars.setAttribute('aria-label',`Wanted level ${race.wanted} of ${race.wantedLimit??5}`);
  }
  lastRace=race;
  const units=preferences.units==='mph';
  const flying=!!race.flying,boating=!!race.boat;
  $("boat-keys").hidden=!boating;
  $("boat-controls").hidden=!boating;
  const deck=$("destroyer-keypad");deck.hidden=race.displayMount==null;
  if(!deck.hidden){
    const a=race.displayAngles,out=$("destroyer-mount-position");
    const line=(race.displayMount===0?"Bow":"Aft")+" turret · "+Math.round(a.azimuth*180/Math.PI)+"° / "+Math.round(a.tilt*180/Math.PI)+"°";
    if(out.value!==line)out.value=line;
  }
  $("boat-garage-button").disabled=!race.dock;
  directions=boating?null:guidance?.update(race,performance.now())??null;
  $('speed').textContent=String(Math.round(flying?race.indicated*3600/1852:race.speed*(boating?3600/1852:units?toMph:3.6))).padStart(3,'0');
  $('speed-unit').textContent=flying?'KIAS':boating?'KN':units?'MPH':'KM/H';
  $('gear-label').textContent=flying?'LANDING GEAR':boating?'PROPULSION':'GEAR';
  $('gear').textContent=flying?(race.gearExtension>.96&&race.gearDown?'DOWN':race.gearExtension<.04&&!race.gearDown?'UP':'TRANSIT'):boating?(race.parked?'⚓':race.gear<0?'R':'D'):race.parked?'P':race.gear<0?'R':race.gear;
  const walking=!!race.onFoot;
  $('hud-mode').textContent=walking?'On foot':flying?race.plane.name:boating?race.boatName:'Open world';
  const gauges=document.querySelector('.gauges');
  const cab=!walking&&!flying&&!boating&&race.camera===1;
  $('hud').classList.toggle('driver-view',cab);
  gauges.hidden=walking||cab;
  $('walk-keys').hidden=!walking;
  $('console-open').hidden=walking;
  const instruction=$('next-turn');
  instruction.hidden=walking||!directions||!Number.isFinite(directions.turnMeters);
  if(!instruction.hidden){
    const m=directions.turnMeters;
    const distance=units?(m<161?Math.round(m*3.28084/10)*10+' ft':(m/1609.344).toFixed(1)+' mi'):
      (m<1000?Math.round(m/5)*5+' m':(m/1000).toFixed(1)+' km');
    const lane=race.driverAssist?.lane==='Holding'&&m<110&&/^Turn /.test(directions.maneuver)?' · Keep '+directions.maneuver.slice(5):'';
    const text=directions.maneuver+' · '+(m<5?'Now':distance)+lane;
    if(instruction.textContent!==text)instruction.textContent=text;
  }
  gauges.classList.toggle('flight-panel',flying);
  gauges.classList.toggle('cockpit-instruments',boating?race.boatCabin:race.camera===1);
  $('flight-instruments').hidden=!flying;
  $('flight-speed-band').hidden=!flying;
  $('autoland-controls').hidden=!flying||!race.availableAutoland;
  $('autoland-switch').disabled=!!(race.flying&&!race.airborne&&!race.autoland);
  $('autoland-switch').textContent=race.autoland?'Cancel autoland':'Autoland (I)';
  $('autoland-status').textContent=race.autoland?race.autoland.phase+' · '+race.autoland.airport+' '+race.autoland.runway:'';
  $('autoland-airport').disabled=!!race.autoland;
  $('aircraft-picker').hidden=flying||!race.canFly;
  $('aircraft-choice').disabled=!!race.boarding;
  if(flying){
    const heading=(Math.round(Math.atan2(Math.sin(race.yaw),-Math.cos(race.yaw))*180/Math.PI)+360)%360;
    const climb=Math.round(race.vertical*196.85/10)*10;
    $('flight-heading').textContent=`HDG ${String(heading).padStart(3,'0')}°`;
    $('flight-vspeed').textContent=`${climb>0?'+':''}${climb} ft/min`;
    const target=flapAngles[race.flapNotch];
    $('flight-flaps').textContent=Math.abs(race.flaps-target)<.6?`FLAPS ${target}°`:`FLAPS ${Math.round(race.flaps)}° → ${target}°`;
    $('attitude-disc').style.transform=`rotate(${-race.bank}rad)`;
    $('attitude-horizon').style.transform=`translateY(${clamp(race.pitch*64,-23,23)}px)`;
    const cap=Math.min(race.plane.max,flapLimits[race.flapNotch],race.gearDown?132:Infinity);
    $('flight-speed-band').style.setProperty('--ias',`${clamp(race.indicated/cap,0,1)*100}%`);
    $('flight-speed-detail').textContent=`GS ${Math.round(race.speed*1.944)} kt · ${race.indicated>cap?'OVERSPEED':`Limit ${Math.round(cap*1.944)} kt`}`;
  }
  $('flight-keys').hidden=!race.flying;
  $('mouse-flight-label').textContent=race.mouseFlight?'Mouse flight on · click to turn off':'Click to fly with mouse';
  document.querySelector('.in-game-keys').hidden=flying||boating||walking;
  $('park-brake').hidden=flying||boating||walking;
  $('flight-switch').hidden=!race.canFly;
  $('flight-switch').disabled=!!race.boarding;
  $('flight-switch').textContent=race.flying?'Return to car (G)':race.boarding?'Loading aircraft…':race.flyover?'Scenic flight (G)':'Fly the airliner (G)';
  $('park-brake').setAttribute('aria-pressed',String(race.parked));
  $('park-brake').textContent=race.parked?'Release parking brake':'Set parking brake';
  $('rpm-fill').style.transform=`scaleX(${Math.min(1,race.rpm)})`;
  $('pedal-throttle').style.transform=`scaleX(${race.throttle})`;
  $('pedal-brake').style.transform=`scaleX(${race.brake})`;
  $('fuel-level').textContent=boating?(race.parked?'At anchor':'Under way'):race.flying?`ALT ${Math.round(race.altitude*3.28084)} ft`:`${(race.fuelAmount??0).toFixed(1)} ${race.fuelUnit??'gal'}`;
  $('trip-economy').hidden=flying||boating;
  $('trip-economy').textContent=flying||boating?'':`${race.efficiency==null?'–':race.efficiency.toFixed(1)} ${race.rateUnit??'MPG'} · ${Math.round(race.engineRPM??0)} RPM`;
  $('damage-level').textContent=race.condition??(race.damage>.20?'Impact damage':'Normal');
  const driver=race.driverAssist,assistStatus=$('assist-status');
  assistStatus.hidden=!driver;
  if(driver){
    const warnings=[driver.left?'◀ BSM':'',driver.aeb==='Braking'?'AEB BRAKING':'',driver.route?(driver.enhanced?'FSD ULTRA · ':'AUTO · ')+driver.cruise.toUpperCase():driver.cruise!=='Off'?'ACC '+driver.cruise.toUpperCase():'',driver.active&&driver.target?Math.round(driver.target/.44704)+' MPH':'',driver.reason,driver.lane==='Holding'?'LANE KEEP':'',driver.right?'BSM ▶':''].filter(Boolean);
    if(assistStatus.textContent!==warnings.join(' · '))assistStatus.textContent=warnings.join(' · ');
    assistStatus.dataset.warning=String(driver.left||driver.right||driver.aeb==='Braking');
  }
  $('vignette').style.setProperty('--impact',String(clamp(race.hit*.73,0,.58)));
  $('hud-weather').textContent=race.weather;
  $('hud-camera').textContent=walking?'Third person':race.flying?['Chase','Flight deck','Wing','City overview'][race.camera]:boating?(race.boatCabin?'Helm':'Chase'):cameraNames[race.camera];
  $('hud-notice').textContent=race.notice;
  $('signal-left').classList.toggle('lit',race.signal===-1||race.signal===2);
  $('signal-right').classList.toggle('lit',race.signal===1||race.signal===2);
  $('signal-hazards').classList.toggle('lit',race.signal===2);
  for(const id of ['signal-left','signal-hazards','signal-right'])$(id).disabled=flying||boating;
  $('vignette').style.setProperty('--flood',String(clamp((race.water??0)*.61,0,.61)));
  $('lap-label').textContent='Session';
  $('lap-time').textContent=formatTime(race.time);
  if(activeCity){
    const target=waypoint??(flying?midtown:null);
    if(directions){
      const divisor=units?metersPerMile:1000;
      $('best-time').textContent=`${directions.maneuver} · ${(directions.meters/divisor).toFixed(2)} ${units?'mi':'km'} to ${directions.label}`;
    }else if(target){
      const heading=String(mapBearing(race,target)).padStart(3,'0');
      const distance=Math.hypot(target.x-race.x,target.z-race.z);
      const divisor=flying?1852:units?1609.344:1000;
      $('best-time').textContent=`${target.name} · ${(distance/divisor).toFixed(1)} ${flying?'NM':units?'mi':'km'} · ${heading}°`;
    }else $('best-time').textContent=`${race.district} · ${(race.travel/(units?1609.344:1000)).toFixed(1)} ${units?'mi':'km'}`;
  }
  $('fps').textContent=race.fps?`${race.fps} FPS${race.renderHeight?` · ${race.renderHeight}p`:''}`:'';
  $('countdown').textContent=race.countdown;
  drawMinimap(race,performance.now());
  infotainment.render(race,directions,music);
}

function setPause(value) {
  if (!session) return;
  session.setPause(value);
  if(value)infotainment.toggle(false);
  $('paused').hidden=!value;
  if (value) $('resume').focus();
  else $('pause').blur();
}
function leaveGame() {
  loadId++;
  session?.dispose();
  session=null;
  gt.end();
  infotainment.toggle(false);
  activeCity=null;lastRace=null;
  if(mapDialog.open)mapDialog.close();
  $('game').hidden=true;
  $('hud').hidden=true;
  $('paused').hidden=true;
  $('loading').hidden=true;
  $('countdown').textContent='';
  $('menu').hidden=false;
  if (tab==='garage') go('garage');
  else $('drive').querySelector('.start').focus({preventScroll:true});
}
async function start(edition) {
  if (!$('game').hidden) return;
  const source=edition?.source;
  const startIndex=source?(edition.start??0):0;
  const id=++loadId;
  const chosen=source?{id:'gt-'+(source.city??'full'),name:source.name}:preferences.track==='japan'?activeJapan():locations.find(place=>place.id===preferences.track);
  const isJapan=!source&&preferences.track==='japan';
  const car=currentCar();
  $('hud-mode').textContent='GT 1:1 · Open World';
  $('hud-track').textContent=chosen.name;
  $('pause-label').textContent=chosen.name+' · '+car.name;
  $('loading-title').textContent=chosen.name;
  $('loading-note').textContent=`Loading ${chosen.name} streets, terrain and your car.`;
  $('cancel-load').textContent='Back to menu';
  document.querySelector('.loading-line').classList.remove('failed');
  showroom?.setActive(false);
  $('game').hidden=false;
  $('loading').hidden=false;
  $('menu').hidden=true;
  reportSessionLoad('engine');
  $('best-time').textContent='';
  $('map-button').disabled=false;
  $('map-button').setAttribute('aria-label','Open '+chosen.name+' map');
  $('flight-switch').title=isJapan?'G to start or leave a scenic flight':'G to board normally · Shift+G for unauthorized boarding';
  $('map-key').hidden=$('pause-map').hidden=false;
  let audio;
  try {
    audio=makeAudio(Number(preferences.volume)/100,audioMix(preferences));
    audio.setShuffle(preferences.shuffle==='on');
    audio.wake();
    const [{makeSession}]=await Promise.all([import('./sim.js?v=41'),nextFrame().then(nextFrame)]);
    if (id!==loadId){audio.dispose();return;}
    reportSessionLoad('world');
    const {loadCityData,cityCourse}=await import('./manhattan.js?v=38');
    let data;
    if(source){
      const [lat,lon,name]=source.starts[startIndex]??source.starts[0];
      data=liveData([name,lat,lon],null,null,source);
    }else if(isJapan)data=await (await import('./sapporo.js?v=27')).loadJapan(chosen.id);
    else if(preferences.spawn.startsWith('live:')){
      data=liveData(usDepartures[Number(preferences.spawn.slice(5))]);
      data.startPoint.livePoint=true;
    }
    else{
      const survey=await loadCityData();
      const departure=survey.meta.spawns.find(point=>point.id===Number(preferences.spawn))??survey.meta.spawns[4];
      data=liveData(destinations[0],survey,departure);
    }
    if(garageReturn?.track===chosen.id&&data.live)Object.assign(data.startPoint,garageReturn,{id:100});
    const course=cityCourse(data,isJapan?preferences.sapporoSpawn:100);
    if(garageReturn?.track===chosen.id){
      if(!data.live)course.spawn(garageReturn);
      garageReturn=null;
    }
    if(id!==loadId){audio.dispose();return;}
    reportSessionLoad('vehicle');
    prepareMinimap(course);
    const created=await makeSession({
      host:$('world'),course,car,audio,options:source?gt.graphics({...preferences,refreshHint}):{...preferences,refreshHint},updateHud,readNavigation:()=>directions,
      readRoomPeers:source?gt.peers:rooms.getPeers,roomRegion:source?(source.city?source.city+'-demo':'usa-full'):isJapan?preferences.japanRegion:'usa',
      reportLoad:stage=>{if(id===loadId)reportSessionLoad(stage);},
      requestPause:()=>{if (!dialog.open&&!mapDialog.open&&session) setPause($('paused').hidden);},
      requestMap:openMap,requestConsole:()=>infotainment.toggle(),consoleControl(action){
        if(action==='open')infotainment.toggle(true);
        else if(action==='map')openMap();
        else if(action==='play')audio.toggleMusic();
        else if(action==='next'||action==='prev')audio.skipTrack(action==='next'?1:-1);
        else if(action==='shuffle'){preferences.shuffle=audio.shuffle?'off':'on';audio.setShuffle(preferences.shuffle==='on');persist();}
        else infotainment.choose(action);
      },readConsole:()=>infotainment.page,readMinimap:()=>$('minimap'),isDialogOpen:()=>dialog.open||$('live-atlas').open||$('room-chat').open||mapDialog.open||boatDialog.open||$('controller-options')?.open,
      requestBoatGarage(dock){
        if(!session||boatDialog.open)return;
        selectedDock=dock;$("boat-garage-title").textContent=dock.name;
        $("boat-model").value=localStorage.getItem("apex-boat")??boats[0].id;
        describeBoat(true);$("boat-paint").value=localStorage.getItem("apex-boat-paint")??$("boat-paint").value;
        session.setPause(true);boatDialog.showModal();
      },
      requestGarage(garage){
        garageReturn={...garage,track:chosen.id};
        leaveGame();
        go('garage');
        toast('Change your car or tune, then select Drive to leave this garage.');
      },
      lost() {
        leaveGame();
        toast('The graphics context closed. Try Balanced quality and start a new session.');
      },
    });
    if(id!==loadId){created.dispose();return;}
    session=created;
    if(source)gt.activate(source,data,startIndex,preferences.daylight);
    audio.setTracks(libraryTracks);
    session.selectAircraft($('aircraft-choice').value);
    $('loading').hidden=true;
    $('hud').hidden=false;
    $('world').querySelector('canvas').focus();
  } catch (error) {
    audio?.dispose();
    if(id!==loadId)return;
    console.error('Could not start driving session',error);
    $('loading-title').textContent='Could not start';
    $('loading-note').textContent='Use a desktop browser with WebGL 2 and hardware acceleration. Try Balanced quality if your graphics device is under load.';
    document.querySelector('.loading-line').classList.add('failed');
    reportSessionLoad('failed');
    if (/asset returned|map data|elevation or road tiles|failed to fetch|networkerror|loading chunk/i.test(error?.message ?? '')) {
      $('loading-note').textContent='The map or game files could not finish loading. Check your connection, then try again or choose another map.';
    }
  }
}

function changeWaypoint(point){
  if(waypoint!==point){
    directions=null;drawGuidance.reset();
    if(!point)session?.cancelWaypoint();
  }
  waypoint=point;guidance?.reset(point);lastMap=-Infinity;
  $('end-route').hidden=!point;
}
$('end-route').onclick=()=>changeWaypoint(null);
function openMap() {
  if(!session||!activeCity||mapDialog.open||$('live-atlas').open)return;
  if(activeCity.live){
    const current=session,wasPaused=!$('paused').hidden;
    current.setPause(true);
    openAtlas(activeCity,lastRace,{route:directions?.points,move:p=>current.respawn(p),active:!!waypoint,waypoint:changeWaypoint,
      close:()=>{if(session===current&&!wasPaused)current.setPause(false);}});return;
  }
  const activeSession=session;
  $('map-title').textContent=activeCity.spec.name;
  $('japan-travel').hidden=preferences.track!=='japan';
  $('travel-city').value=preferences.japanRegion;
  returnToPause=!$('paused').hidden;
  session.setPause(true);
  cityMap.open({
    data:activeCity,race:lastRace,units:preferences.units,waypoint,stations:session.stations,docks:session.docks,
    previewRoute:point=>lastRace?.flying||lastRace?.boat||point.marina?null:findRoadRoute(activeCity,lastRace,point),
    setWaypoint:changeWaypoint,
    async moveCar(point){
      if(session!==activeSession)return false;
      await activeSession.respawn(point);
      return session===activeSession;
    },
  });
}
$('travel-city-button').onclick=()=>{
  const region=$('travel-city').value;
  if(region===preferences.japanRegion)return;
  leaveGame();
  preferences.japanRegion=region;preferences.sapporoSpawn='5';
  refreshJapan();selectTrack('japan');start();
};
$('map-button').onclick=openMap;
$('aircraft-choice').onchange=()=>session?.selectAircraft($('aircraft-choice').value);
$('autoland-airport').value=preferences.landingAirport;
$('autoland-airport').onchange=()=>{preferences.landingAirport=$('autoland-airport').value;persist();session?.selectLandingAirport(preferences.landingAirport);};
$('autoland-switch').onclick=()=>{session?.toggleAutoland($('autoland-airport').value);$('world').querySelector('canvas')?.focus();};
$('flight-switch').onclick=()=>{session?.selectAircraft($('aircraft-choice').value);session?.toggleFlight();$('world').querySelector('canvas')?.focus();};
$('flight-switch').title='G to board normally · Shift+G for unauthorized boarding';
for(const [id,side] of [['signal-left',-1],['signal-hazards',2],['signal-right',1]]){
  $(id).onclick=()=>{session?.toggleSignal(side);$('world').querySelector('canvas')?.focus();};
}
$('music-play').onclick=()=>{session?.music.toggleMusic();$('world').querySelector('canvas')?.focus();};
$('park-brake').onclick=()=>{session?.togglePark();$('world').querySelector('canvas')?.focus();};
$('pause-map').onclick=openMap;
mapDialog.addEventListener('close',()=>{
  if(!session||returnToPause||!$('paused').hidden)return;
  if(document.hidden){setPause(true);return;}
  session.setPause(false);
  $('world').querySelector('canvas')?.focus();
});
for (const btn of document.querySelectorAll('.start')) btn.onclick=start;
controllerMenus(() => document.querySelector('dialog[open]') ??
  (!$('menu').hidden?$('menu'):!$('paused').hidden?$('paused'):!$('loading').hidden?$('loading'):null),
  connected=>document.documentElement.toggleAttribute('data-controller',connected));
$('cancel-load').onclick=leaveGame;
$('leave').onclick=leaveGame;
$('pause').onclick=()=>setPause(true);
$('resume').onclick=()=>setPause(false);
$('restart').onclick=()=>{session?.restart();setPause(false);};
window.addEventListener('keydown',event=>{
  if (!session||document.querySelector('dialog[open]')||event.code!=='Escape'||event.repeat) return;
  event.preventDefault();
  setPause($('paused').hidden);
});
document.addEventListener('visibilitychange',()=>{ if (document.hidden&&session) setPause(true); });

window.addEventListener('keydown',event=>{
  if(event.repeat||event.target.matches?.('input,textarea,select'))return;
  if(event.key==='/'&&!document.querySelector('dialog[open]')){
    event.preventDefault();
    if(rooms.openChat())return;

  }
});
