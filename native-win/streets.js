// NYC tile coordinates are metric. Only cut paired, full-height wall triangles.
import stations from './firehouses.json' with {type:'json'};
export function entrances(p,tile,data){
 const doors=[], cuts=new Map(),grid=new Map();
 for(let i=0;i+17<p.length;i+=9){
   // City survey exports also use the opposite diagonal and cyclic index order.
   if(p[i]===p[i+3]&&p[i+2]===p[i+5]&&p[i+4]-p[i+1]>2.9&&
      p[i+6]===p[i+9]&&p[i+7]===p[i+10]&&p[i+8]===p[i+11]&&
      p[i+12]===p[i+6]&&p[i+14]===p[i+8]&&p[i+15]===p[i]&&p[i+16]===p[i+1]&&p[i+17]===p[i+2]){
     const pair=p.slice(i,i+18);
     let j=i;for(const v of [12,0,3,12,3,6]){p[j++]=pair[v];p[j++]=pair[v+1];p[j++]=pair[v+2]}
   }
   const x=p[i],z=p[i+2],X=p[i+3],Z=p[i+5],h=p[i+7],y=p[i+1];
   const len=Math.hypot(X-x,Z-z);
   if(len<3.3||h-y<3||p[i+6]!==X||p[i+8]!==Z||p[i+9]!==x||p[i+11]!==z||
      p[i+10]!==y||p[i+12]!==X||p[i+14]!==Z||p[i+13]!==h||
      p[i+15]!==x||p[i+17]!==z||p[i+16]!==h||Math.abs(y-p[i+4])>.65)continue;
   const u=(X-x)/len,v=(Z-z)/len,cx=(x+X)/2,cz=(z+Z)/2;
   const base=data.getHeight(cx,cz);
   if(Math.abs(base-y)>1.2||h-base<2.9)continue;
   for(const sign of [1,-1]){
     const nx=-v*sign,nz=u*sign;
     let road=false;
     for(let d=2;d<=38;d+=2){
       const type=data.getCell(cx+nx*d,cz+nz*d);
       if(type===5&&d<=2)continue;
       if(type===5||type===0)break;
       if(type===2||type===7||type===8||type===9){road=true;break}
     }
     if(!road&&![1,3,4].includes(data.getCell(cx+nx*3,cz+nz*3)))continue;
     const k=Math.floor(cx/7)+','+Math.floor(cz/7);
     if(grid.has(k))break;
     grid.set(k,true);
     const door={width:len,x:cx,z:cz,y:base,nx,nz,h,levels:Math.max(1,Math.round((h-base)/3.25)),id:cx+','+cz,...tile.tags?.[i]};
     doors.push(door);cuts.set(i,{u,v,len,door});break;
   }
   i+=9;
 }
 if(!doors.length)return {doors,p};
 for(const [x,z,name] of stations){
   if(Math.abs(x-tile.ox)>300||Math.abs(z-tile.oz)>300)continue;
   let best,range=32;
   for(const a of doors){
     const d=Math.hypot(a.x-x,a.z-z);
     if(d<range&&a.width>=5.4){best=a;range=d}
   }
   if(best)best.station=name;
 }
 const out=new Float32Array(p.length+36*doors.length);
 let start=0,j=0;
 for(const [i,{u,v,len,door}] of cuts){
   out.set(p.subarray(start,i),j);j+=i-start;start=i+18;
   const {x,y,z,h}=door;
   function quad(a,b,l,r,t){
     const A=[x+a*u,l,z+a*v],C=[x+b*u,t,z+b*v];
     out.set([...A,C[0],r,C[2],...C,...A,...C,A[0],t,A[2]],j);j+=18;
   }
   const w=door.station?2.08:1;quad(-len/2,-w,p[i+1],y-.22,h);quad(w,len/2,y-.22,p[i+4],h);
   quad(-w,w,y+2.55,y+2.55,h);
 }
 out.set(p.subarray(start),j);
 return {doors,p:out};
}
