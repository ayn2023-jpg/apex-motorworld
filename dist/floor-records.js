// NYC DCP PLUTO lot centroids, signed metre coordinates sorted by easting.
let lots,pending;
export function loadFloors(){
  return pending??=fetch(new URL('./assets/manhattan/floors.bin',import.meta.url))
    .then(r=>{if(!r.ok)throw Error('No floor table');return r.arrayBuffer();})
    .then(b=>{if(b.byteLength%5===0)lots=new DataView(b);})
    .catch(()=>{pending=null;});
}
export function floorsFor(a,table=lots){
  if(a.landmark==='Empire State Building')return 102;
  if(!table)return a.levels;
  const radius=Math.min(42,Math.max(a.width,15));
  let low=0,high=table.byteLength/5,score=Infinity,levels=a.levels;
  while(low<high){
    const mid=(low+high)>>1;
    if(table.getInt16(mid*5,true)<a.x-radius)low=mid+1;else high=mid;
  }
  for(let i=low*5;i<table.byteLength;i+=5){
    const dx=table.getInt16(i,true)-a.x;
    if(dx>radius)break;
    const dz=table.getInt16(i+2,true)-a.z;
    const behind=-(dx*a.nx+dz*a.nz),along=Math.abs(dx*a.nz-dz*a.nx),n=table.getUint8(i+4);
    if(behind<1||behind>radius||along>Math.min(16,a.width*.45+1.5)||Math.abs(a.levels-n)>Math.max(2,.45*a.levels))continue;
    const delta=along+Math.abs(behind-Math.min(radius*.55,14))*.5+Math.abs(a.levels-n);
    if(delta<score){score=delta;levels=n;}
  }
  return levels;
}
