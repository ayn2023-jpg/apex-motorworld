const bucketSize=24;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

export function roadProfile(points,terrain,bridge,level,size){
  let length=0;
  const distances=points.map((point,i)=>length+=i?point.distanceTo(points[i-1]):0);
  const atEdge=p=>p.x<=0||p.z<=0||p.x>=size||p.z>=size;
  const openStart=atEdge(points[0]),openEnd=atEdge(points.at(-1));
  const clearance=clamp(level*5.6,5.6,16.8);
  const approach=Math.min(Math.max(42,clearance*12),length*.48);
  const start=terrain(points[0].x,points[0].z),end=terrain(points.at(-1).x,points.at(-1).z);
  return points.map((p,i)=>{
    const run=distances[i];
    const ramp=bridge?clamp(Math.min(openStart?1:run/approach,openEnd?1:(length-run)/approach),0,1):0;
    const blend=ramp*ramp*(3-2*ramp);
    const h=terrain(p.x,p.z);
    // Keep the bridge deck from following short DEM bumps while matching
    // the same terrain height and clearance at clipped tile edges.
    const line=start+(end-start)*run/Math.max(length,.01);
    const seam=clamp(Math.min(openStart?run:80,openEnd?length-run:80)/65,0,1);
    const grade=bridge?Math.max(h+.35,h+(line-h)*seam+clearance):h;
    return {x:p.x,z:p.z,y:h+(grade-h)*blend};
  });
}

export function roadSurfaces(roads,size){
  const columns=Math.ceil(size/bucketSize)+2;
  const key=(x,z)=>(Math.floor(z/bucketSize)+1)*columns+Math.floor(x/bucketSize)+1;
  const buckets=new Map();
  for(const road of roads){
    const path=road.profile;
    const width=road.width*.5;
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
      if(length<.02)continue;
      const segment={a,b,publicWay:road.publicWay,fx:dx/length,fz:dz/length,length,width,level:road.level,surface:road.surface??'road',slope:(b.y-a.y)/length};
      for(let z=Math.max(-1,Math.floor((Math.min(a.z,b.z)-width)/bucketSize));z<=Math.min(columns-2,Math.floor((Math.max(a.z,b.z)+width)/bucketSize));z++){
        for(let x=Math.max(-1,Math.floor((Math.min(a.x,b.x)-width)/bucketSize));x<=Math.min(columns-2,Math.floor((Math.max(a.x,b.x)+width)/bucketSize));x++){
          const id=(z+1)*columns+x+1;
          if(!buckets.has(id))buckets.set(id,[]);
          buckets.get(id).push(segment);
        }
      }
    }
  }
  return (x,z,previous,heading,level)=>{
    let result=null,best=Infinity;
    for(const s of buckets.get(key(x,z))??[]){
      if(level!==undefined&&s.level!==level)continue;
      const dx=x-s.a.x,dz=z-s.a.z,along=dx*s.fx+dz*s.fz;
      const edge=distanceToSpan(along,s.length);
      const across=dx*s.fz-dz*s.fx;
      if(edge>.7||Math.abs(across)>s.width+.22)continue;
      const y=s.a.y+s.slope*clamp(along,0,s.length);
      const rise=previous===undefined?0:Math.abs(y-previous);
      if(rise>2.35&&level===undefined)continue;
      const alignment=heading===undefined?1:Math.abs(Math.sin(heading)*s.fx+Math.cos(heading)*s.fz);
      const cost=rise*2.8+edge*4+(1-alignment)*2.3+Math.abs(across)/s.width;
      if(cost>=best)continue;
      best=cost;result={y,inside:s.width-Math.abs(across),publicWay:s.publicWay,level:s.level,surface:s.surface,slopeX:s.slope*s.fx,slopeZ:s.slope*s.fz};
    }
    return result;
  };
}

function distanceToSpan(along,length){return Math.max(0,-along,along-length);}
