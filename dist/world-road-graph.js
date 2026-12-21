// Keep source junction vertices separate from the resampled road ribbons.
function clipSegment(a,b,size){
  const dx=b.x-a.x,dz=b.z-a.z;
  let start=0,end=1;
  for(const [p,q] of [[-dx,a.x],[dx,size-a.x],[-dz,a.z],[dz,size-a.z]]){
    if(!p){if(q<0)return null;continue;}
    if(p<0)start=Math.max(start,q/p);
    else end=Math.min(end,q/p);
    if(end<=start)return null;
  }
  return [a.x+dx*start,a.z+dz*start,a.x+dx*end,a.z+dz*end];
}

export function buildRoadGraph(tiles){
  const points=[],edges=[],nodes=new Map(),endpoints=new Map(),segments=[],written=new Set();
  const bucketSize=40;
  function key(x,z,level){
    return level+'/'+Math.floor(x/bucketSize)+'/'+Math.floor(z/bucketSize);
  }
  function node(x,z,level){
    const id=level+'/'+Math.round(x)+'/'+Math.round(z);
    let index=nodes.get(id);
    if(index===undefined){index=points.length;nodes.set(id,index);points.push([x,z]);}
    return index;
  }
  function endpoint(index,level){
    const cell=key(...points[index],level);
    let bucket=endpoints.get(cell);
    if(!bucket){bucket=new Set();endpoints.set(cell,bucket);}
    bucket.add(index);
  }
  for(const tile of tiles){
    for(const road of tile.features?.roads??[]){
      const path=road.drivePoints;
      if(!path||path.length<2)continue;
      for(let i=1;i<path.length;i++){
        const part=clipSegment(path[i-1],path[i],tile.size);
        if(!part)continue;
        const [x,z,ex,ez]=part,level=road.level;
        if(Math.hypot(ex-x,ez-z)<.55)continue;
        const atGrade=(x,z)=>x>.05&&z>.05&&x<tile.size-.05&&z<tile.size-.05;
        const startLevel=level>0&&i===1&&atGrade(x,z)?0:level;
        const endLevel=level>0&&i===path.length-1&&atGrade(ex,ez)?0:level;
        const start=node(tile.ox+x,tile.oz+z,startLevel),end=node(tile.ox+ex,tile.oz+ez,endLevel);
        if(start===end)continue;
        // Roads that terminate at another feature may need a connecting vertex
        // after the vector source's line simplification.
        if(i===1||x!==path[i-1].x||z!==path[i-1].z)endpoint(start,startLevel);
        if(i===path.length-1||Math.abs(ex-path[i].x)+Math.abs(ez-path[i].z)>.001)endpoint(end,endLevel);
        segments.push({start,end,road});
      }
    }
  }
  function write(start,end,road){
    const mode=start<end?road.mode:road.mode===0?0:3-road.mode;
    const id=Math.min(start,end)+'/'+Math.max(start,end)+'/'+mode;
    if(written.has(id))return;
    written.add(id);
    edges.push([start,end,road.mode,road.width,road.speed,road.priority,road.level,road.lanes]);
  }
  for(const {start,end,road} of segments){
    const [x,z]=points[start],[ex,ez]=points[end],dx=ex-x,dz=ez-z,len2=dx*dx+dz*dz;
    if(len2<.36)continue;
    const splits=[];
    // Match endpoint-to-segment T junctions with a metre of tolerance.
    // The level key keeps overpasses separate from surface intersections.
    for(let column=Math.floor((Math.min(x,ex)-1)/bucketSize);column<=Math.floor((Math.max(x,ex)+1)/bucketSize);column++){
      for(let row=Math.floor((Math.min(z,ez)-1)/bucketSize);row<=Math.floor((Math.max(z,ez)+1)/bucketSize);row++){
        for(const id of endpoints.get(road.level+'/'+column+'/'+row)??[]){
          if(id===start||id===end)continue;
          const [px,pz]=points[id],t=((px-x)*dx+(pz-z)*dz)/len2;
          if(t<=.015||t>=.985)continue;
          if((px-x-t*dx)**2+(pz-z-t*dz)**2<=.95**2)splits.push([t,id]);
        }
      }
    }
    splits.sort((a,b)=>a[0]-b[0]);
    splits.push([1,end]);
    let previous=start,last=0;
    for(const [t,index] of splits){
      const divisions=Math.max(1,Math.ceil((t-last)*Math.sqrt(len2)/72));
      for(let j=1;j<divisions;j++){
        const along=last+(t-last)*j/divisions;
        const middle=node(x+along*dx,z+along*dz,road.level);
        if(middle!==previous){write(previous,middle,road);previous=middle;}
      }
      if(previous!==index){write(previous,index,road);previous=index;}
      last=t;
    }
  }
  return {points,edges};
}
