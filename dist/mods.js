import { normalizeTune, tuneOptions } from './tuning.js';

const maxFile=35*1024*1024;
const extensions=new Set(['KHR_materials_clearcoat','KHR_materials_emissive_strength','KHR_materials_ior',
  'KHR_materials_specular','KHR_materials_transmission','KHR_materials_unlit','KHR_materials_volume',
  'KHR_texture_transform','KHR_mesh_quantization','KHR_materials_anisotropy','KHR_materials_iridescence',
  'KHR_materials_sheen','EXT_texture_webp','EXT_texture_avif']);
let dbPromise;
function database() {
  dbPromise??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('apex-weather-mods',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('vehicles',{keyPath:'id'});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(new Error('Your browser could not open the local mod store'));
  }).catch(error=>{dbPromise=null;throw error;});
  return dbPromise;
}
async function operate(mode,fn) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('vehicles',mode);
    const request=fn(tx.objectStore('vehicles'));
    tx.oncomplete=()=>resolve(request.result);
    tx.onerror=tx.onabort=()=>reject(new Error('Your browser could not save or read the mod'));
  });
}
export const listMods=()=>operate('readonly',s=>s.getAll());
export const saveMod=mod=>operate('readwrite',s=>s.put(mod));
export const deleteMod=id=>operate('readwrite',s=>s.delete(id));

async function validateGlb(file) {
  if(file.size<32||file.size>maxFile)throw new Error('Choose a GLB between 32 bytes and 35 MB');
  const start=new DataView(await file.slice(0,20).arrayBuffer());
  const size=start.getUint32(12,true);
  if(start.getUint32(0,true)!==0x46546c67||start.getUint32(4,true)!==2||
      start.getUint32(8,true)!==file.size||start.getUint32(16,true)!==0x4e4f534a||size>5*1024*1024||size+20>file.size)
    throw new Error('Choose a valid glTF 2.0 binary (.glb) file');
  let gltf;
  try {gltf=JSON.parse(await file.slice(20,20+size).text());}
  catch {throw new Error('The GLB scene data could not be read');}
  if(!gltf?.meshes?.length||!gltf?.scenes?.length)throw new Error('The GLB needs a scene and at least one mesh');
  for(const resource of [...(gltf.buffers??[]),...(gltf.images??[])]){
    if(resource.uri!==undefined&&!(typeof resource.uri==='string'&&/^data:(?:application\/octet-stream|application\/gltf-buffer|image\/(?:png|jpeg|webp|avif));base64,[A-Za-z0-9+/=\r\n]+$/i.test(resource.uri)))
      throw new Error('Embed textures and buffers in the GLB before importing it');
  }
  const unsupported=(gltf.extensionsRequired??[]).find(ext=>!extensions.has(ext));
  if(unsupported)throw new Error('Re-export this GLB without '+unsupported);
  const vertices=(gltf.accessors??[]).reduce((sum,a)=>sum+(a.type==='VEC3'?a.count:0),0);
  if(!Number.isFinite(vertices)||vertices>1800000||gltf.meshes.length>600||gltf.nodes?.length>1200||gltf.images?.length>48)
    throw new Error('This model exceeds the browser garage limits. Reduce the model or texture count');
}

export async function readMod(files,catalog) {
  const glb=files.find(f=>/\.glb$/i.test(f.name));
  const config=files.find(f=>/\.json$/i.test(f.name));
  if(!files.length||files.length!==Number(!!glb)+Number(!!config))
    throw new Error('Choose one GLB, one JSON preset, or both together');
  if(glb)await validateGlb(glb);
  let manifest={};
  if(config) {
    if(config.size>32*1024)throw new Error('Keep the JSON preset under 32 KB');
    try {manifest=JSON.parse(await config.text());}
    catch {throw new Error('The preset contains invalid JSON');}
    if(!manifest||typeof manifest!=='object'||Array.isArray(manifest)||manifest.version!==1)
      throw new Error('Use version 1 of the garage mod preset');
  }
  const name=(manifest.name??glb?.name.replace(/\.glb$/i,'').replace(/[_-]+/g,' '))?.trim?.();
  if(!name||name.length>54)throw new Error('Give the mod a name with 1–54 characters');
  const baseId=manifest.base??'vesper';
  if(!catalog.some(car=>car.id===baseId&&!car.isMod))throw new Error('The preset base must be a built-in car ID');
  const front=manifest.front??'+z';
  if(!['+z','-z','+x','-x'].includes(front))throw new Error('Set the front axis to +z, -z, +x or -x');
  const length=manifest.length??4.55;
  if(!Number.isFinite(length)||length<2.5||length>7)throw new Error('Set the model length between 2.5 and 7 meters');
  const cockpit=manifest.cockpit;
  if(cockpit!==undefined&&!['left','center'].includes(cockpit))throw new Error('Set the cockpit to left or center');
  const tune=manifest.tune??{};
  for(const [part,option] of Object.entries(tune)) {
    if(!tuneOptions[part]||!Object.hasOwn(tuneOptions[part].choices,option))
      throw new Error('Unknown garage option '+part);
  }
  return {id:'mod-'+crypto.randomUUID(),name,baseId,front,length,cockpit,tune:normalizeTune(tune),file:glb??null};
}
export function modVehicle(entry,catalog) {
  const base=catalog.find(car=>car.id===entry.baseId&&!car.isMod);
  return base?{...base,id:entry.id,baseId:entry.baseId,name:entry.name,cockpit:entry.cockpit,isMod:true,localAsset:entry.file,
    localFront:entry.front,localLength:entry.length,defaultTune:entry.tune,
    description:entry.file?'Imported GLB with '+base.name+' driving characteristics.':'Local tuning preset for the '+base.name+'.'}:null;
}

