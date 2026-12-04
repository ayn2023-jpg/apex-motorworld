let opening;
function database(){
  opening??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('apex-weather-music',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('library');
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(new Error('Music storage is unavailable in this browser'));
  }).catch(error=>{opening=null;throw error;});
  return opening;
}
async function access(mode,operation){
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('library',mode),request=operation(tx.objectStore('library'));
    tx.oncomplete=()=>resolve(request.result);
    tx.onerror=tx.onabort=()=>reject(new Error('Your browser could not save the music library'));
  });
}
export async function readMusic(){return await access('readonly',store=>store.get('tracks'))??[];}
export async function addMusic(files){
  const tracks=await readMusic();
  const fresh=Array.from(files).filter(file=>file.size&&/\.(?:aac|m4a|mp3|wav|ogg|flac|opus|aif|aiff)$/i.test(file.name));
  if(!fresh.length)throw new Error('Select a supported audio file');
  const merged=new Map(tracks.map(file=>[file.name,file]));
  for(const file of fresh)merged.set(file.name,file);
  const library=[...merged.values()];
  await access('readwrite',store=>store.put(library,'tracks'));
  return library;
}
export const clearMusic=()=>access('readwrite',store=>store.delete('tracks'));
