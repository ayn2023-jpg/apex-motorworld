import * as T from './vendor/three.module.js';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';

// One catalog per session. Slots contain transforms, never a copy of a scene.
const base=new URL('./assets/hudson/',import.meta.url),loader=new GLTFLoader();
const slots=new Set(),cache=new Map(),batches=new Map(),pending=new Set(),failed=new Set();
let catalog,loading,previous=-Infinity,serial=0;
const tests={
  // Scale models on collectors' shelves use the same catalog as full-size
  // objects. Large or mounted assets never enter the small countertop pool.
  collectibles:m=>m.role==='transit'||m.role==='landscape'||m.role==='street',
  housewares:m=>m.role==='furniture'||m.role==='fixture'||m.role==='goods',
  hardware:m=>m.category==='industrial',
  gourmet:m=>m.category==='vendor'||m.category==='dining',
  bench:m=>m.role==='street'&&/^(park_bench|urban_bench|garden_bench|lutyens_bench|ornate_bench|bench$)/.test(m.id),
  street:m=>m.role==='street'&&/bench|trash|bin|cone|hydrant|bollard|barrier|mail|parking|bike|newspaper|meter/.test(m.id),
  transit:m=>m.role==='transit'&&/bicycle|bike|scooter/.test(m.id),
  tree:m=>m.role==='landscape'&&!/palm|stump/.test(m.id),
  vendor:m=>m.role==='stall'&&/counter|stool|cart|basket|table|crate|barrel/.test(m.id),
  produce:m=>m.role==='produce',
  greens:m=>/plant|cactus|flower|fern|ficus/.test(m.id)&&m.role==='stall',
  retail:m=>m.role==='goods'&&!/hanger|wall|washer|statue_block|ceiling|refrigerator|chandelier/.test(m.id),
  shelf:m=>m.role==='fixture'&&/^shelf_|^display_table|arcade_machine/.test(m.id),
  dining:m=>m.category==='dining'&&/dish|drink|plate|cup|bowl|food|coffee|cake|bottle|bread|pizza|fruit|burger|chopstick|sandwich|meal|sushi/.test(m.id),
  office:m=>m.role==='furniture'&&/cabinet|shelf|book|locker|dresser|sofa|couch|armchair/.test(m.id)&&!/wall|upper|hanging|corner|kitchen/.test(m.id),
  alley:m=>m.role==='utility'&&/trash|garbage|pallet|barrel|drum|crate|dumpster/.test(m.id),
  roof:m=>/^(ac_stacked|ac_side|water_tower|vent_0[12]|air_vent_01)$/.test(m.id),
  tools:m=>m.role==='equipment'&&/toolbox|case|box|anvil|barrel|container|crate|bucket/.test(m.id)
};
function start(){
  loading??=fetch(new URL('PROP_MANIFEST.json',base)).then(r=>r.json()).then(({models})=>{
    catalog=Object.fromEntries(Object.entries(tests).map(([k,f])=>[k,models.filter(f)]));
  }).catch(e=>console.warn('Prop library unavailable',e));
}
export function slot(root,key,x,y,z,width,height,yaw=0){
  if(typeof document==='undefined')return;
  start();
  const s={root,key,pos:new T.Vector3(x,y,z),width,height,yaw,world:new T.Vector3()};
  slots.add(s);
  if(!root.userData.stocked){
    root.userData.stocked=true;
    const forget=()=>{
      if(root.userData.parked)return;
      for(const p of slots)if(p.root===root)slots.delete(p);
      previous=-Infinity;
    };
    root.addEventListener('removed',forget);
    root.addEventListener('retire',forget);
  }
}
// Bake node transforms into a uniform bottom-centre coordinate system without
// altering the source mesh, its UVs or its material assignments.
export function normalize(scene){
  scene.updateMatrixWorld(true);
  const bounds=new T.Box3().setFromObject(scene,true),size=bounds.getSize(new T.Vector3());
  const center=bounds.getCenter(new T.Vector3());center.y=bounds.min.y;
  const span=Math.max(size.x,size.z);
  if(!Number.isFinite(span+size.y)||span<.00001||size.y<.00001)throw Error('Invalid bounds');
  const parts=[],offset=new T.Matrix4().makeTranslation(-center.x,-center.y,-center.z);
  scene.traverse(o=>{
    if(!o.isMesh)return;
    parts.push({geometry:o.geometry,material:o.material,local:offset.clone().multiply(o.matrixWorld)});
  });
  if(!parts.length)throw Error('No surface');
  return {span,height:size.y,parts};
}
async function load(file){
  pending.add(file);
  try{
    const {scene}=await loader.loadAsync(new URL(file,base).href);
    cache.set(file,normalize(scene));previous=-Infinity;
  }catch(e){failed.add(file);console.warn('Skipped prop',file,e.message);}
  finally{pending.delete(file);}
}
function drop(group){for(const mesh of group){mesh.removeFromParent();mesh.dispose();}}
function trim(used){
  for(const [file,entry] of cache){
    if(cache.size<=80)break;
    if(used.has(file))continue;
    const resources=new Set();
    for(const {geometry,material} of entry.parts){
      resources.add(geometry);
      for(const m of [material].flat()){
        resources.add(m);for(const v of Object.values(m))if(v?.isTexture)resources.add(v);
      }
    }
    resources.forEach(r=>r.dispose());cache.delete(file);
  }
}
export function resetStock(scene){
  for(const group of batches.values())drop(group);
  batches.clear();slots.clear();previous=-Infinity;
}
const origin=new T.Vector3(),matrix=new T.Matrix4(),part=new T.Matrix4();
const ahead=new T.Vector3(),towards=new T.Vector3();
export async function preloadStock(scene,eye){
  start();await loading;
  const deadline=performance.now()+12000;
  for(let pass=0;pass<15&&performance.now()<deadline;pass++){
    previous=-Infinity;streamStock(scene,eye);
    if(!pending.size)break;
    while(pending.size&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,16));
  }
}
export function streamStock(scene,eye,camera){
  if(camera)camera.getWorldDirection(ahead);
  const now=performance.now();
  if(!catalog||now-previous<180)return;
  previous=now;serial++;
  const list=[],used=new Map(),draw=new Map();
  for(const s of slots){
    if(!s.root.parent||!s.root.visible||s.root.userData.retired)continue;
    let parent=s.root;
    while(parent&&parent!==scene&&parent.visible)parent=parent.parent;
    if(parent!==scene)continue;
    if(s.root.userData.stockFrame!==serial){
      s.root.updateWorldMatrix(true,false);s.root.userData.stockFrame=serial;
    }
    s.world.copy(s.pos).applyMatrix4(s.root.matrixWorld);
    s.dist=s.world.distanceToSquared(eye);
    if(camera&&s.dist>16&&towards.subVectors(s.world,eye).dot(ahead)<-Math.max(2,s.width*1.5))continue;
    if(s.dist<(s.width<.65?60:88)**2)list.push(s);
  }
  list.sort((a,b)=>a.dist-b.dist);
  for(const s of list.slice(0,100)){
    const pool=catalog[s.key];if(!pool?.length)continue;
    const seed=Math.abs(Math.round(s.world.x*193+s.world.z*271+s.world.y*37));
    const valid=f=>!failed.has(f)&&!used.get(f)?.some(p=>p.distanceToSquared(s.world)<144);
    if(!s.file||!valid(s.file)){
      // Prefer another instance of an already visible model beyond 12 m.
      s.file=pool.find(m=>used.has(m.file)&&valid(m.file))?.file;
      if(!s.file)for(let j=0;j<pool.length;j++){
        const f=pool[(seed+j)%pool.length].file;
        if(valid(f)){s.file=f;break;}
      }
    }
    if(!s.file||(!used.has(s.file)&&used.size>=38))continue;
    if(!used.has(s.file))used.set(s.file,[]);
    used.get(s.file).push(s.world);
    const source=cache.get(s.file);
    if(!source){
      if(pending.size<3&&!pending.has(s.file))void load(s.file);
      continue;
    }
    const id=s.root.layers.mask+':'+s.file;
    if(!draw.has(id)){

      draw.set(id,[]);
    }
    draw.get(id).push(s);
  }
  for(const [id,group] of batches)if(!draw.has(id)){drop(group);batches.delete(id);}
  for(const [id,group] of draw){
    const {span,height,parts}=cache.get(group[0].file);
    let meshes=batches.get(id);
    if(!meshes||meshes[0].instanceMatrix.count<group.length){
      if(meshes)drop(meshes);
      meshes=parts.map(p=>{
        const m=new T.InstancedMesh(p.geometry,p.material,Math.max(4,group.length));
        m.name='Hudson '+group[0].key;m.receiveShadow=true;m.layers.mask=group[0].root.layers.mask;
        m.instanceMatrix.setUsage(T.DynamicDrawUsage);scene.add(m);return m;
      });
      batches.set(id,meshes);
    }
    group.forEach((s,i)=>{
      const scale=Math.min(s.width/span,s.height/height);
      matrix.makeRotationY(s.yaw).scale(origin.setScalar(scale)).setPosition(s.pos).premultiply(s.root.matrixWorld);
      meshes.forEach((m,j)=>m.setMatrixAt(i,part.multiplyMatrices(matrix,parts[j].local)));
    });
    for(const m of meshes){m.count=group.length;m.instanceMatrix.needsUpdate=true;m.computeBoundingSphere();}
  }
  trim(used);
}
