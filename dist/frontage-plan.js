import * as T from './vendor/three.module.js';

// All dimensions are metres in the entrance frame. +Z points to the street.
export function frontagePlan(a,room,n){
  const step=room.step,deck=room.kind==='mall'&&n<a.levels?2:1;
  const front=Math.min(room.half-.08,a.width*(.5-Math.abs(a.offset||0))-.025);
  const door=n===1?Math.min(front,a.station?2.1:.94):0;
  const curtain=room.large&&(room.kind==='office'&&a.levels>=7||room.kind==='mall');
  const sill=curtain?.14:.36,head=curtain?step-.27:Math.min(step-.23,2.48);
  const walls=[],windows=[];
  function wall(lo,hi,b,t){
    if(hi-lo>.001&&t-b>.001)walls.push({lo,hi,b,t});
  }
  for(let i=0;i<deck;i++){
    const y=i*step,gap=i?0:door;
    wall(-gap,gap,y+2.62,y+step);
    for(const side of [-1,1]){
      const start=side<0?-front:gap,end=side<0?-gap:front;
      wall(start,end,y,y+sill);wall(start,end,y+head,y+step);
      wall(side<0?-room.half:front,side<0?-front:room.half,y,y+step);
      const count=Math.ceil((end-start)/(curtain?1.92:1.35));
      for(let j=0;j<count;j++){
        const w=(end-start)/count;
        if(w>.05)windows.push({x:start+(j+.5)*w,y:y+(head+sill)/2,h:head-sill,w,floor:n+i});
      }
    }
  }
  return {step,deck,front,door,sill,head,walls,windows,curtain};
}
export function assertNoShellInteriorOverlap(parts,door){
  const path=new T.Box3(new T.Vector3(-door+.045,.04,-.3),new T.Vector3(door-.045,2.48,.3));
  for(const mesh of parts){
    const bounds=new T.Box3().setFromObject(mesh);
    if(!Number.isFinite(bounds.min.z)||bounds.min.z<-.0001||door>0&&path.intersectsBox(bounds))
      throw Error('Invalid facade clearance: '+mesh.name);
  }
}
// Clip the actual surveyed triangles (including the shadow caster). Preserve
// all vertex attributes by interpolation. Restore the tile on lobby release.
const owners=new WeakMap();
export function registerShell(mesh){owners.set(mesh.geometry,mesh);}
// Validate the walking volume, including player radius, against the same
// rectangles used by movement. The two jambs sit outside this clearance.
export function validatePassages(room){
  if(!room.large)return;
  const lanes=(room.shops??[]).map(({x,z,s})=>({x:x+s*1.02,z,d:2.95,w:1.42}));
  if(room.door)lanes.push({x:0,z:-.96,d:Math.min(1.25,room.door*1.45),w:1.94});
  for(const lane of lanes)for(const o of room.objects){
    if(Math.abs(lane.x-o.x)<(lane.d+o.d)/2+.21&&Math.abs(lane.z-o.z)<(lane.w+o.w)/2+.2)
      throw Error('Blocked walking clearance in '+room.key);
  }
}
let restore;
export function cutShell(a,room){
  if(restore?.room===room)return;
  restore?.();restore=null;
  const src=a?.geometry,owner=owners.get(src);
  if(!owner)return;
  const {position}=src.attributes,p=position.array;
  const {front,deck,step}=room.grid,y=room.root.position.y;
  const kept=[],patches=[];
  const local=i=>{
    const dx=p[i]-a.x,dz=p[i+2]-a.z;
    return [dx*a.nz-dz*a.nx,p[i+1]-y,dx*a.nx+dz*a.nz];
  };
  const planes=[[0,1,-front],[0,-1,-front],[1,1,-.025],[1,-1,-deck*step],[2,1,-.18],[2,-1,-.18]];
  const names=Object.keys(src.attributes);
  const dx=front*Math.abs(a.nz)+.19,dz=front*Math.abs(a.nx)+.19;
  for(let i=0;i<p.length;i+=9){
    // Reject whole triangles before allocating door-local clipping polygons.
    if(Math.max(p[i],p[i+3],p[i+6])<a.x-dx||Math.min(p[i],p[i+3],p[i+6])>a.x+dx||
      Math.max(p[i+2],p[i+5],p[i+8])<a.z-dz||Math.min(p[i+2],p[i+5],p[i+8])>a.z+dz||
      Math.max(p[i+1],p[i+4],p[i+7])<y-.025||Math.min(p[i+1],p[i+4],p[i+7])>y+deck*step){
      kept.push(i/3,i/3+1,i/3+2);continue;
    }
    const x=local(i),b=local(i+3),c=local(i+6);
    if(planes.some(([k,s,m])=>s*x[k]<=m&&s*b[k]<=m&&s*c[k]<=m)||
       Math.abs(src.attributes.normal.getY(i/3))>.7){
      kept.push(i/3,i/3+1,i/3+2);continue;
    }
    let poly=[x,b,c].map((v,j)=>v.concat(j===0?1:0,j===1?1:0,j===2?1:0));
    for(const [k,s,m] of planes){
      if(poly.length<3)break;
      const out=[],inside=[];
      let prev=poly.at(-1),d=s*prev[k]-m;
      for(const v of poly){
        const e=s*v[k]-m;
        if((d<0)!==(e<0)){
          const mid=prev.map((q,j)=>q+(v[j]-q)*d/(d-e));
          inside.push(mid);out.push(mid);
        }
        (e<0?out:inside).push(v);prev=v;d=e;
      }
      for(let j=2;j<out.length;j++)for(const v of [out[0],out[j-1],out[j]])patches.push([i/3,v]);
      poly=inside;
    }
  }
  if(kept.length===position.count)return;
  const g=new T.BufferGeometry();
  for(const key of names){
    const {array,itemSize:w}=src.attributes[key],attr=new Float32Array(array.length+w*patches.length);
    attr.set(array);
    patches.forEach(([i,v],j)=>{
      for(let k=0;k<w;k++){
        const o=i*w+k;
        attr[array.length+j*w+k]=array[o]*v[3]+array[o+w]*v[4]+array[o+2*w]*v[5];
      }
    });
    g.setAttribute(key,new T.BufferAttribute(attr,w));
  }
  for(let j=0;j<patches.length;j++)kept.push(position.count+j);
  g.setIndex(kept);owner.geometry=g;
  restore=()=>{owner.geometry=src;g.dispose();};restore.room=room;
}
