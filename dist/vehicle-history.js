// Preserve existing v1 mileage. Never mix odometer totals with a resettable trip.
const prefix='gt11.vehicle.v1.';
const fields=['meters','seconds','peakMps','starts'];
function stats(data){
  return Object.fromEntries(fields.map(key=>[key,Number.isFinite(data?.[key])&&data[key]>=0?data[key]:0]));
}
function read(key){
  try{return stats(JSON.parse(localStorage.getItem(key)));}catch{return stats();}
}
function merge(a,b){
  for(const k of fields)a[k]=Math.max(a[k],b[k]);
  return a;
}
export function vehicleLog(id){
  const key=prefix+id,totals=read(key);
  let elapsed=0,dirty=false,started=false;
  function save(){
    if(!dirty)return;
    try{localStorage.setItem(key,JSON.stringify(totals));dirty=false;elapsed=0;}catch{}
  }
  function imported(){merge(totals,read(key));}
  function visibility(){if(document.hidden)save();}
  window.addEventListener('pagehide',save);
  window.addEventListener('gt-mileage-restore',imported);
  document.addEventListener('visibilitychange',visibility);
  return {get meters(){return totals.meters;},record(distance,state,dt){
    if(Number.isFinite(distance)&&distance>0&&distance<5){
      if(!started){totals.starts++;started=true;}
      totals.meters+=distance;totals.seconds+=dt;
      totals.peakMps=Math.max(totals.peakMps,distance/dt);
      dirty=true;
    }
    elapsed+=dt;
    if(elapsed>=12)save();
    state.coolant=(state.coolant??.13)+(.48+state.throttle*.14-(state.coolant??.13))*.00035;
    return totals.meters;
  },close(){
    window.removeEventListener('pagehide',save);
    window.removeEventListener('gt-mileage-restore',imported);
    document.removeEventListener('visibilitychange',visibility);save();
  }};
}
export function backups(panel){
  const row=document.createElement('div');
  row.className='profile-control';
  row.innerHTML='<span>Driving history<small>Odometers, time driven, peak speeds and starts. Restore keeps the higher totals.</small></span><button type="button">Export</button><button type="button">Restore</button><input type="file" accept=".json" hidden>';
  const [download,restore]=row.querySelectorAll('button'),input=row.querySelector('input'),note=row.querySelector('small');
  download.onclick=()=>{
    try{
      const vehicles={};
      for(const k of Object.keys(localStorage))if(k.startsWith(prefix))vehicles[k.slice(prefix.length)]=read(k);
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([JSON.stringify({format:'gt11-mileage-v1',vehicles},null,2)],{type:'application/json'}));
      a.download='GT-1-1-driving-history.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
      note.textContent='Exported '+Object.keys(vehicles).length+' vehicle records.';
    }catch{note.textContent='Local history is unavailable.';}
  };
  restore.onclick=()=>input.click();
  input.onchange=async()=>{
    const file=input.files[0];if(!file)return;
    try{
      if(file.size>1048576)throw Error();
      const data=JSON.parse(await file.text());
      if(data.format!=='gt11-mileage-v1')throw Error();
      const entries=Object.entries(data.vehicles);
      if(entries.length>512||entries.some(([key,s])=>!/^[-\w.]{1,120}$/.test(key)||!Number.isFinite(s?.meters)||s.meters<0))throw Error();
      for(const [id,s] of entries)localStorage.setItem(prefix+id,JSON.stringify(merge(read(prefix+id),stats(s))));
      window.dispatchEvent(new Event('gt-mileage-restore'));note.textContent='Restored '+entries.length+' records.';
    }catch{note.textContent='Could not restore this file. Choose a GT 1:1 driving history export.';}
    input.value='';
  };
  panel.append(row);
}
