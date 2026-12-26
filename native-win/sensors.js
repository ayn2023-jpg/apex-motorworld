// Project walkers onto the driver's swept lane, including the front overhang.
export function crossingLimit(people,n,desired,fx,fz,wet){
 const brake=(n.kind?2.85:3.7)*(1-.27*wet);
 const range=10+n.speed*1.2+n.speed*n.speed/(2*brake);
 for(const p of people){
   const dx=p.x-n.x,dz=p.z-n.z;
   if(Math.abs(dx)>range||Math.abs(dz)>range)continue;
   const along=dx*fx+dz*fz,side=dx*fz-dz*fx;
   const gap=along-n.bodyLength*.5;
   if(along<0||gap>range)continue;
   const t=Math.min(2.4,Math.max(0,gap)/Math.max(2,n.speed));
   const lateral=side+(p.vx*fz-p.vz*fx)*t;
   const margin=n.bodyWidth*.5+.6;
   if(Math.abs(side)<margin||Math.abs(lateral)<margin||side*lateral<0)
     desired=Math.min(desired,Math.sqrt(2*brake*Math.max(0,gap-1.7)));
 }
 return desired;
}
