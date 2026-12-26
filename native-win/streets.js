// NYC tile coordinates are metric. Only cut paired, full-height wall triangles.
export function entrances(p,tile,data){
 const doors=[], cuts=new Map(),grid=new Map();
 for(let i=0;i+17<p.length;i+=9){
   const x=p[i],z=p[i+2],X=p[i+3],Z=p[i+5],h=p[i+7],y=p[i+1];
   const len=Math.hypot(X-x,Z-z);
   if(len<4||h-y<3||p[i+6]!==X||p[i+8]!==Z||p[i+9]!==x||p[i+11]!==z||
      p[i+10]!==y||p[i+12]!==X||p[i+14]!==Z||p[i+13]!==h||
      p[i+15]!==x||p[i+17]!==z||p[i+16]!==h||Math.abs(y-p[i+4])>.65)continue;
   const u=(X-x)/len,v=(Z-z)/len,cx=(x+X)/2,cz=(z+Z)/2;
   const base=data.getHeight(cx,cz);
   if(Math.abs(base-y)>1.2||h-base<2.9)continue;
   for(const sign of [1,-1]){
     const nx=-v*sign,nz=u*sign;
     let road=false;
     for(let d=2;d<=24;d+=2){
       const type=data.getCell(cx+nx*d,cz+nz*d);
       if(type===5||type===0)break;
       if(type===2||type===7){road=true;break}
     }
     if(!road)continue;
     const k=Math.floor(cx/7)+','+Math.floor(cz/7);
     if(grid.has(k))break;
     grid.set(k,true);
     const door={x:cx,z:cz,y:base,nx,nz,h,levels:Math.max(1,Math.round((h-base)/3.25)),id:cx+','+cz,...tile.tags?.[i]};
     doors.push(door);cuts.set(i,{u,v,len,door});break;
   }
   i+=9;
 }
 if(!doors.length)return {doors,p};
 const out=new Float32Array(p.length+36*doors.length);
 let start=0,j=0;
 for(const [i,{u,v,len,door}] of cuts){
   out.set(p.subarray(start,i),j);j+=i-start;start=i+18;
   const {x,y,z,h}=door;
   function quad(a,b,l,r,t){
     const A=[x+a*u,l,z+a*v],C=[x+b*u,t,z+b*v];
     out.set([...A,C[0],r,C[2],...C,...A,...C,A[0],t,A[2]],j);j+=18;
   }
   quad(-len/2,-1,p[i+1],y-.22,h);quad(1,len/2,y-.22,p[i+4],h);
   quad(-1,1,y+2.55,y+2.55,h);
 }
 out.set(p.subarray(start),j);
 return {doors,p:out};
}
