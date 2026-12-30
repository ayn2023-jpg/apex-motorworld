// Run from the repository root. Pin the tree and check every Git blob before publishing.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
const repo='Papyszoo/CC0-Public-Domain-Models',rev='77343cac874f06b73d16ad0063339df7c9ca254c';
const src='https://raw.githubusercontent.com/'+repo+'/'+rev+'/';
const dir='dist/assets/hudson/', seen=new Set(), selected=[], sources={};
fs.mkdirSync(dir,{recursive:true});
async function get(url){
  for(let i=0;i<4;i++)try{
    const res=await fetch(url,{signal:AbortSignal.timeout(25000)});
    if(!res.ok)throw Error(res.status+' '+url);
    return Buffer.from(await res.arrayBuffer());
  }catch(e){if(i===3)throw e;await new Promise(r=>setTimeout(r,1000*2**i));}
}
async function pool(jobs,fn){
  let i=0;
  await Promise.all(Array.from({length:16},async()=>{while(i<jobs.length)await fn(jobs[i++]);}));
}
const tree=JSON.parse(fs.existsSync('build/cc0tree.json')?fs.readFileSync('build/cc0tree.json'):await get('https://api.github.com/repos/'+repo+'/git/trees/'+rev+'?recursive=1'));
if(tree.sha!==rev||tree.truncated)throw Error('Source revision');
const packs=fs.existsSync('build/packs16.json')?JSON.parse(fs.readFileSync('build/packs16.json')):{};
await pool(tree.tree.filter(x=>x.path.endsWith('/pack.json')),async t=>{
  const k=t.path.split('/')[1];if(packs[k]||!/the-base|polyhaven|furniture|restaurant|food|urban|modularstreets|factory|city-kit|roads|road-tiles|market|skate|arcade|train|toy-car|survival|racing|holiday|transport|nature-kit|cyberpunk|car-kit|zombieapoc|city-builder|watercraft|buildings|industrial/.test(k))return;
  const p=JSON.parse(await get(src+t.path));
  if(p.license==='CC0')packs[k]={p,i:JSON.parse(await get(src+'packs/'+k+'/items.json'))};
});
const hash=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
for(const d of ['handheld','market','interiors','city'])for(const f of fs.readdirSync('dist/assets/'+d))if(f.endsWith('.glb'))seen.add(hash(fs.readFileSync('dist/assets/'+d+'/'+f)));
const targets={street:260,vendor:160,retail:320,dining:160,office:150,industrial:200};
const lists=Object.fromEntries(Object.keys(targets).map(k=>[k,[]]));
for(const t of tree.tree){
  if(!t.path.endsWith('.glb')||t.size>500000||seen.has(t.sha))continue;
  const [,k,,id]=t.path.split('/'),pack=packs[k],s=pack?.i[id]?.subcategory;
  if(!s||/Firearms|Military|Anatomy|NPCs|Animals|Ruins|Humanoid|Ranged|Melee|Monuments|Doors & Windows/.test(s)||/trash_food|_trash$|torii|^wall|^roof_|^supports|^column|^grand_stand|^tent_|^top$|^top_large|^indicator_|^pickup_heart|^health_pickup|propeller|hubcap|^rail_tram|^tram_rail|^present_|^cabin_roof|_snow_|^train_carriage|^cactus|^character|sled|spline_segment|pickup_health|^wreath|^conveyor_bars|^flag_|^sign_hardware|^pipe_|bowl_corner|^mushroom|sword|^bedroll|^track|^torii|^cartoon/.test(id)||pack.p.license!=='CC0'||/character|_all$|^all_|^floor$|zombie|kit_all/.test(id))continue;
  const add=(cat,role,score=1)=>lists[cat].push({t,k,id,s,role,score:score+(k==='the-base-mesh'?0:1)+(k.startsWith('polyhaven')?10:0)});
  if(!/workbench|work_bench|bench_press|bench_vise|sign_hardware|_road_|^road_|^track/.test(id)&&(/Street & Urban|Plaques & Signs/.test(s)||/traffic|hydrant|barrier|mailbox|bollard|manhole|bus_stop|streetlight|parking|light_(curved|post|square)|lamp_post|street_lamp|bench|^cone|construction|fence|kiosk|pavement|bike_rack/.test(id)))add('street','street',8);
  if(/Cars & Trucks|Trains & Tracks/.test(s)&&!/toy|railroad|track|debris|wheel|kart|tractor|race|corner/.test(k+' '+id)||/publictransport/.test(k))add('street','transit',/train|locomotive|wagon/.test(id)?4:8);
  if(/Trees & Stumps|Foliage/.test(s)&&/tree|bush|hedge|palm/.test(id))add('street','landscape',6);
  if(/rail|scaffold|bridge_pillar|stair|lamp|light|pallet|crate|barrel|box_|^bin|^post|^flag|rack|billboard|^banner|bench|awning|gate|ladder|concrete|column/.test(id))add('street','infrastructure',2);
  if(/awning|^stand_|bucket|umbrella|cart|chalk|flower|picnic|stool|outdoor|plant|^pot_|patio|bench|basket|stanchion|sign_|menu|counter|scaffold|canvas|stall/.test(id)||/Plants & Flowers|Vases & Pots/.test(s))add('vendor','stall',/Kitchenware|Tools|Cooked|Buildings|Modular/.test(s)?1:5);
  if(/Fruits & Vegetables|Fast Food|Baking & Desserts/.test(s))add('vendor','produce',5);
  if(/Seating|Tables & Desks/.test(s)&&!/sofa|armchair|couch|desk/.test(id))add('vendor','patio',3);
  if(/mini-market|mini-arcade/.test(k)&&!/fence/.test(id)||/vending|atm_|mannequin|hanger|store_|arcade|checkout|register|display|shelf|shelves|sneaker/.test(id))add('retail','fixture',10);
  if(/toy-car/.test(k)&&/Cars & Trucks/.test(s)&&!/road|track|tile|^wall/.test(id)||/Gadgets|Audio|Accessories|Playground|Footwear|Instruments|Headgear|Board & Tabletop|Sports Equipment|Decor|Books|Percussion|Computers|Drinks|Appliances|Statues/.test(s))add('retail','goods',6);
  if(/General Props|Kitchenware|Hand Tools|Fast Food|Cooked Meals|Fruits|Storage|Toys|Lighting|Vases|Baking/.test(s))add('retail','goods',2);
  if(/restaurant/.test(k)&&!/environment_(door|floor|wall)|^table_|^jar_/.test(id)&&!/Modular|Buildings|Stairs|Trees|Bathroom/.test(s)||/coffee|espresso|stove|fryer|pizza|kitchen|cutlery|bottle|microwave|oven|^bar_|napkin/.test(id))add('dining','kitchen',6);
  if(/Kitchenware|Cooked Meals|Baking|Drinks|Fast Food/.test(s))add('dining','food',4);
  if(/furniture/.test(k)&&!/Modular|Buildings/.test(s)||/Beds|Bathroom|Computers|Appliances|Tables & Desks|Seating|Storage & Shelves|Lighting/.test(s)){
    if(!/window|wall_|^door|^floor|street|curved|highway|lamp_post/.test(id))add('office','furniture',/chair|desk|monitor|bed|sofa|cabinet|computer|lamp|books|plant|office/.test(id)?7:3);
  }
  if(/vent|air_cond|chimney|antenna|dumpster|barrel|crate|drum|pallet|fire_escape|ladder|duct|toolbox|garbage|tank|skylight|trash|water_tower/.test(id))add('industrial','utility',9);
  if(/Tools|Containers|Workshop|Industrial|Fasteners/.test(s)||/factory-kit/.test(k)&&/conveyor|machine|pipe|box/.test(id))add('industrial','equipment',/conveyor|^button/.test(id)?1:/Hand Tools|Workshop|Tools/.test(s)?7:5);
}
// Rotate sources at comparable relevance. No duplicate bytes across packs.
for(const cat of ['street','office','vendor','dining','retail','industrial']){
  const a=lists[cat].sort((a,b)=>b.score-a.score||a.t.sha.localeCompare(b.t.sha));
  let n=0;
  for(const item of a)if(!seen.has(item.t.sha)){
    selected.push({...item,cat});seen.add(item.t.sha);
    if(++n===targets[cat])break;
  }
  console.log(cat,n);
}
if(selected.length<1250)throw Error('Not enough unique matches');
await pool(selected,async({t,id,k})=>{
  const file=dir+t.sha+'.glb';
  const b=fs.existsSync(file)?fs.readFileSync(file):await get(src+t.path);
  if(b.length!==t.size||hash(b)!==t.sha||b.toString('ascii',0,4)!=='glTF'||b.readUInt32LE(4)!==2||b.readUInt32LE(8)!==b.length)throw Error(t.path);
  const j=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)));
  if(!j.meshes?.length||[...j.buffers,...(j.images||[])].some(x=>x.uri&&!x.uri.startsWith('data:'))||j.meshes.some(m=>m.primitives.some(p=>p.attributes.POSITION==null)))throw Error('External or missing geometry '+t.path);
  if(!fs.existsSync(file))fs.writeFileSync(file,b);
  sources[k]={creator:packs[k].p.creator,website:packs[k].p.website,license:'CC0'};
});
const models=selected.map(({t,k,id,s,role,cat})=>({file:t.sha+'.glb',pack:k,id,category:cat,role,tag:s,source:t.path,bytes:t.size}));
fs.writeFileSync(dir+'PROP_MANIFEST.json',JSON.stringify({src,sources:Object.fromEntries(Object.entries(sources).sort()),models},null,2)+'\n');
console.log(models.length,'verified GLBs',models.reduce((a,b)=>a+b.bytes,0),'bytes');
